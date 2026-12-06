# scenic-scope

scenic-scope is a direct manipulation programming tool for [Scenic](https://scenic-lang.org/) designed to help Scenic
programmers get the distribution they want from a Scenic program.

Given a Scenic program whose distribution you want to edit, scenic-scope asks you to define a view: a function over 
variables in a Scenic program (e.g. the distance between two cars). 

scenic-scope shows you a visualization of the distribution of your view, and allows you to edit the distribution in 
a GUI. Once you're done editing, your edits to the distribution of the view can be translated into edits of your
original Scenic program.

## Setup

You need:
- Python 3.11 or newer. Check with `python3 --version`.
- Node.js 22.12 or newer, with npm. Check with `node --version`.

1. Clone this repository and enter it.
   ```sh
   git clone https://github.com/abasu2/scenic-scope
   cd scenic-scope
   ```

2. Create a virtual environment and install scenic-scope into it. This also installs Scenic 3.1.1.
   ```sh
   python3 -m venv .venv
   .venv/bin/pip install -e .
   ```

3. Build the web frontend.
   ```sh
   npm --prefix web install
   npm --prefix web run build
   ```

4. Check the install by opening an example program.
   ```sh
   .venv/bin/scenic-scope serve examples/pedestrian.scenic --open
   ```
   The app opens at http://127.0.0.1:8765/ by default. Use Ctrl+C to stop the server.

5. (Optional) Get the maps for driving programs. Scenic's pip package doesn't include them, so programs that use
   Scenic's driving domain need a copy of the Scenic source at the same version. Clone it next to this repository and
   open one of its examples in 2D mode:
   ```sh
   git clone --depth 1 --branch v3.1.1 https://github.com/BerkeleyLearnVerify/Scenic ../Scenic
   .venv/bin/scenic-scope serve ../Scenic/examples/driving/badlyParkedCarPullingIn.scenic --mode2D
   ```

## Usage

Start the app on a Scenic program, then open http://127.0.0.1:8765 (or add `--open` to have it opened for you):

```sh
.venv/bin/scenic-scope serve examples/pedestrian.scenic
```

Your program appears in the editor on the left. From there:

1. **Define a view**: a function of the scene whose distribution you want to change (see
   [defining views](#defining-views)).
2. **Click Sample.** scenic-scope samples scenes from your program and plots the distribution of your view.
3. **Drag the bars** to the distribution you want. Dragging one bar rescales the others proportionally. Double-click a
   bar to type its value. Click **Edit bars separately** to drag or type each probability on its
   own instead, then **Rescale & apply**.
4. **Open the P′ tab.** It shows your program edited so that the view has your distribution. **Check** in the **Check P′** 
   card samples it to confirm the result.

To give several views their own distributions in one patch, see [editing several views at once](#editing-several-views-at-once).

Use **Show** in **Example scenes** to see scenes with a given view value. Edits in the editor are not written back to
your `.scenic` file.

The **File** menu opens a program by its path (**Open program…**), and saves and loads your program, views, and edited
distribution as `.json` workspaces: **Save workspace…** writes one to a path, **Download workspace** downloads one, and
**Load workspace…** (or `scenic-scope serve <workspace>.json`) loads one.

### Defining views

You can define views in two ways: either in the program source directly or in the UI.

1. **In the program.** You can define a view named `<name>` by adding `param view_<name> = <expression>` to the top level of your
program. See [examples/pedestrian_views.scenic](examples/pedestrian_views.scenic) for a simple example. 

    Note that if your expression branches on random values, you will need to put the logic in a function decorated with Scenic's 
    `distributionFunction` and pass the random values in as arguments to avoid a `RandomControlFlowError`.

2. **In the UI.** Click **+ Add view** in the UI. Use **Bindings** to give names to the Scenic expressions the view 
needs, such as `gap = distance from ego to ped`. Then write the view as a Python expression over those names, such as
`"close" if gap < 3 else "far"`. 

    You can use `isclose`, `deg`, `sqrt` and other `math` functions in your view.

### Editing several views at once

Check **edit $\nu$** on more than one view to give each of them its own distribution in the same patch. Views you leave unchecked
are previews, and their distributions are free to change.

Note that the views' distributions must be compatible. scenic-scope only reweights combinations of values that appear in
the program's samples. If those combinations can't produce every distribution you asked for, scenic-scope says so and
can't write the patched program until you change one of them.

## Command-line arguments

```
.venv/bin/scenic-scope serve [target] [--mode2D] [--host HOST] [--port PORT] [--open]
```

| Argument      | Default     | Purpose |
| ------------- | ----------- | ------------ |
| `target`      | none        | The `.scenic` program to open, or a workspace `.json`. By default, the app starts with an empty program and you can use **File ▸ Open program…**. |
| `--mode2D`    | off         | Compiles the program in Scenic's 2D mode (which driving-domain programs need). The **2D** checkbox in the toolbar also does this. |
| `--host HOST` | `127.0.0.1` | The address the server listens on. |
| `--port PORT` | `8765`      | The port the server listens on. |
| `--open`      | off         | Opens the app in your default browser once the server starts. |

## Development

```sh
.venv/bin/pip install -e '.[dev]'             # pytest and the notebook kernel
.venv/bin/python -m pytest                    # all Python tests
.venv/bin/python -m pytest -m 'not slow'      # skip the driving-domain tests
npm --prefix web test                         # the TypeScript Jeffrey math against Python fixtures
npm --prefix web run fixture                  # regenerate those fixtures
```

For frontend work, run the server and the Vite dev server together, then open http://localhost:5173/. Vite proxies
`/api` and `/ws` to the server.

```sh
.venv/bin/scenic-scope serve examples/pedestrian.scenic
npm --prefix web run dev
```

## Repository Layout
- `src/scenic_scope/`: the core and the server.
  - `program.py`, `view.py`, `sampling.py`, `session.py`, `jeffrey.py` and `estimate.py` sample $P$ and estimate
    $f_\sharp\hat\mu$ and $\nu$.
  - `patch.py` writes $P'$ and checks it.
  - `scene_geom.py` turns scenes and maps into JSON.
  - `server.py` and `cli.py` run the web app.
- `web/`: the React frontend.
