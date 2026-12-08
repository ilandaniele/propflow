'use client';

import Link from 'next/link';
import type { useTranslations } from 'next-intl';
import type { AdminNavModule } from '@/lib/nav/admin-nav';
import { NAV_ICONS } from './nav-icons';

type NavTranslator = ReturnType<typeof useTranslations<'navigation'>>;

interface NavModuleGroupProps {
  navModule: AdminNavModule;
  activeHref: string | null;
  expanded: boolean;
  onToggle: () => void;
  t: NavTranslator;
}

export function NavModuleGroup({ navModule, activeHref, expanded, onToggle, t }: NavModuleGroupProps) {
  const listId = `nav-module-${navModule.key}`;
  const containsActive = navModule.items.some((item) => item.href === activeHref);

  return (
    <li>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        aria-controls={listId}
        className={[
          'flex w-full items-center gap-3 px-3 py-2 rounded-lg text-sm font-semibold transition-colors duration-100',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500',
          containsActive ? 'text-slate-900' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
        ].join(' ')}
      >
        <span className={containsActive ? 'text-brand-600' : 'text-slate-400'}>{NAV_ICONS[navModule.icon]}</span>
        <span className="flex-1 text-left">{t(navModule.labelKey as Parameters<NavTranslator>[0])}</span>
        <svg
          xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
          className={[
            'text-slate-400 transition-transform duration-150 ease-out motion-reduce:transition-none',
            expanded ? 'rotate-90' : '',
          ].join(' ')}
        >
          <path d="m9 18 6-6-6-6" />
        </svg>
      </button>
      <ul id={listId} hidden={!expanded} role="list" className="mt-0.5 mb-1 ml-3 space-y-0.5 border-l border-slate-100 pl-2">
        {navModule.items.map((item) => {
          const isActive = item.href === activeHref;
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                className={[
                  'flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors duration-100',
                  isActive
                    ? 'bg-brand-50 text-brand-700'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
                ].join(' ')}
                aria-current={isActive ? 'page' : undefined}
              >
                <span className={isActive ? 'text-brand-600' : 'text-slate-400'}>{NAV_ICONS[item.labelKey]}</span>
                {t(item.labelKey as Parameters<NavTranslator>[0])}
              </Link>
            </li>
          );
        })}
      </ul>
    </li>
  );
}
