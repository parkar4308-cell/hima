// Shared view helpers, bottom sheets (Site Picker, Quick Start, Confirm/Clean, Export), and map helpers.
import { el, say, busy, openSheet, closeSheet, typeBadge, statusPill, relTime, friendlyError } from './ui.js';
import { takePhoto } from './camera.js';
import { getFix, unblockSteps, isIOS, locationError } from './geo.js';
import * as D from './data.js';
import { buildCsv, buildPublicCsv } from './export.js';
import { DATASET_NAME } from './config.js';
import { fetchInatLive, filterInat, INAT_GROUPS, MONTHS, inatLabel } from './inat.js';

export const COLORS = { litter: '#B7791F', sighting: '#2F6B3F', inat: '#0E5A6E' };
export const LITTER = [
  ['plastic', 'Plastic'],
  ['fishing_net_or_line', 'Net or line'],
  ['cans_or_metal', 'Cans, metal'],
  ['glass', 'Glass'],
  ['charcoal_or_food', 'Charcoal, food'],
  ['other_litter', 'Other'],
];
export const GROUPS = [
  ['bird', 'Bird'],
  ['reptile', 'Reptile'],
  ['mammal', 'Mammal'],
  ['marine', 'Marine'],
  ['insect', 'Insect'],
  ['plant', 'Plant'],
  ['other', 'Other'],
];

// Clean Exit earns points only after 2 minutes at camp (server rule, "shorter than" reason).
// Shared by #/checkout and the open-trip bar so nobody burns a trip in the first 30 seconds.
export const MIN_STAY_S = 120;
export function cleanExitWaitS(trip, now = Date.now()) {
  const start = new Date(trip?.checkin_at).getTime();
  if (!Number.isFinite(start)) return 0;
  return Math.min(MIN_STAY_S, Math.max(0, Math.ceil(MIN_STAY_S - (now - start) / 1000)));
}
export const fmtMinSec = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

// Shown when a screen could not load because there is no signal, instead of an empty state that looks like lost data.
export const OFFLINE_TEXT = 'You are offline. Showing nothing new until signal returns.';
export function offlineNotice() {
  return el('div', { class: 'notice-ochre', role: 'status' }, OFFLINE_TEXT);
}

export const state = {
  siteSlug: localStorage.getItem('dhafra:site') || 'mirfa-beach',
  lastFix: null,
  lastKind: localStorage.getItem('dhafra:kind') || 'litter',
};

export const setActiveSiteSlug = slug => {
  state.siteSlug = slug;
  localStorage.setItem('dhafra:site', slug);
};

export function roleTopbarPill(profile) {
  if (profile && profile.role !== 'member' && !profile.anonymous) {
    return el('a', { class: 'role-pill is-research', href: '#/research', textContent: 'Research' });
  }
  // Signed out: say what the pill does (opens your passport), not a role name (eval, Dec 19, 2026).
  const icon = el('span', { class: 'pill-icon', 'aria-hidden': 'true', innerHTML: '<svg viewBox="0 0 24 24"><rect x="5" y="3" width="14" height="18" rx="2"/><circle cx="12" cy="10" r="3"/><path d="M8.5 16.5h7"/></svg>' });
  if (!profile) return el('a', { class: 'role-pill', href: '#/passport', 'aria-label': 'Start your passport' }, icon, el('span', { textContent: 'Start' }));
  return el('a', { class: 'role-pill', href: '#/passport', 'aria-label': 'Your passport' }, icon, el('span', { class: 'pill-name', textContent: profile.display_name || 'Passport' }));
}

export function leafletMap(node, center = [23.85, 53.35], zoom = 8) {
  if (typeof L === 'undefined') {
    node.textContent = 'Map unavailable offline.';
    return null;
  }
  const m = L.map(node, { zoomControl: false, attributionControl: true }).setView(center, zoom);
  // Esri World Street Map: English labels and no key (standard OSM tiles show Arabic in the UAE; CARTO now needs a key).
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 19,
    attribution: 'Tiles &copy; Esri &middot; &copy; OpenStreetMap',
  }).addTo(m);
  setTimeout(() => m.invalidateSize(), 60);
  return m;
}

export const dot = (lat, lng, color, r = 7) =>
  L.circleMarker([lat, lng], { radius: r, color: '#EEF0EA', weight: 2, fillColor: color, fillOpacity: 0.95 });

// Sensitive species are rendered as a 0.2 deg obscuring cell (never a pinpoint) on public maps.
export function sensitiveCellLayer(lat, lng) {
  const cell = 0.2;
  const bLat = Math.floor(lat / cell) * cell;
  const bLng = Math.floor(lng / cell) * cell;
  return L.rectangle([[bLat, bLng], [bLat + cell, bLng + cell]], {
    color: '#2F6B3F',
    weight: 1.5,
    dashArray: '4 4',
    fillColor: '#2F6B3F',
    fillOpacity: 0.14,
  });
}

export function litterLabel(r) {
  const found = LITTER.find(([k]) => k === r.litter_type);
  return r.label || r.user_choice || found?.[1] || r.litter_type || 'Litter';
}

export function wildlifeLabel(r) {
  const found = GROUPS.find(([k]) => k === r.taxon_group);
  return r.label || r.user_choice || r.species_text || found?.[1] || r.taxon_group || 'Wildlife';
}

export function recordLabel(r) {
  return r.kind === 'litter' ? litterLabel(r) : wildlifeLabel(r);
}

// Joins open litter with non-sensitive wildlife sightings using rank.js
export function rankOpenLitter(reports, inat = [], { includeSensitive = false } = {}) {
  if (typeof window.rankLitter !== 'function') return [];
  const openLitter = (reports || [])
    .filter(r => r.kind === 'litter' && r.status !== 'closed' && r.lat != null && r.lng != null)
    .map(r => ({ ...r, title: recordLabel(r) }));
  if (!openLitter.length) return [];

  const animals = [
    ...(reports || [])
      .filter(r => r.kind === 'sighting' && (includeSensitive || !r.is_sensitive) && r.lat != null && r.lng != null)
      .map(r => ({ lat: r.lat, lng: r.lng, name: recordLabel(r), hidden: false })),
    ...(inat || [])
      .filter(o => o.lat != null && o.lng != null)
      .map(o => ({ lat: o.lat, lng: o.lng, name: o.common_name || o.taxon_name || 'Wildlife', hidden: false })),
  ];
  return window.rankLitter(openLitter, animals);
}


// iPhones ask once and remember the answer: explain first, so people tap Allow (tester on iPhone, Dec 15, 2026).
const PRIMED_KEY = 'hima:location-primed';
export async function primeLocation() {
  try { if (localStorage.getItem(PRIMED_KEY)) return true; } catch { /* private mode */ }
  let perm = 'prompt';
  try { perm = (await navigator.permissions?.query({ name: 'geolocation' }))?.state || 'prompt'; } catch { /* Safari before 16 */ }
  if (perm === 'granted') { try { localStorage.setItem(PRIMED_KEY, '1'); } catch { /* ignore */ } return true; }
  if (perm === 'denied') return true;   // getFix fails fast and explainLocation shows the unblock steps
  return new Promise(resolve => {
    let answered = false;
    openSheet({
      title: 'Hima needs your location',
      onClose: () => { if (!answered) resolve(false); },
      body: close => el('div', { class: 'pad-y stack' },
        el('p', { textContent: 'Records and Clean Exits only count where you are standing, so Hima checks your location when you save, check in or check out.' }),
        el('p', { style: 'font-weight:600', textContent: isIOS() ? 'Next, your iPhone will ask. Tap "Allow While Using App".' : 'Next, your browser will ask. Tap "Allow".' }),
        el('p', { class: 'sub', textContent: 'The public only sees a blurred area, never your exact spot.' }),
        el('button', { class: 'btn btn-primary', textContent: 'Continue', onclick: () => {
          answered = true;
          try { localStorage.setItem(PRIMED_KEY, '1'); } catch { /* ignore */ }
          close();
          resolve(true);
        } })),
    });
  });
}

// getFix for actions a person started: explain first on the very first ask.
export async function getFixPrimed(opts) {
  if (!(await primeLocation())) throw Object.assign(locationError(0, 'Location not shared.'), { cancelled: true });
  return getFix(opts);
}

// One place to explain a failed location check (tester on iPhone, Dec 15, 2026).
export function explainLocation(e, why = '') {
  if (!e?.isLocation) return say(friendlyError(e));
  if (e.cancelled) return;
  if (e.code !== 1) return say(`${e.message}${why ? ' ' + why : ''}`);
  openSheet({
    title: 'Allow location for Hima',
    body: close => el('div', { class: 'pad-y stack' },
      el('p', { textContent: `${why ? why + ' ' : ''}Your ${isIOS() ? 'iPhone' : 'browser'} is blocking location for this site, so it cannot ask you again from here.` }),
      el('ol', { class: 'steps' }, unblockSteps().map(t => el('li', { textContent: t }))),
      el('p', { class: 'sub', textContent: 'Hima only uses your location when you save, check in or check out. Records show a blurred area to the public.' }),
      el('button', { class: 'btn btn-primary', textContent: 'I changed it, reload', onclick: () => { close(); location.reload(); } })),
  });
}

// Value-first Quick Start sheet: runs only at the moment of the first save/check-in.
export function ensureContributor(onReady) {
  return new Promise(async resolve => {
    const p = await D.profile().catch(() => null);
    if (p && p.consent_at) {
      if (onReady) await onReady(p);
      resolve(p);
      return;
    }
    const nameInput = el('input', {
      type: 'text', maxLength: 30, value: p?.display_name || '',
      placeholder: 'Your first name or nickname', autocomplete: 'nickname',
    });
    const consent = el('input', { type: 'checkbox' });
    const btn = el('button', { class: 'btn btn-primary', textContent: 'Save and continue' });
    let finished = false;
    openSheet({
      title: 'One-time setup: your passport',
      onClose: () => { if (!finished) resolve(null); },
      body: close => {
        btn.onclick = async () => {
          if (!nameInput.value.trim()) return say('Enter a name or nickname first.');
          if (!consent.checked) return say('Tick the agreement box to continue.');
          const undo = busy(btn, 'Starting…');
          try {
            await D.startAnonymous(nameInput.value.trim());
            finished = true;
            close();
            window.dispatchEvent(new Event('app:refresh'));
            const prof = await D.profile().catch(() => ({ display_name: nameInput.value.trim(), consent_at: new Date().toISOString() }));
            if (onReady) await onReady(prof);
            resolve(prof);
          } catch (e) {
            undo();
            say(friendlyError(e));
          }
        };
        return el('div', { class: 'pad-y stack' },
          el('p', { class: 'sub', textContent: 'You only do this once on this phone. No email needed. Your nickname shows on your passport and the weekly leaderboard (you can hide it). Photos carry no hidden location data.' }),
          el('label', { class: 'field' }, 'Nickname', nameInput),
          el('label', { class: 'check' }, consent,
            el('span', { textContent: 'I am 18+. I will photograph the ground, litter and wildlife, not people. Records are shared as CC BY 4.0 open data with sensitive species blurred.' })),
          btn);
      },
    });
  });
}

// Site Picker Sheet with optional GPS locate + "Start a new spot here"
export async function openSitePickerSheet(onSelect) {
  const sites = await D.siteList().catch(() => []);
  const distKm = (a, b) => (typeof window.distanceKm === 'function' ? window.distanceKm(a, b) : null);

  openSheet({
    title: 'Choose an Al Dhafra site',
    body: close => {
      const listEl = el('ul', { class: 'list' });
      const drawList = () => {
        const sorted = [...sites].map(s => ({
          ...s,
          km: state.lastFix && s.lat != null ? distKm(state.lastFix, s) : null,
        })).sort((a, b) => (a.km ?? 9999) - (b.km ?? 9999));

        listEl.replaceChildren(...sorted.map(s => el('li', {},
          el('button', {
            class: 'feed-row',
            onclick: () => {
              setActiveSiteSlug(s.slug);
              close();
              if (onSelect) onSelect(s);
            },
          },
          el('div', { class: 'feed-main' },
            el('div', { class: 'feed-title' }, el('span', { textContent: s.name_en })),
            el('div', { class: 'feed-sub', textContent: s.km != null ? `${s.kind} · ${s.km.toFixed(1)} km away` : s.kind })),
          s.slug === state.siteSlug ? el('span', { class: 'status-pill status-confirmed', textContent: 'Active' }) : null))));
      };
      drawList();

      const locateBtn = el('button', { class: 'btn btn-outline btn-sm', textContent: 'Use my GPS to find nearest' });
      const spotBox = el('div', { class: 'stack', hidden: true });
      const spotName = el('input', { type: 'text', maxLength: 40, placeholder: 'Mirfa north camp' });
      const createBtn = el('button', { class: 'btn btn-primary btn-sm', textContent: 'Start a new 500 m spot here' });

      createBtn.onclick = async () => {
        if (!state.lastFix) return;
        const ok = await ensureContributor();
        if (!ok) return;
        const undo = busy(createBtn, 'Creating…');
        try {
          const s = await D.createSpot(state.lastFix, spotName.value);
          setActiveSiteSlug(s.slug);
          close();
          if (onSelect) onSelect(s);
        } catch (e) {
          undo();
          say(friendlyError(e));
        }
      };
      spotBox.append(el('label', { class: 'field' }, 'Not near an existing site? Start one here', spotName), createBtn);

      locateBtn.onclick = async () => {
        const undo = busy(locateBtn, 'Checking GPS…');
        try {
          state.lastFix = await getFixPrimed({ timeoutMs: 7000, goodEnoughM: 30 });
          const near = await D.nearestSite(state.lastFix).catch(() => null);
          drawList();
          if (near) {
            setActiveSiteSlug(near.slug);
            say(`Nearest site: ${near.name_en}`);
            close();
            if (onSelect) onSelect(near);
          } else {
            undo();
            locateBtn.textContent = `GPS ±${Math.round(state.lastFix.accuracy)} m — no existing site within 500 m`;
            spotBox.hidden = false;
          }
        } catch (e) {
          undo();
          say(friendlyError(e));
        }
      };

      return el('div', {},
        el('div', { class: 'pad-y stack' }, locateBtn, spotBox),
        listEl);
    },
  });
}

// Confirm (+5 pts to reporter) or Mark Cleaned (+20 pts with after photo) sheet
export async function openConfirmCleanSheet(report, siteName, onDone) {
  const thumbUrl = report.photo_path ? await D.photoUrl(report.photo_path).catch(() => null) : null;
  openSheet({
    title: 'Check this report',
    body: close => {
      const confirmBtn = el('button', {
        class: 'btn btn-primary',
        textContent: report.status === 'confirmed' ? 'Already confirmed' : 'Confirm it is there (+5 pts to reporter)',
        disabled: report.status !== 'new',
      });
      const cleanBtn = el('button', {
        class: 'btn btn-outline',
        textContent: 'I cleaned it — take after photo (+20 pts)',
        hidden: report.kind !== 'litter' || report.status === 'closed',
      });

      confirmBtn.onclick = async () => {
        const p = await ensureContributor();
        if (!p) return;
        const undo = busy(confirmBtn, 'Checking you are here…');
        try {
          const fix = await getFixPrimed({ timeoutMs: 8000, goodEnoughM: 30 });
          const res = await D.confirmReport(report.id, fix);
          say(res.points_awarded_to_reporter
            ? `Confirmed. +${res.points_awarded_to_reporter} points to the person who reported it.`
            : 'Confirmed. The reporter has reached today\'s points limit.');
          close();
          window.dispatchEvent(new Event('app:refresh'));
          if (onDone) onDone();
        } catch (e) {
          undo();
          say(friendlyError(e));
        }
      };

      cleanBtn.onclick = async () => {
        const p = await ensureContributor();
        if (!p) return;
        let fix;
        try { fix = await getFixPrimed({ timeoutMs: 8000, goodEnoughM: 30 }); }
        catch (e) { return explainLocation(e, 'Clean-ups count only at the litter spot.'); }
        if (report.lat != null && typeof window.distanceKm === 'function') {
          const m = window.distanceKm(fix, report) * 1000;
          if (m > 2000) return say(`You are ${(m / 1000).toFixed(1)} km away. Mark it cleaned when you are at the spot.`);
        }
        const photo = await takePhoto('Photograph the spot after cleaning');
        if (!photo) return;
        const undo = busy(cleanBtn, 'Verifying clean-up…');
        try {
          const res = await D.closeLitterReport({ reportId: report.id, photo, fix });
          say(res.own_report
            ? 'Marked cleaned. Cleaning your own report earns 0 points.'
            : res.points_earned
              ? `Marked cleaned. +${res.points_earned} points added to your passport.`
              : 'Marked cleaned. You have reached today\'s clean-up points limit.');
          close();
          window.dispatchEvent(new Event('app:refresh'));
          if (onDone) onDone();
        } catch (e) {
          undo();
          say(friendlyError(e));
        }
      };

      return el('div', { class: 'pad-y stack' },
        thumbUrl ? el('div', { class: 'photo', style: 'border-radius:10px' }, el('img', { src: thumbUrl, alt: recordLabel(report) })) : null,
        el('div', { style: 'display:flex;align-items:center;gap:8px' },
          typeBadge(report.kind),
          el('h3', { textContent: recordLabel(report) }),
          statusPill(report.status)),
        el('p', { class: 'sub', textContent: `${siteName || 'Al Dhafra'} · ${relTime(report.observed_at)}` }),
        report.is_sensitive
          ? el('p', { class: 'sub', textContent: 'Sensitive wildlife: exact coordinates and photo are hidden from the public.' })
          : null,
        el('p', { class: 'sub', textContent: 'Two-person rule: you cannot confirm your own report, and cleaning your own litter report earns 0 points.' }),
        confirmBtn,
        cleanBtn);
    },
  });
}

// Export sheet (Public CC BY CSV or logged Researcher Darwin Core CSV)
export function openExportSheet({ rows, exact, siteNames = {} }) {
  openSheet({
    title: exact ? `Export ${rows.length} exact records` : `Export ${rows.length} public records`,
    body: close => {
      const pledge = el('input', { type: 'checkbox', checked: !exact });
      const btn = el('button', { class: 'btn btn-primary', textContent: 'Download Darwin Core CSV' });
      btn.onclick = async () => {
        if (exact && !pledge.checked) return say('Confirm the data-use terms before downloading exact coordinates.');
        const undo = busy(btn, 'Preparing CSV…');
        try {
          let csv;
          if (exact) {
            const withPhotos = rows.map(r => ({ ...r, photo_url: r.photo_path ? `photo:${r.photo_path}` : '' }));
            csv = buildCsv(withPhotos, { exact: true, dataset: DATASET_NAME });
            await D.logResearchExport(rows.length, { exact: true });
          } else {
            csv = buildPublicCsv(rows, { siteNames, dataset: `${DATASET_NAME} (CC BY public)` });
          }
          const a = el('a', {
            href: URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })),
            download: `dhafra-${exact ? 'research' : 'public'}-${new Date().toISOString().slice(0, 10)}.csv`,
          });
          document.body.append(a);
          a.click();
          a.remove();
          say(`Downloaded ${rows.length} records.`);
          close();
        } catch (e) {
          undo();
          say(friendlyError(e));
        }
      };

      return el('div', { class: 'pad-y stack' },
        el('p', { class: 'sub', textContent: exact
          ? 'Columns follow Darwin Core with CC BY 4.0 licence and citation headers.'
          : 'Public CC BY 4.0 export: sensitive species are generalised and observer IDs are stripped.' }),
        exact ? el('label', { class: 'check' }, pledge,
          el('span', { textContent: 'I will not re-share exact coordinates of sensitive species. This download is logged.' })) : null,
        btn);
    },
  });
}

// ---------- Live iNaturalist overlay (all wild animals in view), shared by the public and research maps ----------

// m: Leaflet map. cardSlot: where the tapped-sighting card goes (null = use a Leaflet popup).
// fallback: rows from our inat_cache copy, used when the live API is unreachable.
// isOn(): whether the overlay should currently show.
export function attachInatOverlay({ m, cardSlot = null, fallback = [], isOn = () => true }) {
  const layer = m ? L.layerGroup().addTo(m) : null;
  let data = { items: [], total: 0, live: false };
  let group = 'all';
  let month = 0;
  let seq = 0;

  const status = el('span', { class: 'gps-line inat-status', textContent: '' });
  const groupSel = el('select', { 'aria-label': 'Animal group' },
    INAT_GROUPS.map(([v, t]) => el('option', { value: v, textContent: t })));
  const monthSel = el('select', { 'aria-label': 'Month seen' },
    el('option', { value: '0', textContent: 'Any month' }),
    MONTHS.map((t, i) => el('option', { value: String(i + 1), textContent: t })));
  groupSel.onchange = () => { group = groupSel.value; draw(); };
  monthSel.onchange = () => { month = Number(monthSel.value); draw(); };
  const controls = el('div', { class: 'inat-tools' }, groupSel, monthSel, status);

  function openPhoto(o) {
    openSheet({
      title: inatLabel(o),
      body: el('div', { class: 'pad-y stack' },
        el('img', { class: 'inat-photo', src: o.photo_url, alt: `Photo of ${inatLabel(o)} on iNaturalist` }),
        el('p', { class: 'sub', textContent: o.photo_credit || `iNaturalist observer, ${o.photo_license.toUpperCase()}` }),
        el('a', { class: 'btn btn-outline btn-sm', href: o.url, target: '_blank', rel: 'noopener noreferrer', textContent: 'View on iNaturalist' })),
    });
  }

  function card(o) {
    const where = o.obscured
      ? 'Location blurred by iNaturalist to protect the animal or the observer.'
      : (o.accuracy_m ? `Placed to ±${Math.round(o.accuracy_m)} m` : 'Accuracy not given');
    return el('div', { class: 'map-card stack' },
      el('div', { class: 'inat-head' },
        o.thumb_url ? el('button', { class: 'inat-thumb', 'aria-label': 'Open photo', onclick: () => openPhoto(o) },
          el('img', { src: o.thumb_url, alt: '' })) : null,
        el('div', {},
          el('strong', { textContent: o.common_name || o.taxon_name }),
          o.common_name ? el('p', { class: 'sub', style: 'font-style:italic', textContent: o.taxon_name }) : null)),
      el('p', { class: 'sub', textContent: `iNaturalist research grade · seen ${o.observed_on || 'date unknown'}${o.observer ? ' by ' + o.observer : ''}` }),
      el('p', { class: 'sub', textContent: where }),
      !o.thumb_url && o.has_photo ? el('p', { class: 'sub', textContent: 'The photo is all rights reserved, so it is only shown on iNaturalist.' }) : null,
      el('a', { class: 'btn btn-outline btn-sm', href: o.url, target: '_blank', rel: 'noopener noreferrer', textContent: 'View on iNaturalist' }));
  }

  function draw() {
    if (!layer) return;
    layer.clearLayers();
    controls.hidden = !isOn();
    if (!isOn()) return;
    const shown = filterInat(data.items, { group, month });
    shown.forEach(o => {
      const mark = o.obscured
        ? L.circleMarker([o.lat, o.lng], { radius: 6, color: COLORS.inat, weight: 2, dashArray: '2 3', fillOpacity: 0 })
        : dot(o.lat, o.lng, COLORS.inat, 5);
      if (cardSlot) mark.on('click', () => cardSlot.replaceChildren(card(o)));
      else mark.bindPopup(() => card(o));
      mark.addTo(layer);
    });
    const filtered = group !== 'all' || month;
    const of = filtered ? ` of the latest ${data.items.length}` : '';
    const more = data.total > data.items.length ? ` (${data.total} in this view, zoom in for more)` : '';
    status.textContent = data.live
      ? `${shown.length} iNaturalist sighting${shown.length === 1 ? '' : 's'}${of}${more}`
      : `iNaturalist is unreachable, showing ${shown.length} saved sighting${shown.length === 1 ? '' : 's'}`;
  }

  async function load() {
    if (!m || !isOn()) { draw(); return; }
    const b = m.getBounds();
    const mine = ++seq;
    status.textContent = 'Loading iNaturalist sightings…';
    const res = await fetchInatLive({ south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() }, { fallback });
    if (mine !== seq) return;   // a newer pan already started
    data = res;
    draw();
  }

  let t = null;
  if (m) m.on('moveend', () => { clearTimeout(t); t = setTimeout(load, 450); });
  return { controls, refresh: load, redraw: draw };
}
