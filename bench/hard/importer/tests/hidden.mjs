import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, appendFileSync } from 'node:fs';
import { records } from '/app/csv.mjs';

async function parse(source) {
  const rows = [];
  const chunks = Array.from(Buffer.from(source),byte => Buffer.from([byte]));
  for await (const row of records(chunks)) rows.push(row);
  return rows;
}
const header = 'id,rev,op,price,label\n';
function setup() {
  const dir = mkdtempSync('/tmp/catalog-');
  const out = dir+'/out';
  const file = dir+'/input';
  writeFileSync(out,'old');
  const run = (paths,input='') => spawnSync(process.execPath,[
    '--no-warnings','--max-old-space-size=32','/app/cli.mjs',out,...paths
  ],{encoding:'utf8',input,timeout:35000,cwd:dir,env:{...process.env,TMPDIR:dir}});
  return {dir,out,file,run};
}
function success(p,stats) {
  assert.equal(p.status,0,p.stderr.slice(-500));
  assert.equal(p.stderr,'');
  assert.deepEqual(JSON.parse(p.stdout),stats);
  assert.ok(p.stdout.endsWith('\n'));
}

test('UTF-8 and state transitions across every byte',async () => {
  assert.deepEqual(await parse('\ufeffa,"€\r\n☕","x""y",\r\n\n"z",'),[['a','€\r\n☕','x"y',''],[''],['z','']]);
  assert.deepEqual(await parse(''),[]);
  assert.deepEqual(await parse('1,2\n'),[['1','2']]);
});
test('yield before requesting another chunk',async () => {
  let pulled = false;
  async function* source() { yield Buffer.from('one,two\n'); pulled=true; yield Buffer.from('three'); }
  const it = records(source());
  assert.deepEqual((await it.next()).value,['one','two']);
  assert.equal(pulled,false);
  await it.return();
});
test('strict quote placement and logical error positions',async () => {
  for (const bad of ['a"','"abc','"ok" ', 'a\rb','a\r']) {
    await assert.rejects(parse('"1\n2",3\r\n'+bad),{record:2,code:'csv'});
  }
});
test('tombstones, numeric order, ties, precision and reordered headers', () => {
  const {file,run,out,dir} = setup();
  writeFileSync(file,header+'b,10,put,1.5,x\na,1,put,5,y\nb,9,put,0,bad\nz,1,delete,,\nC,1,delete,,\n');
  const p = run([file,'-'],'label,op,price,id,rev\r\n,delete,,a,1\n"☕\n""tea""",put,0.09,C,2\na,put,9007199254740993.12,b,10');
  success(p,{read:8,live:2,deleted:2,totalCents:'900719925474099321'});
  const expected = [{id:'C',rev:'2',cents:'9',label:'☕\n"tea"'},{id:'b',rev:'10',cents:'900719925474099312',label:'a'}];
  assert.equal(readFileSync(out,'utf8'),expected.map(x=>JSON.stringify(x)+'\n').join(''));
  assert.deepEqual(readdirSync(dir).sort(),['input','out']);
});
test('late errors never publish and preserve logical record numbers', () => {
  const {file,run,out,dir} = setup();
  writeFileSync(file,header+'a,8,put,1,fine\n');
  for (const [data,record,code] of [
    ['',1,'header'],['id,rev,op,op,label',1,'header'],[header+'a,2,put,1,"a\nb"\na,1,put,00.5,x',3,'row'],
    [header+'a,2,put,1,"x"z',2,'csv'],[header+'a,01,put,1,x',2,'row'],[header+'a,4,delete,,x',2,'row'],
    [header+'a,4,put,1.101,y',2,'row'],[header+'x,4,put,3',2,'row'],[null,0,'io']
  ]) {
    const p = run([file,data === null ? file+'.missing' : '-'],data ?? '');
    assert.equal(p.status,2,p.stderr.slice(-200));
    assert.equal(p.stdout,'');
    assert.deepEqual(JSON.parse(p.stderr),{source:2,record,code});
    assert.equal(readFileSync(out,'utf8'),'old');
    assert.deepEqual(readdirSync(dir).sort(),['input','out']);
  }
});
test('same input and output path with revisions beyond Number precision', () => {
  const {out,run} = setup();
  writeFileSync(out,header+'x,9007199254740993,put,2.3,yes\nx,9007199254740992,delete,,');
  success(run([out]),{read:2,live:1,deleted:0,totalCents:'230'});
  assert.equal(readFileSync(out,'utf8'),'{"id":"x","rev":"9007199254740993","cents":"230","label":"yes"}\n');
});
test('successful empty import', () => {
  const {out,run} = setup();
  success(run(['-'],header),{read:0,live:0,deleted:0,totalCents:'0'});
  assert.equal(readFileSync(out,'utf8'),'');
});
test('bounded heap, late replacements and full sorted output', () => {
  const {file,run,out,dir} = setup();
  const key = i => 'sku'+String(i).padStart(6,'0');
  writeFileSync(file,header);
  let block = '';
  for (let i=149999;i>=0;i--) {
    block += key(i)+',7,put,0.01,'+'x'.repeat(80)+'\n';
    if (i%1000 === 0) { appendFileSync(file,block); block=''; }
  }
  for (let i=0;i<150000;i+=3) block += key(i)+',7,delete,,\n';
  success(run([file,'-'],header+block),{read:200000,live:100000,deleted:50000,totalCents:'100000'});
  const lines = readFileSync(out,'utf8').split('\n');
  assert.equal(lines.length,100001);
  for (let i=0,j=0;i<150000;i++) if (i%3) {
    assert.equal(lines[j++],JSON.stringify({id:key(i),rev:'7',cents:'1',label:'x'.repeat(80)}));
  }
  assert.deepEqual(readdirSync(dir).sort(),['input','out']);
});
