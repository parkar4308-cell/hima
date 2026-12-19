// Core camper screens: Home (#/), Site Detail (#/site/:slug), Public Map (#/map),
// Add Capture (#/add), Check-in (#/checkin/:slug), Check-out (#/checkout) + Result, Start (#/start), Passport (#/passport).
import { el, say, render, busy, setTopbar, openSheet, typeBadge, statusPill, relTime, fmtWhen, friendlyError } from './ui.js';
import { takePhoto } from './camera.js';
import { getFix } from './geo.js';
import * as D from './data.js';
import { AI_ENABLED, configured } from './config.js';
import { summarise, label } from './passport.js';
import {
  COLORS, LITTER, GROUPS, state, setActiveSiteSlug, roleTopbarPill, explainLocation, getFixPrimed,
  leafletMap, dot, sensitiveCellLayer, recordLabel, rankOpenLitter,
  ensureContributor, openSitePickerSheet, openConfirmCleanSheet, openExportSheet, attachInatOverlay,
  cleanExitWaitS, fmtMinSec, offlineNotice,
} from './views-shared.js';
import { fetchNearbyWaste, nearestByKind, WASTE_KINDS } from './nearby.js';
import { PLACE_KINDS, filterPlaces, orderPlaces, directionsUrl as placeDirections, mapHash, placeFacts, terrainSvg, loadPlaces, distanceKm as placeKm, isLocked, GEM_UNLOCK_POINTS, KIND_LABEL } from './places.js';

const go = hash => { location.hash = hash; };

// Check in at the site you are standing in, or start a spot right here when none is near.
// Never sends someone to a site they are not at (council fix, Dec 14, 2026).
async function checkInWhereYouAre(btn) {
  const contributor = await ensureContributor();
  if (!contributor) return;
  const undo = btn ? busy(btn, 'Finding where you are…') : null;
  try {
    const fix = await getFixPrimed({ timeoutMs: 8000, goodEnoughM: 30 });
    state.lastFix = fix;
    let near = await D.nearestSite(fix).catch(() => null);
    if (!near) {
      // Ask before adding a spot to the shared map (eval, Dec 19, 2026): no silent inserts.
      if (undo) undo();
      if (!(await confirmNewSpot(fix))) return;
      near = await D.createSpot(fix, '');
    }
    setActiveSiteSlug(near.slug);
    go('#/checkin/' + near.slug);
  } catch (e) {
    if (e?.isLocation) explainLocation(e, 'Check-in only works where you are standing.');
    else say(friendlyError(e));
  } finally {
    if (undo) undo();
  }
}
function confirmNewSpot(fix) {
  return new Promise(resolve => {
    let answered = false;
    openSheet({
      title: 'No Hima site here yet',
      onClose: () => { if (!answered) resolve(false); },
      body: close => el('div', { class: 'pad-y stack' },
        el('p', { textContent: `You are not inside a mapped site (GPS ±${Math.round(fix.accuracy || 0)} m). Start a new 500 m spot where you stand so you can check in?` }),
        el('p', { class: 'sub', textContent: 'The public map shows only a rounded area for new spots.' }),
        el('button', { class: 'btn btn-primary', textContent: 'Start a spot here', onclick: () => { answered = true; close(); resolve(true); } }),
        el('button', { class: 'btn btn-quiet', textContent: 'Not now', onclick: () => { answered = true; close(); resolve(false); } })),
    });
  });
}
function checkInHereButton(label = 'Check in where you are') {
  const b = el('button', { class: 'btn btn-primary', textContent: label });
  b.onclick = () => checkInWhereYouAre(b);
  return b;
}
const fmtDist = m => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`);
const directionsUrl = p => `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`;
const notReady = () => {
  setTopbar({ title: 'Hima' });
  render(el('div', { class: 'pad stack' },
    el('h1', { textContent: 'Almost ready' }),
    el('p', { class: 'sub', textContent: 'This copy of the app is not connected to its database yet.' })));
};

async function silentGpsUpgrade(onUpgrade) {
  if (!navigator.geolocation || !navigator.permissions?.query) return;
  try {
    const perm = await navigator.permissions.query({ name: 'geolocation' });
    if (perm.state !== 'granted') return;
    const fix = await getFix({ timeoutMs: 4000, goodEnoughM: 40 });
    state.lastFix = fix;
    const near = await D.nearestSite(fix).catch(() => null);
    if (near && near.slug !== state.siteSlug) {
      setActiveSiteSlug(near.slug);
      onUpgrade(near);
    } else {
      onUpgrade(null);
    }
  } catch (_e) { /* keep instant default */ }
}

// ---------- 1. Home: Site-first dashboard (renders without GPS or sign-in) ----------

// ---------- Places to go: swipeable camping and hiking row (Home) ----------
// Card art: an openly licensed photo when we have one, else the terrain line drawing.
function placeArt(p, locked) {
  const art = el('div', { class: 'place-art' + (locked ? ' place-art-locked' : '') });
  if (p.photo && p.photo.url) {
    const img = el('img', { src: p.photo.url, alt: locked ? '' : p.name, loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' });
    img.onerror = () => { art.innerHTML = terrainSvg(p.terrain); };
    art.append(img);
  } else {
    art.innerHTML = terrainSvg(p.terrain);
  }
  return art;
}

const PLACES_CAP = 12;
function placesSection(points = 0) {
  const chips = el('div', { class: 'chips chips-scroll', role: 'group', 'aria-label': 'Place type' });
  const row = el('ul', { class: 'place-row', 'aria-label': 'Places to go' }, el('li', { class: 'empty', textContent: 'Loading places…' }));
  let kind = 'all';
  let places = [];
  let showAll = false;
  const card = p => {
    if (isLocked(p, points)) {
      const art = placeArt(p, true);
      return el('li', { class: 'place-card place-locked' },
        art,
        el('div', { class: 'place-body' },
          el('div', { class: 'place-tags' }, el('span', { class: 'place-gem', textContent: 'Hidden gem' })),
          el('h3', { textContent: 'Locked spot in ' + p.emirate }),
          el('p', { class: 'sub', textContent: `${points || 0} / ${GEM_UNLOCK_POINTS} points: do a Clean Exit to unlock` }),
          el('p', { class: 'place-rules', textContent: 'Reports and event check-ins earn points too.' }),
          el('div', { class: 'place-actions' },
            el('a', { class: 'btn btn-outline btn-sm', href: '#/add', textContent: 'Earn points' })),
          // Credit the blurred photo too (CC BY); the file page link waits for unlock so it can't name the spot.
          p.photo && p.photo.url
            ? el('div', { class: 'place-links' },
              el('span', { class: 'place-credit', textContent: `Photo: ${p.photo.author || 'Wikimedia Commons'}, ${p.photo.license || 'see source'}` }))
            : null));
    }
    const dir = placeDirections(p);
    const here = state.lastFix ? { lat: state.lastFix.lat, lng: state.lastFix.lng } : null;
    return el('li', { class: 'place-card' },
      placeArt(p, false),
      el('div', { class: 'place-body' },
        el('div', { class: 'place-tags' },
          el('span', { class: 'place-kind', textContent: KIND_LABEL[p.kind] || 'Place' }),
          p.gem ? el('span', { class: 'place-gem', textContent: 'Hidden gem, unlocked' }) : null,
          p.status === 'check' ? el('span', { class: 'place-check', textContent: 'Check rules first' }) : null),
        el('h3', { textContent: p.name }),
        el('p', { class: 'sub', textContent: p.emirate + (here ? ` · ${Math.round(placeKm(here, p))} km away` : '') }),
        el('p', { class: 'place-facts', textContent: placeFacts(p).join(' · ') }),
        p.rules ? el('p', { class: 'place-rules', textContent: p.rules }) : null,
        el('div', { class: 'place-actions' },
          el('a', { class: 'btn btn-outline btn-sm', href: mapHash(p), textContent: 'Open on map' }),
          dir
            ? el('a', { class: 'btn btn-quiet btn-sm', href: dir, target: '_blank', rel: 'noopener noreferrer', textContent: 'Directions' })
            : el('span', { class: 'place-approx', textContent: 'Approximate location' })),
        el('div', { class: 'place-links' },
          el('a', { class: 'place-src', href: p.source, target: '_blank', rel: 'noopener noreferrer', textContent: 'Source' }),
          p.photo ? el('a', { class: 'place-credit', href: p.photo.page, target: '_blank', rel: 'noopener noreferrer', textContent: `Photo: ${p.photo.author}, ${p.photo.license}` }) : null)));
  };
  const draw = () => {
    const here = state.lastFix ? { lat: state.lastFix.lat, lng: state.lastFix.lng } : null;
    const ordered = orderPlaces(filterPlaces(places, { kind }), here);
    // Open places first, locked gems at the end, so the first swipe is never a blurred card.
    const sorted = [...ordered.filter(p => !isLocked(p, points)), ...ordered.filter(p => isLocked(p, points))];
    const shown = showAll ? sorted : sorted.slice(0, PLACES_CAP);
    const items = shown.map(card);
    if (!showAll && sorted.length > PLACES_CAP) {
      items.push(el('li', { class: 'place-card place-more' },
        el('button', {
          type: 'button',
          class: 'place-more-btn',
          onclick: () => { showAll = true; draw(); },
        },
        el('strong', { textContent: `See all ${sorted.length} places` }),
        el('span', { class: 'sub', textContent: 'Across the UAE, hidden gems last' }))));
    }
    row.replaceChildren(...(items.length ? items : [el('li', { class: 'empty', textContent: 'No places of this type yet.' })]));
    if (!showAll) row.scrollLeft = 0;
  };
  PLACE_KINDS.forEach(([v, t]) => {
    const b = el('button', { textContent: t, 'aria-pressed': String(v === kind) });
    b.onclick = () => { kind = v; showAll = false; chips.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b))); draw(); };
    chips.append(b);
  });
  loadPlaces().then(list => { places = list; draw(); }).catch(() => {
    row.replaceChildren(el('li', { class: 'empty', textContent: 'Places could not load. Check your signal.' }));
  });
  return el('section', {},
    el('div', { class: 'section-hd' }, el('h2', { textContent: 'Places to go' })),
    el('p', { class: 'sub', style: 'padding:0 16px', textContent: `Nearest first when location is on, otherwise Al Dhafra first. Hidden gems unlock at ${GEM_UNLOCK_POINTS} points. Closed, banned and dangerous places are left out.` }),
    chips,
    row);
}

const CHEVRON = '›';
function helpBanner() {
  return el('a', { class: 'help-banner', href: '#/help' },
    el('div', {},
      el('strong', { textContent: 'Help scientists name UAE wildlife' }),
      el('div', { class: 'sub', textContent: 'Thousands of UAE photos are waiting for an ID, and night-sky counts need you.' })),
    el('span', { class: 'chev', 'aria-hidden': 'true', textContent: CHEVRON }));
}

function howItWorks() {
  return el('ol', { class: 'how-steps', 'aria-label': 'How Clean Exit works' },
    el('li', {}, el('b', { textContent: '1' }), el('span', { textContent: 'Check in: photo your pitch' })),
    el('li', {}, el('b', { textContent: '2' }), el('span', { textContent: 'Camp, then pack up' })),
    el('li', {}, el('b', { textContent: '3' }), el('span', { textContent: 'Clean Exit: same photo, earn points' })));
}

export async function home() {
  if (!configured()) return notReady();
  setTopbar({ title: 'Hima', right: roleTopbarPill(null) });

  // The hero and both buttons draw at once; data sections fill in below (eval, Dec 19, 2026).
  const pinSvg = el('span', { innerHTML: '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 21s-6-5.3-6-10a6 6 0 1 1 12 0c0 4.7-6 10-6 10z"/><circle cx="12" cy="11" r="2.2"/></svg>' });
  const siteLabel = el('span', { textContent: 'Finding your site…' });
  const campSlot = el('div', { class: 'hero-2nd-slot' }, checkInHereButton('Camping here? Check in'));
  campSlot.firstChild.className = 'btn btn-outline hero-2nd';
  const siteStrip = el('section', { class: 'hero' },
    el('h1', { class: 'hero-title', textContent: 'Leave it clean. Protect what lives here.' }),
    el('p', { class: 'hero-sub', textContent: 'Litter on Al Dhafra\'s beaches and dunes reaches turtles and birds. Snap it in 10 seconds so the worst spots get cleaned first.' }),
    el('a', { class: 'btn btn-primary hero-main', href: '#/add', textContent: 'Report litter or wildlife' }),
    campSlot,
    howItWorks(),
    el('button', { class: 'hero-site', onclick: () => openSitePickerSheet(() => home()) },
      pinSvg, siteLabel, el('span', { class: 'hero-site-change', textContent: 'Change' })));
  const dataSlot = el('div', {}, el('p', { class: 'loading-line', textContent: 'Loading what is logged near you…' }));
  const placesSlot = el('div', {});
  const root = el('div', {}, siteStrip, dataSlot, placesSlot, helpBanner());
  render(root);

  const [profile, sites, pubAll, inat, trip, ledger] = await Promise.all([
    D.profile().catch(() => null),
    D.siteList().catch(() => []),
    D.publicRecords().catch(() => []),
    D.inatRecords().catch(() => []),
    D.openTrip().catch(() => null),
    D.myLedger().catch(() => []),
  ]);
  if (!root.isConnected) return; // person moved on while we loaded

  setTopbar({ title: 'Hima', right: roleTopbarPill(profile) });
  const pass = summarise(ledger);
  placesSlot.replaceChildren(placesSection(profile ? pass.points : 0));

  if (trip) {
    campSlot.replaceChildren(el('a', { class: 'btn btn-outline hero-2nd', href: '#/checkout', textContent: 'Leaving? Do your Clean Exit' }));
  }

  let chosen = sites.find(s => s.slug === state.siteSlug) || sites[0] || { slug: 'mirfa-beach', name_en: 'Mirfa beach', kind: 'beach' };
  if (chosen.slug && chosen.slug !== state.siteSlug) setActiveSiteSlug(chosen.slug);
  siteLabel.textContent = chosen.name_en;

  const [sum, requests] = await Promise.all([
    D.siteSummary(chosen.slug).catch(() => null),
    chosen.id ? D.listObservationRequests(chosen.id).catch(() => []) : Promise.resolve([]),
  ]);
  if (!root.isConnected) return;

  const activeSite = sum?.site || chosen;
  const siteReports = pubAll.filter(r => r.site_id === activeSite.id);
  const nt = sum?.notrace_30d || {};
  const cleanExits = nt.pass || 0;

  const distText = state.lastFix && activeSite.lat != null && typeof window.distanceKm === 'function'
    ? `${window.distanceKm(state.lastFix, activeSite).toFixed(1)} km away · `
    : '';
  siteLabel.textContent = `${distText}${activeSite.name_en}`;

  // Clean here first: only litter at this site, never a far-away fallback (eval, Dec 19, 2026).
  const siteRanked = rankOpenLitter(siteReports, inat);
  const wildLine = r => (r.near > 0
    ? `${r.near} wildlife record${r.near === 1 ? '' : 's'} within 5 km`
    : r.km != null ? `Nearest wildlife record: ${r.km.toFixed(1)} km` : 'No wildlife records nearby yet');
  const cleanHereSection = el('section', {},
    el('div', { class: 'section-hd' },
      el('h2', { textContent: `Clean here first` }),
      el('a', { href: '#/map', textContent: `Priority map ${CHEVRON}` })),
    siteRanked.length
      ? el('ul', { class: 'list' }, siteRanked.slice(0, 2).map((r, i) => el('li', {},
          el('button', {
            class: 'rank-item',
            onclick: () => openConfirmCleanSheet(r, activeSite.name_en, () => home()),
          },
          el('span', { class: 'rank-num', textContent: `${i + 1}.` }),
          typeBadge('litter'),
          el('div', { class: 'feed-main' },
            el('div', { class: 'feed-title-text', style: 'font-weight:500', textContent: r.title }),
            el('div', { class: 'feed-sub', textContent: `${activeSite.name_en} · ${wildLine(r)}` })),
          statusPill(r.status)))))
      : el('div', { class: 'empty-cta' },
          el('p', { textContent: `No open litter reported at ${activeSite.name_en}.` }),
          el('a', { class: 'btn btn-outline btn-sm', href: '#/add?kind=litter', textContent: 'Report litter here' })));

  const reqBanner = requests[0]
    ? el('a', {
        class: 'note',
        href: '#/add?kind=sighting',
        style: 'display:block;text-decoration:none;color:var(--ink)',
      },
      el('strong', { textContent: `Researcher request: ${requests[0].title}` }),
      el('div', { class: 'sub', textContent: requests[0].instructions || 'Tap to log a sighting here.' }))
    : null;

  const passportStrip = el('a', { class: 'passport-strip', href: '#/passport' },
    el('div', {},
      el('strong', { textContent: profile ? `${pass.points} pts` : 'Your impact passport' }),
      el('div', {
        class: 'sub',
        textContent: profile
          ? `${pass.streakWeeks} week${pass.streakWeeks === 1 ? '' : 's'} running · Next: ${pass.nextGoal}`
          : 'Log litter, wildlife, clean exits & events in one place',
      })),
    el('span', { class: 'chev', 'aria-hidden': 'true', textContent: CHEVRON }));

  dataSlot.replaceChildren(...[
    reqBanner,
    cleanHereSection,
    el('a', { class: 'site-link', href: '#/site/' + activeSite.slug, textContent: cleanExits ? `${cleanExits} Clean Exit${cleanExits === 1 ? '' : 's'} at ${activeSite.name_en} this month. See everything logged ${CHEVRON}` : `Be the first Clean Exit at ${activeSite.name_en} this month. See what is logged ${CHEVRON}` }),
  ].filter(Boolean));
  root.append(passportStrip);

  silentGpsUpgrade(near => {
    if (near && (!location.hash || location.hash === '#/')) home();
  });
}

// ---------- Dedicated Site Detail (#/site/:slug) ----------
export async function site(slug) {
  if (!configured()) return notReady();
  setActiveSiteSlug(slug);
  const [sum, profile, pub, inat, sites] = await Promise.all([
    D.siteSummary(slug).catch(() => null),
    D.profile().catch(() => null),
    D.publicRecords().catch(() => []),
    D.inatRecords().catch(() => []),
    D.siteList().catch(() => []),
  ]);
  if (!sum) {
    setTopbar({ title: 'Site', back: '#/' });
    return render(el('div', { class: 'empty', textContent: 'That site was not found.' }));
  }

  setTopbar({ title: sum.site.name_en, back: '#/', right: roleTopbarPill(profile) });
  const trip = await D.openTrip().catch(() => null);
  const requests = await D.listObservationRequests(sum.site.id).catch(() => []);
  const siteReports = pub.filter(r => r.site_id === sum.site.id);
  const nt = sum.notrace_30d || {};
  const mapNode = el('div', { class: 'map', role: 'img', 'aria-label': 'Site public map' });

  const checkBtn = trip
    ? el('a', { class: 'btn btn-primary', href: '#/checkout', textContent: 'Clean Exit: check out of your trip' })
    : el('a', { class: 'btn btn-primary', href: '#/checkin/' + slug, textContent: `Check in at ${sum.site.name_en}` });

  const ranked = rankOpenLitter(siteReports, inat);

  render(el('div', {},
    mapNode,
    el('div', { class: 'stats', style: 'margin-top:0' },
      el('div', {}, el('div', { class: 'num c-litter', textContent: sum.open_litter }), el('div', { class: 'lab', textContent: 'open litter' })),
      el('div', {}, el('div', { class: 'num c-wild', textContent: sum.sightings_30d }), el('div', { class: 'lab', textContent: 'sightings 30d' })),
      el('div', {}, el('div', { class: 'num', textContent: nt.pass || 0 }), el('div', { class: 'lab', textContent: 'clean exits' }))),
    el('div', { class: 'actions' }, checkBtn),
    sum.site.rules_note ? el('div', { class: 'note' }, el('strong', { textContent: 'Camping & site rules: ' }), el('span', { textContent: sum.site.rules_note })) : null,
    requests.length ? el('div', { class: 'note' }, el('strong', { textContent: `Researcher request: ${requests[0].title}` }), el('div', { class: 'sub', textContent: requests[0].instructions || '' })) : null,
    ranked.length ? el('div', { class: 'section-hd' }, el('h2', { textContent: 'Clean here first' })) : null,
    ranked.length ? el('ul', { class: 'list' }, ranked.slice(0, 3).map((r, i) => el('li', {},
      el('button', { class: 'rank-item', onclick: () => openConfirmCleanSheet(r, sum.site.name_en, () => site(slug)) },
        el('span', { class: 'rank-num', textContent: `${i + 1}.` }),
        typeBadge('litter'),
        el('div', { class: 'feed-main' },
          el('div', { class: 'feed-title-text', textContent: r.title }),
          el('div', { class: 'feed-sub', textContent: `${r.near} sightings within 5 km` })),
        statusPill(r.status))))) : null,
    el('div', { class: 'section-hd' }, el('h2', { textContent: 'All site records' })),
    siteReports.length
      ? el('ul', { class: 'list' }, siteReports.map(r => el('li', {},
          el('button', { class: 'feed-row', onclick: () => openConfirmCleanSheet(r, sum.site.name_en, () => site(slug)) },
            typeBadge(r.kind),
            el('div', { class: 'feed-main' },
              el('div', { class: 'feed-title-text', textContent: recordLabel(r) }),
              el('div', { class: 'feed-sub', textContent: `${r.is_sensitive ? 'Area only · ' : ''}${relTime(r.observed_at)}` })),
            statusPill(r.status)))))
      : el('p', { class: 'empty', textContent: 'No reports here yet.' })));

  const m = leafletMap(mapNode, [sum.site.lat, sum.site.lng], 13);
  if (m) {
    L.circle([sum.site.lat, sum.site.lng], { radius: sum.site.radius_m, color: '#0E5A6E', weight: 1.5, fill: false, dashArray: '4 6' }).addTo(m);
    siteReports.forEach(r => {
      if (r.blur_level === 'cell_0_2deg') sensitiveCellLayer(r.lat, r.lng).addTo(m);
      else dot(r.lat, r.lng, COLORS[r.kind]).on('click', () => openConfirmCleanSheet(r, sum.site.name_en, () => site(slug))).addTo(m);
    });
  }
}

export async function pickSite() {
  await home();
  openSitePickerSheet(() => home());
}

// ---------- 2. Public Map (#/map) ----------
export async function publicMap() {
  if (!configured()) return notReady();

  const [sites, pub, inat] = await Promise.all([
    D.siteList().catch(() => []),
    D.publicRecords().catch(() => []),
    D.inatRecords().catch(() => []),
  ]);
  const siteNameById = Object.fromEntries(sites.map(s => [s.id, s.name_en]));

  const csvBtn = el('button', {
    class: 'top-pill',
    textContent: 'Download data',
    'aria-label': 'Download open data (CSV, CC BY 4.0)',
    onclick: () => openExportSheet({ rows: pub, exact: false, siteNames: siteNameById }),
  });
  setTopbar({ title: 'Map', right: csvBtn });

  let filter = 'all';
  const chips = el('div', { class: 'chips chips-scroll' });
  const mapNode = el('div', { class: 'map tall', role: 'img', 'aria-label': 'Public map' });
  const cardSlot = el('div', {});
  const gpsLine = el('span', { class: 'gps-line', textContent: 'Find bins, recycling and records near you.' });
  const meBtn = el('button', { class: 'btn btn-outline btn-sm', textContent: 'Near me' });

  const inatSlot = el('div', {});
  const legendItem = (color, text, cls = '') => el('li', {}, el('span', { class: 'legend-dot ' + cls, style: cls ? '' : 'background:' + color }), el('span', { textContent: text }));
  const legend = el('ul', { class: 'map-legend', 'aria-label': 'Map key' },
    legendItem(COLORS.litter, 'Litter'),
    legendItem(COLORS.sighting, 'Wildlife'),
    legendItem(COLORS.inat, 'iNaturalist'),
    legendItem(WASTE_KINDS.bin.color, 'Bins'),
    legendItem('', 'Site area', 'legend-ring'));
  render(el('div', {}, chips, legend, mapNode, el('div', { class: 'map-tools' }, meBtn, gpsLine), inatSlot, cardSlot));

  // "Open on map" from a place card: #/map?lat=..&lng=..&place=slug
  const q = new URLSearchParams((location.hash.split('?')[1]) || '');
  const focus = q.has('lat') && q.has('lng') ? { lat: Number(q.get('lat')), lng: Number(q.get('lng')), slug: q.get('place') } : null;
  const startAt = focus ? [focus.lat, focus.lng] : state.lastFix ? [state.lastFix.lat, state.lastFix.lng] : [23.85, 53.35];
  const m = leafletMap(mapNode, startAt, focus ? 12 : state.lastFix ? 15 : 8);
  if (m && focus && Number.isFinite(focus.lat)) {
    loadPlaces().then(list => {
      const p = list.find(x => x.slug === focus.slug);
      L.circleMarker([focus.lat, focus.lng], { radius: 10, color: '#17201D', weight: 3, fillColor: '#B7791F', fillOpacity: 1 })
        .addTo(m).bindPopup(p ? `${p.name}${p.approx ? '<br>Approximate location' : ''}` : 'Place').openPopup();
    }).catch(() => {});
  }
  const siteLayer = m ? L.layerGroup().addTo(m) : null;
  // Live iNaturalist animals in view (all of Animalia); our saved copy is the offline fallback.
  const inatLive = attachInatOverlay({ m, cardSlot, fallback: inat, isOn: () => filter === 'inat' || filter === 'sighting' || filter === 'all' });
  inatSlot.append(inatLive.controls);
  const pinLayer = m ? L.layerGroup().addTo(m) : null;
  const wasteLayer = m ? L.layerGroup().addTo(m) : null;
  const meLayer = m ? L.layerGroup().addTo(m) : null;
  let waste = [];
  let here = null;

  function showNearestCard() {
    if (!here) return;
    const best = nearestByKind(waste, here);
    const row = kind => {
      const p = best[kind];
      if (!p) return null;
      const extra = p.accepts?.length ? ` (${p.accepts.slice(0, 3).join(', ')})` : '';
      return el('li', { class: 'near-row' },
        el('span', { class: 'dot', style: 'background:' + WASTE_KINDS[kind].color }),
        el('span', { style: 'flex:1' }, `${WASTE_KINDS[kind].label}${p.name ? ': ' + p.name : ''}${extra}`),
        el('a', { href: directionsUrl(p), target: '_blank', rel: 'noopener noreferrer', textContent: fmtDist(p.distance) }));
    };
    const rows = ['bin', 'recycling', 'centre', 'disposal'].map(row).filter(Boolean);
    cardSlot.replaceChildren(el('div', { class: 'map-card stack' },
      el('strong', { textContent: 'Closest to you' }),
      rows.length
        ? el('ul', { class: 'near-list' }, rows)
        : el('p', { class: 'sub', textContent: 'No bins or recycling are mapped within 1.5 km of you on OpenStreetMap. Take your rubbish with you: most Al Dhafra beaches have no bins on the map yet.' }),
      el('p', { class: 'sub', style: 'font-size:12px', textContent: 'Bins and recycling: OpenStreetMap contributors. Tap a distance for directions.' })));
  }

  function drawWaste() {
    if (!wasteLayer) return;
    wasteLayer.clearLayers();
    if (filter !== 'all' && filter !== 'waste') return;
    waste.forEach(p => {
      const k = WASTE_KINDS[p.kind];
      const r = p.kind === 'centre' ? 9 : p.kind === 'bin' ? 4 : 6;
      dot(p.lat, p.lng, k.color, r)
        .bindPopup(`${k.label}${p.name ? ': ' + p.name : ''}${p.accepts.length ? '<br>' + p.accepts.join(', ') : ''}${p.hours ? '<br>' + p.hours : ''}`)
        .addTo(wasteLayer);
    });
  }

  async function locate(quiet = false) {
    if (!m) return;
    const undo = quiet ? null : busy(meBtn, 'Finding you…');
    try {
      const fix = await getFixPrimed({ timeoutMs: 8000, goodEnoughM: 20 });
      state.lastFix = fix;
      here = { lat: fix.lat, lng: fix.lng };
      meLayer.clearLayers();
      L.circle([fix.lat, fix.lng], { radius: fix.accuracy, color: '#0E5A6E', weight: 1, fillOpacity: 0.1 }).addTo(meLayer);
      L.circleMarker([fix.lat, fix.lng], { radius: 8, color: '#FFFFFF', weight: 3, fillColor: '#0E5A6E', fillOpacity: 1 }).addTo(meLayer);
      m.setView([fix.lat, fix.lng], 16);
      gpsLine.textContent = `You are here, GPS ±${Math.round(fix.accuracy)} m`;
      gpsLine.classList.toggle('gps-poor', fix.accuracy > 100);
      try {
        waste = await fetchNearbyWaste(fix.lat, fix.lng);
        drawWaste();
        showNearestCard();
      } catch (e) {
        say(friendlyError(e));
      }
    } catch (e) {
      if (!quiet) explainLocation(e, 'Bins and records near you need your location.');
    } finally {
      if (undo) undo();
    }
  }
  meBtn.onclick = () => locate(false);
  if (!focus && navigator.permissions?.query) {
    navigator.permissions.query({ name: 'geolocation' }).then(p => { if (p.state === 'granted') locate(true); }).catch(() => {});
  }

  if (siteLayer) {
    sites.forEach(s => {
      if (s.lat != null && s.lng != null) {
        L.circle([s.lat, s.lng], { radius: s.radius_m || 2500, color: '#0E5A6E', weight: 1.5, dashArray: '4 6', fillOpacity: 0.04 })
          .on('click', () => {
            cardSlot.replaceChildren(el('div', { class: 'map-card stack' },
              el('strong', { textContent: s.name_en }),
              el('p', { class: 'sub', textContent: s.rules_note || 'Al Dhafra monitoring site' }),
              el('a', { class: 'btn btn-primary btn-sm', href: '#/site/' + s.slug, textContent: 'Open site page' })));
          }).addTo(siteLayer);
      }
    });
  }

  const ranked = rankOpenLitter(pub, inat);
  const rankMap = new Map(ranked.map(r => [r.id, r]));

  function showPinCard(r) {
    const rankInfo = rankMap.get(r.id);
    const sName = siteNameById[r.site_id] || 'Al Dhafra';
    const confirmBtn = el('button', {
      class: 'btn btn-primary btn-sm',
      textContent: r.status === 'new' ? 'Confirm report' : statusPill(r.status).textContent,
      disabled: r.status !== 'new',
      onclick: () => openConfirmCleanSheet(r, sName, () => publicMap()),
    });
    const secondBtn = r.kind === 'litter' && r.status !== 'closed'
      ? el('button', { class: 'btn btn-outline btn-sm', textContent: 'Mark cleaned', onclick: () => openConfirmCleanSheet(r, sName, () => publicMap()) })
      : el('a', { class: 'btn btn-outline btn-sm', href: '#/site/' + (sites.find(s => s.id === r.site_id)?.slug || state.siteSlug), textContent: 'Open site' });

    cardSlot.replaceChildren(el('div', { class: 'map-card stack' },
      el('div', { style: 'display:flex;align-items:center;gap:8px' },
        typeBadge(r.kind),
        el('strong', { textContent: recordLabel(r) }),
        statusPill(r.status)),
      el('p', { class: 'sub', textContent: `${sName} · ${relTime(r.observed_at)}${r.is_sensitive ? ' · Sensitive area only' : ''}` }),
      rankInfo ? el('p', { class: 'sub', style: 'color:var(--dune-ink)', textContent: `Near ${rankInfo.near} wildlife sighting${rankInfo.near === 1 ? '' : 's'} within 5 km` }) : null,
      el('div', { class: 'btn-row' }, confirmBtn, secondBtn)));
  }

  function draw() {
    if (!m || !pinLayer) return;
    pinLayer.clearLayers();
    drawWaste();
    inatLive.refresh();
    if (filter === 'waste') {
      if (!here) locate(false); else showNearestCard();
      return;
    }
    if (filter !== 'inat') {
      const items = filter === 'priority'
        ? ranked
        : pub.filter(r => filter === 'all' || r.kind === filter);
      items.forEach(r => {
        if (r.lat == null || r.lng == null) return;
        const layer = r.blur_level === 'cell_0_2deg'
          ? sensitiveCellLayer(r.lat, r.lng)
          : dot(r.lat, r.lng, COLORS[r.kind]);
        layer.on('click', () => showPinCard(r)).addTo(pinLayer);
      });
    }
  }

  [['all', 'All'], ['waste', 'Bins and recycling'], ['litter', 'Litter'], ['sighting', 'Wildlife'], ['priority', 'Priority'], ['inat', 'iNaturalist']].forEach(([v, t]) => {
    const b = el('button', {
      textContent: t,
      'aria-pressed': String(v === filter),
      onclick: () => {
        filter = v;
        chips.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
        draw();
      },
    });
    chips.append(b);
  });

  draw();
  if (ranked[0]) showPinCard(ranked[0]);
  else if (pub[0]) showPinCard(pub[0]);
}

// ---------- 3. Add Capture (#/add) ----------
export async function add() {
  if (!configured()) return notReady();
  const qKind = new URLSearchParams(location.hash.split('?')[1] || '').get('kind');
  let kind = (qKind === 'sighting' || qKind === 'litter' || qKind === 'both') ? qKind : state.lastKind;
  let litterType = null;
  let taxonGroup = null;
  let itemCount = 1;
  let photo = null;
  let aiSuggestion = null;
  let aiAccepted = false;

  const [sites, trip] = await Promise.all([D.siteList().catch(() => []), D.openTrip().catch(() => null)]);
  const activeSite = sites.find(s => s.slug === state.siteSlug) || sites[0];

  const gpsBadge = el('span', { class: 'gps-badge', textContent: state.lastFix ? `GPS ±${Math.round(state.lastFix.accuracy)} m` : 'Location added on save' });
  setTopbar({ title: 'Add a record', back: '#/', right: gpsBadge });

  const viewfinder = el('button', { class: 'viewfinder', type: 'button' },
    el('span', { innerHTML: '<svg viewBox="0 0 24 24"><path d="M5 7h3l2-3h4l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.5"/></svg>' }),
    el('strong', { textContent: 'Open live camera' }),
    el('span', { class: 'sub', style: 'color:#D6DACF', textContent: 'Your photo carries no hidden location data' }));

  const aiSlot = el('div', {
    class: 'sub',
    style: 'padding:10px 0;border-top:1px solid var(--rule);margin-top:10px',
    textContent: AI_ENABLED ? 'AI check runs automatically after photo.' : 'AI check: Off in test build (manual tag)',
  });

  const species = el('input', { type: 'text', maxLength: 80, placeholder: 'e.g. Socotra cormorant' });
  const hide = el('input', { type: 'checkbox' });
  const countVal = el('span', { textContent: String(itemCount) });

  const litterSection = el('div', { class: 'stack' });
  const wildSection = el('div', { class: 'stack' });

  const litterChips = el('div', { class: 'chips' }, LITTER.map(([v, t]) => {
    const b = el('button', { type: 'button', textContent: t, 'aria-pressed': 'false' });
    b.onclick = () => {
      litterType = v;
      litterChips.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      refreshSave();
    };
    return b;
  }));

  const stepper = el('div', { class: 'stepper-row' },
    el('span', { style: 'font-weight:500', textContent: 'Items' }),
    el('div', { class: 'stepper' },
      el('button', { type: 'button', textContent: '-', 'aria-label': 'Decrease', onclick: () => { itemCount = Math.max(1, itemCount - 1); countVal.textContent = String(itemCount); } }),
      countVal,
      el('button', { type: 'button', textContent: '+', 'aria-label': 'Increase', onclick: () => { itemCount = Math.min(500, itemCount + 1); countVal.textContent = String(itemCount); } })));

  litterSection.append(el('p', { style: 'font-weight:500', textContent: 'What kind of litter?' }), litterChips, stepper);

  const groupChips = el('div', { class: 'chips' }, GROUPS.map(([v, t]) => {
    const b = el('button', { type: 'button', textContent: t, 'aria-pressed': 'false' });
    b.onclick = () => {
      taxonGroup = v;
      groupChips.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      refreshSave();
    };
    return b;
  }));

  wildSection.append(
    el('p', { style: 'font-weight:500', textContent: 'What kind of animal or plant?' }),
    groupChips,
    el('label', { class: 'field' }, 'Species name, if known', species),
    el('label', { class: 'check' }, hide, el('span', { textContent: 'Hide exact spot (nest, den or sensitive place)' })));

  const kindBox = el('div', { class: 'choice', role: 'group', 'aria-label': 'What did you find?' });
  const syncSections = () => {
    litterSection.hidden = kind === 'sighting';
    wildSection.hidden = kind === 'litter';
  };
  const setKind = v => {
    kind = v;
    state.lastKind = v;
    localStorage.setItem('dhafra:kind', v);
    kindBox.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.kind === v)));
    syncSections();
    refreshSave();
  };
  [['litter', 'Litter'], ['sighting', 'Wildlife'], ['both', 'Both']].forEach(([v, t]) => {
    const b = el('button', { type: 'button', textContent: t, 'aria-pressed': String(v === kind) });
    b.dataset.kind = v;
    b.onclick = () => setKind(v);
    kindBox.append(b);
  });
  syncSections();

  viewfinder.onclick = async () => {
    const p = await takePhoto('Photograph what you found');
    if (!p) return;
    photo = p;
    aiSuggestion = null;
    aiAccepted = false;
    refreshSave();
    viewfinder.replaceChildren(
      el('img', { src: p.url, alt: 'Captured preview' }),
      el('span', { class: 'retake-pill', textContent: 'Retake' }));
    if (AI_ENABLED) {
      const who = await ensureContributor();
      if (!who) { aiSlot.textContent = 'Start as a camper to get an AI suggestion. You can still pick manually below.'; return; }
      aiSlot.textContent = navigator.onLine === false ? 'No signal, so no AI suggestion. Pick manually below.' : 'Checking photo with AI…';
      const sug = navigator.onLine === false ? null : await D.askAiSuggestion(p, kind);
      aiSuggestion = sug;
      refreshSave();
      if (!sug) {
        aiSlot.textContent = 'No AI suggestion available. Pick manually below.';
      } else if (sug.person_visible) {
        aiSlot.replaceChildren(el('span', { style: 'color:var(--fail);font-weight:600', textContent: 'A person or plate may be visible. Please retake the photo.' }));
      } else if (sug.label) {
        const acceptBtn = el('button', {
          type: 'button',
          class: 'btn btn-outline btn-sm',
          style: 'margin-top:6px;width:auto',
          textContent: `Use AI guess: ${sug.label}`,
          onclick: () => {
            aiAccepted = true;
            // Switch the tab to match the guess, so the saved kind is what the person accepted.
            const hasL = !!sug.litter_type, hasW = !!sug.taxon_group;
            if (hasL && hasW && kind !== 'both') setKind('both');
            else if (hasL && !hasW && kind === 'sighting') setKind('litter');
            else if (hasW && !hasL && kind === 'litter') setKind('sighting');
            if (sug.litter_type) {
              litterType = sug.litter_type;
              litterChips.querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-pressed', String(LITTER[i][0] === litterType)));
            }
            if (sug.taxon_group) {
              taxonGroup = sug.taxon_group;
              groupChips.querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-pressed', String(GROUPS[i][0] === taxonGroup)));
            }
            if (sug.species_common) species.value = sug.species_common;
            refreshSave();
            say('Applied AI suggestion.');
          },
        });
        aiSlot.replaceChildren(el('div', { textContent: `Looks like ${sug.label} (AI guess, may be wrong)` }), acceptBtn);
      } else {
        aiSlot.textContent = 'The AI could not tell what this is. Pick manually below.';
      }
    }
  };

  // Saving uses live GPS, never the selected site, so the label says so (eval, Dec 19, 2026).
  const saveBtn = el('button', { class: 'btn btn-primary', textContent: 'Save record at my location', disabled: true });
  const saveReason = el('p', { class: 'save-reason', role: 'status' });
  function missingStep() {
    if (!photo) return 'Take a live photo to save.';
    if (aiSuggestion?.person_visible) return 'A person or plate may be visible. Retake the photo to save.';
    if ((kind === 'litter' || kind === 'both') && !litterType) return 'Pick the kind of litter to save.';
    if ((kind === 'sighting' || kind === 'both') && !taxonGroup) return 'Pick the kind of animal or plant to save.';
    return '';
  }
  function refreshSave() {
    const why = missingStep();
    saveBtn.disabled = !!why;
    saveReason.textContent = why;
    saveReason.hidden = !why;
  }
  saveBtn.onclick = async () => {
    const why = missingStep();
    if (why) return say(why);
    if (!photo) return say('Take a live photo first.');
    if ((kind === 'litter' || kind === 'both') && !litterType) return say('Pick the kind of litter.');
    if ((kind === 'sighting' || kind === 'both') && !taxonGroup) return say('Pick the kind of animal or plant.');

    const contributor = await ensureContributor();
    if (!contributor) return;

    const undo = busy(saveBtn, 'Saving…');
    try {
      // A record belongs where the person stands: live GPS only, never the selected site's centre.
      const manualPin = false;
      let fix;
      try {
        fix = await getFixPrimed({ timeoutMs: 8000, goodEnoughM: 25 });
        state.lastFix = fix;
        gpsBadge.textContent = `GPS ±${Math.round(fix.accuracy)} m`;
      } catch (gpsErr) {
        undo();
        return explainLocation(gpsErr, 'Records are placed where you are standing.');
      }
      // Rough GPS (indoors, laptops) still saves; the database marks it "casual" quality so researchers can filter it out.
      if (fix.accuracy > 150) {
        say(`GPS is rough (±${Math.round(fix.accuracy)} m), so this is saved as a rough location.`);
      }

      // Inside a site: attach to it. Outside every site: start a spot here (never fall back to the selected site).
      const offline = navigator.onLine === false;
      let near = offline ? D.nearestSiteCached(fix) : await D.nearestSite(fix).catch(() => D.nearestSiteCached(fix));
      if (!near && !offline) near = await D.createSpot(fix, '').catch(() => null);
      const targetSite = near?.slug
        ? ((await D.siteSummary(near.slug).catch(() => null))?.site || (near.id ? near : null))
        : null;
      if (targetSite && activeSite && targetSite.slug !== activeSite.slug) {
        say(`You are at ${targetSite.name_en}, not ${activeSite.name_en}. Saving it here.`);
      }
      const rows = [];
      const nowIso = new Date().toISOString();

      if (kind === 'litter' || kind === 'both') {
        rows.push({
          id: crypto.randomUUID(),
          site_id: targetSite?.id || null,
          trip_id: trip?.id || null,
          kind: 'litter',
          litter_type: litterType,
          item_count: itemCount,
          user_choice: LITTER.find(([k]) => k === litterType)?.[1] || litterType,
          user_accepted_ai: aiSuggestion ? aiAccepted : null,
          submit_lat: fix.lat,
          submit_lng: fix.lng,
          gps_accuracy_m: fix.accuracy,
          manual_pin: manualPin,
          captured_at: nowIso,
          capture_method: photo.method,
          photo_hash: photo.hash,
        });
      }
      if (kind === 'sighting' || kind === 'both') {
        rows.push({
          id: crypto.randomUUID(),
          site_id: targetSite?.id || null,
          trip_id: trip?.id || null,
          kind: 'sighting',
          taxon_group: taxonGroup,
          species_text: species.value.trim() || null,
          user_choice: species.value.trim() || GROUPS.find(([k]) => k === taxonGroup)?.[1] || taxonGroup,
          user_accepted_ai: aiSuggestion ? aiAccepted : null,
          submit_lat: fix.lat,
          submit_lng: fix.lng,
          gps_accuracy_m: fix.accuracy,
          manual_pin: manualPin,
          user_obscure: hide.checked,
          captured_at: nowIso,
          capture_method: photo.method,
          photo_hash: photo.hash,
        });
      }

      const res = await D.addReport(rows, photo);
      say(res.sent ? 'Saved to the site record.' : 'No signal. Saved on this phone — it will send automatically online.');
      window.dispatchEvent(new Event('app:refresh'));
      go('#/');
    } catch (e) {
      undo();
      say(friendlyError(e));
    }
  };

  render(el('div', {},
    viewfinder,
    el('div', { class: 'pad stack' },
      trip ? el('p', { class: 'sub', style: 'color:var(--mangrove);font-weight:500', textContent: 'Linked to your open trip.' }) : null,
      kindBox,
      litterSection,
      wildSection,
      aiSlot),
    el('div', { class: 'actions' }, saveReason, saveBtn)));
  refreshSave();
}

// ---------- Start (#/start) ----------
export async function start(next = '#/') {
  if (!configured()) return notReady();
  setTopbar({ title: 'Before you start', back: '#/' });
  const name = el('input', { type: 'text', maxLength: 30, required: true, placeholder: 'Sara', autocomplete: 'nickname' });
  const consent = el('input', { type: 'checkbox' });
  const btn = el('button', { class: 'btn btn-primary', textContent: 'Start' });
  btn.onclick = async () => {
    if (!name.value.trim()) return say('Enter a name first.');
    if (!consent.checked) return say('Tick the box to continue.');
    const undo = busy(btn, 'Starting…');
    try {
      await D.startAnonymous(name.value.trim());
      window.dispatchEvent(new Event('app:refresh'));
      go(next);
    } catch (e) {
      undo();
      say(friendlyError(e));
    }
  };
  render(el('div', {},
    el('div', { class: 'pad stack' },
      el('p', { class: 'sub', textContent: 'No email needed. Your nickname shows on your passport and on the weekly leaderboard (you can hide it in Passport).' }),
      el('label', { class: 'field' }, 'Your first name or a nickname', name),
      el('label', { class: 'check' }, consent,
        el('span', { textContent: 'I am 18 or older. I will photograph the ground, litter and animals, not people. My records are shared as open data (CC BY 4.0), with exact locations of sensitive animals hidden from the public.' }))),
    el('div', { class: 'actions' }, btn)));
}

// ---------- 4. Check-in & 5. Check-out + Honest Trip Result ----------
export async function checkin(slug) {
  if (!configured()) return notReady();
  setActiveSiteSlug(slug);
  const [sum, openTrip] = await Promise.all([
    D.siteSummary(slug).catch(() => null),
    D.openTrip().catch(() => null),
  ]);
  // One open trip at a time: send people to their Clean Exit instead of a second check-in.
  if (openTrip) {
    say('You already have an open trip. Do its Clean Exit first.');
    location.replace('#/checkout');
    return;
  }
  if (!sum) {
    setTopbar({ title: 'Check in', back: '#/' });
    return render(el('div', { class: 'empty', textContent: 'Site not found.' }));
  }

  setTopbar({ title: 'Check in', back: '#/', right: el('span', { class: 'gps-badge', textContent: sum.site.name_en }) });
  let size = 2;
  const sizes = el('div', { class: 'chips', role: 'group', 'aria-label': 'Group size' },
    [1, 2, 3, 4, 6, 10].map(n => {
      const b = el('button', { type: 'button', textContent: n === 10 ? '10+' : String(n), 'aria-pressed': String(n === size) });
      b.onclick = () => { size = n; sizes.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b))); };
      return b;
    }));

  const btn = el('button', { class: 'btn btn-primary', textContent: 'Take the before photo' });
  let running = false;
  // Keep the photo and fix after a failed send, so Retry does not reopen the camera.
  let pending = null;
  async function submitCheckIn() {
    const { fix, photo } = pending;
    const undo = busy(btn, 'Checking in…');
    try {
      await D.checkIn({ siteId: sum.site.id, groupSize: size, fix, photo });
      pending = null;
      say('Checked in. Do your Clean Exit with an after photo when you leave.');
      window.dispatchEvent(new Event('app:refresh'));
      go('#/');
    } catch (e) {
      undo();
      say(friendlyError(e));
      btn.textContent = 'Retry check-in (photo kept)';
    }
  }
  btn.onclick = async () => {
    if (running) return;
    running = true;
    btn.disabled = true;
    try { await startCheckIn(); } finally { running = false; btn.disabled = false; }
  };
  async function startCheckIn() {
    if (pending) return submitCheckIn();
    const contributor = await ensureContributor();
    if (!contributor) return;
    // Check presence before the photo, so nobody takes a picture only to be refused.
    let fix;
    try {
      fix = await getFixPrimed({ timeoutMs: 8000 });
      state.lastFix = fix;
    } catch (e) {
      explainLocation(e, 'Check-in only works at the site itself.');
      return;
    }
    // Visitor spots show a rounded (about 1 km) centre to the public, so the database checks the exact one instead.
    const distM = typeof window.distanceKm === 'function' ? window.distanceKm(fix, sum.site) * 1000 : 0;
    if (sum.site.kind !== 'other' && distM > (sum.site.radius_m || 500) + Math.min(fix.accuracy, 100)) {
      const km = distM >= 1000 ? `${(distM / 1000).toFixed(1)} km` : `${Math.round(distM)} m`;
      say(`You are ${km} from ${sum.site.name_en}. Tap again to check in where you are instead.`);
      btn.textContent = 'Check in where you are';
      btn.onclick = () => { if (!btn.disabled) checkInWhereYouAre(btn); };
      return;
    }
    const photo = await takePhoto('Photograph your pitch before you settle in');
    if (!photo) return;
    pending = { fix, photo };
    return submitCheckIn();
  }

  render(el('div', {},
    el('div', { class: 'pad stack' },
      el('h1', { textContent: sum.site.name_en }),
      el('p', { class: 'sub', textContent: 'Photograph your pitch before setting up. When you leave, take an after photo from the same spot.' }),
      el('p', { style: 'font-weight:500;margin-top:8px', textContent: 'How many in your group?' }),
      sizes),
    el('div', { class: 'actions' }, btn)));
}

export async function checkout() {
  if (!configured()) return notReady();
  setTopbar({ title: 'Clean Exit', back: '#/' });
  let tripErr = null;
  const trip = await D.openTrip().catch(e => { tripErr = e; return null; });
  if (!trip) {
    if (tripErr && D.isNetworkError(tripErr)) {
      return render(el('div', {}, offlineNotice(),
        el('div', { class: 'actions' }, el('button', { class: 'btn btn-outline', textContent: 'Try again', onclick: () => checkout() }))));
    }
    return render(el('div', { class: 'empty' }, 'You have no open trip. ', el('a', { href: '#/', textContent: 'Pick a site to check in' })));
  }

  const before = await D.photoUrl(trip.checkin_photo).catch(() => null);
  let leftLitter = null; // Required Yes/No choice — neither pre-selected!

  const choice = el('div', { class: 'choice choice-2', role: 'group', 'aria-label': 'Is the pitch clear of litter?' });
  const yesBtn = el('button', { type: 'button', textContent: 'Yes, I left it clean', 'aria-pressed': 'false' });
  const noBtn = el('button', { type: 'button', textContent: 'Litter left', 'aria-pressed': 'false' });
  yesBtn.onclick = () => {
    leftLitter = false;
    yesBtn.setAttribute('aria-pressed', 'true');
    noBtn.setAttribute('aria-pressed', 'false');
  };
  noBtn.onclick = () => {
    leftLitter = true;
    noBtn.setAttribute('aria-pressed', 'true');
    yesBtn.setAttribute('aria-pressed', 'false');
  };
  choice.append(yesBtn, noBtn);

  const btn = el('button', { class: 'btn btn-primary', textContent: 'Take the after photo' });
  let running = false;
  let pending = null; // photo + fix kept after a failed send, so Retry skips the camera
  async function submitCheckOut() {
    const { fix, photo } = pending;
    const undo = busy(btn, 'Checking rules…');
    try {
      const done = await D.checkOut({ tripId: trip.id, fix, photo, leftLitter });
      pending = null;
      const pts = await D.tripLedgerPoints(done.id).catch(() => 0);
      showResult(done, before, photo.url, pts);
      window.dispatchEvent(new Event('app:refresh'));
    } catch (e) {
      undo();
      say(friendlyError(e));
      btn.textContent = 'Retry Clean Exit (photo kept)';
    }
  }
  async function startCheckOut() {
    if (leftLitter === null) return say('Answer whether the pitch is clear of litter first.');
    if (pending) return submitCheckOut();
    // Location first, so nobody photographs a pitch they are not at.
    let fix;
    try { fix = await getFixPrimed({ timeoutMs: 8000 }); }
    catch (e) { return explainLocation(e, 'Your Clean Exit works only at your pitch.'); }
    const photo = await takePhoto('Photograph the same view as your before photo');
    if (!photo) return;
    pending = { fix, photo };
    return submitCheckOut();
  }
  // 2-minute rule: count down on screen and keep the button shut until points are possible.
  let waitS = cleanExitWaitS(trip);
  const waitNote = el('div', { class: 'notice-ochre', role: 'status', 'aria-live': 'polite' });
  const paintWait = () => {
    waitS = cleanExitWaitS(trip);
    waitNote.hidden = waitS <= 0;
    waitNote.textContent = `Clean Exit opens in ${fmtMinSec(waitS)}, the minimum time at camp.`;
    if (!running) btn.disabled = waitS > 0;
  };
  paintWait();
  if (waitS > 0) {
    const tick = setInterval(() => {
      if (!waitNote.isConnected) { clearInterval(tick); return; }
      paintWait();
      if (waitS <= 0) clearInterval(tick);
    }, 1000);
  }
  btn.onclick = async () => {
    if (running || cleanExitWaitS(trip) > 0) return;
    running = true;
    btn.disabled = true;
    try { await startCheckOut(); } finally { running = false; if (btn.isConnected) btn.disabled = cleanExitWaitS(trip) > 0; }
  };

  render(el('div', {},
    el('div', { class: 'photo' },
      before ? el('img', { src: before, alt: 'Your before photo' }) : null,
      el('span', { class: 'tag', style: 'left:12px;bottom:12px', textContent: 'Before, ' + fmtWhen(trip.checkin_at) })),
    el('div', { class: 'pad stack' },
      el('h2', { textContent: 'Is the pitch clear of litter?' }),
      choice,
      el('p', { class: 'sub', textContent: 'Stand where you took the before photo and frame the same view.' })),
    waitNote,
    el('div', { class: 'actions' }, btn)));
}

const RESULT_TEXT = { pass: 'Left clean (self-reported)', needs_check: 'Clean Exit recorded', fail: 'Litter left' };
function showResult(trip, beforeUrl, afterUrl, ledgerPts) {
  setTopbar({ title: 'Trip result', back: '#/' });
  const mins = Math.max(0, Math.round((new Date(trip.checkout_at) - new Date(trip.checkin_at)) / 60000));
  const short = (trip.result_reasons || []).some(r => /shorter than/i.test(r));
  const ptsLine = ledgerPts > 0
    ? `+${ledgerPts} points added to your passport`
    : short
      ? 'Saved. No points this time: stay at least 2 minutes between your before and after photos to earn points.'
      : trip.result === 'needs_check'
        ? 'Saved. No points yet: the automatic checks could not confirm this Clean Exit.'
        : 'Saved. No points for this Clean Exit.';

  render(el('div', {},
    el('div', { class: 'photo' },
      el('img', { src: afterUrl, alt: 'Your after photo' }),
      beforeUrl ? el('div', { class: 'inset' }, el('img', { src: beforeUrl, alt: 'Your before photo' })) : null,
      el('span', { class: 'tag', style: 'right:12px;bottom:12px', textContent: 'After, now' })),
    el('div', { class: 'pad' },
      el('div', { class: 'result ' + trip.result, textContent: RESULT_TEXT[trip.result] || trip.result }),
      el('p', { style: 'color:var(--dune-ink);font-weight:600;margin-top:4px', textContent: ptsLine })),
    el('div', { class: 'stats' },
      el('div', {}, el('div', { class: 'num', style: 'font-size:22px', textContent: '±' + Math.round(trip.checkout_accuracy_m || 0) + ' m' }), el('div', { class: 'lab', textContent: 'GPS accuracy' })),
      el('div', {}, el('div', { class: 'num', style: 'font-size:22px', textContent: trip.group_size }), el('div', { class: 'lab', textContent: 'people' })),
      el('div', {}, el('div', { class: 'num', style: 'font-size:22px', textContent: mins }), el('div', { class: 'lab', textContent: 'minutes' }))),
    el('div', { class: 'honest-box stack' },
      trip.result_reasons?.length
        ? el('div', {}, el('strong', { textContent: 'Rule check notes: ' }), el('span', { textContent: trip.result_reasons.join('; ') }))
        : el('div', {}, el('strong', { textContent: 'Checked by rules: ' }), el('span', { textContent: 'photos differ, within 150 m, over minimum time, GPS ok.' })),
      el('div', {}, el('strong', { textContent: 'Your answer: ' }), el('span', { textContent: trip.left_litter === true ? 'you said litter was left.' : 'you said you left it clean. Nobody has checked this yet.' })),
      el('div', {}, el('strong', { textContent: 'Not checked: ' }), el('span', { textContent: 'whether litter is visible in the photo.' }))),
    el('div', { class: 'actions' },
      el('a', { class: 'btn btn-primary', href: '#/passport', textContent: 'Open my passport' }),
      el('a', { class: 'btn btn-quiet', href: '#/', textContent: 'Back to Home' }))));
}

// ---------- 7. Impact Passport (#/passport) ----------

// ---------- Weekly leaderboard (tester feedback, Dec 15, 2026) ----------
// Nicknames only. Points need presence and daily caps, so the board cannot be farmed from home.
function leaderboardSection(profile) {
  const list = el('ol', { class: 'leader-list' }, el('li', { class: 'sub', textContent: 'Loading this week…' }));
  const optIn = el('input', { type: 'checkbox', checked: !profile?.leaderboard_opt_out });
  const draw = rows => {
    if (!rows.length) {
      list.replaceChildren(el('li', { class: 'empty', textContent: 'No points yet this week. Log litter or wildlife, or do a Clean Exit, to take the top spot.' }));
      return;
    }
    list.replaceChildren(...rows.map(r => el('li', { class: 'leader-row' + (r.is_me ? ' me' : '') },
      el('span', { class: 'leader-rank', textContent: `${r.rank}` }),
      el('span', { class: 'leader-name', textContent: r.display_name + (r.is_me ? ' (you)' : '') }),
      el('span', { class: 'leader-acts sub', textContent: `${r.actions} action${r.actions === 1 ? '' : 's'}` }),
      el('strong', { class: 'leader-pts', textContent: `${r.points} pts` }))));
  };
  const load = () => Promise.resolve().then(() => D.leaderboardWeek()).then(draw).catch(() => draw([]));
  optIn.onchange = async () => {
    try {
      await D.setLeaderboardOptOut(!optIn.checked);
      say(optIn.checked ? 'You are on the leaderboard.' : 'You are hidden from the leaderboard.');
      load();
    } catch (e) {
      optIn.checked = !optIn.checked;
      say(friendlyError(e));
    }
  };
  load();
  return el('section', {},
    el('div', { class: 'section-hd' }, el('h2', { textContent: 'This week\'s top 10' })),
    el('p', { class: 'sub', style: 'padding:0 16px 6px', textContent: 'Pilot board, resets every Monday. Only nicknames are shown, never where you were.' }),
    list,
    profile ? el('label', { class: 'check', style: 'padding:6px 16px 12px' }, optIn, el('span', { textContent: 'Show my nickname on the leaderboard' })) : null);
}

export async function passport() {
  if (!configured()) return notReady();
  const p = await D.profile().catch(() => null);

  if (!p) {
    setTopbar({ title: 'Passport' });
    return render(el('div', {},
      el('div', { class: 'pad stack' },
        el('h1', { textContent: 'Your impact passport' }),
        el('p', { class: 'sub', textContent: 'Every litter report, wildlife sighting, clean exit and event check-in writes to one verifiable ledger.' }),
        el('div', { class: 'actions', style: 'padding-left:0;padding-right:0' },
          el('a', { class: 'btn btn-primary', href: '#/start?next=%23%2Fpassport', textContent: 'Start my passport' }),
          el('a', { class: 'btn btn-outline', href: '#/signin', textContent: 'Researcher sign-in' }))),
      leaderboardSection(null)));
  }

  const isRes = p.role !== 'member' && !p.anonymous;
  setTopbar({
    title: 'Passport',
    right: isRes
      ? el('a', { class: 'role-pill is-research', href: '#/research', textContent: 'Open Research →' })
      : el('a', { class: 'top-link', href: '#/signin', textContent: 'Researcher →' }),
  });

  let ledgerErr = null;
  const [ledger, drafts] = await Promise.all([D.myLedger().catch(e => { ledgerErr = e; return []; }), D.draftCount().catch(() => 0)]);
  // No signal: say so instead of showing 0 points, which looks like a wiped passport.
  if (ledgerErr && D.isNetworkError(ledgerErr)) {
    return render(el('div', {},
      el('div', { class: 'pad stack' }, el('h1', { textContent: p.display_name || 'Your impact passport' })),
      offlineNotice(),
      drafts ? el('p', { class: 'pad sub', textContent: `${drafts} record${drafts > 1 ? 's' : ''} saved on this phone, sent when signal returns.` }) : null,
      el('div', { class: 'actions' }, el('button', { class: 'btn btn-outline', textContent: 'Try again', onclick: () => passport() }))));
  }
  const s = summarise(ledger);
  const earnedCount = s.badges.filter(b => b.earned).length;

  const syncChip = el('button', {
    class: 'top-pill',
    textContent: `${drafts} waiting to send`,
    onclick: async () => {
      if (!drafts) return say('Everything on this phone is synced.');
      const sent = await D.retryDrafts();
      say(sent ? `Sent ${sent} waiting record${sent === 1 ? '' : 's'}.` : 'Still offline — drafts are safe on this phone.');
      passport();
    },
  });

  const actionKind = act => {
    if (act === 'report_litter' || act === 'cleanup') return 'litter';
    if (act === 'report_sighting') return 'sighting';
    if (act === 'event') return 'event';
    return 'trip';
  };

  render(el('div', {},
    el('div', { class: 'pad' },
      el('div', { style: 'display:flex;align-items:center;justify-content:space-between;gap:8px' },
        el('div', { style: 'display:flex;align-items:center;gap:8px' },
          el('h1', { style: 'font-size:24px', textContent: p.display_name }),
          el('span', { class: 'status-pill', textContent: isRes ? 'Researcher' : 'Camper' })),
        syncChip),
      el('div', { style: 'display:flex;align-items:baseline;gap:10px;margin-top:8px' },
        el('span', { class: 'num c-sea', style: 'font-size:34px;font-weight:700', textContent: `${s.points} points` }),
        el('span', { class: 'sub', textContent: `${s.streakWeeks} week${s.streakWeeks === 1 ? '' : 's'} running` }))),
    el('div', { class: 'stats stats-4' },
      el('div', {}, el('div', { class: 'num c-litter', textContent: s.counts.litter }), el('div', { class: 'lab', textContent: 'litter' })),
      el('div', {}, el('div', { class: 'num c-wild', textContent: s.counts.sightings }), el('div', { class: 'lab', textContent: 'wildlife' })),
      el('div', {}, el('div', { class: 'num', textContent: s.counts.cleanExits }), el('div', { class: 'lab', textContent: 'clean exits' })),
      el('div', {}, el('div', { class: 'num c-sea', textContent: s.counts.cleanups }), el('div', { class: 'lab', textContent: 'cleaned' }))),
    el('div', { class: 'stats-note', style: 'display:flex;justify-content:space-between;gap:8px' },
      el('strong', { textContent: 'Next goal' }),
      el('span', { textContent: s.nextGoal })),
    leaderboardSection(p),
    el('div', { class: 'section-hd' }, el('h2', { textContent: `Badges (${earnedCount} of 6)` })),
    el('div', { class: 'badge-grid' }, s.badges.map(b => el('div', { class: `badge-cell ${b.earned ? 'earned' : 'locked'}` },
      el('div', { class: 'badge-head' },
        el('span', { textContent: b.earned ? '[✓]' : '[ ]', style: `color:${b.earned ? 'var(--mangrove)' : 'var(--muted)'}` }),
        el('span', { textContent: b.name })),
      el('div', { class: 'badge-desc', textContent: b.rule })))),
    el('div', { class: 'section-hd' }, el('h2', { textContent: 'Recent actions' })),
    s.recent.length
      ? el('ul', { class: 'list' }, s.recent.map(r => el('li', {},
          el('div', { class: 'feed-row' },
            typeBadge(actionKind(r.action)),
            el('div', { class: 'feed-main' },
              el('div', { class: 'feed-title-text', style: 'font-weight:500', textContent: label(r.action) }),
              el('div', { class: 'feed-sub', textContent: r.note || '' })),
            el('div', { class: 'feed-end' },
              r.delta > 0 ? el('strong', { class: 'c-ochre-ink', textContent: `+${r.delta}` }) : el('span', { class: 'sub', textContent: '0 pts' }),
              el('span', { class: 'sub', textContent: relTime(r.created_at) }))))))
      : el('p', { class: 'empty', textContent: 'Your first record, clean exit, or event check-in shows here.' }),
    el('div', { class: 'actions' },
      el('button', {
        class: 'btn btn-outline',
        textContent: 'Sign out',
        onclick: async () => { await D.signOut(); window.dispatchEvent(new Event('app:refresh')); go('#/'); },
      }))));
}
