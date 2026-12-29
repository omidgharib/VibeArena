type Reading = { hour: number, district: string, load: number }

export function series(rows: Reading[], district: string, since: number) {
  const sums = new Map<number, number>()
  for (const row of rows) {
    // Filter before aggregation.
    if (row.hour < since || (district !== '*' && row.district !== district)) continue
    sums.set(row.hour, (sums.get(row.hour) ?? 0) + row.load)
  }
  return [...sums].sort(([a],[b]) => a-b).map(([hour, load]) => ({hour, load}))
}

