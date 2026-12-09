import { z } from 'zod';

export const CommitteeRoleSchema = z.object({
  tenant_id: z.string().guid(),
  property_id: z.string().guid(),
});
