import { and, asc, desc, eq, gte, isNotNull, isNull, lte } from 'drizzle-orm';
import { db } from '@/lib/db';
import {
  conciergeLogEntries,
  contracts,
  notificationPreferences,
  packages,
  profiles,
  properties,
  tenants,
  units,
} from '@/lib/db/schema';
import { sinceInstant } from '@/lib/visitors/queries';
import type { PackageRecipient } from './channel';
import type { LogFilter } from './schemas';

const PENDING_LIMIT = 200;
const RECENT_PICKUPS_LIMIT = 20;
const PORTAL_LIMIT = 50;
const LOG_LIMIT = 200;

/** One row per active tenant of the unit; a single row with null tenant fields when the unit has none. No rows: unit not in org. */
export async function findUnitRecipients(orgId: string, unitId: string) {
  const rows = await db
    .select({
      unitLabel: units.label,
      tenantId: tenants.id,
      profileId: tenants.profileId,
      fullName: tenants.fullName,
      email: tenants.email,
      whatsappPhone: tenants.whatsappPhone,
      whatsappOptIn: tenants.whatsappOptIn,
      language: tenants.preferredLanguage,
      packagesEmail: notificationPreferences.packagesEmail,
    })
    .from(units)
    .leftJoin(contracts, and(eq(contracts.unitId, units.id), eq(contracts.orgId, orgId), eq(contracts.status, 'active')))
    .leftJoin(tenants, and(eq(tenants.id, contracts.tenantId), eq(tenants.orgId, orgId)))
    .leftJoin(notificationPreferences, and(eq(notificationPreferences.profileId, tenants.profileId), eq(notificationPreferences.orgId, orgId)))
    .where(and(eq(units.id, unitId), eq(units.orgId, orgId)));
  if (rows.length === 0) return null;

  const seen = new Set<string>();
  const recipients: PackageRecipient[] = [];
  for (const row of rows) {
    if (!row.tenantId || seen.has(row.tenantId)) continue;
    seen.add(row.tenantId);
    recipients.push({
      tenantId: row.tenantId,
      profileId: row.profileId,
      fullName: row.fullName ?? '',
      email: row.email,
      whatsappPhone: row.whatsappPhone,
      whatsappOptIn: row.whatsappOptIn ?? false,
      language: row.language ?? 'es',
      packagesEmail: row.packagesEmail,
    });
  }
  return { unitLabel: rows[0].unitLabel, recipients };
}

export async function insertPackage(values: typeof packages.$inferInsert): Promise<string> {
  const [row] = await db.insert(packages).values(values).returning({ id: packages.id });
  return row.id;
}

/** Sets the pickup once; false when the package is missing, in another org or already picked up. */
export async function markPickedUp(orgId: string, id: string, pickedUpBy: string, recordedBy: string): Promise<boolean> {
  const now = new Date();
  const rows = await db
    .update(packages)
    .set({ pickedUpAt: now, pickedUpBy, pickupRecordedBy: recordedBy, updatedAt: now })
    .where(and(eq(packages.id, id), eq(packages.orgId, orgId), isNull(packages.pickedUpAt)))
    .returning({ id: packages.id });
  return rows.length > 0;
}

const packageColumns = {
  id: packages.id,
  carrier: packages.carrier,
  description: packages.description,
  photoPath: packages.photoPath,
  receivedAt: packages.receivedAt,
  pickedUpAt: packages.pickedUpAt,
  pickedUpBy: packages.pickedUpBy,
  unitLabel: units.label,
  propertyName: properties.name,
};

function packagesWithUnit() {
  return db
    .select(packageColumns)
    .from(packages)
    .innerJoin(units, eq(units.id, packages.unitId))
    .innerJoin(properties, eq(properties.id, units.propertyId));
}

export function listPendingPackages(orgId: string) {
  return packagesWithUnit()
    .where(and(eq(packages.orgId, orgId), isNull(packages.pickedUpAt)))
    .orderBy(asc(packages.receivedAt))
    .limit(PENDING_LIMIT);
}

export function listRecentPickups(orgId: string) {
  return packagesWithUnit()
    .where(and(eq(packages.orgId, orgId), isNotNull(packages.pickedUpAt)))
    .orderBy(desc(packages.pickedUpAt))
    .limit(RECENT_PICKUPS_LIMIT);
}

/** A resident sees only their unit's packages received since their first contract on it started. */
type ResidentPackageScope = { unitId: string; since: string };

const residentPackages = (resident: ResidentPackageScope) =>
  and(eq(packages.unitId, resident.unitId), gte(packages.receivedAt, sinceInstant(resident.since)));

export function listUnitPackages(orgId: string, resident: ResidentPackageScope) {
  return packagesWithUnit()
    .where(and(eq(packages.orgId, orgId), residentPackages(resident)))
    .orderBy(desc(packages.receivedAt))
    .limit(PORTAL_LIMIT);
}

/** Photo key of a package in the org, optionally restricted to the resident's packages (tenant access). */
export async function findPackagePhoto(orgId: string, id: string, resident?: ResidentPackageScope): Promise<string | null> {
  const [row] = await db
    .select({ key: packages.photoPath })
    .from(packages)
    .where(and(eq(packages.id, id), eq(packages.orgId, orgId), resident ? residentPackages(resident) : undefined))
    .limit(1);
  return row?.key ?? null;
}

export function listUnitOptions(orgId: string) {
  return db
    .select({ id: units.id, label: units.label, propertyName: properties.name })
    .from(units)
    .innerJoin(properties, eq(properties.id, units.propertyId))
    .where(eq(units.orgId, orgId))
    .orderBy(asc(properties.name), asc(units.label));
}

export function listPropertyOptions(orgId: string) {
  return db
    .select({ id: properties.id, name: properties.name })
    .from(properties)
    .where(eq(properties.orgId, orgId))
    .orderBy(asc(properties.name));
}

export async function propertyBelongsToOrg(orgId: string, propertyId: string): Promise<boolean> {
  const rows = await db.select({ id: properties.id }).from(properties)
    .where(and(eq(properties.id, propertyId), eq(properties.orgId, orgId))).limit(1);
  return rows.length > 0;
}

export async function insertLogEntry(values: typeof conciergeLogEntries.$inferInsert): Promise<void> {
  await db.insert(conciergeLogEntries).values(values);
}

export function listLogEntries(orgId: string, filter: LogFilter) {
  return db
    .select({
      id: conciergeLogEntries.id,
      shift: conciergeLogEntries.shift,
      entryDate: conciergeLogEntries.entryDate,
      body: conciergeLogEntries.body,
      attachmentName: conciergeLogEntries.attachmentName,
      propertyName: properties.name,
      authorName: profiles.fullName,
      createdAt: conciergeLogEntries.createdAt,
    })
    .from(conciergeLogEntries)
    .leftJoin(properties, eq(properties.id, conciergeLogEntries.propertyId))
    .leftJoin(profiles, eq(profiles.id, conciergeLogEntries.createdBy))
    .where(and(
      eq(conciergeLogEntries.orgId, orgId),
      filter.from ? gte(conciergeLogEntries.entryDate, filter.from) : undefined,
      filter.to ? lte(conciergeLogEntries.entryDate, filter.to) : undefined,
      filter.shift ? eq(conciergeLogEntries.shift, filter.shift) : undefined,
    ))
    .orderBy(desc(conciergeLogEntries.entryDate), desc(conciergeLogEntries.createdAt))
    .limit(LOG_LIMIT);
}

export async function findLogAttachment(orgId: string, id: string) {
  const [row] = await db
    .select({ key: conciergeLogEntries.attachmentPath, mime: conciergeLogEntries.attachmentMime })
    .from(conciergeLogEntries)
    .where(and(eq(conciergeLogEntries.id, id), eq(conciergeLogEntries.orgId, orgId)))
    .limit(1);
  return row?.key ? { key: row.key, mime: row.mime } : null;
}
