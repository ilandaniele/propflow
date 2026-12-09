import { z } from 'zod';
import { ACCOUNT_TYPES, POSTING_ROLES } from '@/lib/accounting/constants';
import { PeriodSchema } from '@/lib/period-close/schemas';
import { entryProblem } from './entries';
import { toCents } from './money';
import { CHART_TEMPLATES } from './templates';

export const MAX_PAGE_SIZE = 100;
export const MAX_ENTRY_LINES = 50;

const PageFields = {
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(50),
};

export const PageSchema = z.object(PageFields);

const AccountCode = z.string().trim().regex(/^[0-9A-Za-z.-]{1,20}$/, 'Use 1-20 letters, digits, dots or dashes');
const AccountName = z.string().trim().min(1).max(120);
const PostingRole = z.enum(POSTING_ROLES).nullable();

export const AccountCreateSchema = z.object({
  code: AccountCode,
  name: AccountName,
  type: z.enum(ACCOUNT_TYPES),
  postingRole: PostingRole.optional().default(null),
});

export const AccountUpdateSchema = z
  .object({
    code: AccountCode,
    name: AccountName,
    type: z.enum(ACCOUNT_TYPES),
    postingRole: PostingRole,
    active: z.boolean(),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Nothing to update');

export const SeedTemplateSchema = z.object({ template: z.enum(CHART_TEMPLATES) });

export const IdSchema = z.string().uuid();

const Amount = z.string().trim().regex(/^\d{1,12}(\.\d{1,2})?$/, 'Use a positive amount with up to 2 decimals');

const ManualLineSchema = z.object({
  accountId: IdSchema,
  debit: Amount.default('0'),
  credit: Amount.default('0'),
}).transform((line) => ({ accountId: line.accountId, debitCents: toCents(line.debit), creditCents: toCents(line.credit) }));

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value), 'Invalid date');

export const ManualEntrySchema = z.object({
  entryDate: IsoDate,
  description: z.string().trim().min(1).max(300),
  currency: z.string().trim().regex(/^[A-Z]{3}$/).default('PEN'),
  lines: z.array(ManualLineSchema).min(2).max(MAX_ENTRY_LINES),
}).superRefine((entry, ctx) => {
  const problem = entryProblem(entry.lines);
  if (problem) ctx.addIssue({ code: 'custom', path: ['lines'], message: problem });
});

export const JournalQuerySchema = z.object({ period: PeriodSchema, ...PageFields });

export const LedgerQuerySchema = z.object({ period: PeriodSchema, accountId: IdSchema.optional(), ...PageFields });

export const TrialBalanceQuerySchema = z.object({ period: PeriodSchema });

export const ACCOUNTING_BOOKS = ['journal', 'ledger', 'trial-balance'] as const;

export const ExportQuerySchema = z.object({
  month: PeriodSchema,
  book: z.enum(ACCOUNTING_BOOKS).default('journal'),
});
