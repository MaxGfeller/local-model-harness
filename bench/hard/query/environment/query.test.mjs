import test from 'node:test';
import assert from 'node:assert/strict';
import { compile } from './query.mjs';

test('filter and aggregate', () => {
  const f = compile('from orders | where cost >= $lo | stats sum(cost) as total by region');
  const orders = [{cost:2,region:'A'},{cost:3,region:'A'},{cost:1,region:'B'}];
  assert.deepEqual(f({orders},{lo:2}),[{region:'A',total:5}]);
  assert.deepEqual(f({orders},{lo:4}),[]);
});
test('syntax', () => assert.throws(() => compile('from orders | keep x,'),{code:'syntax'}));
