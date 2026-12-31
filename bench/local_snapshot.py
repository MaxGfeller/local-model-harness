"""Paired reviews of this repo's isolated /app projects only."""

import base64
import json
import os
import re
from pathlib import Path

from harbor.environments.base import BaseEnvironment


async def capture_workspace(environment: BaseEnvironment, directory: Path) -> None:
    """Save only the project, before Harbor injects tests."""
    # Include large upstream checkouts, with a bounded transfer even when
    # the model has generated additional files in the project.
    limit = 32 * 1024 * 1024
    result = await environment.exec(
        f"bash -o pipefail -c 'tar -C /app -czf - . | head -c {limit + 1} | base64 -w0'",
        timeout_sec=60,
    )
    archive = base64.b64decode((result.stdout or "").strip(), validate=True)
    if result.return_code or not 0 < len(archive) <= limit:
        raise RuntimeError("Could not capture local project (32 MiB compressed limit)")
    # Never unpack model-created files on the host.
    with (directory / "workspace.tgz").open("xb") as file:
        os.fchmod(file.fileno(), 0o600)
        file.write(archive)


async def restore_workspace(
    environment: BaseEnvironment, directory: Path, source: Path, instruction: str
) -> Path:
    """Match by task and exact request. Each job has one trial per task."""
    task = directory.parent.name.rsplit("__", 1)[0]
    if not re.fullmatch("[a-z0-9-]+", task):
        raise ValueError("Unexpected task name")
    (trial,) = source.glob(task + "__*")
    session = trial / "agent" / "session.json"
    if json.loads(session.read_text())["instruction"] != instruction:
        raise ValueError("Checkpoint instruction changed")
    await environment.upload_file(session.with_name("workspace.tgz"), "/tmp/workspace.tgz")
    # Remove starter files that the original agent deleted. Both the cleanup
    # and the extraction run inside a new disposable Harbor container.
    result = await environment.exec(
        "cd /app && find . -mindepth 1 -delete && tar -xzf /tmp/workspace.tgz "
        "&& rm /tmp/workspace.tgz",
        timeout_sec=15,
    )
    if result.return_code:
        raise RuntimeError("Could not restore local project")
    return session.resolve()
