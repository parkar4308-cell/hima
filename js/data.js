// Every call to Supabase lives here. Row Level Security on the server decides what each person may read or write.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY, CONSENT_VERSION, AI_ENABLED, configured } from './config.js';
import { saveDraft, dropDraft, allDrafts } from './queue.js';

export const supa = configured()
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } })
  : null;

const need = () => { if (!supa) throw new Error('The app is not connected to its database yet.'); };
const check = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

export function isMigrationMissing(err) {
  return /does not exist|schema cache|PGRST202|42883|42P01/i.test(String(err?.message || err || ''));
}

const FALLBACK_COORDS = {
  'mirfa-beach': { lat: 24.12, lng: 53.44, radius_m: 3000 },
  'tal-moreeb': { lat: 22.99, lng: 54.35, radius_m: 5000 },
  'marawah-coast': { lat: 24.28, lng: 53.26, radius_m: 4000 },
  'sir-bani-yas-shore': { lat: 24.33, lng: 52.60, radius_m: 4000 },
};

const photoCache = new Map();
const missing0011 = { sites: false, events: false, requests: false };

// ---------- people ----------
export async function session() {
  if (!supa) return null;
  const { data } = await supa.auth.getSession();
  return data.session;
}

// The profile is cached on the phone so consent and saving still work with no signal (offline queue).
const PROFILE_KEY = 'dhafra:profile';
export async function profile() {
  const s = await session();
  if (!s) return null;
  try {
    const rows = check(await supa.from('profiles').select('id, display_name, role, consent_at, leaderboard_opt_out').eq('id', s.user.id).limit(1));
    const p = rows[0] ? { ...rows[0], anonymous: !!s.user.is_anonymous } : null;
    try { if (p) localStorage.setItem(PROFILE_KEY, JSON.stringify(p)); } catch { /* storage full */ }
    return p;
  } catch (e) {
    try {
      const cached = JSON.parse(localStorage.getItem(PROFILE_KEY) || 'null');
      if (cached && cached.id === s.user.id) return cached;
    } catch { /* bad cache */ }
    throw e;
  }
}

export async function startAnonymous(displayName, _retried = false) {
  need();
  const clean = (displayName || 'Visitor').trim().slice(0, 30) || 'Visitor';
  const s = await session();
  if (!s) check(await supa.auth.signInAnonymously({ options: { data: { display_name: clean } } }));
  const { data } = await supa.auth.getUser();
  // A stored session whose account no longer exists: clear it and start a fresh one (once).
  if (!data?.user) {
    if (_retried) throw new Error('Could not start a session. Please try again.');
    await supa.auth.signOut().catch(() => {});
    return startAnonymous(displayName, true);
  }
  check(await supa.from('profiles').update({
    display_name: clean,
    consent_version: CONSENT_VERSION,
    consent_at: new Date().toISOString(),
  }).eq('id', data.user.id));
}

export async function signInResearcher(email, password) {
  need();
  check(await supa.auth.signInWithPassword({ email, password }));
}

export async function signOut() { if (supa) await supa.auth.signOut(); }

// ---------- sites ----------
export async function nearestSite(fix) {
  need();
  return check(await supa.rpc('nearest_site', { p_lat: fix.lat, p_lng: fix.lng }));
}

export async function createSpot(fix, name) {
  need();
  return check(await supa.rpc('create_spot', { p_lat: fix.lat, p_lng: fix.lng, p_name: name }));
}

export async function siteSummary(slug) {
  need();
  return check(await supa.rpc('site_summary', { p_slug: slug }));
}

export async function siteList() {
  need();
  if (!missing0011.sites) {
    const { data, error } = await supa.from('sites_public').select('*').order('name_en');
    if (!error && data) {
      try { localStorage.setItem(SITES_KEY, JSON.stringify(data)); } catch { /* storage full */ }
      return data;
    }
    if (error && isMigrationMissing(error)) missing0011.sites = true;
  }
  try {
    const rows = check(await supa.from('sites').select('id, slug, name_en, name_ar, kind, radius_m, rules_note').order('name_en'));
    return rows.map(s => ({ ...s, ...(FALLBACK_COORDS[s.slug] || { lat: 23.6, lng: 53.4 }) }));
  } catch (e) {
    // No signal: use the last site list this phone saw (eval, Dec 19, 2026).
    const cached = cachedSites();
    if (cached && isNetworkError(e)) return cached;
    throw e;
  }
}

function cachedSites() {
  try {
    const rows = JSON.parse(localStorage.getItem(SITES_KEY) || 'null');
    return Array.isArray(rows) && rows.length ? rows : null;
  } catch { return null; }
}

// Offline: the nearest known site the person is inside, from the cached site list (same rule as the server).
const SITES_KEY = 'dhafra:sites';
export function nearestSiteCached(fix) {
  let sites = [];
  try { sites = JSON.parse(localStorage.getItem(SITES_KEY) || '[]'); } catch { return null; }
  const R = 6371000, rad = x => x * Math.PI / 180;
  let best = null;
  for (const s of sites) {
    if (s.lat == null || s.lng == null) continue;
    const dLat = rad(s.lat - fix.lat), dLng = rad(s.lng - fix.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(fix.lat)) * Math.cos(rad(s.lat)) * Math.sin(dLng / 2) ** 2;
    const d = 2 * R * Math.asin(Math.sqrt(h));
    const limit = (s.radius_m || 500) + Math.min(fix.accuracy || 100, 100);
    if (d <= limit && (!best || d < best.d)) best = { ...s, d };
  }
  return best;
}

export async function sitePublicRecords(siteId, limit = 30) {
  need();
  return check(await supa.from('reports_public').select('*').eq('site_id', siteId).order('observed_at', { ascending: false }).limit(limit));
}

// ---------- photos ----------
async function uploadPhoto(uid, folder, photo) {
  const path = `${uid}/${folder}/${crypto.randomUUID()}.jpg`;
  check(await supa.storage.from('photos').upload(path, photo.blob, { contentType: 'image/jpeg', upsert: false }));
  return path;
}

export async function photoUrl(path) {
  if (!supa || !path) return null;
  if (photoCache.has(path)) return photoCache.get(path);
  const { data } = await supa.storage.from('photos').createSignedUrl(path, 3600);
  const url = data?.signedUrl || null;
  if (url) photoCache.set(path, url);
  return url;
}

// ---------- trips ----------
export async function openTrip() {
  if (!supa || !(await session())) return null;
  const rows = check(await supa.from('trips').select('*').eq('result', 'open').limit(1));
  return rows[0] || null;
}

export async function checkIn({ siteId, groupSize, fix, photo }) {
  need();
  const uid = (await session()).user.id;
  const path = await uploadPhoto(uid, 'trip', photo);
  const row = {
    id: crypto.randomUUID(), site_id: siteId, group_size: groupSize,
    checkin_lat: fix.lat, checkin_lng: fix.lng, checkin_accuracy_m: fix.accuracy,
    checkin_device_at: new Date().toISOString(), checkin_photo: path, checkin_hash: photo.hash,
  };
  return check(await supa.from('trips').insert(row).select().single());
}

export async function checkOut({ tripId, fix, photo, leftLitter }) {
  need();
  const uid = (await session()).user.id;
  const path = await uploadPhoto(uid, 'trip', photo);
  return check(await supa.from('trips').update({
    checkout_lat: fix.lat, checkout_lng: fix.lng, checkout_accuracy_m: fix.accuracy,
    checkout_device_at: new Date().toISOString(), checkout_photo: path, checkout_hash: photo.hash, left_litter: leftLitter,
  }).eq('id', tripId).select().single());
}

export async function tripLedgerPoints(tripId) {
  if (!supa || !(await session())) return 0;
  const rows = check(await supa.from('points_ledger').select('delta').eq('source_table', 'trips').eq('source_id', tripId).limit(1));
  return rows[0]?.delta ?? 0;
}

// ---------- reports + peer confirm + clean-up closure ----------
// True only when the failure is a lost connection, not a server refusal (RLS, validation, expired sign-in).
export function isNetworkError(err) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const msg = String(err?.message || err || '');
  return /failed to fetch|networkerror|network request failed|load failed|network connection was lost|fetch failed|ERR_INTERNET_DISCONNECTED|ERR_NETWORK/i.test(msg);
}

// The photo is uploaded once; its path is kept on the draft so a retry never uploads it again.
// A site picked from the cached site list can be off by up to ~1 km; if the server says the person is
// not at that site, the record is saved with no site instead of being lost.
async function sendReport(draft, { persist = false } = {}) {
  const s = await session();
  if (!s) throw new Error('Sign in and accept the terms first.');
  const uid = s.user.id;
  if (draft.blob && !draft.photo_path) {
    draft.photo_path = await uploadPhoto(uid, 'report', { blob: draft.blob });
    draft.blob = null;
    if (persist) await saveDraft(draft).catch(() => {});
  }
  const photo_path = draft.photo_path || null;
  const rows = draft.rows || [draft.row];
  for (const r of rows) {
    let { error } = await supa.from('reports').insert({ ...r, photo_path });
    if (error && r.site_id && /not at this site/i.test(error.message || '')) {
      ({ error } = await supa.from('reports').insert({ ...r, site_id: null, photo_path }));
    }
    if (error && error.code !== '23505') throw new Error(error.message);
  }
}

// Only a real loss of signal saves a draft on the phone. Any other error goes back to the caller
// so the person sees what went wrong instead of a false "No signal" message.
export async function addReport(rowOrRows, photo) {
  need();
  const rows = Array.isArray(rowOrRows) ? rowOrRows : [rowOrRows];
  const s = await session();
  if (!s) throw new Error('Sign in and accept the terms first.');
  const draft = { id: rows[0].id, uid: s.user.id, rows, blob: photo?.blob || null, photo_path: null, savedAt: Date.now() };
  try {
    await sendReport(draft);
    return { sent: true };
  } catch (e) {
    if (!isNetworkError(e)) throw e;
    await saveDraft(draft);
    return { sent: false, reason: e.message };
  }
}

// Drafts are only sent by the person who made them: a draft saved under another account stays on the
// phone and is never re-attributed. A draft the server refuses (not a network error) is dropped, so it
// does not sit in "waiting to send" forever. Only one retry runs at a time.
let retrying = null;
async function retryDraftsOnce() {
  if (!supa) return 0;
  const s = await session();
  if (!s) return 0;
  let sent = 0;
  for (const d of await allDrafts()) {
    if (d.uid && d.uid !== s.user.id) continue;
    try {
      await sendReport(d, { persist: true });
      await dropDraft(d.id);
      sent++;
    } catch (e) {
      if (!isNetworkError(e)) await dropDraft(d.id).catch(() => {});
    }
  }
  return sent;
}
export function retryDrafts() {
  if (!retrying) retrying = retryDraftsOnce().finally(() => { retrying = null; });
  return retrying;
}
export const draftCount = async () => {
  const uid = (await session())?.user?.id;
  return (await allDrafts()).filter(d => !d.uid || d.uid === uid).length;
};

export async function confirmReport(reportId, fix) {
  need();
  return check(await supa.rpc('confirm_report', {
    p_report_id: reportId, p_lat: fix?.lat ?? null, p_lng: fix?.lng ?? null, p_acc: fix?.accuracy ?? null,
  }));
}

export async function closeLitterReport({ reportId, photo, fix }) {
  need();
  const uid = (await session()).user.id;
  const path = await uploadPhoto(uid, 'report', photo);
  return check(await supa.rpc('close_litter_report', {
    p_report_id: reportId,
    p_photo_path: path,
    p_photo_hash: photo.hash,
    p_lat: fix?.lat ?? null,
    p_lng: fix?.lng ?? null,
    p_acc: fix?.accuracy ?? null,
  }));
}

export async function reviewReport({ reportId, verdict, expertChoice = null, organismId = null }) {
  need();
  return check(await supa.rpc('review_report', {
    p_report_id: reportId,
    p_verdict: verdict,
    p_expert_choice: expertChoice,
    p_organism_id: organismId,
  }));
}

// ---------- passport ----------
// Weekly top 10 by points (nicknames only). Works signed out too.
export async function leaderboardWeek() {
  if (!supa) return [];
  const { data, error } = await supa.rpc('leaderboard_week');
  if (error) return [];
  return data || [];
}

export async function setLeaderboardOptOut(optOut) {
  need();
  const uid = (await session()).user.id;
  check(await supa.from('profiles').update({ leaderboard_opt_out: !!optOut }).eq('id', uid));
  try { localStorage.removeItem('dhafra:profile'); } catch { /* ignore */ }
}

export async function myLedger() {
  if (!supa || !(await session())) return [];
  return check(await supa.from('points_ledger').select('action, delta, note, source_table, source_id, created_at').order('created_at', { ascending: false }).limit(200));
}

// ---------- events ----------
export async function listEvents() {
  if (!supa || missing0011.events) return [];
  const { data, error } = await supa.from('events_public').select('*').order('starts_at', { ascending: true }).limit(100);
  if (error) {
    if (isMigrationMissing(error)) { missing0011.events = true; return []; }
    throw new Error(error.message);
  }
  return data || [];
}

export async function myEventRsvps() {
  if (!supa || !(await session())) return [];
  const { data, error } = await supa.from('event_rsvps').select('event_id, checked_in_at');
  if (error) return [];
  return data || [];
}

export async function createEvent(payload) {
  need();
  if (payload.lumaUrl) {
    let ok = false;
    try { ok = new URL(payload.lumaUrl).protocol === 'https:'; } catch { ok = false; }
    if (!ok) throw new Error('The event link must start with https://.');
  }
  return check(await supa.rpc('create_event', {
    p_title: payload.title,
    p_starts_at: payload.startsAt,
    p_site_id: payload.siteId || null,
    p_location_text: payload.locationText || null,
    p_description: payload.description || null,
    p_luma_url: payload.lumaUrl || null,
    p_organiser_name: payload.organiserName || null,
    p_category: payload.category || 'cleanup',
  }));
}

export async function rsvpEvent(eventId) {
  need();
  return check(await supa.rpc('rsvp_event', { p_event_id: eventId }));
}

export async function checkinEvent(eventId, fix) {
  need();
  return check(await supa.rpc('checkin_event', {
    p_event_id: eventId, p_lat: fix?.lat ?? null, p_lng: fix?.lng ?? null, p_acc: fix?.accuracy ?? null,
  }));
}

// ---------- observation requests & export log ----------
export async function listObservationRequests(siteId = null) {
  if (!supa || missing0011.requests) return [];
  let q = supa.from('observation_requests').select('*').eq('active', true).order('created_at', { ascending: false }).limit(30);
  if (siteId) q = q.eq('site_id', siteId);
  const { data, error } = await q;
  if (error) {
    if (isMigrationMissing(error)) missing0011.requests = true;
    return [];
  }
  return data || [];
}

export async function createObservationRequest({ siteId, taxonGroup, title, instructions, targetUntil }) {
  need();
  return check(await supa.rpc('create_observation_request', {
    p_site_id: siteId,
    p_taxon_group: taxonGroup,
    p_title: title,
    p_instructions: instructions || null,
    p_target_until: targetUntil || null,
  }));
}

export async function logResearchExport(count, filter = {}) {
  if (!supa) return;
  // Supabase query builders are awaitable but have no .catch(); a failed log must not block the download.
  // The exact download is promised to be logged, so a failed log blocks it.
  const { error } = await supa.rpc('log_research_export', { p_count: count, p_filter: filter });
  if (error) throw new Error('Could not log this export, so it was not downloaded. Try again.');
}

// ---------- maps and research ----------
export async function publicRecords() {
  if (!supa) return [];
  return check(await supa.from('reports_public').select('*').order('observed_at', { ascending: false }).limit(500));
}

export async function inatRecords() {
  if (!supa) return [];
  return check(await supa.from('inat_public').select('*').limit(500));
}

export async function researchRecords() {
  need();
  return check(await supa.from('researcher_export').select('*').order('captured_at', { ascending: false }).limit(2000));
}

export async function researchRecord(id) {
  need();
  return check(await supa.from('researcher_export').select('*').eq('id', id).single());
}

// ---------- Edge Function helpers (degrade cleanly when offline or not deployed) ----------
export async function askAiSuggestion(photo, kindHint = 'unknown') {
  if (!supa || !AI_ENABLED || !photo?.blob) return null;
  try {
    const b64 = await new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result).split(',')[1] || '');
      r.onerror = rej;
      r.readAsDataURL(photo.blob);
    });
    // Never leave the camper waiting: give up after 15 s (a cold start takes about 12 s) and let them pick manually.
    const { data, error } = await Promise.race([
      supa.functions.invoke('suggest', { body: { image_b64: b64, photo_hash: photo.hash, kind_hint: kindHint } }),
      new Promise(r => setTimeout(() => r({ data: null, error: new Error('timeout') }), 15000)),
    ]);
    if (error) return null;
    return data?.suggestion || null;
  } catch (_e) {
    return null;
  }
}

export async function extractEventInfo({ url = null, imageB64 = null } = {}) {
  if (!supa) return null;
  try {
    const { data, error } = await supa.functions.invoke('event-scout', {
      body: { mode: 'extract', url, image_b64: imageB64 },
    });
    if (error) return null;
    return data?.event || null;
  } catch (_e) {
    return null;
  }
}

export async function runAnimalReId(reportId) {
  need();
  const { data, error } = await supa.functions.invoke('reid-match', {
    body: { report_id: reportId },
  });
  if (error) throw new Error(error.message);
  return data;
}

// Is animal re-ID switched on for this project? Asks the server once per session with an empty id:
// it answers "space_not_configured" when no re-ID service is linked, and "not found" (404) when one is.
// Any other answer (offline, not a researcher) hides the feature.
let reidProbe = null;
export function reidAvailable() {
  if (!supa) return Promise.resolve(false);
  if (!reidProbe) {
    reidProbe = (async () => {
      try {
        const cached = sessionStorage.getItem('hima:reid');
        if (cached === '1' || cached === '0') return cached === '1';
      } catch { /* storage off */ }
      let ok = false;
      try {
        const { data, error } = await supa.functions.invoke('reid-match', {
          body: { report_id: '00000000-0000-0000-0000-000000000000' },
        });
        if (data?.reason === 'space_not_configured') ok = false;
        else if (error?.context?.status === 404 || data?.reason === 'not_found') ok = true;
      } catch (_e) { ok = false; }
      try { sessionStorage.setItem('hima:reid', ok ? '1' : '0'); } catch { /* storage off */ }
      return ok;
    })();
  }
  return reidProbe;
}
