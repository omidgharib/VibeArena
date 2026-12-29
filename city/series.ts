type Reading = { hour: number, district: string, load: number }

export function series(rows: Reading[], district: string, since: number) {
  const sums = new Map<number, number>()
  for (const row of rows) {
    // Challenge: apply the district filter before aggregation.
    if (row.hour < since) continue
    sums.set(row.hour, (sums.get(row.hour) ?? 0) + row.load)
  }
  return [...sums].sort(([a],[b]) => a-b).map(([hour, load]) => ({hour, load}))
}
