# Pipes

Export compile(text) and run({text,tables,params}) from query.mjs. compile returns a reusable function (tables,params={}) => rows. run is the one-shot equivalent. Throw Error with code "syntax" on invalid text at compile time, even for an empty table. At execution throw code "table" for any missing referenced table, then "param" for any missing referenced parameter, even in an unreachable expression. Validate own keys. Tables map names to arrays of flat objects with string, finite number, boolean or null values. Params map names to the same scalars. Do not mutate inputs or leak state between executions.

node cli.mjs accepts one JSON request per nonblank line. Print {"rows":[...]} or {"error":code} on one line each and continue. Bad JSON gives "json". All requests otherwise have correct shape.

Grammar (quoted words are literal, braces repeat zero or more, brackets are optional):
  query = "from" name { "|" stage }
  stage = "where" expr
        | "left" name "on" name "=" name "as" name
        | "stats" metric {"," metric} ["by" name {"," name}]
        | "keep" name ["as" name] {"," name ["as" name]}
        | "sort" name ["asc"|"desc"] {"," name ["asc"|"desc"]}
        | "take" uint ["skip" uint]
  metric = ("count" "(" "*" ")" | ("count"|"sum"|"min"|"max"|"avg") "(" name ")") "as" name
  expr = conjunction {"or" conjunction}
  conjunction = factor {"and" factor}
  factor = "not" factor | "(" expr ")" | value ("is" ["not"] "null" | comparison value)
  comparison = "=" | "!=" | "<" | "<=" | ">" | ">="
  value = name | "$"name | JSON string, finite JSON number, true, false or null

Whitespace between tokens is optional. Tokens use longest match. Names are case sensitive [A-Za-z_][A-Za-z0-9_]*. Lowercase keywords are allowed as names where a name is required. In value position true, false and null always mean literals. At the beginning of a factor, not always means negation. uint is a canonical nonnegative safe integer token. Match the entire text. Reject duplicate output names in one keep or stats (including by names) with "syntax".

Apply stages in written order, any number of each. Field reads use own properties only. Missing fields behave as null.
- where retains only true. Compare values of the same non-null type by ordinary JS ordering/equality. Any null or type mismatch yields unknown, including !=. is null and is not null are definite. not unknown is unknown. For and, false dominates, otherwise unknown dominates true. For or, true dominates, otherwise unknown dominates false.
- left R on x = y as p expands each input row once per strictly equal non-null match of its x to R.y in right table order. Attach every own right key k as p_k, overwriting collisions. For unmatched rows retain one left row with null for every prefixed key from the union of R's columns. Fill missing right columns on matches with null too. Preserve left order. Support a 20,000 x 20,000 unique key join in 5 seconds.
- stats groups by the typed tuple in first appearance order, treating missing as null. Output just group keys and aliased metrics. Without by produce one row even on empty input. count(*) counts rows, count(field) counts non-null values. Other metrics use finite numeric values only, returning null when none. Average is sum divided by numeric count.
- keep projects specified keys and aliases (including nulls). sort is stable and lexicographic by listed fields, default ascending. Type order is number, string, boolean. Desc reverses this ordering too, except null always comes last. take n skip m drops m (default zero) then returns up to n rows.
