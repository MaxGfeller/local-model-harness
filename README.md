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
| y / n | Approve or decline the displayed change or command |
| Esc or Ctrl+C during a turn | Stop generation and dismiss pending changes |
| `/clear` | Start a fresh conversation in the same workspace |
| `/exit` or Ctrl+C while idle | Close the terminal UI |

The default agent can list directories and read files automatically. It asks before each write, exact-text edit, single-file deletion and Bash command. Writes can overwrite an entire file. Cancelling a turn leaves completed changes on disk.

**Review each Bash command before pressing y.** It runs on your computer with your user permissions, including access to the network, secrets on disk and files outside the project. Each call starts in the selected directory with a limited environment. Commands are non-interactive and time out after 60 seconds by default, with a five-minute maximum. The model receives the exit status and bounded stdout and stderr. The UI shows the tail of the output.

Try `pnpm start --tool-output compact` to limit Bash output to 4 KiB across both streams and shorten read and listing pages. The default is `standard`. Set `HARNESS_TOOL_OUTPUT` to use the same choice in the CLI and benchmarks.

The dedicated file tools reject paths outside the workspace, links, special files, `.git`, `.env` and `.env.*`. These restrictions apply only to the file tools. Use a trusted workspace.

Conversations live in memory. Each turn allows 500 model steps by default. One step can issue multiple tool calls. Override it with `pnpm start --max-steps 1000` or `HARNESS_MAX_STEPS`. The model's context window can fill sooner. Use `/clear` to start over.

### Agent profiles

For a mix of tasks, try **`--profile caller`**. Glimmer predicts outcomes before editing and probes a counterexample after implementation. **`--profile adaptive`** uses the same approach but switches to a two-risk checklist for requests that appear to cite a specification. Both keep the same approvals and cutoff recovery as `split`. See the [measurements and limitations](bench/experiments/adaptive.md).

For changes to existing libraries, try **`--profile downstream`**. Glimmer predicts examples before editing, then checks the saved patch from a caller's perspective. The review uses up to eight remaining steps. Use `--profile matrix` for the same initial guidance without the extra review. We developed these profiles on the [repository benchmark](bench/experiments/repos.md). The default remains `split`.

For larger implementation requests, try **`--profile thorough`**. It asks Glimmer to check representation and ordering assumptions up front. After the model finishes work, it gives the model up to eight remaining steps to test two risks against the saved code and repair demonstrated defects. The review uses the same approvals. It adds latency and tokens. See the [fresh runs and paired reviews](bench/experiments/hard.md).

The default `split` profile resumes when the provider reports an output cutoff. The first retry checks what was saved. If that retry also hits the output limit and the turn has used Bash or a file-changing tool, the harness asks for one small write at a time and allows up to eight remaining steps. The prompt suggests a 500-token command target. The harness never replays partial commands. A cancellation, denial or model error suppresses recovery. Use `--profile recover` for a single retry or `--profile baseline` to turn recovery off.

```sh
pnpm start ~/projects/my-app --profile adaptive
pnpm start ~/projects/my-app --profile thorough
pnpm start ~/projects/my-app --profile tools
pnpm start ~/projects/my-app --profile verify
pnpm start ~/projects/my-app --provider openrouter --max-output-tokens 4096
```

`tools` adds automatic single-line literal search. `verify` also offers a named test command and can prompt once for a passing check after the last change. Review every verification command just like Bash. A zero exit status only describes the command the model chose. The [profile guide](bench/README.md#agent-profiles) covers all variants, including optional retrieval that sends project excerpts with the prompt.

## Benchmarks

Start Docker with Compose v2 and install [uv](https://docs.astral.sh/uv/). The default benchmark uses **paid OpenRouter inference** and six isolated project tasks. Use `--provider ollama` for local inference. Unattended Bash runs inside the task container.

```sh
pnpm benchmark --list
pnpm benchmark
pnpm benchmark --suite coding --profile adaptive --repeat 2 --workers 5
pnpm benchmark --suite hard --profile thorough
pnpm benchmark --suite repos --list
pnpm benchmark --suite repos --profile downstream --repeat 4 --workers 4
pnpm benchmark --suite terminal
pnpm benchmark --suite terminal-bench --task fix-git --task build-cython-ext
pnpm benchmark:compare bench-results/harbor/BEFORE bench-results/harbor/AFTER
pnpm benchmark:report bench-results/harbor/CONTROL bench-results/harbor/A bench-results/harbor/B
```

The [repository suite](bench/README.md#repository-changes) starts from eight pinned open-source checkouts and grades changes with later upstream tests. The [experiment log](bench/experiments/README.md) covers hypotheses, trial data and decisions. See the [benchmark guide](bench/README.md) for scoring, public datasets and comparisons. The original 30 file-only tasks are available with `pnpm benchmark --suite full`.

Run `pnpm benchmark:budgets` for a [four-way response budget comparison](bench/README.md#compare-response-budgets) with loop detection. The default run uses 16 paid trials. The interactive terminal also warns when it sees repeating output or identical cycles of tool actions and results. Press Esc to stop a turn.

Run `pnpm benchmark:decisions --fixtures` to [evaluate local stall detection](bench/README.md#evaluate-local-decision-models) with Ollama. Use `--alongside` to measure the effect on local Glimmer throughput. See the [three-model results](bench/experiments/decisions.md).

[Review and recovery results](bench/experiments/local-reviews.md) show the paired scores, costs and failure analysis. Use `pnpm benchmark:review --round 1` for a [paired review study](bench/README.md#pair-glimmer-reviews-on-identical-solutions) on the eight local Harbor tasks. It restores each Glimmer solution before comparing Strands decisions and generic verification. This uses paid OpenRouter inference, Docker and local Ollama.

Use `pnpm benchmark:strands` for a [paid, live comparison](bench/README.md#test-strands-reminders-in-live-tasks) of the `recover` profile and two Strands reminder thresholds. The [48-trial pilot](bench/experiments/strands.md) found no reliable score gain.

## Compare harnesses on Terminal-Bench 2.0

The [arena experiment log](bench/experiments/arena.md) describes the 78-task selection, fixed provider and model, and evaluation protocol. Requires Docker with Linux amd64 support, uv, OpenRouter credit and a reachable host.docker.internal for installed agents. Local here means this repository's agent using hosted inference. Harbor runs commands in fresh containers. Tool results go to OpenRouter. Keep the ignored trial logs private.

```sh
# List tasks without starting a trial
pnpm benchmark:arena --list
# Compare two profiles on one task, then read the matched results offline
pnpm benchmark:arena --arm local --run control --task fix-git
pnpm benchmark:arena --arm local --run candidate --profile literal --task fix-git
pnpm benchmark:arena --run candidate --against control
# Cache the three installed agents before a five-harness run
bash bench/arena/prepare.sh
pnpm benchmark:arena --run comparison --task fix-git --jobs 2
pnpm benchmark:arena --run comparison --report
```

Omit `--task` to run the whole selection. Without `--arm` this requests 390 paid trials. Reuse the run name to resume missing attempts at the same revision. Use a fresh name after changing code or profiles. Use `--retry` only after checking that ungraded trials have stopped. Scored failures stay in the comparison.

In a multi-agent report, `matched` counts tasks graded for every agent. Token, time and cost totals cover only the `measured` subset with complete counters for every agent. Time is summed agent execution time in milliseconds. Each opponent’s `beatLocal` and `lostToLocal` count its wins and losses against this harness on the same matched set. A grader pass still counts when an agent errors after saving its work. The CSV preserves both the score and error. The two-profile `--against` report shows coverage per metric.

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
- [src/profile.ts](src/profile.ts) defines the profile settings. [src/context.ts](src/context.ts) selects project excerpts and [src/verification.ts](src/verification.ts) controls follow-ups.
- [src/terminal.ts](src/terminal.ts) handles input and approvals. [src/transcript.ts](src/transcript.ts) renders session events.
