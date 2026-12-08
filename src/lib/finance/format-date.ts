/** `YYYY-MM-DD` to `dd/mm/yyyy`; empty input renders as an em dash. */
export function formatDmy(isoDate: string | null | undefined): string {
  if (!isoDate) return '—';
  return isoDate.slice(0, 10).split('-').reverse().join('/');
}
