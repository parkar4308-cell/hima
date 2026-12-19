// "Help research": open, community-driven research people in the UAE can join.
// Hand-picked from the citizen science research notes for Hima (Dec 14, 2026).
// The app only links out: it never creates accounts, holds tokens or submits for anyone.

export const UAE_PLACE = 7359;          // iNaturalist: United Arab Emirates
export const ABU_DHABI_PLACE = 12981;   // iNaturalist: Abu Dhabi emirate

export const ID_GROUPS = [
  ['Aves', 'Birds'],
  ['Reptilia', 'Reptiles'],
  ['Mammalia', 'Mammals'],
  ['Actinopterygii', 'Fish'],
  ['Insecta', 'Insects'],
  ['Plantae', 'Plants'],
];

// iNaturalist's own Identify page, filtered. People sign in there with their own account.
export function identifyUrl({ place = UAE_PLACE, group = null } = {}) {
  const p = new URLSearchParams({ place_id: String(place), quality_grade: 'needs_id' });
  if (group) p.set('iconic_taxa', group);
  return `https://www.inaturalist.org/observations/identify?${p}`;
}

export function needsIdCountUrl({ place = UAE_PLACE, group = null } = {}) {
  const p = new URLSearchParams({ place_id: String(place), quality_grade: 'needs_id', per_page: '0' });
  if (group) p.set('iconic_taxa', group);
  return `https://api.inaturalist.org/v1/observations?${p}`;
}

// Public read API, no key. Cached for an hour per session to stay far under the rate limit.
export async function needsIdCount(opts = {}, fetchImpl = globalThis.fetch) {
  const url = needsIdCountUrl(opts);
  const key = 'inat-count:' + url;
  try {
    const hit = JSON.parse(globalThis.sessionStorage?.getItem(key) || 'null');
    if (hit && Date.now() - hit.at < 3600_000) return hit.n;
  } catch { /* private mode */ }
  const res = await fetchImpl(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error('iNaturalist ' + res.status);
  const n = (await res.json()).total_results ?? null;
  try { globalThis.sessionStorage?.setItem(key, JSON.stringify({ n, at: Date.now() })); } catch { /* full */ }
  return n;
}

// Sections shown on the Help research screen, in order.
export const SECTIONS = [
  {
    id: 'projects',
    title: 'Join a UAE project on iNaturalist',
    note: 'Your sightings join the project automatically when they fall inside it.',
    items: [
      { name: 'Birds in the UAE', what: 'The largest UAE project: over 119,000 bird records.', url: 'https://www.inaturalist.org/projects/birds-in-united-arab-emirates' },
      { name: 'UAE Blue Carbon Biodiversity', what: 'Mangroves, seagrass and salt marsh life along the coast.', url: 'https://www.inaturalist.org/projects/uae-blue-carbon-biodiversity' },
      { name: 'Biodiversity of the UAE', what: 'Every wild species in the country, all groups.', url: 'https://www.inaturalist.org/projects/biodiversity-of-united-arab-emirates' },
      { name: 'City Nature Challenge 2027: Dubai', what: 'Worldwide bioblitz, Apr 30 to May 3, 2027. Practise now.', url: 'https://www.inaturalist.org/projects/city-nature-challenge-2027-dubai' },
    ],
  },
  {
    id: 'tonight',
    title: 'On a camping night',
    note: 'Dark Al Dhafra skies are rare data. These take 10 minutes.',
    items: [
      { name: 'Globe at Night', what: 'Count the stars you can see to measure light pollution. Next window: Dec 30, 2026 to Jan 8, 2027. Open data (CC BY 4.0).', url: 'https://globeatnight.org/' },
      { name: 'NASA GLOBE Observer', what: 'Photograph clouds and land cover for NASA scientists. Free app, own account.', url: 'https://observer.globe.gov/' },
    ],
  },
  {
    id: 'birds',
    title: 'Birds',
    items: [
      { name: 'eBird: UAE', what: 'Checklists here feed the UAE Bird Recorder every month.', url: 'https://ebird.org/region/AE' },
      { name: 'Report a rare bird', what: 'Emirates Bird Records Committee: rare sightings and decisions.', url: 'https://www.uaebirding.com/ebrc' },
    ],
  },
  {
    id: 'litter',
    title: 'Litter and clean-ups',
    items: [
      { name: 'Sahim (EAD and Emirates Nature-WWF)', what: 'Abu Dhabi\'s citizen science programme for litter. Join through volunteers.ae.', url: 'https://ead.gov.ae/en/Join-the-Movement/Communities/Sahim' },
      { name: 'Leaders of Change', what: 'Emirates Nature-WWF volunteer events, including camera trapping.', url: 'https://www.leadersofchange.ae/' },
      { name: 'Clean Swell (Ocean Conservancy)', what: 'Log beach litter in 44 standard categories for the global clean-up database.', url: 'https://oceanconservancy.org/clean-swell-faq/' },
    ],
  },
  {
    id: 'home',
    title: 'From home',
    items: [
      { name: 'Zooniverse nature projects', what: 'Classify camera-trap and plankton images online.', url: 'https://www.zooniverse.org/projects?discipline=nature' },
      { name: 'Monsoon Voyages', what: 'Transcribe old Indian Ocean ship weather logs for climate science.', url: 'https://www.zooniverse.org/projects/p-teleti/monsoon-voyages/about/faq' },
    ],
  },
];

// Safety numbers: these are calls, not data.
export const HOTLINES = [
  { name: 'Stranded turtle or dugong (Abu Dhabi, EAD)', tel: '800555', label: '800 555' },
  { name: 'Turtle in trouble (Dubai Turtle Rehabilitation Project)', tel: '800887853', label: '800 TURTLE (800 887853)' },
];
