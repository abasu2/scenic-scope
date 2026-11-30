"""The examples load and sample.

A workspace (.dmp.json) must hold the same program as its .scenic file. A program
that defines its views in the source (`param view_<name> = ...`) must sample on its
own, with the app detecting each view's values or bins.
"""

import json
import time
from pathlib import Path

import pytest

from scenic_scope.server import AppState

ROOT = Path(__file__).parent.parent
EXAMPLES = ROOT / "examples"
WORKSPACES = sorted(EXAMPLES.glob("*.dmp.json"))

# The views each example defines in its source, in program order.
SOURCE_VIEWS = {
    "crosswalk.scenic": ["situation", "outcome", "hidden", "speed"],
    "pedestrian_rare.scenic": ["outcome"],
    "pedestrian_views.scenic": ["brake", "d"],
    "time_to_reach.scenic": ["time_to_reach", "gap", "speed"],
}


def wait(state: AppState, timeout: float = 120) -> None:
    end = time.monotonic() + timeout
    while state.job is not None and state.job.running:
        assert time.monotonic() < end, "job didn't finish"
        time.sleep(0.05)


def test_there_are_example_workspaces():
    assert WORKSPACES


@pytest.mark.parametrize("path", WORKSPACES, ids=lambda p: p.name)
def test_example_workspace_loads(path):
    data = json.loads(path.read_text())
    program = ROOT / data["program"]["path"]
    assert data["program"]["source"] == program.read_text(), (
        f"{path.name} holds a different copy of {program.name}"
    )
    state = AppState()
    state.load_workspace(data)  # what Load... and `scenic-scope serve <workspace>.json` do
    wait(state)
    assert state.job.error is None
    assert state.session.n == data["n"]
    assert state.workspace["views"] == data["views"]  # nothing had to be detected or rewritten


def test_source_view_examples_are_listed():
    """Every example with views in its source is checked below."""
    defined = {p.name for p in EXAMPLES.glob("*.scenic") if "param view_" in p.read_text()}
    assert defined == set(SOURCE_VIEWS)


@pytest.mark.parametrize("name", sorted(SOURCE_VIEWS))
def test_source_view_example_samples(name):
    state = AppState()
    state.open_program(EXAMPLES / name)  # what Open... and `scenic-scope serve <program>.scenic` do
    views = state.workspace["views"]
    assert [v["name"] for v in views] == SOURCE_VIEWS[name]
    assert all(v["source"] for v in views)

    state.start_sample(500)
    wait(state)
    assert state.job.error is None
    assert state.session.n == 500
    for v in state.workspace["views"]:
        assert v.get("values") or v.get("bins"), f"no values or bins detected for {v['name']}"
