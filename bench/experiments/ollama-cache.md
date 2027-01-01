# Ollama prefix reuse after an edited reply

On Apple silicon with Muse Glimmer 1.5, the MLX runner in Ollama 0.40.25 could match almost the entire previous prompt and then discard it. Look for `failed to restore cache, freeing all caches` followed by a large `matched` count and `cached=0` in the server log. A cold start with `matched=0` is expected.

[Ollama PR 20855](https://github.com/ollama/ollama/pull/20855) fixes this case. When a layer restores an earlier snapshot, the runner brings the other layers back to a common offset before trying to reuse the prefix. Compare the [0.40.25 implementation](https://github.com/ollama/ollama/blob/v0.40.25/mlxrunner/prefix_cache.go) with [0.40.26](https://github.com/ollama/ollama/blob/v0.40.26/mlxrunner/prefix_cache.go).

## Local comparison

We ran the same synthetic conversation on two fresh servers, one at a time on the same Mac, using the same local model files. Both used MLX on the GPU with disk caching disabled. Each follow-up replaced the previous assistant reply with fixed text, forcing a rewind. Prompt and completion token counts matched across versions.

| Request | Prompt tokens | Output tokens | 0.40.25 reused | 0.40.26 reused | 0.40.25 seconds | 0.40.26 seconds |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Cold | 4,467 | 26 | 0 | 0 | 55.043 | 56.290 |
| First follow-up | 4,491 | 64 | 0 | 4,463 | 46.533 | 3.204 |
| Second | 4,515 | 37 | 0 | 4,487 | 46.282 | 2.122 |
| Third | 4,539 | 37 | 0 | 4,511 | 45.895 | 2.079 |
| Fourth | 4,563 | 62 | 0 | 4,535 | 49.209 | 3.374 |

The four follow-ups took 187.919 seconds on 0.40.25 and 10.779 seconds on 0.40.26. Each new request on 0.40.26 processed only 28 fresh prompt tokens. The cold request includes model loading. This single comparison isolates a particular rewind pattern. Real coding sessions also spend time generating output, executing tools and processing genuinely new or changed context.

## Reproduce

Start a fresh local server with the desired Ollama binary and `muse-glimmer-1.5:latest` already installed. Choose an unused port and use the same port in both commands.

```sh
OLLAMA_HOST=127.0.0.1:39174 OLLAMA_KV_CACHE_DISK_SIZE=0 OLLAMA_NO_CLOUD=1 OLLAMA_NOPRUNE=1 ollama serve
```

Run the following in another shell. Compare `matched`, `cached` and `left` in the server log. Stop the test server between versions.

```sh
node --input-type=module <<'JS'
const messages = [
  { role: "system", content: "Return just the requested short text." },
  { role: "user", content: "Read this background and reply with OK.\n" +
      "The short example shows a function and a test.\n".repeat(430) },
];
for (let i = 0; i < 5; i++) {
  const start = Date.now();
  const response = await fetch("http://127.0.0.1:39174/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: "muse-glimmer-1.5:latest", messages, max_tokens: 64, temperature: 0, reasoning_effort: "low",
    }),
    signal: AbortSignal.timeout(180000),
  });
  if (!response.ok) throw Error(await response.text());
  const { usage } = await response.json();
  console.log(i, usage.prompt_tokens, usage.completion_tokens, (Date.now() - start) / 1000);
  messages.push(
    { role: "assistant", content: "Edited reply number " + i + "." },
    { role: "user", content: "Please reply OK for step " + (i + 1) + "." },
  );
}
JS
```
