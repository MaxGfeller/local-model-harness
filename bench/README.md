# Evaluating the harness

Run from the repository root. `pnpm benchmark` uses the same OpenHarness session and file tools as the interactive CLI. The default run uses paid OpenRouter inference with `meta/muse-glimmer-1.5`, low reasoning effort and the Inworld route pinned. Set `OPENROUTER_API_KEY` in the environment or in the ignored `.env`. Only benchmark fixtures are used as workspaces.

```sh
pnpm benchmark --list
pnpm benchmark --suite quick
pnpm benchmark
pnpm benchmark --suite long
pnpm benchmark --suite marathon --timeout 1800
pnpm benchmark --task router/diagnostics --task planner/incremental --repeat 3
pnpm benchmark --provider ollama --task stock/reserve --timeout 900
```

`--list`, `--help` and `pnpm test` work offline. Use `--model` to select another model. With a custom OpenRouter model, pass `--route` to pin a compatible endpoint. Without a pin OpenRouter controls routing. Check the actual provider in the trace before drawing conclusions. Ollama uses the local model and server settings described in the [project README](../README.md).

## What gets measured

The standard suite contains 25 individual tasks and five longer sessions across five small, dependency-free JavaScript projects. The quick suite runs the first task in each. The long suite runs only the five-turn sessions.

| Project | Work |
| --- | --- |
| Stock | Replay inventory events, enforce reservations, deduplicate and transfer stock, restore snapshots |
| Planner | Schedule dependency waves, honor priorities, locks and target filters, invalidate cached builds |
| Router | Match parameters and wildcards, resolve conflicting routes and implement method negotiation |
| Sheet | Evaluate references, sums, ranges and lazy conditionals across spreadsheet revisions |
| Booking | Merge intervals, expand recurring events and find aligned slots across multiple calendars |

Each individual task starts with an existing implementation of earlier features. A journey starts with the original project. The same model session and workspace persist for five requests. Each request runs all earlier checks again. The overall journey fails if any checkpoint fails, even when later code repairs the failure.

The separate **warehouse marathon** alternates between Stock and Planner for ten turns, followed by an integration request. The final checkpoint runs 37 checks. This exercises context retention and cross-package changes. It can exceed small context windows. Increase the per-task timeout above the default 600 seconds for slower local models.

These are synthetic behavior tests. They cover synchronous ES modules with JSON inputs and outputs. They do not measure large-repository navigation, package installation, shell use, code style, or the general ability to fix production issues. The five journeys reuse the individual requirements, so treat them as a separate measure of retention.

## Scoring and isolation

- The runner creates an empty temporary directory per task, copies only its starting files and automatically approves file operations there. Every repetition starts over.
- The model sees only the user requests and the normal tool results. Hidden checks and future reference solutions stay outside the workspace.
- Each example runs in a fresh QuickJS WebAssembly context with a workspace-only module loader, 16 MiB heap limit and a 250 ms execution deadline. Generated code gets no Node APIs, environment variables, filesystem or network bindings. The host compares the returned JSON with the expected value.
- A pass requires every check and a completed model response at every turn. Reaching the step limit, timing out or returning broken code counts against the score. Provider errors interrupt the suite. Exit codes are 0 for success, 1 for scored failures and 2 for configuration or infrastructure errors.
- The runner saves a JSON checkpoint in `bench-results/` after each task. It removes scratch workspaces. Traces omit prompt text, generated code and private reasoning. They include file names, short errors, tool activity, usage and timing.

## Compare changes

1. Commit the harness version you want to measure. Run `pnpm benchmark` and keep its report. For a quick estimate of natural variation, repeat identical tasks before changing code. Include journeys in any experiment about long contexts.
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

If a run stops, pass its original flags and `--resume bench-results/PARTIAL.json` from an unchanged harness. Resume requires the original run to have started from a clean Git revision. It keeps completed failures as well as successes, restarts the interrupted task from scratch and writes a new report. Previous interrupted attempts can still incur provider charges. Keep the original file for accounting.

## Reading the JSON

- `elapsedMs` includes inference, tool execution and grading. `firstActionMs` is the start of the first tool call. `firstChangeMs` is the start of the first successful mutation. Each model call has its own time to first generated delta, including reasoning and tools.
- Input counts accumulate across calls. `uncached` subtracts cache reads. Reasoning is part of output. A missing provider counter produces a null total. `reportedUsd` sums available charges only. Check `missingUsage` before interpreting partial runs.
- `peakRss` is sampled memory use of the Node benchmark process in bytes. It excludes the inference server and model. Tool result bytes measure the serialized output at the session boundary.
- The trace includes the Git revision and a fingerprint of evaluation inputs. Edit [scenario.ts](scenario.ts) and [projects/](projects/) to extend the suite. Bump the grader version in [cli.ts](cli.ts) when changing scoring semantics. Run `pnpm test` to verify the fixtures and the grader.
