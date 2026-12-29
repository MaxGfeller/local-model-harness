import { DatabaseSync } from 'node:sqlite';
import { createReadStream, mkdtempSync, renameSync, rmSync, openSync, closeSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { records } from './csv.mjs';

const [out,...inputs] = process.argv.slice(2);
const dir = mkdtempSync(join(dirname(out),'.catalog-'));
const db = new DatabaseSync(join(dir,'merge.db'));
db.exec('CREATE TABLE items(id TEXT PRIMARY KEY,rev TEXT,cents TEXT,label TEXT); BEGIN');
// Canonical decimal strings compare numerically by length, then lexically.
const save = db.prepare(`INSERT INTO items VALUES (?,?,?,?)
  ON CONFLICT(id) DO UPDATE SET rev=excluded.rev,cents=excluded.cents,label=excluded.label
  WHERE length(excluded.rev)>length(rev)
  OR (length(excluded.rev)=length(rev) AND excluded.rev>=rev)`);
let read = 0, source = 0;
function fail(code,record) { throw Object.assign(new Error(code),{code,record}); }

async function ingest(path) {
  let header, record = 0;
  for await (const fields of records(path === '-' ? process.stdin : createReadStream(path))) {
    record++;
    if (!header) {
      if (JSON.stringify([...fields].sort()) !== '["id","label","op","price","rev"]') fail('header',1);
      header = fields;
      continue;
    }
    const [id,rev,op,price,label] = ['id','rev','op','price','label'].map(k=>fields[header.indexOf(k)]);
    if (fields.length !== 5 || !/^[A-Za-z0-9_-]+$/.test(id) || !/^(0|[1-9]\d*)$/.test(rev)) fail('row',record);
    let cents = null;
    if (op === 'put') {
      if (!/^(0|[1-9]\d*)(\.\d{1,2})?$/.test(price)) fail('row',record);
      const [whole,fraction=''] = price.split('.');
      cents = String(BigInt(whole)*100n + BigInt(fraction.padEnd(2,'0')));
    } else if (op !== 'delete' || price || label) fail('row',record);
    save.run(id,rev,cents,label);
    read++;
  }
  if (!header) fail('header',1);
}

try {
  for (const path of inputs) { source++; await ingest(path); }
  db.exec('COMMIT');
  const stage = join(dir,'out');
  const fd = openSync(stage,'w');
  let live = 0, deleted = 0, total = 0n;
  try {
    for (const row of db.prepare('SELECT * FROM items ORDER BY id').iterate()) {
      if (row.cents === null) { deleted++; continue; }
      live++;
      total += BigInt(row.cents);
      writeFileSync(fd,JSON.stringify(row)+'\n');
    }
  } finally { closeSync(fd); }
  renameSync(stage,out);
  console.log(JSON.stringify({read,live,deleted,totalCents:String(total)}));
} catch (error) {
  const {code,record} = error;
  if (!record && !['ENOENT','EISDIR','EACCES'].includes(code)) throw error;
  console.error(JSON.stringify({source,record:record ?? 0,code:record ? code : 'io'}));
  process.exitCode = 2;
} finally {
  db.close();
  rmSync(dir,{recursive:true,force:true});
}
