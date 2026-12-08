import { z } from 'zod';
import { CreateIncidentSchema } from '@/lib/schemas/incident';
import { MAINTENANCE_STATUSES } from '@/lib/maintenance/status';

const guid = z.string().guid();

/** `unit:<id>` targets one unit; `property:<id>` targets the common areas of a property. */
export const MaintenanceLocationSchema = z.string().transform((value, ctx) => {
  const [kind, id] = value.split(':');
  if ((kind === 'unit' || kind === 'property') && guid.safeParse(id).success) return { kind, id } as const;
  ctx.addIssue({ code: 'custom', message: 'Invalid location' });
  return z.NEVER;
});

export const CreateMaintenanceRequestSchema = CreateIncidentSchema.pick({ title: true, description: true, category: true, priority: true }).extend({
  location: MaintenanceLocationSchema,
  assigned_to: z.union([z.literal('').transform(() => undefined), guid]).optional(),
});

export const SetMaintenanceStatusSchema = z.object({
  id: guid,
  status: z.enum(MAINTENANCE_STATUSES),
});

export const MaintenanceFilterSchema = z.object({
  status: z.enum(MAINTENANCE_STATUSES).optional().catch(undefined),
  kind: z.enum(['corrective', 'preventive']).optional().catch(undefined),
});

export type MaintenanceLocation = z.infer<typeof MaintenanceLocationSchema>;
export type CreateMaintenanceRequestInput = z.infer<typeof CreateMaintenanceRequestSchema>;
export type MaintenanceFilter = z.infer<typeof MaintenanceFilterSchema> & { unitId?: string };
