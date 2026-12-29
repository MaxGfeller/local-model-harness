import { createInterface } from 'node:readline';
import { apply } from './store.mjs';

const lines = createInterface({ input: process.stdin });
for await (const line of lines) {
  console.log(JSON.stringify(apply(process.argv[2], JSON.parse(line))));
}
