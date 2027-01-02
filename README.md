# Local Model Harness

A coding agent for local, tool-capable Ollama models. Run it in the terminal or [inside T3 Code](#use-in-t3-code). [OpenHarness](https://github.com/MaxGfeller/open-harness) runs the conversation and tool loop. [Pi TUI](https://github.com/earendil-works/pi/tree/main/packages/tui) provides the terminal interface.

## Set up Ollama and Strands

The terminal and T3 Code use a coding model to perform the work and **Strands Decider** to choose how much review to run. Install both on the machine running the harness. Strands runs locally even when you use OpenRouter or point the coding model at another server.

1. Install Node.js 22.19 or newer, pnpm 10 and [Ollama](https://ollama.com/download). We verified Ollama 0.40.26 on Apple silicon. The server must support `/v1/systemone` and the `strands-decider` model.
2. Start the Ollama app or run `ollama serve` in a separate terminal. The classifier connects to `http://127.0.0.1:11434/v1/systemone`. Leave the server running.
3. Download the models. Skip the Glimmer download if you're using a different coding model.

   ```sh
   ollama pull strands-decider
   ollama pull muse-glimmer-1.5:latest
   ollama list
   ```

4. From this checkout, install the dependencies and check that Strands can classify a sample edit.

   ```sh
   pnpm install --frozen-lockfile
   pnpm check:strands
   ```

   Look for `Strands ready`. The check uses a synthetic README edit, reads no project files and makes no edits. The first call can take longer while Ollama loads the model.

If the check fails, run `ollama show strands-decider` and look for the `decision` capability. If the model is missing, repeat the pull. If the endpoint is unavailable, check `ollama --version`, update or restart Ollama and make sure the local server listens on port 11434. Run the check again on the same machine as the harness.

## Run

```sh
pnpm start
```

The default workspace is the current directory. To work on another project, pass its path from this checkout.

```sh
pnpm start ~/projects/my-app
pnpm start ~/projects/my-app --model gpt-oss:20b
```

The model defaults to `muse-glimmer-1.5:latest`. Set `OLLAMA_MODEL` to change the default or pass `--model` for one session. Muse Glimmer uses low reasoning effort to keep tool calls responsive. Other models use their defaults.

On Apple silicon, use Ollama 0.40.26 or later for Muse Glimmer. Version 0.40.25 could discard a long shared prompt after a reply changed. See the [cache comparison and reproduction steps](bench/experiments/ollama-cache.md).

For hosted inference, set `OPENROUTER_API_KEY` in the environment or in the ignored `.env` file, then use `pnpm start --provider openrouter`. This sends prompts and tool results to OpenRouter and its inference provider. The hosted default is `meta/muse-glimmer-1.5` with low reasoning effort and a 4,096-token output limit per call.

The local client connects to Ollama at `http://127.0.0.1:11434/v1`. A custom `OLLAMA_HOST` changes the coding model endpoint only. Strands always connects to the loopback address above. Use a local server and a locally installed model to keep them on your machine.

## Use in T3 Code

The [Agent Client Protocol](https://agentclientprotocol.com/) entry point runs over stdio. T3 Code launches the harness in the thread's workspace. The harness runs Ollama, the same guarded file tools, host Bash and the [same verification steps](#how-a-turn-works) as the terminal.

1. Complete [Ollama and Strands setup](#set-up-ollama-and-strands) on the machine running the T3 Code server. Choose an installed coding model with tool support. Run these commands in this checkout.

   ```sh
   pnpm check:strands
   pnpm build
   node -p 'process.execPath'
   node -p 'require("node:path").resolve("dist/src/acp-cli.js")'
   ```

2. In **Settings → Providers → Add provider**, choose the manual **Local command** option. Name it **Local Model Harness**. Use the first printed path as the executable and the second as the first argument. Enter arguments on separate rows without shell quoting. See [T3 Code's ACP guide](https://t3.codes/docs/providers-acp).
3. Optionally add `--model` and a model name as two more rows. Repeat the pair for each model you want in the picker. The first is the default. With no arguments after the script path, the harness uses `OLLAMA_MODEL` or `muse-glimmer-1.5:latest`. You can also pass `--max-steps` and a positive integer or `unlimited` as two rows.
4. Start a thread, select **Local Model Harness** and a model, and choose **Supervised**. Try “Read the README and summarize it.” Then ask for a small edit and check the proposal before approving it.

**Upgrading an existing provider?** Remove the old `--review-shadow` argument if present. You can also remove `HARNESS_REVIEW_SHADOW` from the environment. Run `pnpm build` and start a fresh provider process. Keep the coding model selected in T3 Code. The harness calls Strands automatically.

**Check the thread's permission mode.** The agent requests approval for every write, edit, deletion, Bash command, web request and MCP request. T3 Code can answer automatically, including in Full access. Host Bash can access files outside the workspace and the network. Stop cancels generation and pending approvals. Changes already made stay on disk.

The ACP process supports text, text resources, model switching and [MCP servers](#mcp-servers) supplied by the client. It uses Ollama for inference. T3 Code manages its own thread history and may use a separate provider for features such as titles. Rebuild after source changes and start a fresh thread. For development, `pnpm --silent acp` runs the TypeScript source directly. Only ACP messages belong on stdout.

### Resume a T3 Code conversation

Start a new thread after upgrading. The harness saves each completed turn, including tool results, and remembers the selected model. Reopen the thread in the same workspace and send a follow-up, even after restarting T3 Code. Loading history never reruns tools or requests old approvals. If the saved model is no longer configured, the harness uses the provider's default.

When you stop an ACP turn, the harness keeps your request and finished tool results with an interruption marker. You can say “try again” after reconnecting. Partial replies, pending tools and approvals are discarded. File changes already made remain on disk. Failed requests and interruptions from before this upgrade cannot be recovered.

**Prompts, model messages and tool output can contain sensitive data.** The harness stores them in plain text in `~/.local-model-harness/acp.sqlite` on the T3 Code server, with owner-only file permissions. Set `HARNESS_ACP_DIR` to an absolute directory in the provider's environment to change the location. Closing a session keeps the saved copy. ACP clients can list sessions with `session/list`, replay them with `session/load`, reconnect without replay with `session/resume` or remove the harness copy with `session/delete`.

## Project instructions, skills and MCP

Both the terminal and T3 Code discover these when they open a session. In a Git checkout, the harness checks each directory from the repository root down to the selected workspace. Outside Git it checks the selected directory. Paths below are relative to each of those directories or to the home directory of the user running the harness. Use `/clear` in the terminal or start a fresh ACP session to pick up configuration changes. Benchmarks skip this discovery.

### AGENTS.md

Put project conventions in `AGENTS.md`. For example, add “Run pnpm test before reporting a code change.” Each directory contributes its first nonempty file in this order — `AGENTS.override.md`, `AGENTS.md`, then `CLAUDE.md`. More specific instructions take precedence. Reading a file or listing a directory deeper in the workspace also returns the rules on that path. Bash commands alone cannot load nested rules.

For personal instructions, the harness checks `~/.codex`, `~/.agents`, `~/.config/opencode`, then `~/.claude` in the same filename order, followed by `~/AGENTS.md`. The first match applies before project rules. This supports [Codex instruction overrides](https://developers.openai.com/codex/guides/agents-md/).

### Agent Skills

Save a skill as `.agents/skills/check-release/SKILL.md` to share it with the project or `~/.agents/skills/check-release/SKILL.md` to use it everywhere.

```markdown
---
name: check-release
description: Check the release version and changelog before publishing.
---

Compare the package version with the latest changelog heading.
Report discrepancies and leave the files untouched.
```

Try “Use the $check-release skill.” The model sees names and descriptions. OpenHarness's `skill` tool loads the selected Markdown body and lists companion files. Scripts still require Bash approval. A project skill overrides a personal skill of the same name, and the nearest directory wins.

- User folders include `~/.agents/skills`, `~/.claude/skills`, `~/.codex/skills`, `~/.cursor/skills`, `~/.gemini/skills`, `~/.copilot/skills`, `~/.config/opencode/skills` and `/etc/codex/skills`.
- Project folders include `.github/skills`, [`.opencode/skills`](https://opencode.ai/docs/skills/), `.claude/skills`, `.codex/skills`, `.cursor/skills`, `.gemini/skills`, `.copilot/skills` and `.agents/skills`. Later folders win within a directory. Project discovery skips symlinks.

### MCP servers

Try “List the configured MCP server names without connecting” or “Use mcpListTools on docs and explain what it offers.” The model sees server names. `mcpListTools` connects to one server and returns tool schemas in pages of ten. `mcpCallTool` takes a server, a tool name and an arguments object. The harness requests permission for both operations and reuses connections within a session. The server can run local code or send data over the network **even when listing tools**. Inspect the referenced configuration file before approving a project server.

Use existing configurations or put a file like this in `.mcp.json`, replacing the sample URL and executable with your own.

```json
{
  "mcpServers": {
    "docs": {
      "type": "http",
      "url": "https://example.org/mcp",
      "headers": { "Authorization": "Bearer ${env:DOCS_TOKEN}" }
    },
    "local": { "command": "node", "args": ["tools/mcp-server.mjs"] }
  }
}
```

| Configuration | User | Project |
| --- | --- | --- |
| Shared JSON | `~/.mcp.json`, `~/.agents/mcp.json` | `.mcp.json`, `.agents/mcp.json` |
| [Codex](https://developers.openai.com/codex/mcp/) | `~/.codex/config.toml` | `.codex/config.toml` |
| [Claude Code](https://code.claude.com/docs/en/mcp) | `~/.claude.json` including matching project entries, `~/.claude/{mcp,settings}.json` | `.mcp.json`, `.claude/{mcp,settings,settings.local}.json` |
| Cursor and [VS Code](https://code.visualstudio.com/docs/agents/reference/mcp-configuration) | `~/.cursor/mcp.json`, VS Code's user `mcp.json` | `.cursor/mcp.json`, `.vscode/mcp.json` |
| OpenCode | `~/.config/opencode/opencode.json` or `.jsonc` | `opencode.json` or `opencode.jsonc` |
| Gemini and Copilot | `~/.gemini/settings.json`, `~/.copilot/mcp-config.json` | `.gemini/settings.json` |

The harness also reads Claude Desktop's `claude_desktop_config.json` in the platform app data folder. It respects `CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `COPILOT_HOME` and `XDG_CONFIG_HOME` for the corresponding configuration paths.

Project definitions override user defaults by server name. Within a project directory, `.mcp.json` wins over other project files, then matching local entries in `~/.claude.json` apply. Servers supplied by ACP at creation, load or resume take precedence. A server entry with `enabled: false` or `disabled: true` removes an earlier entry. Set `HARNESS_MCP=off` to disable all these servers. The built-in Exa tools have their own `HARNESS_WEB` switch.

The harness supports stdio, Streamable HTTP and SSE tools. Project commands start in the project configuration's directory scope. User and ACP commands default to the selected workspace. Set environment variables in the harness process for `${VAR}`, `${env:VAR}`, `{env:VAR}` or Codex's `bearer_token_env_var`. Other clients' interactive sign-ins, OAuth tokens and permission decisions do not transfer. Use explicit credentials for servers that require them. MCP resources and prompt catalogs are outside this tool integration.

**Only open trusted workspaces.** Project instructions, skill descriptions, server names, loaded skill content and tool results can reach the selected model provider. Tool results also enter saved ACP history. Keep secrets out of instructions, skill files and tool arguments.

## Research the web

In T3 Code or the terminal, try “Use webSearch to find the official ACP documentation. Read the session setup page with webFetch and cite the URL when you explain how to resume a session.”

- `webSearch` sends a query to [Exa](https://exa.ai/mcp) and returns up to four ranked results with links and highlights.
- `webFetch` sends one public HTTP(S) URL to Exa and returns Markdown. For long pages the model can request another section using the returned offset. Use a domain name and omit credentials and URL fragments.

**Web research sends data outside your machine even with local Ollama.** In Supervised mode, T3 Code may label the prompt **File read approval** and show “Searched” before the request runs. Review the query or URL before approving. Keep secrets, private code and signed URLs out of requests. Page contents and search results enter the conversation, including saved ACP history. The two tools use Exa's hosted MCP service directly and require no T3 Code plugin.

Exa offers rate-limited access without a key. To use your account in both the terminal and T3 Code, set `EXA_API_KEY` in `~/.local-model-harness/.env` on the machine running the harness. Keep the file private (`chmod 600`). A key in the process environment takes precedence. The harness reads the file on each approved request and ignores the workspace's `.env` for Exa. Account charges may apply.

Set `HARNESS_WEB=off` to remove both tools from new sessions. This does not restrict network access through Bash.

## Work with the agent

Try asking “List the files here, read the README and suggest one small improvement.” Follow up with “Apply that change.”

| Key or command | Action |
| --- | --- |
| Enter / Ctrl+J | Send / insert a newline |
| ↑ / ↓ | Browse prompt history |
| y / n | Approve or decline the displayed change, command, web request or MCP request |
| Esc or Ctrl+C during a turn | Stop generation and dismiss pending changes |
| `/clear` | Start a fresh conversation in the same workspace |
| `/exit` or Ctrl+C while idle | Close the terminal UI |

The agent can list directories and read files automatically. It asks before each write, exact-text edit, single-file deletion and Bash command. Writes can overwrite an entire file. Cancelling a turn leaves completed changes on disk.

**Review each Bash command before pressing y.** It runs on your computer with your user permissions, including access to the network, secrets on disk and files outside the project. Each call starts in the selected directory with a limited environment. Commands are non-interactive and time out after 60 seconds by default, with a five-minute maximum. The model receives the exit status and bounded stdout and stderr. The UI shows the tail of the output.

Try `pnpm start --tool-output compact` to limit Bash output to 4 KiB across both streams and shorten read and listing pages. The default is `standard`. Set `HARNESS_TOOL_OUTPUT` to use the same choice in the CLI and benchmarks.

The dedicated file tools reject paths outside the workspace, links, special files, `.git`, `.env` and `.env.*`. These restrictions apply only to the file tools. Use a trusted workspace.

Terminal conversations (`pnpm start`) live in memory. Use `/clear` to start over.

### How a turn works

T3 Code and the terminal allow 500 model steps per turn by default. A step is one model response and can include multiple tool calls. Set `--max-steps 1000` or `HARNESS_MAX_STEPS=1000` to change it. Use `--max-steps unlimited` to remove the harness limit. The model's context and output limits still apply. A loop can run indefinitely and incur costs on hosted models.

The agent checks its work during implementation. The harness reads back file writes and replacements to verify the saved text. After a successful turn with a completed file change or Bash command and at least two steps left, the harness asks Strands once how much extra review to run. This includes shell commands with nonzero exits, which can still change files. Chat, file reads and web research alone skip classification.

| Strands classification | Extra checks by the coding model |
| --- | --- |
| Exploration, documentation or mechanical change | None |
| Localized behavior change | One check from a caller's perspective |
| Substantial or sensitive change | Caller check and an independent check against the original requirements |

Each review starts from the conversation after implementation and can only read files and list directories. The coding model uses one reserved, tool-free step to write a single answer that leads with what changed, followed by checks and remaining issues. Review notes stay in the model context. T3 Code shows tool activity and the final answer when you reopen a session.

With only two steps left, the harness can run one check and summarize. Classification itself does not consume a coding step. A [study of the classifier](bench/experiments/work-classification.md) describes cases it missed.

Strands receives short excerpts of the original request, completed edits and shell commands, plus shell exit codes. These excerpts can contain sensitive data even after redaction. The harness excludes tool output and model reasoning. If the local classifier fails, returns an invalid decision or takes longer than 20 seconds, the harness keeps the completed answer and displays an automatic review warning. Run `pnpm check:strands` to diagnose it.

After an output cutoff the agent checks what actually reached disk. A second cutoff after work began prompts smaller writes. It never replays partial commands. Cancellation, a denied approval or a model error suppresses follow-ups. The [Harbor verification study](bench/experiments/unified.md) retains its original benchmark protocol for reproducibility.

## Benchmarks

Start Docker with Compose v2 and install [uv](https://docs.astral.sh/uv/). The default benchmark uses **paid OpenRouter inference** and six isolated project tasks. Use `--provider ollama` for local inference. Unattended Bash runs inside the task container.

```sh
pnpm benchmark --list
pnpm benchmark
pnpm benchmark --suite coding --repeat 2 --workers 5
pnpm benchmark --suite hard
pnpm benchmark --suite repos --list
pnpm benchmark --suite repos --repeat 4 --workers 4
pnpm benchmark --suite terminal
pnpm benchmark --suite terminal-bench --task fix-git --task build-cython-ext
pnpm benchmark:compare bench-results/harbor/BEFORE bench-results/harbor/AFTER
pnpm benchmark:report bench-results/harbor/CONTROL bench-results/harbor/A bench-results/harbor/B
```

The [repository suite](bench/README.md#repository-changes) starts from eight pinned open-source checkouts and grades changes with later upstream tests. The [experiment log](bench/experiments/README.md) covers hypotheses, trial data and decisions. See the [benchmark guide](bench/README.md) for scoring, public datasets and comparisons. The original 30 file-only tasks are available with `pnpm benchmark --suite full`.

Run `pnpm benchmark:budgets` for a [four-way response budget comparison](bench/README.md#compare-response-budgets) with loop detection. The default run uses 16 paid trials. The interactive terminal also warns when it sees repeating output or identical cycles of tool actions and results. Press Esc to stop a turn.

Run `pnpm benchmark:decisions --fixtures` to [evaluate local stall detection](bench/README.md#evaluate-local-decision-models) with Ollama. Use `--alongside` to measure the effect on local Glimmer throughput. See the [three-model results](bench/experiments/decisions.md).

[Review and recovery results](bench/experiments/local-reviews.md) show the paired scores, costs and failure analysis. Use `pnpm benchmark:review --round 1` for a [paired review study](bench/README.md#pair-glimmer-reviews-on-identical-solutions) on the eight local Harbor tasks. It restores each Glimmer solution before comparing Strands decisions and generic verification. This uses paid OpenRouter inference, Docker and local Ollama.

Use `pnpm benchmark:strands` for a [paid, live comparison](bench/README.md#test-strands-reminders-in-live-tasks) of the standard agent with and without Strands reminders at two thresholds. The [48-trial pilot](bench/experiments/strands.md) found no reliable score gain.

## Compare harnesses on Terminal-Bench 2.0

The [arena experiment log](bench/experiments/arena.md) describes the 78-task selection, fixed provider and model, and evaluation protocol. Requires Docker with Linux amd64 support, uv, OpenRouter credit and a reachable host.docker.internal for installed agents. Local here means this repository's agent using hosted inference. Harbor runs commands in fresh containers. Tool results go to OpenRouter. Keep the ignored trial logs private.

```sh
# List tasks without starting a trial
pnpm benchmark:arena --list
# Run the control, change revisions, then run the candidate and compare offline
pnpm benchmark:arena --arm local --run control --task fix-git
pnpm benchmark:arena --arm local --run candidate --task fix-git
pnpm benchmark:arena --run candidate --against control
# Cache the three installed agents before a five-harness run
bash bench/arena/prepare.sh
pnpm benchmark:arena --run comparison --task fix-git --jobs 2
pnpm benchmark:arena --run comparison --report
```

Omit `--task` to run the whole selection. Without `--arm` this requests 390 paid trials. Reuse the run name to resume missing attempts at the same revision. Use a fresh name after changing code. Use `--retry` only after checking that ungraded trials have stopped. Scored failures stay in the comparison.

In a multi-agent report, `matched` counts tasks graded for every agent. Token, time and cost totals cover only the `measured` subset with complete counters for every agent. Time is summed agent execution time in milliseconds. Each opponent’s `beatLocal` and `lostToLocal` count its wins and losses against this harness on the same matched set. A grader pass still counts when an agent errors after saving its work. The CSV preserves both the score and error. The two-revision `--against` report shows coverage per metric.

## Develop

```sh
pnpm typecheck
pnpm test
python3 -B -m unittest discover -s test -p '*_test.py'
pnpm build
node dist/src/cli.js --help
```

Tests use temporary directories and a scripted model, so they run without Ollama.

- [src/agent.ts](src/agent.ts) configures the OpenHarness agent, session and approval policy.
- [src/model.ts](src/model.ts) connects to Ollama through the AI SDK's OpenAI-compatible provider.
- [src/bash.ts](src/bash.ts) defines the command tool, output limits and interactive host process.
- [src/workspace.ts](src/workspace.ts) defines the file tools, search and path checks.
- [src/container-tools.ts](src/container-tools.ts) implements file operations inside Harbor.
- [src/review-classifier.ts](src/review-classifier.ts) builds the bounded request and maps Strands decisions to review counts.
- [src/verification.ts](src/verification.ts) controls review and cutoff recovery.
- [src/terminal.ts](src/terminal.ts) handles input and approvals. [src/transcript.ts](src/transcript.ts) renders session events.
