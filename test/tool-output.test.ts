import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { bashTool } from "../src/bash.js";
import { compactShellResult, toolOutput } from "../src/tool-output.js";
import { createWorkspaceTools } from "../src/workspace.js";

const options = { toolCallId: "test", messages: [] };

test("compact shell results keep exit status, both streams and valid Unicode", () => {
  for (const char of ["a", "é", "語", "🐈"]) {
    const text = "start\n" + char.repeat(15_000) + "\nend";
    for (const [stdout, stderr] of [[text, text], [text, "error"], ["ok", text]] as const) {
      const result = compactShellResult({ exitCode: 1, stdout, stderr });
      assert.equal(result.exitCode, 1);
      assert.ok(Buffer.byteLength(result.stdout! + result.stderr!) <= 4096);
      for (const stream of ["stdout", "stderr"] as const) {
        const original = stream === "stdout" ? stdout : stderr;
        if (original === text) {
          assert.match(result[stream]!, /^start.*truncated.*end$/s);
          assert.doesNotMatch(result[stream]!, /�/);
        } else {
          assert.equal(result[stream], original);
        }
      }
    }
  }
  assert.throws(() => toolOutput("unbounded"));
});

test("compact Bash omits empty streams and preserves command arguments and nonzero exits", async () => {
  const response = { exitCode: 7, stdout: "", stderr: "test failed" };
  const run = async (command: string, timeout: number) => {
    assert.equal(command, "check");
    assert.equal(timeout, 3000);
    return response;
  };
  const input = { command: "check", timeoutMs: 3000 };
  const standard = await bashTool(run, "standard").execute!(input, options);
  const compact = await bashTool(run, "compact").execute!(input, options);
  assert.deepEqual(standard, response);
  assert.deepEqual(compact, { exitCode: 7, stderr: "test failed" });
  assert.deepEqual(compactShellResult({ exitCode: 0, stdout: "", stderr: "" }), { exitCode: 0 });
});

test("compact file pages advance with explicit large limits and wide characters", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "tool-output-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { readFile, listFiles } = createWorkspaceTools(dir, "compact");
  const filePath = "page";
  const wide = "界".repeat(2000);
  await writeFile(join(dir, filePath), [wide, wide].join("\n"));
  const first = await readFile.execute!({ filePath, limit: 10000 }, options);
  assert.ok("toLine" in first);
  assert.equal(first.toLine, 1);
  assert.match(first.status!, /offset=2/);
  const second = await readFile.execute!({ filePath, offset: 2 }, options);
  assert.ok("content" in second);
  assert.equal(second.content, "2: " + wide);
  await writeFile(join(dir, filePath), "hello\n".repeat(300));
  const short = await readFile.execute!({ filePath, limit: 10000 }, options);
  assert.ok("toLine" in short);
  assert.equal(short.toLine, 120);
  await Promise.all(Array.from({ length: 50 }, (_, i) => writeFile(join(dir, String(i)), "")));
  const page = await listFiles.execute!({ dirPath: ".", recursive: false, limit: 10000 }, options);
  assert.ok("count" in page);
  assert.equal(page.count, 48);
  assert.match(page.status!, /offset=49/);
});

test("bounded Bash switches only after 64 KiB and isolates histories", async () => {
  const response = { stdout: "é".repeat(8192), stderr: "", exitCode: 7 };
  const make = () => bashTool(async () => response, "bounded");
  const input = { command: "check", timeoutMs: 3000 };
  const first = make();
  for (let i = 0; i < 4; i++) {
    assert.deepEqual(await first.execute!(input, options), response);
  }
  assert.deepEqual(await first.execute!(input, options), compactShellResult(response));
  assert.deepEqual(await make().execute!(input, options), response);
});
