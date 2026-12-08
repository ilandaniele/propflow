export interface PackageRecipient {
  tenantId: string;
  profileId: string | null;
  fullName: string;
  email: string | null;
  whatsappPhone: string | null;
  whatsappOptIn: boolean;
  language: string;
  /** null when the tenant has no preferences row (every category on by default). */
  packagesEmail: boolean | null;
}

export type PackageChannel = 'whatsapp' | 'email';

/** WhatsApp when the tenant opted in, otherwise email unless opted out of package mail. */
export function pickChannel(r: PackageRecipient): PackageChannel | null {
  if (r.whatsappPhone && r.whatsappOptIn) return 'whatsapp';
  if (r.email && r.packagesEmail !== false) return 'email';
  return null;
}
