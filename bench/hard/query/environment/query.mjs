// Version 1 supported a table name without any pipeline stages.
export function compile(text) {
  const name = text.trim().split(/\s+/)[1];
  return tables => tables[name];
}

export function run({text,tables,params}) {
  return compile(text)(tables,params);
}
