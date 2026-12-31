/* Applies a custom theme to the page: color tokens, logo and credit line. */
import { themeTokens, validTheme } from './core/theme.mjs';
import { el } from './ui.mjs';

let active = null, names = [];
const root = document.documentElement;

export function paint(node, theme, mode) {
  names.forEach((n) => node.style.removeProperty(n));
  if (!theme) { return; }
  const tokens = themeTokens(theme, mode);
  names = Object.keys(tokens);
  for (const [k, v] of Object.entries(tokens)) { node.style.setProperty(k, v); }
}
export const logoFor = (theme, mode) => (theme ? (mode === 'dark' && theme.logoDark) || theme.logo : '');

export function applyTheme(theme) {
  active = theme ? validTheme(theme) : null;
  refresh();
}
function refresh() {
  const mode = root.dataset.theme;
  paint(root, active, mode);
  document.querySelectorAll('[data-brand]').forEach((brand) => {
    brand.classList.toggle('is-custom', !!active);
    const slot = brand.querySelector('.brand-custom') || brand.appendChild(el('span', { class: 'brand-custom' }));
    const src = logoFor(active, mode);
    slot.replaceChildren(...(active ? [src ? el('img', { src, alt: active.name }) : active.name] : []));
  });
  document.querySelectorAll('[data-credit]').forEach((c) => { c.hidden = !active; });
}
new MutationObserver(refresh).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
