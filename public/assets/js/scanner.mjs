/* Camera scanning. Uses the browser's own reader if there is one, else jsQR. */
import { el } from './ui.mjs';

let library = null;
function jsQr() {
  library = library || new Promise((resolve, reject) => {
    const s = el('script', { src: new URL('../vendor/jsqr/jsQR.js', import.meta.url).href });
    s.onload = () => resolve(window.jsQR);
    s.onerror = () => { library = null; reject(new Error('The scanner could not be loaded.')); };
    document.head.append(s);
  });
  return library;
}
async function reader() {
  if ('BarcodeDetector' in window) {
    try {
      if ((await window.BarcodeDetector.getSupportedFormats()).includes('qr_code')) {
        const d = new window.BarcodeDetector({ formats: ['qr_code'] });
        return async (video) => { const [hit] = await d.detect(video); return hit ? hit.rawValue : ''; };
      }
    } catch { /* fall through to jsQR */ }
  }
  const decode = await jsQr(), canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  return async (video) => {
    const k = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * k);
    canvas.height = Math.round(video.videoHeight * k);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const hit = decode(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, { inversionAttempts: 'dontInvert' });
    return hit ? hit.data : '';
  };
}

/**
 * Shows the camera until accept(text) returns true or the user closes it.
 * accept may return a string to show as a hint instead.
 */
export async function scan(title, accept) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { throw new Error('This browser gives no access to the camera.'); }
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false }); } catch (err) {
    throw new Error(err.name === 'NotAllowedError' ? 'The camera is blocked. Allow it in the browser settings, or search for the alias instead.' : 'The camera could not be started.');
  }
  const video = el('video', { class: 'scan-video', playsinline: true, muted: true });
  const hint = el('p', { class: 'scan-hint', role: 'status' }, 'Point the camera at the QR code.');
  let open = true;
  const close = () => { open = false; stream.getTracks().forEach((t) => t.stop()); box.remove(); };
  const box = el('div', { class: 'scan', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    el('div', { class: 'scan-head' }, el('strong', {}, title), el('button', { type: 'button', class: 'btn btn-ghost', id: 'scan-close', onclick: close }, 'Close')), video, hint);
  document.body.append(box);
  try {
    video.srcObject = stream;
    await video.play();
    const read = await reader();
    let lastText = '';
    while (open) {
      if (video.readyState >= 2 && video.videoWidth) {
        const found = await read(video).catch(() => '');
        if (open && found && found !== lastText) {
          lastText = found;
          const verdict = accept(found);
          if (verdict === true) { if (navigator.vibrate) { navigator.vibrate(60); } break; }
          hint.textContent = verdict || 'This is not the right kind of code.';
        }
      }
      await new Promise((r) => setTimeout(r, 120));
    }
  } finally { if (open) { close(); } }
}
