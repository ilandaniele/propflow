import { and, asc, count, eq, gt, inArray, lte } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import { db } from '@/lib/db';
import { asBatch } from '@/lib/db/batch';
import {
  contracts,
  customFieldDefinitions,
  customFieldValues,
  properties,
  tenants,
  units,
} from '@/lib/db/schema';
import { parseFieldValues, type CustomFieldEntityType, type CustomFieldType, type ParsedFieldValues } from './schemas';

const ENTITY_TABLES = { property: properties, unit: units, tenant: tenants, contract: contracts } as const;

const definitionColumns = {
  id: customFieldDefinitions.id,
  entityType: customFieldDefinitions.entityType,
  key: customFieldDefinitions.key,
  label: customFieldDefinitions.label,
  fieldType: customFieldDefinitions.fieldType,
  options: customFieldDefinitions.options,
  required: customFieldDefinitions.required,
  showInList: customFieldDefinitions.showInList,
  archived: customFieldDefinitions.archived,
  sortOrder: customFieldDefinitions.sortOrder,
};

const definitionOrder = [asc(customFieldDefinitions.sortOrder), asc(customFieldDefinitions.label)];

export type CustomFieldDefinition = {
  id: string;
  entityType: CustomFieldEntityType;
  key: string;
  label: string;
  fieldType: CustomFieldType;
  options: string[] | null;
  required: boolean;
  showInList: boolean;
  archived: boolean;
  sortOrder: number;
};

export type CustomFieldWithValue = CustomFieldDefinition & { value: string | null };

export type FieldValueInput = { definitionId: string; value: string | null };

/** Active definitions of one entity type: the ones forms, lists and exports use. */
function activeEntityDefinitions(orgId: string, entityType: CustomFieldEntityType) {
  return and(
    eq(customFieldDefinitions.orgId, orgId),
    eq(customFieldDefinitions.entityType, entityType),
    eq(customFieldDefinitions.archived, false),
  );
}

/** Every definition of the org, archived ones included, for the admin page. */
export async function listDefinitions(orgId: string): Promise<CustomFieldDefinition[]> {
  const rows = await db.select(definitionColumns).from(customFieldDefinitions)
    .where(eq(customFieldDefinitions.orgId, orgId))
    .orderBy(asc(customFieldDefinitions.entityType), ...definitionOrder);
  return rows as CustomFieldDefinition[];
}

export async function listEntityDefinitions(orgId: string, entityType: CustomFieldEntityType): Promise<CustomFieldDefinition[]> {
  const rows = await db.select(definitionColumns).from(customFieldDefinitions)
    .where(activeEntityDefinitions(orgId, entityType))
    .orderBy(...definitionOrder);
  return rows as CustomFieldDefinition[];
}

/** Active definitions of one entity type joined with the values of one record, in a single query. */
export async function listEntityFieldValues(
  orgId: string,
  entityType: CustomFieldEntityType,
  entityId: string,
): Promise<CustomFieldWithValue[]> {
  const rows = await db.select({ ...definitionColumns, value: customFieldValues.value })
    .from(customFieldDefinitions)
    .leftJoin(customFieldValues, and(
      eq(customFieldValues.definitionId, customFieldDefinitions.id),
      eq(customFieldValues.entityId, entityId),
      eq(customFieldValues.orgId, orgId),
    ))
    .where(activeEntityDefinitions(orgId, entityType))
    .orderBy(...definitionOrder);
  return rows as CustomFieldWithValue[];
}

export type ListColumns = {
  columns: CustomFieldDefinition[];
  valueOf: (entityId: string, definitionId: string) => string | null;
};

/**
 * Definitions flagged "show in list" plus every stored value for them, in one query.
 * Scoped by org and entity type, so list pages need no IN list of entity ids.
 */
export async function listColumnValues(orgId: string, entityType: CustomFieldEntityType): Promise<ListColumns> {
  const rows = await db.select({ ...definitionColumns, entityId: customFieldValues.entityId, value: customFieldValues.value })
    .from(customFieldDefinitions)
    .leftJoin(customFieldValues, and(
      eq(customFieldValues.definitionId, customFieldDefinitions.id),
      eq(customFieldValues.orgId, orgId),
    ))
    .where(and(activeEntityDefinitions(orgId, entityType), eq(customFieldDefinitions.showInList, true)))
    .orderBy(...definitionOrder);

  const columns = new Map<string, CustomFieldDefinition>();
  const values = new Map<string, string>();
  for (const { entityId, value, ...definition } of rows) {
    if (!columns.has(definition.id)) columns.set(definition.id, definition as CustomFieldDefinition);
    if (entityId && value != null) values.set(`${entityId}:${definition.id}`, value);
  }
  return {
    columns: [...columns.values()],
    valueOf: (entityId, definitionId) => values.get(`${entityId}:${definitionId}`) ?? null,
  };
}

/** Values of active definitions for entities with id in (afterId, lastId]: one keyset page of an export. */
export async function listValuesInIdRange(
  orgId: string,
  entityType: CustomFieldEntityType,
  afterId: string | null,
  lastId: string,
): Promise<{ entityId: string; definitionId: string; value: string }[]> {
  return db.select({
    entityId: customFieldValues.entityId,
    definitionId: customFieldValues.definitionId,
    value: customFieldValues.value,
  })
    .from(customFieldValues)
    .innerJoin(customFieldDefinitions, eq(customFieldDefinitions.id, customFieldValues.definitionId))
    .where(and(
      eq(customFieldValues.orgId, orgId),
      activeEntityDefinitions(orgId, entityType),
      afterId ? gt(customFieldValues.entityId, afterId) : undefined,
      lte(customFieldValues.entityId, lastId),
    ));
}

export async function countEntityDefinitions(orgId: string, entityType: CustomFieldEntityType): Promise<number> {
  const [row] = await db.select({ n: count() }).from(customFieldDefinitions)
    .where(and(eq(customFieldDefinitions.orgId, orgId), eq(customFieldDefinitions.entityType, entityType)));
  return Number(row?.n ?? 0);
}

export async function definitionKeyTaken(orgId: string, entityType: CustomFieldEntityType, key: string): Promise<boolean> {
  const rows = await db.select({ id: customFieldDefinitions.id }).from(customFieldDefinitions)
    .where(and(
      eq(customFieldDefinitions.orgId, orgId),
      eq(customFieldDefinitions.entityType, entityType),
      eq(customFieldDefinitions.key, key),
    ))
    .limit(1);
  return rows.length > 0;
}

export async function findDefinition(orgId: string, id: string): Promise<CustomFieldDefinition | null> {
  const [row] = await db.select(definitionColumns).from(customFieldDefinitions)
    .where(and(eq(customFieldDefinitions.id, id), eq(customFieldDefinitions.orgId, orgId)))
    .limit(1);
  return (row as CustomFieldDefinition | undefined) ?? null;
}

export async function insertDefinition(orgId: string, values: Omit<CustomFieldDefinition, 'id' | 'archived'>): Promise<void> {
  await db.insert(customFieldDefinitions).values({ orgId, ...values });
}

export async function updateDefinition(
  orgId: string,
  id: string,
  values: Pick<CustomFieldDefinition, 'label' | 'required' | 'showInList' | 'sortOrder' | 'options'>,
): Promise<boolean> {
  const rows = await db.update(customFieldDefinitions)
    .set({ ...values, updatedAt: new Date() })
    .where(and(eq(customFieldDefinitions.id, id), eq(customFieldDefinitions.orgId, orgId)))
    .returning({ id: customFieldDefinitions.id });
  return rows.length > 0;
}

/** Archiving hides a field everywhere but the admin page; stored values stay. */
export async function setDefinitionArchived(orgId: string, id: string, archived: boolean): Promise<boolean> {
  const rows = await db.update(customFieldDefinitions)
    .set({ archived, updatedAt: new Date() })
    .where(and(eq(customFieldDefinitions.id, id), eq(customFieldDefinitions.orgId, orgId)))
    .returning({ id: customFieldDefinitions.id });
  return rows.length > 0;
}

export async function entityBelongsToOrg(orgId: string, entityType: CustomFieldEntityType, entityId: string): Promise<boolean> {
  const table = ENTITY_TABLES[entityType];
  const rows = await db.select({ id: table.id }).from(table)
    .where(and(eq(table.id, entityId), eq(table.orgId, orgId)))
    .limit(1);
  return rows.length > 0;
}

/** Statements that upsert non-null values and delete cleared ones for one record. */
export function fieldValueStatements(orgId: string, entityId: string, values: FieldValueInput[]): BatchItem<'sqlite'>[] {
  const now = new Date();
  const toUpsert = values.filter((v): v is { definitionId: string; value: string } => v.value !== null);
  const toClear = values.filter((v) => v.value === null).map((v) => v.definitionId);

  return [
    ...toUpsert.map((v) => db.insert(customFieldValues)
      .values({ orgId, definitionId: v.definitionId, entityId, value: v.value, createdAt: now, updatedAt: now })
      .onConflictDoUpdate({
        target: [customFieldValues.definitionId, customFieldValues.entityId],
        set: { value: v.value, updatedAt: now },
      })),
    ...(toClear.length
      ? [db.delete(customFieldValues).where(and(
          eq(customFieldValues.orgId, orgId),
          eq(customFieldValues.entityId, entityId),
          inArray(customFieldValues.definitionId, toClear),
        ))]
      : []),
  ];
}

/** Runs `first` (e.g. the entity insert) and the record's value writes in one atomic batch. */
export async function batchWithFieldValues(
  first: BatchItem<'sqlite'>,
  orgId: string,
  entityId: string,
  values: FieldValueInput[],
): Promise<void> {
  await db.batch([first, ...fieldValueStatements(orgId, entityId, values)]);
}

/** Validates the `field_<id>` inputs of a form against the org's active definitions for one entity type. */
export async function parseEntityFieldValues(
  orgId: string,
  entityType: CustomFieldEntityType,
  form: FormData,
): Promise<ParsedFieldValues> {
  return parseFieldValues(await listEntityDefinitions(orgId, entityType), form);
}

export async function saveEntityFieldValues(orgId: string, entityId: string, values: FieldValueInput[]): Promise<void> {
  const batch = asBatch(fieldValueStatements(orgId, entityId, values));
  if (batch) await db.batch(batch);
}
