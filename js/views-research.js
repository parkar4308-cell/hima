// Researcher Sign-in (#/signin), 4-tab Researcher Workbench (#/research), and Record Provenance Detail (#/record/:id).
import { el, say, render, busy, setTopbar, openSheet, statusPill, typeBadge, fmtWhen, friendlyError } from './ui.js';
import * as D from './data.js';
import { COLORS, leafletMap, dot, sensitiveCellLayer, rankOpenLitter, openExportSheet, recordLabel, attachInatOverlay } from './views-shared.js';

export async function signin() {
  setTopbar({ title: 'Researcher sign-in', back: '#/passport' });
  const email = el('input', { type: 'email', autocomplete: 'username', required: true, placeholder: 'name@institution.ae' });
  const pw = el('input', { type: 'password', autocomplete: 'current-password', required: true });
  const btn = el('button', { class: 'btn btn-primary', textContent: 'Sign in' });
  btn.onclick = async () => {
    const undo = busy(btn, 'Signing in…');
    try {
      // No sign-out first: a wrong password must not end the camper's own session.
      await D.signInResearcher(email.value.trim(), pw.value);
      window.dispatchEvent(new Event('app:refresh'));
      location.hash = '#/research';
    } catch (_e) {
      undo();
      say('Those details did not match. Check them and try again.');
    }
  };
  render(el('div', {},
    el('div', { class: 'pad stack' },
      el('p', { class: 'sub', textContent: 'Approved researchers see exact coordinates of sensitive species, review identifications, post observation requests, and export Darwin Core CSVs.' }),
      el('label', { class: 'field' }, 'Institution email', email),
      el('label', { class: 'field' }, 'Password', pw)),
    el('div', { class: 'actions' }, btn)));
}

export async function research() {
  const p = await D.profile().catch(() => null);
  if (!p || p.role === 'member' || p.anonymous) {
    location.hash = '#/signin';
    return;
  }

  setTopbar({
    title: 'Research workbench',
    right: el('a', { class: 'role-pill', href: '#/', textContent: 'Camper view' }),
  });

  const [rows, pub, inat, sites, requests] = await Promise.all([
    D.researchRecords(),
    D.publicRecords(),
    D.inatRecords().catch(() => []),
    D.siteList().catch(() => []),
    D.listObservationRequests().catch(() => []),
  ]);

  let subTab = 'map';
  let mode = 'exact';
  let group = 'all';

  // Rough-GPS records are saved as casual; they still need an expert look until someone reviews them.
  const needsReview = rows.filter(r => r.quality === 'needs_id' || (r.quality === 'casual' && !r.expert_choice));
  const tabsBar = el('div', { class: 'seg-tabs', role: 'tablist' });
  const panel = el('div', {});

  render(el('div', {},
    el('div', { class: 'notice-ochre', textContent: 'Exact view active. Every export and review is logged. Do not share sensitive coordinates.' }),
    tabsBar,
    panel));

  function drawTabs() {
    const defs = [
      ['map', 'Map'],
      ['priority', 'Priority'],
      ['review', `Review (${needsReview.length})`],
      ['requests', 'Requests'],
    ];
    tabsBar.replaceChildren(...defs.map(([id, label]) => el('button', {
      role: 'tab',
      'aria-selected': String(subTab === id),
      textContent: label,
      onclick: () => { subTab = id; drawTabs(); drawPanel(); },
    })));
  }

  function drawPanel() {
    if (subTab === 'map') renderMapTab();
    else if (subTab === 'priority') renderPriorityTab();
    else if (subTab === 'review') renderReviewTab();
    else renderRequestsTab();
  }

  function visibleRows() {
    return rows.filter(r => group === 'all' || (group === 'sensitive' ? r.is_sensitive : r.kind === group));
  }

  function renderMapTab() {
    const toggle = el('div', { class: 'toggle', role: 'group', 'aria-label': 'Map view' });
    const filters = el('div', { class: 'chips chips-scroll' });
    const mapNode = el('div', { class: 'map tall', role: 'img', 'aria-label': 'Research map' });
    const countLine = el('span', { class: 'sub' });
    const exportBtn = el('button', {
      class: 'btn btn-primary btn-sm',
      style: 'width:auto',
      textContent: 'Export Darwin Core CSV',
      onclick: () => openExportSheet({ rows: visibleRows(), exact: true }),
    });
    const listNode = el('ul', { class: 'list' });

    panel.replaceChildren(
      toggle,
      filters,
      mapNode,
      el('div', { class: 'pad-y', style: 'display:flex;align-items:center;justify-content:space-between;gap:12px' }, countLine, exportBtn),
      listNode);

    const m = leafletMap(mapNode);
    const layer = m ? L.layerGroup().addTo(m) : null;
    // Live iNaturalist animals in view, as context for the team's own records.
    const inatLive = attachInatOverlay({ m, fallback: inat, isOn: () => group === 'all' || group === 'sighting' });
    mapNode.after(inatLive.controls);

    function draw() {
      const vis = visibleRows();
      countLine.textContent = `${vis.length} record${vis.length === 1 ? '' : 's'}`;
      inatLive.refresh();
      if (m && layer) {
        layer.clearLayers();
        if (mode === 'exact') {
          vis.forEach(r => {
            if (r.accuracy_m) L.circle([r.lat, r.lng], { radius: r.accuracy_m, color: COLORS[r.kind], weight: 1, fillOpacity: 0.08 }).addTo(layer);
            dot(r.lat, r.lng, COLORS[r.kind]).on('click', () => { location.hash = '#/record/' + r.id; }).addTo(layer);
          });
        } else {
          const ids = new Set(vis.map(r => r.id));
          pub.filter(r => ids.has(r.id)).forEach(r => {
            if (r.blur_level === 'cell_0_2deg') {
              sensitiveCellLayer(r.lat, r.lng).bindPopup('Sensitive species: blurred to 0.2 deg public cell').addTo(layer);
            } else {
              dot(r.lat, r.lng, COLORS[r.kind], 7).bindPopup(recordLabel(r)).addTo(layer);
            }
          });
        }
        const pts = vis.map(r => mode === 'exact' ? [r.lat, r.lng] : [r.public_lat, r.public_lng]).filter(([a, b]) => a != null && b != null);
        if (pts.length) m.fitBounds(pts, { maxZoom: 13, padding: [26, 26] });
      }
      listNode.replaceChildren(...(vis.length
        ? vis.slice(0, 40).map(r => el('li', {}, el('a', { class: 'feed-row', href: '#/record/' + r.id },
            typeBadge(r.kind),
            el('div', { class: 'feed-main' },
              el('div', { class: 'feed-title' }, el('span', { class: 'feed-title-text', textContent: r.user_choice || r.species_text || r.litter_type || r.taxon_group })),
              el('div', { class: 'feed-sub', textContent: `${r.site_name || 'Al Dhafra'} · ±${Math.round(r.accuracy_m || 0)} m · ${r.observer_code}` })),
            el('div', { class: 'feed-end' }, statusPill(r.quality), r.is_sensitive ? el('span', { class: 'sub', textContent: 'sensitive' }) : null))))
        : [el('li', { class: 'empty', textContent: 'No records match this filter.' })]));
    }

    [['exact', 'Exact (you)'], ['public', 'Public view']].forEach(([v, t]) => {
      const b = el('button', { textContent: t, 'aria-pressed': String(v === mode) });
      b.onclick = () => {
        mode = v;
        toggle.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
        draw();
      };
      toggle.append(b);
    });

    [['all', 'All'], ['sighting', 'Wildlife'], ['litter', 'Litter'], ['sensitive', 'Sensitive']].forEach(([v, t]) => {
      const b = el('button', { textContent: t, 'aria-pressed': String(v === group) });
      b.onclick = () => {
        group = v;
        filters.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
        draw();
      };
      filters.append(b);
    });

    draw();
  }

  function renderPriorityTab() {
    // Researchers see exact points, so sensitive sightings count toward priority here (never on public maps).
    const ranked = rankOpenLitter(rows, inat, { includeSensitive: true });
    panel.replaceChildren(
      el('div', { class: 'pad' },
        el('h2', { textContent: 'Clean here first (exact overlap)' }),
        el('p', { class: 'sub', textContent: 'Deterministic rank.js scoring: open litter ranked by wildlife sightings within 5 km.' })),
      ranked.length
        ? el('ul', { class: 'list', style: 'margin-top:12px' }, ranked.map((r, i) => el('li', {},
            el('a', { class: 'rank-item', href: '#/record/' + r.id, style: 'text-decoration:none' },
              el('span', { class: 'rank-num', textContent: `${i + 1}.` }),
              typeBadge('litter'),
              el('div', { class: 'feed-main' },
                el('div', { class: 'feed-title-text', textContent: r.user_choice || r.litter_type || 'Litter' }),
                el('div', { class: 'feed-sub', textContent: `${r.site_name || 'Al Dhafra'} · ${r.near} sighting${r.near === 1 ? '' : 's'} within 5 km${r.km != null ? ` (nearest ${r.km.toFixed(1)} km)` : ''}` })),
              statusPill(r.status)))))
        : el('p', { class: 'empty', textContent: 'No open litter records to rank right now.' }));
  }

  function renderReviewTab() {
    panel.replaceChildren(
      el('div', { class: 'pad' },
        el('h2', { textContent: 'Needs ID review queue' }),
        el('p', { class: 'sub', textContent: 'Tap any record to inspect provenance, confirm or correct the ID, or tag an individual organism.' })),
      needsReview.length
        ? el('ul', { class: 'list', style: 'margin-top:12px' }, needsReview.map(r => el('li', {},
            el('a', { class: 'feed-row', href: '#/record/' + r.id },
              typeBadge(r.kind),
              el('div', { class: 'feed-main' },
                el('div', { class: 'feed-title-text', textContent: r.user_choice || r.species_text || r.litter_type || r.taxon_group }),
                el('div', { class: 'feed-sub', textContent: `${r.site_name || 'Al Dhafra'} · ${fmtWhen(r.captured_at)}` })),
              statusPill(r.quality)))))
        : el('p', { class: 'empty', textContent: rows.length ? 'Nothing is waiting for review.' : 'No records yet. They appear here as campers add them.' }));
  }

  function renderRequestsTab() {
    const newBtn = el('button', {
      class: 'btn btn-primary btn-sm',
      textContent: '+ Post observation request',
      onclick: () => openRequestSheet(sites, () => window.dispatchEvent(new HashChangeEvent('hashchange'))),
    });
    panel.replaceChildren(
      el('div', { class: 'pad stack' },
        el('h2', { textContent: 'Area-level observation requests' }),
        el('p', { class: 'sub', textContent: 'Ask campers for sightings at a site without exposing sensitive coordinates.' }),
        newBtn),
      requests.length
        ? el('ul', { class: 'list', style: 'margin-top:12px' }, requests.map(req => {
            const site = sites.find(s => s.id === req.site_id);
            return el('li', { style: 'padding:12px 16px' },
              el('div', { style: 'display:flex;align-items:center;gap:8px' },
                typeBadge('sighting'),
                el('strong', { textContent: req.title })),
              el('p', { class: 'sub', style: 'margin-top:4px', textContent: `${site?.name_en || 'Al Dhafra'} · ${req.taxon_group}${req.target_until ? ' · until ' + req.target_until : ''}` }),
              req.instructions ? el('p', { class: 'sub', style: 'margin-top:4px;color:var(--ink)', textContent: req.instructions }) : null);
          }))
        : el('p', { class: 'empty', textContent: 'No active observation requests yet.' }));
  }

  drawTabs();
  drawPanel();
}

function openRequestSheet(sites, onSaved) {
  openSheet({
    title: 'Post observation request',
    body: close => {
      const siteSel = el('select', {}, sites.map(s => el('option', { value: s.id, textContent: s.name_en })));
      const taxonSel = el('select', {}, ['bird', 'reptile', 'mammal', 'marine', 'insect', 'plant', 'other']
        .map(t => el('option', { value: t, textContent: t })));
      const title = el('input', { type: 'text', maxLength: 120, placeholder: 'Socotra cormorant roost counts' });
      const instr = el('textarea', { maxLength: 400, placeholder: 'Keep 30 m clear; photograph from shoreline path.' });
      const until = el('input', { type: 'date' });
      const btn = el('button', { class: 'btn btn-primary', textContent: 'Publish request' });
      btn.onclick = async () => {
        if (!title.value.trim()) return say('Enter a request title.');
        const undo = busy(btn, 'Publishing…');
        try {
          await D.createObservationRequest({
            siteId: siteSel.value,
            taxonGroup: taxonSel.value,
            title: title.value.trim(),
            instructions: instr.value.trim(),
            targetUntil: until.value || null,
          });
          say('Observation request published.');
          close();
          if (onSaved) onSaved();
        } catch (e) {
          undo();
          say(friendlyError(e));
        }
      };
      return el('div', { class: 'pad-y stack' },
        el('label', { class: 'field' }, 'Site', siteSel),
        el('label', { class: 'field' }, 'Taxon group', taxonSel),
        el('label', { class: 'field' }, 'Title', title),
        el('label', { class: 'field' }, 'Safety & field instructions', instr),
        el('label', { class: 'field' }, 'Target end date (optional)', until),
        btn);
    },
  });
}

export async function record(id) {
  setTopbar({ title: 'Record detail', back: '#/research' });
  const r = await D.researchRecord(id).catch(() => null);
  if (!r) return render(el('div', { class: 'empty', textContent: 'This record is not available to you.' }));

  const url = await D.photoUrl(r.photo_path).catch(() => null);
  const e = r.effort || {};
  const row = (k, v) => [el('dt', { textContent: k }), el('dd', { textContent: v ?? 'not given' })];

  const agreeBtn = el('button', {
    class: 'btn btn-mangrove btn-sm',
    textContent: 'Agree (Reviewed)',
    onclick: async () => {
      const undo = busy(agreeBtn, 'Saving…');
      try {
        await D.reviewReport({ reportId: r.id, verdict: 'agree' });
        say('Record marked Reviewed.');
        record(id);
      } catch (err) {
        undo();
        say(friendlyError(err));
      }
    },
  });

  const suggestBtn = el('button', {
    class: 'btn btn-outline btn-sm',
    textContent: 'Suggest ID / Tag',
    onclick: () => openReviewSheet(r, () => record(id)),
  });

  const reidSlot = el('div', { class: 'stack', style: 'margin-top:8px' });
  let reidSection = null;
  if (r.kind === 'sighting' && await D.reidAvailable()) {
    const reidBtn = el('button', {
      class: 'btn btn-outline btn-sm',
      textContent: 'Find matching individual',
      onclick: async () => {
        const undo = busy(reidBtn, 'Matching…');
        try {
          const res = await D.runAnimalReId(r.id);
          undo();
          if (!res?.ok) {
            const msg = res?.reason === 'space_not_configured'
              ? 'Animal re-ID is not switched on for this project.'
              : res?.reason === 'no_photo'
                ? 'This sighting has no stored photo for visual matching.'
                : 'Animal re-ID is not available right now. Try again in a moment.';
            reidSlot.replaceChildren(el('p', { class: 'sub', textContent: msg }));
            return;
          }
          if (!res.matches?.length) {
            reidSlot.replaceChildren(el('p', { class: 'sub', textContent: 'No returning individual matched yet. Tag an Individual ID via Suggest ID / Tag to start cataloging this animal.' }));
            return;
          }
          reidSlot.replaceChildren(
            el('p', { class: 'sub', textContent: `Top visual matches (${res.model}):` }),
            el('ul', { class: 'list' }, res.matches.map(m => el('li', { style: 'padding:10px 0;display:flex;align-items:center;justify-content:space-between;gap:8px' },
              el('div', {},
                el('strong', { textContent: `${m.organism_id} · ${m.species_label}` }),
                el('div', { class: 'sub', textContent: `${m.site_name || 'Al Dhafra'} · ${Math.round((m.similarity || 0) * 100)}% visual match` })),
              el('button', {
                class: 'btn btn-primary btn-sm',
                style: 'width:auto',
                textContent: 'Use ID',
                onclick: async () => {
                  await D.reviewReport({ reportId: r.id, verdict: 'tag_individual', organismId: m.organism_id });
                  say(`Linked to ${m.organism_id}.`);
                  record(id);
                },
              })))));
        } catch (err) {
          undo();
          say(friendlyError(err));
        }
      },
    });
    reidSection = el('div', { class: 'pad stack', style: 'border-top:1px solid var(--rule);padding-top:14px' },
      el('h3', { textContent: 'Individual Animal Re-ID' }),
      el('p', { class: 'sub', textContent: 'Compares natural markings (turtle scutes, scars, plumage) against cataloged sightings. Wildlife only — does not classify litter.' }),
      reidBtn,
      reidSlot);
  }

  render(el('div', {},
    url ? el('div', { class: 'photo' }, el('img', { src: url, alt: 'Record photo' })) : null,
    el('div', { class: 'pad' },
      el('div', { style: 'display:flex;align-items:center;justify-content:space-between;gap:8px' },
        el('div', { style: 'display:flex;align-items:center;gap:8px' },
          typeBadge(r.kind),
          el('h1', { style: 'font-size:24px', textContent: r.user_choice || r.species_text || r.litter_type || r.taxon_group })),
        statusPill(r.quality)),
      el('p', { class: 'sub', style: 'margin-top:4px', textContent: `${r.site_name || 'Al Dhafra'} · ${fmtWhen(r.captured_at)}` })),
    el('h3', { class: 'pad', style: 'padding-bottom:6px', textContent: 'Provenance & coordinates' }),
    el('dl', { class: 'kv' },
      row('Exact point', `${r.lat.toFixed(5)}, ${r.lng.toFixed(5)}`),
      row('GPS accuracy', r.accuracy_m ? `±${Math.round(r.accuracy_m)} m` : 'not recorded'),
      row('Public sees', r.is_sensitive ? `blurred to ${r.blur_level}` : `rounded to ${r.blur_level}`),
      row('AI suggested', r.ai_label ? `${r.ai_label} (${Math.round((r.ai_confidence || 0) * 100)}%)` : 'none'),
      row('Camper chose', r.user_choice || 'not specified'),
      row('Expert', r.expert_choice || 'not reviewed yet'),
      row('Individual ID', r.organism_id || 'not tagged'),
      row('Effort', r.trip_id ? `${e.minutes ?? '?'} min, ${e.group_size ?? '?'} people` : 'standalone capture'),
      row('Device / server', `${fmtWhen(r.captured_at)} / ${fmtWhen(r.received_at)}`),
      row('Capture', r.capture_method === 'live_camera' ? 'live camera' : 'file'),
      row('Observer', r.observer_code)),
    reidSection,
    el('div', { class: 'actions' },
      el('div', { class: 'btn-row' }, agreeBtn, suggestBtn))));
}

function openReviewSheet(r, onSaved) {
  openSheet({
    title: 'Expert review & individual ID',
    body: close => {
      const verdict = el('select', {},
        [
          ['id_wrong', 'Correct species / litter ID'],
          ['tag_individual', 'Tag individual organismID only'],
          ['captive', 'Flag as captive / domestic'],
          ['location_wrong', 'Flag location inaccurate'],
          ['duplicate', 'Hide as duplicate'],
        ].map(([v, t]) => el('option', { value: v, textContent: t })));
      const expertChoice = el('input', {
        type: 'text', maxLength: 80, value: r.expert_choice || r.user_choice || '',
        placeholder: 'e.g. Eretmochelys imbricata',
      });
      const orgId = el('input', {
        type: 'text', maxLength: 60, value: r.organism_id || '',
        placeholder: 'e.g. DH-TURTLE-014 (MegaDescriptor / scute ID)',
      });
      const btn = el('button', { class: 'btn btn-primary', textContent: 'Save expert review' });
      btn.onclick = async () => {
        const undo = busy(btn, 'Saving…');
        try {
          await D.reviewReport({
            reportId: r.id,
            verdict: verdict.value,
            expertChoice: expertChoice.value.trim() || null,
            organismId: orgId.value.trim() || null,
          });
          say('Review saved and logged.');
          close();
          if (onSaved) onSaved();
        } catch (e) {
          undo();
          say(friendlyError(e));
        }
      };
      return el('div', { class: 'pad-y stack' },
        el('label', { class: 'field' }, 'Review action', verdict),
        el('label', { class: 'field' }, 'Expert identification', expertChoice),
        el('label', { class: 'field' }, 'Individual organismID (Darwin Core)', orgId),
        el('p', { class: 'sub', textContent: 'Assigning an organismID links repeat sightings of the same individual animal across Al Dhafra.' }),
        btn);
    },
  });
}
