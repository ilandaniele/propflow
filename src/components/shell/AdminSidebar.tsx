'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { activeNavHref, visibleNavModules, type AdminNavModule } from '@/lib/nav/admin-nav';
import { NavModuleGroup } from './NavModuleGroup';
import { OrgLogo } from './OrgLogo';

export interface AdminSidebarProps {
  orgName?:  string;
  communitySwitcher?: ReactNode;
  logoUrl?:  string | null;
  open?:     boolean;
  onClose?:  () => void;
  /** When set, only these links are shown (restricted staff roles). */
  allowedHrefs?: string[] | null;
}

export function AdminSidebar({ orgName, logoUrl, communitySwitcher, open, onClose, allowedHrefs }: AdminSidebarProps) {
  const pathname = usePathname();
  const t = useTranslations('navigation');
  const modules = visibleNavModules(allowedHrefs);
  const activeHref = activeNavHref(pathname, modules);
  const activeModuleKey = modules.find((navModule) => navModule.items.some((item) => item.href === activeHref))?.key ?? null;
  const [expanded, setExpanded] = useState<ReadonlySet<AdminNavModule['key']>>(
    () => new Set(activeModuleKey ? [activeModuleKey] : []),
  );
  const [lastActiveModuleKey, setLastActiveModuleKey] = useState(activeModuleKey);
  if (activeModuleKey !== lastActiveModuleKey) {
    setLastActiveModuleKey(activeModuleKey);
    if (activeModuleKey) setExpanded((prev) => new Set(prev).add(activeModuleKey));
  }

  const toggle = (key: AdminNavModule['key']) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <>
      {/* Mobile drawer — slides in when open, hidden on md+ (desktop always shows sidebar) */}
      <aside
        id="main-nav"
        className={[
          'fixed inset-y-0 left-0 z-40 flex flex-col w-60 bg-white border-r border-slate-200',
          'md:static md:z-auto md:flex md:shrink-0',
          'transition-transform duration-200 ease-in-out',
          open ? 'translate-x-0' : '-translate-x-full md:translate-x-0',
        ].join(' ')}
        aria-hidden={!open && undefined}
      >
        {/* Close button — mobile only */}
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="md:hidden absolute top-4 right-4 p-1 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100"
            aria-label={t('closeNav')}
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        )}
      {/* Logo */}
      <div className="flex items-center h-16 px-5 border-b border-slate-200">
        <Link href="/dashboard" className="flex items-center gap-2 font-semibold text-slate-900">
          <div className="h-7 w-7 rounded-lg bg-brand-600 flex items-center justify-center">
            <span className="text-white text-xs font-bold">P</span>
          </div>
          <span>PropFlow</span>
        </Link>
      </div>

      {/* Org name */}
      {(orgName || logoUrl) && (
        <div className="flex items-center gap-2 px-5 py-3 border-b border-slate-100">
          {logoUrl && <OrgLogo src={logoUrl} alt={orgName ?? ''} className="h-7 max-w-[96px]" />}
          {orgName && <p className="text-xs text-slate-500 font-medium truncate">{orgName}</p>}
        </div>
      )}
      {communitySwitcher && (
        <div className="px-5 py-2 border-b border-slate-100">{communitySwitcher}</div>
      )}

      {/* Nav */}
      <nav className="flex-1 overflow-y-auto py-4 px-3" aria-label={t('mainNav')}>
        <ul className="space-y-0.5" role="list">
          {modules.map((navModule) => (
            <NavModuleGroup
              key={navModule.key}
              navModule={navModule}
              activeHref={activeHref}
              expanded={expanded.has(navModule.key)}
              onToggle={() => toggle(navModule.key)}
              t={t}
            />
          ))}
        </ul>
      </nav>
      </aside>
    </>
  );
}
