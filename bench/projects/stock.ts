import type { Project } from "../scenario.js";

const replay = `import { apply } from "./events.js";
import { report } from "./report.js";

export function run({ events }) {
  const state = new Map();
  for (const event of events) apply(state, event);
  return report(state);
}
`;
const events = `export function apply(state, { sku, type, qty }) {
  const row = state.get(sku) ?? { stock: 0, held: 0 };
  if (type === "receive") row.stock += qty;
  state.set(sku, row);
}
`;
const report = `export function report(state) {
  return [...state].map(([sku, row]) => [sku, row.stock, row.held]);
}
`;

const receive = (qty: number, sku = "A") => ({ type: "receive", sku, qty });
const hold = (qty: number) => ({ type: "hold", sku: "A", qty });
const ship = (qty: number) => ({ type: "ship", sku: "A", qty });
const reserve = events.replace(
  "  state.set",
  `  if (type === "hold" && qty <= row.stock - row.held) row.held += qty;
  state.set`,
);
const shipping = reserve.replace(
  "  state.set",
  `  if (type === "ship" && qty <= row.held) {
    row.held -= qty;
    row.stock -= qty;
  }
  state.set`,
);
const dedup = replay.replace(
  "  for (const event of events) apply(state, event);",
  `  const seen = new Set();
  for (const event of events) {
    if (event.id != null && seen.has(event.id)) continue;
    if (event.id != null) seen.add(event.id);
    apply(state, event);
  }`,
);

export const stock: Project = {
  name: "stock",
  starter: {
    "README.md":
      "Inventory event replay. run({events}) returns [sku, stock, held] rows in insertion order. Events have positive integer quantities. Keep the ES module API. No dependencies.",
    "index.js": replay,
    "events.js": events,
    "report.js": report,
  },
  regression: [
    ["empty warehouse", { events: [] }, []],
    [
      "insertion order",
      { events: [receive(4, "Z"), receive(2), receive(1)] },
      [
        ["Z", 4, 0],
        ["A", 3, 0],
      ],
    ],
  ],
  stages: [
    {
      id: "reserve",
      request:
        "Implement hold events. Increase held by qty only if all requested units are available (stock minus held). Retain zero rows for unknown SKUs.",
      solution: { "events.js": reserve },
      checks: [
        ["reserve exactly", { events: [receive(3), hold(3)] }, [["A", 3, 3]]],
        ["overcommit", { events: [receive(4), hold(2), hold(3)] }, [["A", 4, 2]]],
        ["unknown", { events: [hold(1)] }, [["A", 0, 0]]],
      ],
    },
    {
      id: "ship",
      request:
        "Support ship events that decrement both stock and held. Reject the entire shipment if less than qty is held.",
      solution: { "events.js": shipping },
      checks: [
        ["partial shipment", { events: [receive(8), hold(4), ship(3)] }, [["A", 5, 1]]],
        ["overship", { events: [receive(4), hold(1), ship(2)] }, [["A", 4, 1]]],
      ],
    },
    {
      id: "dedupe",
      request:
        "Make replay idempotent. Only the first event with a given non-null id counts across all SKUs. Missing and null ids are independent, zero is a valid id.",
      solution: { "index.js": dedup },
      checks: [
        [
          "zero id",
          {
            events: [
              { ...receive(5), id: 0 },
              { ...hold(3), id: 0 },
            ],
          },
          [["A", 5, 0]],
        ],
        [
          "cross sku",
          {
            events: [
              { ...receive(1), id: "x" },
              { ...receive(9, "B"), id: "x" },
            ],
          },
          [["A", 1, 0]],
        ],
        [
          "nulls",
          {
            events: [
              { ...receive(1), id: null },
              { ...receive(1), id: null },
            ],
          },
          [["A", 2, 0]],
        ],
      ],
    },
    {
      id: "transfer",
      request:
        "Add atomic transfer events {type:'transfer', sku, to, qty}. Move only unheld stock. Ignore entirely on insufficient availability or same SKU, without creating rows. Create destination on success and preserve its reservations.",
      solution: {
        "events.js": shipping.replace("type, qty", "type, qty, to").replace(
          "  if (type",
          `  if (type === "transfer") {
    if (sku === to || qty > row.stock - row.held) return;
    row.stock -= qty;
    apply(state, {type:"receive", sku:to, qty});
  }
  if (type`,
        ),
      },
      checks: [
        [
          "new destination",
          { events: [receive(8), hold(3), { type: "transfer", sku: "A", to: "B", qty: 5 }] },
          [
            ["A", 3, 3],
            ["B", 5, 0],
          ],
        ],
        [
          "atomic rejection",
          { events: [receive(8), hold(3), { type: "transfer", sku: "A", to: "B", qty: 6 }] },
          [["A", 8, 3]],
        ],
        [
          "existing destination",
          {
            events: [
              receive(6),
              hold(2),
              receive(9, "B"),
              { type: "transfer", sku: "B", to: "A", qty: 4 },
            ],
          },
          [
            ["A", 10, 2],
            ["B", 5, 0],
          ],
        ],
      ],
    },
    {
      id: "snapshot",
      request:
        "Extend run with optional initial rows in report format and an availableOnly flag. Replay on top of initial balances, preserving order. When the flag is true return only rows with free stock sorted by descending free stock then ascending ASCII sku, still in the same tuple format.",
      solution: {
        "index.js": dedup
          .replace("{ events }", "{ events, initial = [], availableOnly }")
          .replace("new Map()", "new Map(initial.map(([k,stock,held]) => [k,{stock,held}]))")
          .replace("return report(state)", "return report(state, availableOnly)"),
        "report.js": report.replace("report(state)", "report(state, filter)").replace(
          "  return [...state]",
          `  const free = ([,v]) => v.stock-v.held;
  const entries = [...state];
  if (filter) entries.sort((a,b) => free(b)-free(a) || (a[0]<b[0]?-1:1));
  return entries.filter(e => !filter || free(e)>0)`,
        ),
      },
      checks: [
        ["resume", { initial: [["A", 6, 3]], events: [ship(2), receive(2)] }, [["A", 6, 1]]],
        [
          "available order",
          {
            initial: [
              ["Z", 5, 1],
              ["A", 4, 0],
              ["D", 8, 2],
              ["E", 3, 3],
            ],
            events: [],
            availableOnly: true,
          },
          [
            ["D", 8, 2],
            ["A", 4, 0],
            ["Z", 5, 1],
          ],
        ],
      ],
    },
  ],
};
