import { z } from 'zod';
import { LIMA_UTC_OFFSET } from '@/lib/amenities/booking-rules';
import { PdfFileSchema } from '@/lib/schemas/contractDoc';
import { VOTE_CHOICES } from './tally';

export const MAX_AGENDA_ITEMS = 20;

const agendaLines = z
  .string()
  .transform((raw) => raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))
  .pipe(z.array(z.string().max(200)).min(1).max(MAX_AGENDA_ITEMS));

const httpsUrl = z
  .string()
  .trim()
  .max(500)
  .url()
  .refine((value) => value.startsWith('https://'), 'Must be an https:// link');

export const CreateAssemblySchema = z.object({
  property_id: z.string().guid(),
  title: z.string().trim().min(3).max(200),
  scheduled_at: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
    .transform((value) => new Date(`${value}:00${LIMA_UTC_OFFSET}`)),
  meeting_url: httpsUrl.optional().or(z.literal('').transform(() => undefined)),
  quorum_percent: z.coerce.number().int().min(1).max(100).default(50),
  agenda: agendaLines,
});

export const AssemblyIdSchema = z.object({ assembly_id: z.string().guid() });

export const AssemblyStatusSchema = AssemblyIdSchema.extend({ status: z.enum(['open', 'closed']) });

export const AttendanceSchema = AssemblyIdSchema.extend({
  unit_id: z.string().guid(),
  present: z.enum(['true', 'false']).transform((value) => value === 'true'),
});

export const CheckInSchema = AssemblyIdSchema.extend({ unit_id: z.string().guid() });

export const AssemblyVoteSchema = AssemblyIdSchema.extend({
  agenda_item_id: z.string().guid(),
  unit_id: z.string().guid(),
  choice: z.enum(VOTE_CHOICES),
});

const coefficientValue = z
  .string()
  .trim()
  .regex(/^\d{1,6}(\.\d{1,6})?$/)
  .or(z.literal(''));

export const UnitCoefficientsSchema = z.object({
  property_id: z.string().guid(),
  coefficients: z.record(z.string().guid(), coefficientValue).refine((value) => Object.keys(value).length <= 500),
});

export const SaveMinutesSchema = AssemblyIdSchema.extend({ file: PdfFileSchema });

/** Collects `coefficient:<unitId>` form fields into a record keyed by unit id. */
export function coefficientsFromForm(formData: FormData): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of formData.entries()) {
    if (key.startsWith('coefficient:') && typeof value === 'string') result[key.slice('coefficient:'.length)] = value;
  }
  return result;
}
