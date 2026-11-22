"""Install dashboard dependencies under .venv and link them into the Next.js app."""

import os
import shutil
import subprocess
import sys
from pathlib import Path


def main():
    root = Path(__file__).resolve().parents[1]
    venv = root / ".venv"
    if Path(sys.prefix).resolve() != venv.resolve():
        raise SystemExit("Run with the Python interpreter from this repository's .venv.")
    app = root / "frontend"
    target = venv / "frontend-node"
    target.mkdir(exist_ok=True)
    installed = target / "node_modules"
    link = app / "node_modules"
    if os.path.lexists(link) and link.resolve() != installed.resolve():
        raise SystemExit("frontend/node_modules already exists outside the designated .venv target.")
    shutil.copyfile(app / "package.json", target / "package.json")
    lock = app / "package-lock.json"
    if lock.is_file():
        shutil.copyfile(lock, target / lock.name)
    cache = venv / "npm-cache"
    cache.mkdir(exist_ok=True)
    tmp = venv / "npm-temp"
    tmp.mkdir(exist_ok=True)
    env = {name: os.environ[name] for name in (
        "PATH", "PATHEXT", "SystemRoot", "SystemDrive", "ComSpec", "LANG", "LC_ALL"
    ) if name in os.environ}
    home = venv / "frontend-home"
    home.mkdir(exist_ok=True)
    for scope in ("user", "global"):
        config = venv / f"frontend-{scope}.npmrc"
        if not config.exists():
            config.write_text("", encoding="utf-8")
        env[f"NPM_CONFIG_{scope.upper()}CONFIG"] = str(config)
    env.update(
        NPM_CONFIG_CACHE=str(cache), NPM_CONFIG_UPDATE_NOTIFIER="false",
        NEXT_TELEMETRY_DISABLED="1", TMP=str(tmp), TEMP=str(tmp), TMPDIR=str(tmp),
        HOME=str(home), USERPROFILE=str(home), APPDATA=str(home), LOCALAPPDATA=str(home),
    )
    npm = "npm.cmd" if os.name == "nt" else "npm"
    subprocess.run(
        [npm, "install", "--no-audit", "--no-fund", "--fetch-retries=1",
         "--fetch-retry-mintimeout=1000", "--fetch-retry-maxtimeout=2000",
         "--fetch-timeout=15000", "--registry=https://registry.npmjs.org"],
        cwd=target, env=env, check=True,
    )
    if not installed.is_dir():
        raise SystemExit("npm exited without installing the dashboard dependencies.")
    if not os.path.lexists(link):
        if os.name == "nt":
            subprocess.run(["cmd.exe", "/d", "/c", "mklink", "/J", str(link), str(installed)],
                           cwd=app, check=True)
        else:
            link.symlink_to(installed, target_is_directory=True)
    shutil.copyfile(target / lock.name, lock)
    print("Frontend dependencies installed in .venv/frontend-node.")


if __name__ == "__main__":
    main()
