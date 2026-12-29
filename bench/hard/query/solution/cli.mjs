import { createInterface } from 'node:readline';
import { run } from './query.mjs';
for await (const line of createInterface({input:process.stdin})) {
  if (!line.trim()) continue;
  try { console.log(JSON.stringify({rows:run(JSON.parse(line))})); }
  catch (error) { console.log(JSON.stringify({error:error.code ?? 'json'})); }
}
