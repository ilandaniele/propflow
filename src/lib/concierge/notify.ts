import { createTranslator } from 'next-intl';
import type Messages from '@/messages/es.json';
import { db } from '@/lib/db';
import { notificationInbox } from '@/lib/db/schema';
import { env } from '@/lib/env';
import { log } from '@/lib/log';
import { DEFAULT_LOCALE, isValidLocale } from '@/i18n/config';
import { buildPaymentReceiptEmail, sendEmail } from '@/lib/notifications/email';
import { getWhatsAppProvider } from '@/lib/whatsapp';
import { toTemplateParam } from '@/lib/announcements/recipients';
import { pickChannel, type PackageRecipient } from './channel';

export const PACKAGE_TEMPLATE = 'encomienda_recibida';
/** Keeps inbox insert params (7 per row) and outbound sends per request well under D1 and Workers limits. */
export const MAX_PACKAGE_RECIPIENTS = 10;

export interface ReceivedPackage {
  id: string;
  carrier: string;
  unitLabel: string;
}

async function packageTranslator(language: string) {
  const locale = isValidLocale(language) ? language : DEFAULT_LOCALE;
  const messages = (await import(`@/messages/${locale}.json`)).default as typeof Messages;
  return createTranslator({ locale, messages, namespace: 'packageNotification' });
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

async function sendExternal(orgId: string, pkg: ReceivedPackage, r: PackageRecipient, t: Awaited<ReturnType<typeof packageTranslator>>): Promise<{ success: boolean; error?: string }> {
  const channel = pickChannel(r);
  if (channel === 'whatsapp') {
    const provider = getWhatsAppProvider();
    if (!provider.sendTemplate) return { success: false, error: 'template_unsupported' };
    return provider.sendTemplate(orgId, {
      to: r.whatsappPhone!,
      templateName: PACKAGE_TEMPLATE,
      languageCode: 'es',
      bodyParams: [toTemplateParam(r.fullName, 60), toTemplateParam(pkg.carrier, 80), toTemplateParam(pkg.unitLabel, 60)],
    });
  }
  if (channel === 'email') {
    const values = { name: r.fullName, carrier: pkg.carrier, unit: pkg.unitLabel };
    const { subject, html } = buildPaymentReceiptEmail({
      subject: t('subject', values),
      greeting: t('greeting', values),
      body: t('body', values),
      cta: t('cta'),
      portalUrl: `${env.NEXT_PUBLIC_SITE_URL}/portal/packages`,
    });
    return sendEmail({ to: r.email!, subject, html, context: 'package_received' });
  }
  return { success: true };
}

/** Portal inbox for every recipient with a profile, plus one WhatsApp or email each. Never throws. */
export async function notifyPackageReceived(orgId: string, pkg: ReceivedPackage, recipients: readonly PackageRecipient[]): Promise<void> {
  const targets = recipients.slice(0, MAX_PACKAGE_RECIPIENTS);
  try {
    const translated = await Promise.all(targets.map(async (r) => ({ r, t: await packageTranslator(r.language) })));
    const values = { carrier: pkg.carrier, unit: pkg.unitLabel };
    const inboxRows = translated
      .filter(({ r }) => r.profileId)
      .map(({ r, t }) => ({
        orgId,
        profileId: r.profileId!,
        type: 'package_received',
        title: t('inboxTitle'),
        body: t('inboxBody', values),
        relatedType: 'package',
        relatedId: pkg.id,
      }));
    if (inboxRows.length > 0) {
      await db.insert(notificationInbox).values(inboxRows)
        .catch((e) => log.error('[package-notice] inbox insert failed', { packageId: pkg.id, error: errorMessage(e) }));
    }

    for (const { r, t } of translated) {
      const result = await sendExternal(orgId, pkg, r, t)
        .catch((e) => ({ success: false, error: errorMessage(e) }));
      if (!result.success) log.error('[package-notice] send failed', { packageId: pkg.id, tenantId: r.tenantId, error: result.error });
    }
  } catch (e) {
    log.error('[package-notice] failed', { packageId: pkg.id, error: errorMessage(e) });
  }
}
