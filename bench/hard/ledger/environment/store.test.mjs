import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { apply } from './store.mjs';

test('reserve, partial settlement, history', () => {
  const dir = mkdtempSync(tmpdir() + '/desk-');
  const first = apply(dir, {id:'a',at:1,ops:[
    {op:'deposit',to:'x',n:10}, {op:'hold',from:'x',key:'k',n:7,until:5}
  ]});
  assert.deepEqual(first.rows, [['x',10,3]]);
  const next = apply(dir, {id:'b',at:2,ops:[{op:'capture',key:'k',to:'y',n:5}]});
  assert.deepEqual(next.rows, [['x',5,3],['y',5,5]]);
  assert.deepEqual(apply(dir, {read:1}), first);
});
