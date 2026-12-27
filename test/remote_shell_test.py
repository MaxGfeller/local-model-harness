import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock

from bench.remote_shell import run_command


class RemoteShellTest(unittest.IsolatedAsyncioTestCase):
    async def test_timeout_keeps_output_and_allows_next_command(self):
        env = AsyncMock()
        env.exec.side_effect = [
            SimpleNamespace(return_code=124, stdout="progress", stderr="warning"),
            SimpleNamespace(return_code=0, stdout="done", stderr=None),
        ]
        result = await run_command(env, "echo 'quoted'; sleep 10", 1001)
        self.assertEqual(result["stdout"], "progress")
        self.assertIn("warning", result["stderr"])
        self.assertIn("timeoutMs", result["stderr"])
        self.assertIn('timeout -k 3 2 "$@"', env.exec.call_args.args[0])
        self.assertEqual(env.exec.call_args.kwargs["timeout_sec"], 7)
        self.assertEqual((await run_command(env, "true", 1000))["exitCode"], 0)

    async def test_transport_errors(self):
        env = AsyncMock()
        for error in [TimeoutError(), RuntimeError("Command timed out after 60 seconds")]:
            env.exec.side_effect = error
            result = await run_command(env, "true", 60000)
            self.assertEqual(result["exitCode"], 124)
            self.assertIn("running processes", result["stderr"])
        env.exec.side_effect = RuntimeError("Docker disconnected")
        with self.assertRaisesRegex(RuntimeError, "Docker disconnected"):
            await run_command(env, "true", 60000)
