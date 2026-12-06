# Published comics

Each folder here is one comic that anyone can read on the public site. The
deploy workflow builds the gallery at `/gallery/` from these folders. It also
writes its own reader page for every comic, from the title, the credit and the
page list in `publication.json`: the `index.html` that arrives in a zip is
never put online, so a script in an uploaded file can never run on the site.

## Publish a comic

1. In the app, press **Publish**, type a name, then press **📦 Make the zip**.
2. Unzip the download on your computer. You should see exactly one folder,
   named after your comic (for example `moon-rocket`). Inside it are
   `index.html`, `cover.jpg`, `publication.json` and a `pages` folder full of
   `.jpg` files. Open `index.html` first and read every page.
3. On GitHub, open the **Code** tab, then open the **comics** folder.
4. Click the **Add file** button, then choose **Upload files**.
5. Drag the whole unzipped folder (for example `moon-rocket`) from your
   computer onto the upload page. Drag the folder itself, not the files inside
   it: this page has no file-name box, and dragging a folder keeps the folder
   and its `pages` subfolder.
6. Click **Commit changes** (on the **main** branch).
7. Wait a few minutes. The site updates at `<your-site>/gallery/`, and the
   new comic appears there, newest first.

To remove a comic, delete its folder and commit. To fix a typo in the title,
edit `publication.json` in its folder and commit.

## Rules for a comic that goes here

- **Nicknames only.** No full names, no school or class names, no addresses.
  The credit line is public and searchable.
- **No photos of children**, and no photos of anyone's face without a parent's
  yes. Drawn characters only.
- Only the files from the zip. The build skips a comic that carries anything
  else (a stray `.js`, a `.png`, a shortcut or symlink, a file over 12 MB),
  and the workflow log says which comic was skipped and why.
- The pages must be exactly `pages/page-01.jpg` to `pages/page-<pages>.jpg`,
  with the same number of pictures as `publication.json` says: one missing or
  one extra picture and the comic is skipped.
- Every `.jpg` must be a real JPEG picture (it starts with the bytes
  `FF D8 FF`), including `cover.jpg`.
- One comic folder may be up to 150 MB in total.
- The folder name must be lowercase letters, numbers and dashes, 1 to 40
  characters. Names that don't match are skipped.
- `publication.json` needs a title of 1 to 80 characters, a credit of at most
  30 characters and 1 to 200 pages. A broken file is skipped, not published.

If a comic does not appear, open the latest **Deploy to GitHub Pages** run in the
Actions tab and read the `node scripts/build-gallery.mjs comics dist` step: every
skip prints the reason on one line.
