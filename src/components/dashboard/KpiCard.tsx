import Link from 'next/link';
import { Card } from '@/components/ui/Card';

export function KpiCard({ title, value, sub, color, icon, href }: {
  title: string; value: string; sub: string; color: string; icon: React.ReactNode; href?: string;
}) {
  const card = (
    <Card className={href ? 'h-full transition-shadow group-hover:shadow-md' : 'h-full'}>
      <div className="flex items-start justify-between mb-3">
        <div className={`p-2 rounded-lg bg-slate-50 ${color}`}>{icon}</div>
      </div>
      <p className={`text-2xl font-bold tabular-nums ${color} mb-0.5`}>{value}</p>
      <p className="text-xs font-medium text-slate-700 mb-0.5">{title}</p>
      <p className="text-xs text-slate-400">{sub}</p>
    </Card>
  );
  return href ? <Link href={href} className="group block rounded-xl focus-visible:outline-2 focus-visible:outline-brand-600">{card}</Link> : card;
}
