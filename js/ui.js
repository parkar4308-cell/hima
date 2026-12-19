// DOM, topbar, slide-up sheets, badges, and plain-English error helpers.
export const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v;
    else if (k === 'style' && typeof v === 'string') n.style.cssText = v;
    else if (k.startsWith('aria-') || k.startsWith('data-') || k === 'role' || k === 'for') n.setAttribute(k, v);
    else n[k] = v;
  }
  n.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false));
  return n;
};

let toastTimer;
export function say(text) {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = text;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), 5000);
}

export function render(...nodes) {
  const v = document.getElementById('view');
  v.replaceChildren(...nodes);
  window.scrollTo(0, 0);
}

export function setTopbar({ title = 'Hima', back = null, right = null } = {}) {
  const bar = document.getElementById('topbar');
  if (!bar) return;
  const backBtn = back
    ? el('a', { class: 'topbar-back', href: back, 'aria-label': 'Back' }, '< Back')
    : null;
  const left = el('div', { class: 'topbar-left' }, backBtn, el('span', { class: 'topbar-title', textContent: title }));
  const rightWrap = el('div', { class: 'topbar-right' }, ...(Array.isArray(right) ? right : [right]).filter(Boolean));
  bar.replaceChildren(left, rightWrap);
}

export function openSheet({ title, body, onClose } = {}) {
  const root = document.getElementById('sheet-root');
  if (!root) return;
  const close = () => {
    root.hidden = true;
    root.replaceChildren();
    if (onClose) onClose();
  };
  const panel = el('div', { class: 'sheet-panel', role: 'dialog', 'aria-label': title || 'Options' },
    el('div', { class: 'sheet-hd' },
      el('h2', { textContent: title || '' }),
      el('button', { class: 'sheet-close', 'aria-label': 'Close', textContent: '×', onclick: close })),
    typeof body === 'function' ? body(close) : body);
  root.onclick = e => { if (e.target === root) close(); };
  root.replaceChildren(panel);
  root.hidden = false;
  return close;
}

export function closeSheet() {
  const root = document.getElementById('sheet-root');
  if (!root) return;
  root.hidden = true;
  root.replaceChildren();
}

export function busy(btn, text) {
  const old = btn.textContent;
  btn.disabled = true;
  btn.textContent = text;
  return () => { btn.disabled = false; btn.textContent = old; };
}

export function typeBadge(kind) {
  const map = {
    litter: ['L', 'badge-l', 'Litter'],
    sighting: ['A', 'badge-a', 'Wildlife'],
    trip: ['T', 'badge-t', 'Clean exit'],
    event: ['E', 'badge-e', 'Event'],
  };
  const [letter, cls, title] = map[kind] || ['R', 'badge-t', 'Record'];
  return el('span', { class: `type-badge ${cls}`, title, textContent: letter });
}

const STATUS_WORDS = {
  new: 'New',
  confirmed: 'Confirmed',
  closed: 'Closed',
  approved: 'Verified',
  unverified: 'Unverified',
  needs_id: 'Needs ID',
  reviewed: 'Reviewed',
  casual: 'Casual',
};

export function statusPill(status) {
  const label = STATUS_WORDS[status] || status || '';
  return el('span', { class: `status-pill status-${status || 'closed'}`, textContent: label });
}

export function relTime(iso) {
  if (!iso) return '';
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.round(diff / 60000);
  if (mins < 2) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days < 14) return `${days}d ago`;
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

export const fmtWhen = iso =>
  iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';

export function friendlyError(err) {
  const msg = String(err?.message || err || '');
  if (!msg) return 'Something went wrong. Please try again.';
  if (/failed to fetch|network|load failed/i.test(msg)) return 'No signal right now. Check your connection and try again.';
  if (/cannot confirm your own/i.test(msg)) return 'You cannot confirm your own report. Ask another visitor to check it.';
  if (/already confirmed/i.test(msg)) return 'You have already confirmed this report.';
  if (/trip is already closed/i.test(msg)) return 'This trip is already closed. Your result is in your passport.';
  if (/trips_one_open_per_user/i.test(msg)) return 'You already have an open trip. Do its Clean Exit first.';
  if (/PGRST116|cannot coerce the result/i.test(msg)) return 'That trip is no longer open. Check your passport for the result.';
  if (/events_luma_https/i.test(msg)) return 'The event link must start with https://.';
  if (/invalid time value/i.test(msg)) return 'Pick a valid date and time.';
  if (/already marked cleaned|already closed/i.test(msg)) return 'This spot is already marked cleaned.';
  if (/researcher access/i.test(msg)) return 'Researcher access is by approval only.';
  if (/sign in and accept/i.test(msg)) return 'Enter a nickname and accept the terms first.';
  if (/does not exist|schema cache|PGRST202|42883|42P01/i.test(msg)) {
    return 'This feature is not available right now.';
  }
  if (msg.length > 110) return 'Could not complete that request. Please try again.';
  return msg;
}
