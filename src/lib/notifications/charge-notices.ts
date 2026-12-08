import { and, asc, eq, gte, isNotNull, isNull, lte, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { createTranslator } from 'next-intl';
import type Messages from '@/messages/es.json';
import { db } from '@/lib/db';
import { billingNotices, billingNoticeSettings, charges, notificationInbox, notificationPreferences, payments, tenants } from '@/lib/db/schema';
import { chunk, rowsPerInsert } from '@/lib/db/batch';
import { env } from '@/lib/env';
import { log } from '@/lib/log';
import { DEFAULT_LOCALE, isValidLocale } from '@/i18n/config';
import { BASE_CURRENCY, formatMoney } from '@/lib/finance/currency';
import { formatDate } from '@/lib/format-date';
import { toTemplateParam } from '@/lib/announcements/recipients';
import { getWhatsAppProvider } from '@/lib/whatsapp';
import { buildPaymentReceiptEmail, sendEmail } from './email';
import { claimNotices, recordNoticeOutcomes, type NoticeClaim, type NoticeOutcome } from './billing-notice-ledger';
import {
  DEFAULT_DUE_REMINDER_DAYS,
  ISSUED_LOOKBACK_MS,
  isWithinDueWindow,
  pickNoticeChannel,
} from './billing-notice-plan';

/** External sends per run, kept well under the Workers Free subrequest limit shared with the other sweep steps. */
export const NOTICE_SENDS_PER_RUN = 20;
const SEND_CONCURRENCY = 5;

export const CHARGE_NOTICE_TEMPLATES = {
  charge_issued: 'cargo_emitido',
  payment_due:   'pago_por_vencer',
} as const;

type ChargeNoticeKind = keyof typeof CHARGE_NOTICE_TEMPLATES;
type Translator = Awaited<ReturnType<typeof noticeTranslator>>;
type NoticeRow = Awaited<ReturnType<typeof loadCandidates>>[number];

const INBOX_TYPE: Record<ChargeNoticeKind, string> = { charge_issued: 'charge_issued', payment_due: 'payment_due' };
const MESSAGE_KEY: Record<ChargeNoticeKind, 'chargeIssued' | 'paymentDue'> = { charge_issued: 'chargeIssued', payment_due: 'paymentDue' };

async function noticeTranslator(language: string) {
  const locale = isValidLocale(language) ? language : DEFAULT_LOCALE;
  const messages = (await import(`@/messages/${locale}.json`)).default as typeof Messages;
  return createTranslator({ locale, messages, namespace: 'billingNotices' });
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function loadCandidates(kind: ChargeNoticeKind, where: SQL | undefined, limit: number) {
  return db
    .select({
      chargeId:        charges.id,
      orgId:           charges.orgId,
      tenantId:        tenants.id,
      profileId:       tenants.profileId,
      fullName:        tenants.fullName,
      email:           tenants.email,
      whatsappPhone:   tenants.whatsappPhone,
      whatsappOptIn:   tenants.whatsappOptIn,
      language:        tenants.preferredLanguage,
      paymentDueEmail: notificationPreferences.paymentDueEmail,
      description:     charges.description,
      amount:          charges.amount,
      dueDate:         charges.dueDate,
      dueReminderDays: billingNoticeSettings.dueReminderDays,
    })
    .from(charges)
    .innerJoin(tenants, and(eq(tenants.id, charges.tenantId), eq(tenants.orgId, charges.orgId)))
    .leftJoin(notificationPreferences, and(eq(notificationPreferences.profileId, tenants.profileId), eq(notificationPreferences.orgId, charges.orgId)))
    .leftJoin(billingNoticeSettings, eq(billingNoticeSettings.orgId, charges.orgId))
    .leftJoin(billingNotices, and(eq(billingNotices.orgId, charges.orgId), eq(billingNotices.kind, kind), eq(billingNotices.targetId, charges.id)))
    .where(and(eq(billingNoticeSettings.enabled, true), isNull(billingNotices.id), where))
    .orderBy(asc(charges.createdAt))
    .limit(limit);
}

/** Only charges created since the org turned notices on: enabling never backfills older charges. */
function issuedWhere(now: Date): SQL | undefined {
  return and(
    gte(charges.createdAt, new Date(now.getTime() - ISSUED_LOOKBACK_MS)),
    gte(charges.createdAt, billingNoticeSettings.enabledAt),
  );
}

/**
 * Payments are not linked to charges, so "settled" follows the aging report and late-fee rule: a tenant's approved
 * payments cover their charges oldest due date first. A charge is settled when approved payments reach the running
 * total of every charge due before it (ties by creation) plus its own amount. Compared in cents to dodge float drift.
 */
function unsettled(): SQL {
  const earlier = alias(charges, 'earlier');
  const dueRank = sql`(${earlier.dueDate} < ${charges.dueDate} or (${earlier.dueDate} = ${charges.dueDate}
    and (${earlier.createdAt} < ${charges.createdAt} or (${earlier.createdAt} = ${charges.createdAt} and ${earlier.id} <= ${charges.id}))))`;
  return sql`coalesce((select sum(round(cast(${payments.amount} as real) * 100)) from ${payments}
      where ${payments.orgId} = ${charges.orgId} and ${payments.tenantId} = ${charges.tenantId} and ${payments.status} = 'approved'), 0)
    < (select sum(round(cast(${earlier.amount} as real) * 100)) from charges as earlier
      where ${earlier.orgId} = ${charges.orgId} and ${earlier.tenantId} = ${charges.tenantId} and ${earlier.dueDate} is not null and ${dueRank})`;
}

function dueWhere(today: string): SQL | undefined {
  const days = sql`coalesce(${billingNoticeSettings.dueReminderDays}, ${DEFAULT_DUE_REMINDER_DAYS})`;
  return and(
    isNotNull(charges.dueDate),
    gte(charges.dueDate, today),
    lte(charges.dueDate, sql`date(${today}, '+' || ${days} || ' days')`),
    unsettled(),
  );
}

function messageValues(row: NoticeRow, t: Translator) {
  return {
    name: row.fullName,
    description: row.description?.trim() || t('defaultDescription'),
    amount: formatMoney(BASE_CURRENCY, Number(row.amount)),
    dueDate: row.dueDate ? formatDate(row.dueDate) : t('noDueDate'),
  };
}

async function sendExternal(kind: ChargeNoticeKind, row: NoticeRow, t: Translator): Promise<Omit<NoticeOutcome, 'id'>> {
  const channel = pickNoticeChannel(row);
  if (!channel) return { status: 'skipped', channel: null, error: null };
  const values = messageValues(row, t);
  const result = channel === 'whatsapp'
    ? await sendWhatsApp(kind, row, values)
    : await sendNoticeEmail(kind, row, t, values);
  return result.success
    ? { status: 'sent', channel, error: null }
    : { status: 'failed', channel, error: (result.error ?? 'send_failed').slice(0, 200) };
}

async function sendWhatsApp(kind: ChargeNoticeKind, row: NoticeRow, values: ReturnType<typeof messageValues>) {
  const provider = getWhatsAppProvider();
  if (!provider.sendTemplate) return { success: false, error: 'template_unsupported' };
  return provider.sendTemplate(row.orgId, {
    to: row.whatsappPhone!,
    templateName: CHARGE_NOTICE_TEMPLATES[kind],
    languageCode: 'es',
    bodyParams: [
      toTemplateParam(values.name, 60),
      toTemplateParam(values.description, 120),
      toTemplateParam(values.amount, 40),
      toTemplateParam(values.dueDate, 40),
    ],
  });
}

function sendNoticeEmail(kind: ChargeNoticeKind, row: NoticeRow, t: Translator, values: ReturnType<typeof messageValues>) {
  const key = MESSAGE_KEY[kind];
  const { subject, html } = buildPaymentReceiptEmail({
    subject: t(`${key}.subject`, values),
    greeting: t(`${key}.greeting`, values),
    body: t(`${key}.body`, values),
    cta: t(`${key}.cta`),
    portalUrl: `${env.NEXT_PUBLIC_SITE_URL}/portal/payments`,
  });
  return sendEmail({ to: row.email!, subject, html, context: kind });
}

/** Claims, notifies (portal inbox always, plus one external channel) and records each candidate. Returns sends attempted. */
async function deliver(kind: ChargeNoticeKind, rows: readonly NoticeRow[], today: string): Promise<number> {
  if (rows.length === 0) return 0;
  const claims: NoticeClaim[] = rows.map((r) => ({ orgId: r.orgId, kind, targetId: r.chargeId, tenantId: r.tenantId }));
  if (kind === 'charge_issued') {
    // A charge issued inside its reminder window already told the resident when it is due.
    for (const r of rows) {
      if (isWithinDueWindow(r.dueDate, today, r.dueReminderDays ?? DEFAULT_DUE_REMINDER_DAYS)) {
        claims.push({ orgId: r.orgId, kind: 'payment_due', targetId: r.chargeId, tenantId: r.tenantId, status: 'skipped' });
      }
    }
  }
  const claimed = await claimNotices(claims);
  const mine = rows.filter((r) => claimed.has(`${kind}:${r.chargeId}`));
  if (mine.length === 0) return 0;

  const translators = new Map<string, Translator>();
  for (const language of new Set(mine.map((r) => r.language))) translators.set(language, await noticeTranslator(language));
  const translate = (r: NoticeRow) => translators.get(r.language)!;

  const key = MESSAGE_KEY[kind];
  const inboxRows = mine.filter((r) => r.profileId).map((r) => {
    const t = translate(r);
    return {
      orgId: r.orgId,
      profileId: r.profileId!,
      type: INBOX_TYPE[kind],
      title: t(`${key}.inboxTitle`),
      body: t(`${key}.inboxBody`, messageValues(r, t)),
      relatedType: 'charge',
      relatedId: r.chargeId,
    };
  });
  for (const group of chunk(inboxRows, rowsPerInsert(notificationInbox))) {
    await db.insert(notificationInbox).values(group)
      .catch((e) => log.error('[charge-notices] inbox insert failed', { kind, error: errorMessage(e) }));
  }

  const outcomes: NoticeOutcome[] = [];
  for (const group of chunk(mine, SEND_CONCURRENCY)) {
    outcomes.push(...await Promise.all(group.map(async (r) => {
      const id = claimed.get(`${kind}:${r.chargeId}`)!;
      const outcome = await sendExternal(kind, r, translate(r))
        .catch((e): Omit<NoticeOutcome, 'id'> => ({ status: 'failed', channel: pickNoticeChannel(r), error: errorMessage(e).slice(0, 200) }));
      if (outcome.status === 'failed') log.error('[charge-notices] send failed', { kind, chargeId: r.chargeId, error: outcome.error });
      return { id, ...outcome };
    })));
  }
  await recordNoticeOutcomes(outcomes);
  return outcomes.filter((o) => o.channel).length;
}

/**
 * Resident notices for newly issued charges and for unsettled charges about to fall due, across orgs that turned
 * notices on (no settings row means off). Idempotent: the billing_notices ledger allows one notice per (org, kind, charge); leftovers carry to the next run.
 */
export async function runChargeNotices(today: string, now: Date = new Date()): Promise<number> {
  const issued = await loadCandidates('charge_issued', issuedWhere(now), NOTICE_SENDS_PER_RUN);
  const issuedSends = await deliver('charge_issued', issued, today);
  const remaining = NOTICE_SENDS_PER_RUN - issued.length;
  if (remaining <= 0) return issuedSends;
  const due = await loadCandidates('payment_due', dueWhere(today), remaining);
  return issuedSends + await deliver('payment_due', due, today);
}
