export interface DeveloperGroup<P, D> {
  id: string;
  name: string;
  pending: P[];
  delivered: D[];
}

export function groupByDeveloper<P extends { developerId: string }, D extends { developerId: string }>(
  developers: readonly { id: string; fullName: string }[],
  pending: readonly P[],
  delivered: readonly D[],
): DeveloperGroup<P, D>[] {
  const groups = new Map(developers.map((developer) => [
    developer.id,
    { id: developer.id, name: developer.fullName, pending: [] as P[], delivered: [] as D[] },
  ]));
  for (const row of pending) groups.get(row.developerId)?.pending.push(row);
  for (const row of delivered) groups.get(row.developerId)?.delivered.push(row);
  return [...groups.values()];
}
