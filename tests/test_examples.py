"""The example workspaces load and sample, and hold the same program as their .scenic files."""

import json
import time
from pathlib import Path

import pytest

from scenic_scope.server import AppState

ROOT = Path(__file__).parent.parent
WORKSPACES = sorted((ROOT / "examples").glob("*.dmp.json"))


def test_there_are_example_workspaces():
    assert len(WORKSPACES) >= 4


@pytest.mark.parametrize("path", WORKSPACES, ids=lambda p: p.name)
def test_example_workspace_loads(path):
    data = json.loads(path.read_text())
    program = ROOT / data["program"]["path"]
    assert data["program"]["source"] == program.read_text(), (
        f"{path.name} holds a different copy of {program.name}"
    )
    state = AppState()
    state.load_workspace(data)  # what Load... and `scenic-scope serve <workspace>.json` do
    while state.job.running:
        time.sleep(0.05)
    assert state.job.error is None
    assert state.session.n == data["n"]
    assert state.workspace["views"] == data["views"]  # nothing had to be detected or rewritten
