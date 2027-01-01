#!/usr/bin/env node
import { Readable, Writable } from "node:stream";
import { parseArgs } from "node:util";
import { ndJsonStream } from "@agentclientprotocol/sdk";
import { harnessAgent } from "./acp.js";

const { values } = parseArgs({
  options: {
    model: { type: "string", multiple: true },
    "review-shadow": { type: "boolean" },
    "max-steps": { type: "string" },
  },
});

if (values["review-shadow"]) process.env.HARNESS_REVIEW_SHADOW = "1";

// Keep stdout exclusively for ACP, including when launched outside this checkout.
const input = Readable.toWeb(process.stdin) as ReadableStream<Uint8Array>;
const stream = ndJsonStream(Writable.toWeb(process.stdout), input);
const connection = harnessAgent({
  models: values.model, maxSteps: values["max-steps"], historyDirectory: process.env.HARNESS_ACP_DIR,
}).connect(stream);
process.once("SIGTERM", () => connection.close());
process.once("SIGINT", () => connection.close());
await connection.closed;
