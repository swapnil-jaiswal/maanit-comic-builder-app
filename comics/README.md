# Published comics

Each folder here is one comic that anyone can read on the public site. The
deploy workflow copies every folder here to the site and builds the gallery at
`/gallery/` automatically, so you only ever upload files on this page.

## Publish a comic

1. The app's **Publish** button gives you a publication zip. Check it first:
   open `index.html` in it, and read every page.
2. Unzip it on your computer. You should see `index.html`, `cover.jpg`,
   `publication.json` and a `pages` folder full of `.jpg` files.
3. Pick a short folder name: lowercase letters, numbers and dashes only, for
   example `moon-rocket` or `sock-detective-2`.
4. On GitHub, in the `comics` folder, click **Add file** then **Upload files**,
   type the folder name and a slash in the file-name box (`moon-rocket/`), then
   drag the files in. Keep `pages` as a folder: drag the whole `pages` folder
   over, not just the pictures, otherwise every page lands in the wrong place.
5. Commit to the `main` branch. The site updates in a few minutes; the new comic
   appears first in the gallery at `<your-site>/gallery/`.

To remove a comic, delete its folder and commit. To fix a typo in the title,
edit `publication.json` in its folder.

## Rules for a comic that goes here

- **Nicknames only.** No full names, no school or class names, no addresses.
  The credit line is public and searchable.
- **No photos of children**, and no photos of anyone's face without a parent's
  yes. Drawn characters only.
- Only the files from the zip. The build skips a comic that carries anything
  else (a stray `.js`, a `.png` page, a big file over 12 MB, a shortcut or
  symlink), and the workflow log says which comic was skipped and why.
- The folder name must be lowercase letters, numbers and dashes, 1 to 40
  characters. Names that don't match are skipped.
- `publication.json` needs a title of 1 to 80 characters, a credit of at most
  30 characters and 1 to 200 pages. A broken file is skipped, not published.

If a comic does not appear, open the latest **Deploy to GitHub Pages** run in the
Actions tab and read the `node scripts/build-gallery.mjs comics dist` step: every
skip prints the reason on one line.
