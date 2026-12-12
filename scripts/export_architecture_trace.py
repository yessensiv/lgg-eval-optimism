"""Trace the real CPU forward passes without training or fetching encoder weights.

python -B scripts/export_architecture_trace.py --project-root C:\\Projects\\lgg-eval-optimism
Only ml/models from that checkout and the existing frontend manifest are inputs.
"""
import argparse
import hashlib
import importlib.util
import json
import re
import sys
from contextlib import contextmanager
from importlib.metadata import version
from pathlib import Path
from tempfile import NamedTemporaryFile

sys.dont_write_bytecode = True

import torch
from torch.nn import functional as F
from torch.overrides import TorchFunctionMode

FRONTEND = Path(__file__).resolve().parents[1] / "frontend"
STUDY = FRONTEND / "public" / "study"
MANIFEST = STUDY / "model-parameters.json"
OUTPUT = STUDY / "architecture-trace.json"
NAMES = ("unet", "attention_unet", "resnet_unet")
INPUT = (1, 3, 256, 256)
EXPECTED = dict(zip(NAMES, (4_074_313, 4_123_817, 22_896_417)))


def require(ok, msg):
    # These checks remain mandatory under python -O.
    if not ok:
        raise ValueError(msg)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


@contextmanager
def model_package(root):
    directory = root.resolve() / "ml" / "models"
    require(directory.resolve() == directory, "Unexpected linked model directory")
    files = [directory / (name + ".py") for name in ("__init__", *NAMES)]
    for path in files:
        require(path.is_file() and path.resolve() == path, f"Missing or linked model file: {path}")
    hashes = {path.name: sha(path) for path in files}
    # No sys.path entry for either checkout. Resolve relative imports only here.
    key = "_lgg_readonly_models"
    spec = importlib.util.spec_from_file_location(key, files[0], submodule_search_locations=[str(directory)])
    package = importlib.util.module_from_spec(spec)
    sys.modules[key] = package
    try:
        spec.loader.exec_module(package)
        require(set(package.MODEL_NAMES) == set(NAMES), "Unexpected model registry")
        for name in NAMES:
            module = sys.modules[key + "." + name]
            require(Path(module.__file__).resolve() == directory / (name + ".py"), "Foreign model import")
        yield package, hashes
        require(hashes == {path.name: sha(path) for path in files}, "Model code changed during export")
    finally:
        for name in list(sys.modules):
            if name == key or name.startswith(key + "."):
                sys.modules.pop(name)


class Operations(TorchFunctionMode):
    """Keep actual tensor references for the functional edges between modules."""
    def __init__(self):
        self.resizes = []
        self.joins = []

    def __torch_function__(self, func, types, args=(), kwargs=None):
        kwargs = kwargs or {}
        output = func(*args, **kwargs)
        if func is F.interpolate:
            require(kwargs.get("mode") == "nearest", "Unexpected interpolation")
            self.resizes.append((args[0], output))
        if func is torch.cat:
            require(kwargs.get("dim") == 1 and len(args[0]) == 2, "Expected channel concatenation")
            self.joins.append((*args[0], output))
        return output


def shape(tensor):
    require(tensor.ndim == 4 and tensor.shape[0] == 1 and min(tensor.shape) > 0, "Invalid tensor")
    return list(tensor.shape[1:])


def trace(model, name, record):
    residual = name == "resnet_unet"
    gated = name == "attention_unet"
    enc = ["stem", "layer1", "layer2", "layer3", "layer4"] if residual else [
        f"encoder.{i}" for i in range(len(model.encoder))]
    count = len(model.decoder)
    require(len(enc) == 5 and count == (5 if residual else 4), name + ": unexpected depth")
    require(getattr(model, "encoder_provider", None) == record["encoderProvider"], name + ": encoder provider")
    modules = dict(model.named_modules())
    dec = [f"decoder.{i}" for i in range(count)]
    paths = [*enc, "pool", "head", *dec]
    for path in dec:
        paths.extend([path + ".project", path + ".fuse"])
        if gated:
            paths.append(path + ".gate")
    calls = {path: [] for path in paths}
    handles = []
    ops = Operations()
    source = torch.zeros(INPUT, dtype=torch.float32)
    try:
        for path in paths:
            handles.append(modules[path].register_forward_hook(
                lambda module, args, out, key=path: calls[key].append((args, out))))
        with torch.inference_mode(), ops:
            result = model.eval()(source)
    finally:
        for handle in handles:
            handle.remove()
    require(shape(result) == [1, *INPUT[2:]] and torch.isfinite(result).all().item(), name + ": output")
    require(len(ops.resizes) == len(ops.joins) == count, name + ": missing decoder operations")
    require(len(calls["pool"]) == (1 if residual else count), name + ": pooling count")
    require(all(len(values) == 1 for k, values in calls.items() if k != "pool"), "Unexpected block reuse")

    stages = []
    skips = []
    owned = set()

    def stage(key, role, inputs, output, path=None, **extra):
        params = list(modules[path].parameters()) if path else []
        ids = {id(p) for p in params}
        require(not owned.intersection(ids), name + ": duplicate parameters at " + key)
        owned.update(ids)
        stages.append(dict(id=key, role=role, inputs=[dict(source=k, shape=shape(t)) for k, t in inputs],
                           output=shape(output), parameters=sum(p.numel() for p in params),
                           module=path, **extra))
        return key, output

    current = stage("I", "input", [("MRI", source)], source)
    features = [current]
    pools = iter(calls["pool"])
    for i, path in enumerate(enc):
        (arg,), out = calls[path][0]
        pooled = i == 1 if residual else i > 0
        if pooled:
            (before,), after = next(pools)
            require(current[1] is before and arg is after, path + ": invalid pool edge")
            require([v * 2 for v in shape(after)[1:]] == shape(before)[1:], path + ": wrong pool size")
        else:
            require(arg is current[1], path + ": unexpected encoder input")
        bottom = i == len(enc) - 1
        current = stage("B" if bottom else f"E{i+1}", "bottleneck" if bottom else "encoder",
                        [current], out, path, **({"pooled": shape(arg)} if pooled else {}))
        features.append(current)

    for i, path in enumerate(dec):
        n = i + 1
        (x, skip), y = calls[path][0]
        origin = features[-2-i]
        require(x is current[1] and skip is origin[1], path + ": wrong skip source or decoder chain")
        (arg,), projection = calls[path + ".project"][0]
        incoming, up = ops.resizes[i]
        require(x is arg and incoming is projection and shape(up)[1:] == shape(skip)[1:], path + ": resize")
        up_node = stage(f"U{n}", "upsample", [current], up, path + ".project", projected=shape(projection))
        branch = stage(f"S{n}", "skip", [origin], skip)
        if gated:
            (a, b), gated_skip = calls[path + ".gate"][0]
            require(a is skip and b is up and shape(gated_skip) == shape(skip), path + ": gate inputs")
            branch = stage(f"G{n}", "gate", [branch, up_node], gated_skip, path + ".gate")
        first, second, merged = ops.joins[i]
        (fuse_in,), fuse_out = calls[path + ".fuse"][0]
        require(first is up and second is branch[1] and fuse_in is merged and fuse_out is y, path + ": fusion")
        require(merged.shape[1] == first.shape[1] + second.shape[1] and
                shape(y)[1:] == shape(skip)[1:], path + ": concatenation shape")
        block_params = sum(p.numel() for p in modules[path].parameters())
        current = stage(f"D{n}", "decoder", [up_node, branch], y, path + ".fuse",
                        merged=shape(merged), blockParameters=block_params)
        skips.append(dict(source=origin[0], skip=f"S{n}", gate=f"G{n}" if gated else None, target=current[0]))
    (arg,), logits = calls["head"][0]
    require(arg is current[1] and logits is result, name + ": wrong mask head")
    stage("O", "output", [current], logits, "head")
    require(owned == {id(p) for p in model.parameters()}, name + ": unassigned weights")
    trainable = sum(p.numel() for p in model.parameters() if p.requires_grad)
    total = sum(p.numel() for p in model.parameters())
    return dict(stages=stages, skips=skips, total=total, trainable=trainable,
                seed=record["seeds"][0], encoderWeightsUsed=record["encoderWeightsUsed"])


def validate(name, data, record):
    stages = data["stages"]
    lookup = {s["id"]: s for s in stages}
    residual = name == "resnet_unet"
    gated = name == "attention_unet"
    depth = 5 if residual else 4
    expected = ["I", "E1", "E2", "E3", "E4", "B"]
    for i in range(1, depth + 1):
        expected.extend([f"U{i}", f"S{i}", *([f"G{i}"] if gated else []), f"D{i}"])
    require([s["id"] for s in stages] == [*expected, "O"], name + ": stage order")
    require(lookup["I"]["output"] == list(INPUT[1:]) and lookup["O"]["output"] == [1, *INPUT[2:]],
            name + ": input/output dimensions")
    seen = {"MRI": list(INPUT[1:])}
    for s in stages:
        for item in s["inputs"]:
            require(seen.get(item["source"]) == item["shape"], name + ": edge shape " + s["id"])
        require(len(s["output"]) == 3 and all(type(v) is int and v > 0 for v in s["output"]), "Bad output")
        require(type(s["parameters"]) is int and s["parameters"] >= 0, "Bad count")
        seen[s["id"]] = s["output"]
    require(len(data["skips"]) == depth, name + ": skip count")
    for i, edge in enumerate(data["skips"], 1):
        origin = f"E{5-i}" if i < 5 else "I"
        target, up, skip = (lookup[f"{key}{i}"] for key in "DUS")
        gate = lookup.get(f"G{i}")
        require(edge == dict(source=origin, skip=skip["id"], gate=gate["id"] if gated else None,
                             target=target["id"]), name + ": skip mapping")
        require(skip["inputs"] == [{"source": origin, "shape": skip["output"]}] and
                skip["output"][1:] == up["output"][1:], name + ": skip dimensions")
        require(target["blockParameters"] == target["parameters"] + up["parameters"] +
                (gate["parameters"] if gated else 0), name + ": decoder block total")
        require(target["merged"] == [up["output"][0]+skip["output"][0], *up["output"][1:]],
                name + ": merged dimensions")
    total = sum(s["parameters"] for s in stages)
    counts = [total, data["total"], data["trainable"], record["total"], record["trainable"], record["expectedTotal"]]
    require(record["matchesExpected"] is True and all(type(v) is int and v == EXPECTED[name] for v in counts),
            f"{name}: parameter mismatch {counts}, expected {EXPECTED[name]}")
    return data


def export(root):
    manifest = json.loads(MANIFEST.read_bytes())
    require(set(manifest["models"]) == set(NAMES) and re.fullmatch("[a-f0-9]{64}", manifest["reportSha256"]),
            "Unknown model manifest")
    require(manifest["report"].startswith("draft_") or manifest["report"] == "report_final", "Unknown report")
    packages = {name: version(name) for name in manifest["packages"]}
    require(packages == manifest["packages"], f"Runtime differs from model manifest: {packages}")
    traces = {}
    with model_package(root) as (package, source_hashes):
        for name in NAMES:
            record = manifest["models"][name]
            seeds = record["seeds"]
            require(len(seeds) == 1 and type(seeds[0]) is int and seeds[0] >= 0 and record["verifiedRunLogs"] > 0,
                    name + ": missing observed seed or logs")
            require(type(record["baseChannels"]) is int and record["baseChannels"] > 0, "Decoder width")
            if name == "resnet_unet":
                require("imagenet" in (record["encoderWeightsUsed"] or "").lower(), "Unknown encoder provenance")
            else:
                require(record["encoderWeightsUsed"] is None, "Unexpected pretrained encoder")
            # Only tensor topology is traced. Fetching pretrained weights is unnecessary.
            with torch.random.fork_rng(devices=[]):
                torch.random.default_generator.manual_seed(seeds[0])
                model = package.build_model(name, base_channels=record["baseChannels"], encoder_weights=None)
                traces[name] = validate(name, trace(model, name, record), record)
                del model
    return dict(report=manifest["report"], reportSha256=manifest["reportSha256"],
                state="draft" if manifest["report"].startswith("draft_") else "published",
                modelCodeGitHash=manifest["modelCodeGitHash"], sourceSha256=source_hashes,
                manifestSha256=sha(MANIFEST), packages=packages, input=list(INPUT), models=traces)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project-root", type=Path, required=True)
    root = parser.parse_args().project_root.resolve()
    require(OUTPUT.resolve().is_relative_to(FRONTEND.resolve()) and not OUTPUT.resolve().is_relative_to(root)
            and OUTPUT.parent.resolve() == STUDY, "Output must remain in the frontend worktree")
    result = export(root)
    with NamedTemporaryFile(dir=STUDY, delete=False) as tmp:
        path = Path(tmp.name)
    try:
        path.write_bytes((json.dumps(result, indent=2) + "\n").encode())
        require(json.loads(path.read_bytes()) == result, "Trace round trip")
        path.replace(OUTPUT)
    finally:
        path.unlink(missing_ok=True)
    for name, data in result["models"].items():
        print(f"{name}: {len(data['stages'])} stages, {len(data['skips'])} skips, "
              f"{data['total']:,} parameters = manifest, every parameter owned once")
    print("Trace SHA-256:", sha(OUTPUT))


if __name__ == "__main__":
    main()
