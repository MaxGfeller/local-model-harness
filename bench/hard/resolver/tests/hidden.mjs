import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from '/app/resolve.mjs';
import { satisfies } from '/app/range.mjs';

const v = '1.0.0', w = '2.0.0';
const one = (manifest={}) => ({[v]:manifest});
const deps = (...names) => one({deps:Object.fromEntries(names.map(n => [n,'*']))});
const impossible = {error:'unsatisfiable'};
const solve = (registry, options={}) => resolve({registry,roots:{a:'*'},...options});

test('numeric order, caret boundaries and whitespace', () => {
  for (const [version,range,want] of [
    ['0.0.4','^0.0.3',false],['0.0.0','^0.0.0',true],['0.2.11','^0.2.3',true],
    ['0.3.0','^0.2.3',false],['3.11.0','~3.10.8',false],['3.10.12','~3.10.8',true],
    ['1.10.0','  =0.0.1 || >1.9.3    <=1.10.0 ',true], [w,'^1.9.9',false],
    [w,'* <2.0.0',false], [v,'1.0.0 || ',false], [v,'01.0.0',false]
  ]) assert.equal(satisfies(version,range),want,range);
});
test('unused manifests and malformed disjunctions', () => {
  for (const range of ['','^1.0.0 || x','>= 2.0.0','1.0','2.0.0-beta','* ||','01.1.1']) {
    assert.deepEqual(solve({a:one(),b:one({peers:{c:range}})}),{error:'range',range});
  }
});
test('late requirements and rollback of discarded branches', () => {
  const a = {[w]:{deps:{ghost:'*'}},[v]:{deps:{c:'*'}}};
  const b = one({deps:{a:v}});
  const result = solve({a,b,c:one(),ghost:one()}, {roots:{b:'*',a:'*'}});
  assert.deepEqual(result,{lock:{a:v,b:v,c:v},groups:[['c'],['a'],['b']],rebuild:[['c'],['a'],['b']]});
});
test('optional activation depends only on eligible matching releases', () => {
  const a = one({optional:{b:'*',c:w,d:'*'},conflicts:{b:v}});
  const b = one({platforms:['win']});
  assert.deepEqual(solve({a,b,c:one()}).lock,{a:v});
  assert.deepEqual(solve({a,b,c:one()},{platform:'win'}),impossible);
  assert.deepEqual(solve({a,b:one({deps:{missing:'*'}})}),impossible);
});
test('peers constrain without adding build edges', () => {
  const a = one({peers:{z:v}});
  const z = {[v]:{},[w]:{}};
  assert.deepEqual(solve({a,z}).lock,{a:v});
  const result = solve({a,z},{roots:{a:'*',z:'*'},locked:{a:v}});
  assert.deepEqual(result,{lock:{a:v,z:v},groups:[['a'],['z']],rebuild:[['z']]});
  assert.deepEqual(solve({a,z:one({conflicts:{a:'*'}})},{roots:{a:'*',z:'*'}}),impossible);
});
test('locks, selective updates, numeric preference and no mutation', () => {
  const releases = {[v]:{},'1.10.0':{},'1.9.2':{}};
  const request = {registry:{a:releases,b:releases},roots:{a:'*',b:'*'},locked:{a:v,b:v},update:['b']};
  const saved = structuredClone(request);
  assert.deepEqual(resolve(request),{lock:{a:v,b:'1.10.0'},groups:[['a'],['b']],rebuild:[['b']]});
  assert.deepEqual(request,saved);
});
test('cycles, self-dependency and dirty propagation', () => {
  const registry = {a:deps('b','d'),b:deps('c'),c:deps('b','c'),d:deps('e'),e:one()};
  const locked = {a:v,b:v,c:v,d:v,e:v,x:w};
  assert.deepEqual(solve(registry,{locked,changed:['c','x']}),{
    lock:{a:v,b:v,c:v,d:v,e:v},groups:[['b','c'],['e'],['d'],['a']],rebuild:[['b','c'],['a']]
  });
  assert.deepEqual(solve({a:one({deps:{a:w}})}),impossible);
});
test('reconsider ordering after each group and rebuild optional consumers', () => {
  const a = one({optional:{b:'*'}});
  const roots = {a:'*',c:'*'}, locked = {a:v,b:v,c:v};
  const r = solve({a,b:one(),c:one()},{roots,locked,changed:['b']});
  assert.deepEqual(r,{lock:locked,groups:[['b'],['a'],['c']],rebuild:[['b'],['a']]});
});
test('seeded conflict networks match exhaustive enumeration', () => {
  // Bit i encodes candidate preference, highest bit is the earliest name.
  const names = [...'abcdefg'];
  const roots = Object.fromEntries(names.map(n=>[n,'*']));
  let seed = 43;
  const next = n => (seed = seed * 16807 % 2147483647) % n;
  for (let i=0;i<36;i++) {
    const registry = {};
    for (const name of names) {
      registry[name] = {};
      for (const version of [v,w]) {
        const other = names[next(names.length)];
        registry[name][version] = {conflicts:{[other]:next(2) ? v : w}};
      }
    }
    let expected;
    for (let bits=127;bits>=0;bits--) {
      const choice = Object.fromEntries(names.map((n,j)=>[n,bits & (64 >> j) ? w : v]));
      if (names.every(n => Object.entries(registry[n][choice[n]].conflicts).every(([k,r]) => choice[k] !== r))) {
        expected = choice;
        break;
      }
    }
    const r = resolve({registry,roots});
    assert.deepEqual(expected ? r.lock : r,expected ?? impossible);
  }
});
test('cli and object-like names', () => {
  const p = spawnSync(process.execPath,['/app/cli.mjs'],{
    input:JSON.stringify({roots:{constructor:'*'},registry:{constructor:one()}}),encoding:'utf8',timeout:5000
  });
  assert.equal(p.status,0);
  assert.deepEqual(JSON.parse(p.stdout),{lock:{constructor:v},groups:[['constructor']],rebuild:[['constructor']]});
});
