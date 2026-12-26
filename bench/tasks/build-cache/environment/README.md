# Text builder

Use `node build.mjs PROJECT [TARGET ...]`. The directory contains `jobs.json`, a map of job names to arrays of direct dependencies. Names consist of ASCII letters, digits, underscores and hyphens. Each job has a UTF-8 file in `src/NAME.txt`.

Produce `out/NAME.txt` by concatenating the outputs of direct dependencies in the listed order (including duplicates), then the job's own source text. Never insert separators.

Log a JSON array of rebuilt names to stdout, in depth-first postorder, ties in target order or manifest order when no targets are specified. Each job may rebuild only once per invocation.

On subsequent runs rebuild a job only if its source bytes or ordered dependency list changed, its output is missing or damaged, or any direct dependency rebuilt. Modification times alone do not count. Do not touch unrelated outputs. The project directory may contain spaces. Store internal state in `.cache/`.

Example: a manifest of `{"all":["a","b"],"b":[],"a":[]}` logs `["a","b","all"]` on first build and `[]` on a clean build.
