from importlib.metadata import version

import pytest

from ml.lock_environment import portable_freeze


def test_freeze_preserves_pins_and_removes_machine_local_wheel_paths():
    local = "packaging @ file:///work/wheels/packaging.whl#sha256=example"
    ordinary = "example==1.2+cu130"
    assert portable_freeze(ordinary + "\n" + local) == (
        f"{ordinary}\npackaging=={version('packaging')}\n"
    )


def test_local_source_cannot_silently_become_an_unrelated_version():
    with pytest.raises(ValueError, match="local source"):
        portable_freeze("example @ file:///development/project")
