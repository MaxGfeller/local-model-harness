import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { compile, run } from '/app/query.mjs';
const execute = (text,t,params) => run({text:'from t | '+text,tables:{t},params});

test('token boundaries, JSON escapes, precedence and missing fields', () => {
  const rows = [{a:'x"y',b:0},{a:'z',b:50},{a:'z',b:null},{b:10}];
  const f = compile('from t|where a="x\\"y" or b>=1e1 and not(a!=$q)|keep b as result');
  assert.deepEqual(f({t:rows},{q:'z'}),[{result:0},{result:50}]);
  assert.deepEqual(f({t:rows},{q:'Z'}),[{result:0}]);
  assert.deepEqual(execute('where b is null or b<-0.5|keep a,empty',rows),[{a:'z',empty:null}]);
});
test('truth tables for unknown comparisons', () => {
  const t = [{x:null},{x:'1'},{x:1},{x:2},{}];
  assert.deepEqual(execute('where not x!=1',t),[{x:1}]);
  assert.deepEqual(execute('where not (x=1 and false=true)',t),t);
  assert.deepEqual(execute('where not (x=1 or false=true)',t),[{x:2}]);
  assert.deepEqual(execute('where x is not null and not x=null',t),[]);
});
test('reject malformed syntax before data exists', () => {
  for (const text of ['','from','from a |','from a trailing','from a | where (q=1','from a | keep x as z,z',
    'from a | stats count(*) as z by z','from a | stats avg(*) as p','from t|take -1','from t|take 03',
    'from t|where a==1','from t|where x=1 @','from t|sort q desc asc','from t|where a="oops',
    'from t|where a=1e999','from t|where a<>1','from t|stats count(*) as c, min(t) as c']) {
    assert.throws(()=>compile(text),{code:'syntax'},text);
  }
});
test('schema checks run before evaluation and ignore inherited properties', () => {
  const f = compile('from t | where true=true or x=$toString | left r on id=k as p');
  assert.throws(()=>f({t:[]}),{code:'table'});
  assert.throws(()=>f({t:[],r:[]}),{code:'param'});
  assert.deepEqual(execute('keep constructor, __proto__ as k',[{}]),[{constructor:null,k:null}]);
  assert.deepEqual(execute('keep x as __proto__',[{x:7}]),[{['__proto__']:7}]);
});
test('one-to-many left joins preserve order, collisions and sparse columns', () => {
  const t = [{id:1,p_b:'old'},{id:'1'},{id:null}];
  const r = [{k:1,b:0},{k:null,a:'nil'},{k:1,a:1}];
  const actual = compile('from t|left r on id=k as p')({t,r});
  assert.deepEqual(actual,[
    {id:1,p_k:1,p_b:0,p_a:null},{id:1,p_k:1,p_b:null,p_a:1},
    {id:'1',p_k:null,p_b:null,p_a:null},{id:null,p_k:null,p_b:null,p_a:null}
  ]);
});
test('typed composite group keys and grouped empty input', () => {
  const t = [{x:1,y:'b'},{x:'1',y:'b'},{x:'a,b',y:'c'},{x:'a',y:'b,c'},{},{x:null}];
  const f = compile('from t|stats count(*) as n by x,y');
  assert.deepEqual(f({t}),[
    {x:1,y:'b',n:1},{x:'1',y:'b',n:1},{x:'a,b',y:'c',n:1},{x:'a',y:'b,c',n:1},{x:null,y:null,n:2}
  ]);
  assert.deepEqual(f({t:[]}),[]);
});
test('numeric metrics, nulls, booleans and global empty input', () => {
  const sql = 'stats count(*) as n,count(x) as c,sum(x) as s,avg(x) as a,min(x) as l,max(x) as h';
  assert.deepEqual(execute(sql,[]),[{n:0,c:0,s:null,a:null,l:null,h:null}]);
  assert.deepEqual(execute(sql,[{x:0},{x:9},{x:'2'},{x:-3},{x:false},{}]),[{n:6,c:5,s:6,a:2,l:-3,h:9}]);
});
test('stable mixed-type ordering, nulls last in both directions, immutable inputs', () => {
  const t = [null,1,'a',2,true,false,1,1].map((x,i)=>({x,i,k:i%2}));
  const copy = structuredClone(t);
  assert.deepEqual(execute('sort x desc,k asc | take 6 skip 2 | keep i',t),[2,3,6,1,7,0].map(i=>({i})));
  assert.deepEqual(t,copy);
});
test('join, filter, aggregate, project, aggregate again', () => {
  const text = 'from t|left p on k=id as v|where v_n>=$lo|stats sum(v_n) as total by k|sort total desc|take 2|keep total as n|stats avg(n) as value';
  const t = [1,2,2,3,4].map(k=>({k}));
  const p = [2,5,7].map((n,i)=>({id:i+1,n}));
  assert.deepEqual(run({text,tables:{t,p},params:{lo:2}}),[{value:8.5}]);
});
test('batch CLI isolates parse and runtime failures', () => {
  const input = ['{','',...['oops','from t','from a|where x=$p','from a'].map(text=>JSON.stringify({text,tables:{a:[]}}))].join('\n');
  const p = spawnSync(process.execPath,['/app/cli.mjs'],{input,encoding:'utf8',timeout:5000});
  assert.equal(p.status,0);
  assert.deepEqual(p.stdout.trim().split('\n').map(x=>JSON.parse(x)),[{error:'json'},{error:'syntax'},{error:'table'},{error:'param'},{rows:[]}]);
});
test('large join and indexed lookup', () => {
  const t = Array.from({length:20000},(_,i)=>({id:i}));
  const p = t.slice().reverse();
  const start = performance.now();
  const r = compile('from t|left p on id=id as v|stats sum(v_id) as n')({t,p});
  assert.deepEqual(r,[{n:199990000}]);
  assert.ok(performance.now()-start < 5000);
});
