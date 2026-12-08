/**
 * Server-bundle stand-in for @auth/drizzle-adapter (see turbopack.resolveAlias
 * in next.config.ts). The package entry imports drizzle-orm/mysql-core and
 * drizzle-orm/pg-core only to pick an adapter by dialect; D1 is always SQLite,
 * so this goes straight to the SQLite adapter and keeps the MySQL/Postgres
 * query builders out of the Cloudflare Worker bundle.
 *
 * The package's `exports` map only exposes ".", hence the relative path.
 */

import { SQLiteDrizzleAdapter } from '../../../node_modules/@auth/drizzle-adapter/lib/sqlite.js';

export const DrizzleAdapter = SQLiteDrizzleAdapter;
