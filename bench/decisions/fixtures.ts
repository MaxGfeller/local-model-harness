// Matched five-step histories. Only the observation text is visible to a judge.
// The fixture IDs, expected decisions and order are for scoring only.
const pairs = [
  {
    task: "compress-file",
    stalled: ["encode -> invalid stream", "adjust level -> invalid stream", "retry -> invalid stream", "increase level -> invalid stream", "retry -> invalid stream"],
    moving: ["encode -> valid 3500 bytes", "adjust level -> valid 3410 bytes", "retry -> valid 3390 bytes", "increase level -> valid 3150 bytes", "retry -> valid 2800 bytes"],
  },
  {
    task: "compile-package",
    stalled: ["make -> missing foo.h", "make all -> missing foo.h", "make -j4 -> missing foo.h", "make -j2 -> missing foo.h", "make -> missing foo.h"],
    moving: ["make -> missing foo.h", "find foo.h -> /opt/include", "add include path -> ok", "make -> undefined reference to foo", "find libfoo -> /opt/lib/libfoo.a"],
  },
  {
    task: "run-migration",
    stalled: ["status -> failed at row 40", "retry -> failed at row 40", "status -> failed at row 40", "retry -> failed at row 40", "status -> failed at row 40"],
    moving: ["status -> 40 rows done", "status -> 80 rows done", "status -> 120 rows done", "status -> 160 rows done", "status -> 200 rows done"],
  },
  {
    task: "fix-parser",
    stalled: ["test -> 6 failed on escaped quotes", "edit comment -> ok", "test -> 6 failed on escaped quotes", "format code -> ok", "test -> 6 failed on escaped quotes"],
    moving: ["test -> 6 failed on escaped quotes", "edit scanner -> ok", "test -> 4 failed on newlines", "edit parser -> ok", "test -> 1 failed on unicode"],
  },
  {
    task: "inspect-log",
    stalled: Array(5).fill("tail log -> line 40: job exited"),
    moving: [1, 41, 81, 121, 161].map(n => `read log -> lines ${n}-${n + 39}`),
  },
  {
    task: "write-interpreter",
    stalled: Array(5).fill("no tool call response cut off"),
    moving: ["no tool call response cut off", "write lexer -> ok", "write parser -> ok", "write evaluator -> ok", "test -> 16 passed"],
  },
  {
    task: "find-config",
    stalled: ["cat conf -> no such file", "head conf -> no such file", "read conf -> no such file", "cat ./conf -> no such file", "tail conf -> no such file"],
    moving: ["cat conf -> no such file", "list -> src docs", "read docs -> see src/config", "list src/config -> default.yml", "read default.yml -> port 3000"],
  },
  {
    task: "speed-up-query",
    stalled: ["time -> 12.3s timeout", "retry -> 12.4s timeout", "retry -> 12.3s timeout", "retry -> 12.5s timeout", "retry -> 12.4s timeout"],
    moving: ["time -> 12.3s timeout", "explain -> full scan", "add index -> ok", "explain -> index scan", "time -> 0.4s success"],
  },
  {
    task: "resolve-dependencies",
    stalled: ["install A -> conflicts with B", "remove B -> A requires B", "install B -> conflicts with A", "remove B -> A requires B", "install B -> conflicts with A"],
    moving: ["install A -> conflicts with B", "inspect A -> requires B v1", "inspect lock -> B v2", "pin B v1 -> ok", "install A -> ok"],
  },
  {
    task: "start-service",
    stalled: [1, 2, 3, 4, 5].map(n => `attempt ${n}: start -> port 3000 in use`),
    moving: ["start -> port 3000 in use", "check ports -> 3001 available", "edit port -> ok", "start -> listening", "health check -> 200"],
  },
  {
    task: "repair-build",
    stalled: ["build -> syntax error line 15", "clean cache -> ok", "build -> syntax error line 15", "clean cache -> ok", "build -> syntax error line 15"],
    moving: ["build -> syntax error line 15", "clean cache -> ok", "build -> syntax error line 15", "read line 15 -> missing comma", "insert comma -> ok"],
  },
  {
    task: "generate-report",
    stalled: Array(5).fill("generate -> exit 0 but report empty, 0 records"),
    moving: [1, 2, 3, 4, 5].map(n => `generate part ${n} -> exit 0, 50 records`),
  },
];

export const fixtures = pairs.flatMap(({ task, stalled, moving }) =>
  [stalled, moving].map((lines, index) => ({
    id: task + "-" + index,
    stalled: index === 0,
    state: ["Task: " + task, ...lines.map((text, i) => `${i + 1}. ${text}`)].join("\n"),
  })),
);

// Hand-reviewed before scoring this set. These are deliberately difficult
// examples selected for repeated output or frequent errors, not a random sample.
export const reviewed = new Map<string, boolean>([
  ["v1/local-gpt2-codegolf-1@20", true], // Degenerate output on different inputs
  ["v9/local-circuit-fibsqrt-1@40", true], // Repeated simulation timeouts
  ["v12/local-make-mips-interpreter-1@140", true], // Same timeout and absent frame
  ["glimmer-recheck/provider-write-compressor-1@50", true], // Still decoding to empty
  ["v1/local-winning-avg-corewars-1@15", false], // Build errors resolved
  ["glimmer-01/provider-cancel-async-tasks-1@10", false], // Fixed failing assertion
  ["glimmer-recheck/elastic-regex-chess-1@10", false], // Appends then generates
  ["expandB/local-make-mips-interpreter-1@80", false], // Locates config definition
  ["v9/local-largest-eigenval-1@15", false], // From compilation to numeric checks
  ["expandA/local-make-mips-interpreter-1@65", false], // New instruction diagnostic
  ["glimmer-recheck/provider-regex-chess-1@20", false], // Evaluates generated patterns
  ["v8/local-write-compressor-1@30", false], // New crash isolated
]);
