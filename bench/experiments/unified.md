# H49–H50 · One general coding loop

**Choose changes by complete tasks solved.** Report runtime, generated tokens and inference cost separately. Every coding request uses the same instructions and tools available in its environment. The caller check tests an assumption that the implementation may share with its tests. The final check looks for errors at boundaries such as ordering, inherited properties, and byte offsets.

## Does another check improve a saved solution?

We ran two fresh rounds on the 20 local coding tasks. The first implementation of the unified loop, with a single caller review, passed 16/20 and 13/20. That variation matters when comparing against the [earlier 33/40 result](adaptive.md). The model, route, tools and caller prompt were the same.

We captured the project and conversation before hidden grading. Each extra check restored the same submitted work in a fresh container. We gave it at most eight of the remaining model steps. The two experimental reminders were selected by the benchmark runner, never by task name or the hidden score.

- **H49** asked for assertions against two representation or specification risks, using the previously tested checklist.
- **H50** asked for independently derived predictions based on callers, defaults, inheritance and representation boundaries.

The [paired trial data](unified-pairs.csv) includes all 40 original grades. This table covers only the 39 pairs available for both comparisons. Token counts and seconds for each added check are incremental.

| Intervention | Local | Hard | Repos | Passed | Gained | Lost | Extra output | Extra seconds per task |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Caller review alone | 13/15 | 5/8 | 10/16 | 28/39 | — | — | — | — |
| H49 checklist | 14/15 | 7/8 | 10/16 | **31/39** | 4 | 1 | 117,501 | 14.6 |
| H50 independent predictions | 14/15 | 5/8 | 11/16 | 30/39 | 2 | 0 | 91,769 | 11.7 |

We retained the checklist in [the agent loop](../../src/verification.ts) because it yielded the most complete solutions. Its net gain was 7.7 percentage points over caller review alone. Evidence is limited to five changed outcomes across a previously studied set. The extra step costs more and added no net repository passes. We kept the alternative reminder in the replay tool only.

One first-round configuration issue occurred before any trials started. Two concurrent exports attempted to initialize the same cached Git checkout. We restarted the affected launch and fixed the exporter to leave initialized caches alone.

In the second round, a literal NUL in an attempted shell command stopped the event-rollup worker. The grader passed its saved files, which counts in the 29/40 total. There was no snapshot, so both comparisons exclude it. We used the complete 20 snapshots from round one and explicitly selected all 19 restorable task IDs in round two. The normal comparison CLI rejects interrupted jobs. No failed grade was replaced. One query implementation stopped during cutoff recovery and was regraded unchanged in both arms. Both comparisons include it.

## Where the checklist made a difference

| Saved implementation | What the log showed |
| --- | --- |
| `build-cache__qtoCmJq` | The caller review ran out of steps after leaving an invalid `else if`. Rechecking the saved program reproduced a syntax error and led to a repair. |
| `dateutil__4AEqHv5` | Serialization saved the instance dictionary but lost slotted subclass state. The reviewer exercised copying and persistence with a subclass, then corrected the round trip. |
| `ledger__HEqpLNJ` | Recovery truncated a log using a character index. A multibyte account name exposed the wrong byte offset. The fix measured the UTF-8 prefix. |
| `resolver__xaxPPUg` | A legal package name collided with an inherited property. The reviewer reproduced it using `constructor` and fixed the cache lookup. A previous probe under `/tmp` was unavailable in the new container. |

**Regression.** The checklist changed a passing more-itertools implementation (`more-itertools__QX3gWRE`). It reproduced floating-point drift and switched to Python's `statistics.mean`. That narrowed support for complex values. One of 714 upstream tests failed. This is a real tradeoff in the observed results. A future check should test that a fix preserves existing supported inputs.

The two reminders recovered the same build-cache and dateutil solutions. Only the checklist recovered ledger and resolver. Both missed a quoted field marker in attrs and the previously observed exception-type mismatch in Boltons. On Commander one initial caller review fixed explicit help settings, while the other missed the same cases. A second check did not rescue the latter.

## Fresh end-to-end run

The [20 fresh trials](unified-fresh.csv) passed **17/20 (85%)** with the integrated loop. It solved 7/8 local tasks, 3/4 hard projects and 7/8 repository changes. Every trial produced a verifier summary. Both event-rollup and importer passed despite reaching a review step limit. Rich fixed a hang on a leading variation selector during verification and passed all 56 grader tests.

| Miss | Failure in the saved solution |
| --- | --- |
| Sheet | The agent added support for unsigned integers but accepted an empty term in `=2++3`. The result was 5 and a dependent cell returned 6. Both should have propagated `#VALUE!`. |
| Ledger | When a transfer had an invalid amount and identical accounts, the implementation reported `same` before `amount`. Checking one invalid field at a time missed the priority rule. |
| Commander | The review fixed disabled custom help flags but missed grouping explicitly enabled help and ordering sorted entries within groups. Six of 122 tests failed. |

The agent source matched `8e792b1`. The worker in this run recorded whether review started, before we added a separate field for the final check. Across the 20 tasks the model made 411 calls, generated 240,896 tokens and used 199,357 uncached input tokens. Median elapsed time per task was 43.8 seconds. Metered inference was $0.5741 for this run and $2.1087 across all 138 original, replay and integrated trials.

We keep this run separate from the replays. One fresh attempt per task on a familiar suite cannot establish an advantage over the earlier 33/40 result or estimate a public Terminal-Bench score. For the next experiment, try pairing a valid example with a minimally changed invalid one and combining two violations where the specification defines priority. Track regressions with the same saved work before testing on fresh tasks.

## Method and limitations

We used OpenRouter `meta/muse-glimmer-1.5`, Inworld, low reasoning effort, 4,096 generated tokens per response, a shared 500-step budget and standard Bash output. All jobs used the original 20 task checksums. Concurrent load can affect wall time and command timeouts. The paired runs restore `/app` and the conversation without private reasoning. They do not preserve processes, temporary files outside the workspace or time already spent. The separate end-to-end run tests the actual shared deadline.

A column prefix in the paired CSV identifies the stage. `base` is the original attempt. `audit` and `challenge` describe the added pass only, including the resulting grade. A blank replay means there was no capture. A zero in the replay's `reviewed` column indicates an unchanged regrade. Timings are in milliseconds and exclude hidden grading.

The captures started at `6c19a04`. The cache fix and NUL validation landed during the campaign. The latter changes behavior only for commands with a literal NUL. We confirmed with a simulated provider that the malformed command never executes, the model receives an explanation, and it can retry with an escaped command. The benchmark runner retained earlier completed-call usage from the interrupted worker.

Reproduce the single-review baseline and paired experiment at `c2ca9fa` with unused round numbers. Run the last command on the current checkout for an integrated measurement. All except the summary use paid inference by default.

```sh
pnpm benchmark:review --suite coding --after-review --round 11 --round 12 --capture-only
pnpm benchmark:review --suite coding --after-review --round 11 --round 12 --policy audit --policy challenge
pnpm benchmark:review --suite coding --after-review --round 11 --round 12 --policy audit --policy challenge --summary
pnpm benchmark --suite coding --workers 7
```
