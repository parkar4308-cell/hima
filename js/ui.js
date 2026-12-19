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

// Sheets stack: a sheet opened from inside another (location primer, contributor gate) sits on top,
// and closing it brings the parent back with its inputs intact (a11y + flow eval, Dec 19, 2026).
const sheetStack = [];
let sheetSeq = 0;

function syncSheets() {
  const root = document.getElementById('sheet-root');
  const shell = document.querySelector('.app-shell');
  const open = sheetStack.length > 0;
  sheetStack.forEach((s, i) => { s.panel.hidden = i !== sheetStack.length - 1; });
  if (root) root.hidden = !open;
  if (shell) {
    shell.inert = open;
    if (open) shell.setAttribute('aria-hidden', 'true'); else shell.removeAttribute('aria-hidden');
  }
}

function onSheetKey(e) {
  if (e.key !== 'Escape' || !sheetStack.length) return;
  e.preventDefault();
  sheetStack[sheetStack.length - 1].close();
}

export function openSheet({ title, body, onClose } = {}) {
  const root = document.getElementById('sheet-root');
  if (!root) return;
  const prevFocus = document.activeElement;
  const headId = `sheet-title-${++sheetSeq}`;
  const entry = { panel: null, close: null };
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    const i = sheetStack.indexOf(entry);
    if (i !== -1) sheetStack.splice(i, 1);
    entry.panel.remove();
    syncSheets();
    if (!sheetStack.length) document.removeEventListener('keydown', onSheetKey);
    if (prevFocus && prevFocus.isConnected && typeof prevFocus.focus === 'function') {
      try { prevFocus.focus(); } catch { /* element gone or inert */ }
    } else if (sheetStack.length) {
      sheetStack[sheetStack.length - 1].panel.querySelector('.sheet-close')?.focus();
    }
    if (onClose) onClose();
  };
  entry.close = close;
  const closeBtn = el('button', { class: 'sheet-close', 'aria-label': 'Close', textContent: '×', onclick: close });
  const panel = el('div', { class: 'sheet-panel', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': headId },
    el('div', { class: 'sheet-hd' },
      el('h2', { id: headId, textContent: title || 'Options' }),
      closeBtn),
    typeof body === 'function' ? body(close) : body);
  entry.panel = panel;
  root.onclick = e => { if (e.target === root && sheetStack.length) sheetStack[sheetStack.length - 1].close(); };
  root.append(panel);
  sheetStack.push(entry);
  if (sheetStack.length === 1) document.addEventListener('keydown', onSheetKey);
  syncSheets();
  closeBtn.focus();
  return close;
}

// Route changes drop every sheet without running their onClose hooks (same as before the stack).
export function closeSheet() {
  const root = document.getElementById('sheet-root');
  sheetStack.length = 0;
  document.removeEventListener('keydown', onSheetKey);
  if (root) root.replaceChildren();
  syncSheets();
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
