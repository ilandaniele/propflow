import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { lateFeeSettings } from '@/lib/db/schema';
import type { LateFeeSettingsInput } from '@/lib/schemas/late-fee';
import type { LateFeeMode, LateFeePolicy } from './late-fee';

export interface LateFeeSettings extends LateFeePolicy {
  enabled: boolean;
}

type SettingsRow = Pick<typeof lateFeeSettings.$inferSelect, 'mode' | 'monthlyRatePercent' | 'fixedAmount' | 'graceDays' | 'capPercent'>;

const toNumber = (value: string | null) => (value === null ? null : Number(value));

export function policyFromRow(row: SettingsRow): LateFeePolicy {
  return {
    mode: row.mode as LateFeeMode,
    monthlyRatePercent: toNumber(row.monthlyRatePercent),
    fixedAmount: toNumber(row.fixedAmount),
    graceDays: row.graceDays,
    capPercent: toNumber(row.capPercent),
  };
}

export async function getLateFeeSettings(orgId: string): Promise<LateFeeSettings | null> {
  const [row] = await db.select().from(lateFeeSettings).where(eq(lateFeeSettings.orgId, orgId)).limit(1);
  return row ? { enabled: row.enabled, ...policyFromRow(row) } : null;
}

export async function saveLateFeeSettings(orgId: string, profileId: string, input: LateFeeSettingsInput): Promise<void> {
  const values = {
    enabled: input.enabled,
    mode: input.mode,
    monthlyRatePercent: input.mode === 'rate' ? String(input.monthly_rate_percent) : null,
    fixedAmount: input.mode === 'fixed' ? Number(input.fixed_amount).toFixed(2) : null,
    graceDays: input.grace_days,
    capPercent: input.cap_percent === undefined ? null : String(input.cap_percent),
    updatedBy: profileId,
    updatedAt: new Date(),
  };
  await db.insert(lateFeeSettings).values({ orgId, ...values }).onConflictDoUpdate({ target: lateFeeSettings.orgId, set: values });
}
