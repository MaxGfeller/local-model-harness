const component = '(0|[1-9][0-9]*)';
const atom = new RegExp('^(<=|>=|[=<>~^])?' + [component,component,component].join('\\.') + '$');

export function compile(range) {
  const alternatives = [];
  for (const branch of range.split('||')) {
    const tests = [];
    for (const token of branch.trim().split(/\s+/)) {
      if (token === '*') continue;
      const match = atom.exec(token);
      if (!match) return null;
      const [,op='=',...parts] = match;
      const lower = parts.map(Number);
      if (lower.some(n => !Number.isSafeInteger(n))) return null;
      tests.push(v => {
        const diff = v.findIndex((n,i) => n !== lower[i]);
        const order = diff < 0 ? 0 : v[diff] - lower[diff];
        if (op === '^' || op === '~') {
          const keep = op === '~' ? 2 : (lower[0] ? 1 : lower[1] ? 2 : 3);
          return order >= 0 && lower.slice(0,keep).every((n,i) => n === v[i]);
        }
        return ({'=':order===0,'<':order<0,'>':order>0,'<=':order<=0,'>=':order>=0})[op];
      });
    }
    alternatives.push(tests);
  }
  return version => {
    const parts = version.split('.').map(Number);
    return alternatives.some(branch => branch.every(test => test(parts)));
  };
}

export function satisfies(version,range) {
  return compile(range)?.(version) ?? false;
}
