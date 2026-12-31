/* Theme list and customization dialog. */
import { el, button, dialog, confirmBox, toast, attempt, download, fileName } from './ui.mjs';
import { validTheme, warnings, MAX_LOGO, mix } from './core/theme.mjs';
import { paint, logoFor } from './theme-ui.mjs';
import { randomId } from './core/bytes.mjs';
import * as db from './db.mjs';

const START = { name: '', primary: '#0078d4', accent: '#0078d4', header: '#eef0f4', logo: '', logoDark: '' };

/** Redraws any image as a small PNG or JPEG. Scripts and links in SVG files do not survive this. */
export async function shrinkLogo(file) {
  if (!/^image\/(png|jpeg|webp|svg\+xml)$/.test(file.type)) { throw new Error('Use a PNG, JPEG, WebP or SVG file.'); }
  if (file.size > 10e6) { throw new Error('The file is larger than 10 MB.'); }
  const url = URL.createObjectURL(file), img = new Image();
  try {
    img.src = url;
    await img.decode().catch(() => { throw new Error('This image could not be read.'); });
    const w = img.naturalWidth || 600, h = img.naturalHeight || 200;
    const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
    const small = (d) => d.length * 0.75 - 30 <= MAX_LOGO;
    for (let k = Math.min(600 / w, 240 / h, file.type === 'image/svg+xml' ? 10 : 1); w * k >= 24; k *= 0.85) {
      canvas.width = Math.max(1, Math.round(w * k));
      canvas.height = Math.max(1, Math.round(h * k));
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const png = canvas.toDataURL('image/png');
      if (small(png)) { return png; }
      // Photos compress badly as PNG. JPEG has no transparency, so only use it for images without any.
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let opaque = true;
      for (let i = 3; i < data.length; i += 4) { if (data[i] < 250) { opaque = false; break; } }
      const jpeg = opaque && canvas.toDataURL('image/jpeg', 0.85);
      if (jpeg && small(jpeg)) { return jpeg; }
    }
    throw new Error('This image could not be made small enough.');
  } finally { URL.revokeObjectURL(url); }
}

function preview(theme) {
  const one = (mode) => {
    const src = logoFor(theme, mode);
    const box = el('div', { class: 'theme-preview', 'data-theme': mode },
      el('div', { class: 'tp-head' }, src ? el('img', { src, alt: '' }) : el('strong', {}, theme.name || 'Your organization'), el('span', {}, 'Workshop')),
      el('hr', { class: 'accent-rule' }),
      ...[['1st', 'Brave Otter', 3], ['', 'Quiet Bison', 2]].map(([place, name, n]) => el('div', { class: 'tp-row' },
        el('span', {}, place && el('span', { class: 'place place-1' }, place), ' ' + name),
        el('span', { class: 'tp-cells' }, [1, 2, 3].map((i) => el('span', { class: 'tp-cell' + (i <= n ? ' done' : '') }, i <= n ? '✓' : ''))))),
      el('div', { class: 'chips' }, [1, 2, 3].map((i) => el('span', { class: 'chip' + (i < 3 ? ' done' : '') }, String(i)))),
      el('small', {}, 'Powered by Molnar.AI'));
    paint(box, theme, mode);
    return el('div', {}, el('p', { class: 'hint' }, mode === 'light' ? 'Light mode' : 'Dark mode'), box);
  };
  return [one('light'), one('dark')];
}

/** Opens the customization dialog. Resolves with the saved theme or null. */
export async function editTheme(original) {
  const t = { ...START, ...original, id: (original && original.id) || randomId(8) };
  const shown = el('div', { class: 'theme-previews' }), notes = el('div', { 'aria-live': 'polite' });
  const inputs = {};
  const draw = () => {
    shown.replaceChildren(...preview(t));
    notes.replaceChildren(...warnings(t).map((w) => el('p', { class: 'theme-warning' }, w.text + ' ',
      button('Use ' + w.fix, 'btn-ghost btn-small', () => { t[w.field] = inputs[w.field].value = w.fix; draw(); }))));
  };
  const color = (field, label) => {
    inputs[field] = el('input', { type: 'color', id: 'theme-' + field, value: t[field], oninput: (e) => { t[field] = e.target.value; draw(); } });
    return el('div', { class: 'theme-color' }, el('label', { for: 'theme-' + field }, label), inputs[field]);
  };
  const logo = (field, label) => {
    const file = el('input', { type: 'file', id: 'theme-' + field, accept: 'image/png,image/jpeg,image/webp,image/svg+xml',
      onchange: attempt(async () => { if (file.files[0]) { t[field] = await shrinkLogo(file.files[0]); drop.hidden = false; draw(); } }) });
    const drop = button('Remove', 'btn-ghost btn-small', () => { t[field] = file.value = ''; drop.hidden = true; draw(); }, { hidden: !t[field] });
    return [el('label', { for: 'theme-' + field }, label), el('div', { class: 'theme-file' }, file, drop)];
  };
  const name = el('input', { type: 'text', id: 'theme-name', maxlength: '60', value: t.name, oninput: () => { t.name = name.value; draw(); } });
  draw();
  return dialog(original && original.name ? 'Edit Theme' : 'New Theme', [
    el('div', { class: 'theme-form' },
      el('div', { class: 'stack' }, el('label', { for: 'theme-name' }, 'Name of the theme'), name, ...logo('logo', 'Logo'), ...logo('logoDark', 'Logo for dark backgrounds (optional)'),
        el('div', { class: 'theme-colors' }, color('primary', 'Primary'), color('accent', 'Accent'), color('header', 'Header')), notes,
        el('p', { class: 'hint' }, 'Only use a logo that you are allowed to use. Displays and phones show “Powered by Molnar.AI” with a custom theme.')),
      shown)],
  [{ label: 'Cancel', value: null }, { label: 'Save Theme', cls: 'btn-primary', run: async () => {
    if (!t.name.trim()) { throw new Error('Enter a name for the theme.'); }
    const ok = validTheme(t);
    if (!ok) { throw new Error('This theme has invalid values.'); }
    await db.put('themes', ok);
    return ok;
  } }], 'modal-wide');
}

/**
 * Draws the theme list. selected is the theme id of the open event, or null
 * without an event. changed(theme|null, id) is called when the event must update.
 */
export async function themeList(host, selected, select, changed) {
  const themes = (await db.all('themes')).sort((a, b) => a.name.localeCompare(b.name)), events = await db.all('events');
  const again = () => themeList(host, selected, select, changed);
  const uses = (id) => events.filter((e) => e.themeId === id).length;
  const pick = (id, theme) => (selected === null ? [] : [selected === id ? el('span', { class: 'badge badge-active' }, 'In use') : button('Use', 'btn-primary btn-small', attempt(async () => { await select(theme, id); selected = id; await again(); }))]);
  const item = (theme) => el('li', { class: 'theme-item', 'data-theme-id': theme.id },
    el('span', { class: 'theme-swatch' }, swatch(theme)), el('strong', {}, theme.name),
    el('span', { class: 'theme-actions' }, ...pick(theme.id, theme),
      button('Edit', 'btn-ghost btn-small', attempt(async () => { const t = await editTheme(theme); if (t) { await changed(t); await again(); } })),
      button('Duplicate', 'btn-ghost btn-small', attempt(async () => { await db.put('themes', { ...theme, id: randomId(8), name: (theme.name + ' copy').slice(0, 60) }); await again(); })),
      button('Export', 'btn-ghost btn-small', () => download(fileName(theme.name, '.lbtheme.json'), JSON.stringify({ format: 'lb-theme', version: 1, theme }), 'application/json')),
      button('Delete', 'btn-danger btn-small', attempt(async () => {
        const n = uses(theme.id);
        if (!await confirmBox('Delete Theme', 'Delete “' + theme.name + '”?' + (n ? ' It is used by ' + n + (n === 1 ? ' event, which goes' : ' events, which go') + ' back to the molnar.ai style.' : ''), 'Delete', 'btn-danger')) { return; }
        await db.remove('themes', theme.id);
        await changed(null, theme.id);
        for (const e of await db.all('events')) { if (e.themeId === theme.id) { await db.put('events', { ...e, themeId: '' }); } }
        if (selected === theme.id) { selected = ''; }
        await again();
      }))));
  const file = el('input', { type: 'file', id: 'theme-import', accept: '.json', hidden: true, onchange: attempt(async () => {
    let t = null;
    try { t = validTheme(JSON.parse(await file.files[0].text()).theme); } catch { /* reported below */ }
    if (!t) { throw new Error('This is not a theme file.'); }
    if (themes.some((x) => x.id === t.id)) { t.id = randomId(8); }
    await db.put('themes', t);
    toast('Theme “' + t.name + '” added.');
    await again();
  }) });
  host.replaceChildren(
    el('ul', { class: 'theme-list' }, el('li', { class: 'theme-item' }, el('span', { class: 'theme-swatch' }, swatch(START)), el('strong', {}, 'molnar.ai'), el('span', { class: 'theme-actions' }, ...pick('', null))), themes.map(item)),
    el('div', { class: 'row-actions' }, button('New Theme', 'btn-primary', attempt(async () => { if (await editTheme(null)) { await again(); } }), { id: 'btn-new-theme' }),
      button('Import Theme', 'btn-ghost', () => file.click()), file));
}
function swatch(t) {
  return [t.header, t.primary, t.accent].map((c) => { const s = el('span'); s.style.background = c; s.style.borderColor = mix(c, '#808080', 0.5); return s; });
}
