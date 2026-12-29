import { readFileSync } from 'node:fs';
import { resolve } from './resolve.mjs';
console.log(JSON.stringify(resolve(JSON.parse(readFileSync(0,'utf8')))));
