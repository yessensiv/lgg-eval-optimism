import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from ml import run_cleanup


def fixture_tree(root):
    seed = root / "A/unet/seed_42"
    seed.mkdir(parents=True)
    complete = seed / "fold_0"
    complete.mkdir()
    (complete / "complete.json").write_text("complete fixture")
    for name in ("fold_0.lock", "fold_1.lock", "fold_2.lock", "other.lock"):
        (seed / name).write_text("lock fixture")
    for name in (".fold_0-abcdefgh", ".fold_1-abcdefgh", ".fold_2-abcdefgh", ".fold_3-abcdefgh"):
        (seed / name).mkdir()
        (seed / name / "best.pth").write_text("staged fixture")
    (seed / ".fold_2-abcdefgh/complete.json").touch()
    (seed / ".fold_3-abcdefgh/manual").mkdir()
    return seed


def snapshot(root):
    return {p.relative_to(root): (p.read_bytes(), p.stat().st_mtime_ns) for p in root.rglob("*")
            if p.is_file() and p.name != ".fold-startup.guard"}


def test_cleanup_removes_only_abandoned_runner_files(tmp_path, monkeypatch):
    seed = fixture_tree(tmp_path)
    before = snapshot(tmp_path)
    monkeypatch.setattr(run_cleanup, "_python_processes", lambda: [])
    assert set(run_cleanup.cleanup_stale_folds(tmp_path)) == {
        seed / "fold_1.lock", seed / ".fold_1-abcdefgh",
    }
    for name in ("fold_1.lock", ".fold_1-abcdefgh/best.pth"):
        del before[(seed / name).relative_to(tmp_path)]
    assert snapshot(tmp_path) == before
    assert run_cleanup.cleanup_stale_folds(tmp_path) == []


@pytest.mark.parametrize("active", [
    [sys.executable, "-u", "-m", "ml.run_protocols", "--preset", "paper_stage1"],
    [sys.executable, "-m", "ml.train"], [sys.executable, str(Path("ml") / "run_protocols.py")],
    [sys.executable, "-mml.run_protocols"], None,
])
def test_busy_or_inaccessible_process_table_preserves_every_file(tmp_path, monkeypatch, active):
    fixture_tree(tmp_path)
    before = snapshot(tmp_path)

    def processes():
        if active is None:
            raise subprocess.CalledProcessError(1, "process query")
        return [active]

    monkeypatch.setattr(run_cleanup, "_python_processes", processes)
    assert run_cleanup.cleanup_stale_folds(tmp_path) == []
    assert snapshot(tmp_path) == before


def test_os_locked_incomplete_fold_survives_even_with_empty_process_table(tmp_path, monkeypatch):
    from ml.provenance import exclusive_run

    seed = fixture_tree(tmp_path)
    before = snapshot(tmp_path)
    monkeypatch.setattr(run_cleanup, "_python_processes", lambda: [])
    with exclusive_run(seed / "fold_1.lock"):
        assert run_cleanup.cleanup_stale_folds(tmp_path) == []
    assert snapshot(tmp_path) == before


def test_windows_process_table_excludes_only_own_venv_launcher(monkeypatch):
    parent = os.getpid() + 1
    args = f'"{sys.executable}" -m ml.run_protocols'
    entries = [{"ProcessId": pid, "ParentProcessId": ppid, "CommandLine": args,
                "ExecutablePath": sys.executable}
               for pid, ppid in ((os.getpid(), parent), (parent, 0), (parent + 1, 0))]
    monkeypatch.setattr(subprocess, "check_output", lambda *a, **k: json.dumps(entries))
    processes = run_cleanup._windows_python_processes()
    assert len(processes) == 1 and run_cleanup._runner(processes[0])
    entries[-1]["CommandLine"] = None
    with pytest.raises(ValueError, match="inaccessible"):
        run_cleanup._windows_python_processes()
