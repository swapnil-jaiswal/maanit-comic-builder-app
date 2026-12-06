# Feature packages

Each feature package lives in its own folder here, for example `bubbles/`.

- `index.js` is loaded automatically by `src/main.js` (through `src/core/packages.js`). It calls `registry.register(...)` from `src/core/registry.js`, may register an object renderer with `renderers.register(...)` from `src/core/renderers.js`, and may export `setup(editor)`.
- Tools get the `Editor` (`src/core/editor.js`). Read `editor.comic` each time; never keep a copy.
- A package changes the comic only through commands from `src/core/edits.js` (or its own commands that follow `src/core/commands.js`), so undo keeps working.
- A package does not edit shared files. If it needs a change to a shared file, it says so in its pull request.
- Tests go in `test/packages/<name>.test.js`.
