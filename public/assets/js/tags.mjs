/* Name tags: print view and Word export. */
import { $, el, svgPath, download, fileName } from './ui.mjs';
import { matrix, path } from './core/qr.mjs';
import { display, tagPayload, checkChar } from './core/alias.mjs';
import { tagMac } from './core/crypto.mjs';
import { tagDocument, csv, dataUrlImage } from './core/docx.mjs';

export function qrSvg(text, level = 'M') {
  const p = path(matrix(text, level));
  return svgPath(p.d, `0 0 ${p.size} ${p.size}`, 'qr');
}

async function payloads(host) {
  const e = host.event;
  return Promise.all([...host.active()].sort().map(async (alias) => ({ alias, payload: tagPayload(e.id, alias, e.settings.signedTags ? await tagMac(host.channels.tagKey, e.id, alias) : '') })));
}

export async function printTags(host) {
  const tags = await payloads(host), logo = host.theme && host.theme.logo;
  if (!tags.length) { throw new Error('Add participants first.'); }
  const box = $('print');
  box.replaceChildren(...tags.map((t) => el('section', { class: 'tag' },
    el('div', { class: 'tag-top' }, logo ? el('img', { src: logo, alt: '' }) : host.event.title),
    el('div', { class: 'tag-alias' }, display(t.alias)), el('div', { class: 'tag-name' }, 'Name'), qrSvg(t.payload), el('div', { class: 'tag-check' }, t.alias + ' · ' + checkChar(t.alias)))));
  await Promise.all([...box.querySelectorAll('img')].map((i) => i.decode().catch(() => {})));
  window.print();
}

export async function exportWord(host) {
  const tags = await payloads(host), e = host.event;
  if (!tags.length) { throw new Error('Add participants first.'); }
  let logo = host.theme && host.theme.logo ? dataUrlImage(host.theme.logo) : null;
  if (logo) { const i = new Image(); i.src = host.theme.logo; await i.decode(); logo = { ...logo, width: i.naturalWidth, height: i.naturalHeight }; }
  download(fileName(e.title, '-tags.docx'), tagDocument(e.title, tags, logo), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
}
export function exportNames(host) {
  download(fileName(host.event.title, '-names.csv'), csv([['Alias', 'Name'], ...[...host.active()].sort().map((a) => [display(a), ''])]), 'text/csv');
}
export function exportStandings(host) {
  const tasks = host.event.tasks;
  download(fileName(host.event.title, '-standings.csv'), csv([['Rank', 'Alias', 'Place', 'Done', ...tasks],
    ...host.standings().map((r) => [r.rank, display(r.alias), r.place || '', r.count, ...tasks.map((_, i) => (r.done.includes(i + 1) ? 'x' : ''))])]), 'text/csv');
}
