import type { Outcome } from "./results.js";

// Every delta uses the same tasks on both sides. In particular, a failed
// build with missing usage should never make one agent look cheaper.
export function paired(control: Outcome[], candidate: Outcome[]) {
  function index(rows: Outcome[]) {
    const byTask = new Map<string, Outcome>();
    for (const row of rows) {
      if (byTask.has(row.task)) throw new Error("Duplicate trial for " + row.task);
      byTask.set(row.task, row);
    }
    return byTask;
  }
  const before = index(control);
  const after = index(candidate);
  const pairs: { control: Outcome; candidate: Outcome }[] = [];
  const missing: string[] = [];
  for (const task of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(task);
    const b = after.get(task);
    if (a?.score == null || b?.score == null) {
      missing.push(task);
      continue;
    }
    if (!a.checksum || a.checksum !== b.checksum) throw new Error("Task mismatch for " + task);
    pairs.push({ control: a, candidate: b });
  }
  const wins = pairs.filter(p => p.candidate.score! > p.control.score!).map(p => p.control.task);
  const losses = pairs.filter(p => p.candidate.score! < p.control.score!).map(p => p.control.task);
  const metrics = (["score", "output", "uncached", "elapsedMs", "usd"] as const).map(key => {
    const known = pairs.filter(p => p.control[key] != null && p.candidate[key] != null);
    function total(side: "control" | "candidate") {
      return known.length ? Number(known.reduce((n, p) => n + p[side][key]!, 0).toFixed(8)) : null;
    }
    return { key, matched: known.length, control: total("control"), candidate: total("candidate") };
  });
  return { metrics, wins, losses, missing };
}
