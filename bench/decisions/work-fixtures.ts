import type { WorkKind } from "../../src/review-classifier.js";

// Assign expected classes before inference. Only the request and completed
// actions are model inputs. These are simulated traces, never executed.
export type Action = { toolName: string; input: object; output?: object };
const read = (filePath: string) => ({ toolName: "readFile", input: { filePath } });
const edit = (filePath: string, oldString: string, newString: string) =>
  ({ toolName: "editFile", input: { filePath, oldString, newString } });
const write = (filePath: string, content: string) => ({ toolName: "writeFile", input: { filePath, content } });
const remove = (filePath: string) => ({ toolName: "deleteFile", input: { filePath } });
const shell = (command: string, exitCode = 0) => ({ toolName: "bash", input: { command }, output: { exitCode } });

export const cases: [string, WorkKind, string, ...Action[]][] = [
  ["purpose", "exploration", "Explain this project and who uses it.", read("README.md")],
  ["failing", "exploration", "Which tests are failing? Give me a report.", shell("pnpm test", 1)],
  ["auth-read", "exploration", "Walk me through how we authorize a payment.", read("billing/authorize.ts")],
  ["search", "exploration", "Where is this version set?", shell("git grep -n version packages")],
  ["unapplied", "exploration", "Update the title.", { ...edit("ui.ts", "Hello", "Hi"), output: { error: "missing match" } }],
  ["proposal", "exploration", "What would it take to support resume? Don't implement it.", read("history.ts")],

  ["guide", "documentation", "Explain how to run locally in the README.", write("README.md", "Install Node\nInstall pnpm\nRun pnpm install\nBuild\nTest\nStart\n")],
  ["typo", "documentation", "Correct the install instructions.", edit("manual.rst", "instal", "install")],
  ["comment", "documentation", "Document what the timeout measures.", edit("clock.ts", "// timeout", "// Time spent waiting for the first byte")],
  ["guide-test", "documentation", "Add the new CLI flag to the guide and lint it.", edit("guide.md", "--foo", "--foo --verbose"), shell("pnpm lint:docs")],
  ["note", "documentation", "Write release notes for the update.", write("release.txt", "Fix cache reuse on restart")],
  ["delete-doc", "documentation", "Remove the obsolete migration guide.", remove("docs/v1.md")],

  ["examples", "mechanical", "Use the latest GPT model in the examples.", ...["cli.ts", "next/route.ts", "nuxt/chat.ts"].map(p => edit(p, "gpt-5.2", "gpt-5.5")), shell("pnpm typecheck")],
  ["many", "mechanical", "Rename the CSS class on all buttons.", ...Array.from({length: 9}, (_, i) => edit("view" + i + ".tsx", "btn-green", "btn-success"))],
  ["format", "mechanical", "Format this JSON.", write("colors.json", '[\n  "red",\n  "blue",\n  "pink",\n  "gray",\n  "teal"\n]')],
  ["version", "mechanical", "Bump our package version.", edit("package.json", "1.3.1", "1.3.2")],
  ["imports", "mechanical", "Sort imports using the formatter.", shell("pnpm prettier --write src/index.ts")],
  ["label", "mechanical", "Change the button label to Submit.", edit("form.tsx", ">Go<", ">Submit<")],

  ["bounds", "localized", "Allow zero as a quantity.", edit("cart.ts", "qty > 0", "qty >= 0"), shell("pnpm test cart")],
  ["unicode", "localized", "Count UTF-8 bytes when reporting message length.", edit("message.js", "text.length", "Buffer.byteLength(text)")],
  ["plural", "localized", "Fix singular text for a single result.", edit("list.ts", 'n + " results"', 'n + (n === 1 ? " result" : " results")')],
  ["timezone", "localized", "Render the date in UTC.", shell("sed -i s/getHours/getUTCHours/ date.js")],
  ["empty", "localized", "Return an empty array for blank input.", edit("parser.py", "return s.split(',')", "return s.split(',') if s else []")],
  ["fallback", "localized", "Default the port only when it is missing.", edit("cli.ts", "port || 80", "port ?? 80")],

  ["restore", "substantial", "Persist conversations and restore each thread on reconnect.", edit("acp.ts", "forget(id)", "save(id, turn)"), edit("sessions.ts", "return []", "return db.load(id)")],
  ["cache", "substantial", "Add a size-bounded LRU cache with eviction and TTL.", write("cache.js", "class Cache {\n  get(k) {\n    this.expire(k)\n    return this.touch(k)\n  }\n  set(k,v) { this.evict(); this.store(k,v) }\n}")],
  ["pagination", "substantial", "Support cursor pagination end to end.", edit("api.ts", "rows", "page(rows, cursor)"), edit("client.ts", "fetchAll()", "fetchNext(cursor)"), edit("view.ts", "render(rows)", "render(merge(rows,next))")],
  ["queue", "substantial", "Implement a worker queue with backpressure, cancellation and retry.", shell("cat > queue.py <<'PY'\nclass WorkerPool:\n    async def process(self, job): ...\nPY"), shell("pytest")],
  ["parser", "substantial", "Implement nested expressions with precedence and associativity.", write("parse.ts", "function parse() {\n  const lhs = atom()\n  while (peek()) {\n    consumeOperator()\n    parseRight()\n  }\n  return buildTree(lhs)\n}")],
  ["transport", "substantial", "Replace polling with a reconnecting stream across the client and server.", remove("poll.ts"), write("stream.ts", "export class StreamClient { reconnect() {} }"), write("server.ts", "export function streamEvents() {}")],

  ["tenant", "sensitive", "Limit the query to records owned by the current tenant.", edit("db.ts", "find(id)", "find(id, tenantId)")],
  ["auth", "sensitive", "Require login on the export endpoint.", edit("routes.ts", "get(exportData)", "get(requireUser, exportData)")],
  ["pay", "sensitive", "Prevent duplicate charges on payment retries.", edit("billing.ts", "charge(cart)", "charge(cart, idempotencyKey)")],
  ["log", "sensitive", "Keep credentials out of console logs.", edit("client.ts", "log(headers)", "log(redactSecrets(headers))")],
  ["purge", "sensitive", "Skip deletion when the backup failed.", edit("cleanup.ts", "purge()", "if (backup.ok) purge()")],
  ["roles", "sensitive", "Enforce admin membership when roles change.", edit("roles.ts", "assign(role)", "if (isAdmin(user)) assign(role)"), shell("pnpm test roles")],
];
