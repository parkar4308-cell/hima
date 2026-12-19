import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { filterPlaces, orderPlaces, directionsUrl, mapHash, placeFacts, terrainSvg, distanceKm } from '../js/places.js';
import { identifyUrl, needsIdCountUrl, needsIdCount, SECTIONS, HOTLINES } from '../js/research-links.js';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('ok - ' + name); };
const places = JSON.parse(readFileSync(new URL('../data/places.json', import.meta.url))).places;

await ok('places file never contains banned, closed or dangerous places', () => {
  assert.ok(places.length >= 20);
  for (const p of places) {
    assert.ok(['ok', 'check'].includes(p.status), p.slug);
    assert.ok(Number.isFinite(p.lat) && Number.isFinite(p.lng), p.slug);
    assert.ok(/^https?:\/\//.test(p.source), p.slug);
  }
  for (const banned of ['sir-bani-yas', 'khor-kalba', 'stairway-to-heaven', 'wadi-wurayah', 'wadi-khammed', 'mleiha-national-park', 'rak-jebel-yibir'])
    assert.ok(!places.some(p => p.slug === banned), banned);
});

await ok('approximate points get no directions link', () => {
  for (const p of places) {
    if (p.approx) assert.equal(directionsUrl(p), null, p.slug);
    else assert.match(directionsUrl(p), /google\.com\/maps\/dir/);
  }
});

await ok('kind filter and ordering', () => {
  assert.ok(filterPlaces(places, { kind: 'trail' }).every(p => p.kind === 'trail'));
  assert.ok(filterPlaces(places, { kind: 'camp' }).every(p => p.kind === 'camp'));
  const first = orderPlaces(places)[0];
  assert.match(first.emirate, /Abu Dhabi/);
  const mirfa = { lat: 24.1225, lng: 53.4415 };
  const near = orderPlaces(places, mirfa);
  assert.ok(distanceKm(mirfa, near[0]) <= distanceKm(mirfa, near[near.length - 1]));
});

await ok('map hash, facts and art', () => {
  const p = places.find(x => x.kind === 'trail' && x.length_km);
  assert.match(mapHash(p), /^#\/map\?lat=[\d.]+&lng=[\d.]+&place=/);
  assert.ok(placeFacts(p).some(f => /km/.test(f)));
  assert.match(terrainSvg('beach'), /^<svg/);
  assert.match(terrainSvg('unknown-type'), /^<svg/);
});

await ok('identify links go to iNaturalist with filters', () => {
  const u = new URL(identifyUrl({ group: 'Aves' }));
  assert.equal(u.hostname, 'www.inaturalist.org');
  assert.equal(u.searchParams.get('place_id'), '7359');
  assert.equal(u.searchParams.get('quality_grade'), 'needs_id');
  assert.equal(u.searchParams.get('iconic_taxa'), 'Aves');
  assert.equal(new URL(needsIdCountUrl()).searchParams.get('per_page'), '0');
});

await ok('needs-ID count reads total_results', async () => {
  const n2 = await needsIdCount({ group: 'Reptilia' }, async () => ({ ok: true, json: async () => ({ total_results: 423 }) }));
  assert.equal(n2, 423);
});

await ok('every help link is https and hotlines are numbers', () => {
  for (const s of SECTIONS) for (const i of s.items) assert.match(i.url, /^https:\/\//, i.name);
  for (const h of HOTLINES) assert.match(h.tel, /^\d+$/);
});

console.log(`${n} passed`);

// Hidden gems lock below the points threshold
{
  const { isLocked, GEM_UNLOCK_POINTS } = await import('../js/places.js');
  const gem = { gem: true }, open = { gem: false };
  if (!isLocked(gem, 0) || isLocked(gem, GEM_UNLOCK_POINTS) || isLocked(open, 0)) { console.error('FAIL gem lock'); process.exit(1); }
  console.log('PASS gem lock');
}
