import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/lib/db';
import { additionalCharges, contracts, tenants } from '@/lib/db/schema';
import { optional, optionalText } from '@/lib/data-import/schemas';
import { positiveMoney } from '../fields';
import { normalizeKey, selectInChunks } from '../lookup';
import type { EntityDefinition, RowDecision } from '../types';

export const AdditionalChargeRowSchema = z.object({
  contract_code: optionalText(100),
  tenant_email:  optional(z.email().max(200)),
  year:          z.coerce.number().int().min(2000).max(2100),
  month:         z.coerce.number().int().min(1).max(12),
  amount:        positiveMoney,
  description:   optionalText(300),
}).refine((row) => row.contract_code || row.tenant_email, { path: ['contract_code'] });

export type AdditionalChargeRow = z.infer<typeof AdditionalChargeRowSchema>;

export interface ChargeRefs {
  contractsByCode: Map<string, string>;
  contractsByEmail: Map<string, string>;
  existingCharges: Map<string, string>;
}

const chargeKey = (contractId: string, year: number, month: number, description: string | null | undefined) =>
  `${contractId}|${year}|${month}|${normalizeKey(description ?? '')}`;

async function loadChargeRefs(rows: AdditionalChargeRow[], orgId: string): Promise<ChargeRefs> {
  const codeKey = sql<string>`lower(${contracts.contractCode})`;
  const emailKey = sql<string>`lower(${tenants.email})`;
  const [byCode, byEmail] = await Promise.all([
    selectInChunks(rows.flatMap((row) => (row.contract_code ? [normalizeKey(row.contract_code)] : [])), (part) =>
      db.select({ id: contracts.id, key: codeKey }).from(contracts)
        .where(and(eq(contracts.orgId, orgId), inArray(codeKey, part)))),
    selectInChunks(rows.flatMap((row) => (row.tenant_email ? [normalizeKey(row.tenant_email)] : [])), (part) =>
      db.select({ id: contracts.id, key: emailKey }).from(contracts)
        .innerJoin(tenants, eq(tenants.id, contracts.tenantId))
        .where(and(eq(contracts.orgId, orgId), eq(contracts.status, 'active'), inArray(emailKey, part)))),
  ]);
  const contractIds = [...byCode, ...byEmail].map((contract) => contract.id);
  const existing = await selectInChunks(contractIds, (part) =>
    db.select({
      id: additionalCharges.id,
      contractId: additionalCharges.contractId,
      anio: additionalCharges.anio,
      mes: additionalCharges.mes,
      description: additionalCharges.description,
    }).from(additionalCharges)
      .where(and(eq(additionalCharges.orgId, orgId), inArray(additionalCharges.contractId, part))));

  return {
    contractsByCode: new Map(byCode.map((contract) => [contract.key, contract.id])),
    contractsByEmail: new Map(byEmail.map((contract) => [contract.key, contract.id])),
    existingCharges: new Map(existing.map((charge) =>
      [chargeKey(charge.contractId ?? '', charge.anio ?? 0, Number(charge.mes), charge.description), charge.id])),
  };
}

function resolveContract(row: AdditionalChargeRow, refs: ChargeRefs): string | undefined {
  if (row.contract_code) return refs.contractsByCode.get(normalizeKey(row.contract_code));
  return refs.contractsByEmail.get(normalizeKey(row.tenant_email ?? ''));
}

export function decideAdditionalCharges(rows: AdditionalChargeRow[], refs: ChargeRefs): RowDecision[] {
  return rows.map((row) => {
    const contractId = resolveContract(row, refs);
    if (!contractId) {
      return { issues: [{ field: row.contract_code ? 'contract_code' : 'tenant_email', code: 'not_found' }] };
    }
    const key = chargeKey(contractId, row.year, row.month, row.description);
    const id = refs.existingCharges.get(key);
    return {
      key,
      id,
      action: id ? 'update' : 'create',
      values: {
        contractId,
        anio: row.year,
        mes: String(row.month).padStart(2, '0'),
        amount: row.amount,
        description: row.description,
      },
    };
  });
}

export const additionalChargesImport: EntityDefinition<AdditionalChargeRow> = {
  columns: ['contract_code', 'tenant_email', 'year', 'month', 'amount', 'description'],
  requiredColumns: ['year', 'month', 'amount'],
  example: { contract_code: 'CTR-001', tenant_email: '', year: '2026', month: '3', amount: '150.00', description: 'Limpieza' },
  schema: AdditionalChargeRowSchema,
  table: additionalCharges,
  updateColumns: ['amount'],
  async plan(rows, orgId) {
    return decideAdditionalCharges(rows, await loadChargeRefs(rows, orgId));
  },
};
