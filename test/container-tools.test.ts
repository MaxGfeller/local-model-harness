import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { hostBash } from "../src/bash.js";
import { createContainerTools } from "../src/container-tools.js";

const options = { toolCallId: "test", messages: [] };

// Use a temporary directory as a stand-in for the remote exec transport.
test("file tools preserve literal code and reject ambiguous edits", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "harness-tools-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const tools = createContainerTools(hostBash(dir));
  const filePath = "sub dir/a'b $(touch unexpected)";
  const oldString = "a.b*\n'$&";
  const content = "aaa same same\n" + oldString + "\n\n";
  const newString = "$(touch unexpected) & $1";
  await tools.writeFile.execute!({ filePath, content }, options);
  const list = await tools.listFiles.execute!({ dirPath: ".", offset: 1, recursive: true }, options);
  assert.ok("content" in list && list.content?.includes(filePath));
  const result = await tools.readFile.execute!({ filePath, offset: 2, limit: 1 }, options);
  assert.deepEqual(result, { content: "2: a.b*\n" });
  const found = await tools.search.execute!({ dirPath: ".", query: "a.b*", offset: 1 }, options);
  assert.ok("content" in found && found.content?.includes(":2:a.b*"));
  await assert.rejects(async () =>
    tools.search.execute!({ dirPath: ".", query: "a.b*\n", offset: 1 }, options), /one line/,
  );
  for (const invalid of ["same", "aa", "absent"]) {
    const failed = await tools.editFile.execute!({ filePath, oldString: invalid, newString }, options);
    assert.ok("error" in failed);
    assert.equal(await readFile(join(dir, filePath), "utf8"), content);
  }
  await tools.editFile.execute!({ filePath, oldString, newString }, options);
  assert.equal(await readFile(join(dir, filePath), "utf8"), "aaa same same\n" + newString + "\n\n");
  await tools.deleteFile.execute!({ filePath }, options);
  assert.deepEqual(await readdir(dir), ["sub dir"]);
  assert.deepEqual(await readdir(join(dir, "sub dir")), []);
});
