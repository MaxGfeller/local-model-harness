import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from './resolve.mjs';
import { satisfies } from './range.mjs';

test('ranges', () => {
  assert.equal(satisfies('1.10.3','>=1.9.0 <2.0.0 || 3.0.0'),true);
  assert.equal(satisfies('0.2.0','^0.1.9'),false);
});
test('first viable lock and build order', () => {
  const registry = {
    a:{'2.0.0':{deps:{b:'2.0.0'}},'1.0.0':{deps:{b:'*'}}},
    b:{'1.0.0':{}}
  };
  assert.deepEqual(resolve({registry,roots:{a:'*'}}), {
    lock:{a:'1.0.0',b:'1.0.0'},groups:[['b'],['a']],rebuild:[['b'],['a']]
  });
});
