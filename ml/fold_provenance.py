"""Authenticate older CV archives against Git snapshots and their original run signature."""

import hashlib
import io
import re
import subprocess
from functools import lru_cache

from ml.provenance import ROOT

ENV_PACKAGES = ("torch", "torchvision", "numpy", "Pillow", "pandas", "albumentations")
OPTIONAL_ENCODER_PACKAGE = "segmentation-models-pytorch"
# This pair refers solely to the publisher change that added digests to complete.json.
# A subsequent edit to either the runner or any active scientific source closes this exception.
PUBLISHER_UPGRADE = (
    "58bf9b19eb89522f01937a335cce2e800b6158510d028dac952fa740a1ca2dd9",
    "f70ebc1029cb23bad2a16adb80012f6eed2f9218cf44812bde9be9901f21677c",
)


def _git(*args, data=None):
    return subprocess.check_output(["git", *args], cwd=ROOT, input=data, stderr=subprocess.DEVNULL)


def _lf(source):
    return source.replace(b"\r\n", b"\n")


@lru_cache(maxsize=16)
def _snapshot(revision):
    from ml.run_protocols import TRAINING_SOURCES

    wanted = {f"ml/{name}" for name in TRAINING_SOURCES}
    files = []
    for line in _git("ls-tree", "-r", revision, "--", "ml").decode().splitlines():
        header, path = line.split("\t", 1)
        if path in wanted or (path.startswith("ml/models/") and path.endswith(".py")):
            files.append((path, header.split()[2]))
    if not wanted.issubset(path for path, _ in files):
        return {}
    ids = "".join(f"{blob}\n" for _, blob in files).encode()
    stream = io.BytesIO(_git("cat-file", "--batch", data=ids))
    snapshot = {}
    for name, blob in files:
        ref, kind, size = stream.readline().decode().split()
        if ref != blob or kind != "blob":
            raise ValueError("Git returned an unexpected training source")
        snapshot[name] = stream.read(int(size))
        stream.read(1)
    return snapshot


@lru_cache(maxsize=12)
def historical_sources(git_hash, dirty):
    """Candidate source hashes. The original signed run determines which, if any, matches.

    A dirty fit can predate the commit that captured its code. Also try the local
    checkout's mixed line endings, since older source hashes included exact bytes.
    """
    from ml.run_protocols import _digest_json

    if not isinstance(git_hash, str) or not re.fullmatch(r"[0-9a-f]{40,64}", git_hash):
        return ()
    try:
        revisions = [git_hash]
        if dirty:
            future = _git("rev-list", "--reverse", "--ancestry-path", f"{git_hash}..HEAD", "--", "ml")
            revisions.extend(future.decode().split())
        hashes = {}
        for revision in revisions:
            snapshot = _snapshot(revision)
            if not snapshot:
                continue
            for ending in ("lf", "crlf", "checkout"):
                pairs = []
                for name, original in sorted(snapshot.items()):
                    use_crlf = ending == "crlf" or (
                        ending == "checkout" and (ROOT / name).is_file()
                        and b"\r\n" in (ROOT / name).read_bytes()
                    )
                    source = _lf(original)
                    if use_crlf:
                        source = source.replace(b"\n", b"\r\n")
                    pairs.append((name, hashlib.sha256(source).hexdigest()))
                hashes.setdefault(_digest_json(pairs), snapshot)
        return tuple(hashes.items())
    except (FileNotFoundError, subprocess.CalledProcessError):
        return ()


def same_training_sources(snapshot, model):
    """Compare the actual active model/training implementation before reusing an old fit."""
    unused = {"unet": {"attention_unet", "resnet_unet"}, "attention_unet": {"resnet_unet"},
              "resnet_unet": {"attention_unet"}}[model]
    for name, archived in snapshot.items():
        relative = ROOT / name
        if name.startswith("ml/models/") and relative.stem in unused:
            continue
        if not relative.is_file():
            return False
        old, new = _lf(archived), _lf(relative.read_bytes())
        if old == new:
            continue
        if name == "ml/run_protocols.py":
            pair = (hashlib.sha256(old).hexdigest(), hashlib.sha256(new).hexdigest())
            if pair == PUBLISHER_UPGRADE:
                continue
        return False
    return True
