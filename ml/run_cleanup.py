"""Recover abandoned fold staging files before scheduling work; fail closed on ambiguity."""

import json
import os
import re
import shlex
import shutil
import stat
import subprocess
import sys
from pathlib import Path

from ml.provenance import exclusive_run
from ml.splits import PROTOCOLS
from ml.training_config import MODELS


def _windows_python_processes():
    # Use the OS process table, not a PID recorded in a possibly stale fold lock.
    script = r"""
    $ErrorActionPreference = 'Stop'
    [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()
    $processes = @(Get-CimInstance Win32_Process |
      Where-Object { $_.Name -match '^(python(w)?([0-9.]*)?|py)\.exe$' } |
      Select-Object ProcessId,ParentProcessId,CommandLine,ExecutablePath)
    ConvertTo-Json -InputObject $processes -Compress
    """
    raw = subprocess.check_output(["powershell.exe", "-NoProfile", "-NonInteractive",
                                   "-Command", script], stderr=subprocess.DEVNULL,
                                  encoding="utf-8-sig", timeout=20)
    entries = json.loads(raw)
    if any(not p["CommandLine"] for p in entries):
        raise ValueError("A Python command line is inaccessible")
    own = next(p for p in entries if p["ProcessId"] == os.getpid())
    # Windows venv python.exe waits for its child Python with the same arguments.
    # Exempt just our launcher, never another interpreter or a sibling worker.
    parents = [p for p in entries if p["ProcessId"] == own["ParentProcessId"]
               and p["ExecutablePath"] and Path(p["ExecutablePath"]) == Path(sys.executable)
               and shlex.split(p["CommandLine"], posix=False)[1:]
               == shlex.split(own["CommandLine"], posix=False)[1:]]
    ignored = {os.getpid(), *(p["ProcessId"] for p in parents)}
    return [shlex.split(p["CommandLine"], posix=False) for p in entries
            if p["ProcessId"] not in ignored]


def _python_processes():
    if os.name == "nt":
        return _windows_python_processes()
    if sys.platform.startswith("linux"):
        commands = []
        for directory in Path("/proc").iterdir():
            if directory.name.isdecimal() and int(directory.name) != os.getpid():
                try:
                    args = (directory / "cmdline").read_bytes().split(b"\0")
                except FileNotFoundError:  # A process ended between enumeration and lookup.
                    continue
                commands.append([os.fsdecode(arg) for arg in args if arg])
        return commands
    raw = subprocess.check_output(["ps", "-axww", "-o", "pid=,command="], text=True, timeout=20)
    return [shlex.split(line.split(None, 1)[1]) for line in raw.splitlines()
            if int(line.split(None, 1)[0]) != os.getpid()]


def _runner(args):
    args = [word.strip('"') for word in args]
    if not args or not re.fullmatch(r"(python(w)?[\d.]*|py)(\.exe)?",
                                     Path(args[0]).name.lower()):
        return False
    for i, word in enumerate(args[1:], start=1):
        if word == "-c":
            # Inline Python can invoke the scheduler without using -m.
            return any("run_protocols" in arg for arg in args[i + 1:i + 2])
        if word == "-m":
            return args[i + 1:i + 2] in (["ml.run_protocols"], ["ml.train"])
        if word in ("-mml.run_protocols", "-mml.train"):
            return True
        if Path(word).name in ("run_protocols.py", "train.py"):
            return True
    return False


def _no_other_runner():
    try:
        return not any(_runner(args) for args in _python_processes())
    except (OSError, ValueError, StopIteration, subprocess.SubprocessError):
        return False


def _linked(path):
    return path.is_symlink() or bool(getattr(path.lstat(), "st_file_attributes", 0)
                                     & stat.FILE_ATTRIBUTE_REPARSE_POINT)


def _has_marker(directory):
    try:
        (directory / "complete.json").lstat()
    except (FileNotFoundError, NotADirectoryError):
        return False
    except OSError:
        return True  # Inaccessible markers also protect the family.
    return True


def _seed_dirs(root):
    for protocol in PROTOCOLS:
        for model in MODELS:
            directory = root / protocol / model
            if not directory.is_dir() or _linked(directory.parent) or _linked(directory):
                continue
            for seed in directory.glob("seed_*"):
                if re.fullmatch(r"seed_\d+", seed.name) and seed.is_dir() and not _linked(seed):
                    yield seed


def _remove_abandoned(seed):
    families = {}
    for path in seed.iterdir():
        match = re.fullmatch(r"(fold_\d+)\.lock|\.(fold_\d+)-[a-z0-9_]{8}", path.name)
        if match:
            families.setdefault(match[1] or match[2], []).append(path)
    for name, paths in families.items():
        fold = seed / name
        if (fold.is_symlink() or (fold.exists() and _linked(fold)) or _has_marker(fold)
                or any(_linked(p) or (p.is_dir() and _has_marker(p)) for p in paths)):
            continue
        lock = seed / (name + ".lock")
        if lock.exists():
            if not lock.is_file():
                continue
            try:
                with exclusive_run(lock):
                    pass
            except (OSError, RuntimeError):
                continue
        for path in paths:
            if path == lock:
                path.unlink()
            elif path.is_dir() and path.resolve().parent == seed.resolve():
                # Runner stages are flat. Preserve unfamiliar or linked trees.
                if any(p.suffix == ".lock" or _linked(p) or not p.is_file()
                       for p in path.iterdir()):
                    continue
                shutil.rmtree(path)
            else:
                continue
            yield path


def cleanup_stale_folds(root):
    """Called only at runner startup. The persistent gate serializes simultaneous startups."""
    root = Path(root)
    if not root.is_dir() or _linked(root):
        return []
    with exclusive_run(root / ".fold-startup.guard", wait=True):
        if not _no_other_runner():
            return []
        return [path for seed in _seed_dirs(root) for path in _remove_abandoned(seed)]
