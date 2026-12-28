/** Inclusive PostgREST ranges. The loader must rebuild the query with a stable unique order. */
export async function readPages<T>(
  load: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>,
  size = 200
): Promise<T[]> {
  if (!Number.isSafeInteger(size) || size < 1) throw new RangeError("Página inválida");
  const rows: T[] = [];
  for (let from = 0; ; from += size) {
    const { data, error } = await load(from, from + size - 1);
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error("Respuesta de listado incompleta");
    rows.push(...(data as T[]));
    if (data.length < size) return rows;
  }
}

/** Bound IN(...) URLs independently from the number of result rows. */
export function idBatches(ids: string[]): string[][] {
  const unique = Array.from(new Set(ids));
  const batches: string[][] = [];
  for (let i = 0; i < unique.length; i += 80) batches.push(unique.slice(i, i + 80));
  return batches;
}

export const poolColumns = "id,name,email,created_at,user_id,email_verified,notif_opt_in_email";
