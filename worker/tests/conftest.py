# SPDX-License-Identifier: AGPL-3.0-or-later
"""Fixtures of every test of the worker."""

import os
import subprocess
import sys
from collections.abc import Iterator
from types import SimpleNamespace

import pytest

from clearfea_worker.prep import child

from .warm_children import Template


@pytest.fixture(scope="session", autouse=True)
def warm_children() -> Iterator[Template | None]:
    """The engine's child processes forked from one process that has their libraries loaded
    (`warm_children.py`), for every test that does not ask for ``cold_children``. The engine corpus
    tier's run of all the cases (``CLEARFEA_IMPORT_ALL=1``) starts each as the worker does."""
    cold = ("CLEARFEA_COLD_CHILDREN", "CLEARFEA_IMPORT_ALL")
    if any(os.environ.get(name) == "1" for name in cold) or sys.platform != "linux":
        yield None
        return
    template = Template()
    warm = SimpleNamespace(
        Popen=template.popen,
        PIPE=subprocess.PIPE,
        DEVNULL=subprocess.DEVNULL,
    )
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(child, "subprocess", warm)
        yield template
    template.close()


@pytest.fixture
def cold_children(monkeypatch: pytest.MonkeyPatch) -> None:
    """Each child process the test's own body starts, started as the worker starts it: a Python
    of its own that loads everything afresh. A fixture of the whole file has run before."""
    monkeypatch.setattr(child, "subprocess", subprocess)
