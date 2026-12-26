export function rollup(events) {
  const totals = {};
  for (const {tenant, units} of events) {
    totals[tenant] = (totals[tenant] || 0) + units;
  }
  return Object.keys(totals).sort().map(tenant => ({tenant, units: totals[tenant]}));
}
