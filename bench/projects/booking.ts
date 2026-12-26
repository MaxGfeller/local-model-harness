import type { Project } from "../scenario.js";

const entry = `import { expand } from "./series.js";
import { gaps } from "./intervals.js";

export function run({ window, busy, ...options }) {
  return gaps(window, expand(busy, window), options);
}`;
const series = `export function expand(busy, window) {
  return busy;
}`;
const gaps = `export function gaps([start,end], rows, options) {
  const free = [];
  let now = start;
  for (const [a,b] of rows) {
    if (a>now) free.push([now,a]);
    now = b;
  }
  if (now < end) free.push([now,end]);
  return free;
}`;
const merged = gaps
  .replace("of rows", "of [...rows].sort((x,y)=>x[0]-y[0])")
  .replace(
    "    if (a>now)",
    `    if (a>=b || b<=now || a>=end) continue;
    if (a>now)`,
  )
  .replace("now = b", "now = Math.max(now,b)");
const repeated = `export function expand(busy, window) {
  return busy.flatMap(row => {
    if (Array.isArray(row)) return [row];
    const out = [];
    for (let i=0; i<row.count; i++) {
      const start = row.start + i*row.every;
      if (!row.skip?.includes(i)) out.push([start,start+row.duration]);
    }
    return out;
  });
}`;
const slots = `export function slots(free, { duration, step=1, origin=0 }) {
  if (!duration) return free;
  const out = [];
  for (const [a,b] of free) {
    for (let t=origin+Math.ceil((a-origin)/step)*step;t+duration<=b;t+=step) out.push([t,t+duration]);
  }
  return out;
}`;
const withSlots =
  `import { slots } from "./slots.js";\n` +
  entry.replace("return gaps", "return slots(gaps").replace("options);", "options),options);");
const quorum = `import { gaps } from "./intervals.js";
import { expand } from "./series.js";

export function overlap(window, calendars, minimum) {
  const changes = new Map();
  const bump = (t,n) => changes.set(t,(changes.get(t) ?? 0)+n);
  for (const rows of calendars) {
    for (const [a,b] of gaps(window, expand(rows,window), {})) {
      bump(a,1);
      bump(b,-1);
    }
  }
  const free = [];
  let active=0, start;
  for (const [time,n] of [...changes].sort(([a],[b]) => a-b)) {
    const prev=active;
    active+=n;
    if (prev<minimum && active>=minimum) start=time;
    if (prev>=minimum && active<minimum) free.push([start,time]);
  }
  return free;
}`;
const combined =
  `import { overlap } from "./quorum.js";\n` +
  withSlots.replace(
    "  return slots",
    `  if (options.calendars) return slots(overlap(window,options.calendars,options.minimum),options);
  return slots`,
  );
const buffered = repeated
  .replace("busy, window", "busy, window, {before=0,after=0}={}")
  .replace("  });", "  }).filter(([a,b])=>a<b).map(([a,b])=>[a-before,b+after]);");
const window = [0, 20];
const recurring = { start: -2, duration: 4, every: 6, count: 4, skip: [1] };
export const booking: Project = {
  name: "booking",
  starter: {
    "README.md":
      "Meeting planner. run({window:[start,end],busy:[[start,end],...]}) returns free intervals in chronological order. Integer minutes, half-open intervals, including negative times. Plain synchronous ES modules without packages.",
    "index.js": entry,
    "series.js": series,
    "intervals.js": gaps,
  },
  regression: [
    [
      "gap",
      { window, busy: [[4, 8]] },
      [
        [0, 4],
        [8, 20],
      ],
    ],
    ["clear", { window, busy: [] }, [window]],
  ],
  stages: [
    {
      id: "normalize",
      request:
        "Fix availability for unsorted, nested and overlapping busy intervals. Clip to the window, ignore reversed and empty intervals and merge touching ranges. Return only maximal positive-length gaps.",
      solution: { "intervals.js": merged },
      checks: [
        [
          "nested",
          {
            window,
            busy: [
              [8, 10],
              [1, 12],
              [5, 6],
              [12, 15],
            ],
          },
          [
            [0, 1],
            [15, 20],
          ],
        ],
        [
          "outside",
          {
            window,
            busy: [
              [21, 25],
              [-5, -2],
              [6, 6],
              [15, 13],
            ],
          },
          [window],
        ],
        [
          "edges",
          {
            window,
            busy: [
              [18, 25],
              [-4, 2],
            ],
          },
          [[2, 18]],
        ],
      ],
    },
    {
      id: "recurrence",
      request:
        "Allow busy entries to mix pairs with {start,duration,every,count,skip?} recurring events. Expand count starts spaced every minutes, excluding zero-based indices in skip. Count includes skipped and out-of-window occurrences.",
      solution: { "series.js": repeated },
      checks: [
        [
          "exception",
          { window, busy: [recurring, [12, 15]] },
          [
            [2, 10],
            [15, 16],
          ],
        ],
        [
          "self overlap",
          { window, busy: [{ start: 3, duration: 7, count: 3, every: 4 }] },
          [
            [0, 3],
            [18, 20],
          ],
        ],
        [
          "zero occurrences",
          { window, busy: [{ start: 0, duration: 1, count: 0, every: 1 }] },
          [window],
        ],
      ],
    },
    {
      id: "grid",
      request:
        "When duration is provided, return all fitting slots of that length, allowing overlap. Slot starts align globally to origin + k*step for any integer k, including negatives. Default origin 0, step 1. Duration and step are positive.",
      solution: { "slots.js": slots, "index.js": withSlots },
      checks: [
        [
          "aligned",
          { window, busy: [[4, 9]], duration: 4, step: 3 },
          [
            [0, 4],
            [9, 13],
            [12, 16],
            [15, 19],
          ],
        ],
        [
          "negative",
          { window: [-7, 4], busy: [], duration: 3, step: 4, origin: 1 },
          [
            [-7, -4],
            [-3, 0],
            [1, 4],
          ],
        ],
        ["narrow", { window, busy: [recurring], duration: 9 }, []],
      ],
    },
    {
      id: "quorum",
      request:
        "New multi-person mode takes calendars (one busy array per person) instead of busy, and minimum (1 through participant count). Compute maximal intervals during which at least minimum people are free. People can rotate within a continuous interval. Apply the existing slot grid afterward. Handle overlaps per person, recurring events and simultaneous boundaries. Use an event sweep, not minute enumeration.",
      solution: { "index.js": combined, "quorum.js": quorum },
      checks: [
        ["rotating", { window, calendars: [[[0, 10]], [[10, 20]]], minimum: 1 }, [window]],
        [
          "distinct people",
          {
            window,
            calendars: [
              [
                [0, 8],
                [1, 9],
              ],
              [[6, 12]],
              [],
            ],
            minimum: 2,
          },
          [
            [0, 6],
            [9, 20],
          ],
        ],
        [
          "all",
          { window, calendars: [[recurring], [[4, 7]]], minimum: 2, step: 2, duration: 2 },
          [
            [2, 4],
            [8, 10],
            [14, 16],
          ],
        ],
        [
          "sparse",
          { window: [0, 1000000000], calendars: [[], [[0, 20]]], minimum: 2 },
          [[20, 1000000000]],
        ],
      ],
    },
    {
      id: "buffers",
      request:
        "Add nonnegative before and after options to reserve extra time around each busy occurrence, in both single and multi-person modes. Expand before clipping, including events originally outside the window, but never revive empty or reversed intervals. Respect recurrence exceptions and apply slot alignment last.",
      solution: {
        "series.js": buffered,
        "index.js": combined
          .replace("busy, window)", "busy, window, options)")
          .replace("options.minimum)", "options.minimum, options)"),
        "quorum.js": quorum
          .replace("calendars, minimum)", "calendars, minimum, options)")
          .replace("rows,window)", "rows,window,options)"),
      },
      checks: [
        [
          "outside padding",
          {
            window,
            busy: [
              [-3, -1],
              [21, 24],
              [7, 7],
            ],
            before: 2,
            after: 3,
          },
          [[2, 19]],
        ],
        [
          "quorum buffers",
          { window, calendars: [[recurring], [[4, 5]], []], minimum: 2, before: 2, after: 2 },
          [
            [0, 2],
            [4, 20],
          ],
        ],
        [
          "grid last",
          { window, busy: [[6, 9]], before: 2, after: 1, duration: 4, step: 4 },
          [
            [0, 4],
            [12, 16],
            [16, 20],
          ],
        ],
      ],
    },
  ],
};
