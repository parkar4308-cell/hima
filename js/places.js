// "Places to go": UAE camping spots and hiking trails (data/places.json, built by scripts/build_places.py).
// Prohibited, closed and dangerous places are never in the file. Approximate points get no Directions link.

export const PLACE_KINDS = [['all', 'All'], ['camp', 'Camping'], ['trail', 'Hiking'], ['spot', 'Nature spots']];
export const KIND_LABEL = { camp: 'Camping', trail: 'Hiking', spot: 'Nature spot' };

// Hidden gems: quieter spots that unlock once you earn points from Clean Exits, reports and events.
export const GEM_UNLOCK_POINTS = 30;
export function isLocked(p, points = 0) {
  return !!p.gem && (points || 0) < GEM_UNLOCK_POINTS;
}

export function filterPlaces(list, { kind = 'all' } = {}) {
  return (list || []).filter(p => kind === 'all' || p.kind === kind);
}

export function distanceKm(a, b) {
  const R = 6371, rad = x => x * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Nearest first when we know where the person is; otherwise Al Dhafra first, then rules-checked, then by name.
export function orderPlaces(list, here = null) {
  const dhafra = p => /Abu Dhabi/.test(p.emirate) && p.lng < 54.2 ? 0 : 1;
  return [...list].sort((a, b) => {
    if (here) return distanceKm(here, a) - distanceKm(here, b);
    return dhafra(a) - dhafra(b) || (a.status === 'ok' ? 0 : 1) - (b.status === 'ok' ? 0 : 1) || a.name.localeCompare(b.name);
  });
}

export function directionsUrl(p) {
  return p.approx ? null : `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`;
}

export function mapHash(p) {
  return `#/map?lat=${p.lat}&lng=${p.lng}&place=${encodeURIComponent(p.slug)}`;
}

export function placeFacts(p) {
  const facts = [];
  if (p.kind === 'trail') {
    if (p.length_km) facts.push(`${p.length_km} km`);
    if (p.difficulty && !/not stated|n\/a/i.test(p.difficulty)) facts.push(p.difficulty);
  } else if (p.designated) {
    facts.push('Official campsite');
  }
  if (p.season) facts.push(p.season.replace(/\.$/, ''));
  return facts;
}

// Small line drawings by terrain, in the app palette. Shown when a place has no photo;
// place photos are openly licensed Wikimedia Commons files, credited with author and licence.
const ART = {
  dune: '<path d="M0 70 C40 40 70 38 110 58 C140 72 170 50 200 44 L200 100 L0 100Z" fill="#D9C7A4"/><path d="M0 86 C50 66 100 74 140 84 C170 90 190 82 200 80 L200 100 L0 100Z" fill="#C9B489"/><circle cx="160" cy="24" r="10" fill="#B7791F"/>',
  desert: '<path d="M0 74 C60 62 120 66 200 58 L200 100 L0 100Z" fill="#D9C7A4"/><path d="M58 74 v-22 M58 60 h-8 v-8 M58 64 h7 v-10" stroke="#2F6B3F" stroke-width="4" fill="none" stroke-linecap="round"/><circle cx="160" cy="24" r="10" fill="#B7791F"/>',
  beach: '<path d="M0 58 C50 52 150 64 200 56 L200 100 L0 100Z" fill="#0E5A6E" opacity=".85"/><path d="M0 76 C60 68 130 82 200 72 L200 100 L0 100Z" fill="#D9C7A4"/><circle cx="40" cy="26" r="10" fill="#B7791F"/>',
  mountain: '<path d="M0 100 L52 36 L84 70 L120 22 L200 100Z" fill="#5C665F"/><path d="M120 22 L134 40 L112 46Z" fill="#EEF0EA"/><circle cx="168" cy="22" r="9" fill="#B7791F"/>',
  lake: '<path d="M0 66 C60 58 140 60 200 66 L200 100 L0 100Z" fill="#C9B489"/><ellipse cx="100" cy="76" rx="64" ry="11" fill="#0E5A6E" opacity=".8"/><path d="M30 64 v-14 M36 64 v-10" stroke="#2F6B3F" stroke-width="3" stroke-linecap="round"/>',
  trail: '<path d="M0 70 C60 60 140 64 200 56 L200 100 L0 100Z" fill="#D9C7A4"/><path d="M20 98 C60 84 80 78 110 74 C140 70 160 64 190 58" stroke="#17201D" stroke-width="3" stroke-dasharray="6 6" fill="none"/>',
};
ART.island = ART.beach;
ART.wetland = ART.lake;

export function terrainSvg(terrain) {
  const body = ART[terrain] || ART.desert;
  return `<svg viewBox="0 0 200 100" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false"><rect width="200" height="100" fill="#EEF0EA"/>${body}</svg>`;
}

export async function loadPlaces(fetchImpl = globalThis.fetch) {
  const res = await fetchImpl('data/places.json');
  if (!res.ok) throw new Error('places ' + res.status);
  return (await res.json()).places || [];
}
