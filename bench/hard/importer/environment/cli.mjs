import { createReadStream, writeFileSync } from 'node:fs';
import { records } from './csv.mjs';

const [out, file] = process.argv.slice(2);
const rows = [];
for await (const row of records(createReadStream(file))) rows.push(row);
writeFileSync(out, JSON.stringify(rows));
