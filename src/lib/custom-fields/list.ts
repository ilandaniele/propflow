import { getTranslations } from 'next-intl/server';
import { formatFieldValue } from './format';
import { listColumnValues, listEntityDefinitions, type CustomFieldDefinition } from './queries';
import type { CustomFieldEntityType } from './schemas';

export type ListCustomFields = {
  /** Active definitions, for the entity's create form. */
  formFields: CustomFieldDefinition[];
  /** Definitions shown as list columns. */
  columns: CustomFieldDefinition[];
  /** Display text of one column for one record ('' when empty). */
  display: (entityId: string, column: CustomFieldDefinition) => string;
};

/** Everything a list page needs about custom fields: two queries, independent of the row count. */
export async function loadListCustomFields(orgId: string, entityType: CustomFieldEntityType): Promise<ListCustomFields> {
  const [formFields, { columns, valueOf }, t] = await Promise.all([
    listEntityDefinitions(orgId, entityType),
    listColumnValues(orgId, entityType),
    getTranslations('customFields'),
  ]);
  const labels = { yes: t('yes'), no: t('no') };
  return {
    formFields,
    columns,
    display: (entityId, column) => formatFieldValue(column.fieldType, valueOf(entityId, column.id), labels),
  };
}
