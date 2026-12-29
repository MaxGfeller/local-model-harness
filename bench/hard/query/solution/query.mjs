const fail = (code='syntax') => { throw Object.assign(new Error(code),{code}); };
const get = (row,k) => Object.hasOwn(row,k) ? row[k] : null;
const compare = (a,b) => a < b ? -1 : a > b ? 1 : 0;
const rank = x => ({number:0,string:1,boolean:2})[typeof x];

function tokens(text) {
  const re = /\s+|[A-Za-z_]\w*|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|"(?:[^"\\]|\\.)*"|!=|<=|>=|[|(),$*=<>]/gy;
  const out = [];
  while (re.lastIndex < text.length) {
    const match = re.exec(text);
    if (!match) fail();
    if (match[0].trim()) out.push(match[0]);
  }
  return out;
}

function join(rows, right, x, y, prefix) {
  const index = new Map();
  const keys = new Set();
  for (const row of right) {
    for (const k of Object.keys(row)) keys.add(k);
    const id = get(row,y);
    if (id === null) continue;
    if (!index.has(id)) index.set(id,[]);
    index.get(id).push(row);
  }
  return rows.flatMap(row => (index.get(get(row,x)) ?? [{}]).map(match => ({
    ...row,...Object.fromEntries(Array.from(keys,k => [prefix+'_'+k,get(match,k)]))
  })));
}

function compute(rows,{fn,key}) {
  if (key === '*') return rows.length;
  const values = rows.map(row => get(row,key));
  if (fn === 'count') return values.filter(v => v !== null).length;
  const numbers = values.filter(Number.isFinite);
  if (!numbers.length) return null;
  if (fn === 'min') return numbers.reduce((a,b)=>Math.min(a,b));
  if (fn === 'max') return numbers.reduce((a,b)=>Math.max(a,b));
  const sum = numbers.reduce((a,b)=>a+b);
  return fn === 'sum' ? sum : sum/numbers.length;
}

function aggregate(rows,metrics,keys) {
  const groups = new Map();
  if (!keys.length) groups.set('[]',[]);
  for (const row of rows) {
    const id = JSON.stringify(keys.map(k=>get(row,k)));
    if (!groups.has(id)) groups.set(id,[]);
    groups.get(id).push(row);
  }
  return Array.from(groups.values(), group => Object.fromEntries([
    ...keys.map(k=>[k,get(group[0],k)]), ...metrics.map(m=>[m.alias,compute(group,m)])
  ]));
}

export function compile(text) {
  const input = tokens(text);
  const tables = new Set(), params = new Set(), stages = [];
  let i = 0;
  const eat = token => input[i] === token && (++i > 0);
  const need = token => eat(token) || fail();
  function name(set) {
    const key = input[i++];
    if (!key || !/^[A-Za-z_]\w*$/.test(key)) fail();
    set?.add(key);
    return key;
  }
  function uint() {
    const n = input[i++];
    if (!/^(0|[1-9]\d*)$/.test(n) || !Number.isSafeInteger(Number(n))) fail();
    return Number(n);
  }
  function list(parse) {
    const values = [parse()];
    while (eat(',')) values.push(parse());
    return values;
  }
  function unique(names) { if (new Set(names).size !== names.length) fail(); }

  // Compile to closures over immutable operands. null is the third truth value.
  function value() {
    if (eat('$')) {
      const key = name(params);
      return (_,p) => p[key];
    }
    const token = input[i];
    if (/^["0-9-]/.test(token) || ['true','false','null'].includes(token)) {
      i++;
      let v;
      try { v = JSON.parse(token); } catch { fail(); }
      if (typeof v === 'number' && !Number.isFinite(v)) fail();
      return () => v;
    }
    const key = name();
    return r => get(r,key);
  }
  function factor() {
    if (eat('not')) {
      const f = factor();
      return (r,p) => { const x = f(r,p); return x === null ? null : !x; };
    }
    if (eat('(')) {
      const f = expr();
      need(')');
      return f;
    }
    const left = value();
    if (eat('is')) {
      const negate = eat('not');
      need('null');
      return (r,p) => (left(r,p) === null) !== negate;
    }
    const op = input[i++];
    if (!['=','!=','<','>','<=','>='].includes(op)) fail();
    const right = value();
    return (r,p) => {
      const a = left(r,p), b = right(r,p);
      if (a === null || b === null || typeof a !== typeof b) return null;
      return ({'=':a===b,'!=':a!==b,'<':a<b,'>':a>b,'<=':a<=b,'>=':a>=b})[op];
    };
  }
  function chain(word,parse,dominant) {
    const parts = [parse()];
    while (eat(word)) parts.push(parse());
    return (r,p) => {
      const results = parts.map(f=>f(r,p));
      return results.includes(dominant) ? dominant : results.includes(null) ? null : !dominant;
    };
  }
  const expr = () => chain('or',()=>chain('and',factor,false),true);
  need('from');
  const source = name(tables);
  while (eat('|')) {
    if (eat('where')) {
      const filter = expr();
      stages.push((rows,t,p)=>rows.filter(row=>filter(row,p) === true));
    } else if (eat('left')) {
      const other = name(tables);
      need('on');
      const x = name();
      need('=');
      const y = name();
      need('as');
      const prefix = name();
      stages.push((rows,t)=>join(rows,t[other],x,y,prefix));
    } else if (eat('stats')) {
      const metrics = list(() => {
        const fn = name();
        if (!['count','sum','avg','min','max'].includes(fn)) fail();
        need('(');
        const key = fn === 'count' && eat('*') ? '*' : name();
        need(')'); need('as');
        return {fn,key,alias:name()};
      });
      const keys = eat('by') ? list(name) : [];
      unique([...keys,...metrics.map(m => m.alias)]);
      stages.push(rows=>aggregate(rows,metrics,keys));
    } else if (eat('keep')) {
      const cols = list(() => {
        const key = name();
        return [key,eat('as') ? name() : key];
      });
      unique(cols.map(([,alias])=>alias));
      stages.push(rows=>rows.map(row=>Object.fromEntries(cols.map(([k,a])=>[a,get(row,k)]))));
    } else if (eat('sort')) {
      const order = list(() => {
        const key = name();
        const dir = eat('desc') ? -1 : 1;
        if (dir === 1) eat('asc');
        return {key,dir};
      });
      stages.push(rows=>rows.slice().sort((x,y)=>{
        for (const {key,dir} of order) {
          const a = get(x,key), b = get(y,key);
          if (a === b) continue;
          if (a === null || b === null) return a === null ? 1 : -1;
          return dir * (rank(a)-rank(b) || compare(a,b));
        }
        return 0;
      }));
    } else if (eat('take')) {
      const size = uint(), offset = eat('skip') ? uint() : 0;
      stages.push(rows=>rows.slice(offset,offset+size));
    } else fail();
  }
  if (i !== input.length) fail();
  return (data,args={}) => {
    for (const key of tables) if (!Object.hasOwn(data,key)) fail('table');
    for (const key of params) if (!Object.hasOwn(args,key)) fail('param');
    return stages.reduce((rows,stage)=>stage(rows,data,args),data[source]);
  };
}

export function run({text,tables,params}) {
  return compile(text)(tables,params);
}
