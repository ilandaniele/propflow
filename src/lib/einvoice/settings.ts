import { eq, inArray } from 'drizzle-orm';
import { db } from '@/lib/db';
import { einvoiceCredentials, organizations } from '@/lib/db/schema';
import { decrypt, encrypt } from '@/lib/crypto/encrypt';
import { log } from '@/lib/log';
import type { OpenFacturaEnvironment, SiiConfig } from './openfactura';
import type { Country } from './providers';

const SII_PROVIDER = 'openfactura';

type CredentialsRow = typeof einvoiceCredentials.$inferSelect;

function toSiiConfig(row: CredentialsRow): SiiConfig {
  return {
    apiKey: decrypt(row.apiKeyEnc),
    environment: row.environment as OpenFacturaEnvironment,
    emisor: {
      rut: row.emisorRut,
      name: row.emisorName,
      giro: row.emisorGiro,
      acteco: row.emisorActeco,
      address: row.emisorAddress,
      comuna: row.emisorComuna,
      sucursal: row.emisorSucursal,
    },
  };
}

async function loadOrgWithCredentials(orgId: string) {
  const [row] = await db.select({ country: organizations.country, credentials: einvoiceCredentials })
    .from(organizations)
    .leftJoin(einvoiceCredentials, eq(einvoiceCredentials.orgId, organizations.id))
    .where(eq(organizations.id, orgId))
    .limit(1);
  return row ?? null;
}

export async function loadEinvoiceSettings(orgId: string): Promise<{ country: string; sii: SiiConfig | null }> {
  const row = await loadOrgWithCredentials(orgId);
  return { country: row?.country ?? 'PE', sii: row?.credentials ? toSiiConfig(row.credentials) : null };
}

export async function loadSiiConfigs(orgIds: string[]): Promise<Map<string, SiiConfig>> {
  if (orgIds.length === 0) return new Map();
  const rows = await db.select().from(einvoiceCredentials).where(inArray(einvoiceCredentials.orgId, orgIds));
  const configs = new Map<string, SiiConfig>();
  for (const row of rows) {
    try {
      configs.set(row.orgId, toSiiConfig(row));
    } catch {
      log.warn('[einvoice] cannot decrypt SII credentials', { orgId: row.orgId });
    }
  }
  return configs;
}

export interface EinvoiceSettingsView {
  country: string;
  sii: {
    environment: string;
    emisorRut: string;
    emisorName: string;
    emisorGiro: string;
    emisorActeco: string;
    emisorAddress: string;
    emisorComuna: string;
    emisorSucursal: string | null;
  } | null;
}

export async function getEinvoiceSettingsView(orgId: string): Promise<EinvoiceSettingsView> {
  const row = await loadOrgWithCredentials(orgId);
  const creds = row?.credentials;
  return {
    country: row?.country ?? 'PE',
    sii: creds ? {
      environment: creds.environment,
      emisorRut: creds.emisorRut,
      emisorName: creds.emisorName,
      emisorGiro: creds.emisorGiro,
      emisorActeco: creds.emisorActeco,
      emisorAddress: creds.emisorAddress,
      emisorComuna: creds.emisorComuna,
      emisorSucursal: creds.emisorSucursal,
    } : null,
  };
}

export interface SiiCredentialsInput {
  apiKey: string;
  environment: OpenFacturaEnvironment;
  emisorRut: string;
  emisorName: string;
  emisorGiro: string;
  emisorActeco: string;
  emisorAddress: string;
  emisorComuna: string;
  emisorSucursal: string | null;
}

export async function saveEinvoiceSettings(
  orgId: string,
  country: Country,
  sii: SiiCredentialsInput | null,
): Promise<'ok' | 'api_key_required'> {
  const existing = sii && !sii.apiKey ? (await loadOrgWithCredentials(orgId))?.credentials : null;
  if (sii && !sii.apiKey && !existing) return 'api_key_required';

  const updateCountry = db.update(organizations).set({ country, updatedAt: new Date() }).where(eq(organizations.id, orgId));
  if (!sii) {
    await updateCountry;
    return 'ok';
  }

  const { apiKey, ...fields } = sii;
  const values = { ...fields, apiKeyEnc: apiKey ? encrypt(apiKey) : existing!.apiKeyEnc, updatedAt: new Date() };
  await db.batch([
    updateCountry,
    db.insert(einvoiceCredentials)
      .values({ ...values, orgId, provider: SII_PROVIDER })
      .onConflictDoUpdate({ target: [einvoiceCredentials.orgId, einvoiceCredentials.provider], set: values }),
  ]);
  return 'ok';
}
