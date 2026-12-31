/** Traite une liste en gardant peu de demandes en même temps. */
export async function runLimited<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
) {
  if (items.length === 0) return;
  const concurrency = Math.max(1, Math.min(limit, items.length));
  await Promise.all(
    Array.from({ length: concurrency }, async (_, workerIndex) => {
      for (let index = workerIndex; index < items.length; index += concurrency) {
        await worker(items[index]);
      }
    }),
  );
}
