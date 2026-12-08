import { describe, it, expect } from 'vitest';
import { formatFieldValue } from '@/lib/custom-fields/format';

const labels = { yes: 'Sí', no: 'No' };

describe('formatFieldValue', () => {
  it('shows dates as dd/mm/yyyy', () => {
    expect(formatFieldValue('date', '2026-02-28', labels)).toBe('28/02/2026');
  });

  it('translates booleans', () => {
    expect(formatFieldValue('boolean', 'true', labels)).toBe('Sí');
    expect(formatFieldValue('boolean', 'false', labels)).toBe('No');
  });

  it('keeps text, numbers and list options as stored', () => {
    expect(formatFieldValue('text', 'hola', labels)).toBe('hola');
    expect(formatFieldValue('number', '12.5', labels)).toBe('12.5');
    expect(formatFieldValue('select', 'Norte', labels)).toBe('Norte');
  });

  it('renders missing values as empty', () => {
    expect(formatFieldValue('date', null, labels)).toBe('');
    expect(formatFieldValue('boolean', undefined, labels)).toBe('');
  });
});
