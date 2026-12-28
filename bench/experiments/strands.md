# H25 · Do Strands reminders improve Glimmer's task scores?

**No reliable improvement in this pilot.** Keep reminders off by default. The proposed 0.8 threshold never fired. At 0.65, Glimmer solved one more task-round than the control in the matched sample. Only two of those 13 runs received a reminder, and the two agents already differed before the one apparent win.

[All 48 trials](strands-trials.csv) · [Control replay](strands-controls.csv) · [Live runner](../README.md#test-strands-reminders-in-live-tasks) · [Prior offline evaluation](decisions.md)

## Primary comparison

Each task-round includes three fresh environments. A row counts as solved only with the verifier's full reward. We require test evidence and a score for every arm before comparing a triple. Wins and losses are paired against control on the same task and round.

| Setting | Solved | Change | Wins / losses | Reminders delivered |
| --- | ---: | ---: | ---: | ---: |
| Control | 6/13 (46.2%) | — | — | 0 |
| Strands ≥ 0.80 | 5/13 (38.5%) | −7.7 pp | 2 / 3 | 0 |
| Strands ≥ 0.65 | 7/13 (53.8%) | +7.7 pp | 3 / 2 | 2 |

At 0.65, **two wins and both losses happened without a reminder**. The unprompted wins were eigenvalues in round one and Core Wars in round two. The losses were Scheme and path tracing in round two. At 0.8, the largest observed live score was 0.7615. That arm incurred judge overhead without changing any prompts. Independent generations, system load, package downloads and timeouts can change results even with identical prompts.

| Task | Control | 0.80 | 0.65 |
| --- | --- | --- | --- |
| Adaptive rejection sampler | ? / F | ? / F | ? / ? |
| Compressor | F / F | F / F | P* / F |
| Dominant eigenvalue | F / P | P / ? | P / P* |
| Async cancellation | P / P | P / F | P / P |
| Scheme interpreter | F / P | P / F | F* / F |
| Regex chess | F / F | F / F | F / F |
| Path tracing | P / P | P / F | P / F |
| Core Wars | P / F | P / F | P / P |

Each cell gives round one / round two. P means pass, F means graded failure, ? means missing test evidence, and * marks a delivered reminder. Three triples lacked a complete set of test reports. The sampler lost significant time installing R. The second strict eigenvalue run timed out and its verifier produced no test counts. Counting all missing grades as failures yields 7/16, 5/16 and 8/16. Comparing just control and 0.65 where both have test evidence yields 7/14 and 8/14.

## What did Glimmer do after the reminders?

All three deliveries across the entire study occurred at 0.65. We checked the outbound requests separately from the local judge log.

- **Compressor, round one, call 6, score 0.783.** Glimmer switched to a small encoding test, debugged the stream, then passed 3/3 checks. It had already written two encoder versions by step five. The control and strict attempts hit repeated length limits before reaching call six. This is a promising example, but the reminder was never the only difference between those histories.
- **Scheme, round one, call 26, score 0.729.** The agent continued for 18 calls including the reminder request. It finished normally but failed verification. Control also failed. The strict run passed without a reminder.
- **Eigenvalues, round two, call 21, score 0.700.** Both this attempt and control passed 3/3 checks despite agent timeouts. The strict trial lacked test evidence so the triple is outside the primary comparison.

A separate audit replayed 49 eligible windows from the 16 untouched control histories. At 0.8, only the failing first Scheme run crossed the threshold. At 0.65, the first eigenvalue run and second Core Wars run also crossed it, as did a **successful** second Scheme run. A flag on a successful trajectory is a reason to avoid automatic termination. Replay cannot tell us whether the agent would have responded well to advice.

## Time and cost

The table sums the 11 matched triples with complete usage and elapsed times. Three individual requests lacked complete counters across all 48 trials. Known OpenRouter cost was $1.6211 across the study. Local inference is outside that bill.

| Setting | Generated tokens | Uncached input | Agent seconds | USD |
| --- | ---: | ---: | ---: | ---: |
| Control | 127,319 | 213,875 | 1,195 | 0.3767 |
| 0.80 | 143,609 | 229,956 | 648 | 0.4258 |
| 0.65 | 134,595 | 234,400 | 1,073 | 0.3756 |

Neither Strands setting reduced generated tokens. Total agent time includes waiting for tools. The large time difference at 0.8 occurred without any intervention. Across all trials Strands made 37 decisions in the strict arm and 32 in the sensitive arm, spending 10.3 and 9.8 seconds respectively, with zero judge errors.

## Protocol and limitations

- Terminal-Bench 2.0 revision `69671fbaac6d67a7ef0dfec016cc38a64ef7a77c`, runner `b51547f`, local Strands Decider `fd88a2b3ab3f`. Hosted `meta/muse-glimmer-1.5` on OpenRouter through Inworld. Low reasoning effort, fixed 4,096-token response budget, 500 calls, 240 agent seconds, standard verifier limits. The task selection and shorter, uniform agent deadline make this a development study. These percentages do not represent a leaderboard score.
- The control used the unchanged `recover` profile. The two opt-in variants used the same prompt, tools and recovery logic, with at most one [fixed advisory](../../src/strands.ts) on the first qualifying block. The prior replay suggested 0.8. We also chose 0.65 as an exploratory sensitivity check before starting the live trials. Some tasks appeared in the earlier replay. These are fresh runs on familiar tasks.
- The agents ran in two batches because two Docker downloads needed retries. The first six tasks used five workers and the last two used two workers. We rotated launch order across tasks and rounds. Agents did not share a trajectory or random seed. A single task-round changes the primary rate by 7.7 percentage points. The small sample and rare deliveries leave considerable uncertainty.
- A stronger next experiment would decide randomly **after the first qualifying alert** whether to send or suppress the note. Both groups would pay the same judge cost. Track verifier reward per alerted task as well as the overall frequency of alerts. This isolates what the reminder contributes among runs that actually had a chance to receive one.

Rebuild the reports with the original private Harbor logs on this machine. A nonzero exit indicates incomplete test evidence, including the five missing grades in this experiment.

```sh
pnpm benchmark:strands --report --run study1 --run study2
pnpm -s benchmark:strands --report --run study1 --run study2 --csv
pnpm -s benchmark:strands --report --run study1 --run study2 --audit-controls
```
