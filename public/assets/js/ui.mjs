/* Small page helpers. Text is always set as text, never as HTML. */
const SVG = 'http://www.w3.org/2000/svg';
export const $ = (id) => document.getElementById(id);

/** el('button', {class: 'btn', onclick: fn}, 'Save') */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) { continue; }
    if (k.startsWith('on')) { node.addEventListener(k.slice(2), v); } else if (k in node && k !== 'class' && typeof v !== 'string') { node[k] = v; } else { node.setAttribute(k, v === true ? '' : v); }
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}
export const button = (label, cls, onclick, extra = {}) => el('button', { type: 'button', class: 'btn ' + cls, onclick, ...extra }, label);

/** Adds a Show/Hide button to a passphrase field. Returns the wrapper; hide() covers the text again. */
export function revealable(input) {
  const set = (shown) => {
    input.type = shown ? 'text' : 'password';
    toggle.textContent = shown ? 'Hide' : 'Show';
    toggle.setAttribute('aria-label', (shown ? 'Hide' : 'Show') + ' passphrase');
  };
  const toggle = button('', 'btn-ghost', () => { set(input.type === 'password'); input.focus(); }, { 'aria-controls': input.id });
  // A visible passphrase must not go to a spelling service or be capitalized.
  for (const [k, v] of [['spellcheck', 'false'], ['autocapitalize', 'none'], ['autocorrect', 'off']]) { input.setAttribute(k, v); }
  const wrap = el('div', { class: 'reveal' });
  input.replaceWith(wrap);
  wrap.append(input, toggle);
  set(false);
  return { wrap, hide: () => set(false) };
}

export function svgPath(d, viewBox, cls) {
  const svg = document.createElementNS(SVG, 'svg'), path = document.createElementNS(SVG, 'path');
  svg.setAttribute('viewBox', viewBox);
  if (cls) { svg.setAttribute('class', cls); }
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
}

export function toast(message, kind) {
  const host = $('toasts');
  if (!host) { return; }
  const node = el('div', { class: 'toast' + (kind === 'error' ? ' toast-error' : '') }, message);
  host.append(node);
  setTimeout(() => node.remove(), kind === 'error' ? 7000 : 3000);
}
/** Runs an action and shows its error, if any, as a message. */
export const attempt = (fn) => async (...args) => { try { return await fn(...args); } catch (err) { toast(err.message, 'error'); return undefined; } };

export function store(key, value) {
  try {
    if (value === undefined) { const raw = localStorage.getItem('lb.' + key); return raw === null ? null : JSON.parse(raw); }
    localStorage.setItem('lb.' + key, JSON.stringify(value));
  } catch { /* storage blocked: the setting is not kept */ }
  return null;
}

/** A dialog. Resolves with the chosen value, or null when closed. */
export function dialog(title, content, actions, cls = '') {
  return new Promise((resolve) => {
    const box = el('dialog', { class: 'modal ' + cls, 'aria-label': title });
    const close = (v) => { box.close(); box.remove(); resolve(v); };
    box.append(el('h2', {}, title), ...[content].flat(), el('div', { class: 'sheet-actions' },
      actions.map((a) => button(a.label, a.cls || 'btn-ghost', async () => {
        const v = a.run ? await attempt(a.run)() : a.value;
        if (v !== undefined) { close(v); }
      }))));
    box.addEventListener('cancel', (e) => { e.preventDefault(); close(null); });
    document.body.append(box);
    box.showModal();
  });
}
export const confirmBox = (title, message, ok = 'OK', cls = 'btn-primary') => dialog(title, el('p', {}, message),
  [{ label: 'Cancel', value: null }, { label: ok, cls, value: true }]);

export function download(name, data, type) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = el('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
export const fileName = (title, end) => (title.normalize('NFKD').replace(/[^\w]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'event') + end;

export const ordinal = (p) => ['', '1st', '2nd', '3rd'][p] || p + 'th';
export const clockTime = (ts) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** Keeps the screen on while the page is visible. */
export function keepAwake() {
  const ask = () => { if (!document.hidden && navigator.wakeLock) { navigator.wakeLock.request('screen').catch(() => {}); } };
  document.addEventListener('visibilitychange', ask);
  ask();
}

/** Reads a link from the address bar and removes it from there. */
export function takeFragment() {
  const raw = location.hash;
  if (raw) { history.replaceState(null, '', location.pathname + location.search); }
  return raw;
}
