# Adaptive experiments on saved solutions and file-only tasks

## Which review catches missed requirements?

The original checklist was strongest on the four specification-driven projects. All policies used the same 16 saved workspaces, matched by original trial ID. We compared four rounds of importer, ledger, query and resolver from the [hard study](hard.md). Three solutions already passed. Fifteen were eligible for review. A truncated query implementation was regraded unchanged in every arm.

| Review policy | Passed | Rescued | Regressed | Review output | Uncached input | Review USD |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| No review | 3/16 | 0 | 0 | 0 | 0 | 0 |
| Original `audit` checklist | 11/16 | 8 | 0 | 46,539 | 102,949 | 0.1297 |
| `adaptive` caller review | 6/16 | 3 | 0 | 75,128 | 147,448 | 0.1877 |
| `paired` implementation and caller risks | 7/16 | 4 | 0 | 47,146 | 139,056 | 0.1410 |
| `compact` caller review with shortened history | 6/16 | 3 | 0 | 76,137 | 128,514 | 0.1834 |

The checklist caught an additional three ledger failures relative to the caller review, one more query failure and one more resolver failure. All four policies retained conversation history and a maximum of eight remaining steps. The original checklist hit the review limit twice, compared with eight times for the caller review. A pass means the saved patch satisfied the verifier, even if the reviewer ran out of steps to summarize it.

The [replay CSV](adaptive-reviews.csv) contains the historical audit and three new policies. The policy called `adaptive` here always means the **first** caller review in isolation. The original captured solution used `recover`. A replay compares follow-up behavior and cannot measure a new initial prompt. Each cell includes fresh, stochastic review generations, except for the reused audit measurements and the skipped review.

## Can local Strands skip unnecessary reviews?

We sent the original task and bounded pre-grading tool excerpts to local Ollama `strands-decider`. The [shadow decisions](adaptive-shadow.csv) never reached Glimmer. The judge classified **all 15 completed attempts as sufficient**. The remaining capture was ineligible. The median decision took 1.64 seconds on this machine.

Following the judge would have preserved 3/16 passes. Applying the earlier 0.30 probability threshold would have triggered 10 reviews and yielded 9/16 with the checklist, missing two rescues. Both estimates reuse the recorded outcomes. A change in the trajectory could change the result. Keep the judge out of the default path.

## Can we compact old observations?

At the review boundary we retained every instruction, tool call, error, stderr stream and the last two tool results. We shortened older successful Bash stdout longer than 1,024 characters to a 256-character head and a 512-character tail with an omission notice. The original capture remained unchanged.

Against the same caller review with full history, uncached input fell 12.8%. Overall input barely moved (1,480,003 to 1,466,253 tokens). Cost fell about 2%, while mean review time increased from 34.7 to 39.3 seconds. Nine compact reviews hit the step cap. Different generations and overlapping jobs can affect those numbers. Keep this experiment confined to replay. Long conversations and persistent memory still need separate tests.

### Reproduce the protocol

These commands need private local captures. Use unused round numbers for a new experiment. The example reproduces the procedure, not the exact saved solutions. Capture and review runs use paid model calls. The shadow command uses only local Ollama, and summary reads saved grades.

```sh
pnpm benchmark:review --suite hard --round 21 --capture-only
pnpm benchmark:review --suite hard --round 21 --shadow
pnpm benchmark:review --suite hard --round 21 --policy audit --policy adaptive --policy paired --policy compact
pnpm benchmark:review --suite hard --round 21 --policy audit --policy adaptive --policy paired --policy compact --summary
```

## Can the model review work without a shell?

The original file-only protocol has 25 single requests, five five-turn journeys and one eleven-turn marathon. Each journey gets credit only if all checkpoints pass. We ran all 31 once per arm in six project batches, matching every task and fingerprint. All arms used the same in-memory QuickJS grader, a 1,800-second per-scenario ceiling and no access to commands or hidden results.

| Version in [file trials](adaptive-files.csv) | Single | Journey | Marathon | All | Output | Uncached input | USD |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `split` control | 24/25 | 4/5 | 1/1 | 29/31 | 80,705 | 89,947 | 0.2022 |
| `adaptive` with review | 23/25 | 3/5 | 1/1 | 27/31 | 209,176 | 223,630 | 0.5595 |
| `routed` file fallback | 24/25 | 5/5 | 1/1 | 30/31 | 82,165 | 88,022 | 0.2008 |

With review, Glimmer missed invalid spreadsheet expressions and a zero-occurrence booking case. We removed both the prediction prompt and the extra review in file-only sessions. The fallback and `split` run the **same code**. The one-pass difference between those two estimates shows sampling noise. The useful finding is that file-only review more than doubled generation without improving correctness.

Use commit `b185971` for the original file review and `3367cb2` for the fallback. Legacy file runs still default to `baseline`. The CLI records the profile in the report and checks it before resuming. Concurrent batches originally shared a timestamp. We captured each completed report separately, verified all 93 distinct profile/task pairs, and added the process ID to new report paths.
