export interface Programme {
  id: string;
  name: string;
}

export function groupByProgramme<T extends { programme?: Programme | null }>(
  items: ReadonlyArray<T>,
) {
  const groups = new Map<string | null, { programme: Programme | null; items: Array<T> }>();
  for (const item of items) {
    const programme = item.programme ?? null;
    const id = programme?.id ?? null;
    let group = groups.get(id);
    if (!group) {
      group = { programme, items: [] };
      groups.set(id, group);
    }
    group.items.push(item);
  }
  return [...groups.values()].sort((a, b) =>
    a.programme && b.programme
      ? a.programme.name.localeCompare(b.programme.name)
      : Number(Boolean(a.programme)) - Number(Boolean(b.programme)),
  );
}
