import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { createSmokeDb, seedOrg, seedProperty, seedUnit, type SmokeDb } from './setup';

const dbBox = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock('@/lib/db', () => ({
  get db() {
    return dbBox.current;
  },
}));

const authBox = vi.hoisted(() => ({ ctx: null as null | { userId: string; orgId: string } }));
vi.mock('@/lib/auth/guards', () => ({
  requireAdmin: async () => {
    if (!authBox.ctx) throw new Error('unauthorized');
    return authBox.ctx;
  },
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const { listColumnValues, listDefinitions, listEntityDefinitions, listEntityFieldValues } = await import('@/lib/custom-fields/queries');
const actions = await import('@/app/actions/custom-fields');
const propertyActions = await import('@/app/actions/properties');
const tenantActions = await import('@/app/actions/tenants');

let smoke: { db: SmokeDb; close: () => Promise<void> };

beforeAll(async () => {
  smoke = await createSmokeDb();
  dbBox.current = smoke.db;
});

afterAll(async () => {
  await smoke.close();
});

beforeEach(() => {
  authBox.ctx = null;
});

function form(entries: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(entries)) fd.set(k, v);
  return fd;
}

async function adminOrg() {
  const org = await seedOrg(smoke.db);
  authBox.ctx = { userId: crypto.randomUUID(), orgId: org.id };
  return org;
}

let sortOrder = 0;

async function define(entityType: string, key: string, fieldType: string, extra: Record<string, string> = {}) {
  sortOrder += 1;
  const fields = { entity_type: entityType, key, field_type: fieldType, label: key, sort_order: String(sortOrder), ...extra };
  const result = await actions.createCustomFieldDefinition({}, form(fields));
  expect(result.error).toBeUndefined();
}

describe('custom field actions', () => {
  it('reject anonymous callers', async () => {
    const id = crypto.randomUUID();
    expect((await actions.createCustomFieldDefinition({}, form({}))).error?.code).toBe('UNAUTHORIZED');
    expect((await actions.updateCustomFieldDefinition({}, form({ id, label: 'x' }))).error?.code).toBe('UNAUTHORIZED');
    expect((await actions.setCustomFieldDefinitionArchived({}, form({ id, archived: 'true' }))).error?.code).toBe('UNAUTHORIZED');
    expect((await actions.saveCustomFieldValues({}, form({ entity_type: 'unit', entity_id: id }))).error?.code).toBe('UNAUTHORIZED');
  });

  it('creates definitions, blocks duplicate keys and keeps orgs apart', async () => {
    const org = await adminOrg();
    await define('property', 'zone', 'select', { options: 'Norte\nSur', required: 'on' });
    expect((await actions.createCustomFieldDefinition({}, form({ entity_type: 'property', key: 'zone', field_type: 'text', label: 'Z' }))).error?.code).toBe('CONFLICT');
    await define('unit', 'zone', 'text');

    const defs = await listDefinitions(org.id);
    expect(defs.map((d) => [d.entityType, d.key, d.fieldType])).toEqual([['property', 'zone', 'select'], ['unit', 'zone', 'text']]);
    expect(defs[0]).toMatchObject({ required: true, options: ['Norte', 'Sur'] });

    await adminOrg();
    expect((await actions.updateCustomFieldDefinition({}, form({ id: defs[0].id, label: 'Hack' }))).error?.code).toBe('NOT_FOUND');
    expect((await actions.setCustomFieldDefinitionArchived({}, form({ id: defs[0].id, archived: 'true' }))).error?.code).toBe('NOT_FOUND');
    expect((await listDefinitions(org.id))[0].archived).toBe(false);
    expect((await listDefinitions(org.id))[0].label).toBe('zone');
  });

  it('updates label, flags and options but not key or type', async () => {
    const org = await adminOrg();
    await define('unit', 'view', 'select', { options: 'Mar' });
    const [d] = await listDefinitions(org.id);

    expect((await actions.updateCustomFieldDefinition({}, form({ id: d.id, label: 'Vista', options: '' }))).error?.code).toBe('VALIDATION_ERROR');
    expect((await actions.updateCustomFieldDefinition({}, form({ id: d.id, label: 'Vista', sort_order: '5', options: 'Mar\nParque', field_type: 'text' }))).error).toBeUndefined();

    const [updated] = await listDefinitions(org.id);
    expect(updated).toMatchObject({ key: 'view', fieldType: 'select', label: 'Vista', sortOrder: 5, options: ['Mar', 'Parque'], required: false });
  });

  it('saves values for own entities only, upserts and clears', async () => {
    const { db } = smoke;
    const org = await adminOrg();
    const property = await seedProperty(db, org.id);
    const unit = await seedUnit(db, org.id, property.id);
    await define('unit', 'parking', 'boolean');
    await define('unit', 'meter', 'text');
    await define('unit', 'area', 'number', { required: 'on' });
    const [parking, meter, area] = await listDefinitions(org.id);

    const values = (extra: Record<string, string>) => form({ entity_type: 'unit', entity_id: unit.id, ...extra });
    const missing = await actions.saveCustomFieldValues({}, values({}));
    expect(missing.error?.code).toBe('VALIDATION_ERROR');
    expect(missing.error?.details).toEqual({ fieldErrors: { [area.id]: ['required'] } });

    expect((await actions.saveCustomFieldValues({}, values({ [`field_${parking.id}`]: 'on', [`field_${meter.id}`]: 'M-1', [`field_${area.id}`]: '45.50' }))).error).toBeUndefined();
    expect((await listEntityFieldValues(org.id, 'unit', unit.id)).map((f) => f.value)).toEqual(['true', 'M-1', '45.5']);

    expect((await actions.saveCustomFieldValues({}, values({ [`field_${area.id}`]: '50' }))).error).toBeUndefined();
    expect((await listEntityFieldValues(org.id, 'unit', unit.id)).map((f) => f.value)).toEqual(['false', null, '50']);
    expect(await db.select().from(schema.customFieldValues).where(eq(schema.customFieldValues.entityId, unit.id))).toHaveLength(2);

    const other = await seedOrg(db, { name: 'Other' });
    const foreignProperty = await seedProperty(db, other.id);
    const foreignUnit = await seedUnit(db, other.id, foreignProperty.id);
    expect((await actions.saveCustomFieldValues({}, form({ entity_type: 'unit', entity_id: foreignUnit.id, [`field_${area.id}`]: '1' }))).error?.code).toBe('NOT_FOUND');
    expect((await actions.saveCustomFieldValues({}, form({ entity_type: 'property', entity_id: unit.id }))).error?.code).toBe('NOT_FOUND');
  });

  it('archives a field without losing its values, restores it, and cleans up on entity delete', async () => {
    const { db } = smoke;
    const org = await adminOrg();
    const property = await seedProperty(db, org.id);
    await define('property', 'notes', 'text');
    await define('property', 'built', 'date');
    const [notes, built] = await listDefinitions(org.id);

    const save = form({ entity_type: 'property', entity_id: property.id, [`field_${notes.id}`]: 'hola', [`field_${built.id}`]: '2020-01-31' });
    expect((await actions.saveCustomFieldValues({}, save)).error).toBeUndefined();
    const stored = () => db.select().from(schema.customFieldValues).where(eq(schema.customFieldValues.entityId, property.id));
    expect(await stored()).toHaveLength(2);

    expect((await actions.setCustomFieldDefinitionArchived({}, form({ id: notes.id, archived: 'true' }))).error).toBeUndefined();
    expect(await stored()).toHaveLength(2);
    expect((await listEntityFieldValues(org.id, 'property', property.id)).map((f) => f.key)).toEqual(['built']);
    expect((await listEntityDefinitions(org.id, 'property')).map((d) => d.key)).toEqual(['built']);
    expect((await listDefinitions(org.id)).find((d) => d.id === notes.id)?.archived).toBe(true);

    expect((await actions.setCustomFieldDefinitionArchived({}, form({ id: notes.id, archived: 'false' }))).error).toBeUndefined();
    expect((await listEntityFieldValues(org.id, 'property', property.id)).map((f) => f.value)).toEqual(['hola', '2020-01-31']);

    await db.delete(schema.properties).where(eq(schema.properties.id, property.id));
    expect(await stored()).toHaveLength(0);
  });

  it('creates entities with custom field values in the same request', async () => {
    const { db } = smoke;
    const org = await adminOrg();
    await define('tenant', 'source', 'select', { options: 'Web\nReferido', required: 'on' });
    await define('tenant', 'birthday', 'date');
    const [source, birthday] = await listEntityDefinitions(org.id, 'tenant');

    const invalid = await tenantActions.createTenant({}, form({ full_name: 'Ana', [`field_${source.id}`]: 'Radio' }));
    expect(invalid.error?.code).toBe('VALIDATION_ERROR');
    expect(invalid.error?.details).toEqual({ fieldErrors: { [source.id]: ['invalid'] } });
    expect(await db.select().from(schema.tenants).where(eq(schema.tenants.orgId, org.id))).toHaveLength(0);

    const created = await tenantActions.createTenant({}, form({ full_name: 'Ana', [`field_${source.id}`]: 'Web', [`field_${birthday.id}`]: '1990-05-02' }));
    expect(created.error).toBeUndefined();
    const [tenant] = await db.select().from(schema.tenants).where(eq(schema.tenants.orgId, org.id));
    expect((await listEntityFieldValues(org.id, 'tenant', tenant.id)).map((f) => f.value)).toEqual(['Web', '1990-05-02']);

    const property = await seedProperty(db, org.id);
    await define('unit', 'view', 'text');
    const [view] = await listEntityDefinitions(org.id, 'unit');
    const unitResult = await propertyActions.createUnit({}, form({ property_id: property.id, label: 'A1', toilet_type: 'private', [`field_${view.id}`]: 'Mar' }));
    expect(unitResult.error).toBeUndefined();
    const [unit] = await db.select().from(schema.units).where(eq(schema.units.propertyId, property.id));
    expect((await listEntityFieldValues(org.id, 'unit', unit.id))[0].value).toBe('Mar');

    await define('property', 'zone', 'number');
    const [zone] = await listEntityDefinitions(org.id, 'property');
    expect((await propertyActions.createProperty({}, form({ name: 'Torre', [`field_${zone.id}`]: 'abc' }))).error?.code).toBe('VALIDATION_ERROR');
  });

  it('ignores definitions of other orgs when creating entities', async () => {
    const { db } = smoke;
    await adminOrg();
    await define('tenant', 'secret', 'text');
    const [foreign] = await listEntityDefinitions(authBox.ctx!.orgId, 'tenant');

    const org = await adminOrg();
    expect((await tenantActions.createTenant({}, form({ full_name: 'Bo', [`field_${foreign.id}`]: 'x' }))).error).toBeUndefined();
    const [tenant] = await db.select().from(schema.tenants).where(eq(schema.tenants.orgId, org.id));
    expect(await db.select().from(schema.customFieldValues).where(eq(schema.customFieldValues.entityId, tenant.id))).toHaveLength(0);
  });

  it('loads list columns with their values in one query, scoped to the org', async () => {
    const { db } = smoke;
    const org = await adminOrg();
    const property = await seedProperty(db, org.id);
    const [a, b] = [await seedUnit(db, org.id, property.id), await seedUnit(db, org.id, property.id, { label: 'B' })];
    await define('unit', 'listed', 'date', { show_in_list: 'on' });
    await define('unit', 'hidden', 'text');
    const [listed, hidden] = await listEntityDefinitions(org.id, 'unit');
    expect(listed.showInList).toBe(true);
    await actions.saveCustomFieldValues({}, form({ entity_type: 'unit', entity_id: a.id, [`field_${listed.id}`]: '2024-02-29', [`field_${hidden.id}`]: 'x' }));

    const other = await adminOrg();
    const otherProperty = await seedProperty(db, other.id);
    const otherUnit = await seedUnit(db, other.id, otherProperty.id);
    await define('unit', 'listed', 'text', { show_in_list: 'on' });

    const { columns, valueOf } = await listColumnValues(org.id, 'unit');
    expect(columns.map((c) => c.key)).toEqual(['listed']);
    expect(valueOf(a.id, listed.id)).toBe('2024-02-29');
    expect(valueOf(b.id, listed.id)).toBeNull();
    expect(valueOf(otherUnit.id, listed.id)).toBeNull();
  });

  it('enforces one value per definition and entity', async () => {
    const { db } = smoke;
    const org = await adminOrg();
    await define('tenant', 'nickname', 'text');
    const [d] = await listDefinitions(org.id);
    const entityId = crypto.randomUUID();
    await db.insert(schema.customFieldValues).values({ orgId: org.id, definitionId: d.id, entityId, value: 'a' });
    await expect(db.insert(schema.customFieldValues).values({ orgId: org.id, definitionId: d.id, entityId, value: 'b' })).rejects.toThrow();
  });
});
