// Live camera only (camera-only rule). Redrawing through a canvas drops EXIF, including any embedded GPS.
import { el, say } from './ui.js';

const MAX = 1280;
// The AI suggest function refuses images over 700 KB, so every photo is kept under this size.
export const MAX_BYTES = 650_000;

async function hashBlob(blob) {
  const buf = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

const encode = (canvas, quality) => new Promise(res => canvas.toBlob(res, 'image/jpeg', quality));

// Lower the JPEG quality first, then the size, until the photo fits under MAX_BYTES.
// Resolves null if the browser could not make an image (toBlob can fail under memory pressure).
async function frameToBlob(video) {
  let side = MAX;
  let quality = 0.8;
  for (let i = 0; i < 8; i++) {
    const scale = Math.min(1, side / Math.max(video.videoWidth, video.videoHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(video.videoWidth * scale);
    c.height = Math.round(video.videoHeight * scale);
    c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
    const blob = await encode(c, quality);
    if (!blob) return null;
    if (blob.size <= MAX_BYTES) return blob;
    if (quality > 0.55) quality = Math.max(0.55, quality - 0.1);
    else side = Math.round(side * 0.8);
  }
  return null;
}

// Resolves { blob, hash, url, method } or null if the person closes the camera.
export function takePhoto(prompt = 'Take a photo') {
  return new Promise(async resolve => {
    if (!navigator.mediaDevices?.getUserMedia) {
      say('This browser cannot open the camera. Try Chrome or Safari on your phone.');
      resolve(null);
      return;
    }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 } }, audio: false });
    } catch (e) {
      say('Camera access is off. Allow the camera for this site in your browser settings, then try again.');
      resolve(null);
      return;
    }
    const video = el('video', { autoplay: true, playsInline: true, muted: true });
    video.setAttribute('playsinline', '');
    video.srcObject = stream;
    // Tester feedback (Dec 15, 2026): there was no obvious way back, and the phone's Back button left the site.
    // Now: a big Close at the top, Cancel at the bottom, Escape, and the phone's Back all close the camera.
    let done = false;
    const finish = (result, fromHistory = false) => {
      if (done) return;
      done = true;
      stream.getTracks().forEach(t => t.stop());
      overlay.remove();
      window.removeEventListener('popstate', onBack);
      document.removeEventListener('keydown', onKey);
      // Leave the history entry the camera added, and only hand the photo back once the browser has
      // finished going back. Otherwise the caller's next location.hash change can be undone by the back().
      if (!fromHistory && pushed && history.state?.hima_camera) {
        let settled = false;
        const settle = () => {
          if (settled) return;
          settled = true;
          window.removeEventListener('popstate', settle);
          resolve(result);
        };
        window.addEventListener('popstate', settle);
        setTimeout(settle, 600);
        history.back();
      } else {
        resolve(result);
      }
    };
    const onBack = () => finish(null, true);
    const onKey = e => { if (e.key === 'Escape') finish(null); };
    const shutter = el('button', { class: 'shutter', 'aria-label': prompt });
    const close = el('button', { class: 'close', textContent: 'Cancel' });
    const topClose = el('button', { class: 'camera-x', 'aria-label': 'Close camera and go back', textContent: '× Close' });
    const overlay = el('div', { class: 'camera', role: 'dialog', 'aria-modal': 'true', 'aria-label': prompt },
      video,
      topClose,
      el('div', { class: 'camera-tip', textContent: prompt }),
      el('div', { class: 'bar' }, close, shutter, el('span', { style: 'width:64px' })));
    document.body.append(overlay);
    let pushed = false;
    try {
      history.pushState({ ...(history.state || {}), hima_camera: true }, '');
      pushed = true;
    } catch { /* history not available: Close and Cancel still work */ }
    window.addEventListener('popstate', onBack);
    document.addEventListener('keydown', onKey);
    shutter.focus();
    close.onclick = () => finish(null);
    topClose.onclick = () => finish(null);
    let shooting = false;
    shutter.onclick = async () => {
      if (!video.videoWidth || shooting || done) return;
      shooting = true;
      try {
        const blob = await frameToBlob(video);
        if (!blob) throw new Error('no image');
        finish({ blob, hash: await hashBlob(blob), url: URL.createObjectURL(blob), method: 'live_camera' });
      } catch (_e) {
        say('Could not take that photo. Try again.');
      } finally {
        shooting = false;
      }
    };
  });
}
