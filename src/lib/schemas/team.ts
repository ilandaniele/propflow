import { z } from 'zod';
import { STAFF_ROLES } from '@/lib/auth/permissions';

export const TEAM_ROLES = ['admin', ...STAFF_ROLES] as const;
export type TeamRoleInput = (typeof TEAM_ROLES)[number];

export const SetStaffRoleSchema = z.object({
  profile_id: z.string().guid(),
  role: z.enum(TEAM_ROLES),
});
export type SetStaffRoleInput = z.infer<typeof SetStaffRoleSchema>;

export const ProfileIdSchema = z.object({
  profile_id: z.string().guid(),
});

export const InviteTeamMemberSchema = z.object({
  email: z.string().trim().toLowerCase().max(254).email(),
  role: z.enum(TEAM_ROLES),
});

export const InvitationIdSchema = z.object({
  invitation_id: z.string().guid(),
});

export const InviteTokenSchema = z.string().min(20).max(512);

export const RegisterWithTeamInviteSchema = z.object({
  token: InviteTokenSchema,
  name: z.string().trim().min(2).max(120),
  password: z.string().min(8).max(200),
});
