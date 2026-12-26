#!/bin/bash
set -eu
cd /app
node --input-type=module <<'JS'
import { writeFileSync, readFileSync } from "node:fs";
const files = JSON.parse(readFileSync("/solution/files.json", "utf8"));
for (const [path, source] of Object.entries(files)) writeFileSync(path, source);
JS
