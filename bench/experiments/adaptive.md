# H41–H48 · Can one profile handle both implementation and library changes?

**The simplest caller review had the highest observed score, 33/40.** The adaptive version scored 30/40, cost about 7% less and reached the review limit half as often. It did better on two difficult implementations but missed both query attempts. These experiments describe historical revisions through `b7578d8`. The [unified loop](unified.md) supersedes all profile selection.

[Fresh trials](adaptive-trials.csv) · [File-only and replay study](adaptive-replays.md) · [Task and grading guide](../README.md)

## All 20 local coding tasks

Each entry is a complete, independently generated attempt. The first column covers six projects and two terminal repairs. Hard covers four larger implementations and repos covers eight pinned upstream changes. Every fresh variant ran on every task. The shorter screens used one attempt per task. All other fresh variants used two.

| Experiment | Local | Hard | Repos | All | Output | Uncached input | Median seconds | USD |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Caller review (generic) | 16/16 | 4/8 | 13/16 | **33/40** | 350,750 | 309,279 | 35.6 | 0.7770 |
| Track a plan | 7/8 | 3/4 | 3/8 | 13/20 | 175,965 | 176,609 | 35.3 | 0.3954 |
| Skip on passing evidence | 8/8 | 2/4 | 3/8 | 13/20 | 109,874 | 104,590 | 20.2 | 0.2376 |
| Extra guidance (tuned) | 15/16 | 4/8 | 8/16 | 27/40 | 345,884 | 293,742 | 34.8 | 0.7496 |
| Checklist only (hybrid) | 15/16 | 7/8 | 8/16 | 30/40 | 314,142 | 340,184 | 37.4 | 0.7129 |
| Adaptive (routed) | 15/16 | 6/8 | 9/16 | **30/40** | 333,571 | 281,621 | 26.9 | 0.7257 |

**Did routing help?** On the five requests that triggered the checklist, the caller review scored 6/10, the fixed checklist 9/10 and adaptive 8/10. All four hard projects explicitly reference a spec. The fifth cites a README. On the other 15 tasks the caller and adaptive versions used identical model instructions yet scored **27/30 and 22/30**. The variation on unchanged tasks exceeded the difference on changed tasks. There is no reliable overall winner. The routing rule was developed here and may accidentally distinguish the suites.

Caller hit its review ceiling 12 times, including seven passes. Adaptive hit it six times, including three passes. A passing patch can still leave the user without a final explanation. We do not grant more steps based on the hidden outcome.

## Existing profiles

We matched checksums against the [earlier local and hard runs](hard-trials.csv), [repository trials](repos-trials.csv) and [downstream regression check](downstream-hard.csv). Those earlier jobs have different repeat counts. The mean is the average pass rate across 20 equally weighted tasks. Cost is calculated the same way. A missing suite prevents an overall comparison.

| Profile | Local | Hard | Repos | Task mean | USD per attempt |
| --- | ---: | ---: | ---: | ---: | ---: |
| split, historical | 15/16 | 7/24 | 17/32 | 64.6% | 0.0097 |
| thorough, historical | 14/16 | 19/24 | 19/32 | 74.6% | 0.0176 |
| matrix, historical | — | — | 20/32 | — | — |
| downstream, historical | — | 11/24 | 27/32 | — | — |
| caller | 16/16 | 4/8 | 13/16 | 82.5% | 0.0194 |
| adaptive | 15/16 | 6/8 | 9/16 | 75.0% | 0.0181 |

The historical downstream hard score includes six [replacement trials](repos.md#regression-check-on-the-earlier-hard-suite) after interruptions. All tasks have informed development. These numbers describe this workload. They do not establish accuracy on new projects or a public leaderboard. To choose a default, freeze the two review strategies, use unseen projects that include both kinds of request in each suite, alternate execution order with a fresh control and report per-task differences and cost.

OpenRouter served `meta/muse-glimmer-1.5` via Inworld with low reasoning effort, standard tool output, 500 steps per turn and 4,096 generated tokens per response. Harbor 0.31.0 ran commands inside Docker. Agent times exclude environment setup and grading. Some jobs overlapped, so timing comparisons are approximate. The combined runner preserves the individual task checksums. We did not replace scored failures.

## Per-task comparison

| Task | split | thorough | matrix | downstream | caller | adaptive | Review selected |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| booking | 2/2 | 2/2 | — | — | 2/2 | 2/2 | caller |
| build-cache | 2/2 | 2/2 | — | — | 2/2 | 2/2 | specification |
| event-rollup | 2/2 | 2/2 | — | — | 2/2 | 2/2 | caller |
| planner | 2/2 | 1/2 | — | — | 2/2 | 2/2 | caller |
| router | 2/2 | 2/2 | — | — | 2/2 | 2/2 | caller |
| sheet | 2/2 | 1/2 | — | — | 2/2 | 1/2 | caller |
| stock | 2/2 | 2/2 | — | — | 2/2 | 2/2 | caller |
| warehouse | 1/2 | 2/2 | — | — | 2/2 | 2/2 | caller |
| importer | 3/6 | 4/6 | — | 3/6 | 0/2 | 2/2 | specification |
| ledger | 4/6 | 6/6 | — | 4/6 | 2/2 | 2/2 | specification |
| query | 0/6 | 5/6 | — | 1/6 | 2/2 | 0/2 | specification |
| resolver | 0/6 | 4/6 | — | 3/6 | 0/2 | 2/2 | specification |
| attrs | 1/4 | 2/4 | 3/4 | 4/4 | 1/2 | 0/2 | caller |
| boltons | 1/4 | 1/4 | 3/4 | 4/4 | 2/2 | 2/2 | caller |
| click | 4/4 | 4/4 | 3/4 | 4/4 | 2/2 | 2/2 | caller |
| commander | 0/4 | 0/4 | 0/4 | 0/4 | 1/2 | 0/2 | caller |
| dateutil | 0/4 | 3/4 | 0/4 | 4/4 | 1/2 | 0/2 | caller |
| more-itertools | 3/4 | 1/4 | 3/4 | 3/4 | 2/2 | 1/2 | caller |
| packaging | 4/4 | 4/4 | 4/4 | 4/4 | 2/2 | 2/2 | caller |
| rich | 4/4 | 4/4 | 4/4 | 4/4 | 2/2 | 2/2 | caller |

## How the profiles work

The [opening](../../src/agent.ts) asks Glimmer to inspect callers and predict normal, boundary and interacting cases before editing. The [review](../../src/verification.ts) runs once after a completed turn that used Bash or a file-changing tool. It retains history, tools and approvals, spends at most eight remaining steps and is suppressed on cancellation, denial, error, insufficient budget or after the second cutoff recovery. Bash can be read-only, so even an inspection can trigger the review.

- **`caller`** asks for an important untested assumption, a predicted counterexample and an executable check before any repair.
- **`adaptive`** checks the original request for phrases like “acceptance criteria”, an RFC number or a reference like “follow docs/guide.rst”. On a match it reuses the two-risk checklist from `thorough`. Otherwise it uses the caller review. It sees no benchmark identity, hidden tests or grades. This English heuristic can miss implicit requirements and mistake a data file for a specification.

The terminal announces the selected review. Harbor records `reviewKind` in the worker metrics. File-only sessions have a separate protocol. They fall back to `split` when running `adaptive`, since an executable review was costly and ineffective without a shell.

## What the logs showed

**H41 · Predict examples and probe one assumption.** With the caller review, `commander__JAtf4bJ` discovered that explicit `helpOption(true)` and `helpCommand(true)` were grouped incorrectly. After the fix all 122 tests passed. The other attempt missed those two cases. In `dateutil__xiYhTgA` Glimmer recovered slotted subclass state lost during serialization. Both routed dateutil attempts lost subclass state despite probing other cases, failing ten tests each.

**H42 · Track acceptance criteria.** An optional `plan` tool recorded up to eight criteria and returned them to the reviewer. Glimmer used it in 14/20 trials. We retired it after 13 passes. One more-itertools verifier reached its 105-second limit without a summary (`more-itertools__JdeiXLc`). Its grade remains zero. Even counting it as correct yields only 14/20.

**H43 · Skip review with passing evidence.** We let Glimmer attach criteria to a verification command. Failed checks, changed plans and subsequent potentially mutating actions invalidated evidence. It skipped 17 reviews, **seven of which failed hidden grading**. In `ledger__zWrtEnX` it tagged all five criteria but missed zero balances and error precedence. In `click__9cSrgeX` it tagged six but missed the choice of option spelling. A passing command confirmed only the examples the model selected. We removed the gate and planning tool.

**H44 · Add more guidance and respond to failed commands.** We combined representation and boundary advice with probe timeouts, reminders after repeated failures, a prompt after inaction and a request to leave time for repairs. The bundle reached 27/40 and saved little output. We reverted it. This experiment cannot isolate the effect of any individual reminder. The existing loop detector remains in place.

**H45 · Test Strands and shorter history.** On 16 identical saved solutions, the checklist rescued eight, the caller review rescued three and a two-part review rescued four. Local Strands judged every eligible solution sufficient, missing all eight checklist rescues. Shortening older successful command output reduced uncached input by 12.8% with identical caller scores and about 2% lower cost. Keep these tools available for replay only. See [paired trials and file-only measurements](adaptive-replays.md).

**H46 · Isolate the checklist.** Keeping the opening and replacing just the review reached 7/8 on the hard tasks but 8/16 on repositories. This prompted the request-based routing test.

**H47 · Choose the review from the request.** With routing, `importer__LpsqiRa` reproduced a 32 MiB out-of-memory failure caused by materializing all database rows. It streamed the output and passed. `resolver__BkQYD34` found inherited property collisions on names like `constructor` and changed the ownership checks. Both caller-only attempts on each project failed. The reverse happened on query. Both routed trials fixed real bugs but failed the combined syntax group. For example, `query__kexM3Qx` fixed disappearing output keys and colliding groups while missing a parser error.

Two other patterns limit the value of self-review. In `more-itertools__Qyr3tMr` the model wrote a test assuming output starts only when the window fills. The grader expected partial windows, and four tests failed. In `sheet__fiPtaHE` it focused on unary plus and missed an invalid cell reference. In the historical and fresh Boltons comparisons the prompt asks to reject negative seeks while the verifier requires a specific exception type. We kept the original grades.

## Reproduce the measurements

```sh
pnpm benchmark --suite coding --oracle --workers 2
pnpm benchmark --suite coding --profile caller --repeat 2 --workers 5
pnpm benchmark --suite coding --profile adaptive --repeat 2 --workers 5
pnpm benchmark --suite full --profile adaptive --timeout 1800
pnpm benchmark --suite marathon --profile adaptive --timeout 1800
```

Only the oracle in this block is free of model calls. The new combined runner graded all 20 reference solutions successfully. For the earlier revisions, run `projects`, `terminal`, `hard` and `repos` separately. Repeat twice except for plan and evidence. Revision and profile pairs in the [trial CSV](adaptive-trials.csv) are identified by the following version labels.

| Version | Revision | Profile when measured |
| --- | --- | --- |
| generic | `86bf33b` | adaptive, now exposed as caller |
| plan | `3516d5f` | tracked |
| evidence | `ed5b16b` | checked |
| tuned | `044107a` | adaptive with extra guidance |
| hybrid | `7cc6dba` | hybrid |
| routed | `9e9d340` | adaptive |
| high | `86bf33b` | adaptive at 8,192 |

Keep raw actions and workspaces private. The CSV includes task checksums and trial IDs. `review` is inferred from an intermediate stop before another model call, `reviewKind` was instrumented for routed trials, and `criteria` and `covered` describe final state. An exit code of 124 is counted as a possible command timeout. An agent can run out of review steps and still pass on its saved code.

## H48 · Terminal-Bench 2.0 spot checks

The initial caller strategy passed the five earlier smoke tasks once each (`fix-git`, `build-cython-ext`, `large-scale-text-editing`, `cancel-async-tasks`, `log-summary-date-ranges`). The [previous standard run](tool-output.csv) also passed all five. There was no measured improvement on that sample.

The three additional tasks from the [budget study](budgets.md) used its shorter 450-second agent deadline. All three failed at 4,096. The Rust/C++ submission left an extra compiled binary and the verifier rejected the directory. Compressor and regex chess hit three cutoffs each without delivering a solution.

We reran only those two cutoff failures at 8,192 as a diagnostic. Compressor passed with a 2,476-byte file. Regex chess saved a move generator and timed out during a long randomized probe. The independent grader passed the size check and failed all three games. That score of zero is included despite the agent exception. These selected reruns do not replace the originals. Keep the 4,096 default. The two selections have different time limits and cover only eight distinct public tasks. We did not run the entire public benchmark or other external registries in this study.

## Accounting

The [210 fresh trials](adaptive-trials.csv) include 200 local coding attempts and ten public attempts. In addition, we ran 93 file scenarios and 48 new review replays, including unchanged regrades. We reused 16 previous checklist results. OpenRouter reported **at least $5.2663** for the new measurements. The timed-out regex trial lacks final worker counters. Its private event log contains 25,334 output tokens across 41 completed steps before the unfinished command. We left its provider counters blank. Future traced runs append sanitized completed-call usage to `agent/actions.events.usage` so an interrupted run retains partial costs. Use final metrics when available and never add the journal twice.
