export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { NextRequest, NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import { db } from '@/lib/db';
import { receiptUploads } from '@/lib/db/schema';
import { eq, and } from 'drizzle-orm';
import { getSignedUrl } from '@/lib/storage/index';
import { canStaffWrite, requireUser } from '@/lib/auth/guards';
import { Errors } from '@/lib/errors';
import { ocrRateLimit } from '@/lib/ratelimit';
import { assertServerEnv } from '@/lib/env';
import { JSON_REPLY_MAX_TOKENS, SINGLE_CALL_MODEL, SINGLE_CALL_OUTPUT_CONFIG, replyText } from '@/lib/ai/single-call';
import { OcrRequestSchema, OcrExtractedSchema } from '@/lib/schemas/finance';
import { log } from '@/lib/log';

const OCR_TIMEOUT_MS = 25_000; // 25s — Vercel function timeout is 60s

export async function POST(request: NextRequest): Promise<NextResponse> {
  // Auth guard
  let ctx;
  try { ctx = await requireUser(); } catch {
    return NextResponse.json(Errors.UNAUTHORIZED(), { status: 401 });
  }
  if (!canStaffWrite(ctx, 'finance')) return NextResponse.json(Errors.FORBIDDEN(), { status: 403 });

  // Rate limit: 15/day/user + 500/day/org (fail-closed)
  const rl = ocrRateLimit(ctx.userId, ctx.orgId);
  if (!rl.success) {
    return NextResponse.json(Errors.RATE_LIMITED(), { status: 429 });
  }

  // Validate body
  let body: unknown;
  try { body = await request.json(); } catch {
    return NextResponse.json(Errors.VALIDATION_ERROR({ formErrors: ['Invalid JSON'], fieldErrors: {} }), { status: 400 });
  }
  const parsed = OcrRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(Errors.VALIDATION_ERROR(parsed.error.flatten()), { status: 400 });
  }

  // Load the receipt row — must belong to this org (AC8: orgId isolation) — Drizzle (AC1)
  const rows = await db
    .select({ id: receiptUploads.id, filePath: receiptUploads.filePath, ocrStatus: receiptUploads.ocrStatus })
    .from(receiptUploads)
    .where(and(
      eq(receiptUploads.id, parsed.data.receipt_id),
      eq(receiptUploads.orgId, ctx.orgId),
      ctx.role === 'tenant' ? eq(receiptUploads.uploadedBy, ctx.userId) : undefined,
    ))
    .limit(1);

  const receipt = rows[0];
  if (!receipt) {
    return NextResponse.json(Errors.NOT_FOUND(), { status: 404 });
  }

  // Only re-run OCR on pending/failed; skip already extracted/matched
  if (receipt.ocrStatus === 'extracted' || receipt.ocrStatus === 'matched') {
    return NextResponse.json({ status: 'already_extracted' });
  }

  // Mark as processing — Drizzle (AC1)
  await db
    .update(receiptUploads)
    .set({ ocrStatus: 'processing', updatedAt: new Date() })
    .where(eq(receiptUploads.id, receipt.id));

  try {
    // Get a short-TTL signed URL to the stored image — R2 storage lib (AC1)
    const signedUrl = await getSignedUrl('receipts', receipt.filePath, 60); // 60-second TTL for OCR call

    // Fetch the image for Claude
    const imageRes = await fetch(signedUrl);
    if (!imageRes.ok) throw new Error('Could not fetch receipt image');

    const imageBuffer = await imageRes.arrayBuffer();
    const base64Image = Buffer.from(imageBuffer).toString('base64');
    const mimeType = (imageRes.headers.get('content-type') ?? 'image/jpeg') as
      | 'image/jpeg'
      | 'image/png'
      | 'image/webp'
      | 'image/gif';

    // Only image types supported by Claude vision; skip PDF (return partial)
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(mimeType)) {
      await db
        .update(receiptUploads)
        .set({ ocrStatus: 'failed', ocrError: 'PDF OCR not supported at this time', updatedAt: new Date() })
        .where(eq(receiptUploads.id, receipt.id));
      return NextResponse.json({ status: 'failed', reason: 'unsupported_type' });
    }

    // Call Claude vision — LLM01: image + fixed system prompt; user text never concatenated
    const apiKey = assertServerEnv('ANTHROPIC_API_KEY', 'receipt OCR');
    const anthropic = new Anthropic({ apiKey });

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), OCR_TIMEOUT_MS);

    let extractedRaw: unknown;
    try {
      const response = await anthropic.messages.create({
        model: SINGLE_CALL_MODEL,
        max_tokens: JSON_REPLY_MAX_TOKENS,
        output_config: SINGLE_CALL_OUTPUT_CONFIG,
        system: `You are a receipt data extraction service. Extract the total amount, date, and vendor name from the receipt image.
Respond ONLY with a JSON object with these exact fields: {"amount": number_or_null, "date": "YYYY-MM-DD_or_null", "vendor": "string_or_null", "confidence": 0.0_to_1.0}.
Do not include any other text. If a field cannot be determined, use null.`,
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'image',
                source: {
                  type: 'base64',
                  media_type: mimeType,
                  data: base64Image,
                },
              },
            ],
          },
        ],
      }, { signal: controller.signal });
      clearTimeout(timeout);

      // LLM02: parse as structured JSON, never use raw output as code/SQL
      const text = replyText(response.content);
      // Strip any markdown code fences Claude might add
      const cleaned = text.replace(/```json?\n?/g, '').replace(/```/g, '').trim();
      extractedRaw = JSON.parse(cleaned);
    } catch (e) {
      clearTimeout(timeout);
      throw e;
    }

    const extracted = OcrExtractedSchema.safeParse(extractedRaw);

    // Update with OCR results — Drizzle (AC1)
    await db
      .update(receiptUploads)
      .set({
        ocrStatus: 'extracted',
        extractedAmount: extracted.success ? (extracted.data.amount?.toString() ?? null) : null,
        extractedDate: extracted.success ? (extracted.data.date ?? null) : null,
        extractedVendor: extracted.success ? (extracted.data.vendor ?? null) : null,
        confidence: extracted.success ? (extracted.data.confidence?.toString() ?? null) : null,
        ocrError: null,
        updatedAt: new Date(),
      })
      .where(eq(receiptUploads.id, receipt.id));

    log.info('[ocr] extraction complete', { receiptId: receipt.id });
    return NextResponse.json({ status: 'extracted' });

  } catch (e) {
    // Fail-closed: always set failed status; never leak stack trace (A10)
    const msg = e instanceof Error ? e.message : 'unknown';
    log.error('[ocr] extraction failed', { receiptId: receipt.id, error: msg });

    await db
      .update(receiptUploads)
      .set({ ocrStatus: 'failed', ocrError: 'Extraction failed. Please try again.', updatedAt: new Date() })
      .where(eq(receiptUploads.id, receipt.id));

    return NextResponse.json({ status: 'failed' });
  }
}
