import * as V from './views.js';
import * as VE from './views-events.js';
import * as VR from './views-research.js';
import * as VH from './views-help.js';
import * as D from './data.js';
import { say, closeSheet, friendlyError } from './ui.js';
import { state, cleanExitWaitS, fmtMinSec } from './views-shared.js';

const routes = [
  [/^#\/?$/, () => V.home(), 'home'],
  [/^#\/sites$/, () => V.pickSite(), 'home'],
  [/^#\/site\/([a-z0-9-]+)$/, m => V.site(m[1]), 'home'],
  [/^#\/map(?:\?.*)?$/, () => V.publicMap(), 'map'],
  [/^#\/help$/, () => VH.helpResearch(), 'home'],
  [/^#\/add(?:\?.*)?$/, () => V.add(), 'add'],
  [/^#\/events$/, () => VE.eventsView(), 'events'],
  [/^#\/passport$/, () => V.passport(), 'passport'],
  [/^#\/start(?:\?next=(.*))?$/, m => V.start(m[1] ? decodeURIComponent(m[1]) : '#/'), 'passport'],
  [/^#\/checkin\/([a-z0-9-]+)$/, m => V.checkin(m[1]), 'home'],
  [/^#\/checkout$/, () => V.checkout(), 'home'],
  [/^#\/signin$/, () => VR.signin(), 'passport'],
  [/^#\/research$/, () => VR.research(), 'passport'],
  [/^#\/record\/([0-9a-f-]+)$/, m => VR.record(m[1]), 'passport'],
];

let tripTimer = 0;
async function chrome() {
  const [trip, sites] = await Promise.all([
    D.openTrip().catch(() => null),
    D.siteList().catch(() => []),
  ]);
  const bar = document.getElementById('tripbar');
  if (!bar) return;
  clearInterval(tripTimer);
  bar.hidden = !trip;
  if (trip) {
    const mins = Math.max(0, Math.round((Date.now() - new Date(trip.checkin_at).getTime()) / 60000));
    const siteName = sites.find(s => s.id === trip.site_id)?.name_en
      || sites.find(s => s.slug === state.siteSlug)?.name_en
      || 'active site';
    const link = Object.assign(document.createElement('a'), { href: '#/checkout', textContent: 'Clean Exit' });
    const wait = Object.assign(document.createElement('span'), { className: 'tripbar-wait' });
    bar.replaceChildren(document.createTextNode(`At ${siteName} · ${mins}m`), link);
    // 2-minute rule: show the countdown next to the link so nobody checks out for 0 points by accident.
    const paint = () => {
      const s = cleanExitWaitS(trip);
      if (s > 0) {
        wait.textContent = `opens in ${fmtMinSec(s)}`;
        if (!wait.isConnected) bar.insertBefore(wait, link);
      } else {
        wait.remove();
        clearInterval(tripTimer);
      }
    };
    paint();
    if (cleanExitWaitS(trip) > 0) tripTimer = setInterval(paint, 1000);
  }
}

// Monotonic navigation counter: a slow view (Home runs 8 queries) that finishes after a newer tab
// must not leave its screen on top (logic eval, Dec 19, 2026). If a stale view resolves after the
// newer one has painted, the newer one is painted again.
let navSeq = 0;
let paintedSeq = 0;

async function route(opts) {
  const seq = ++navSeq;
  if (opts?.repaint !== true) closeSheet();
  const hash = location.hash || '#/';
  for (const [re, fn, tab] of routes) {
    const m = hash.match(re);
    if (m) {
      document.querySelectorAll('.nav a').forEach(a => a.setAttribute('aria-current', a.dataset.tab === tab ? 'page' : 'false'));
      try {
        await fn(m);
      } catch (e) {
        if (seq === navSeq) say(friendlyError(e));
      }
      if (seq !== navSeq) {
        if (paintedSeq === navSeq) route({ repaint: true });
        return;
      }
      paintedSeq = seq;
      chrome();
      return;
    }
  }
  location.hash = '#/';
}

window.addEventListener('hashchange', route);
window.addEventListener('app:refresh', () => chrome());
window.addEventListener('online', async () => {
  const n = await D.retryDrafts().catch(() => 0);
  if (n) say(`${n} saved record${n > 1 ? 's' : ''} sent.`);
});
// First visit: assets load before the service worker controls the page, so fetch them once more
// through it to fill the offline cache (logic eval, Dec 19, 2026).
function warmOfflineCache() {
  try {
    const seen = new Set();
    performance.getEntriesByType('resource').forEach(r => {
      let u;
      try { u = new URL(r.name); } catch { return; }
      if (u.origin !== location.origin && u.hostname !== 'cdn.jsdelivr.net') return;
      if (seen.has(u.href)) return;
      seen.add(u.href);
      fetch(u.href, { credentials: 'same-origin' }).catch(() => {});
    });
  } catch { /* old browsers */ }
}
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
  if (navigator.serviceWorker.controller) setTimeout(warmOfflineCache, 3000);
  else navigator.serviceWorker.addEventListener('controllerchange', warmOfflineCache, { once: true });
}
route();
D.retryDrafts().then(n => { if (n) say(`${n} saved record${n > 1 ? 's' : ''} sent.`); }).catch(() => {});
