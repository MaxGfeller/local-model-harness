import { StringDecoder } from 'node:string_decoder';

export async function* records(chunks) {
  const decoder = new StringDecoder('utf8');
  let first = true, state = 'start', number = 1, field = '', row = [];
  function invalid() { throw Object.assign(new Error('invalid csv'),{code:'csv',record:number}); }
  for await (const chunk of chunks) {
    for (const c of decoder.write(chunk)) {
      if (first) {
        first = false;
        if (c === '\ufeff') continue;
      }
      if (state === 'quoted') {
        if (c === '"') state = 'closed';
        else field += c;
        continue;
      }
      if (state === 'cr' && c !== '\n') invalid();
      if (c === '\r') { state = 'cr'; continue; }
      if (c === '\n' || c === ',') {
        row.push(field);
        field = '';
        state = 'start';
        if (c === '\n') {
          yield row;
          row = [];
          number++;
        }
      } else if (c === '"') {
        if (state === 'plain') invalid();
        if (state === 'closed') field += '"';
        state = 'quoted';
      } else {
        if (state === 'closed') invalid();
        state = 'plain';
        field += c;
      }
    }
  }
  if (state === 'quoted' || state === 'cr') invalid();
  if (state !== 'start' || row.length) yield [...row,field];
}
