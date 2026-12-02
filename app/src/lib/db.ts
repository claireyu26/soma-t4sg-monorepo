import "server-only";

const PAGE = 1000; // Supabase returns at most 1000 rows per request by default.

/**
 * Fetches every row of a query by paging through it.
 * `page(from, to)` must apply `.range(from, to)` and a stable `.order()`.
 */
export async function fetchAll<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < PAGE) return out;
  }
}
