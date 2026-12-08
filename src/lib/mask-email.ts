/** Shows only the first characters of the local part: "jo***@example.com". */
export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!domain) return '***';
  const visible = local && local.length > 2 ? local.slice(0, 2) : local?.slice(0, 1) ?? '';
  return `${visible}***@${domain}`;
}
