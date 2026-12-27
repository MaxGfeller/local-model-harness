"""Run commands only through Harbor, preserving partial output on timeouts."""

import math
import re
import shlex


async def run_command(environment, command: str, timeout_ms: int) -> dict:
    seconds = math.ceil(timeout_ms / 1000)
    shell = "bash -c " + shlex.quote(command)
    # Killing the docker exec client can leave the command running. Bound the
    # process group inside the container first, allowing for signal delivery
    # and transport overhead. The independent Harbor trial timer still applies.
    wrapped = (
        f"set -- {shell}; "
        f'if command -v timeout >/dev/null; then exec timeout -k 3 {seconds} "$@"; '
        'else exec "$@"; fi'
    )
    try:
        result = await environment.exec(wrapped, timeout_sec=seconds + 5)
    except (TimeoutError, RuntimeError) as exc:
        # Harbor 0.31 wraps asyncio timeouts in a plain RuntimeError. Do not
        # turn unrelated Docker failures into misleading tool responses.
        if not isinstance(exc, TimeoutError) and not re.fullmatch(
            r"Command timed out after \d+(?:\.\d+)? seconds", str(exc)
        ):
            raise
        return {
            "exitCode": 124,
            "stdout": "",
            "stderr": "Command transport timed out. Check running processes and partial changes before retrying.",
        }
    stderr = result.stderr or ""
    if result.return_code == 124:
        stderr += (
            f"\nExit 124 (possible timeout after {seconds}s). Check partial results. "
            "Use a shorter probe or increase timeoutMs up to 300000 for long commands."
        )
    return {"exitCode": result.return_code, "stdout": result.stdout or "", "stderr": stderr}
