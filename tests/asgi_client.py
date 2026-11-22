"""Socket-free wakeups for Windows asyncio when running genuine in-process ASGI tests."""

import asyncio
import selectors
import sys
import threading

from fastapi.testclient import TestClient


class _InMemorySelector(selectors.BaseSelector):
    """ASGI TestClient has no network descriptors. Only cross-thread wakeups are needed."""

    def __init__(self):
        self.wakeup = threading.Event()

    def select(self, timeout=None):
        self.wakeup.wait(timeout)
        self.wakeup.clear()
        return []

    def get_map(self):
        return {}

    def register(self, fileobj, events, data=None):
        raise OSError("An in-process ASGI test cannot register a file descriptor")

    def unregister(self, fileobj):
        raise KeyError(fileobj)


class _InProcessLoop(asyncio.SelectorEventLoop):
    def __init__(self):
        self._in_memory = _InMemorySelector()
        super().__init__(selector=self._in_memory)

    def _make_self_pipe(self):
        # CPython on Windows uses a loopback socket pair to wake even an in-process
        # event loop. Work Mode's local transport policy blocks that initialization.
        pass

    def _close_self_pipe(self):
        pass

    def _write_to_self(self):
        self._in_memory.wakeup.set()


def in_process_client(app):
    """Use FastAPI/Starlette's TestClient, with ordinary coroutine and worker scheduling."""
    options = {"loop_factory": _InProcessLoop} if sys.platform == "win32" else {}
    return TestClient(app, backend_options=options)
