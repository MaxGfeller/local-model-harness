#!/usr/bin/env node
import { realpathSync, statSync } from "node:fs";
import { parseArgs } from "node:util";
import { defaultModel, outputLimit, parseProvider } from "./model.js";
import { defaultProfile, profile, profiles } from "./profile.js";
import { toolOutput } from "./tool-output.js";
import { stepLimit } from "./agent.js";
import { startTerminal } from "./terminal.js";

const usage = `Usage: pnpm start [directory] [--provider ollama|openrouter] [--model <name>] [--max-steps <n>] [--max-output-tokens <n>] [--tool-output standard|compact] [--profile ${profiles.join("|")}]

Defaults to the current directory, the ${defaultProfile} profile and Ollama (${defaultModel("ollama")}).
Set OLLAMA_MODEL or OLLAMA_HOST to override the defaults.`;

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      provider: { type: "string", default: "ollama" },
      "max-output-tokens": { type: "string" },
      "max-steps": { type: "string" },
      profile: { type: "string" },
      "tool-output": { type: "string" },
      model: { type: "string", short: "m" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) return console.log(usage);
  if (positionals.length > 1) throw new Error(usage);
  const directory = realpathSync(positionals[0] ?? ".");
  if (!statSync(directory).isDirectory()) throw new Error(`Expected a directory: ${directory}`);
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error("Run the harness in an interactive terminal.");
  }
  const provider = parseProvider(values.provider);
  if (values["max-output-tokens"] !== undefined) {
    if (provider !== "openrouter") throw new Error("--max-output-tokens applies to OpenRouter only.");
    process.env.HARNESS_MAX_OUTPUT_TOKENS = String(outputLimit(values["max-output-tokens"]));
  }
  process.env.HARNESS_TOOL_OUTPUT = toolOutput(values["tool-output"]);
  startTerminal(
    directory,
    provider,
    values.model ?? defaultModel(provider),
    stepLimit(values["max-steps"]),
    profile(values.profile),
  );
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
