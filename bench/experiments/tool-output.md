# Phase 1 experiment · limiting tool output

**Keep standard output as the default.** In three attempts per local task, Muse Glimmer passed 24 of 24 with standard output and 21 of 24 with compact output. The compact runs issued nine more commands and sent 20.3% more input tokens across the local tasks. The sample is small and model responses varied between repetitions.

## What changed

`--tool-output compact` shares 4 KiB of UTF-8 text across both Bash streams, keeps the beginning and end of long results, marks omissions and skips empty fields. The standard policy returns both streams and limits each separately to about 12,000 characters. Both modes retain the exit status. The model instructions, tools, input schemas, task contents, timeouts, and verifier settings were fixed.

The Docker trials used Bash only. Compact mode also reduces dedicated file read and listing pages in interactive and file-only sessions. [Scripted tests](../../test/runner.test.ts) verify that the initial model request is unchanged and that the next request contains a smaller file page with a continuation offset. The live scores below do not measure those file tools.

## Results

The [trial data](tool-output.csv) contains numeric measurements, run identifiers and task checksums. Each pair below gives standard first and compact second. Counts and token use include failed attempts. A trial earns one point when the task verifier passes.

| Sample | Passed | Tool bytes | Input tokens | Uncached input | Generated tokens |
| --- | ---: | ---: | ---: | ---: | ---: |
| Projects | 18/18 → 15/18 | 43,718 → 43,432 | 228,629 → 228,832 | 22,997 → 19,232 | 61,446 → 62,179 |
| CLI repairs | 6/6 → 6/6 | 21,305 → 27,094 | 92,704 → 157,590 | 8,736 → 13,654 | 16,852 → 19,147 |
| Terminal-Bench 2.0 subset | 5/5 → 4/5 | 97,625 → 72,468 | 474,199 → 362,051 | 35,415 → 26,243 | 13,856 → 12,139 |
| Cython build, including repeats | 2/3 → 3/3 | 167,076 → 175,667 | 827,982 → 1,204,143 | 54,798 → 56,047 | 13,944 → 18,996 |

The project and repair rows cover all eight local tasks with three attempts per policy per task. Terminal-Bench covers five selected tasks, each attempted once per policy. The Cython breakdown includes the build from that subset and two extra attempts per policy. **Do not add that row to the other scores.** This is a development sample, too small for a leaderboard estimate.

Across all 62 attempts counted once, standard passed 30/31 and compact passed 27/31. Compact used 193 commands versus 165. Tool bytes rose 2.3%, uncached input fell 1.5%, generated tokens rose 5.2% and reported cost rose from $0.198 to $0.219. Those totals weight the repeated tasks more heavily.

On the four public tasks both modes solved in the initial comparison, compact reduced uncached input by 20.0% but generated 6.5% more tokens. Agent time on those tasks rose from 222 to 240 seconds. On the Cython build alone, compact passed all three attempts but issued 85 commands versus 58 for standard. One standard attempt failed the repository tests. More work sometimes helped.

## What the failures tell us

- The compact booking solution used an undefined variable in the multi-calendar calculation.
- The compact sheet solution treated the invalid reference `=A0` as zero. The entire trial produced only 1,208 serialized tool bytes, so no individual result could have reached the clipping threshold.
- The compact warehouse solution returned an empty rebuild plan for a changed dependency chain.
- The compact Vim script passed four checks. The verifier could not find the required `:wq` or `:x` exit command, so the task earned zero.
- The build-cache repair passed all three attempts under both policies. The compact attempts issued 23 commands versus 13 and used over twice as many input tokens. A lower per-call ceiling does not limit how much context the agent accumulates over an entire task.

The first pass over the six projects suggested a 24.6% reduction in total input. Across all three passes the change was +0.1%. The comparison cannot distinguish ordinary sampling variation from effects of dropping empty fields or shortening long output. The next experiment should preserve the exact standard response on short results and measure how often clipping occurs.

## Method and reproduction

Runs used Muse Glimmer 1.5 (`meta/muse-glimmer-1.5`) through OpenRouter with low reasoning effort, a 4,096-token per-call generation cap and 500 model steps per turn. Each inference trace reported Inworld. Harbor 0.31.0 ran one trial per job at a time. Independent jobs overlapped, so provider load, cache reuse and competition for local CPU can affect timing. These measurements do not establish Ollama latency.

The initial control was `63da538`. Compact mode landed in `68a27d4`. The comparison, test and documentation commits through `9b86688` left model behavior unchanged. The two additional project and Cython passes used the same checkout for both modes. The first project and public passes ran separately from the extra repetitions. The CSV keeps those job boundaries. No verifier feedback was sent to the agent.

To collect equivalent samples, run the commands below from the repository root with Docker, uv and an OpenRouter key. These are paid runs. Keep the printed job directories for comparison.

```sh
for mode in standard compact; do
  pnpm benchmark --suite projects --repeat 3 --tool-output "$mode"
  pnpm benchmark --suite terminal --repeat 3 --tool-output "$mode"
  pnpm benchmark --suite terminal-bench --tool-output "$mode" \
    --task fix-git --task build-cython-ext --task log-summary-date-ranges \
    --task cancel-async-tasks --task large-scale-text-editing
  pnpm benchmark --suite terminal-bench --tool-output "$mode" \
    --task build-cython-ext --repeat 2
done
pnpm benchmark:compare bench-results/harbor/BEFORE bench-results/harbor/AFTER
```

The comparison checks matched tasks, checksums, repetitions, step budget, provider, requested route and model. In the CSV, `toolResultBytes` counts serialized results once at the session boundary. `input` counts all prompt tokens across calls, including repeated history. `uncached` subtracts provider cache reads. `output` includes reasoning. `elapsedMs` measures the agent loop, excluding container provisioning and the external verifier.
