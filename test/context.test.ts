import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { containerSource, projectContext, rankFiles, withContext } from "../src/context.js";
import { hostBash } from "../src/bash.js";

test("context prioritizes requested files, skips private or binary files and stays bounded", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "harness-context-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const name of [".env.js", "file.bin", "README.md", "index.js", "lib's.js", "main.py", "test.py"]) {
    await writeFile(join(dir, name), name.repeat(1000));
  }
  const source = containerSource(hostBash(dir));
  const prompt = "Fix lib's.js";
  const files = rankFiles(await source.files(), prompt);
  assert.equal(files[0], "lib's.js");
  const context = await projectContext(source, prompt);
  assert.ok(context.length <= 5200);
  assert.match(context, /lib's.js/);
  assert.doesNotMatch(context, /env.js|file.bin/);
  assert.ok(withContext(prompt, context).endsWith(prompt));
  assert.equal(withContext(prompt, ""), prompt);
});
