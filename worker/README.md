# Comic Studio picture maker (Cloudflare Worker)

This one small file is what turns a child's words into a picture. It keeps the
AI service behind a private door, so the app in the browser never holds a key,
only the address of this Worker.

It costs nothing within Cloudflare's free allowance. One free account gives
Workers AI 10,000 neurons a day, which is roughly 170 small pictures a day.
The Worker also has its own daily cap of 40 pictures, so one busy afternoon
cannot use up the whole allowance. AI stays off inside the app until a parent
turns it on in the parent settings.

You need a computer with Node.js 20 or newer (from nodejs.org) and a free
Cloudflare account (dash.cloudflare.com). Everything below runs in a terminal,
in the `worker` folder of this project.

## 1. Sign in to Cloudflare

```
npx wrangler login
```

A browser window opens. Pick your Cloudflare account and press Allow. The
terminal says when it is done.

## 2. Set which sites may use it

Open `wrangler.toml`. Under `[vars]` you will see:

```
ALLOWED_ORIGINS = "https://swapnil-jaiswal.github.io"
```

That is the published comic app. If you are also trying the app on your own
computer, change it to include both, with no spaces and no trailing slash:

```
ALLOWED_ORIGINS = "https://swapnil-jaiswal.github.io,http://localhost:5173"
```

An origin lock stops other *websites* from calling the Worker: a browser sends
`Origin` on every POST, and any other site gets refused. It does not stop
scripts — anyone who copies the address can call it from `curl`. What protects
your allowance is the daily cap in step 3 and, if you set one, the shared key
in step 4. That is why both are worth doing for a Worker on the public internet.

## 3. REQUIRED: turn on the daily cap

Without this step the Worker answers:

> The picture maker is not set up yet. Ask a grown-up.

It cannot count the day's pictures without a KV store, and a Worker with no
ceiling on a public address is how an allowance disappears. It also fails
closed: if writing the reserved count to KV fails, the Worker answers the same
"not set up yet" 503 and does not call the model, rather than making a picture
it could not count.

```
npx wrangler kv namespace create CAP
```

It prints something like `id = "a1b2c3d4e5f6..."`. Open `wrangler.toml`, find
the `[[kv_namespaces]]` block at the bottom and paste your id in place of
`paste-the-id-here`:

```
[[kv_namespaces]]
binding = "CAP"
id = "a1b2c3d4e5f6..."
```

To change the cap, edit `DAILY_LIMIT` under `[vars]` (40 by default).

The Worker adds one to the day's count *before* it asks the model, so a burst
of requests cannot all slip under the cap at once. The count is still
**approximate**, and you should know plainly why: Workers KV is eventually
consistent and allows only one write per second to the same key (see
developers.cloudflare.com), so two requests arriving in the same moment can
both take the last slot, and a fast burst can lose a few counts. Treat 40 as
"about 40". Because the KV cap is approximate, the `APP_TOKEN` key (step 4) is
the real protection and should always be set: it is the only check the Worker
can make exactly, and without it anyone who copies the address can spend the
day's allowance.

The day resets at 00:00 UTC — that is 05:30 in the morning in India (IST).

## 4. REQUIRED: a shared key

A second lock, so a copied address plus a copied origin header is still not
enough. Set it: since the KV cap is only approximate (step 3), `APP_TOKEN` is
the real protection and should always be set.

```
npx wrangler secret put APP_TOKEN
```

Type a long random string (a password manager can make one). From then on every
request must send it in an `X-App-Token` header, or the Worker answers:

> Ask a grown-up to check the AI settings.

Paste the same string into the app: grown-up settings, **Picture service key**.
The app keeps it in this browser only (localStorage) and sends it with each
request. Leave the field empty when no secret is set.

To turn the check off again: `npx wrangler secret delete APP_TOKEN`.

## 5. Put it online

From this `worker` folder:

```
npx wrangler deploy
```

The last line prints the address, for example:

```
https://comic-studio-ai.your-account.workers.dev
```

## 6. Tell the app

Open Comic Studio, go to the grown-up settings (the 🔒 button in the AI picture
panel, then the PIN), turn AI pictures on, paste the address from step 5 into
the picture service field, and the shared key from step 4 if you set one. Save.
Ask for one picture to check it works.

If it says "The picture maker is only for the comic app", the address in the
app and the address in `ALLOWED_ORIGINS` do not match (check `https://`, no
trailing slash, exact spelling).

## Forgot the PIN?

The PIN is not stored anywhere but this browser, as a SHA-256 hash under the
localStorage key `comic-studio:ai`. There is no reset email and no account.

- Open the browser's site settings for the app and clear its site data (in
  Chrome: the padlock by the address, then Site settings, then Delete data; in
  Firefox: the padlock, then Clear cookies and site data), **or** open the
  developer tools console and run
  `localStorage.removeItem('comic-studio:ai')`, then reload.
- That clears the PIN, the picture service address and the shared key, so set
  them again in the grown-up settings.

## What the Worker checks before it draws

- the request comes from a site you allowed, and carries the shared key if one
  is set;
- the cap is configured, and today's pictures are not used up (the count is
  reserved before the model is called);
- the request is small: the body is read with a byte counter and refused at
  4 KB, even when no `Content-Length` is sent;
- the body holds only `who`, `place`, `mood`, `extra` and `seed`, and the three
  choices are indexes into the Worker's own lists — a prompt typed by someone
  else is refused;
- the free text has no unsafe words and no personal details (names, emails,
  phone numbers, street addresses, school names) — it answers "Let's try
  different words." instead. The same list runs in the app, so a child sees
  that message before anything is sent;
- it builds the prompt itself and adds its own style on the end, so every
  picture looks like a bright, friendly comic illustration. FLUX.1 schnell has
  no negative prompt, so nothing asks for "no text" or "no words" — it asks for
  the picture it wants instead;
- if Workers AI says the free allowance or the rate limit is used up, the
  answer is "No more pictures today. Try again tomorrow." rather than a server
  error.

## What the app does before it shows a picture

- The picture arrives as bytes held in memory. It is **not** put on the page:
  the child sees a 16 x 16 blurred preview drawn on a small canvas.
- A grown-up types the PIN. Three wrong tries lock the PIN box for 30 seconds,
  and each further miss doubles the wait.
- Only then is the real picture shown, and only that copy can be added to the
  page.

## Undo or remove

- To stop all AI pictures at once: in the app, turn AI off in grown-up settings.
- To take the Worker down: `npx wrangler delete` (or delete it in the
  Cloudflare dashboard).
- To see today's usage: the Cloudflare dashboard shows Workers AI usage under
  Workers & Pages > AI.
- The daily count lives in KV under a key like `count:2026-12-06`, kept for two
  days; delete it to give the day a fresh start.
