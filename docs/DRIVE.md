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

A half-finished upload keeps its Drive session address and byte offset in
`sessionStorage` under `comic-studio:drive-upload`, so a reload can continue it.

No access token, email address or name is ever stored: not in these keys, not in
IndexedDB. The token lives in a variable in memory and is dropped after about an
hour, when the tab is reloaded, or when the grown-up disconnects.

## The grown-up PIN

The PIN is a speed bump for a child, not real security.

- The first time anyone presses "☁️ Connect Google Drive" there is no PIN yet,
  so the dialog says "🔒 Set a grown-up PIN" and asks for 4 to 6 numbers twice.
  Whoever sets it counts as the grown-up for that action: the Google password
  and account chooser are the real gate.
- After that, the PIN is asked for "☁️ Connect Google Drive", "Disconnect" and
  "🔑 Change grown-up PIN". Each connect and disconnect asks again, even while
  the Google token is still valid.
- Only a SHA-256 hash is stored, as JSON `{ "pinHash": "<64 hex>" }` under
  `localStorage` key `comic-studio:grown-up-pin`. The digits are never stored,
  logged or put in an error message.
- Three wrong tries lock the box for 30 seconds. Every further wrong try doubles
  the wait, up to 30 minutes, and a correct PIN clears the count.
- The dialog says, as it should: "The PIN only slows children down; it is not
  real security."

A forgotten PIN: a grown-up opens the browser's developer tools on the Comic
Studio page, in the Console, and runs

```js
localStorage.removeItem('comic-studio:grown-up-pin')
```

The comics are not touched. The next "Connect Google Drive" asks to set a new
PIN.

## Open decisions

Each is one line near the top of `src/save/drive/config.js`, so it can be
changed without hunting through the code:

- `CONSENT_MODE` - External testing or Personal mode for the Google project.
- `DRIVE_ON_OLD_BROWSERS` - whether the Ubuntu laptop may sign in to Google.
- `CHILD_MAY_SYNC_AFTER_CONNECT` - whether the child may press "Save to Drive"
  during the hour after a grown-up connects.

## The client ID

Section 6 of the Drive sync plan has the ten steps that produce a free OAuth
client ID in the Google Cloud console. Paste it into
`src/save/drive/config.js` (`DRIVE_CLIENT_ID`), or set `VITE_DRIVE_CLIENT_ID`
for a build. With an empty client ID the Drive buttons are hidden, so forks and
CI keep working. The client ID is public config; there is no client secret.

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
