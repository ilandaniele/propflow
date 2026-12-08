import type { ACCOUNT_TYPES, POSTING_ROLES } from '@/lib/accounting/constants';

export type AccountType = (typeof ACCOUNT_TYPES)[number];
export type PostingRole = (typeof POSTING_ROLES)[number];

export interface TemplateAccount {
  code: string;
  name: string;
  type: AccountType;
  postingRole?: PostingRole;
}

export const CHART_TEMPLATES = ['pcge', 'cl'] as const;
export type ChartTemplate = (typeof CHART_TEMPLATES)[number];

const PCGE: TemplateAccount[] = [
  { code: '1011', name: 'Caja', type: 'asset', postingRole: 'cash' },
  { code: '1041', name: 'Cuentas corrientes operativas', type: 'asset', postingRole: 'bank' },
  { code: '1212', name: 'Cuentas por cobrar comerciales - emitidas en cartera', type: 'asset' },
  { code: '40111', name: 'IGV - Cuenta propia', type: 'liability' },
  { code: '4212', name: 'Facturas por pagar - emitidas', type: 'liability' },
  { code: '4699', name: 'Otras cuentas por pagar diversas (garantías)', type: 'liability' },
  { code: '5011', name: 'Capital - Acciones', type: 'equity' },
  { code: '5911', name: 'Utilidades acumuladas', type: 'equity' },
  { code: '634', name: 'Mantenimiento y reparaciones', type: 'expense' },
  { code: '636', name: 'Servicios básicos', type: 'expense' },
  { code: '639', name: 'Otros servicios prestados por terceros', type: 'expense', postingRole: 'expense' },
  { code: '641', name: 'Gobierno central (tributos)', type: 'expense' },
  { code: '7542', name: 'Alquileres - Edificaciones', type: 'income', postingRole: 'income' },
  { code: '759', name: 'Otros ingresos de gestión', type: 'income' },
];

const CHILE: TemplateAccount[] = [
  { code: '1101', name: 'Caja', type: 'asset', postingRole: 'cash' },
  { code: '1102', name: 'Banco', type: 'asset', postingRole: 'bank' },
  { code: '1105', name: 'Deudores por arriendo', type: 'asset' },
  { code: '1110', name: 'IVA crédito fiscal', type: 'asset' },
  { code: '2101', name: 'Proveedores', type: 'liability' },
  { code: '2105', name: 'IVA débito fiscal', type: 'liability' },
  { code: '2110', name: 'Garantías recibidas de arrendatarios', type: 'liability' },
  { code: '3101', name: 'Capital', type: 'equity' },
  { code: '3105', name: 'Resultados acumulados', type: 'equity' },
  { code: '4101', name: 'Ingresos por arriendos', type: 'income', postingRole: 'income' },
  { code: '4105', name: 'Otros ingresos', type: 'income' },
  { code: '5101', name: 'Mantención y reparaciones', type: 'expense' },
  { code: '5105', name: 'Gastos comunes y servicios básicos', type: 'expense' },
  { code: '5110', name: 'Contribuciones de bienes raíces', type: 'expense' },
  { code: '5115', name: 'Gastos generales', type: 'expense', postingRole: 'expense' },
];

export const TEMPLATE_ACCOUNTS: Record<ChartTemplate, TemplateAccount[]> = { pcge: PCGE, cl: CHILE };

export const DEFAULT_TEMPLATE: ChartTemplate = 'pcge';
