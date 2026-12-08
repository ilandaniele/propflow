import { formatDate } from '@/lib/format-date';
import type { CustomFieldType } from './schemas';

/** Human-readable value for lists and read-only views; '' when unset. */
export function formatFieldValue(
  fieldType: CustomFieldType,
  value: string | null | undefined,
  labels: { yes: string; no: string },
): string {
  if (value == null) return '';
  if (fieldType === 'date') return formatDate(value);
  if (fieldType === 'boolean') return value === 'true' ? labels.yes : labels.no;
  return value;
}
