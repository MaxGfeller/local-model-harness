"""Keep Harbor's agent implementations, cache only their Linux installers."""

from pathlib import Path

from harbor.agents.installed.mini_swe_agent import MiniSweAgent
from harbor.agents.installed.opencode import OpenCode
from harbor.agents.installed.pi import Pi

PACKAGES = Path(__file__).resolve().parents[2] / "bench-results/arena/packages"


class CachedInstall:
    package: str

    async def install(self, environment):
        # The archives are produced without a task workspace, host mount or key.
        # Unpack a separate copy into each fresh environment before the clock starts.
        target = "/installed-agent/package.tar.gz"
        await environment.upload_file(PACKAGES / f"{self.package}.tar.gz", target)
        result = await environment.exec(
            command="cd /installed-agent && tar -xzf package.tar.gz && rm package.tar.gz",
            user="root",
        )
        if result.return_code:
            raise RuntimeError("Could not unpack agent package")
        # Leave ~/.local/bin/env to the verifier's uv installer. Harbor's
        # mini adapter already puts ~/.local/bin on PATH when it is absent.
        if self.package == "mini":
            setup = (
                'mkdir -p "$HOME/.local/bin"; '
                'ln -s /installed-agent/bin/mini-swe-agent "$HOME/.local/bin/mini-swe-agent"; '
                '/installed-agent/bin/mini-swe-agent --help >/dev/null'
            )
        else:
            setup = (
                'mkdir -p "$HOME/.nvm"; '
                """echo 'export PATH="/installed-agent/bin:$PATH"' >> "$HOME/.nvm/nvm.sh"; """
                '. "$HOME/.nvm/nvm.sh"; '
                f"{self.package} --version"
            )
        await self.exec_as_agent(environment, command="set -e; " + setup)


class CachedPi(CachedInstall, Pi):
    package = "pi"


class CachedOpenCode(CachedInstall, OpenCode):
    package = "opencode"


class CachedMini(CachedInstall, MiniSweAgent):
    package = "mini"
