import { createInterface } from 'node:readline';
import { apply } from './store.mjs';

for await (const line of createInterface({input: process.stdin})) {
  if (!line.trim()) continue;
  let batch;
  try { batch = JSON.parse(line); }
  catch { console.log('{"error":"json"}'); continue; }
  console.log(JSON.stringify(apply(process.argv[2], batch)));
}
