import { spawn } from "node:child_process";
import type { ShellResult } from "@openharness/core";
import { tool } from "ai";
import { z } from "zod";
import { compactShellResult, toolOutput, type ToolOutput } from "./tool-output.js";

export type RunCommand = (
  command: string,
  timeoutMs: number,
  signal?: AbortSignal,
) => Promise<ShellResult>;
const outputLimit = 12_000;

export function limitOutput(text: string) {
  if (text.length <= outputLimit) return text;
  return text.slice(0, 2000) + "\n… output truncated …\n" + text.slice(-10000);
}

// Count returned bytes per tool instance. Changing only future observations
// keeps prior messages intact for caching and avoids a summarization call.
const fullOutputBytes = 64 * 1024;

export function bashTool(run: RunCommand, mode: ToolOutput | "bounded" = toolOutput()) {
  let returnedBytes = 0;
  return tool({
    description:
      "Run a non-interactive Bash command. Each call starts in the initial working directory. Check exitCode, stdout and stderr.",
    inputSchema: z.object({
      // A NUL cannot be transported in a process argument. Reject the tool
      // input before approval or execution so the model can correct it.
      command: z.string().min(1).refine(text => !text.includes("\0"), {
        message: "Bash cannot accept a literal NUL byte. Generate it inside the command using an escape sequence.",
      }),
      timeoutMs: z.number().int().min(1000).max(300000).default(60000),
    }),
    execute: async ({ command, timeoutMs }, { abortSignal }) => {
      const result = await run(command, timeoutMs, abortSignal);
      if (mode === "compact" || (mode === "bounded" && returnedBytes >= fullOutputBytes)) {
        return compactShellResult(result);
      }
      const stdout = limitOutput(result.stdout);
      const stderr = limitOutput(result.stderr);
      if (mode === "bounded") returnedBytes += Buffer.byteLength(stdout) + Buffer.byteLength(stderr);
      return { ...result, stdout, stderr };
    },
  });
}

/** Only for the interactive, approval-gated session. This is a host shell. */
export function hostBash(directory: string): RunCommand {
  return (command, timeoutMs, signal) =>
    new Promise((resolve, reject) => {
      signal?.throwIfAborted();
      // Do not inherit provider credentials or shell startup hooks from the CLI.
      const env: NodeJS.ProcessEnv = {};
      for (const key of ["HOME", "PATH", "USER", "LANG", "TMPDIR", "SHELL", "PNPM_HOME"]) {
        env[key] = process.env[key];
      }
      const child = spawn("/bin/bash", ["--noprofile", "--norc", "-c", command], {
        cwd: directory,
        env,
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "",
        stderr = "";
      child.stdout.setEncoding("utf8").on("data", (chunk) => {
        stdout = limitOutput(stdout + chunk);
      });
      child.stderr.setEncoding("utf8").on("data", (chunk) => {
        stderr = limitOutput(stderr + chunk);
      });
      let reason: string | undefined;
      function stop(message: string) {
        if (!child.pid || reason) return;
        reason = message;
        // Kill the process group so a pipeline or test runner cannot keep the pipes open.
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ESRCH") reject(error);
        }
      }
      const cancel = () => stop("Command cancelled");
      const timer = setTimeout(() => stop("Command timed out"), timeoutMs);
      signal?.addEventListener("abort", cancel, { once: true });
      child.on("error", reject);
      child.on("close", (code) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", cancel);
        if (reason) stderr += "\n" + reason;
        resolve({ stdout, stderr, exitCode: reason ? 124 : (code ?? 1) });
      });
    });
}
