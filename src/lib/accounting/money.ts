const DECIMAL = /^(-)?(\d+)(?:\.(\d+))?$/;

/** Exact decimal text (as stored in money columns) to integer cents, rounding half up. */
export function toCents(amount: string): number {
  const match = DECIMAL.exec(amount.trim());
  if (!match) throw new Error(`Invalid money amount: ${amount}`);
  const [, sign, whole, fraction = ''] = match;
  const padded = fraction.padEnd(3, '0');
  const cents = Number(whole) * 100 + Number(padded.slice(0, 2)) + (Number(padded[2]) >= 5 ? 1 : 0);
  return sign ? -cents : cents;
}

export function formatCents(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}
