import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { MockLanguageModelV3 } from "ai/test";
import { createFixtureSession, createSession, createTerminalSession } from "../src/agent.js";
import { guidance, locations } from "../src/discovery.js";
import { discoverServers, resolveServer } from "../src/mcp-config.js";

async function fixture(t: TestContext) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "harness-config-")));
  const home = join(root, "home");
  const project = join(root, "project");
  const cwd = join(project, "app");
  await mkdir(cwd, { recursive: true });
  await mkdir(join(project, ".git"));
  const env = { HOME: home, CODEX_HOME: join(home, ".codex"), CLAUDE_CONFIG_DIR: join(home, ".claude"),
    XDG_CONFIG_HOME: join(home, ".config") };
  for (const [key, value] of Object.entries(env)) {
    const old = process.env[key];
    process.env[key] = value;
    t.after(() => { if (old == null) delete process.env[key]; else process.env[key] = old; });
  }
  t.after(() => rm(root, { recursive: true, force: true }));
  return { root, home, project, cwd };
}

async function put(path: string, text: string) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
}

const opts = { toolCallId: "1", messages: [] };
const model = new MockLanguageModelV3();

test("instructions follow the selected git workspace and scope nested rules to reads and listings", async t => {
  const { root, home, project, cwd } = await fixture(t);
  await put(join(root, "AGENTS.md"), "outside");
  await put(join(home, ".codex/AGENTS.md"), "personal");
  await put(join(project, "AGENTS.md"), "repo-wide");
  await put(join(project, "CLAUDE.md"), "ignored");
  await put(join(cwd, "AGENTS.md"), "ignored");
  await put(join(cwd, "AGENTS.override.md"), "package-specific");
  await put(join(cwd, "lib/CLAUDE.md"), "library rules");
  await put(join(cwd, "lib/src/AGENTS.md"), "source rules");
  await put(join(cwd, "lib/src/demo"), "demo");
  const { agent } = createSession(cwd, model, () => false);
  assert.match(agent.systemPrompt!, /personal.*repo-wide.*package-specific/s);
  assert.doesNotMatch(agent.systemPrompt!, /outside|ignored|library rules|source rules/);
  const read = await agent.tools!.readFile!.execute!({ filePath: "lib/src/demo" }, opts);
  assert.match(read.instructions, /library rules.*source rules/s);
  const list = await agent.tools!.listFiles!.execute!({ dirPath: "lib", recursive: false }, opts);
  assert.match(list.instructions, /library rules/);
  assert.doesNotMatch(list.instructions, /source rules/);
  assert.doesNotMatch(createFixtureSession(cwd, model).agent.systemPrompt!, /personal|repo-wide/);
});

test("OpenHarness advertises descriptions, loads the selected skill on demand and honors the closest scope", async t => {
  const { home, project, cwd } = await fixture(t);
  const skill = (info: string, body: string) => `---\nname: deploy\ndescription: ${info}\n---\n${body}`;
  await put(join(home, ".agents/skills/deploy/SKILL.md"), skill("personal", "old body"));
  await put(join(project, ".claude/skills/deploy/SKILL.md"), skill("project", "older body"));
  await put(join(cwd, ".agents/skills/deploy/SKILL.md"), skill(">\n  Release\n  this app", "private instructions"));
  await put(join(cwd, ".agents/skills/deploy/guide.md"), "help");
  await put(join(cwd, ".agents/skills/bad/SKILL.md"), "---\ninvalid: [\n---\nbad");
  const { agent } = createSession(cwd, model, () => false);
  const tool = agent.tools!.skill!;
  assert.match(tool.description!, /Release this app/);
  assert.doesNotMatch(tool.description!, /personal|project|private instructions/);
  assert.ok(await agent.approve!({ toolCallId: "1", toolName: "skill", input: { name: "deploy" } }));
  assert.match(await tool.execute!({ name: "deploy" }, opts), /private instructions.*guide.md/s);
  assert.equal(createFixtureSession(cwd, model).agent.tools?.skill, undefined);
  assert.equal(createTerminalSession(model, async () => assert.fail()).agent.tools?.skill, undefined);
  assert.match(guidance(locations(project)).tools.skill!.description!, /project/);
});

test("project links cannot smuggle unrelated data into the prompt or the skill catalog", async t => {
  const { root, cwd } = await fixture(t);
  const secret = join(root, "private/SKILL.md");
  await put(secret, "---\nname: hidden\ndescription: sensitive\n---\nsecret");
  await symlink(secret, join(cwd, "AGENTS.md"));
  await mkdir(join(cwd, ".agents/skills"), { recursive: true });
  await symlink(dirname(secret), join(cwd, ".agents/skills/hidden"));
  await symlink(secret, join(cwd, ".agents/skills/SKILL.md"));
  const { context, tools } = guidance(locations(cwd));
  assert.doesNotMatch(context, /sensitive/);
  assert.doesNotMatch(tools.skill?.description ?? "", /hidden/);
});

test("default MCP files merge from user to project to ACP, with opt-outs and environment references", async t => {
  const { home, project, cwd } = await fixture(t);
  await put(join(home, ".codex/config.toml"), `
    [mcp_servers.docs]
    url = "https://example.com/mcp"
    bearer_token_env_var = "HOME"
    disabled_tools = ["remove"]
    [mcp_servers.shadow]
    command = "global"
    [mcp_servers.disabled]
    command = "no"
    enabled = false
  `);
  await put(join(home, ".cursor/mcp.json"), '{"mcpServers":{"ignored":{"command":"global"}}}');
  await put(join(home, ".claude/.claude.json"), JSON.stringify({ projects: {
    [project]: { mcpServers: { local: { command: "local" } } },
    [home]: { mcpServers: { unrelated: { command: "no" } } },
  } }));
  await put(join(project, ".mcp.json"), JSON.stringify({ mcpServers: {
    ignored: { disabled: true }, shadow: { command: "project" },
    project: { command: "node", args: ["server.js", "${workspaceFolder}"], env: { TEST: "${env:HOME}" } },
  } }));
  await put(join(cwd, "opencode.jsonc"), '{"mcp":{"lint":{"type":"local","command":["runner","check"]}}}');
  await put(join(cwd, ".vscode/mcp.json"), '{"servers":{/* test */"code":{"type":"sse","url":"https://example.com/sse"},}}');
  await put(join(cwd, ".cursor/mcp.json"), "{ bad }");
  const paths = locations(cwd);
  const servers = discoverServers(paths, [{ name: "shadow", type: "http", url: "https://localhost/mcp", headers: [] }]);
  assert.deepEqual([...servers.keys()].sort(), ["code", "docs", "lint", "local", "project", "shadow"]);
  assert.equal(servers.get("shadow")!.source, "ACP client");
  assert.equal(servers.get("code")!.config.type, "sse");
  assert.deepEqual(servers.get("lint")!.config, { type: "stdio", command: "runner", args: ["check"], cwd, env: {} });
  assert.deepEqual(resolveServer(servers.get("project")!, cwd), {
    type: "stdio", command: "node", args: ["server.js", cwd], cwd: project, env: { TEST: home },
  });
  assert.deepEqual(resolveServer(servers.get("docs")!, cwd), {
    type: "http", url: "https://example.com/mcp", headers: { Authorization: "Bearer " + home },
  });
  const session = createSession(cwd, model, () => false);
  const preview = session.mcp.preview({ toolName: "mcpListTools", input: { server: "docs" }, toolCallId: "1" });
  assert.match(preview!, /uses HOME/);
  assert.doesNotMatch(preview!, /Bearer/);
  assert.ok(session.agent.tools?.mcpListTools && session.agent.tools.mcpCallTool);
  assert.equal(createFixtureSession(cwd, model).agent.tools?.mcpListTools, undefined);
  assert.equal(createTerminalSession(model, async () => assert.fail()).agent.tools?.mcpCallTool, undefined);
});

test("HARNESS_MCP=off disables local discovery and client-provided servers", async t => {
  const { cwd } = await fixture(t);
  await put(join(cwd, ".mcp.json"), '{"mcpServers":{"docs":{"command":"test"}}}');
  const old = process.env.HARNESS_MCP;
  process.env.HARNESS_MCP = "off";
  t.after(() => { if (old == null) delete process.env.HARNESS_MCP; else process.env.HARNESS_MCP = old; });
  const active = createSession(cwd, model, () => true, 5, [
    { type: "http", name: "remote", url: "https://example.invalid", headers: [] },
  ]);
  assert.equal(active.agent.tools?.mcpListTools, undefined);
  assert.equal(active.agent.tools?.mcpCallTool, undefined);
});
