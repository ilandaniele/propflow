import { BULK_IMPORT_ENTITIES, type BulkImportEntity, type EntityDefinition } from './types';
import { propertiesImport } from './entities/properties';
import { unitsImport } from './entities/units';
import { additionalChargesImport } from './entities/additional-charges';
import { servicePaymentsImport } from './entities/service-payments';
import { payablesImport } from './entities/payables';

const DEFINITIONS: Record<BulkImportEntity, EntityDefinition<never>> = {
  'properties':         propertiesImport as EntityDefinition<never>,
  'units':              unitsImport as EntityDefinition<never>,
  'additional-charges': additionalChargesImport as EntityDefinition<never>,
  'service-payments':   servicePaymentsImport as EntityDefinition<never>,
  'payables':           payablesImport as EntityDefinition<never>,
};

export function getImportDefinition(entity: string): EntityDefinition<unknown> | null {
  if (!(BULK_IMPORT_ENTITIES as readonly string[]).includes(entity)) return null;
  return DEFINITIONS[entity as BulkImportEntity] as EntityDefinition<unknown>;
}
