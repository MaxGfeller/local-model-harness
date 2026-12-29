import test from 'node:test';
import assert from 'node:assert/strict';
import { records } from './csv.mjs';

test('records span chunks', async () => {
  const out = [];
  for await (const row of records([Buffer.from('a,"b,'),Buffer.from('c"\r\nx,y')])) out.push(row);
  assert.deepEqual(out,[['a','b,c'],['x','y']]);
});
