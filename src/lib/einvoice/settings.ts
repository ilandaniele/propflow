import { and, eq, inArray } from 'drizzle-orm';
import { db } from '@/lib/db';
import { einvoiceCredentials, organizations } from '@/lib/db/schema';
import { decrypt, encrypt } from '@/lib/crypto/encrypt';
import { log } from '@/lib/log';
import type { TaxTreatment } from './chile';
import type { OpenFacturaEnvironment, SiiConfig } from './openfactura';
import type { Country } from './providers';

const SII_PROVIDER = 'openfactura';

/** Binds the encrypted API key to its organization: a row copied to another org cannot be decrypted there. */
const credentialsAad = (orgId: string) => `einvoice:${orgId}`;

type CredentialsRow = typeof einvoiceCredentials.$inferSelect;

function toSiiConfig(row: CredentialsRow): SiiConfig {
  return {
    apiKey: decrypt(row.apiKeyEnc, credentialsAad(row.orgId)),
    environment: row.environment as OpenFacturaEnvironment,
    taxTreatment: row.taxTreatment as TaxTreatment,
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
  const country = row?.country ?? 'PE';
  // Peruvian orgs never use the stored SII credentials, so they are not even decrypted.
  if (country !== 'CL' || !row?.credentials) return { country, sii: null };
  try {
    return { country, sii: toSiiConfig(row.credentials) };
  } catch (e) {
    // Unreadable key (rotated TOKEN_ENCRYPTION_KEY): behave as not configured so the admin re-enters it.
    log.warn('[einvoice] cannot decrypt SII credentials', { orgId, error: e instanceof Error ? e.name : 'unknown' });
    return { country, sii: null };
  }
}

export async function loadSiiConfigs(orgIds: string[]): Promise<Map<string, SiiConfig>> {
  if (orgIds.length === 0) return new Map();
  const rows = await db.select({ credentials: einvoiceCredentials })
    .from(einvoiceCredentials)
    .innerJoin(organizations, eq(organizations.id, einvoiceCredentials.orgId))
    .where(and(inArray(einvoiceCredentials.orgId, orgIds), eq(organizations.country, 'CL')));
  const configs = new Map<string, SiiConfig>();
  for (const { credentials } of rows) {
    try {
      configs.set(credentials.orgId, toSiiConfig(credentials));
    } catch (e) {
      log.warn('[einvoice] cannot decrypt SII credentials', { orgId: credentials.orgId, error: e instanceof Error ? e.name : 'unknown' });
    }
  }
  return configs;
}

export interface EinvoiceSettingsView {
  country: string;
  sii: {
    environment: string;
    taxTreatment: string;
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
      taxTreatment: creds.taxTreatment,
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
  taxTreatment: TaxTreatment;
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
  const existing = sii ? (await loadOrgWithCredentials(orgId))?.credentials : null;
  // The key belongs to one environment: switching it (or having none stored) requires entering the key again.
  if (sii && !sii.apiKey && (!existing || existing.environment !== sii.environment)) return 'api_key_required';

  const updateCountry = db.update(organizations).set({ country, updatedAt: new Date() }).where(eq(organizations.id, orgId));
  if (!sii) {
    await updateCountry;
    return 'ok';
  }

  const { apiKey, ...fields } = sii;
  const values = { ...fields, apiKeyEnc: apiKey ? encrypt(apiKey, credentialsAad(orgId)) : existing!.apiKeyEnc, updatedAt: new Date() };
  await db.batch([
    updateCountry,
    db.insert(einvoiceCredentials)
      .values({ ...values, orgId, provider: SII_PROVIDER })
      .onConflictDoUpdate({ target: [einvoiceCredentials.orgId, einvoiceCredentials.provider], set: values }),
  ]);
  return 'ok';
}

export async function removeEinvoiceCredentials(orgId: string): Promise<void> {
  await db.delete(einvoiceCredentials)
    .where(and(eq(einvoiceCredentials.orgId, orgId), eq(einvoiceCredentials.provider, SII_PROVIDER)));
}
