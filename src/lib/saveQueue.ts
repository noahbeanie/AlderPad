/**
 * Serializes note saves and tracks in-session renames so overlapping autosaves /
 * flushes (e.g. typing + clicking Update or switching notes) never race on disk,
 * never pass stale `expectedModified` timestamps (spurious conflict duplicates),
 * and never rename the same note twice (`Note.md` + `Note-1.md`).
 */
export interface SaveQueue {
  enqueue: <T>(
    requestedId: string,
    task: (resolvedId: string) => Promise<{ result: T; nextId?: string | null }>,
  ) => Promise<T>;
  resolveId: (id: string) => string;
  reset: () => void;
}

export function createSaveQueue(): SaveQueue {
  let tail: Promise<unknown> = Promise.resolve();
  const renameMap = new Map<string, string>();

  const resolveId = (id: string): string => {
    let current = id;
    const seen = new Set<string>();
    while (renameMap.has(current) && !seen.has(current)) {
      seen.add(current);
      current = renameMap.get(current)!;
    }
    return current;
  };

  const enqueue = <T>(
    requestedId: string,
    task: (resolvedId: string) => Promise<{ result: T; nextId?: string | null }>,
  ): Promise<T> => {
    const run = tail
      .catch(() => {})
      .then(async () => {
        const effectiveId = resolveId(requestedId);
        const { result, nextId } = await task(effectiveId);
        if (nextId && nextId !== effectiveId) {
          renameMap.set(effectiveId, nextId);
        }
        return result;
      });
    tail = run;
    return run;
  };

  const reset = () => {
    renameMap.clear();
  };

  return { enqueue, resolveId, reset };
}
