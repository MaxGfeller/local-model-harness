# H26–H29 · Should Strands decide how Glimmer verifies or retries work?

**Ship the bounded smaller-write retry. Leave Strands off by default.** After two truncated responses, the fixed retry rescued five of six failed attempts. Strands chose the same restart branch six times and rescued four. Strands did reduce review spend compared with always reviewing, but its selections did not reliably improve grades.

[Paired results](local-reviews.csv) · [Independent runs](local-live.csv) · [Run the study](../README.md#pair-glimmer-reviews-on-identical-solutions)

## What changed the outcome?

Only six of the 144 original solutions in the paired study ended on a second length stop. All six had used Bash and failed grading. In each case a truncated response consumed time and tokens without completing the requested implementation. The new `split` profile follows `recover` until a second explicit length stop. It asks for one small write immediately, suggests keeping commands under 500 tokens and allows at most eight remaining steps. The harness preserves approvals, cancellation, the original step budget and the response limit. It leaves chat-only turns alone.

| Paired cohort | Original | Fixed split | Strands restart or resume | Eligible |
| --- | ---: | ---: | ---: | ---: |
| 4,096 tokens, all rounds | 74/80 | 74/80 | 74/80 | 0 |
| 2,048 tokens, rounds 5–8 | 27/32 | 29/32 | 29/32 | 2 |
| 2,048 tokens, rounds 15–18 | 28/32 | 31/32 | 30/32 | 4 |
| All rounds | 129/144 | 134/144 | 133/144 | 6 |

At 2,048 tokens the change was **55/64 → 60/64 (+7.8 percentage points)**. At the default 4,096 limit there was no opportunity for a change. Across all 144 attempts the fixed policy adds 18,044 generated tokens, 12,733 uncached input tokens, $0.0328 and 57 seconds of total worker time to a $0.7915 baseline. Strands recovery adds 20,707 generated tokens, 4,520 uncached input tokens, $0.0328 and 68 seconds, including 6.5 seconds in the judge. No evidence distinguishes restart from resume because Strands never chose resume.

For recovery we regraded both policies on the five complete rounds with a double cutoff. Those 40 tasks scored 33 → 38 fixed and 33 → 37 with Strands. The table carries the original grades forward for 104 ineligible tasks. In the six eligible snapshots, all fixed retries finished without another cutoff. One passed the grader on step eight without a closing answer. The Strands retry on `sheet__BPnwFox` used another length recovery within its replay allowance and still failed invalid references. The production retry stops after the bounded pass.

These two stress cohorts use independent initial attempts. The second cohort's cutoffs were visible before designing the retry. Both review and retry decisions see only the task and agent history. The recovery comparison is exploratory and the live runs below check how well it transfers.

## Did reviewing completed solutions help?

Each cell reports whole tasks solved. The response limit is per call. A review can spend up to eight remaining steps and only runs after completion.

| Policy | Screen 4,096 | Screen 2,048 | Fresh 4,096 | Fresh 2,048 |
| --- | ---: | ---: | ---: | ---: |
| Original `recover` | 29/32 | 27/32 | 45/48 | 28/32 |
| Generic review on every completion | 32/32 | 28/32 | 44/48 | 28/32 |
| Strands chooses a verification method | 30/32 | 28/32 | 45/48 | 28/32 |
| Strands chooses whether to review | 29/32 | 27/32 | — | — |
| Same question with a 0.30 cutoff | — | — | 46/48 | 28/32 |

- **H26, evidence sufficiency.** Strands chose “sufficient” on all 62 eligible screening attempts. The judge took 124 seconds in aggregate to deliver zero reminders. The three default-budget failures scored 0.301, 0.315 and 0.395 for review.
- **H27, verification method.** Strands selected a grammar check, differential test, sequence test or integration test. It rescued one Booking and one Warehouse during screening. Across the next 80 attempts it added $0.3334 and 149,112 generated tokens with no grade changes.
- **H28, lower threshold.** We fixed 0.30 before the fresh rounds. At 4,096 it triggered 15/48 reviews, caught one of three failures and cost an extra $0.0853, 43,139 generated tokens and 4.29 seconds per attempt on average. Unconditional review used $0.2628 extra and 126,603 generated tokens. At 2,048 the gate triggered 7/32 times and cost an extra $0.0397. All four original failures there were incomplete, so none could be reviewed.
- **H29, cutoff recovery.** Only this intervention showed gains in both stress cohorts. Its benefit came from another opportunity to write small pieces. The local judge added no demonstrated value.

**Separating selection from sampling.** Both the tuned and unconditional arms sent the same generic prompt on the 15 selected default-budget attempts. The tuned arm rescued `sheet__enDFXNK` at 0.318 by rejecting row zero. Its separate sample on a passing spreadsheet at 0.335 preserved the pass. The unconditional samples on these two selected attempts failed both. Substituting the unconditional review outcomes wherever Strands chose review, while retaining originals elsewhere, scores **44/48**. The independent tuned run scored 46/48. These two grades depended on different Glimmer samples after identical decisions. There is no demonstrated selection gain.

## What the logs showed

The 15 initial failures were all in Sheet (6), Warehouse (6) and Booking (3). Build Cache, Event Rollup, Planner, Router and Stock each passed all 18 original attempts.

- `booking__2Zn6JkG` printed empty intervals for rotating availability and missed the tail of the window. The command also printed “python3: command not found” but exited zero. In `booking__rCFhJjF`, a differential check exposed the missing final flush and Glimmer repaired it.
- `booking__kPUok47` reported 6,014 matching examples. The generator drew recurrence counts from 1 through 4. The original treated count zero as a single event. In round 13 both reviewers fixed two boundary failures but left that zero-count failure. Binary grading correctly stayed at zero.
- `sheet__8x3xSoS` exposed pre-validation masking an earlier cycle error. The generic review made evaluation left-to-right. Conversely, `sheet__QEeEm7D` and `sheet__NLSyV9w` changed passing parsers to accept a second plus as a positive sign. The prompt allows signed integers but rejects empty terms. The grader treats `=2++3` as invalid. This ambiguity matters at these sample sizes. We left the prompts and tests unchanged.
- In `warehouse__RXqAcvf` a failed Python patch was masked by a successful later command. The generic review found that invalidated jobs were being dropped instead of rescheduled. The Strands sequence check passed its own stock assertions without catching this planner bug.
- `booking__6ui9nes` introduced an infinite loop in the reviewer’s reference code. A 120-second timeout and an inner 60-second timeout cost most of the 190.6-second review. The second shell command returned zero despite printing exit 124. The worker timings include both waits.

## Independent live runs

Discovery scored 13/16 with `recover` at 4,096. After the paired experiments, three full rounds with the integrated `split` profile at 2,048 scored **21/24**. None triggered a second retry. One warehouse implementation wrapped the planner output in an object, another mishandled cache invalidation, and a spreadsheet accepted a doubled separator. This run checks integration and cannot establish a gain.

Eight additional live attempts restricted to Sheet and Warehouse scored **5/8**. Four reached the new retry. Two passed after previously only inspecting files, one still mishandled cached targets and one hit a third cutoff and stopped. One of the passes exhausted its eight steps. This targeted sample is separate from the suite score. All live cases that triggered recovery had already run Bash. The final implementation explicitly checks that the turn used Bash or a file-changing tool before issuing the smaller-write prompt.

## Audit and limitations

We ran 768 scored Harbor trials with 2,563 Glimmer calls through OpenRouter Inworld, low reasoning effort and the same 500-step task budget. All calls reported usage. Total hosted inference was **$2.6900**, 1,488,721 generated tokens and 1,325,656 uncached input tokens. Local electricity and Docker resources are excluded. Concurrent jobs share caches and hardware, so worker time is descriptive. Strands Decider ran locally through Ollama (model digest prefix `fd88a2b3ab3f`). No public Terminal-Bench scores are implied.

The 192 original attempts comprise 144 paired sources and 48 independent runs. The other 576 trials restored the original conversation without reasoning and the pre-verifier `/app` snapshot in fresh Docker containers. No hidden grader results or reference solutions were sent to either model. The no-review control reproduced all 64 screening grades. A new container lacks temporary files and process state outside the snapshot. The tested suite comprises eight repeated tasks, so neither the 768 grades nor repeated samples are independent task families. Scores can saturate and one changed task matters.

Each row in the paired CSV repeats the original counters. Deduplicate by `base` before adding the incremental columns. Rounds 1–4 and 5–8 are the two screens. Rounds 9–14 and 15–18 are the two fresh cohorts. Strands policies are optional research arms. The standard interactive agent and local benchmark need no decision model.
