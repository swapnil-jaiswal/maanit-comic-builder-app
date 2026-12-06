# Google Drive sync

Comic Studio can keep a copy of each comic in a grown-up's Google Drive. The
design is in the Drive sync plan (DRIVE-SYNC-PLAN.md); this page covers the
format and the grown-up PIN.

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
upload.

No access token, email address or name is ever stored: not in these keys, not in
IndexedDB. The token lives in a variable in memory and is dropped after about an
hour, when the tab is reloaded, or when the grown-up disconnects.

## The grown-up PIN

The PIN is a speed bump for a child, not real security. Once the old AI panel
is removed, this grown-up PIN is the only PIN in the app: there is one dialog,
one stored hash and one lockout.

- The first time anyone presses "☁️ Connect Google Drive" there is no PIN yet,
  so the dialog says "🔒 Set a grown-up PIN" and asks for 4 to 6 numbers twice.
  Whoever sets it counts as the grown-up for that action: the Google password
  and account chooser are the real gate.
- If a PIN was already set for the old AI panel (its hash is under
  `comic-studio:ai`), that PIN is used and copied to `comic-studio:grown-up-pin`,
  so a grown-up does not have to invent a second one.
- After that, the PIN is asked for "☁️ Connect Google Drive", "Disconnect" and
  "🔑 Change grown-up PIN". Each connect and disconnect asks again, even while
  the Google token is still valid.
- Only a SHA-256 hash is stored, as JSON `{ "pinHash": "<64 hex>" }` under
  `localStorage` key `comic-studio:grown-up-pin`. The digits are never stored,
  logged or put in an error message.
- Three wrong tries lock the box for 30 seconds. Every further wrong try doubles
  the wait, up to 30 minutes, and a correct PIN clears the count.
- The lockout's end time is kept in `sessionStorage` for the tab, so reloading
  the page does not give a child a fresh set of free tries. Closing the tab
  starts again. It is a speed bump in front of a child, not a locked door: the
  real gate for Drive is the Google password and account chooser.
- The dialog says, as it should: "The PIN only slows children down; it is not
  real security."

A forgotten PIN: a grown-up opens the browser's developer tools on the Comic
Studio page, in the Console, and runs

```js
localStorage.removeItem('comic-studio:grown-up-pin')
```

The comics are not touched. The next "Connect Google Drive" asks to set a new
PIN.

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
- "Disconnect Drive" inside the app is not the same thing: it forgets the token
  and the stored folder and records on this laptop, but leaves the Google
  grant in place, so a later connect does not ask for consent again.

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

## Before the first real sign-in: the live header check

After the client ID exists (section 6 of the plan), the first check on the real
laptops (Chromium 112 on the old one, Firefox 115) is that the browser may read
two Google headers:

- `Location`, from the request that starts a resumable upload. Without it there
  is no session address, so a big comic cannot be sent at all.
- `Range`, from a `308 Resume Incomplete` answer. Without it the app cannot tell
  how much arrived, so a broken upload cannot continue; it starts again from the
  first byte.

Both must be listed by Google in `Access-Control-Expose-Headers`. In the
browser's developer tools, Network tab, a "Save to Drive" should show a
`location` response header on the first upload request and a `range` header on
the 308 answers. If either cannot be read, the fallback in the plan is a
multipart upload, which only fits comics of 5 MB or less.

## Open decisions

Each is one line near the top of `src/save/drive/config.js`, so it can be
changed without hunting through the code:

- `CONSENT_MODE` - External testing or Personal mode for the Google project.
- `DRIVE_ON_OLD_BROWSERS` - whether the Ubuntu laptop may sign in to Google.
- `CHILD_MAY_SYNC_AFTER_CONNECT` - whether the child may press "Save to Drive"
  during the hour after a grown-up connects.

## The client ID

Section 6 of the Drive sync plan has the ten steps that produce a free OAuth
client ID in the Google Cloud console. The client ID is public config; there
is no client secret.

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

## If a Content Security Policy is ever added

There is none today. If one is added as a `<meta http-equiv="Content-Security-Policy">`
in `index.html` (GitHub Pages cannot send headers), it needs at least:

```
default-src 'self';
script-src 'self' https://accounts.google.com/gsi/client;
connect-src 'self' https://accounts.google.com/gsi/ https://www.googleapis.com;
frame-src https://accounts.google.com/gsi/;
img-src 'self' blob: data:;
style-src 'self' 'unsafe-inline';
font-src 'self';
worker-src 'self'
```

The hidden Google sign-in iframe needs `frame-src`. Never set
`Cross-Origin-Opener-Policy: same-origin`: it breaks the Google pop-up. Use
`same-origin-allow-popups` if a policy is ever needed.
