# Evaluating the harness

Run from the repository root after `pnpm install`. Start Docker with Compose v2 and put [uv](https://docs.astral.sh/uv/) on your PATH. The runner uses uv to provision Python 3.13 and Harbor 0.31.0. First runs may download large task images.

**The default is paid OpenRouter inference.** Set `OPENROUTER_API_KEY` in the environment or ignored `.env`. The benchmark uses `meta/muse-glimmer-1.5` with low reasoning effort, up to 4,096 generated tokens per call and the Inworld route pinned. With an explicit `--model`, supply `--route` to pin the endpoint. Use `--provider ollama` to run inference locally. The server receives task instructions and command results.

```sh
pnpm benchmark --list
pnpm benchmark --oracle
pnpm benchmark
pnpm benchmark --task warehouse --provider ollama
pnpm benchmark --suite repos --list
pnpm benchmark --suite terminal
pnpm benchmark --suite terminal-bench --task fix-git --task build-cython-ext
```

`--list` and `--help` work offline. For public suites, `--list` prints the versioned registry ID. **Omitting `--task` runs the entire selected suite**. Add repeated `--task` flags to select a subset and `--repeat 3` for three fresh attempts per task. Harbor runs one trial at a time by default. Use `--workers 4` for four concurrent trials. `--oracle` runs task authors' reference solutions without model calls where provided.

## All local coding tasks

`--suite coding` runs six projects, two terminal repairs, four hard projects and eight pinned repository changes. Each task carries one binary grade per repetition. File-only scenarios have their own protocol below. For the profile comparison, see the [adaptive study](experiments/adaptive.md).

```sh
pnpm benchmark --suite coding --list
pnpm benchmark --suite coding --oracle --workers 2
pnpm benchmark --suite coding --profile adaptive --repeat 2 --workers 5
```

## Repository changes

The [repository study](experiments/repos.md) compares `split` and `thorough` and tracks the follow-up experiments. The original holdout has now informed `downstream`. Reserve different projects for a new blind evaluation.

`--suite repos` runs eight modifications to existing public packages. The [manifest](repos/tasks.json) fixes the repository, upstream revision, task request, submitted source paths and test modules. Each link below opens the upstream change **including its solution**. Keep those links out of the agent prompt.

| Cohort | Task | Requested change |
| --- | --- | --- |
| development | [click](https://github.com/pallets/click/compare/06b2a678741131fd577ce170e23e5ca0aeba0309...9f0bcdf0d868edfc71435cd0aac2dcc08cf94828) | Expose a display spec for parameters and migrate deprecations without breaking subclasses. |
| development | [attrs](https://github.com/python-attrs/attrs/compare/71bcb936281a8649cc2fd29caa3c89bd5666af77...bc28ba9b990378ae74de9243aba5adcad562f9f7) | Add a keyword-only marker that works with annotations, inheritance and field transformations. |
| development | [boltons](https://github.com/mahmoud/boltons/compare/961dcff3f42e73b245aef65e377fe82763b257bb...4e5faa3d7e4008d89e0d8bf1ea87b6d9a061a16d) | Repair writes, rollover and multibyte seeks in spooled I/O. |
| development | [more-itertools](https://github.com/more-itertools/more-itertools/compare/9210d54527ddfa63ebe75cd5b5daa0201902c674...18c57c720fc5a7672439ea45a5393a8c1ff40d1e) | Add running extrema and immutable statistics with sliding windows. |
| holdout | [packaging](https://github.com/pypa/packaging/compare/46167dcdb1c8ae42c2dd72d3fdb91564be65a0db...0efe21aa398df645c259ee31e54a8a4400b1fc6b) | Preserve structured diagnostics for invalid markers and requirements, including through pickle. |
| holdout | [dateutil](https://github.com/dateutil/dateutil/compare/bd5fd88b0b0255dd364b57af58acf89389c6c69d...21b6862a1e5674ac98695cb35afa5dd8ab6711c1) | Support copying and serializing cached recurrence rules and sets. |
| holdout | [rich](https://github.com/Textualize/rich/compare/1d402e0c59f8765e420a5a4440eb2fca7465d1ae...31930ddc842d9e1cd224327d5f6c22eff4a87f82) | Correct display width for control characters and zero-width joiners. |
| holdout | [commander](https://github.com/tj/commander.js/compare/00af6030686912a9101f18974d7d0189c42e2f3e...c324ea3d70e00d8cff6d14edde4366af1ed3b7c3) | Group options and subcommands in generated CLI help, including implicit help and sorting. |

```sh
pnpm benchmark --suite repos --list
pnpm benchmark --suite repos --oracle --workers 4
pnpm benchmark --suite repos --cohort development --profile split --repeat 2 --workers 4
pnpm benchmark --suite repos --cohort development --profile thorough --repeat 2 --workers 4
pnpm benchmark --suite repos --cohort holdout --profile split --repeat 2 --workers 4
pnpm benchmark --suite repos --task commander --profile thorough
pnpm benchmark --suite repos --profile downstream --repeat 4 --workers 4
```

Without a cohort or task filter the runner selects all eight repositories. To compare profiles, use the same filters and repetition count and run `pnpm benchmark:report` on the job directories. Model calls are paid by default. Listing and oracle runs do not use a model. Use development results to choose any new policy before viewing the holdout. After using a holdout to make decisions, reserve new projects for subsequent confirmation.

### What runs inside a trial

1. Git fetches each pinned change and its parent into an ignored bare cache in `bench-results/upstream`. Rich spans three commits including an upstream test correction. First use requires Git, GitHub, base images and dependency downloads. The Python image uses Linux amd64 and may require emulation on Apple Silicon.
2. The [exporter](repos/export.ts) writes standalone Harbor tasks below `bench-results/repositories-*`. The agent gets an offline snapshot of the starting project in `/app`, including its public tests. There is no Git history. The generated `instruction.md` adds the submitted paths and public test command to the request. No upstream solution or changed tests are in the image.
3. When the agent exits, the verifier copies only the submitted implementation directories into a fresh project with the later upstream tests. It runs the selected pytest or Jest modules. Their exit status determines the binary score. This checks relevant tests and regressions, without grading documentation, typing or the entire upstream CI suite. The oracle substitutes upstream implementation directories.
4. The task limit is 900 seconds, one CPU and 1.5 GiB of memory. The verifier has 120 seconds, with a 105-second test timeout. Automatic trial retries are disabled. Look for `agent/actions.events`, `agent/metrics.json` and `verifier/test-stdout.txt` under each trial in `bench-results/harbor`. Traces can contain code and command output. Keep them private.

## Hard coding projects

Each project starts in a fresh, offline Node 22 container. The agent sees one request, a detailed specification and public smoke tests. Hidden tests arrive after the worker exits. Harbor scores the whole task as 1 only if every group passes. Group counts are diagnostics. A syntax error or timeout can prevent multiple groups from running. The agent has 900 seconds, one CPU and 1 GiB of memory. The verifier has 90 seconds and limits the test process to 75 seconds.

| Exact prompt | Specification | Hidden groups |
| --- | --- | ---: |
| [ledger](hard/ledger/instruction.md) | [Recover a transaction journal](hard/ledger/environment/SPEC.md) with scheduled releases, idempotent batches, transfers and historical reads across process restarts. | 9 |
| [resolver](hard/resolver/instruction.md) | [Solve package constraints](hard/resolver/environment/SPEC.md) with backtracking, platform rules, optional edges, cycles, stable build ordering and incremental rebuilds. Includes 36 seeded networks checked against exhaustive search. | 10 |
| [query](hard/query/instruction.md) | [Compile an analytics language](hard/query/environment/SPEC.md) with typed filters, joins, grouped aggregates, stable sorting and a batch CLI. A 20,000 by 20,000 join must finish within five seconds. | 11 |
| [importer](hard/importer/instruction.md) | [Stream and merge CSV revisions](hard/importer/environment/SPEC.md) across arbitrary byte boundaries. Publish atomically and process 200,000 records under a 32 MiB V8 old-space limit. | 8 |

```sh
pnpm benchmark --suite hard --list
pnpm benchmark --suite hard --oracle
pnpm benchmark --suite hard --profile split --repeat 4
pnpm benchmark --suite hard --profile thorough --repeat 4
```

The oracle runs the checked-in solutions. The last two commands each run 16 paid attempts. The [experiment log](experiments/hard.md) separates fresh runs from reviews on identical saved code.

## Pair Glimmer reviews on identical solutions

Use `--shadow` on an existing round to record Strands decisions without changing the solution. The replay policy `adaptive` always probes a caller's counterexample. The live profile can also select the `audit` checklist. Use `paired` to probe both risks together or `compact` to shorten earlier successful command output before the caller review. See [matched results and commands](experiments/adaptive-replays.md).

`pnpm benchmark:review` runs the six local projects and two local terminal tasks by default. Specify `--suite hard` for the four larger projects. Both use the `recover` profile, OpenRouter Glimmer via Inworld and four concurrent Harbor workers. It uses paid inference for the original attempts and any follow-up calls. Run Ollama with `strands-decider` installed and its local `/v1/systemone` endpoint available for the judged policies.

```sh
# Choose unused round numbers. Each round runs every task once per policy.
pnpm benchmark:review --round 101 --round 102
pnpm benchmark:review --round 103 --limit 2048
# Offline summary and CSV with one row per original and review pair.
pnpm benchmark:review --summary --round 101 --round 102
pnpm -s benchmark:review --report --round 101 --round 102 > bench-results/pairs.csv
```

The worker saves the final `/app` tree and conversation without reasoning before Harbor installs the verifier. Each policy restores that solution in a fresh container. All except `independent` retain the original conversation. The worker can spend up to eight remaining steps on one extra pass. It skips incomplete attempts and attempts with fewer than two steps left. No verifier output goes to Glimmer or Strands. Temporary files outside `/app`, processes and the original clock are not restored.

| Policy | Action |
| --- | --- |
| `control` | Restore and grade unchanged, with no model calls. |
| `always` | Request one generic counterexample search with executable checks. |
| `weak` | Ask Strands whether recent checks justify that review. Follow the winning choice. |
| `route` | Ask Strands to choose a grammar, differential, sequence or integration check. |
| `tuned` | Use the same question as `weak` and review at a score of 0.30 or above. |

The default run captures solutions and runs the five policies above. Three additional policies compare checklists. `audit` asks for executable checks of two risks in the saved solution. `independent` starts with only the request, the same checklist and the saved files. `interactions` extends the retained checklist with hand-worked cases and direct test exit checks.

```sh
pnpm benchmark:review --suite hard --round 101 --capture-only
pnpm benchmark:review --suite hard --round 101 --policy control --policy audit --policy independent --policy interactions
pnpm benchmark:review --suite hard --round 101 --summary --policy control --policy audit --policy independent --policy interactions
```

Specify one or more `--policy` flags to run missing policies against an existing capture, or to select reports. Replays use the original response limit. The report checks task checksums, model, route, limits and unchanged scores for skipped reviews. Compare `initial` and `final` for each pair. Add `extraOutput`, `extraUncached`, `extraUsd` and `extraMs` to the original counters for that policy. Judge latency is included in `extraMs`. A blank usage counter is unknown. Count the shared original only once when totaling the experiment bill.

Two optional recovery policies run only after the original worker stopped on a second output cutoff. Both request smaller writes. The `salvage` policy also asks Strands whether the commands show any saved progress and chooses a restart or resume instruction. All other tasks are regraded unchanged.

```sh
pnpm benchmark:review --round 103 --policy split --policy salvage
pnpm benchmark:review --summary --round 103 --policy split --policy salvage
```

**Keep the raw artifacts private.** The ignored `bench-results/local-study` and `bench-results/hard-study` folders include source archives, tool inputs and outputs, user requests and model answers. Only restore trusted local study checkpoints. This runner requires the local Node task layout and does not run public benchmarks.

## Evaluate local decision models

This experiment runs on the host through Ollama at `127.0.0.1:11434`. It uses neither Docker nor a paid provider. The judges cannot execute commands or interrupt the coding agent. Use an Ollama version with the `/v1/systemone` endpoint and support for the selected models. The measured runs used Ollama 0.40.25 on Apple silicon.

```sh
ollama pull laya
ollama pull strands-decider
ollama pull pplx-decider-flash
pnpm benchmark:decisions --fixtures
pnpm benchmark:decisions --fixtures --model laya
ollama pull muse-glimmer-1.5
pnpm benchmark:decisions --alongside
```

**On a fresh checkout**, use `--fixtures` for 12 matched pairs of five-step histories. Each pair has one stalled example and one control. The runner also reverses the two criteria on these fixtures to check answer-order sensitivity. See [the exact histories and manual labels](decisions/fixtures.ts) and [the question](decisions/ollama.ts).

**For historical replay**, keep the original private `.events` files in the run directories referenced by [arena trials](experiments/arena-trials.csv) and [budget trials](experiments/budget-trials.csv) under `bench-results/arena/` and `bench-results/budgets/`. Run from the repository root.

```sh
pnpm benchmark:decisions
pnpm benchmark:decisions --report
pnpm benchmark:decisions --alongside --report
pnpm -s benchmark:decisions --report --csv > bench-results/decisions/replay.csv
pnpm -s benchmark:decisions --alongside --report --csv > bench-results/decisions/throughput.csv
```

The default replay includes the fixtures. A missing or ambiguous trace stops the run. Every fifth completed step with another observed step ahead produces one window. Each window contains the task slug and up to 128 characters of tool activity per step, including abbreviated outcomes. The image puzzle uses counts only. Reasoning, future actions and verifier grades stay out of the prompt. Tool data stays local. Avoid logging server inputs.

Scores use the model's probability for `stalled`, with an inclusive 0.8 threshold and a 0.5 sensitivity check. Count only the first warning per run. The failed-run savings estimate includes all metered output after that warning, including reasoning. This is an optimistic ceiling. No work was actually stopped. A warning on a later pass marks a success at risk. Final failures are a separate measure from the manually labeled windows. Trials with no verifier evidence contribute timing only. Missing token counts never count as zero.

**For resource measurements**, start `--alongside` with no models loaded in Ollama. For each judge the runner warms Glimmer, times four prompts alone, repeats each with the judge idle and active in alternating order, then repeats them alone. A burst of three decisions begins on the first streamed token. The runner checks model residency and records request overlap, server-reported decode speed, wall time and first-token latency. When `coResident` is false, inspect `finishedDuring` and compare `activeCycle` against `soloWall` in milliseconds. The cycle includes queued judge calls that finish after Glimmer. Decode speed alone excludes model loading. Generated code is discarded. The size reported by Ollama is a snapshot and can vary with allocations. It does not measure peak physical memory.

Use `--model` to select one judge in any mode. Add `--report` to read existing JSON results without inference. A fresh measurement replaces that model's file for the selected mode in `bench-results/decisions/`.

## Test Strands reminders in live tasks

`pnpm benchmark:strands` runs **paid** Glimmer inference on OpenRouter with local Strands decisions. It requires the Docker and Harbor setup above and a running local Ollama with the decision endpoint. Start with one task or list the eight available tasks offline.

```sh
ollama pull strands-decider
pnpm benchmark:strands --list
pnpm benchmark:strands --run pilot --task write-compressor
pnpm benchmark:strands --run comparison --repeat 2 --jobs 3
pnpm benchmark:strands --report --run comparison
pnpm -s benchmark:strands --report --run comparison --csv > bench-results/strands/comparison.csv
pnpm -s benchmark:strands --report --run comparison --audit-controls > bench-results/strands/controls.csv
```

The default is one round, three concurrent jobs and 24 trials. Use a new run name for each batch. Repeat `--task` to select multiple tasks. An offline report can pool disjoint task lists by repeating `--run` with compatible saved plans.

The optional `--audit-controls` flag runs the same local Strands model on completed baseline traces. It uses historical replay windows with tool results and reports the first crossing at each threshold. Unlike the live middleware, replay has explicit cutoff markers and requires a later completed step. This audit measures opportunities to warn on unassisted runs. It cannot estimate what a reminder would have changed.

- **Control** runs the standard `recover` harness without any decision calls. **Strict** and **sensitive** add one [fixed reminder](../src/strands.ts) at a Strands score of at least 0.8 or 0.65 respectively. At each five-step boundary before another generation, the judge sees the task slug and bounded action and outcome excerpts. It cannot run tools, change the budget or end the task. Judge errors and five-second timeouts leave the agent running.
- **Delivery** is checked twice. The worker records the triggering step and the gateway records the first successful model request containing the advisory. The same note remains at its original location in subsequent requests. Independent trials can diverge before any reminder. A difference in those trials cannot be attributed to a reminder alone.
- **Scoring** uses binary Terminal-Bench 2.0 rewards in fresh Harbor environments. Each arm gets 240 agent seconds, 500 calls, a 4,096-token response limit and the same Inworld route. Only complete task-round triples with matching task checksums and test evidence count toward the primary comparison. Agent timeouts with test evidence count. Efficiency totals require complete usage in all three trials. An incomplete report exits nonzero and preserves the available rows.
- **Storage** under `bench-results/strands/<run>/` includes a plan, per-call counters, private event logs, numeric decision logs, Harbor results and reports. Keep command traces local. CSV exports omit prompts, tool contents and credentials.

## Compare response budgets

See the [first Glimmer results](experiments/budgets.md) and [all 40 trials](experiments/budget-trials.csv).

`pnpm benchmark:budgets` uses paid Muse Glimmer 1.5 inference through OpenRouter and four Terminal-Bench 2.0 tasks. A single round starts 16 fresh Harbor containers over the course of the run, two at a time by default. Use a unique run name. Listing tasks and rebuilding an existing report are offline operations.

```sh
pnpm benchmark:budgets --list
pnpm benchmark:budgets --task write-compressor --run smoke
pnpm benchmark:budgets --run study --repeat 2 --jobs 4
pnpm benchmark:budgets --report --run study
```

Each selected task gets all four policies on every repeat. The order rotates across tasks and rounds. The sample deliberately includes three tasks with prior cutoffs and one short control. It measures response limits on challenging examples and cannot estimate the overall Terminal-Bench solve rate.

| Task | What the grader checks |
| --- | --- |
| write-compressor | Produce a file of at most 2,500 bytes that decompresses exactly |
| polyglot-rust-c | Compute Fibonacci numbers with the same file compiled as Rust and C++ |
| regex-chess | Generate legal moves using regex substitutions under a size constraint |
| cancel-async-tasks | Respect concurrency limits and propagate cancellation correctly |

| Policy | Outbound generation limit |
| --- | --- |
| fixed | 4,096 tokens per call |
| elastic | 4,096, then 8,192 for remaining calls after a length stop |
| high | 16,384 tokens per call |
| provider | Omit `max_tokens` and let the endpoint decide |

The gateway pins Inworld, low reasoning effort and 500 requests. All four use the same careful prompt, Bash tool, timeout handling and cutoff reminders. Up to three continuations share the original step budget. After the first continuation a tool must return before another recovery. Every attempt has 450 agent seconds, including Bash and model calls. Verifiers keep their original timeouts. This shorter schedule differs from the standard suite. Concurrent jobs can compete for CPU and network bandwidth.

Read `bench-results/budgets/<run>/report.json` for individual outcomes, test counts, usage and loop alerts. Check the `.jsonl` records for actual limits. A null limit means omission. The provider can still apply its own ceiling. The output count includes reasoning tokens. Keep raw logs private.

- `scored` counts task-round pairs with a score and a nonempty test report from every policy at the same task checksum. Raw rewards remain in the JSON even when verifier setup failed. Rerun the entire affected task across all four policies in a fresh run. Wins and losses are relative to fixed 4,096. `cutoffs` counts responses ending in length. A cutoff can be followed by a passing solution.
- `measured` further requires complete usage across all four trials. Compare those token, agent time and dollar totals together. `knownUsd` includes reported charges from partly metered trials. Missing costs stay unknown.
- `loops` counts trials with an alert and `loopPasses` counts flagged trials that still passed. The observer never changes a prompt or stops a benchmark.

### Loop warnings

The terminal shows a warning with an Esc shortcut when it detects repetition. The observer checks reasoning and visible text independently within each model step. Every 64 UTF-16 code units it checks for an exactly periodic suffix of at least 512 units with at least four repeats and a period of at most 384. Across steps it tracks four identical cycles of one to three tool calls, including their results. Changes in output reset that pattern. A warning can be legitimate polling or repeated structured output. Paraphrases and slightly changing commands can evade detection. Alerts store only a category, step and timestamp.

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

[Harbor](https://docs.harborframework.com/agents/custom-agents) creates a fresh Docker environment for each attempt. The [Python adapter](harbor_agent.py) connects the [TypeScript OpenHarness worker](worker.ts) to Harbor. The default worker uses Bash for inspection, edits and checks. Every profile executes all commands and file operations via Harbor inside the task environment. The host CLI's file tools and host shell are unavailable. Inference runs outside the task container.

Each Bash call starts in the task's initial directory. The tool keeps the start and end of long outputs and reports the exit code. Calls default to 60 seconds and can request up to 300 seconds. The model gets 500 steps by default, configurable via `--max-steps` or `HARNESS_MAX_STEPS`. The task's wall-clock limit still applies.

Our eight tasks disable container networking at runtime, allow 900 seconds for the agent and 90 for verification. Harbor supplies the hidden tests after the attempt. A task earns 1 only when all final checks pass, otherwise 0. Public tasks define their own resource limits, networking and verifiers. Review third-party task images and configuration before running them on a sensitive machine.

## Agent profiles

Use `--profile NAME` or `HARNESS_PROFILE` for Harbor and `pnpm start`. Each profile is one complete configuration. See the [experiment log](experiments/README.md) for the hypotheses, outcomes and reproduction commands. No profile reads the verifier during an attempt.

| Profile | Tools | Behavior |
| --- | --- | --- |
| `caller` | Standard | Use the same opening and review limits as `adaptive`. Always probe a caller’s counterexample when reviewing. |
| `adaptive` | Standard | Predict outcomes before editing and use the same limits as `audit`. A reference to a contract or specification selects the checklist. Otherwise probe a caller's counterexample. |
| `matrix` | Standard | Ask for predicted outputs across input combinations and state transitions before implementation. Keep the cutoff recovery from `split`. |
| `downstream` | Standard | Start like `matrix`. Use the same limits as `audit` to probe untested combinations, explicit defaults and inherited state through public APIs. |
| `thorough` | Standard | Combine the initial guidance in `precision` with the one-time review in `audit`. Recommended for longer coding tasks with detailed requirements. |
| `audit` | Standard | Start like `split`. After completion with Bash or file changes, ask for assertions against two risks in the saved code. Retain the conversation. Allow at most eight remaining steps. Skip after the second cutoff recovery, a denial, cancellation or fewer than two steps left. |
| `precision` | Standard | Start like `split` with guidance to check representation boundaries, ordering and indirect effects. No final review. |
| `split` (default) | Standard | As in `recover`, with a final small-write attempt capped at eight remaining steps after a second explicit length stop in a turn with Bash or file changes. |
| `recover` | Standard | After an explicit length stop, use the remaining steps for one continuation with shorter calls. |
| `baseline` | Standard | Original control with no follow-up. |
| `tools` | Project | Add typed file operations and literal search to Bash. |
| `context` | Project | Include ranked project excerpts in the user message. |
| `verify` | Project and verify | Ask for a passing test after changes. Remind once if missing or failed. |
| `focused` / `direct` | Project / Bash only | Preload project excerpts and request less exploration and narration. |
| `contract-tools` / `contract` | Project / Bash only | Ask for assertions derived from the requirements and boundary cases. |
| `review` | Bash only | After a completed attempt with commands, look for a counterexample in up to six unused steps. |
| `incremental` | Standard | Ask for small independent writes to prevent large responses. |

**Standard tools** mean Bash in Harbor and the original five workspace operations plus approved Bash in the interactive CLI. **Project tools** include `listFiles`, `readFile`, `search`, `writeFile`, `editFile`, `deleteFile` and `bash`. The CLI automatically approves reads, listing and search. It requires confirmation for file changes, Bash and `verify`. Host search considers up to 2,000 files, skips files above 512 KiB and returns 40 matching lines per page. Container edits require a unique literal match in a text file up to 1 MiB. Container commands assume Bash and common Unix utilities. Every Harbor tool operates inside the trial, including when a path is absolute.

**Retrieval** in `context`, `focused` and `direct` automatically sends up to 5,200 characters of paths and source excerpts to the chosen provider on each request. This can include sensitive project contents. The ranking uses filenames, prompt terms, entry points and common guides. It excludes hidden paths and common build trees. Its reads count toward the trial's command total and its excerpts toward input usage.

**Limits** apply independently. `--max-output-tokens N` or `HARNESS_MAX_OUTPUT_TOKENS` sets the OpenRouter per-call cap, including reasoning and tool arguments. Default 4,096. Ollama controls its own output limit. A follow-up uses the same cap, history, approval policy and remaining step budget, and requires at least two unused steps. File-only runs accept the generation cap and a limited set of profiles.

## Measuring tool output

The [Phase 1 comparison](experiments/tool-output.md) covers 62 live trials across 13 tasks and includes per-trial measurements.

Use `--tool-output standard` or `--tool-output compact` with any suite. The CLI flag overrides `HARNESS_TOOL_OUTPUT`. The default is `standard`.

| Tool | Standard | Compact |
| --- | --- | --- |
| Bash | First 2,000 and last 10,000 characters per stream for long output | 4 KiB of UTF-8 text shared across stdout and stderr, plus JSON framing. Retain both ends, prefer the tail and omit empty streams. Always include exit status. |
| Read | 32 KiB of content, default 2,000 lines | 6 KiB of content, at most 120 lines plus line numbers and metadata |
| List | 32 KiB of entries, default 2,000 entries | 6 KiB of entries, at most 48 entries plus metadata |

Use the returned offset to request the next file page. For truncated Bash output, narrow the command or save the output to a file in the task. The read and list rows refer to the host and file-only tools. The optional Harbor file tools page reads at 200 lines by default (400 maximum, 120 in compact mode), listings at 80 paths and search at 40 hits. The two policies share a prompt, tool schemas, command timeouts and step budget.

## Compare two Harbor runs

1. Start with a clean commit. Run a fixed selection, for example `pnpm benchmark --suite terminal --repeat 3 --tool-output standard`. Keep the directory containing the printed job result.
2. Repeat with `--tool-output compact`. For a code comparison instead, leave the policy fixed and change only the revision. Use the same machine, model and provider route.
3. Compare offline. Both arguments are directories, each containing a Harbor `result.json`.

```sh
pnpm benchmark:compare bench-results/harbor/BEFORE bench-results/harbor/AFTER
```

The comparison requires completed harness jobs with matching task names, checksums, repetition counts, model, provider, requested route and step limit. It rejects exceptions and missing or invalid rewards. Check the actual backend in the per-call traces separately. Look at mean reward over **all attempts** first. Per-task time averages include only successful trials. The per-task changes table shows candidate minus baseline means across all trials. Command counts, tool bytes, total input, output tokens, uncached input and reported cost include failed attempts too. Tool bytes measure serialized tool results once at the OpenHarness session boundary. Input tokens include history sent again on subsequent calls. A missing usage counter yields an unknown total. Recheck speed on Ollama before inferring local latency from hosted runs.

Harbor saves each job in `bench-results/harbor/<revision>-<timestamp>/`. Inspect the job's `result.json` for rewards and exceptions, each trial's `verifier/` for test output, and `agent/metrics.json` for model calls, command timings, exit codes and provider usage. Check the rewards even when the runner exits successfully. Keep logs local since third-party tests can print task data.

### Compare multiple profiles

```sh
pnpm benchmark:report CONTROL_DIR CANDIDATE_DIR OTHER_DIR
pnpm benchmark:report --pool SPLIT_DEV SPLIT_HOLDOUT THOROUGH_DEV THOROUGH_HOLDOUT
pnpm -s benchmark:report --csv CONTROL_DIR CANDIDATE_DIR OTHER_DIR > trials.csv
```

With `--pool`, the report combines batches of fresh trials by profile before checking that task checksums, repetition counts and model settings match. It rejects duplicate trial IDs and review replays. CSV rows retain their original job names. Use separate reports for development and holdout when selecting a profile.

Use the printed job directories, omitting the final `result.json`. The report checks each candidate against the first job. It shows mean reward, calls, commands, length stops, fraction of attempts with a follow-up, usage and cost. Profiles, output sizes and response caps may differ **between** jobs but must be uniform **within** each job. Vary one setting at a time. Missing counters stay blank in CSV. The export includes job IDs, trial IDs, settings and measurements, without prompts, command text or generated code.

## Original file-only benchmark

Use `--profile baseline` (default), `--profile split` or `--profile adaptive`. Without shell access, adaptive uses split recovery and omits the extra review. Supply the same profile when resuming a run.

```sh
pnpm benchmark --suite full --profile adaptive --timeout 1800
pnpm benchmark --suite marathon --profile adaptive --timeout 1800
```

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
