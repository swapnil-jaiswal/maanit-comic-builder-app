# Feature packages

Each feature package lives in its own folder here, for example `bubbles/`.

- `index.js` is loaded automatically by `src/main.js` and calls `registry.register(...)` from `src/core/registry.js`.
- A package changes the comic only through commands from `src/core/edits.js` (or its own commands that follow `src/core/commands.js`), so undo keeps working.
- A package does not edit shared files. If it needs a change to a shared file, it says so in its pull request.
- Tests go in `test/packages/<name>.test.js`.
