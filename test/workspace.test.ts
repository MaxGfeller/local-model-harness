import assert from "node:assert/strict";
import { link, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { createWorkspaceTools } from "../src/workspace.js";

const options = { toolCallId: "test", messages: [] };

async function fixture(t: TestContext) {
  const parent = await mkdtemp(join(tmpdir(), "harness-"));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const root = join(parent, "project");
  await mkdir(root);
  return { root, tools: createWorkspaceTools(root) };
}

test("the five tools operate on the same workspace", async (t) => {
  const { root, tools } = await fixture(t);
  assert.deepEqual(Object.keys(tools).sort(), [
    "deleteFile",
    "editFile",
    "listFiles",
    "readFile",
    "writeFile",
  ]);
  const filePath = "src/hello.txt";
  await tools.writeFile.execute!({ filePath, content: "hello world" }, options);
  const list = await tools.listFiles.execute!({ dirPath: ".", recursive: true }, options);
  assert.ok("entries" in list && list.entries?.some((entry) => entry.name === filePath));
  const result = await tools.readFile.execute!({ filePath }, options);
  assert.ok("content" in result && result.content === "1: hello world");

  await tools.editFile.execute!(
    { filePath, oldString: "world", newString: "Ollama $& $$", replaceAll: false },
    options,
  );
  assert.equal(await readFile(join(root, filePath), "utf8"), "hello Ollama $& $$");
  await tools.deleteFile.execute!({ filePath }, options);
  assert.deepEqual(await readdir(join(root, "src")), []);
});

test("file operations reject escapes, links, Git metadata and directory deletion", async (t) => {
  const { root, tools } = await fixture(t);
  const outside = join(root, "..", "outside.txt");
  await writeFile(outside, "original");
  await symlink("..", join(root, "linked"));
  await symlink(outside, join(root, "alias"));
  await link(outside, join(root, "hardlink"));

  for (const filePath of [
    outside,
    "../outside.txt",
    "linked/new.txt",
    "alias",
    "hardlink",
    ".git/config",
    ".env",
    "src/.env.local",
  ]) {
    await assert.rejects(async () =>
      tools.writeFile.execute!({ filePath, content: "modified" }, options),
    );
  }
  await assert.rejects(async () => tools.readFile.execute!({ filePath: "alias" }, options));
  await assert.rejects(async () => tools.deleteFile.execute!({ filePath: "." }, options));
  assert.equal(await readFile(outside, "utf8"), "original");
});
