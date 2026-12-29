"""Harbor owns the environment and verifier. The coding agent stays in TypeScript."""

import asyncio
import json
import os
from pathlib import Path

from bench.local_snapshot import capture_workspace, restore_workspace
from bench.remote_shell import run_command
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
        env = os.environ.copy()
        if env.pop("HARNESS_LOCAL_TRACE", "") == "1":
            # Each concurrent trial has its own private host log directory.
            env["HARNESS_ARENA_TRACE"] = str(self.logs_dir.resolve() / "actions.events")
        if env.get("HARNESS_LOCAL_STUDY") == "capture":
            env["HARNESS_SAVE_SESSION"] = str(self.logs_dir.resolve() / "session.json")
        elif env.get("HARNESS_LOCAL_STUDY"):
            source = Path(env["HARNESS_LOCAL_SOURCE"])
            session = await restore_workspace(environment, self.logs_dir, source, instruction)
            env["HARNESS_REPLAY_SESSION"] = str(session)
        worker = await asyncio.create_subprocess_exec(
            "node", "--import", "tsx", "bench/worker.ts", cwd=root, env=env,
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
                    if env.get("HARNESS_LOCAL_STUDY") == "capture":
                        await capture_workspace(environment, self.logs_dir)
                    return
                if message["type"] != "bash":
                    raise ValueError("Unexpected command from worker")
                # Never pass the command to a local subprocess or host shell.
                response = await run_command(environment, message["command"], message["timeoutMs"])
                worker.stdin.write((json.dumps(response) + "\n").encode())
                await worker.stdin.drain()
            raise RuntimeError("Worker stopped: " + (await worker.stderr.read()).decode()[-500:])
        finally:
            worker.stdin.close()
            if worker.returncode is None:
                worker.kill()
            await worker.wait()
