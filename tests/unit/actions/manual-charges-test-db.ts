import { vi } from 'vitest';

export interface FakeDbState {
  selectRows: Map<unknown, unknown[]>;
  inserts: Array<{ table: unknown; values: unknown }>;
  updates: Array<{ table: unknown; values: unknown }>;
  batches: unknown[][];
}

export function createFakeDb() {
  const state: FakeDbState = { selectRows: new Map(), inserts: [], updates: [], batches: [] };

  const db = {
    select: () => ({
      from: (table: unknown) => {
        const query = {
          where: () => query,
          limit: async () => state.selectRows.get(table) ?? [],
        };
        return query;
      },
    }),
    insert: (table: unknown) => ({
      values: (values: unknown) => {
        const op = { table, values };
        state.inserts.push(op);
        return op;
      },
    }),
    update: (table: unknown) => ({
      set: (values: unknown) => ({
        where: async () => { state.updates.push({ table, values }); },
      }),
    }),
    batch: vi.fn(async (ops: unknown[]) => { state.batches.push(ops); return ops; }),
  };

  const reset = () => {
    state.selectRows.clear();
    state.inserts.length = 0;
    state.updates.length = 0;
    state.batches.length = 0;
    db.batch.mockClear();
  };

  return { db, state, reset };
}

export function formDataOf(values: Record<string, string>) {
  const fd = new FormData();
  for (const [key, value] of Object.entries(values)) fd.set(key, value);
  return fd;
}
