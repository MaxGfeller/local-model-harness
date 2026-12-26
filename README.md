# Local Model Harness

A terminal coding agent for local, tool-capable Ollama models. [OpenHarness](https://github.com/MaxGfeller/open-harness) runs the conversation and tool loop. [Pi TUI](https://github.com/earendil-works/pi/tree/main/packages/tui) provides the editor, terminal scrollback and streamed Markdown.

## Run

Use Node.js 22.19 or newer and pnpm 10. Start Ollama and check which models are installed with `ollama list`.

```sh
pnpm install
pnpm start
```

The default workspace is the current directory. To work on another project, pass its path from this checkout.

```sh
pnpm start ~/projects/my-app
pnpm start ~/projects/my-app --model gpt-oss:20b
```

The model defaults to `muse-glimmer-1.5:latest`. Set `OLLAMA_MODEL` to change the default or pass `--model` for one session. Muse Glimmer uses low reasoning effort to keep tool calls responsive. Other models use their defaults.

For hosted inference, set `OPENROUTER_API_KEY` in the environment or in the ignored `.env` file, then use `pnpm start --provider openrouter`. This sends prompts and tool results to OpenRouter and its inference provider. The hosted default is `meta/muse-glimmer-1.5` with low reasoning effort and a 4,096-token output limit per call.

The local client connects to Ollama at `http://127.0.0.1:11434/v1`. A custom `OLLAMA_HOST` changes where prompts and file contents go. Use a local server and a locally installed model to keep them on your machine.

## Work with the agent

Try asking “List the files here, read the README and suggest one small improvement.” Follow up with “Apply that change.”

| Key or command | Action |
| --- | --- |
| Enter / Ctrl+J | Send / insert a newline |
| ↑ / ↓ | Browse prompt history |
| y / n | Approve or decline the displayed change |
| Esc or Ctrl+C during a turn | Stop generation and dismiss pending changes |
| `/clear` | Start a fresh conversation in the same workspace |
| `/exit` or Ctrl+C while idle | Close the terminal UI |

The agent can list directories and read files automatically. It asks before each write, exact-text edit or single-file deletion. Writes can overwrite an entire file. Cancelling a turn leaves completed changes on disk.

Use a trusted workspace. The tools reject paths outside it, links, special files and access to `.git` contents. These checks run in the CLI process and do not provide OS-level isolation. The tools block `.env` and `.env.*`. Other ignored files can be read. The agent has no shell or recursive deletion tool.

Conversations live in memory. Each turn can use up to 20 model steps. Use `/clear` if a long conversation fills the model's context window.

## Benchmarks

Run `pnpm benchmark --list` offline. Run `pnpm benchmark` for the 30-task suite with **paid OpenRouter inference**. Try `pnpm benchmark --suite quick` for five tasks or `pnpm benchmark --suite marathon` for an eleven-turn integration exercise. Use `--provider ollama` to keep inference local.

[Benchmark guide](bench/README.md) covers isolated grading, report metrics, resuming interrupted runs and comparing changes.

## Develop

```sh
pnpm typecheck
pnpm test
pnpm build
node dist/src/cli.js --help
```

Tests use temporary directories and a scripted model, so they run without Ollama.

- [src/agent.ts](src/agent.ts) configures the OpenHarness agent, session and approval policy.
- [src/model.ts](src/model.ts) connects to Ollama through the AI SDK's OpenAI-compatible provider.
- [src/workspace.ts](src/workspace.ts) defines the five file tools and path checks.
- [src/terminal.ts](src/terminal.ts) handles input and approvals. [src/transcript.ts](src/transcript.ts) renders session events.
