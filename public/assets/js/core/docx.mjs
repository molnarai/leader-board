/* Writes a Word file with name tags. Each tag has a merge field for the name,
   and all tags sit in one document, so Mailings > Finish & Merge fills them. */
import { utf8, concat, unb64 } from './bytes.mjs';
import { crc32, matrix, png } from './qr.mjs';
import { display } from './alias.mjs';

/** ZIP without compression. */
export function zip(files) {
  const parts = [], directory = [];
  let offset = 0;
  const le = (...pairs) => Uint8Array.from(pairs.flatMap(([v, n]) => Array.from({ length: n }, (_, i) => (v >>> (8 * i)) & 255)));
  for (const [name, content] of Object.entries(files)) {
    const data = typeof content === 'string' ? utf8(content) : content, path = utf8(name);
    // version, flags (UTF-8 names), method, time, date (1 Jan 2026), checksum, sizes, name length, extra length
    const meta = le([20, 2], [0x800, 2], [0, 2], [0, 2], [0x5c21, 2], [crc32(data), 4], [data.length, 4], [data.length, 4], [path.length, 2], [0, 2]);
    parts.push(le([0x04034b50, 4]), meta, path, data);
    directory.push(le([0x02014b50, 4], [20, 2]), meta, le([0, 2], [0, 2], [0, 2], [0, 4], [offset, 4]), path);
    offset += 30 + path.length + data.length;
  }
  const dir = concat(...directory), count = Object.keys(files).length;
  return concat(...parts, dir, le([0x06054b50, 4], [0, 2], [0, 2], [count, 2], [count, 2], [dir.length, 4], [offset, 4], [0, 2]));
}

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
  + 'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const EMU = 914400;   // per inch

function image(rid, id, name, w, h) {
  const [cx, cy] = [Math.round(w * EMU), Math.round(h * EMU)];
  return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="${esc(name)}" descr="${esc(name)}"/>`
    + '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>'
    + `<pic:nvPicPr><pic:cNvPr id="${id}" name="${esc(name)}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
    + `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
}
const run = (text, size, bold) => `<w:r><w:rPr>${bold ? '<w:b/>' : ''}<w:sz w:val="${size}"/></w:rPr><w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
const para = (content, after = 0) => `<w:p><w:pPr><w:spacing w:before="0" w:after="${after}"/><w:jc w:val="center"/></w:pPr>${content}</w:p>`;
const field = (code, shown, size) => { const p = `<w:rPr><w:sz w:val="${size}"/></w:rPr>`;
  return `<w:r>${p}<w:fldChar w:fldCharType="begin"/></w:r><w:r>${p}<w:instrText xml:space="preserve"> ${code} </w:instrText></w:r><w:r>${p}<w:fldChar w:fldCharType="separate"/></w:r>`
    + `<w:r>${p}<w:t>${esc(shown)}</w:t></w:r><w:r>${p}<w:fldChar w:fldCharType="end"/></w:r>`; };

/** tags: [{alias, payload}]. logo: optional {bytes, type: 'png'|'jpeg', width, height}. Six tags of 3.5 x 3 inches per page. */
export function tagDocument(title, tags, logo = null) {
  const media = {}, rels = [];
  if (logo) { media['word/media/logo.' + logo.type] = logo.bytes; rels.push(['rLogo', 'image', 'media/logo.' + logo.type]); }
  const cell = (tag, i) => {
    let inner;
    if (!tag) { inner = para(''); } else {
      media[`word/media/qr${i}.png`] = png(matrix(tag.payload));
      rels.push(['rQr' + i, 'image', `media/qr${i}.png`]);
      const k = logo ? Math.min(1.6 / logo.width, 0.4 / logo.height) : 0;
      // NEXT moves to the next person in the list before every tag but the first.
      inner = para((i ? field('NEXT', '', 2) : '') + (logo ? image('rLogo', 10000 + i, title, logo.width * k, logo.height * k) : run(title.slice(0, 40), 18)), 60)
        + para(run(display(tag.alias), 44, true), 20) + para(field('MERGEFIELD Name', '«Name»', 26), 20)
        + para(image('rQr' + i, i + 1, tag.alias, 1.35, 1.35));
    }
    return `<w:tc><w:tcPr><w:tcW w:w="5040" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr>${inner}</w:tc>`;
  };
  const rows = [];
  for (let i = 0; i < tags.length; i += 2) {
    rows.push(`<w:tr><w:trPr><w:cantSplit/><w:trHeight w:val="4300" w:hRule="exact"/></w:trPr>${cell(tags[i], i)}${cell(tags[i + 1], i + 1)}</w:tr>`);
  }
  const border = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((b) => `<w:${b} w:val="dashed" w:sz="4" w:space="0" w:color="AAAAAA"/>`).join('');
  const doc = `${HEAD}<w:document ${NS}><w:body><w:tbl><w:tblPr><w:tblW w:w="10080" w:type="dxa"/><w:jc w:val="center"/><w:tblBorders>${border}</w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr>`
    + `<w:tblGrid><w:gridCol w:w="5040"/><w:gridCol w:w="5040"/></w:tblGrid>${rows.join('')}</w:tbl>`
    + '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr></w:p>'
    + '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1000" w:right="1080" w:bottom="800" w:left="1080" w:header="400" w:footer="400" w:gutter="0"/></w:sectPr></w:body></w:document>';
  const styles = `${HEAD}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults>`
    + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>';
  rels.push(['rStyles', 'styles', 'styles.xml']);
  const relations = (list) => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, t, target]) => `<Relationship Id="${id}" Type="${REL}${t}" Target="${target}"/>`).join('')}</Relationships>`;
  const main = 'application/vnd.openxmlformats-officedocument.wordprocessingml.';
  return zip({
    '[Content_Types].xml': `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>`
      + `<Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="${main}document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${main}styles+xml"/></Types>`,
    '_rels/.rels': relations([['rDoc', 'officeDocument', 'word/document.xml']]),
    'word/document.xml': doc, 'word/styles.xml': styles, 'word/_rels/document.xml.rels': relations(rels), ...media
  });
}

export const csv = (rows) => '\ufeff' + rows.map((r) => r.map((v) => { const s = String(v); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\r\n') + '\r\n';
export function dataUrlImage(url) {
  const m = url.match(/^data:image\/(png|jpeg);base64,(.+)$/);
  return m ? { type: m[1], bytes: unb64(m[2].replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')) } : null;
}
