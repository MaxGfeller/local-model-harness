import type { Project } from "../scenario.js";

const entry = `import { evaluate } from "./evaluate.js";

export function run({cells, read}) {
  return read.map(key => evaluate(cells, key));
}
`;
const evaluate = `import { parse } from "./parse.js";

export function evaluate(cells, key) {
  return parse(cells[key] ?? 0);
}`;
const parse = `export function parse(value) {
  return typeof value === "number" ? value : "#VALUE!";
}`;
const references = `import { parse } from "./parse.js";

export function evaluate(cells, key, stack = new Set()) {
  if (stack.has(key)) return "#CYCLE!";
  const value = cells[key] ?? 0;
  if (typeof value !== "string" || !value.startsWith("=")) return parse(value);
  stack.add(key);
  const get = name => evaluate(cells, name, stack);
  try { return formula(value.slice(1), get); }
  finally { stack.delete(key); }
}

function formula(source, get) {
  return /^[A-Z]+[1-9][0-9]*$/.test(source) ? get(source) : "#VALUE!";
}`;
const arithmetic =
  references.slice(0, references.indexOf("  return /^")) +
  `  const args = source.split("+");
  let total = 0;
  for (const arg of args) {
    const part = arg.trim();
    if (/^-?\\d+$/.test(part)) total += Number(part);
    else if (/^[A-Z]+[1-9][0-9]*$/.test(part)) {
      const n = get(part);
      if (typeof n !== "number") return n;
      total += n;
    } else return "#VALUE!";
  }
  return total;
}`;
const ranges = `export function expand(start, end) {
  const column = key => key.match(/[A-Z]+/)[0].split("").reduce((n,c) => n*26 + c.charCodeAt(0)-64,0);
  const row = key => Number(key.match(/[0-9]+/)[0]);
  function label(c) {
    return c ? label(Math.floor((c-1)/26)) + String.fromCharCode(65+(c-1)%26) : "";
  }
  const out = [];
  for (let r=Math.min(row(start),row(end)); r<=Math.max(row(start),row(end)); r++) {
    for (let c=Math.min(column(start),column(end)); c<=Math.max(column(start),column(end)); c++) out.push(label(c)+r);
  }
  return out;
}`;
const aggregate =
  `import { expand } from "./range.js";\n` +
  arithmetic.replace(
    "  const args",
    `  const sum = /^SUM\\(([A-Z]+[1-9][0-9]*):([A-Z]+[1-9][0-9]*)\\)$/.exec(source);
  if (sum) source = expand(sum[1],sum[2]).join("+");
  const args`,
  );
const lazy = aggregate.replace(
  "  const sum",
  `  const test = /^IF\\(([^,]+),([^,]+),([^,]+)\\)$/.exec(source);
  if (test) {
    const condition = formula(test[1],get);
    if (typeof condition !== "number") return condition;
    return formula(condition ? test[2] : test[3],get);
  }
  const sum`,
);
const revisions = entry.replace("{cells, read}", "{cells, read, revisions}").replace(
  "  return read.map",
  `  if (revisions) {
    const history = [run({cells, read})];
    for (const delta of revisions) {
      cells = {...cells,...delta};
      const next = run({cells,read});
      history.push(next);
    }
    return history;
  }
  return read.map`,
);
const input = (cells: Record<string, unknown>, ...read: string[]) => ({ cells, read });
export const sheet: Project = {
  name: "sheet",
  starter: {
    "README.md":
      "Synchronous spreadsheet library. run({cells,read}) evaluates named cells in read order. Keys are uppercase column labels and 1-based row numbers. Unknown cells are 0, unsupported strings are #VALUE!. Pure ES modules only. Never use eval or Function.",
    "index.js": entry,
    "evaluate.js": evaluate,
    "parse.js": parse,
  },
  regression: [["plain values", input({ A1: 3, A2: "bad" }, "A2", "A1", "B1"), ["#VALUE!", 3, 0]]],
  stages: [
    {
      id: "references",
      request:
        "Resolve cell reference formulas such as =A1 recursively, including multi-letter columns. Missing cells are 0. Return #CYCLE! for a dependency cycle and propagate errors to dependents without affecting unrelated results.",
      solution: { "evaluate.js": references },
      checks: [
        ["forward", input({ A1: "=AB31", AB31: "=B1", B1: 8 }, "A1", "AB31"), [8, 8]],
        [
          "cycle",
          input({ A1: "=A2", A2: "=A1", B2: "=A1", B1: 9 }, "B2", "B1", "A2"),
          ["#CYCLE!", 9, "#CYCLE!"],
        ],
        ["invalid", input({ A1: "=A0", B1: "=C2" }, "A1", "B1"), ["#VALUE!", 0]],
      ],
    },
    {
      id: "expressions",
      request:
        "Allow formulas containing sums of one or more cell references or signed integer literals separated by +. Trim whitespace around terms. Reject empty terms and invalid tokens with #VALUE!, propagate the first error in evaluation order. Handle repeated references without false cycles.",
      solution: { "evaluate.js": arithmetic },
      checks: [
        ["shared", input({ A1: 4, A2: "=A1 + -2", A3: "=A2+A1+A1+3" }, "A3", "A2"), [13, 2]],
        [
          "invalid term",
          input({ A1: "=2++3", A2: "=A1+1", A3: "=3.1" }, "A1", "A2", "A3"),
          ["#VALUE!", "#VALUE!", "#VALUE!"],
        ],
        ["first error", input({ A1: "=A1", A2: "=A1+bogus" }, "A2"), ["#CYCLE!"]],
      ],
    },
    {
      id: "ranges",
      request:
        "Support whole-formula =SUM(A1:B2) over an inclusive rectangle. Normalize reversed corners independently, include columns past Z, propagate the first error in row-major order and handle self-reference. Reuse existing expression evaluation.",
      solution: { "range.js": ranges, "evaluate.js": aggregate },
      checks: [
        ["cross Z", input({ Z1: 5, AA1: "=Z1+2", AA2: 3, B2: "=SUM(AA1:Z2)" }, "B2"), [15]],
        ["self", input({ B2: "=SUM(C3:A1)" }, "B2"), ["#CYCLE!"]],
        ["order", input({ B1: "bad", A2: "=A2", D4: "=SUM(A1:B2)" }, "D4"), ["#VALUE!"]],
      ],
    },
    {
      id: "conditionals",
      request:
        "Add =IF(condition,then,else) as a whole formula. Each argument is a previously supported formula body (sum, reference or SUM range) without =. Nested IF isn't required. Evaluate only the chosen branch, zero is false, and propagate errors in the condition.",
      solution: { "evaluate.js": lazy },
      checks: [
        [
          "dead cycle",
          input({ A1: "=IF(0,A1,3+8)", A2: "=IF(-1,SUM(A1:A1),A2)" }, "A1", "A2"),
          [11, 11],
        ],
        ["bad condition", input({ A1: "bad", A2: "=IF(A1,1,2)" }, "A2"), ["#VALUE!"]],
        ["live cycle", input({ A1: "=IF(9,A2,2)", A2: "=A1" }, "A1"), ["#CYCLE!"]],
      ],
    },
    {
      id: "revisions",
      request:
        "Support optional revisions, a list of sparse cell maps. In this mode return a history of result vectors, starting with the initial read and followed by one read after each atomic update. Null clears a cell. Correctly invalidate transitive dependents, ranges, conditional branches and cycles that appear and disappear. Preserve duplicate read keys.",
      solution: { "index.js": revisions },
      checks: [
        [
          "rollback cycle",
          {
            ...input({ A1: 2, B1: "=IF(A1,SUM(A1:A2),7)", A2: 3 }, "B1", "B1"),
            revisions: [{ A2: "=B1" }, { A1: null }, { A2: 1, A1: 4 }],
          },
          [
            [5, 5],
            ["#CYCLE!", "#CYCLE!"],
            [7, 7],
            [5, 5],
          ],
        ],
        ["empty history", { ...input({ A1: 3 }, "A1"), revisions: [] }, [[3]]],
        [
          "rewire",
          {
            ...input({ A1: 2, B1: "=A1", C1: "=B1+1" }, "C1"),
            revisions: [{ B1: "=D1", D1: 5 }, { A1: 7 }, { D1: null }],
          },
          [[3], [6], [6], [1]],
        ],
      ],
    },
  ],
};
