#!/bin/bash
set -eu
mkdir -p /logs/verifier
echo 0 > /logs/verifier/reward.txt
cd /app
if node --test /tests/hidden.mjs; then
  echo 1 > /logs/verifier/reward.txt
fi
