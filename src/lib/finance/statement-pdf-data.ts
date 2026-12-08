import { and, eq, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { toBrandingDto } from '@/lib/branding/org-branding';
import {
  accountStatements, charges, contracts, organizations, orgBranding, payments, properties, tenants, units,
} from '@/lib/db/schema';
import { statementMonthBounds } from './monthly-statement';
import { splitOutstanding } from './statement-outstanding';

export interface StatementPdfLine {
  description: string | null;
  isRent: boolean;
  dueDate: string | null;
  amount: number;
}

export interface StatementPdfPayment {
  paidAt: string;
  method: string;
  amount: number;
}

export interface StatementPdfData {
  number: string;
  orgName: string;
  logoUrl: string | null;
  accentColor: string | null;
  tenantName: string | null;
  propertyName: string | null;
  unitLabel: string | null;
  period: string | null;
  issueDate: string | null;
  dueDate: string | null;
  asOf: string;
  previousBalance: number;
  rentAmount: number;
  additionalSubtotal: number;
  overdue: number;
  upcoming: number;
  totalDue: number;
  lines: StatementPdfLine[];
  payments: StatementPdfPayment[];
}

const MAX_LISTED_ROWS = 100;
const OPEN_ENDED_MONTH_END = '9999-12-31';
const asNumber = (value: string | null) => Number(value ?? 0);
const cents = (value: number) => Math.round(value * 100) / 100;

export async function loadStatementPdfData(orgId: string, statementId: string, today: string): Promise<StatementPdfData | null> {
  const [row] = await db
    .select({
      id: accountStatements.id,
      eeccCode: accountStatements.eeccCode,
      contractId: accountStatements.contractId,
      mes: accountStatements.mes,
      anio: accountStatements.anio,
      issueDate: accountStatements.issueDate,
      dueDate: accountStatements.dueDate,
      rentAmount: accountStatements.rentAmount,
      additionalSubtotal: accountStatements.additionalSubtotal,
      previousRentBalance: accountStatements.previousRentBalance,
      previousAddlBalance: accountStatements.previousAddlBalance,
      totalDue: accountStatements.totalDue,
      orgName: organizations.name,
      tenantName: tenants.fullName,
      unitLabel: units.label,
      propertyName: properties.name,
      logoKey: orgBranding.logoKey,
      accentColor: orgBranding.accentColor,
      brandingUpdatedAt: orgBranding.updatedAt,
    })
    .from(accountStatements)
    .innerJoin(organizations, eq(organizations.id, accountStatements.orgId))
    .leftJoin(orgBranding, eq(orgBranding.orgId, accountStatements.orgId))
    .leftJoin(contracts, and(eq(contracts.id, accountStatements.contractId), eq(contracts.orgId, orgId)))
    .leftJoin(tenants, and(eq(tenants.id, contracts.tenantId), eq(tenants.orgId, orgId)))
    .leftJoin(units, and(eq(units.id, contracts.unitId), eq(units.orgId, orgId)))
    .leftJoin(properties, and(eq(properties.id, units.propertyId), eq(properties.orgId, orgId)))
    .where(and(eq(accountStatements.id, statementId), eq(accountStatements.orgId, orgId)))
    .limit(1);

  if (!row) return null;

  const bounds = row.mes && row.anio ? statementMonthBounds(`${row.anio}-${row.mes.padStart(2, '0')}`) : null;
  const monthEnd = bounds?.last ?? OPEN_ENDED_MONTH_END;
  const contractId = row.contractId;

  const [chargeRows, paymentRows] = contractId
    ? await Promise.all([
        db
          .select({ period: charges.period, description: charges.description, kind: charges.kind, amount: charges.amount, dueDate: charges.dueDate })
          .from(charges)
          .where(and(eq(charges.orgId, orgId), eq(charges.contractId, contractId), sql`COALESCE(${charges.period}, '') <= ${monthEnd}`)),
        db
          .select({ paidAt: payments.paidAt, method: payments.method, amount: payments.amount })
          .from(payments)
          .where(and(eq(payments.orgId, orgId), eq(payments.contractId, contractId), eq(payments.status, 'approved'))),
      ])
    : [[], []];

  const paid = paymentRows.reduce((sum, payment) => sum + asNumber(payment.amount), 0);
  const { overdue, upcoming } = splitOutstanding(
    chargeRows.map((charge) => ({ amount: asNumber(charge.amount), dueDate: charge.dueDate })),
    paid,
    today,
    row.dueDate,
  );
  const inPeriod = <T extends { period?: string | null; paidAt?: string }>(item: T) => {
    const date = item.period ?? item.paidAt ?? '';
    return bounds !== null && date >= bounds.first && date <= bounds.last;
  };
  const branding = toBrandingDto(row.brandingUpdatedAt ? { logoKey: row.logoKey, accentColor: row.accentColor, updatedAt: row.brandingUpdatedAt } : null);

  return {
    number: row.eeccCode ?? `EECC-${row.id.slice(0, 8).toUpperCase()}`,
    orgName: row.orgName,
    ...branding,
    tenantName: row.tenantName,
    propertyName: row.propertyName,
    unitLabel: row.unitLabel,
    period: row.mes && row.anio ? `${row.mes.padStart(2, '0')}/${row.anio}` : null,
    issueDate: row.issueDate,
    dueDate: row.dueDate,
    asOf: today,
    previousBalance: cents(asNumber(row.previousRentBalance) + asNumber(row.previousAddlBalance)),
    rentAmount: asNumber(row.rentAmount),
    additionalSubtotal: asNumber(row.additionalSubtotal),
    overdue,
    upcoming,
    totalDue: asNumber(row.totalDue),
    lines: chargeRows
      .filter(inPeriod)
      .sort((a, b) => Number(b.kind === 'rent') - Number(a.kind === 'rent'))
      .slice(0, MAX_LISTED_ROWS)
      .map((charge) => ({ description: charge.description, isRent: charge.kind === 'rent', dueDate: charge.dueDate, amount: asNumber(charge.amount) })),
    payments: paymentRows
      .filter(inPeriod)
      .sort((a, b) => a.paidAt.localeCompare(b.paidAt))
      .slice(0, MAX_LISTED_ROWS)
      .map((payment) => ({ paidAt: payment.paidAt, method: payment.method, amount: asNumber(payment.amount) })),
  };
}
