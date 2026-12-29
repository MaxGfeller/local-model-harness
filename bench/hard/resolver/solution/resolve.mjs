import { compile } from './range.mjs';

function order(a,b) {
  const right = b.split('.').map(Number);
  for (const [i,n] of a.split('.').map(Number).entries()) if (n !== right[i]) return right[i]-n;
  return 0;
}

// Collapse mutually reachable names, then remove one ready component at a time.
function plan(lock,edges,locked,changed) {
  const names = Object.keys(lock).sort();
  const reach = new Map();
  for (const name of names) {
    const seen = new Set([name]);
    for (const node of seen) for (const [next] of edges[node]) seen.add(next);
    reach.set(name,seen);
  }
  const groups = [], rebuild = [], pending = new Set(names);
  const dirty = new Set([...changed,...names.filter(n => locked[n] !== lock[n])]);
  while (pending.size) {
    const first = [...pending].find(n => [...reach.get(n)].every(m => !pending.has(m) || reach.get(m).has(n)));
    const members = [...pending].filter(n => reach.get(first).has(n));
    groups.push(members);
    if ([...reach.get(first)].some(n => dirty.has(n))) rebuild.push(members);
    for (const n of members) pending.delete(n);
  }
  return {lock,groups,rebuild};
}

export function resolve({roots,registry,locked={},update=[],changed=[],platform='linux'}) {
  const rules = new Map();
  const manifests = Object.values(registry).flatMap(versions => Object.values(versions));
  const constraints = manifests.flatMap(m => [m.deps,m.optional,m.peers,m.conflicts]);
  for (const map of [roots,...constraints]) for (const rule of Object.values(map ?? {})) {
    if (!rules.has(rule)) rules.set(rule,compile(rule));
    if (!rules.get(rule)) return {error:'range',range:rule};
  }
  const versions = new Map();
  for (const [name,releases] of Object.entries(registry)) {
    const eligible = Object.keys(releases).filter(v => releases[v].platforms?.includes(platform) ?? true).sort(order);
    const index = eligible.indexOf(locked[name]);
    if (index > 0 && !update.includes(name)) eligible.unshift(...eligible.splice(index,1));
    versions.set(name,eligible);
  }

  // Recompute constraints from the current partial solution on every branch.
  function search(lock) {
    const required = Object.entries(roots);
    const edges = {};
    for (const [n,v] of Object.entries(lock)) {
      const m = registry[n][v];
      edges[n] = Object.entries(m.deps ?? {});
      for (const [dep,range] of Object.entries(m.optional ?? {})) {
        if (versions.get(dep)?.some(rules.get(range))) edges[n].push([dep,range]);
      }
      required.push(...edges[n]);
      for (const [p,r] of Object.entries(m.peers ?? {})) {
        if (Object.hasOwn(lock,p) && !rules.get(r)(lock[p])) return;
      }
      for (const [p,r] of Object.entries(m.conflicts ?? {})) {
        if (Object.hasOwn(lock,p) && rules.get(r)(lock[p])) return;
      }
    }
    const missing = [];
    for (const [n,r] of required) {
      if (!Object.hasOwn(lock,n)) missing.push(n);
      else if (!rules.get(r)(lock[n])) return;
    }
    if (!missing.length) return plan(lock,edges,locked,changed);
    const name = missing.sort()[0];
    for (const v of versions.get(name) ?? []) {
      const solution = search({...lock,[name]:v});
      if (solution) return solution;
    }
  }
  return search({}) ?? {error:'unsatisfiable'};
}
