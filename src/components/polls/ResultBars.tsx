export interface ResultBarItem {
  id: string;
  label: string;
  percent: number;
  detail: string;
  highlighted?: boolean;
}

export function ResultBars({ items }: { items: ResultBarItem[] }) {
  return (
    <ul className="space-y-2">
      {items.map((item) => (
        <li key={item.id}>
          <div className="flex justify-between text-sm">
            <span className={item.highlighted ? 'font-medium text-brand-700' : 'text-slate-700'}>{item.label}</span>
            <span className="tabular-nums text-slate-500">{item.percent}% · {item.detail}</span>
          </div>
          <div className="mt-1 h-2 rounded-full bg-slate-100" aria-hidden="true">
            <div className="h-2 rounded-full bg-brand-500" style={{ width: `${item.percent}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
