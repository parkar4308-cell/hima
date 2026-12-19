// Events screen (#/events) and Host Event sheet (including URL / flyer AI extraction).
import { el, say, render, busy, setTopbar, openSheet, statusPill, fmtWhen, friendlyError } from './ui.js';
import { takePhoto } from './camera.js';
import { getFix } from './geo.js';

// datetime-local wants the phone's local time, not UTC (UAE is +4 h).
const toLocalInput = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

// Links typed or pasted by people are only ever rendered or saved as https:// (or http:// when shown).
// Anything else (javascript:, data:, ...) is dropped. A link with no scheme gets https:// added.
export function safeHttpUrl(raw, { httpsOnly = false } = {}) {
  let v = String(raw || '').trim();
  if (!v) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(v)) v = 'https://' + v.replace(/^\/+/, '');
  try {
    const u = new URL(v);
    if (u.protocol === 'https:') return u.href;
    if (u.protocol === 'http:' && !httpsOnly) return u.href;
    return null;
  } catch {
    return null;
  }
}

// The server accepts event check-ins from 1 h before the start to 1 h after the end (8 h when no end is set).
const HOUR = 3600000;
function checkinWindow(ev) {
  const start = new Date(ev.starts_at).getTime();
  if (!Number.isFinite(start)) return { open: false, upcoming: false };
  const endRaw = ev.ends_at ? new Date(ev.ends_at).getTime() : NaN;
  const end = Number.isFinite(endRaw) ? endRaw : start + 8 * HOUR;
  const now = Date.now();
  return { open: now >= start - HOUR && now <= end + HOUR, upcoming: now < start - HOUR };
}
import * as D from './data.js';
import { ensureContributor, roleTopbarPill } from './views-shared.js';

export async function eventsView() {
  const [profile, events, rsvps, sites] = await Promise.all([
    D.profile().catch(() => null),
    D.listEvents().catch(() => []),
    D.myEventRsvps().catch(() => []),
    D.siteList().catch(() => []),
  ]);

  const hostBtn = el('button', { class: 'top-pill', textContent: '+ Host', onclick: () => openHostSheet(sites, eventsView) });
  setTopbar({ title: 'Events', right: [hostBtn, roleTopbarPill(profile)] });

  const rsvpMap = new Map(rsvps.map(r => [r.event_id, r]));
  let tab = 'upcoming';

  const chips = el('div', { class: 'chips pad', style: 'padding-bottom:10px' });
  const listEl = el('ul', { class: 'list' });

  function draw() {
    const filtered = tab === 'mine' ? events.filter(e => rsvpMap.has(e.id)) : events;
    if (!filtered.length) {
      listEl.replaceChildren(el('li', {
        class: 'empty',
        textContent: tab === 'mine'
          ? 'You have not RSVP’d to any events yet.'
          : 'No upcoming events yet. Find one below and add it with + Host, or host your own Al Dhafra clean-up.',
      }));
      return;
    }

    listEl.replaceChildren(...filtered.map(ev => {
      const rsvp = rsvpMap.get(ev.id);
      const going = !!rsvp;
      const checkedIn = !!rsvp?.checked_in_at;

      const rsvpBtn = el('button', {
        class: going ? 'btn btn-outline btn-sm' : 'btn btn-primary btn-sm',
        textContent: going ? 'Going (undo)' : 'RSVP',
        disabled: checkedIn,
        onclick: async () => {
          const p = await ensureContributor();
          if (!p) return;
          const undo = busy(rsvpBtn, 'Saving…');
          try {
            const res = await D.rsvpEvent(ev.id);
            if (res.going) {
              rsvpMap.set(ev.id, { event_id: ev.id, checked_in_at: null });
              ev.going_count = (ev.going_count || 0) + 1;
            } else {
              rsvpMap.delete(ev.id);
              ev.going_count = Math.max(0, (ev.going_count || 1) - 1);
            }
            draw();
          } catch (e) {
            undo();
            say(friendlyError(e));
          }
        },
      });

      const link = safeHttpUrl(ev.luma_url);
      const win = checkinWindow(ev);
      const pts = ev.status === 'approved' ? ' (+10)' : '';
      const rightBtn = link && !going
        ? el('a', { class: 'btn btn-outline btn-sm', href: link, target: '_blank', rel: 'noopener noreferrer', textContent: 'Open event page' })
        : !checkedIn && !win.open
          ? (win.upcoming
              ? el('button', { class: 'btn btn-outline btn-sm', disabled: true, textContent: 'Check-in opens 1 h before' })
              : null)
          : el('button', {
            class: checkedIn ? 'btn btn-outline btn-sm' : 'btn btn-mangrove btn-sm',
            textContent: checkedIn ? `Checked in${pts}` : `Check in${pts}`,
            disabled: checkedIn,
            onclick: async () => {
              const p = await ensureContributor();
              if (!p) return;
              const undo = busy(rightBtn, 'Checking you are here…');
              try {
                const fix = ev.site_id ? await getFix({ timeoutMs: 8000, goodEnoughM: 30 }) : null;
                const res = await D.checkinEvent(ev.id, fix);
                rsvpMap.set(ev.id, { event_id: ev.id, checked_in_at: new Date().toISOString() });
                say(res.points_earned
                  ? `Checked in. +${res.points_earned} points added to your passport.`
                  : 'Checked in. No points for this one: it has no site, it is your own event, or you reached today\'s limit.');
                draw();
              } catch (e) {
                undo();
                say(friendlyError(e));
              }
            },
          });

      return el('li', { style: 'padding:14px 16px' },
        el('div', { style: 'display:flex;align-items:center;justify-content:space-between;gap:8px' },
          el('span', { class: 'sub', textContent: fmtWhen(ev.starts_at) }),
          statusPill(ev.status)),
        el('h3', { style: 'margin-top:4px', textContent: ev.title }),
        el('p', {
          class: 'sub',
          style: 'margin-top:2px',
          textContent: `${ev.site_name || ev.location_text || 'Al Dhafra'} · ${ev.going_count || 0} going${ev.organiser_name ? ' · ' + ev.organiser_name : ''}`,
        }),
        ev.description ? el('p', { class: 'sub', style: 'margin-top:6px;color:var(--ink)', textContent: ev.description }) : null,
        el('div', { class: 'btn-row', style: 'margin-top:10px' }, rsvpBtn, rightBtn));
    }));
  }

  [['upcoming', 'Upcoming'], ['mine', 'My RSVPs']].forEach(([v, label]) => {
    const b = el('button', {
      textContent: label,
      'aria-pressed': String(v === tab),
      onclick: () => {
        tab = v;
        chips.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
        draw();
      },
    });
    chips.append(b);
  });

  draw();
  render(el('div', {}, chips, listEl, whereToFind()));
}

// Most UAE environment events are announced on organiser pages with no feed (research, Dec 14, 2026),
// so we point people there and they paste the link into + Host to add it here.
const EVENT_SOURCES = [
  ['Volunteers.ae', 'National volunteering platform; filter by Environmental.', 'https://www.volunteers.ae/'],
  ['Leaders of Change (Emirates Nature-WWF)', 'Field surveys, camera traps, mangrove and beach days.', 'https://www.leadersofchange.ae/'],
  ['EAD community volunteering', 'Green Citizen clean-ups and Murshed youth rangers, Abu Dhabi.', 'https://www.ead.gov.ae/en/Media-Centre/News/Four-Unique-Community-Volunteering-Opportunities'],
  ['Emirates Environmental Group', 'Clean UAE and recycling drives across all emirates.', 'https://www.eeg-uae.org/'],
  ['Azraq', 'Marine conservation: beach clean-ups and mangrove planting.', 'https://azraqme.org/events/'],
  ['Goumbook', 'UAE sustainability community and talks.', 'https://goumbook.com/'],
];
function whereToFind() {
  return el('section', {},
    el('div', { class: 'section-hd' }, el('h2', { textContent: 'Where to find more events' })),
    el('p', { class: 'sub', style: 'padding:0 16px 8px', textContent: 'Found one? Copy its link, tap + Host and paste it: the details fill in for you.' }),
    el('ul', { class: 'list' }, EVENT_SOURCES.map(([name, what, url]) => el('li', {},
      el('a', { class: 'help-row', href: url, target: '_blank', rel: 'noopener noreferrer' },
        el('div', { class: 'feed-main' },
          el('div', { class: 'feed-title-text', textContent: name }),
          el('div', { class: 'feed-sub', textContent: what })),
        el('span', { class: 'help-out', 'aria-hidden': 'true', textContent: '↗' }))))));
}

function openHostSheet(sites, onCreated) {
  openSheet({
    title: 'Host or import an event',
    body: close => {
      const urlInput = el('input', { type: 'url', placeholder: 'Paste Luma or event link (optional)' });
      const importBtn = el('button', { class: 'btn btn-outline btn-sm', textContent: 'Auto-fill from link' });
      const flyerBtn = el('button', { class: 'btn btn-outline btn-sm', textContent: 'Snap event flyer' });

      const title = el('input', { type: 'text', maxLength: 120, placeholder: 'Mirfa Saturday Clean-up', required: true });
      const starts = el('input', { type: 'datetime-local', value: toLocalInput(new Date(Date.now() + 86400000 * 3)) });
      const siteSelect = el('select', {},
        el('option', { value: '', textContent: 'General Al Dhafra' }),
        ...sites.map(s => el('option', { value: s.id, textContent: s.name_en })));
      const location = el('input', { type: 'text', maxLength: 120, placeholder: 'Mirfa north shore car park' });
      const category = el('select', {},
        ['cleanup', 'wildlife', 'camping', 'restoration', 'other'].map(c => el('option', { value: c, textContent: c })));
      const organiser = el('input', { type: 'text', maxLength: 80, placeholder: 'Community group or your name' });
      const desc = el('textarea', { maxLength: 600, placeholder: 'What to bring, meeting point, safety notes' });

      const fillFromExtracted = ev => {
        if (!ev) return say('AI extraction is offline right now — fill the fields below.');
        if (ev.is_environment_event === false) return say('That did not look like an environmental event.');
        if (ev.title) title.value = ev.title;
        if (ev.starts_at && Number.isFinite(new Date(ev.starts_at).getTime())) starts.value = toLocalInput(new Date(ev.starts_at));
        if (ev.location_text) location.value = ev.location_text;
        if (ev.organiser_name) organiser.value = ev.organiser_name;
        if (ev.description) desc.value = ev.description;
        if (ev.category) category.value = ev.category;
        if (ev.site_slug) {
          const match = sites.find(s => s.slug === ev.site_slug);
          if (match) siteSelect.value = match.id;
        }
        say('Event details filled from AI.');
      };

      importBtn.onclick = async () => {
        if (!urlInput.value.trim()) return say('Paste a public event URL first.');
        const link = safeHttpUrl(urlInput.value, { httpsOnly: true });
        if (!link) return say('That link does not look right. Use a web link that starts with https://.');
        urlInput.value = link;
        const p = await ensureContributor();
        if (!p) return;
        const undo = busy(importBtn, 'Reading…');
        const ev = await D.extractEventInfo({ url: link });
        undo();
        fillFromExtracted(ev);
      };

      flyerBtn.onclick = async () => {
        const p = await ensureContributor();
        if (!p) return;
        const photo = await takePhoto('Photograph the WhatsApp or poster flyer');
        if (!photo) return;
        const undo = busy(flyerBtn, 'Reading flyer…');
        const b64 = await new Promise((res, rej) => {
          const r = new FileReader();
          r.onload = () => res(String(r.result).split(',')[1] || '');
          r.onerror = rej;
          r.readAsDataURL(photo.blob);
        });
        const ev = await D.extractEventInfo({ imageB64: b64 });
        undo();
        fillFromExtracted(ev);
      };

      const saveBtn = el('button', { class: 'btn btn-primary', textContent: 'Publish event (unverified)' });
      saveBtn.onclick = async () => {
        if (!title.value.trim()) return say('Enter an event title.');
        const startDate = starts.value ? new Date(starts.value) : null;
        if (!startDate || !Number.isFinite(startDate.getTime())) return say('Pick a date and time for the event.');
        let lumaUrl = null;
        if (urlInput.value.trim()) {
          lumaUrl = safeHttpUrl(urlInput.value, { httpsOnly: true });
          if (!lumaUrl) return say('The event link must be a web link that starts with https://.');
        }
        const p = await ensureContributor();
        if (!p) return;
        const undo = busy(saveBtn, 'Saving…');
        try {
          await D.createEvent({
            title: title.value.trim(),
            startsAt: startDate.toISOString(),
            siteId: siteSelect.value || null,
            locationText: location.value.trim(),
            description: desc.value.trim(),
            lumaUrl,
            organiserName: organiser.value.trim(),
            category: category.value,
          });
          say('Event posted as Unverified.');
          close();
          if (onCreated) onCreated();
        } catch (e) {
          undo();
          say(friendlyError(e));
        }
      };

      return el('div', { class: 'pad-y stack' },
        el('label', { class: 'field' }, 'Import from Luma / web link or flyer', urlInput),
        el('div', { class: 'btn-row' }, importBtn, flyerBtn),
        el('hr', { class: 'divider' }),
        el('label', { class: 'field' }, 'Title', title),
        el('label', { class: 'field' }, 'Date & time', starts),
        el('label', { class: 'field' }, 'Al Dhafra site', siteSelect),
        el('label', { class: 'field' }, 'Meeting point', location),
        el('label', { class: 'field' }, 'Category', category),
        el('label', { class: 'field' }, 'Organiser', organiser),
        el('label', { class: 'field' }, 'Details', desc),
        el('p', { class: 'sub', textContent: 'Community events show as Unverified until reviewed or attended.' }),
        saveBtn);
    },
  });
}
