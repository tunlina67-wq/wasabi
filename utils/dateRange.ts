// utils/dateRange.ts — ?from=&to= (exact instants, from components/DateRange.tsx) → a SQL condition on one column.
// from is included, to is not (it is the start of the day after the last day picked).
export function rangeSql(col: string, sp: URLSearchParams): { sql: string[]; args: Date[] } {
  const sql: string[] = [], args: Date[] = [];
  for (const [k, op] of [['from', '>='], ['to', '<']] as const) {
    const v = sp.get(k);
    if (!v) continue;
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) continue;
    sql.push(`${col} ${op} ?`); args.push(d);
  }
  return { sql, args };
}
