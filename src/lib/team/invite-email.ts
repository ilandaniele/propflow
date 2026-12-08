import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { organizations } from '@/lib/db/schema';
import { sendEmail } from '@/lib/notifications/email';
import { log } from '@/lib/log';

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function teamInviteUrl(rawToken: string): string {
  const siteUrl = process.env['NEXT_PUBLIC_SITE_URL'] ?? 'http://localhost:3000';
  return `${siteUrl}/invite/team?token=${rawToken}`;
}

export function buildTeamInviteEmail(opts: { inviteUrl: string; orgName: string; expiresAt: Date }) {
  const safeUrl = escapeHtml(opts.inviteUrl);
  const safeOrg = escapeHtml(opts.orgName);
  const expiry = opts.expiresAt.toLocaleDateString('es-PE', { year: 'numeric', month: 'long', day: 'numeric' });
  return {
    subject: `Invitación al equipo de ${opts.orgName} en PropFlow`,
    html: `<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="font-family:system-ui,sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#1e293b">
  <h1 style="font-size:20px;margin-bottom:8px">Te invitaron al equipo de ${safeOrg}</h1>
  <p>Haz clic en el enlace para crear tu cuenta y entrar al panel de administración:</p>
  <p style="margin:24px 0">
    <a href="${safeUrl}" style="background:#4f46e5;color:#fff;padding:12px 24px;text-decoration:none;border-radius:6px;display:inline-block">Aceptar invitación</a>
  </p>
  <p style="color:#64748b;font-size:14px">Si el botón no funciona, copia este enlace:<br>${safeUrl}</p>
  <p style="color:#64748b;font-size:12px;margin-top:32px">Este enlace vence el ${expiry} y solo puede usarse una vez. Si no esperabas este correo, ignóralo.</p>
</body>
</html>`,
  };
}

/** Sends the invitation only when Resend is configured; otherwise the admin copies the link. */
export async function sendTeamInviteEmail(opts: { to: string; orgId: string; inviteUrl: string; expiresAt: Date }): Promise<boolean> {
  if (!process.env['RESEND_API_KEY']) return false;
  const org = await db.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, opts.orgId)).limit(1);
  const { subject, html } = buildTeamInviteEmail({ inviteUrl: opts.inviteUrl, orgName: org[0]?.name ?? 'PropFlow', expiresAt: opts.expiresAt });
  const result = await sendEmail({ to: opts.to, subject, html, context: 'team_invitation' });
  if (!result.success) log.warn('[team-invite] email failed — admin can copy the link', { error: result.error });
  return result.success;
}
