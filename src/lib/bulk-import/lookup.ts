import { chunk } from '@/lib/db/batch';

const LOOKUP_CHUNK = 90;

/** Runs an org-scoped `IN (...)` query in chunks that stay under D1's 100 bound-parameter limit. */
export async function selectInChunks<K, T>(keys: readonly K[], run: (part: K[]) => Promise<T[]>): Promise<T[]> {
  const unique = [...new Set(keys)];
  if (unique.length === 0) return [];
  const results = await Promise.all(chunk(unique, LOOKUP_CHUNK).map(run));
  return results.flat();
}

export const normalizeKey = (value: string) => value.trim().toLowerCase();
