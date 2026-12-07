# Google Drive sync

Comic Studio can keep a copy of each comic in a grown-up's Google Drive. The
plan behind it is in `PLAN.md` (Part B); this page covers what the app does
today, the format, the grown-up PIN, the questions it asks when two copies
disagree, and the browser policy the page runs under.

## What it does, and what it does not

- There is one visible folder in Drive called "Comic Studio". The app creates it
  on the first save and finds it again by its app property, not by name.
- Each comic is one file, `<title>.comic`, inside that folder. It is the same
  zip that "💾 Save file" writes, so a file taken from Drive opens with
  "📂 Open file" and the other way round.
- The app asks Google only for the `drive.file` scope. It can see and change
  only the files it created itself, and nothing else in the Drive.
- The app never asks for an email address, a name or a profile. It does not
  know who signed in, and it never shares a file or invites anyone.
- Every upload and download happens when someone presses a button. There is no
  background sync, no watching for changes and no automatic upload while a
  child draws.
- Google's sign-in script is fetched only when a grown-up presses "☁️ Connect
  Google Drive", not when My comics opens. On the very first Connect the script
  may still be on its way when the PIN is accepted; the app then says "One
  moment… press Connect again in a second." instead of opening a pop-up with no
  click behind it, and Connect is pressed once more.
- The comics in the browser (IndexedDB) stay the main copy. Drive is a second
  copy for moving between laptops.
- After a save, and inside "Open from Drive", the app says where the folder is
  ("Saved to: My Drive > Comic Studio") and links to it, using the folder id and
  name it already stored, so that line costs no extra Google request.

## The "Drive copy" format

The app keeps its own notes in Drive and in the browser. No comic data lives
there, only ids and times.

On each Drive file, `appProperties` (a Google Drive field that only this app can
see and set):

| key | value |
| --- | --- |
| `app` | `comic-studio` |
| `comicId` | the comic's `id` from the `.comic` file |
| `updatedAt` | the comic's `updatedAt` ISO date-time |
| `deviceId` | the random id of the laptop that saved it |

On the "Comic Studio" folder, `appProperties.app` is `comic-studio-folder`.

In the browser, `localStorage` key `comic-studio:drive` holds:

```json
{
  "folderId": "<Drive folder id>",
  "deviceId": "<random id for this browser>",
  "records": {
    "<comicId>": { "fileId": "<id>", "version": 12, "updatedAt": "<ISO>", "syncedAt": "<ISO>" }
  }
}
```

A half-finished upload keeps its Drive session address, and the size of the zip
it was sending, in `sessionStorage` under `comic-studio:drive-upload`, so a
reload can continue it. The byte offset is not stored: it is asked from Drive
again before the next chunk, and a size that no longer matches starts a fresh
upload. Because that address is read back from storage, it is used only when it
is Drive's own upload root (`https://www.googleapis.com/upload/drive/v3/…`): a
value planted there is ignored and a fresh upload starts, and every request that
carries the token refuses to follow a redirect, so the token cannot be carried to
another address.

No access token, email address or name is ever stored: not in these keys, not in
IndexedDB. The token lives in a variable in memory and is dropped after about an
hour, when the tab is reloaded, or when the grown-up disconnects.

## The grown-up PIN

The PIN is a speed bump for a child, not real security. The old AI panel and its
PIN are gone (#14), so this is the only PIN in the app: one dialog and one
lockout, and one PIN hash — though an older browser may also carry the same hash
under the retired `comic-studio:ai` key until the PIN is set again.

- The first time anyone presses "☁️ Connect Google Drive" there is no PIN yet,
  so the dialog says "🔒 Set a grown-up PIN" and asks for 4 to 6 numbers twice.
  Whoever sets it counts as the grown-up for that action: the Google password
  and account chooser are the real gate.
- If a PIN was already set for the old AI panel (its hash is under
  `comic-studio:ai`), that PIN is used and copied to `comic-studio:grown-up-pin`,
  so a grown-up does not have to invent a second one.
- After that, the PIN is asked for "☁️ Connect Google Drive", "Disconnect" and
  "🔑 Change grown-up PIN". Each connect and disconnect asks again, even while
  the Google token is still valid. Saving to Drive and opening from Drive during
  the hour after a connect do not ask again, unless the parent sets
  `CHILD_MAY_SYNC_AFTER_CONNECT` to false in `src/save/drive/config.js`.
- Only a SHA-256 hash is stored, as JSON `{ "pinHash": "<64 hex>" }` under
  `localStorage` key `comic-studio:grown-up-pin`. The digits are never stored,
  logged or put in an error message.
- Three wrong tries lock the box for 30 seconds. Every further wrong try doubles
  the wait, up to 30 minutes, and a correct PIN clears the count.
- The lockout count and its end time live in `localStorage` under
  `comic-studio:grown-up-pin-lock`, not in the tab: a second tab, a new window or
  a reload sees the same lock, so opening the app again does not hand a child a
  fresh set of free tries. The stored value is read again before every question
  and merged before every wrong try, and the highest count with the latest end
  time wins. A value planted by hand is capped: the count never grows past 13, and
  a lock that would end more than 30 minutes from now is ignored, so no one can
  shut a grown-up out for good. It is still a speed bump in front of a child, not
  a locked door: the real gate for Drive is the Google password and account
  chooser.
- The dialog says, as it should: "The PIN only slows children down; it is not
  real security."

A forgotten PIN: a grown-up closes other Comic Studio tabs, opens the browser's
developer tools on the Comic Studio page, in the Console, and runs

```js
localStorage.removeItem('comic-studio:grown-up-pin')
localStorage.removeItem('comic-studio:ai')
localStorage.removeItem('comic-studio:grown-up-pin-lock')
```

All three keys go: the PIN hash, the retired `comic-studio:ai` key (it can still
hold an older copy of the same hash, which would be copied back into use), and
the lockout. Then reload the page. The comics are not touched. The next "Connect
Google Drive" asks to set a new PIN.

## When the two copies disagree

Nothing is replaced without a question, and no answer throws a comic away — but
a replaced version is not kept as a separate copy, so "Keep both" is the answer
that preserves both.

- **Saving while Drive has a newer copy.** If the Drive file was saved somewhere
  else since this laptop last saw it, "Save to Drive" asks: *"Drive has a newer
  copy of "<title>", saved from another laptop on <date>."* — or "another tab on
  this laptop", from the `deviceId` stamp. Three answers:
  - **💻 Keep this one:** this laptop's comic is uploaded over the app's own
    Drive file, and the Drive version is not kept as a separate copy.
  - **Use the Drive one:** work here that never reached Drive is first saved as
    "<title> (this laptop)", and then the Drive version opens here.
  - **Keep both:** the Drive version is saved here as "<title> (from Drive)" and
    uploaded as a second Drive file, and this laptop's comic goes back into the
    original file.
  - **✖️ Not now** — and closing the question — changes nothing: nothing is
    uploaded and nothing is replaced.
- **A Drive file that names a different comic.** Every upload stamps the file
  with its `comicId`. When a downloaded file's stamp is missing, or does not
  match the comic inside it, the comic opens as "<title> (copy)" under a new id:
  a file someone else put in the folder can never take over, or be linked to, a
  comic saved on this laptop. Opening from Drive also takes the comic out of the
  bin.
- **Opening a `.comic` file — the copy/replace question.** Opening a saved file
  whose id already exists here asks *"You already have this comic. Open this
  file as a copy, or replace yours?"* "📄 Open as a copy" is the default and the
  focused button, so Enter adds it as a second comic. "🔁 Replace mine" puts the
  file in its place, but a comic saved here that is newer than the file is first
  kept as "<title> (before replace)". "✖️ Not now" — and Escape, and any answer
  the dialog did not give — changes nothing, and takes back the pictures that
  reading the file had already written into this browser. A zip's declared entry
  sizes are checked before each entry is unpacked, and the bytes that really come
  out are then checked against those sizes and the limits; a mismatch is refused
  as damaged or too big before the comic is parsed or its pictures are stored.

## Taking the app's access away

A grown-up can remove Comic Studio from the Google account at any time:

1. Open https://myaccount.google.com/permissions and sign in as the account
   that holds the comics.
2. Find "Comic Studio" in the list of third-party apps and choose
   **Delete all connections you have with Comic Studio**, then confirm.

- No comic is deleted, in Drive or in the browser. The `.comic` files stay in
  the "Comic Studio" folder until someone deletes them there.
- The next "☁️ Connect Google Drive" asks for the grown-up PIN and shows
  Google's consent screen again. Nothing needs setting up a second time.
- "Disconnect Drive" inside the app is not the same thing: it forgets the token,
  folder and sync records on this laptop, and calls Google to revoke access when
  a live token is available, so a later connect may ask for consent again. To
  remove the grant for certain, use the permissions page above.

## If the "Comic Studio" folder is trashed

Someone can put the folder in Drive's bin (or delete one comic) from the Drive
website or the Drive app.

- A trashed folder is gone as far as the app is concerned: the next save looks
  for it, does not find it, and makes a new "Comic Studio" folder with the same
  app property. The old folder and its comics stay in the bin until it is
  emptied there.
- A file the app recorded is checked before it is used: a trashed or missing
  file is not opened, not listed, not updated, and a new copy is uploaded
  instead.
- Nothing is restored, and nothing in the browser is deleted.

## The live header check

After the client ID exists (a free Google Cloud project in the console, with an
OAuth client of type "Web application"), the first check on the real laptops
(Chromium 112 on the old one, Firefox 115) is that the browser may read two
Google headers:

- `Location`, from the request that starts a resumable upload. Without it there
  is no session address, so a big comic cannot be sent at all.
- `Range`, from a `308 Resume Incomplete` answer. Without it the app cannot tell
  how much arrived, so a broken upload cannot continue; it starts again from the
  first byte.

Both must be listed by Google in `Access-Control-Expose-Headers`. In the
browser's developer tools, Network tab, a "Save to Drive" should show a
`location` response header on the first upload request and a `range` header on
the 308 answers. There is no multipart fallback today: the code has only the
resumable path, so a missing `Location` header fails the upload, and "💾 Save
file" is the way to move the comic instead. A multipart fallback for small comics
would have to be written first.

## Open decisions

Each is one line near the top of `src/save/drive/config.js`, so it can be
changed without hunting through the code:

- `CONSENT_MODE` - External testing or Personal mode for the Google project.
- `DRIVE_ON_OLD_BROWSERS` - whether the Ubuntu laptop may sign in to Google.
- `CHILD_MAY_SYNC_AFTER_CONNECT` - whether the child may press "Save to Drive"
  during the hour after a grown-up connects.

## The client ID

The client ID comes from a free Google Cloud project, with an OAuth client of
type "Web application" and the Drive API enabled. The client ID is public
config; there is no client secret.

- The family's client ID is `FAMILY_CLIENT_ID` in `src/save/drive/config.js`,
  the one constant to edit. Every build uses it unless told otherwise.
- A fork sets `VITE_DRIVE_CLIENT_ID` for its build: its own ID, or `none` (or
  an empty value) to hide the Drive block.
- Its allowed origins are `https://swapnil-jaiswal.github.io` and
  `http://localhost:4173`, so try Drive locally with `npm run build` then
  `npm run preview` and open `http://localhost:4173`. The dev server on port
  5173 and `http://127.0.0.1:4173` are different origins and Google refuses
  them.
- Browser tests run in an automated browser (`navigator.webdriver`), which gets
  no client ID, so they never reach Google. The Drive tests set their own ID
  with `globalThis.__COMIC_DRIVE_TEST_CLIENT_ID__`, and `'none'` turns it off.

## The Content Security Policy

Both pages carry a policy. GitHub Pages cannot send headers, so each one is a
`<meta http-equiv="Content-Security-Policy">` written into the page itself.

- **The editor** (`index.html`) allows the app's own files, `blob:` and `data:`
  pictures (and `blob:` for the GIF worker), Google's sign-in script at
  `https://accounts.google.com/gsi/client`, its frames from
  `https://accounts.google.com`, and its connections to `accounts.google.com`,
  `oauth2.googleapis.com` and `www.googleapis.com`. It allows no inline script,
  no `eval`, no objects, no form posts and no `<base>` change.
- **The published reader** allows its own pictures (`img-src 'self' file:`, so a
  downloaded comic still reads from a file) and one inline script, named by its
  sha256. The hash is computed by `readerHtml` from the exact script it writes —
  with the sounds code included when the comic has sounds — so the reader keeps
  working from a file and from the web, with and without sounds.
- A meta tag cannot carry `frame-ancestors`, so the app checks at startup
  whether it sits inside another page. If it does, it shows a plain message with
  a link to open the app in its own tab, and the editor does not start.
- If the policy is edited, Drive needs `https://accounts.google.com/gsi/client`
  in `script-src`, `https://accounts.google.com/gsi/style` in `style-src`,
  `https://accounts.google.com` in `frame-src` (the hidden sign-in iframe), and
  `https://accounts.google.com`, `https://oauth2.googleapis.com` and
  `https://www.googleapis.com` in `connect-src`, or Connect and Disconnect stop
  working. Never set
  `Cross-Origin-Opener-Policy: same-origin`: it breaks the Google pop-up. Use
  `same-origin-allow-popups`.
