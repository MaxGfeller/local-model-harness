# Evaluating the harness

Run from the repository root after `pnpm install`. Start Docker with Compose v2 and put [uv](https://docs.astral.sh/uv/) on your PATH. The runner uses uv to provision Python 3.13 and Harbor 0.31.0. First runs may download large task images.

**The default is paid OpenRouter inference.** Set `OPENROUTER_API_KEY` in the environment or ignored `.env`. The benchmark uses `meta/muse-glimmer-1.5` with low reasoning effort, up to 4,096 generated tokens per call and the Inworld route pinned. With an explicit `--model`, supply `--route` to pin the endpoint. Use `--provider ollama` to run inference locally. The server receives task instructions and command results.

```sh
pnpm benchmark --list
pnpm benchmark --oracle
pnpm benchmark
pnpm benchmark --task warehouse --provider ollama
pnpm benchmark --suite terminal
pnpm benchmark --suite terminal-bench --task fix-git --task build-cython-ext
```

`--list` and `--help` work offline. For public suites, `--list` prints the versioned registry ID. **Omitting `--task` runs the entire selected suite**. Add repeated `--task` flags to select a subset and `--repeat 3` for three fresh attempts per task. Harbor runs one trial at a time. `--oracle` runs task authors' reference solutions without model calls where provided.

## Local terminal tasks

`pnpm benchmark` defaults to `--suite projects`. Each task starts with a small JavaScript project. The model receives all requirements in one request, gets a terminal and can write and run its own tests. Only the final state is graded. [export-projects.ts](export-projects.ts) combines the prompts in [projects/](projects/) and [marathon.ts](marathon.ts) with a shared instruction to keep the synchronous API, use only Node built-ins and test the implementation. Read the exact generated prompts in `bench-results/export-*/projects/<task>/instruction.md`.

| Project | Work |
| --- | --- |
| Stock | Replay inventory events, enforce reservations, deduplicate and transfer stock, restore snapshots |
| Planner | Schedule dependency waves, honor priorities, locks and target filters, invalidate cached builds |
| Router | Match parameters and wildcards, resolve conflicting routes and implement method negotiation |
| Sheet | Evaluate references, sums, ranges and lazy conditionals across spreadsheet revisions |
| Booking | Merge intervals, expand recurring events and find aligned slots across multiple calendars |
| Warehouse | Implement Stock and Planner together, then integrate them under 37 final checks |

`--suite terminal` provides two standalone CLI repair tasks. Each includes a broken implementation and public tests. The links open the exact prompts.

- [build-cache](tasks/build-cache/instruction.md) tests stale dependency invalidation across processes, selective builds and preserving valid output when a graph is broken.
- [event-rollup](tasks/event-rollup/instruction.md) tests streaming file and stdin input, per-tenant deduplication, error locations and processing a 64 MiB stream with a 32 MiB JS heap.

## Public datasets

All five suites use the [Harbor registry](https://github.com/harbor-framework/harbor/blob/main/registry.json). Choose a suite based on which part of the harness changed.

| `--suite` | Dataset | Tasks | What to measure |
| --- | --- | ---: | --- |
| `terminal-bench` | [Terminal-Bench 2.0](https://github.com/harbor-framework/terminal-bench-2) | 89 | Terminal use, environment debugging, builds and multi-step execution |
| `swebench` | [SWE-bench Verified](https://www.swebench.com/) | 500 | Fixing real issues in existing repositories |
| `swebench-pro` | [SWE-bench Pro](https://huggingface.co/datasets/ScaleAI/SWE-bench_Pro) | 731 | Larger changes and longer issue resolution |
| `swebench-multilingual` | [SWE-bench Multilingual](https://www.swebench.com/) | 300 | Repository work across programming languages |
| `aider` | [Aider Polyglot](https://aider.chat/docs/leaderboards/) | 225 | Focused implementation exercises across six languages |

Terminal-Bench 2.0 uses its own Harbor tasks and verifiers. The other suites use Harbor adaptations. Their environment, tools, retry rules and scoring can differ from the original leaderboards. Label results with the exact dataset version, task selection, model, route, step budget and number of attempts. A subset is a smoke test. Keep a held-out set for evaluating changes after development.

## Execution and grading

[Harbor](https://docs.harborframework.com/agents/custom-agents) creates a fresh Docker environment for each attempt. The [Python adapter](harbor_agent.py) connects the [TypeScript OpenHarness worker](worker.ts) to Harbor. The worker gets one tool, Bash, for all inspection, editing and verification. Commands execute via Harbor inside the task environment. The host CLI's file tools and host shell are unavailable. Inference runs outside the task container.

Each Bash call starts in the task's initial directory. The tool keeps the start and end of long outputs and reports the exit code. Calls default to 60 seconds and can request up to 300 seconds. The model gets 500 steps by default, configurable via `--max-steps` or `HARNESS_MAX_STEPS`. The task's wall-clock limit still applies.

Our eight tasks disable container networking at runtime, allow 900 seconds for the agent and 90 for verification. Harbor supplies the hidden tests after the attempt. A task earns 1 only when all final checks pass, otherwise 0. Public tasks define their own resource limits, networking and verifiers. Review third-party task images and configuration before running them on a sensitive machine.

## Measuring tool output

The [Phase 1 comparison](experiments/tool-output.md) covers 62 live trials across 13 tasks and includes per-trial measurements.

Use `--tool-output standard` or `--tool-output compact` with any suite. The CLI flag overrides `HARNESS_TOOL_OUTPUT`. The default is `standard`.

| Tool | Standard | Compact |
| --- | --- | --- |
| Bash | First 2,000 and last 10,000 characters per stream for long output | 4 KiB of UTF-8 text shared across stdout and stderr, plus JSON framing. Retain both ends, prefer the tail and omit empty streams. Always include exit status. |
| Read | 32 KiB of content, default 2,000 lines | 6 KiB of content, at most 120 lines plus line numbers and metadata |
| List | 32 KiB of entries, default 2,000 entries | 6 KiB of entries, at most 48 entries plus metadata |

Use the returned offset to request the next file page. For truncated Bash output, narrow the command or save the output to a file in the task. Harbor evaluates Bash only. The interactive CLI and the original file-only runner also use paginated file tools. The two policies share a prompt, tool schemas, command timeouts and step budget.

## Compare two Harbor runs

1. Start with a clean commit. Run a fixed selection, for example `pnpm benchmark --suite terminal --repeat 3 --tool-output standard`. Keep the directory containing the printed job result.
2. Repeat with `--tool-output compact`. For a code comparison instead, leave the policy fixed and change only the revision. Use the same machine, model and provider route.
3. Compare offline. Both arguments are directories, each containing a Harbor `result.json`.

```sh
pnpm benchmark:compare bench-results/harbor/BEFORE bench-results/harbor/AFTER
```

The comparison requires completed harness jobs with matching task names, checksums, repetition counts, model, provider, requested route and step limit. It rejects exceptions and missing or invalid rewards. Check the actual backend in the per-call traces separately. Look at mean reward over **all attempts** first. Per-task time averages include only successful trials. The per-task changes table shows candidate minus baseline means across all trials. Command counts, tool bytes, total input, output tokens, uncached input and reported cost include failed attempts too. Tool bytes measure serialized tool results once at the OpenHarness session boundary. Input tokens include history sent again on subsequent calls. A missing usage counter yields an unknown total. Recheck speed on Ollama before inferring local latency from hosted runs.

Harbor saves each job in `bench-results/harbor/<revision>-<timestamp>/`. Inspect the job's `result.json` for rewards and exceptions, each trial's `verifier/` for test output, and `agent/metrics.json` for model calls, command timings, exit codes and provider usage. Check the rewards even when the runner exits successfully. Keep logs local since third-party tests can print task data.

## Original file-only benchmark

Use this separate benchmark to measure multi-turn retention or run without Docker or uv. Scores from this protocol and the terminal protocol are separate baselines. Older reports from before the configurable step limit have a different fingerprint.

```sh
pnpm benchmark --suite full
pnpm benchmark --suite quick
pnpm benchmark --suite long
pnpm benchmark --suite marathon --timeout 1800
pnpm benchmark --task router/diagnostics --task planner/incremental --repeat 3
```

The full suite contains 25 individual tasks and five longer sessions across the five projects. The quick suite runs the first task in each. The long suite runs only the five-turn sessions. A task ID containing a slash selects the file-only protocol unless a suite is specified.

Each individual task starts with an existing implementation of earlier features. A journey starts with the original project. The same model session and workspace persist for five requests. Each request runs all earlier checks again. The overall journey fails if any checkpoint fails, even when later code repairs the failure.

The separate **warehouse marathon** alternates between Stock and Planner for ten turns, followed by an integration request. The final checkpoint runs 37 checks. This exercises context retention and cross-package changes. It can exceed small context windows. Increase the per-task timeout above the default 600 seconds for slower local models.

These are synthetic behavior tests. They cover synchronous ES modules with JSON inputs and outputs. They do not measure large-repository navigation, package installation, shell use, code style, or the general ability to fix production issues. The five journeys reuse the individual requirements, so treat them as a separate measure of retention.

### File-only scoring and isolation

- The runner creates an empty temporary directory per task, copies only its starting files and automatically approves file operations there. Every repetition starts over.
- The model sees only the user requests and the normal tool results. Hidden checks and future reference solutions stay outside the workspace.
- Each example runs in a fresh QuickJS WebAssembly context with a workspace-only module loader, 16 MiB heap limit and a 250 ms execution deadline. Generated code gets no Node APIs, environment variables, filesystem or network bindings. The host compares the returned JSON with the expected value.
- A pass requires every check and a completed model response at every turn. Reaching the step limit, timing out or returning broken code counts against the score. Provider errors interrupt the suite. Exit codes are 0 for success, 1 for scored failures and 2 for configuration or infrastructure errors.
- The runner saves a JSON checkpoint in `bench-results/` after each task. It removes scratch workspaces. Traces omit prompt text, generated code and private reasoning. They include file names, short errors, tool activity, usage and timing.

### Compare file-only changes

1. Commit the harness version you want to measure. Run `pnpm benchmark --suite full` and keep its report. For a quick estimate of natural variation, repeat identical tasks before changing code. Include journeys in any experiment about long contexts.
2. Change one behavior. Rerun with the same flags and `--compare bench-results/BASELINE.json`. The runner checks task content, order, repeat count, provider settings, timeout and grader version before starting. It reports gains and regressions. Timing deltas include only pairs that both passed. A negative delta means the new run finished sooner.
3. Check success first. Compare median verified time, failed checks, generated tokens, uncached input, bytes of tool results, tool errors and cost. Repeat promising results with a reversed run order to check for warm-cache and provider load effects.
4. Confirm token savings on Ollama before making claims about local speed. Hosted and local inference can use different quantization, templates, caches and hardware.

For example, to compare the same two tasks three times per revision, first save a baseline.

```sh
pnpm benchmark --task stock/journey --task planner/incremental --repeat 3
```

After the change, substitute the first command's report path.

```sh
pnpm benchmark --task stock/journey --task planner/incremental --repeat 3 --compare bench-results/BASELINE.json
```

If a run stops, pass its original flags and `--resume bench-results/PARTIAL.json` from an unchanged harness. Resume requires the same tool output policy and a run started from a clean Git revision. It keeps completed failures as well as successes, restarts the interrupted task from scratch and writes a new report. Previous interrupted attempts can still incur provider charges. Keep the original file for accounting.

### Reading the file-only JSON

- `elapsedMs` includes inference, tool execution and grading. `firstActionMs` is the start of the first tool call. `firstChangeMs` is the start of the first successful mutation. Each model call has its own time to first generated delta, including reasoning and tools.
- Input counts accumulate across calls. `uncached` subtracts cache reads. Reasoning is part of output. A missing provider counter produces a null total. `reportedUsd` sums available charges only. Check `missingUsage` before interpreting partial runs.
- `peakRss` is sampled memory use of the Node benchmark process in bytes. It excludes the inference server and model. Tool result bytes measure the serialized output at the session boundary.
- The trace includes the Git revision and a fingerprint of evaluation inputs. Edit [scenario.ts](scenario.ts) and [projects/](projects/) to extend the suite. Bump the grader version in [cli.ts](cli.ts) when changing scoring semantics. Run `pnpm test` to verify the fixtures and the grader.
