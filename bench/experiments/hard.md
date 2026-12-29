# H30–H34 · Longer coding projects with Muse Glimmer 1.5

**Use `--profile thorough` for substantial implementations with detailed requirements.** It solved 19 of 24 fresh hard attempts, up from 7 of 24 with `split`. Keep `split` as the general default. The extra pass increased average worker time from 24.7 to 39.8 seconds and did not transfer cleanly to simpler tasks.

[Prompts, specifications and commands](../README.md#hard-coding-projects) · [Trial data](hard-trials.csv) · [Earlier study](local-reviews.md)

These are four local Node projects. We developed the checklist after inspecting failures on these projects. New attempts measure repeatability on those same tasks. They cannot establish performance on unseen repositories, other languages, local Ollama inference or Terminal-Bench.

## Fresh runs from untouched projects

Each profile used the same Docker environments, standard Bash tool, 500-step ceiling, 4,096 generated tokens per response, low reasoning effort and OpenRouter `meta/muse-glimmer-1.5` pinned to Inworld. Each batch ran four Harbor workers per job. Some jobs overlapped. Timing includes tool and model waits, excludes container setup and hidden grading, and may reflect concurrent load. We used Harbor 0.31.0 with no trial retries.

| Profile | First 4 per project | Next 2 per project | Passed | Generated per attempt | Uncached input per attempt | Seconds per attempt | Total USD |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `split` | 6/16 | 1/8 | 7/24 | 7,838 | 3,187 | 24.7 | 0.3058 |
| `precision` | 7/16 | — | 7/16 | 7,997 | 3,392 | 24.4 | 0.2094 |
| `audit` | 9/16 | 4/8 | 13/24 | 11,039 | 7,631 | 38.1 | 0.5176 |
| `thorough` | 12/16 | 7/8 | 19/24 | 10,954 | 6,889 | 39.8 | 0.5279 |

| Profile | Importer | Ledger | Query | Resolver | Hidden groups passed |
| --- | ---: | ---: | ---: | ---: | ---: |
| `split` | 3/6 | 4/6 | 0/6 | 0/6 | 197/228 |
| `audit` | 4/6 | 6/6 | 2/6 | 1/6 | 196/228 |
| `thorough` | 4/6 | 6/6 | 5/6 | 4/6 | 218/228 |

**H30. Initial guidance alone.** The `precision` prompt asks for small complete writes and checks of names, bytes, ordering and indirect effects. One extra pass in 16 attempts was weak evidence. All four query attempts failed the schema and own-property group.

**H31. Verification after completion.** The `audit` profile starts with the unchanged `split` prompt. After work with Bash or a file-changing tool it asks for executable checks of at least two risks against the saved code. It retains history, reuses approvals, spends at most eight remaining steps and never starts another review. More whole projects passed even though fewer individual groups passed. One broken file can prevent an entire group of tests from running.

**H32. Combine both.** `thorough` uses the initial guidance and the audit. The biggest gains were in the compiler and the resolver. The difference from `split` was 50 percentage points, at about 40% more generated tokens and 73% higher inference cost per attempt. The comparisons use independent generations. Small denominators and repeated tasks make the exact effect uncertain.

## Regrade identical saved solutions

We captured eight rounds of four projects with `recover` before installing the verifier. The first four rounds informed development. The second four used fresh generations. Glimmer and Strands never received hidden test output. Every policy below started at the same checkpoint within a given round. The unchanged control matched all 16 screening grades. Replaying a solution restores its files and conversation, excluding reasoning. It does not preserve running processes or temporary state outside the project. Replays may recover from a length stop within their eight steps. Live reviews stop on a cutoff.

| Policy | Rounds 1–4 | Rounds 5–8 | Total | Rescued / regressed | Interventions |
| --- | ---: | ---: | ---: | ---: | ---: |
| Original | 3/16 | 4/16 | 7/32 | — | — |
| Generic review | 5/16 | 7/16 | 12/32 | 5 / 0 | 31 |
| Strands threshold 0.30 + generic | 4/16 | 6/16 | 10/32 | 3 / 0 | 19 |
| Checklist with original history | 11/16 | 11/16 | 22/32 | 15 / 0 | 31 |
| Checklist with fresh history | 10/16 | 9/16 | 19/32 | 13 / 1 | 31 |
| Checklist plus interaction and exit checks | 10/16 | 9/16 | 19/32 | 12 / 0 | 31 |

**H33. Can Strands select the right moments?** On the screening rounds, the default Strands decision skipped all 15 completed attempts. Asking it to choose a check type triggered 15 reviews. Both finished at 3/16. Lowering the gate to 0.30 saved follow-up calls but missed useful reviews. Applying the recorded gate to the retained checklist results offline would yield 18/32 with 127 additional Glimmer calls versus 22/32 with 202. This is a simulation that reuses the exact recorded outcomes. Keep Strands out of the default review path.

Only one capture stopped after two truncations, the round-four query compiler. Both the fixed smaller-write retry and the Strands restart/resume policy failed to finish it. That single pair says little about cutoff recovery.

**H34. Should reviews forget history or add more instructions?** Fresh reviewers used fewer uncached input tokens (135,375 versus 230,218) but hit the step ceiling nine times versus five with history. The extra interaction and exit-status instructions also failed to improve the retained checklist. That follow-up was designed after observing issues in the earlier runs. Its two columns are descriptive.

## What the traces showed

- **Ledger, round 1.** The implementation passed a JS string offset to file truncation. A torn suffix after a multibyte account name damaged a committed record. The retained review switched to buffer offsets, then appended and read back a transaction containing accented text and an emoji. All nine groups passed.
- **Query, round 8.** Assigning an alias named `__proto__` lost the selected value. Empty global aggregation produced no row because the implementation tested an array for truthiness. The reviewer fixed both and checked grouped and ungrouped empty inputs separately. In fresh run `query__CQLGwrD`, a similar edit left a missing parenthesis. The final test pipeline returned zero through `tail`, and the review ran out of steps.
- **Resolver, rounds 6 and 8.** In round 6 the reviewer repaired inherited-property lookups, then stopped after the public tests passed. Cycles and seeded conflict networks still failed. In round 8 probes exposed ignored root ranges and inherited names, and the fixes passed all ten groups.
- **Importer, fresh run `importer__oeEK5B6`.** A review repaired a doubled quote split across buffers and checked that a failed import preserved prior output. The large merge still hit the 35-second deadline. Round 8 also spent 120 seconds on a scale probe, diagnosed per-row database commits late and ran out of steps.
- **Regression, round 7.** The independent ledger reviewer moved validation of the amount after the same-account check. The specification required the amount check first. A previously passing implementation failed. The retained reviewer preserved the original ordering.

## Regression check and accounting

On 32 saved solutions from the [original study](local-reviews.md), the retained checklist alone moved 29 passes to 30 with no losses. In a separate fresh comparison on those eight projects, two attempts each, `split` scored **15/16** and `thorough` scored **14/16**. The latter averaged 6,361 generated tokens versus 3,400 and cost $0.1790 versus $0.0796. Both struggled with a cached target that has prerequisites. In `sheet__qpyXUR2`, the review concentrated on inherited keys while the evaluator accepted `=2++3` as 5 and propagated that value. These are independent attempts, so a difference of one does not establish a regression. The extra cost is clear.

For scale, a fresh `split` attempt on the hard suite generated 2.3 times as many tokens on average as one on the original suite. The unmodified starters passed 0/4 tasks and 1/38 hidden groups. All reference solutions passed their smoke tests and 38/38 hidden groups. Harbor independently graded the oracle 4/4. The checks are binary at the project level. A partial implementation earned zero even when only one group failed.

The [CSV](hard-trials.csv) contains 400 scored Harbor trials, including regrades and skipped reviews. It excludes oracle runs and previously paid source trials from the original suite. All 12 tasks had a single checksum each. We recorded 2,946 model requests. Inworld reported usage on 2,939, totaling 1,849,229 generated tokens and $3.6730 in known charges. Seven records lacked usage, two in the captures, three in routing and two in generic reviews. The total is a lower bound. All fresh comparisons had complete usage.

- For fresh runs `default1` and `default2` use `split`, `live1` and `live2` use `audit`. The `profile` column identifies the live configuration. Filter by `suite` as job names repeat across suites.
- For replays, `job` names the policy and round. Join `source` to the original `trial` within the suite. Compare `initial` with `score`. Counters on replay rows cover only the additional work. The local regression replays reference the earlier study for their initial solutions.
- `groups` counts passed hidden groups on the hard suite. `length` counts truncated responses. `result` is the agent stop reason. `score` is the verifier reward even after a step limit. `missing` counts requests without usage. The metered fields sum only known usage. Worker time includes any local decision time.
- Raw actions, grades, model usage and source snapshots stay in the ignored `bench-results/{hard,local}-study` directories. To inspect a failure locally, use the CSV job and trial names to find `agent/actions.events` and `verifier/test-stdout.txt`. The [runner](../README.md#pair-glimmer-reviews-on-identical-solutions) can export new paired reports without sending the grader output to a model.

The next experiment should use unseen projects before changing the default. The most useful unresolved risks are large-input performance and checks that exercise multiple constraints together. Asking for those checks explicitly did not improve the aggregate in this study.
