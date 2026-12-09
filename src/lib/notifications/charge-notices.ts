import { and, asc, eq, gte, isNotNull, isNull, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { createTranslator } from 'next-intl';
import type Messages from '@/messages/es.json';
import { db } from '@/lib/db';
import { billingNotices, billingNoticeSettings, charges, contracts, notificationInbox, notificationPreferences, payments, reminders, tenants } from '@/lib/db/schema';
import { chunk, rowsPerInsert } from '@/lib/db/batch';
import { env } from '@/lib/env';
import { log } from '@/lib/log';
import { DEFAULT_LOCALE, isValidLocale } from '@/i18n/config';
import { BASE_CURRENCY, formatMoney } from '@/lib/finance/currency';
import { formatDate } from '@/lib/format-date';
import { toTemplateParam } from '@/lib/announcements/recipients';
import { getWhatsAppProvider } from '@/lib/whatsapp';
import { buildPaymentReceiptEmail, sendEmail } from './email';
import { claimNotices, reclaimNotices, recordNoticeOutcomes, retryableNotice, type NoticeClaim, type NoticeOutcome } from './billing-notice-ledger';
import {
  DEFAULT_DUE_REMINDER_DAYS,
  ISSUED_LOOKBACK_MS,
  canEmailNotice,
  isWithinDueWindow,
  pickNoticeChannel,
  takeWithinBudget,
  type BillingNoticeChannel,
} from './billing-notice-plan';

/** External sends per kind per run, kept well under the Workers Free subrequest limit shared with the other sweep steps. */
export const NOTICE_SENDS_PER_RUN = { charge_issued: 10, payment_due: 10 } as const;
/** Candidates read per run as a multiple of the send budget, so inbox-only rows do not hide sendable ones behind them. */
const CANDIDATE_LOOKAHEAD = 3;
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

/**
 * Notice candidates, round-robin across orgs (each org's n-th candidate before any org's n+1-th) so one org's backlog
 * cannot starve the rest. `order` ranks an org's own candidates. Rows are not yet in the ledger or are retryable there.
 */
function loadCandidates(kind: ChargeNoticeKind, where: SQL | undefined, order: SQL, now: Date) {
  const candidates = db
    .select({
      chargeId:        sql<string>`${charges.id}`.as('charge_id'),
      orgId:           sql<string>`${charges.orgId}`.as('org_id'),
      tenantId:        sql<string>`${tenants.id}`.as('tenant_id'),
      profileId:       sql<string | null>`${tenants.profileId}`.as('profile_id'),
      fullName:        sql<string>`${tenants.fullName}`.as('full_name'),
      email:           sql<string | null>`${tenants.email}`.as('email'),
      whatsappPhone:   sql<string | null>`${tenants.whatsappPhone}`.as('whatsapp_phone'),
      whatsappOptIn:   sql<number>`${tenants.whatsappOptIn}`.as('whatsapp_opt_in'),
      language:        sql<string>`${tenants.preferredLanguage}`.as('language'),
      paymentDueEmail: sql<number | null>`${notificationPreferences.paymentDueEmail}`.as('payment_due_email'),
      description:     sql<string | null>`${charges.description}`.as('description'),
      amount:          sql<string>`${charges.amount}`.as('amount'),
      dueDate:         sql<string | null>`${charges.dueDate}`.as('due_date'),
      createdAt:       sql<number>`${charges.createdAt}`.as('created_at'),
      dueReminderDays: sql<number>`${billingNoticeSettings.dueReminderDays}`.as('due_reminder_days'),
      noticeId:        sql<string | null>`${billingNotices.id}`.as('notice_id'),
      orgRank:         sql<number>`row_number() over (partition by ${charges.orgId} order by ${order})`.as('org_rank'),
    })
    .from(charges)
    .innerJoin(tenants, and(eq(tenants.id, charges.tenantId), eq(tenants.orgId, charges.orgId)))
    .innerJoin(contracts, and(eq(contracts.id, charges.contractId), eq(contracts.orgId, charges.orgId), eq(contracts.tenantId, charges.tenantId)))
    .leftJoin(notificationPreferences, and(eq(notificationPreferences.profileId, tenants.profileId), eq(notificationPreferences.orgId, charges.orgId)))
    .innerJoin(billingNoticeSettings, eq(billingNoticeSettings.orgId, charges.orgId))
    .leftJoin(billingNotices, and(eq(billingNotices.orgId, charges.orgId), eq(billingNotices.kind, kind), eq(billingNotices.targetId, charges.id)))
    .where(and(
      eq(billingNoticeSettings.enabled, true),
      eq(contracts.status, 'active'),
      or(isNull(tenants.tenantStatus), ne(tenants.tenantStatus, 'inactive')),
      or(isNull(billingNotices.id), retryableNotice(now)),
      where,
    ))
    .as('candidates');
  const byDue = kind === 'payment_due' ? [asc(candidates.dueDate)] : [];
  return db
    .select()
    .from(candidates)
    .orderBy(asc(candidates.orgRank), ...byDue, asc(candidates.createdAt))
    .limit(NOTICE_SENDS_PER_RUN[kind] * CANDIDATE_LOOKAHEAD)
    .then((rows) => rows.map((r) => ({
      ...r,
      whatsappOptIn: Boolean(r.whatsappOptIn),
      paymentDueEmail: r.paymentDueEmail === null ? null : Boolean(r.paymentDueEmail),
    })));
}

/** Only charges created since the org turned notices on: enabling never backfills older charges. */
function issuedWhere(now: Date): SQL | undefined {
  return and(
    gte(charges.createdAt, new Date(now.getTime() - ISSUED_LOOKBACK_MS)),
    gte(charges.createdAt, billingNoticeSettings.enabledAt),
    // A charge without a due date is outside the settlement order, so it always counts as open.
    or(isNull(charges.dueDate), unsettled()),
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
    // The legacy reminder engine already mailed this charge (it still serves orgs until they turn notices on).
    sql`not exists (select 1 from ${reminders} where ${reminders.orgId} = ${charges.orgId} and ${reminders.type} = 'payment_due'
      and ${reminders.targetType} = 'charge' and ${reminders.targetId} = ${charges.id} and ${reminders.status} in ('sent', 'scheduled'))`,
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

type SendResult = { success: boolean; error?: string };

async function attempt(send: () => Promise<SendResult>): Promise<SendResult> {
  try {
    return await send();
  } catch (e) {
    return { success: false, error: errorMessage(e) };
  }
}

/** One external send; a failed WhatsApp falls back to email when the tenant can receive it. */
async function sendExternal(kind: ChargeNoticeKind, row: NoticeRow, t: Translator): Promise<Omit<NoticeOutcome, 'id'>> {
  const channel = pickNoticeChannel(row);
  if (!channel) return { status: 'skipped', channel: null, error: null };
  const values = messageValues(row, t);
  if (channel === 'email') return outcome('email', await attempt(() => sendNoticeEmail(kind, row, t, values)));

  const whatsapp = await attempt(() => sendWhatsApp(kind, row, values));
  if (whatsapp.success || !canEmailNotice(row)) return outcome('whatsapp', whatsapp);
  log.warn('[charge-notices] whatsapp failed, falling back to email', { kind, chargeId: row.chargeId, error: whatsapp.error });
  return outcome('email', await attempt(() => sendNoticeEmail(kind, row, t, values)));
}

function outcome(channel: BillingNoticeChannel, result: SendResult): Omit<NoticeOutcome, 'id'> {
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

/**
 * Claims (or takes over for retry), notifies (portal inbox on first try, plus one external channel) and records each
 * candidate. Returns sends attempted.
 */
async function deliver(kind: ChargeNoticeKind, rows: readonly NoticeRow[], today: string, now: Date): Promise<number> {
  if (rows.length === 0) return 0;
  const fresh = rows.filter((r) => !r.noticeId);
  const retries = rows.filter((r) => r.noticeId);
  const claims: NoticeClaim[] = fresh.map((r) => ({ orgId: r.orgId, kind, targetId: r.chargeId, tenantId: r.tenantId }));
  const [claimed, reclaimed] = await Promise.all([
    claimNotices(claims),
    reclaimNotices(retries.map((r) => r.noticeId!), now),
  ]);
  const noticeIds = new Map<string, string>();
  for (const r of fresh) {
    const id = claimed.get(`${kind}:${r.chargeId}`);
    if (id) noticeIds.set(r.chargeId, id);
  }
  for (const r of retries) if (reclaimed.has(r.noticeId!)) noticeIds.set(r.chargeId, r.noticeId!);
  const mine = rows.filter((r) => noticeIds.has(r.chargeId));
  if (mine.length === 0) return 0;

  const translators = new Map<string, Translator>();
  for (const language of new Set(mine.map((r) => r.language))) translators.set(language, await noticeTranslator(language));
  const translate = (r: NoticeRow) => translators.get(r.language)!;

  const key = MESSAGE_KEY[kind];
  const inboxRows = mine.filter((r) => r.profileId && !r.noticeId).map((r) => {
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

  const results: (NoticeOutcome & { row: NoticeRow })[] = [];
  for (const group of chunk(mine, SEND_CONCURRENCY)) {
    results.push(...await Promise.all(group.map(async (r) => {
      const result = await sendExternal(kind, r, translate(r))
        .catch((e): Omit<NoticeOutcome, 'id'> => ({ status: 'failed', channel: pickNoticeChannel(r), error: errorMessage(e).slice(0, 200) }));
      if (result.status === 'failed') log.error('[charge-notices] send failed', { kind, chargeId: r.chargeId, error: result.error });
      return { id: noticeIds.get(r.chargeId)!, row: r, ...result };
    })));
  }
  await recordNoticeOutcomes(results.map(({ row: _row, ...o }) => o));

  if (kind === 'charge_issued') {
    // A charge issued inside its reminder window already told the resident when it is due, but only once that was
    // really sent: a failed or inbox-only notice leaves the due reminder free to go out.
    const skips: NoticeClaim[] = results
      .filter((o) => o.status === 'sent' && isWithinDueWindow(o.row.dueDate, today, o.row.dueReminderDays ?? DEFAULT_DUE_REMINDER_DAYS))
      .map((o) => ({ orgId: o.row.orgId, kind: 'payment_due', targetId: o.row.chargeId, tenantId: o.row.tenantId, status: 'skipped' }));
    await claimNotices(skips);
  }
  return results.filter((o) => o.channel).length;
}

/**
 * Resident notices for newly issued charges and for unsettled charges about to fall due, across orgs that turned
 * notices on (no settings row means off). Idempotent: the billing_notices ledger allows one notice per (org, kind, charge).
 * Failed sends (up to MAX_NOTICE_ATTEMPTS) and abandoned claims are retried; each kind has its own send budget and
 * orgs are served round-robin, so leftovers carry to the next run. Not safe to wrap in a whole-run retry.
 */
export async function runChargeNotices(today: string, now: Date = new Date()): Promise<number> {
  const issued = takeWithinBudget(
    await loadCandidates('charge_issued', issuedWhere(now), sql`${charges.createdAt}`, now),
    NOTICE_SENDS_PER_RUN.charge_issued,
  );
  const issuedSends = await deliver('charge_issued', issued, today, now);
  const due = takeWithinBudget(
    await loadCandidates('payment_due', dueWhere(today), sql`${charges.dueDate}, ${charges.createdAt}`, now),
    NOTICE_SENDS_PER_RUN.payment_due,
  );
  return issuedSends + await deliver('payment_due', due, today, now);
}
