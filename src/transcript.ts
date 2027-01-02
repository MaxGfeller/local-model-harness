import {
  Container,
  Markdown,
  Spacer,
  Text,
  replaceControlCharacters,
} from "@earendil-works/pi-tui";
import type { SessionEvent, ToolCallInfo } from "@openharness/core";
import chalk from "chalk";
import { accent, markdownTheme, muted } from "./theme.js";
import { mcpLabel } from "./mcp.js";
import { webLabel } from "./web.js";

// Keep terminal control codes from model output and file contents out of the UI.
function plain(text: string) {
  return text.split("\n").map(replaceControlCharacters).join("\n");
}

function diffLine(value: unknown, prefix: string) {
  return plain(String(value))
    .split("\n")
    .map((line) => prefix + line)
    .join("\n");
}

function toolLabel({ toolName, input }: ToolCallInfo) {
  const mcp = mcpLabel({ toolName, input });
  if (mcp) return plain(mcp);
  if (toolName === "skill") return "Skill  " + plain(String((input as { name?: string })?.name));
  const web = webLabel(toolName, input);
  if (web) return plain(web);
  if (toolName === "bash" || toolName === "verify")
    return toolName + "  " + plain(String((input as { command?: string })?.command));
  const args = input as { filePath?: string; dirPath?: string };
  const path = replaceControlCharacters(String(args?.filePath ?? args?.dirPath ?? "."));
  return `${toolName}  ${chalk.bold(path)}`;
}

export function changePreview(call: ToolCallInfo, mcp = mcpLabel(call)) {
  if (mcp) {
    const question = "Allow this MCP request? It can run host code or contact a server.  y yes  ·  n no";
    return new Text([plain(mcp), plain(JSON.stringify(call.input)), chalk.yellow(question)].join("\n"), 1, 1);
  }
  const args = call.input as Record<string, unknown>;
  const web = webLabel(call.toolName, call.input);
  if (web) {
    const question = "Send to Exa?  y yes  ·  n no  ·  Esc cancel turn";
    return new Text(plain(web) + "\n" + chalk.yellow(question), 1, 1);
  }
  if (call.toolName === "bash" || call.toolName === "verify") {
    const warning = "Host Bash · can access files outside this project and the network";
    const question = "Run this command?  y yes  ·  n no  ·  Esc cancel turn";
    return new Text(
      [chalk.yellow.bold(warning), plain(String(args.command)), chalk.yellow(question)].join("\n"),
      1,
      1,
    );
  }
  const lines = [chalk.yellow("◆ ") + toolLabel(call)];
  if (call.toolName === "editFile") {
    if (args.replaceAll) lines.push(chalk.yellow("  Replace all occurrences"));
    lines.push(chalk.red(diffLine(args.oldString, "- ")));
    lines.push(chalk.green(diffLine(args.newString, "+ ")));
  } else if (call.toolName === "writeFile") {
    lines.push(muted("  Create or overwrite entire file"));
    lines.push(chalk.green(diffLine(args.content, "+ ")));
  }
  lines.push(chalk.yellow.bold("  Apply this change? ") + "y yes  ·  n no  ·  Esc cancel turn");
  return new Text(lines.join("\n"), 1, 1);
}

/** Update the active Markdown block in place while tokens arrive. */
export class Transcript extends Container {
  private block?: Markdown;
  private buffer = "";
  private calls = new Map<string, { row: Text; label: string }>();

  begin(prompt: string) {
    this.block = undefined;
    this.addChild(new Spacer(1));
    this.addChild(new Text(accent.bold("You  ") + plain(prompt), 1, 0));
    this.addChild(new Spacer(1));
  }

  finish() {
    // An interrupted stream may never deliver the corresponding tool result.
    for (const { row, label } of this.calls.values()) {
      row.setText(muted("– " + label + "  No result"));
    }
    this.calls.clear();
  }

  notice(message: string) {
    this.addChild(new Text(chalk.yellow(plain(message)), 1, 0));
  }

  append(event: SessionEvent) {
    switch (event.type) {
      case "text.delta":
        if (!this.block) {
          this.block = new Markdown("", 1, 0, markdownTheme);
          this.buffer = "";
          this.addChild(this.block);
        }
        this.buffer += event.text;
        this.block.setText(plain(this.buffer));
        break;
      case "text.done":
        this.block = undefined;
        break;
      case "tool.start": {
        const label = toolLabel(event);
        const row = new Text(chalk.yellow("… ") + label, 1, 0);
        this.calls.set(event.toolCallId, { row, label });
        this.addChild(row);
        break;
      }
      case "tool.done":
      case "tool.error": {
        const call = this.calls.get(event.toolCallId);
        if (!call) break;
        if ((event.toolName === "bash" || event.toolName === "verify") && event.type === "tool.done") {
          const { exitCode, stdout, stderr } = event.output as {
            exitCode: number;
            stdout?: string;
            stderr?: string;
          };
          const status = exitCode === 0 ? chalk.green("✓ ") : chalk.red("× ");
          const tail = plain([stdout, stderr].filter(Boolean).join("\n"))
            .trim()
            .split("\n")
            .slice(-8)
            .join("\n")
            .slice(-1200);
          call.row.setText(
            status + call.label + muted("  exit " + exitCode) + (tail ? "\n" + muted(tail) : ""),
          );
          this.calls.delete(event.toolCallId);
          break;
        }
        // Some file tools report a failed operation as a structured result.
        const error =
          event.type === "tool.error" ? event.error : (event.output as { error?: string })?.error;
        call.row.setText(
          error
            ? chalk.red("× ") +
                call.label +
                "  " +
                chalk.red(plain(error.startsWith("ToolDeniedError:") ? "Declined" : error))
            : chalk.green("✓ ") + muted(call.label),
        );
        this.calls.delete(event.toolCallId);
        break;
      }
      case "error":
        this.notice(event.error.message);
        break;
      case "turn.done": {
        const { inputTokens, outputTokens } = event.usage;
        if (inputTokens != null && outputTokens != null) {
          const summary = `Turn ${event.turnNumber}  ·  ${inputTokens} tokens in  ·  ${outputTokens} out`;
          this.addChild(new Text(muted(summary), 1, 0));
        }
        break;
      }
      case "done":
        if (event.result === "max_steps")
          this.notice("Step limit reached. Send a follow-up to continue.");
        if (event.result === "stopped") this.notice("Generation stopped.");
        break;
    }
  }
}
