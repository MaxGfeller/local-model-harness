import { satisfies } from './range.mjs';

export function resolve({registry,roots}) {
  const lock = {};
  for (const [name,range] of Object.entries(roots)) {
    lock[name] = Object.keys(registry[name]).sort().reverse().find(v => satisfies(v,range));
  }
  return {lock,groups:[],rebuild:[]};
}
