import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import esMessages from '@/messages/es.json';
import enMessages from '@/messages/en.json';
import ptMessages from '@/messages/pt.json';
import { ADMIN_NAV_ITEMS, ADMIN_NAV_MODULES, activeNavHref, visibleNavModules } from '@/lib/nav/admin-nav';
import { navHrefsFor } from '@/lib/auth/permissions';

const DASHBOARD_DIR = join(process.cwd(), 'src', 'app', 'dashboard');

function pageFileFor(href: string): string {
  return join(process.cwd(), 'src', 'app', ...href.split('/').filter(Boolean), 'page.tsx');
}

function staticPageRoutes(dir: string): string[] {
  const routes: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory() && !entry.name.startsWith('[')) routes.push(...staticPageRoutes(full));
    if (entry.isFile() && entry.name === 'page.tsx') {
      const rel = relative(DASHBOARD_DIR, dir).split(sep).filter(Boolean).join('/');
      routes.push(rel ? `/dashboard/${rel}` : '/dashboard');
    }
  }
  return routes;
}

describe('admin nav modules', () => {
  it('groups the menu into the five modules', () => {
    expect(ADMIN_NAV_MODULES.map((navModule) => navModule.key).sort()).toEqual(
      ['administrative', 'finance', 'indicators', 'maintenance', 'operations'],
    );
    for (const navModule of ADMIN_NAV_MODULES) expect(navModule.items.length).toBeGreaterThan(0);
  });

  it('every nav href maps to an existing page route', () => {
    const missing = ADMIN_NAV_ITEMS.map((item) => item.href).filter((href) => !existsSync(pageFileFor(href)));
    expect(missing).toEqual([]);
  });

  it('every item belongs to exactly one module', () => {
    const hrefs = ADMIN_NAV_ITEMS.map((item) => item.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    const labelKeys = ADMIN_NAV_ITEMS.map((item) => item.labelKey);
    expect(new Set(labelKeys).size).toBe(labelKeys.length);
  });

  it('every static dashboard page sits under a module item', () => {
    const reachedOutsideMenu = ['/dashboard/search'];
    const orphans = staticPageRoutes(DASHBOARD_DIR)
      .filter((route) => !reachedOutsideMenu.includes(route))
      .filter((route) => activeNavHref(route, ADMIN_NAV_MODULES) === null);
    expect(orphans).toEqual([]);
  });

  it('every module and item label has a translation in es, en and pt', () => {
    const keys = [
      ...ADMIN_NAV_MODULES.map((navModule) => navModule.labelKey),
      ...ADMIN_NAV_ITEMS.map((item) => item.labelKey),
    ];
    for (const messages of [esMessages, enMessages, ptMessages]) {
      const navigation = messages.navigation as Record<string, string>;
      expect(keys.filter((key) => !navigation[key])).toEqual([]);
    }
  });
});

describe('visibleNavModules', () => {
  it('shows every module to a full admin', () => {
    expect(visibleNavModules(null)).toBe(ADMIN_NAV_MODULES);
  });

  it('hides modules with no allowed item for restricted staff', () => {
    expect(visibleNavModules(navHrefsFor('finance')).map((navModule) => navModule.key)).toEqual(['indicators', 'finance']);
    expect(visibleNavModules(navHrefsFor('operations')).map((navModule) => navModule.key)).toEqual(
      ['indicators', 'maintenance', 'operations'],
    );
    expect(visibleNavModules(navHrefsFor('viewer')).flatMap((navModule) => navModule.items.map((item) => item.href))).toEqual(
      navHrefsFor('viewer'),
    );
  });
});

describe('activeNavHref', () => {
  it('picks the most specific matching item', () => {
    expect(activeNavHref('/dashboard', ADMIN_NAV_MODULES)).toBe('/dashboard');
    expect(activeNavHref('/dashboard/finance/utilities', ADMIN_NAV_MODULES)).toBe('/dashboard/finance/utilities');
    expect(activeNavHref('/dashboard/finance/aging', ADMIN_NAV_MODULES)).toBe('/dashboard/finance');
    expect(activeNavHref('/dashboard/agent/inbox/abc', ADMIN_NAV_MODULES)).toBe('/dashboard/agent/inbox');
  });

  it('returns null outside the menu', () => {
    expect(activeNavHref('/dashboard/search', ADMIN_NAV_MODULES)).toBeNull();
    expect(activeNavHref('/dashboard/leadsx', ADMIN_NAV_MODULES)).toBeNull();
  });
});
