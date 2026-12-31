# H35–H40 · Do the gains transfer to upstream code changes?

**The earlier 50-point improvement did not repeat.** Across eight repositories `thorough` solved 19/32 attempts and `split` solved 17/32. On the four reserved repositories `thorough` led 11/16 to 8/16. All three additional passes came from dateutil. The result is sensitive to which project we include.

**After tuning on these results**, `downstream` solved 27/32 at roughly the same total cost as `thorough`. It is available for library work. This suite can no longer serve as a blind test of the new profile. On the [earlier hard projects](#regression-check-on-the-earlier-hard-suite), it trailed `thorough` by eight passes.

## Original comparison and development winner

These three profiles were fixed before we opened holdout results. Each cell below counts complete solutions. The development column includes the runs used to select the new profile. The holdout column is the comparison on different projects.

| Profile | Development | Holdout | All | Output per attempt | Uncached input per attempt | Median seconds | Total USD |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `split` | 9/16 | 8/16 | 17/32 | 4,664 | 8,584 | 37.8 | 0.4133 |
| `thorough` | 8/16 | 11/16 | 19/32 | 7,384 | 12,062 | 51.6 | 0.6976 |
| `matrix` | 12/16 | 8/16 | 20/32 | 4,679 | 9,337 | 36.1 | 0.4222 |

On the 24 attempts per profile **outside the initial development screen**, including a second batch on the same development tasks, the scores were 11 for `split`, 16 for `thorough` and 14 for `matrix`. Matrix saved about 37% of the output tokens compared with `thorough`. Its three extra solves over `split` on all 32 attempts came entirely from development projects. Keep the inexpensive `split` default. There is no evidence here of a general accuracy win for matrix on new repositories.

| Project | split | thorough | matrix | Recurring failure |
| --- | ---: | ---: | ---: | --- |
| attrs | 1/4 | 2/4 | 3/4 | Quoted annotations, resolving field types or inherited markers |
| Boltons | 1/4 | 1/4 | 3/4 | Wrong exception type when a seek would move before the start |
| Click | 4/4 | 4/4 | 3/4 | Warning at the wrong stage of subclass creation |
| more-itertools | 3/4 | 1/4 | 3/4 | Dropping values before the first full window |
| Commander.js | 0/4 | 0/4 | 0/4 | Treating explicit defaults as implicit help |
| dateutil | 0/4 | 3/4 | 0/4 | Subclass state outside the instance dictionary |
| packaging | 4/4 | 4/4 | 4/4 | All attempts passed |
| Rich | 4/4 | 4/4 | 4/4 | Probes hung before the model repaired the implementation |

**Sensitivity to the task request.** The Boltons prompt asks to reject a negative seek and preserve the cursor. The upstream test additionally requires `ValueError`. Several solutions raised `OSError`, consistent with the nearby negative-truncation API. We preserved the original scores. Excluding this entire task yields 16/28 for `split`, 18/28 for `thorough` and 17/28 for `matrix`. That single choice changes the aggregate leader. Repeated attempts sample model variation within each repository.

## How we chose the candidate

We ran two attempts per development project on the original profiles, then tested the following changes with the same tools and budgets. No prompt contained a task ID, an upstream patch or hidden test output.

| Profile | Hypothesis | Passed | Generated tokens |
| --- | --- | ---: | ---: |
| `split` | Existing cutoff recovery | 6/8 | 36,280 |
| `thorough` | Up-front guidance and a general eight-step audit | 3/8 | 61,609 |
| H35 · `compat` | Check callers, exact exceptions and side effects | 5/8 | 42,870 |
| H36 · `compat-audit` | Add the general audit to compatibility guidance | 6/8 | 75,703 |
| H37 · `examples` | Write executable examples against the original API before editing | 6/8 | 40,285 |
| H38 · `matrix` | Predict input/output pairs across initial, partial and final states before implementing | 6/8 | 37,610 |

Among the new policies, three tied at six passes. We chose `matrix` by generated tokens. No new candidate beat the incumbent on this screen. The fresh development repeat yielded 3/8 for `split`, 5/8 for `thorough` and 6/8 for `matrix`. Reproduce the eliminated screening profiles at commit `3188e43`.

## What the logs explain

- **more-itertools** · `more-itertools__Pcn2Q9t` generated randomized checks that started at index `maxlen - 1`. Both implementation and tests omitted the initial growing prefixes. The model reported that its brute-force checks passed. Four upstream tests failed. Another general review spent time making the statistics record pickleable without catching the same missing outputs.
- **Click** · `click__9aVyxDK` saw a failing public assertion after changing a displayed Python identifier to the actual option spelling. The old assertion expected the very behavior the task asked to change. The later 971 tests passed. A hard rule that forced all old assertions to pass could undo the correct change. In `click__wvKY4ZR`, the warning was triggered at instantiation instead of subclass definition. The reviewer must check when the event occurs.
- **dateutil** · `dateutil__ZnWWRrW` preserved normal attributes but lost a slot on a derived recurrence class. All four `split` and all four `matrix` attempts failed this family of checks. A successful `thorough` audit explicitly exercised a slotted subclass and repaired the loss.
- **Commander.js** · `commander__C6o5TQt` repeatedly invoked the wider Jest suite, which exited early in an unrelated command-line test. The patch put explicitly enabled help under the default heading. Tests for implicit and explicit defaults exercise different paths. The same distinction defeated all 12 locked comparison attempts.
- **Rich** · `rich__AnVEgzo` spent 120 seconds waiting on a combined edit, probe and test command. `rich__2BGmw42` spent over five minutes in total before completing. Both passed. A final binary grade alone hides the cost of these hangs.

## Two experiments after opening the holdout

Both changes were inspired by the graded failures. We made four fresh attempts on each project with each variant. All eight projects were now development data. These experiments cannot establish how well either approach transfers to another repository.

| Profile | First four projects | Reserved projects, now seen | All | Output per attempt | Uncached input per attempt | Median seconds | Total USD |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `lifecycle` | 8/16 | 10/16 | 18/32 | 4,650 | 8,806 | 29.1 | 0.4477 |
| `downstream` | 15/16 | 12/16 | 27/32 | 7,695 | 11,035 | 39.2 | 0.6843 |

| Project | attrs | Boltons | Click | more-itertools | Commander.js | dateutil | packaging | Rich |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `lifecycle` | 0/4 | 3/4 | 3/4 | 2/4 | 0/4 | 2/4 | 4/4 | 4/4 |
| `downstream` | 4/4 | 4/4 | 4/4 | 3/4 | 0/4 | 4/4 | 4/4 | 4/4 |

Compared with `thorough`, `downstream` gained three passes on Boltons, two each on attrs and more-itertools, and one on dateutil. It used 4% more output tokens and 9% less uncached input. Excluding Boltons still leaves 23/28 against 18/28. Mean cost per attempt rose 66% compared with `split`. Keep the new review available for library changes. Its benefit on fresh repositories remains unmeasured.

**H39 · Put more instructions up front.** The `lifecycle` prompt added explicit versus omitted settings, restoring defaults, subclass storage and five-second probe limits to `matrix`. Rich stayed at 4/4, with 16 short timeout requests and a median runtime of about 69 seconds, down from 101 seconds for `matrix`. We saw two more dateutil passes, but lost three on attrs. One more-itertools verifier (`more-itertools__UJsAd7N`) reached the 105-second test timeout with no pytest summary. Its zero stands, and the correctness of that patch is unknown. Even allowing it a pass yields 19/32 against 20/32 for `matrix`. We removed `lifecycle` from the CLI. Use commit `7e18fe2` to reproduce it.

**H40 · Check the saved patch as a caller.** The `downstream` profile uses the same initial prompt as `matrix`. After the model finishes work, it gets one review of up to eight remaining steps. The review asks for a new prediction, an executable check across public entry points, explicit and omitted settings, and subclass state for persistence. It retains the conversation. The reviewer sees only the work and public tests. The two profiles started from independent generations, so the difference in totals cannot be attributed to individual repairs.

- In `dateutil__feVkt5f`, the model first tested ordinary subclass attributes and reported success. The review reproduced lost slot values, patched state restoration and checked both pickle and deep copy with caching enabled and disabled.
- In `attrs__SV9frBG`, the review discovered that a bare marker string broke type resolution. It adjusted the resolution namespace and tested that the caller's globals were unchanged. The saved code passed despite exhausting the review steps.
- In `commander__EwhjXav`, the review fixed a sorting crash and lost custom flags. It still missed grouping behavior after explicitly enabling help. Across the five profiles tested on every project, **19 of 20** Commander.js attempts failed an explicit-default check. The exception, `commander__psaqTMg`, grouped implicit help incorrectly instead. Zero earned a pass.
- In `more-itertools__vhSWsR4`, the model announced an inspection and stopped without calling a tool. The review requires prior work, so the unchanged tree went to grading. We retained the failure. A narrow retry for a tool-free promise of action is worth testing separately on implementation requests.

The review ran on 31/32 attempts. Nine hit its eight-step limit, including eight successful submissions. Grading judges the saved files, so a passing patch can still leave the user without a final summary. None of the 184 repository attempts hit the per-response token cap. Increasing that cap would not address these observed failures.

## Regression check on the earlier hard suite

We collected [24 completed downstream attempts](downstream-hard.csv), six on each of the four specification-driven Node projects. We compared them with the [previous split and thorough runs](hard-trials.csv) using the same pooled comparison checks as `benchmark:report --pool`. For this study we filtered trials with Harbor exceptions before pooling. The normal report rejects interrupted batches. We verified matching task checksums, repetition counts and model settings. These historical controls were run at a different time. The original hard projects informed `thorough`, just as the eight repository tasks informed `downstream`. Neither is a new holdout.

| Profile | Importer | Ledger | Query | Resolver | Total | Output per attempt | Uncached input per attempt | USD |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `split` | 3/6 | 4/6 | 0/6 | 0/6 | 7/24 | 7,838 | 3,187 | 0.3058 |
| `thorough` | 4/6 | 6/6 | 5/6 | 4/6 | 19/24 | 10,954 | 6,889 | 0.5279 |
| `downstream` | 3/6 | 4/6 | 1/6 | 3/6 | 11/24 | ≥10,841 | ≥6,611 | ≥0.5007 |

The compatibility review left important representation errors untested. In `ledger__CT5vMyw` it exercised recovery on a fragment without testing a multibyte prefix. The patch passed a JavaScript string offset to a byte-based truncation API and corrupted a multibyte prefix. In `query__XLTvR7J` the reviewer compared omitted and explicit parameters while the compiler dropped a requested column called `__proto__`. In `resolver__CazLDrF` the solver rejected a valid package called `constructor`. The initial `thorough` instructions explicitly mention byte offsets and inherited property names.

Keep `thorough` for detailed specifications and `downstream` as an option for existing library APIs. There is no automatic routing between the two. To replicate the new arm, run `pnpm benchmark --suite hard --profile downstream --repeat 6 --workers 4`. The original batches ran concurrently with four and two repetitions, trace capture enabled and no automatic Harbor retries.

**Interruptions.** The original two jobs yielded 6 passes, 12 completed failures and six exceptions. Counting all exceptions as failures gives **6/24**. Three attempts hit the agent time limit (`resolver__LCELyh3`, `importer__H2wTkY5`, `ledger__wE3Qf4d`). Three lost the OpenRouter connection (`query__SvytZ9c`, `importer__NNtakqY`, `resolver__zqfSbQm`). There was a long interruption in the host clock. We cannot determine whether the three timeouts would have occurred in normal operation. We manually reran only the interrupted slots. A response-processing failure (`importer__qkAh7nd`) required one further run. No completed failure was replaced. The replacement results come from a later session, so treat this comparison as a regression check.

**Metering.** Five calls out of 393 in the completed trials lacked usage data. The CSV leaves incomplete totals blank and gives the known subtotals in the `metered` columns. The table rounds these lower bounds down. Including the seven interrupted runs brings the known hard-suite charges to $0.5239. Three timed-out trials had no final usage file.

## What the scores measure

[Task requests](../repos/tasks.json) · [Upstream changes and reproduction commands](../README.md#repository-changes) · [Per-attempt scores and counters](repos-trials.csv)

The [previous four-project study](hard.md) tested specifications and starting code written for this harness. Here each task starts with a real upstream revision and asks for a change already implemented in that repository. We wrote the requests from the changes. The grading modules come from upstream. The agent gets the older tests, one request and an offline Bash environment. There is no solution, later test tree or Git history in the agent's image.

“Unseen” refers to these projects being new to our harness experiments. We cannot rule out exposure to public repositories or patches during model training. The holdout protects against choosing a new profile using its scores. It does not make eight tasks representative of software engineering or establish a Terminal-Bench score.

### Grader controls

All eight starting revisions passed their selected public modules, and all eight failed the later regression suite. The upstream changes passed 8/8 in both direct Docker checks and Harbor's oracle mode. The table counts individual upstream tests for diagnosis only. A trial earns one point when the entire selected suite exits successfully.

| Project | Failing tests before the change | Passing tests with upstream change |
| --- | ---: | ---: |
| attrs | 15 | 360 |
| Boltons | 6 | 88 |
| Click | 20 | 971 |
| more-itertools | 9 | 714 |
| Commander.js | 31 | 122 |
| dateutil | 143 | 738 |
| packaging | 6 | 7,922 |
| Rich | 2 | 56 |

Two attrs tests were skipped. dateutil had one expected failure. We used a three-commit range for Rich because its first change broke three existing emoji cases. The later upstream correction fixed those and revised the digit-joiner expectation. This was resolved before freezing the suite. Tests are specific to the implementation area. Static typing, code style, documentation and the rest of each repository's CI are outside this score.

### Experiment design

- Task definitions were frozen in `ee090ce`. The two original profiles were unchanged. All trials use fresh generations with Muse Glimmer 1.5 through OpenRouter, Inworld routing, low reasoning effort, standard Bash output, 4,096 output tokens per call and a 500-step task ceiling. Harbor 0.31.0 ran four workers per job without automatic retries. Jobs overlapped and Python ran under amd64 emulation on Apple Silicon. Treat timings as approximate. They measure agent runtime including commands, excluding setup and grading.
- We first ran two attempts per development project with each original profile. After inspecting those logs, we tried four alternatives on those same tasks. We picked the new profile with most whole-task passes, breaking ties by fewer generated tokens. The initial scores measure selection performance.
- We repeated the chosen alternative and both originals twice per development project. We also ran four attempts per profile on each of four distinct holdout projects. Baseline holdout jobs could run concurrently, but their scores and model traces were left unopened until the alternative was fixed. Only the holdout measures transfer to different repositories.
- In the CSV, `dev-` and `blind-` identify the original project split. Jobs ending in `-repeat` are the second two attempts per project. Each such batch contains eight attempts. The `lifecycle` batches reuse those names after unblinding. The `downstream` jobs are `targeted` (attrs, Commander.js, dateutil) and `other` (the remaining five). Matching checksums ensure identical fixtures. There is no shared initial solution or paired random seed.
- The 184 repository attempts include 160 trials across five profiles and 24 screening trials for the eliminated variants. All 2,439 calls reported Inworld, totaling 1,089,128 output tokens and $3.0875 in reported model charges. Raw commands and verifier logs remain local in `bench-results/repo-study/<job>/<trial>/`. Use the CSV to locate individual attempts.
