# BRUKN website

The waitlist site for BRUKN, the chocolate fudge mug-dessert premix. It is one page: a 3D film that plays as you scroll (tear, pour, stir, microwave, dig in), then a waitlist form. The other pages are How to make it, FAQ, Contact and the policies.

Built with Next.js 16 (App Router) and three.js. It is made to run on Vercel, with Neon Postgres for the waitlist and an optional Google Sheet copy.

---

## Run it on your computer

You need Node.js 20.9 or newer.

```bash
npm install
cp .env.example .env.local   # every variable is optional on your computer
npm run dev                  # http://localhost:3000
```

Without `DATABASE_URL` the waitlist keeps sign-ups in memory, so the form works but nothing is saved. Add a Neon connection string to `.env.local` to test against a real database.

Before you deploy, check that the site builds and lints:

```bash
npm run build
npm run lint
```

### Useful addresses while you work

| Address | What it does |
|---|---|
| `/?debug=1` | Shows frame rate, quality tier, story position and draw calls in the corner. It works on real phones too, including the Instagram and Facebook in-app browsers. |
| `/?tier=low` | Forces the lightest 3D quality. `high` and `mid` also work. |
| `/?time=3` | Freezes the film's idle motion (steam, ooze) at 3 seconds. Use it for screenshots. |
| `/?3d=0` | Shows the plain layout, without the 3D. |

The 3D falls back by itself:
- With reduced motion turned on, no WebGL2, data saver on, a 2G connection, or a phone held sideways (a landscape screen under 500 px tall), the page shows the plain layout: stacked sections with one still image per step. Slower phones get a lighter quality tier, and the quality drops further if frames run slow.
- If the 3D breaks after someone has started scrolling, the pinned layout stays and still images replace the film.

---

## Fill in before launch

### 1. `lib/site.ts`

`lib/site.ts` is the one file to edit. Anything left empty is hidden, so the site never shows a broken link or placeholder text.

| Field | Shows up as |
|---|---|
| `whatsappNumber` | WhatsApp buttons, the floating chat button, and "message us" after a sign-up |
| `instagramUrl`, `email` | Footer and Contact page |
| `fssaiLicence` | Footer, once the licence is issued |
| `legalName`, `postalAddress`, `privacyContactName` | Policy pages. The privacy law asks for these. |
| `ingredients` | The "What's inside" block. Copy it exactly as printed on the pack. |
| `microwaveTimings` | The wattage table on How to make it. It appears only when all three timings are filled in with tested values. |
| `faq.shelfLife`, `faq.storage`, `faq.deliveryArea` | FAQ answers. Each question appears once it has an answer. |
| `founder`, `story` | The founder block (it needs the photo, a description of the photo for screen readers, and the three lines) and the Our story page |
| `quotes` | Customer quotes. Use real ones only, with written consent. |

### 2. Product claims

Every claim on the site follows the brief. Keep it that way when editing copy:
- The only nutrition claim is "Protein-based". Never write healthy, guilt-free, sugar-free or anything similar.
- Timing is "about 2 minutes". Never give exact seconds, except in the tested wattage table.
- Allergens read "Contains milk, almond, wheat", exactly as on the pack.
- No invented reviews or numbers.

### 3. Policies

The Privacy, Terms, Refunds and Shipping pages are plain-language drafts. **Have a lawyer read them before the ads go live.** The privacy page rewrites its Meta and Google Sheet paragraphs by itself, depending on which of those features are switched on.

---

## Deploy on Vercel

1. Import the project on Vercel. It is a standard Next.js project, and `vercel.json` already puts the server code in Singapore (`sin1`), the closest region to Bengaluru.
2. Add the environment variables (next section) for **Production**. Redeploy after every change: a variable only reaches new deployments.
3. Turn on **Analytics** (Project > Analytics). The site already sends page views and the events listed below.
4. Add the domain, then redeploy. The site's links, share previews and "Tell a friend" link follow the project's production domain by themselves: the `.vercel.app` address until a custom domain is added, then that domain. To pin an address instead, set `NEXT_PUBLIC_SITE_URL` (for example `https://brukn.in`, with no slash at the end).
5. A business site needs the **Pro** plan: the free Hobby plan is for personal, non-commercial use only.
6. Add a **Firewall** rate-limit rule for `POST /api/waitlist`, for example 30 requests per minute per IP. The form has its own limit of 40 sign-ups per hour per network address (a clock hour), but the Firewall stops a flood before it costs any function time.

### Environment variables

`.env.example` explains every variable. These are the ones that matter:

| Variable | Needed | Notes |
|---|---|---|
| `DATABASE_URL` | **Yes** | Neon's **pooled** connection string (the host contains `-pooler`) for the role that **owns** the database. On a new server instance the site runs its set-up (create tables if missing), which needs the owner's rights even when the tables already exist. A rows-only role fails with `permission denied for schema public`. Without this variable the form shows "try again later" in production. |
| `IP_HASH_SALT` | Strongly recommended | Any long random string, set once and never changed. It scrambles network addresses for the rate limit. Generate one with `openssl rand -hex 32`. |
| `NEXT_PUBLIC_SITE_URL` | Optional on Vercel | Canonical links, sitemap, share previews. Empty: the project's production domain |
| `SHEET_WEBHOOK_URL`, `SHEET_WEBHOOK_SECRET` | Optional | Google Sheet copy of the list. See `docs/google-sheet-feed.md`. |
| `NEXT_PUBLIC_META_PIXEL_ID` | For Meta ads | Digits only |
| `META_CAPI_ACCESS_TOKEN` | For Meta ads | Sends the server-side copy of each sign-up (Conversions API) |
| `META_CAPI_TEST_EVENT_CODE` | Preview only | For Events Manager's Test events tab. Never set it in Production. |

The site is hosted on Vercel, which always sends the visitor's address to the code (`x-forwarded-for`). On any other host, make sure that header is set. Without it, every visitor shares one rate-limit bucket and Meta gets no IP address.

---

## The waitlist database (Neon)

The tables create themselves on the first sign-up. Even so, **run `db/schema.sql` once in the Neon SQL Editor before the ads start**: the first visitors then never wait for the set-up. It is safe to run more than once.

| Table | Holds |
|---|---|
| `waitlist_signups` | One row per person. `contact` is unique, so signing up twice keeps the first place in the queue. |
| `waitlist_consent_text` | Every version of the consent wording people agreed to |
| `waitlist_rate` | Scrambled network addresses for the rate limit. Kept for one day. |

To read or export the list, use Neon's **Tables** view, or this query in the SQL Editor:

```sql
SELECT id, created_at AT TIME ZONE 'Asia/Kolkata' AS joined, name, channel, contact, utm_source, utm_campaign
FROM waitlist_signups ORDER BY id;
```

### Editing the consent wording

The consent text lives in `lib/waitlist/consent.ts`. Its version is a fingerprint of the wording, so any edit creates a new version, and the database records which version each person agreed to.

Someone who opened the page before a deploy that changed the wording gets "This page has changed since you opened it. Please refresh it and try again." This is deliberate: nobody is recorded as agreeing to a text they never saw.

---

## Tracking

### Vercel Web Analytics

Page views, plus these events:

| Event | When | Properties |
|---|---|---|
| `story_scene` | The first time each scene of the film shows in a visit | `scene`: hero, craving, tear, pour, stir, microwave, gooey, end |
| `cta_click` | A "Join the waitlist" button is tapped | `location` |
| `waitlist_signup` | A sign-up succeeds | `channel` |
| `contact_start` | Someone opens WhatsApp or email from the Contact page | `via`, `topic` |

`story_scene` shows how far people watch, but it adds up to 8 events per full viewing. Check that your Analytics plan's event allowance covers the ad traffic, or remove the `onScene` line in `components/home/StoryRoot.tsx`.

### Meta Pixel and Conversions API

- With a Pixel ID set, the Pixel loads once the page is idle. It sends `PageView`, and `Lead` on sign-up.
- The server sends the same `Lead` through the Conversions API with the same event ID, so Meta counts it once. It only does so when the browser ran the tag or came from an ad (Meta's `_fbp` cookie or an ad-click ID), so a script posting straight to the form cannot feed fake leads to the ads.
- Neither copy carries the person's name, number or email, not even hashed: the consent wording says those are used for one thing only. The tag's automatic configuration is switched off in the code. **In Events Manager, open the Pixel's Settings and keep Automatic advanced matching off**, or the tag would read the form's fields by itself.
- Visitors can switch ad measurement off on the privacy page.
- A sign-up made before the page's scripts have loaded (a very slow phone) still saves through a plain form post. Meta is not told about it, because the visitor's choice could not be read yet.

---

## Checks after the first deployment

Run these against the production address. Preview deployments may sit behind Vercel's log-in, and then `curl` only gets the log-in page.

1. **Eight sign-ups at once.** This checks the set-up lock through Neon's pooler. First, take the consent version from the page:

   ```bash
   SITE=https://brukn.in   # your production address (the .vercel.app one until the domain is connected)
   V=$(curl -s "$SITE/" | grep -o 'name="consentVersion" value="[^"]*"' | head -1 | sed 's/.*value="//;s/"$//')
   for i in 1 2 3 4 5 6 7 8; do
     curl -s -X POST "$SITE/api/waitlist" -H 'content-type: application/json' -H "origin: $SITE" \
       -d "{\"name\":\"Race $i\",\"channel\":\"email\",\"contact\":\"race-$i@example.com\",\"consent\":true,\"consentVersion\":\"$V\",\"elapsedMs\":5000,\"noAds\":true}" &
   done; wait
   ```

   Expect eight answers with `"ok":true` and eight different `position` values. These count against the rate limit (40 per hour per network address).
2. The Google Sheet shows the test rows within seconds. Signing up again with the same contact adds no new row.
3. **On a phone, on mobile data, inside the Instagram app:** open the ad link and sign up with a real number. The page shows "You're number N on the list." The address bar must never show a name or number.
4. In Events Manager, with the test code set on a Preview deployment, open Test events. Expect `PageView` on load, then after a sign-up one `Lead` from the browser and one from the server, marked as de-duplicated. Open the browser `Lead`: it must list no customer information parameters (if it does, Automatic advanced matching is on in the Pixel's Settings: switch it off).
5. Vercel Analytics shows the visit and a `waitlist_signup` event.
6. On the privacy page, switch ad measurement off and reload. The page must make no request to `connect.facebook.net`.
7. The WhatsApp button opens a chat with the message filled in.
8. Delete the test rows from the database and from the Sheet:

   ```sql
   DELETE FROM waitlist_signups WHERE contact LIKE '%@example.com';
   ```

---

## Where things are

| Path | What |
|---|---|
| `app/` | Pages, the waitlist API (`app/api/waitlist/route.ts`), SEO files, `globals.css` |
| `components/` | Header, footer, waitlist form, the home page story markup (`components/home/`) |
| `lib/site.ts` | Settings and founder content |
| `lib/waitlist/` | Validation, the database, the consent text, the Sheet and Meta feeds |
| `lib/tracking.ts` | Pixel, Analytics events, the ad-measurement opt-out |
| `lib/story/` | The scroll controller: scene timing (`beats.js`), giant words, the night sheet, header colours |
| `lib/scene/` | The 3D film: `experience.js` (renderer and frame loop), `story.js` (poses every prop along the story), `shots.js` (the camera path), `timeline.js` (the choreography), `props/` (mug, sachet, kettle, microwave, cake...) |
| `db/schema.sql` | The database tables |
| `docs/google-sheet-feed.md` | Setting up the Google Sheet copy |

### Still images

`public/img/still-*.webp` are renders of the film itself, with transparent backgrounds. They appear in the plain layout and when the 3D stops partway through.

`still-hero.webp` has one more job. On phones it is shown at the exact spot where the 3D dessert will appear, until the 3D has drawn its first frame. This means a slow connection still shows the dessert straight away.

For that to line up, the image must be the film's first frame through the phone lens:
- a square, as wide as the screen;
- the rim of the mug 38% of the way down (`--poster-rim` in `app/globals.css`).

If you replace it with a photo, delete the poster rule in `globals.css` (the `@media (max-width: 859.98px)` block that sets `--poster-rim`).

### How the film works

- The page scroll sets one number, the story position `T`: 0 is the hero, then craving, tear, pour, stir, microwave, gooey, and 7 to 8 is the hand-off to the page.
- `timeline.js` turns `T` into every moving part: the sachet tear, the kettle tilt, the microwave door and so on.
- `story.js` poses the props from those values, and `shots.js` moves the camera along one continuous path.
- Everything is computed from `T` alone, so scrolling backwards plays the film in reverse.
- After 5 seconds with no input, the idle motion slows to a stop and rendering pauses, to save phone batteries.
- `lib/scene/three.js` lists the parts of three.js the film uses, so the rest stays out of the download. If you use a new `THREE.Something` in `lib/scene/`, add its name to that list: the build fails until you do.
