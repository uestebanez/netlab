# netlab

A local web game to learn how IP packets are routed on Linux. You type real
`ip route` / `ping` commands in a console, a drawing of the lab reacts, and each
challenge ends when the simulated network reaches a goal state.

Version 1 contains level group 1, "La tabla de rutas" (five challenges). The UI and the
level texts are in Spanish; the commands follow Linux syntax and output.

## Run

No dependencies and no build step. Modules and `fetch` need `http`, not `file://`, so serve
the project root with any static server, for example:

```sh
uv run python -m http.server 8000
```

Then open <http://localhost:8000>.

## Layout

```
index.html, css/style.css      page and styles
js/main.js                     bootstraps the app
js/game.js                     level loading, goal checking, undo/reset, progress (localStorage)
js/engine/                     DOM-free simulation (importable from Node)
js/shell/linux.js              Linux command syntax and output formats
js/ui/                         console, topology drawing, tutor panel
levels/                        level index and one JSON file per level
docs/DESIGN.md                 design specification
```

Progress (solved levels and best command count) is stored in `localStorage`.

## Adding a level

Create `levels/<id>.json` following the format described in `docs/DESIGN.md` and list it in
`levels/index.json`. Host positions and segment coordinates are laid out by hand in a
760x400 drawing area.
