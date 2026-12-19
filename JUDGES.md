# Hima: notes for the judges

Tatweer Hackathon Edition 2, Track 1: Environment. Team: import Innovation.

## In one paragraph

Hima is a phone web app for people who camp on Al Dhafra's beaches and dunes. A camper checks in at their pitch with a before photo and, when leaving, does a **Clean Exit**: an after photo and an honest answer about whether litter was left. The database, not the phone, checks that the check-out happened near the check-in, after a minimum time, with usable GPS and with a different photo, and marks the result pass, fail or "needs a check". Campers can also log litter and wildlife where they stand. Open litter is then ranked by how many wildlife sightings are within 5 km, so clean-up crews know where to go first, and researchers get a Darwin Core CSV export with sensitive species protected.

## Try it in 2 minutes

- **Live app:** https://hima-dhafra.vercel.app (open on a phone; no install or email needed)
- **Demo video:** https://drive.google.com/file/d/1kQcKG03TtEa8uRZNg6kCiI1OKZRwr99N/view

1. Open the link and pick a nickname (anonymous account, no email).
2. Tap **Report litter or wildlife**, allow camera and location, take a photo of litter or an animal, then tap **Use AI guess** to see the AI name the litter type or species (or pick a tag yourself) and save. Save stays off until a photo and type are set.
3. Tap **Camping here? Check in**, take a before photo.
4. Wait 2 minutes, then tap **Leaving? Do your Clean Exit** and take an after photo. You will see the rule result and points.
5. Open **Map** to see your record, bins and recycling, and nearby iNaturalist wildlife. Open **Passport** for points and the weekly leaderboard.

Records only save where you physically are. If you are far from any known site, check-in asks before starting a new spot at your location.

### Testing tips for judges

- Use a phone, outdoors if you can. Clean Exit needs GPS accuracy of 100 m or better; indoors or on a laptop the result will usually be "needs a check" rather than pass.
- Wait at least 2 minutes between check-in and Clean Exit, and stay within 150 m of where you checked in.
- Check-in and Clean Exit need a data signal. Litter and wildlife records are queued on the phone if there is no signal and sent later.
- If the AI hint does not appear within 15 seconds, pick the tag by hand; saving still works.
- The web app is the supported way to try Hima. Our team also built an Android APK wrapper, but it is not linked here and we have not tested it, so please use the live link.

## How data flows

```mermaid
flowchart LR
  P["Phone PWA<br/>(index.html, js/)<br/>live camera, GPS, offline draft queue"]
  subgraph SB["Supabase"]
    DB["Postgres + PostGIS<br/>Row Level Security<br/>presence triggers, points ledger"]
    ST["Storage bucket: photos"]
    EF["Edge Functions<br/>suggest / event-scout / reid-match"]
  end
  G["Google Gemini API<br/>(OpenRouter Qwen2.5-VL fallback)"]
  M["Modal<br/>MegaDescriptor-L-384"]
  I["iNaturalist public API"]
  O["OpenStreetMap<br/>(snapshot + Overpass)"]
  R["Researcher<br/>Darwin Core CSV"]

  P -- "records, check-in, Clean Exit<br/>(RLS + server distance/time checks)" --> DB
  P -- "photos (EXIF stripped)" --> ST
  P -- "photo hint, event import" --> EF
  EF -- "suggest, event-scout" --> G
  EF -- "reid-match (researchers only)" --> M
  EF --> DB
  I -- "research-grade sightings" --> P
  O -- "bins and recycling" --> P
  DB -- "exact records, logged export" --> R
```

How it is stored: `sites` (camp sites and visitor spots), `trips` (check-in and Clean Exit), `reports` (public litter and wildlife, sensitive species blurred) with `report_exact` (exact points, researchers only), `points_ledger` (server-written points), `events`, and `inat_cache`. Schema: `supabase/migrations/0001` to `0019`.

## What is new, and where to see it

| Idea | Where in the code |
|---|---|
| **Presence enforced by the database.** A record or check-in is refused if you are outside the site radius (plus GPS error, capped at 100 m). A modified client cannot skip it. | `supabase/migrations/0014_site_presence.sql` (`site_presence_ok`, triggers on `reports` and `trips`) |
| **Clean Exit rules.** Check-out must be within 150 m of check-in, after the minimum time, within 7 days, with GPS accuracy of 100 m or better, and with a different photo hash. Result is pass, fail or needs a check, labelled self-reported. | `supabase/migrations/0005_trips.sql` (rules), `0003_config_sites_taxa.sql` (`notrace` settings), `js/views.js` (`checkout`, `showResult`) |
| **Points are presence-checked and capped per account.** Confirmations, clean-ups and event check-ins need presence and a time window. Daily caps: 2 Clean Exits, 10 confirmations, 5 clean-ups, 2 event check-ins, 5 new visitor spots. Reused photos are refused. No points for your own event. | `supabase/migrations/0017_integrity.sql`, `0018_integrity_2.sql` |
| **"Clean here first" ranking.** Open litter is sorted by wildlife sightings within 5 km, ties broken by the closest animal. Plain code, no AI. | `rank.js`, used in `js/views-shared.js` (`rankOpenLitter`), tested in `test.js` |
| **Sensitive species protected.** Public maps show a 0.2 degree cell; exact points are readable by researchers only. | `0006`-`0008` migrations, `js/views-shared.js` (`sensitiveCellLayer`) |
| **Researcher export.** Darwin Core CSV (logged) and a public CC BY 4.0 CSV with observer IDs removed. | `js/export.js`, `tests/export.test.mjs` |
| **Weekly leaderboard** (a tester's idea), nicknames only, with opt-out. | `supabase/migrations/0019_leaderboard.sql`, `js/views.js` |

## What is live, what is sample, what is simulated

| Part | Status | Notes |
|---|---|---|
| App on Vercel | Live | Auto-deploys from the `platform` branch |
| Accounts, records, trips, points, leaderboard | Live | Real Supabase project. No demo data is loaded there; records come from us and our testers |
| AI photo hint (`suggest`) | Live, can fail | Needs the Gemini key; falls back to OpenRouter. 15 s timeout, then manual tagging, which always works. 30 per person per day |
| Event import (`event-scout`) | Live, limited | Link or flyer import via Gemini, allowlisted hosts, 10 per person per day. Most UAE organisers publish no feed, so the daily scan finds little |
| iNaturalist wildlife overlay and "Help research" count | Live | Public API, research-grade only; falls back to a cached copy if the API fails |
| Bins and recycling | Sample (snapshot) + live fallback | `data/osm_waste_uae.json` fetched from OpenStreetMap on Dec 14, 2026; live Overpass query if needed |
| Places to go | Researched static list | `data/places.json`: 97 places in all 7 emirates (31 camping, 24 hiking, 42 nature spots), each with a source; some locations are approximate and labelled. 7 are in Al Dhafra |
| Clean Exit minimum time | Demo setting | Set to 2 minutes so testers could finish in one sitting (`0003`); meant to be about 120 minutes at a real camp |
| Animal re-ID | Optional, researcher only | Deployed on Modal and checked end to end with one stored embedding. Off unless `REID_SPACE_URL` is set. Not part of the camper loop |
| `supabase/seed_demo.sql` | Simulated | Local development only, never loaded on the live project |
| Offline fallback site coordinates | Sample | `js/data.js` `FALLBACK_COORDS` has 4 Al Dhafra sites for when the site list cannot load |

## Run it locally

The app is static files with no build step.

```bash
git clone https://github.com/parkar4308-cell/hima
cd hima
python -m http.server 8080
# open http://localhost:8080
```

By default it talks to our live Supabase project (`js/config.js`), which allows `http://localhost`. To use your own backend:

1. Create a Supabase project and run every file in `supabase/migrations/` in number order (`0001` to `0019`) in the SQL editor.
2. Optional checks (each rolls back and prints pass or fail): `supabase/tests/rls_check_0011.sql`, `presence_check.sql`, `integrity_check.sql`.
3. Deploy the Edge Functions in `supabase/functions/` and set `GEMINI_API_KEY` (optional: `OPENROUTER_API_KEY`, `GEMINI_MODEL`, `EVENT_FEED_URLS`, `EVENT_URL_ALLOWLIST`, `REID_SPACE_URL`).
4. Put your project URL and publishable key in `js/config.js`.

Tests (Node, no install needed; `tests/inat.test.mjs` makes a live network call):

```bash
node test.js; node points.test.js
for f in tests/*.test.mjs; do node "$f"; done
```

All 7 suites passed on Dec 19, 2026.

## AI tools used

**In the product**
- Google Gemini (`gemini-3.5-flash-lite`, then `gemini-3-flash-preview`): suggests a litter or wildlife tag from a photo, and reads event links or flyers. `supabase/functions/suggest/`, `supabase/functions/event-scout/`.
- Qwen2.5-VL 7B through OpenRouter: fallback for photo hints when Gemini fails.
- MegaDescriptor-L-384 (BVRA), run on Modal: optional animal re-identification for researchers. Licence CC BY-NC 4.0.
- The "Clean here first" ranking and every Clean Exit and points rule are plain code, not AI.

**In building it**
- We used AI coding assistants throughout: Claude Code (Anthropic) and Google Antigravity (Gemini models). They wrote much of the code and helped review it (for example, migration `0018` came out of an Antigravity review). We chose the features, tested the app ourselves and with real people, and checked the results.
- On Dec 19, 2026 we also used Claude Code and Antigravity to run a final evaluation of the app (UI, logic and business fit) and to make the fixes and documentation listed under "Changes since Milestone 3" in the README, including this file.

## What already exists, and how Hima is different

| Existing tool | What it does | Overlap with Hima |
|---|---|---|
| Sahim (Environment Agency Abu Dhabi with Emirates Nature-WWF) | Citizen science app in Abu Dhabi for recording litter and waste on beaches and land; records go to EAD | Same emirate, same litter logging |
| Litterati | Geotagged litter photos tagged by object, material and brand; open data | Litter logging |
| Marine Debris Tracker | Logs debris with GPS; open data at the University of Georgia | Litter logging |
| iNaturalist | Wildlife observations; hides sensitive species in a box of about 0.2 by 0.2 degrees | Wildlife records and species blurring |

Sources (opened Dec 14, 2026): [Sahim launch](https://www.mediaoffice.abudhabi/en/technology/environment-agency-abu-dhabi-launches-all-new-sahim-app-encourage-community-driven-environmental-and-conservation-research/), [Litterati FAQ](https://www.litterati.org/app-faqs), [Marine Debris Tracker](https://apps.apple.com/us/app/id432758761), [iNaturalist sensitive species](https://help.inaturalist.org/en/support/solutions/articles/151000233080-how-does-inaturalist-protect-the-locations-of-sensitive-species-).

What Hima adds:
- **Proof that a camp pitch was left clean.** None of the tools above has a before and after check-out at a camp. Clean Exit is checked on the server (distance, time, GPS quality, different photos).
- **Records count only where you stand**, enforced in the database.
- **Litter ranked by nearby wildlife**, so crews start where animals are most exposed.

We do not claim species blurring as new; we reuse iNaturalist's idea inside a litter workflow. Hima could feed Sahim rather than compete with it: the export is in Darwin Core, a standard format. We have not confirmed whether Sahim records wildlife.

## Who runs it and who pays (plan, not done yet)

This section is a plan. We have no partner or operator yet.

- **The key assumption:** campers will not do Clean Exit just to help. A tester told us so ("no one will do it unless forced"). Clean Exit needs an organisation that asks for it, for example as part of check-out at a managed camp site, a permit or deposit return, or entry to a clean-up event.
- **Who could run it:** a camp operator, the municipality or a clean-up group in Al Dhafra. Our first goal is one site for one camping season.
- **Who benefits:** campers (a quick way to show they left clean), clean-up crews (where to go first), researchers (wildlife and litter records with exact locations kept private).
- **What it costs now:** nothing. The app, database, hosting and AI run on free tiers (Vercel, Supabase, Gemini, Modal), and AI is optional because manual tagging always works.
- **What it would cost at scale:** not estimated yet. A pilot at one site should stay inside free tiers; more sites would need paid Supabase and Gemini plans, paid by the operator.
- **How we would measure impact in a pilot (planned):** share of Clean Exits that pass, and open litter reports at the site before and after clean-ups.

## Known limits

- **GPS can be faked** by a determined person. Server checks stop casual cheating, not a spoofed phone. Rough GPS is saved as casual quality so researchers can filter it.
- **Throwaway accounts.** Camper accounts are anonymous (nickname only), so one person could make several accounts. Caps are per account, so this can inflate the leaderboard.
- **Not yet tested at a real camp.** Our testers used it on their own phones on Dec 15, 2026, not in Al Dhafra. Sunlight readability, GPS lock time in the desert and offline sync after reconnecting are untested.
- **Clean Exit is self-reported.** The rules check where and when, not whether the pitch is really clean; "needs a check" results wait for a person.
- **Check-in and Clean Exit need signal.** Only litter and wildlife reports are queued offline.
- **Hidden-gem lock is client-side.** The 5 quieter spots unlock at 30 points in the app, but their coordinates are in the public `data/places.json`. It is a reward, not protection.
- **Places to go covers the whole UAE**; only 7 of the 97 places are in Al Dhafra.
- **English only.** The database has Arabic name fields, but the interface is not translated yet.
