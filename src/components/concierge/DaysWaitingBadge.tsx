import { Badge } from '@/components/ui/Badge';
import { ageTone } from '@/lib/concierge/age';

export function DaysWaitingBadge({ days, label }: { days: number; label: string }) {
  return <Badge variant={ageTone(days)} className="tabular-nums">{label}</Badge>;
}
