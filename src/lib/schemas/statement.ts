import { z } from 'zod';
import { STATEMENT_SEND_STATUSES } from '@/lib/finance/statement-status';

export const GenerateStatementsSchema = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export const UpdateStatementStatusSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(200),
  status: z.enum(STATEMENT_SEND_STATUSES),
});

export const StatementPdfSchema = z.object({ statement_id: z.string().uuid() });

export const STATEMENT_VIEWS = ['unit', 'tenant'] as const;
export type StatementView = (typeof STATEMENT_VIEWS)[number];

export const StatementListQuerySchema = z.object({
  view: z.enum(STATEMENT_VIEWS).catch('tenant'),
  status: z.enum(['all', ...STATEMENT_SEND_STATUSES]).catch('all'),
});
