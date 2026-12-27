#!/bin/bash
# Build the installed clients once in throwaway Linux containers. No host
# directory or API key is available to these packaging processes.
set -euo pipefail
root=bench-results/arena/packages
mkdir -p "$root"

package_client() {
  local name=$1 image=$2 script=$3
  local file="$root/$name.tar.gz"
  if [[ -s "$file" ]]; then return; fi
  docker run --rm --platform linux/amd64 "$image" bash -ec \
    "mkdir -p /installed-agent/bin; cd /installed-agent; { $script
    } >&2; tar -czf - -C /installed-agent ." > "$file.part"
  mv "$file.part" "$file"
}

case "${1:-all}" in
  all|pi)
    package_client pi node:22-bookworm-slim '
      cp /usr/local/bin/node bin/
      npm install --prefix /installed-agent -g --ignore-scripts --no-audit --no-fund @earendil-works/pi-coding-agent@1.12.0
      bin/pi --version'
    ;;
esac
case "${1:-all}" in
  all|opencode)
    package_client opencode node:22-bookworm-slim '
      npm install --prefix /installed-agent --ignore-scripts --no-audit --no-fund opencode-linux-x64-baseline@1.19.6
      ln -s ../node_modules/opencode-linux-x64-baseline/bin/opencode bin/opencode
      bin/opencode --version'
    ;;
esac
case "${1:-all}" in
  all|mini)
    package_client mini python:3.13-slim-bookworm '
      pip install -q uv
      export UV_PYTHON_INSTALL_DIR=/installed-agent/python
      uv python install 3.12
      uv venv --python 3.12 --managed-python /installed-agent/venv
      uv pip install --python /installed-agent/venv/bin/python mini-swe-agent==3.1.0 "litellm[mcp]" orjson fastapi
      ln -s ../venv/bin/mini-swe-agent bin/mini-swe-agent
      test -x bin/mini-swe-agent'
    ;;
esac
