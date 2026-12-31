/* Custom themes: validation and the color tokens derived from three colors.
   A theme is {id, name, primary, accent, header, logo, logoDark}. */

export const MAX_LOGO = 20 * 1024;
const HEX = /^#[0-9a-f]{6}$/;
const IMAGE = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/;
const MAGIC = { png: 'iVBORw0KGgo', jpeg: '/9j/' };

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hex = (c) => '#' + c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('');
/** t = 0 gives a, t = 1 gives b. */
export const mix = (a, b, t) => { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v + (y[i] - v) * t)); };

export function luminance(color) {
  const [r, g, b] = rgb(color).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
const INK = '#1a1d23', WHITE = '#ffffff';
export const inkOn = (bg) => (contrast(WHITE, bg) >= 4.5 || contrast(WHITE, bg) >= contrast(INK, bg) ? WHITE : INK);

/** Moves a color toward black or white until it is readable on every background. */
export function readable(color, backgrounds, min = 4.5) {
  const target = luminance(backgrounds[0]) > 0.4 ? '#000000' : '#ffffff';
  for (let t = 0; t <= 1; t += 0.04) {
    const c = mix(color, target, t);
    if (backgrounds.every((b) => contrast(c, b) >= min)) { return c; }
  }
  return target;
}

function cleanLogo(v) {
  if (v === undefined || v === null || v === '') { return ''; }
  const m = typeof v === 'string' && v.length < MAX_LOGO * 1.4 + 100 ? v.match(IMAGE) : null;
  if (!m || !m[2].startsWith(MAGIC[m[1]]) || m[2].length * 0.75 > MAX_LOGO + 3) { return null; }
  return v;
}

/** Returns a clean copy with only known fields, or null if anything is wrong. */
export function validTheme(t) {
  if (!t || typeof t !== 'object') { return null; }
  const out = { id: String(t.id || ''), name: String(t.name || '').trim().slice(0, 60) };
  if (!/^[a-z0-9]{1,16}$/.test(out.id) || !out.name) { return null; }
  for (const k of ['primary', 'accent', 'header']) {
    const v = typeof t[k] === 'string' ? t[k].toLowerCase() : '';
    if (!HEX.test(v)) { return null; }
    out[k] = v;
  }
  for (const k of ['logo', 'logoDark']) { out[k] = cleanLogo(t[k]); if (out[k] === null) { return null; } }
  return out;
}

/** Token values for one mode. Names match assets/css/tokens.css. */
export function themeTokens(theme, mode) {
  const dark = mode === 'dark';
  const surface = dark ? '#282c34' : '#ffffff', subtle = dark ? '#333945' : '#f4f6f9', page = dark ? '#000000' : '#eef0f4';
  const primary = theme.primary;
  const on = inkOn(primary);
  // In dark mode a custom header is dimmed unless it is dark already.
  const header = dark && luminance(theme.header) > 0.2 ? mix(theme.header, '#14161a', 0.8) : theme.header;
  const tint = mix(surface, primary, dark ? 0.3 : 0.12);
  return {
    '--lb-primary': primary,
    '--lb-primary-hover': mix(primary, on === WHITE ? '#000000' : '#ffffff', 0.12),
    '--lb-on-primary': on,
    '--lb-primary-text': readable(primary, [surface, subtle, page, tint]),
    '--lb-tint': tint,
    '--lb-tint-strong': mix(surface, primary, dark ? 0.55 : 0.35),
    '--lb-accent': theme.accent,
    '--lb-header': header,
    '--lb-on-header': inkOn(header),
    '--lb-focus': readable(primary, [surface, page], 3)
  };
}

/** Hard-to-read choices, each with the nearest color that works. */
export function warnings(theme) {
  const out = [];
  if (contrast(theme.primary, WHITE) < 3) {
    out.push({ field: 'primary', text: 'The primary color is very light. Outlines and check marks use a darker shade.', fix: readable(theme.primary, [WHITE], 3) });
  }
  const best = Math.max(contrast(theme.primary, WHITE), contrast(theme.primary, INK));
  if (best < 4.5) { out.push({ field: 'primary', text: 'Text on buttons in this color is hard to read.', fix: readable(theme.primary, [WHITE]) }); }
  if (Math.max(contrast(theme.header, WHITE), contrast(theme.header, INK)) < 4.5) {
    out.push({ field: 'header', text: 'The event title on this header color is hard to read.', fix: readable(theme.header, [WHITE]) });
  }
  if (contrast(theme.accent, WHITE) < 1.5) { out.push({ field: 'accent', text: 'The accent color is almost invisible on white.', fix: readable(theme.accent, [WHITE], 3) }); }
  return out;
}
