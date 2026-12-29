import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { apply } from '/app/store.mjs';

const temp = () => mkdtempSync('/tmp/desk-');
const file = dir => dir + '/events.ndjson';
const batch = (id,at,...ops) => ({id,at,ops});
const deposit = (n,to='x') => ({op:'deposit',to,n});
const hold = (key,n,until=5,from='x') => ({op:'hold',key,n,until,from});
const move = (n,from='x',to='y') => ({op:'move',from,to,n});
const take = (n,key='a',to='y') => ({op:'capture',key,n,to});
const start = batch('one',1,deposit(20),hold('a',12));
const initial = {rev:1,at:1,rows:[['x',20,8]],holds:[['a','x',12,5]]};
function cli(dir,...commands) {
  const input = commands.map(c => typeof c === 'string' ? c : JSON.stringify(c)).join('\n');
  const p = spawnSync(process.execPath, ['/app/cli.mjs',dir], {input,encoding:'utf8',timeout:5000});
  assert.equal(p.status,0,p.stderr);
  return p.stdout.trim().split('\n').map(line => JSON.parse(line));
}

test('fresh directory, malformed input and independent restarts', () => {
  const d = temp() + '/level/dir';
  assert.deepEqual(cli(d,'   ','{',start), [{error:'json'},initial]);
  assert.deepEqual(cli(d,{read:true},{read:0},{read:2}),
    [initial,{rev:0,at:0,rows:[],holds:[]},{error:'revision'}]);
});
test('release and partial captures retain zero balances', () => {
  const d = temp();
  apply(d,start);
  assert.deepEqual(apply(d,batch('two',2,take(4),move(8))), {
    rev:2,at:2,rows:[['x',8,0],['y',12,12]],holds:[['a','x',8,5]]
  });
  assert.deepEqual(apply(d,batch('three',3,take(8),hold('a',2,9,'y'),{op:'release',key:'a'})), {
    rev:3,at:3,rows:[['x',0,0],['y',20,20]],holds:[]
  });
  assert.deepEqual(apply(d,{read:1}),initial);
});
test('expiry and prior ops roll back on rejection', () => {
  const d = temp();
  apply(d,start);
  assert.deepEqual(apply(d,batch('b',5,move(20),take(1))),{index:1,error:'missing'});
  assert.deepEqual(cli(d,{read:true}),[initial]);
  assert.equal(apply(d,batch('b',2,take(2))).rev,2);
  assert.deepEqual(apply(d,batch('c',5,move(18))).rows,[['x',0,0],['y',20,20]]);
  assert.deepEqual(apply(d,batch('d',4)),{error:'time'});
});
test('stable receipts across reordered retries and conflicts', () => {
  const d = temp();
  apply(d,start);
  apply(d,batch('two',6));
  assert.deepEqual(cli(d,{ops:[{n:20,to:'x',op:'deposit'},hold('a',12)],at:1,id:'one'},
    {...start,ops:start.ops.slice().reverse()}), [initial,{error:'conflict'}]);
  assert.deepEqual(readFileSync(file(d),'utf8').trim().split('\n').map(x => JSON.parse(x)),[start,batch('two',6)]);
});
test('first error and validation precedence', () => {
  const d = temp();
  apply(d,start);
  for (const [op,error] of [[move(0,'a','a'),'amount'],[move(9),'funds'],[move(99,'x','x'),'same'],
    [take(-1,'z'),'amount'],[take(13),'excess'],[take(13,'a','x'),'same'],[hold('a',99,1),'exists'],
    [hold('b',99,1),'deadline'],[hold('b',9),'funds'],[{op:'release',key:'z'},'missing']]) {
    assert.deepEqual(apply(d,batch('f',2,op,take(99))),{index:0,error});
  }
});
test('string keys, multiple holds, deadline reuse and sorting', () => {
  const d = temp();
  const key = '__proto__';
  apply(d,batch(key,0,deposit(12,key),hold('z',4,2,key),hold('a',7,3,key)));
  assert.deepEqual(apply(d,batch('constructor',2,hold('z',5,4,key),take(1,'a','Z'))),{
    rev:2,at:2,rows:[['Z',1,1],[key,11,0]],holds:[['a',key,6,3],['z',key,5,4]]
  });
});
test('torn final record and multibyte committed prefix', () => {
  const d = temp();
  const prefix = JSON.stringify(batch('☀',1,deposit(6))) + '\n';
  writeFileSync(file(d),prefix + JSON.stringify(batch('ghost',2,deposit(9))));
  assert.equal(apply(d,{read:true}).rev,1);
  assert.equal(cli(d,batch('ok',2,move(6)))[0].rev,2);
  const bytes = readFileSync(file(d),'utf8');
  assert.ok(bytes.startsWith(prefix) && bytes.endsWith('\n'));
  assert.deepEqual(bytes.trim().split('\n').map(x=>JSON.parse(x)),[batch('☀',1,deposit(6)),batch('ok',2,move(6))]);
});
test('corrupt complete record is never repaired silently', () => {
  const d = temp();
  apply(d,start);
  appendFileSync(file(d),'{\n');
  const bytes = readFileSync(file(d));
  assert.deepEqual(cli(d,start,{read:0}),[{error:'corrupt'},{error:'corrupt'}]);
  assert.deepEqual(readFileSync(file(d)),bytes);
});
test('many revisions with restarts and no-op batches', () => {
  const d = temp();
  const ops = Array.from({length:80},(_,i) => batch('v'+i,i,deposit(i+1),move(i+1)));
  assert.deepEqual(cli(d,...ops).map(x => x.rev),ops.map((_,i)=>i+1));
  for (const i of [20,3,65,80]) {
    assert.deepEqual(apply(d,{read:i}).rows,[['x',0,0],['y',i*(i+1)/2,i*(i+1)/2]]);
  }
});
