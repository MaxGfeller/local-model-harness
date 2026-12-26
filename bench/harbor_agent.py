"""Harbor owns the environment and verifier. The coding agent stays in TypeScript."""

import asyncio
import json
import math
import shlex
from pathlib import Path

from harbor.agents.base import BaseAgent
from harbor.environments.base import BaseEnvironment
from harbor.models.agent.context import AgentContext


class LocalHarness(BaseAgent):
    @staticmethod
    def name() -> str:
        return "local-model-harness"

    def version(self) -> str:
        return "0.1.0"

    async def setup(self, environment: BaseEnvironment) -> None:
        # No installation, credentials or host workspace inside the trial.
        pass

    async def run(
        self, instruction: str, environment: BaseEnvironment, context: AgentContext
    ) -> None:
        root = Path(__file__).resolve().parents[1]
        worker = await asyncio.create_subprocess_exec(
            "node", "--import", "tsx", "bench/worker.ts", cwd=root,
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE, limit=2**20,
        )
        assert worker.stdout and worker.stdin and worker.stderr
        try:
            worker.stdin.write((json.dumps({"instruction": instruction}) + "\n").encode())
            await worker.stdin.drain()
            async for line in worker.stdout:
                message = json.loads(line)
                if message["type"] == "finish":
                    stats = message["stats"]
                    context.n_input_tokens = stats["input"]
                    context.n_output_tokens = stats["output"]
                    context.n_cache_tokens = stats["cached"]
                    context.cost_usd = stats["usd"]
                    context.metadata = stats
                    (self.logs_dir / "metrics.json").write_text(json.dumps(message, indent=2))
                    if message.get("error"):
                        raise RuntimeError(message["error"])
                    return
                if message["type"] != "bash":
                    raise ValueError("Unexpected command from worker")
                # Never pass the command to a local subprocess or host shell.
                try:
                    result = await environment.exec(
                        "bash -c " + shlex.quote(message["command"]),
                        timeout_sec=math.ceil(message["timeoutMs"] / 1000),
                    )
                    response = {
                        "exitCode": result.return_code,
                        "stdout": result.stdout or "",
                        "stderr": result.stderr or "",
                    }
                except TimeoutError:
                    response = {"exitCode": 124, "stdout": "", "stderr": "Command timed out"}
                worker.stdin.write((json.dumps(response) + "\n").encode())
                await worker.stdin.drain()
            raise RuntimeError("Worker stopped: " + (await worker.stderr.read()).decode()[-500:])
        finally:
            worker.stdin.close()
            if worker.returncode is None:
                worker.kill()
            await worker.wait()
