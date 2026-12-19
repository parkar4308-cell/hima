# Hima (حمى): leave your camp clean, protect what lives there

## Working core: video and live demo

- **Demo video:** https://drive.google.com/file/d/1kQcKG03TtEa8uRZNg6kCiI1OKZRwr99N/view
- **Live demo (open on your phone):** https://hima-dhafra.vercel.app

**Judges: start with [JUDGES.md](JUDGES.md)** (2-minute walkthrough, data-flow diagram, what is live vs sample, what already exists, known limits).

## Changes since Milestone 3

Milestone 3 closed on Dec 15, 2026 at 23:59. Commits since then:

- `4620d4d` (Dec 17, 2026): MIT licence and Milestone 3 test results added to this README.
- Dec 19, 2026: added [JUDGES.md](JUDGES.md) and brought this README up to date (migration range, stale next steps, judge links).
- `b3f26e9` (Dec 19, 2026): the app now opens offline after one visit (service worker caches the app and its libraries); event links accept only https; records queue offline only on real network errors; friendly error messages; photos capped at 650 KB.
- `6e50b55` (Dec 19, 2026): Home draws at once with a 3-step "How Clean Exit works" strip; Clean here first shows only this site; Places lists Al Dhafra and open spots first; map legend; Save stays off until a photo and type are chosen; check-in and Clean Exit ignore double taps and keep the photo on retry.
- `22a2123` (Dec 19, 2026): removed 30 wrong or reused place photos and replaced 11 (66 places now have a credited Wikimedia Commons photo).
- `eb28a35` (Dec 19, 2026): removed the Jebel Yibir summit (military, closed to the public), added a permit note to Fossil Rock, and a judge step for the AI photo hint.
- `7ca63f6` (Dec 19, 2026): stronger borders and badges for outdoor contrast; sheets are real dialogs (Escape, focus, stacking); a countdown before Clean Exit opens; clear offline notices instead of "no trip" or "0 points".

A hima is the traditional Arabian commons that the people who use it guard together. Hima turns campers and beach visitors in Al Dhafra into that guard: they log litter and wildlife where they stand, prove they left their pitch clean, and give researchers data they can use.

- **Live app:** https://hima-dhafra.vercel.app (backup: https://parkar4308-cell.github.io/hima/)
- **Event:** Tatweer Hackathon Edition 2, Track 1: Environment. Team: import Innovation.
- **Formerly:** Dhafra Watch. The check-out step is called **Clean Exit**.

## The problem

Al Dhafra's beaches, dunes and islands are visited by thousands of campers, and litter left at camps and on the shore reaches turtles, birds and desert animals. Cleaning crews and volunteers have limited time, and a litter map alone does not say which spots matter most for wildlife. Researchers cannot be at every beach, but visitors already are.

## What Hima does

**For campers and visitors**
- **Log what you find.** Photograph litter or an animal. The record is placed where you stand: the database refuses records made away from the place they describe.
- **Clean Exit.** Check in at a camp with a before photo, check out with an after photo and an honest answer (left clean or litter left). Rules check distance, time, GPS quality and that the photos differ. The answer is labelled self-reported.
- **Map.** English labels, blurred public records, nearby bins and recycling from OpenStreetMap, and live research-grade wildlife from iNaturalist in the area you are looking at.
- **Places to go.** 97 places across all 7 emirates: 31 camping spots, 24 hiking trails and 42 nature spots, with sources (66 with Wikimedia Commons photos, credited). Closed, banned and dangerous places are left out; approximate locations are labelled. 5 quieter "hidden gem" spots unlock once you earn points.
- **Help research.** A live count of UAE wildlife photos on iNaturalist waiting for an ID (over 47,000), with links to identify them, UAE projects to join, night-sky counts (Globe at Night), and turtle and dugong emergency numbers.
- **Events.** Environment events, a link or flyer import that fills in the details, and a list of UAE organisers to find more.
- **Passport.** Points, streaks and badges for real actions, with daily limits. Points unlock hidden-gem camping spots and count toward a weekly leaderboard (nicknames only), so leaving clean gets you somewhere better next trip.

**For researchers**
- Exact locations of sensitive species (the public only sees a blurred area), a review queue, priority lists, and a logged Darwin Core CSV export.
- **Clean here first:** open litter is ranked by how many wildlife sightings are within 5 km (`rank.js`, deterministic, no AI).
- **Optional animal re-ID:** compares a sighting's photo with tagged individuals (MegaDescriptor-L-384). It is a researcher add-on, off by default and outside the camper loop. The challenge brief listed individual animal identification as excluded for our team, and we state that openly.

## Privacy and fair play

- Sensitive species are blurred to a 0.2° cell on public maps; exact points are readable by researchers only (Row Level Security).
- Spots started by visitors are rounded to about 1 km in public, so nobody's home is exposed.
- Records, confirmations, clean-ups and event check-ins only count where you stand (server-side distance checks, migrations `0014`, `0017`, `0018`).
- Daily caps on points, one photo per clean-up, points only at approved events, no points for your own event.
- Photos are taken live in the app with location data stripped; people are asked not to photograph faces or car plates.
- **Known limit:** phone GPS can be faked by a determined person. Rough GPS is saved as casual quality so researchers can filter it.

## How it is built

| Part | Choice |
|---|---|
| App | Static installable web app (vanilla JS modules, Leaflet), works offline with a draft queue |
| Hosting | Vercel, auto-deploys from the `platform` branch |
| Data | Supabase (Postgres, PostGIS, Row Level Security, storage) |
| Server functions | `suggest` (Gemini photo hints, OpenRouter Qwen2.5-VL fallback), `event-scout` (event import, allowlisted, capped), `reid-match` |
| Re-ID model | Modal (CPU, scales to zero, token-protected) |
| Map tiles | Esri World Street Map; bins and recycling from OpenStreetMap |
| Wildlife | iNaturalist public API (research grade, Creative Commons photos only) |

Running cost on free tiers: zero for the app, database and hosting; the Gemini and Modal free allowances cover pilot use.

**Data licences:** OpenStreetMap data ODbL; iNaturalist observations and photos keep their own licences and credits; public Hima exports are CC BY 4.0 with sensitive species generalised.

## Setup

1. **Database:** in the Supabase SQL editor, run every file in [`supabase/migrations/`](supabase/migrations/) in number order (`0001` to `0019`).
2. **Checks** (each rolls back and prints pass or fail): [`rls_check_0011.sql`](supabase/tests/rls_check_0011.sql), [`presence_check.sql`](supabase/tests/presence_check.sql), [`integrity_check.sql`](supabase/tests/integrity_check.sql).
3. **No demo data on the live project.** `supabase/seed_demo.sql` is for local development only.
4. **Server function secrets** (Supabase, Edge Functions, Secrets): `GEMINI_API_KEY`; optional `OPENROUTER_API_KEY`, `GEMINI_MODEL`, `EVENT_FEED_URLS`, `EVENT_URL_ALLOWLIST`; for re-ID `REID_SPACE_URL` and `HF_TOKEN`.
5. **Re-ID service (optional):** `modal secret create dhafra-reid REID_TOKEN=<random>`, then `python -m modal deploy supabase/reid/modal_app.py`. Matches below 0.55 similarity are never shown. Model licence: CC BY-NC 4.0, research use.
6. **Places data:** `python scripts/build_places.py <research folder>` rebuilds `data/places.json`.
7. **Limits:** 30 AI photo suggestions and 10 event imports per person per day.

## Tests

```bash
node test.js
node points.test.js
node tests/export.test.mjs
node tests/passport.test.mjs
node tests/nearby.test.mjs
node tests/inat.test.mjs
node tests/places.test.mjs
```

All 7 suites pass (checked Dec 19, 2026). `tests/inat.test.mjs` makes a live network call.

## Testing with real people (Milestone 3, passed)

Tested on Dec 15, 2026, by real people on their own phones.

**Hands-on testers**
- **2 students on early builds.**
  - One got stuck in the camera. We added Back and Close buttons the same day (`js/camera.js`).
  - The other said "no one will do it unless forced". We added the hidden-gem reward: points unlock quieter camping spots (`js/places.js`).
- **Location failed on one of our iPhones.** The app now explains why location failed and shows the steps to fix it (`js/geo.js`, `js/views-shared.js`).
- **Testers said the home screen was "confusing", and "a tourist won't spend this much time".** Home now states the problem in one line and offers one main action (`js/views.js`).

**Feedback form:** 4 more people answered our feedback form. Average scores out of 5:

| Question | Score |
|---|---|
| Checking in was easy | 4.5 |
| Adding a record was easy | 4.25 |
| I trust the map | 4.75 |
| I understood the app in the first minute | 3.75 (weakest) |

One tester wrote: "Nothing everything was crystal clear."

**What we learned:** the first minute is the hardest part. Home was already simplified on Dec 15 (`7faca6a`) before the form answers came in, and first-minute understanding is still our lowest score.

## Status and known gaps (Dec 19, 2026)

- **Deployed and checked:**
  - The app on Vercel.
  - The database rules, verified with rolled-back tests.
  - The AI suggestion and event import functions.
  - Re-ID on Modal: a stored embedding was checked end to end.
- **Tested on real phones:** testers' own phones on Dec 15 (see above).
- **Not yet field-tested at a real camp:**
  - readability in outdoor sunlight
  - GPS lock time in the desert
  - offline sync after reconnecting
- **Events:** most UAE environment organisers publish no calendar feed, so events are added by pasting a link or flyer; the daily scan reads the few feeds that exist.
- **Next:**
  - a field test at a real camp in Al Dhafra
  - a local Al Dhafra partner that asks campers for a Clean Exit (see "Who runs it" in [JUDGES.md](JUDGES.md))
  - Clean Exit and check-in that queue offline (today only reports do)
  - an Arabic interface

## License

The code is open source under the [MIT License](LICENSE).
- Public Hima data exports are CC BY 4.0, with sensitive species generalised.
- OpenStreetMap data is ODbL.
- iNaturalist observations and photos keep their own licences and credits.
- The optional re-ID model (MegaDescriptor) is CC BY-NC 4.0, for research use.
