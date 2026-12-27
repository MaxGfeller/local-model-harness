import { tool } from "ai";
import { z } from "zod";
import { limitOutput, type RunCommand } from "./bash.js";
import { toolOutput } from "./tool-output.js";

// All operations go through the trial runner. Never resolve a model path on
// the host. Quote literals even though the model can also request Bash.
export function quote(value: string) {
  if (value.includes("\0")) throw new Error("Expected text without NUL characters.");
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

const path = z.string().min(1);
const offset = z.number().int().min(1).default(1);

export function createContainerTools(run: RunCommand, mode = toolOutput()) {
  // Keep the first and last part of excessive output. Bound it at the source
  // too, since a search or a single minified source line can be enormous.
  async function execute(command: string, signal?: AbortSignal) {
    const result = await run(command, 15_000, signal);
    if (result.exitCode !== 0) {
      return { error: limitOutput(result.stderr || "Operation failed, exit " + result.exitCode) };
    }
    return { content: limitOutput(result.stdout) };
  }

  const readFile = tool({
    description: "Read a text file with line numbers. Use offset and limit for a range.",
    inputSchema: z.object({
      filePath: path, offset, limit: z.number().int().positive().default(200),
    }),
    execute: ({ filePath, offset, limit }, { abortSignal }) => {
      const last = offset + Math.min(limit, mode === "compact" ? 120 : 400) - 1;
      return execute(
        `set -o pipefail; awk 'NR >= ${offset} {print NR ": " $0} NR >= ${last} {exit}' < ${quote(filePath)} | cut -c1-2000`,
        abortSignal,
      );
    },
  });

  const listFiles = tool({
    description: "List files and directories, optionally recursively. Pages of 80 paths.",
    inputSchema: z.object({ dirPath: path.default("."), recursive: z.boolean().default(false), offset }),
    execute: ({ dirPath, recursive, offset }, { abortSignal }) => execute(
      `set -o pipefail; cd -- ${quote(dirPath)} && find . -mindepth 1 ${recursive ? "" : "-maxdepth 1"} \\
        \\( -name .git -o -name node_modules \\) -prune -o -print | LC_ALL=C sort | sed -n '${offset},${offset + 79}p'`,
      abortSignal,
    ),
  });

  const search = tool({
    description: "Find literal text in project files. Returns paths, line numbers and matching lines.",
    inputSchema: z.object({ query: z.string().min(1), dirPath: path.default("."), offset }),
    execute: ({ query, dirPath, offset }, { abortSignal }) => {
      // grep treats a newline as a separator between alternative patterns.
      if (/[\n\r\0]/.test(query)) throw new Error("Search for one line of literal text.");
      return execute(
        `set -o pipefail; cd -- ${quote(dirPath)} && {
        grep -rInF --exclude-dir=.git --exclude-dir=node_modules -- ${quote(query)} . || test $? = 1
      } | cut -c1-500 | sed -n '${offset},${offset + 39}p'`,
        abortSignal,
      );
    },
  });

  const writeFile = tool({
    description: "Create or overwrite a UTF-8 text file. Creates parent directories.",
    inputSchema: z.object({ filePath: path, content: z.string() }),
    execute: ({ filePath, content }, { abortSignal }) => execute(
      `set -e; file=${quote(filePath)}
mkdir -p -- "$(dirname -- "$file")"
printf '%s' ${quote(content)} > "$file"
wc -c < "$file"`, abortSignal,
    ),
  });

  const editFile = tool({
    description: "Replace one unique literal in a text file. Include enough context to distinguish matches.",
    inputSchema: z.object({ filePath: path, oldString: z.string().min(1), newString: z.string() }),
    execute: ({ filePath, oldString, newString }, { abortSignal }) => {
      // Bash strips trailing newlines from command substitution. Append a
      // sentinel before reading, then remove exactly that final character.
      return execute([
        "set -e",
        "file=" + quote(filePath),
        "old=" + quote(oldString),
        "new=" + quote(newString),
        'test -f "$file" && test "$(wc -c < "$file")" -le 1048576 || { echo "Expected a text file up to 1 MiB" >&2; exit 1; }',
        'cmp -s "$file" <(tr -d "\\000" < "$file") || { echo "Expected a text file" >&2; exit 1; }',
        'text=$(cat -- "$file" && printf .)',
        'text=${text%.}',
        '[[ $text == *"$old"* ]] || { echo "No match. Read the file and retry." >&2; exit 1; }',
        'before=${text%%"$old"*}',
        'after=${text#*"$old"}',
        // %% finds the first match and % the last, including overlapping matches.
        '[[ $before == "${text%"$old"*}" ]] || { echo "Multiple matches. Include more context." >&2; exit 1; }',
        'printf "%s%s%s" "$before" "$new" "$after" > "$file"',
        'echo "Replaced one match"',
      ].join("\n"), abortSignal);
    },
  });

  const deleteFile = tool({
    description: "Delete a single file when explicitly requested.",
    inputSchema: z.object({ filePath: path }),
    execute: ({ filePath }, { abortSignal }) => execute("rm -- " + quote(filePath), abortSignal),
  });

  return { readFile, listFiles, search, writeFile, editFile, deleteFile };
}
