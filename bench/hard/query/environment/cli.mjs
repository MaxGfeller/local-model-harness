import { createInterface } from 'node:readline';
import { run } from './query.mjs';
for await (const line of createInterface({input:process.stdin})) {
  console.log(JSON.stringify({rows:run(JSON.parse(line))}));
}
