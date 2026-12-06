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

Any other website that asks for a picture gets refused, so nobody else can
spend your allowance.

## 3. (Optional but recommended) Turn on the daily cap

Without this step the Worker still works, but it cannot count the day's
pictures. With it, the 40-a-day cap is enforced.

```
npx wrangler kv namespace create CAP
```

It prints something like `id = "a1b2c3d4e5f6..."`. Open `wrangler.toml`, find
the three lines at the bottom that start with `#`, delete the `#` from each and
paste your id in place of `paste-the-id-here`:

```
[[kv_namespaces]]
binding = "CAP"
id = "a1b2c3d4e5f6..."
```

To change the cap, edit `DAILY_LIMIT` under `[vars]` (40 by default).

## 4. Put it online

From this `worker` folder:

```
npx wrangler deploy
```

The last line prints the address, for example:

```
https://comic-studio-ai.your-account.workers.dev
```

That address is public but useless to anyone else, because of the site lock in
step 2.

## 5. Tell the app

Open Comic Studio, go to the parent settings (the small gear, then the PIN),
turn AI pictures on and paste the address from step 4 into the picture maker
field. Save. Ask for one picture to check it works.

If it says "The picture maker is only for the comic app", the address in the
app and the address in `ALLOWED_ORIGINS` do not match (check `https://`, no
trailing slash, exact spelling).

## What the Worker checks before it draws

- the request comes from a site you allowed;
- the request is small (under 4 KB) and the prompt is 3 to 300 characters;
- the prompt has no unsafe words and no personal details (names, emails, phone
  numbers, street addresses, school names) — it answers "Let's try different
  words." instead;
- today's 40 pictures are not used up;
- it adds its own style on the end, so every picture looks like a bright,
  friendly comic illustration with no text.

## Undo or remove

- To stop all AI pictures at once: in the app, turn AI off in parent settings.
- To take the Worker down: `npx wrangler delete` (or delete it in the
  Cloudflare dashboard).
- To see today's usage: the Cloudflare dashboard shows Workers AI usage under
  Workers & Pages > AI.
