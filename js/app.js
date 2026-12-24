// The same page also runs inside the iPhone and iPad app (ios/). What a web view cannot do by itself goes through the app there:
// choosing files, saving them, the knocks you feel in your hand, keeping the screen awake. In a browser these do the ordinary thing, or nothing.
const W = globalThis.window || {};   // (the file readers also run in node, for checking)
export const APP = !!(W.BULGE_APP && W.webkit?.messageHandlers?.bulge);
const say = (m) => (APP ? W.webkit.messageHandlers.bulge.postMessage(m).catch((e) => { console.warn(m.type, e); return null; }) : Promise.resolve(null));

// a file for the person to keep: a download in a browser, the share sheet in the app
export async function save(data, name, type = 'application/octet-stream') {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  if (!APP) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); return; }
  const url = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(r.error); r.readAsDataURL(blob); });
  await say({ type: 'save', name, data: url.slice(url.indexOf(',') + 1) });
}

// a knock. kind: 'soft' or 'rigid'; force from 0 to 1
let knocked = 0;
export function buzz(kind, force) { const now = performance.now(); if (!APP || now - knocked < 35) return; knocked = now; say({ type: 'buzz', kind, force: Math.max(0, Math.min(1, force)) }); }

// a screen that goes dark stops the work and the camera, so it stays on while there is a reason for it
const reasons = new Set();
export function awake(why, on) { const had = reasons.size > 0; if (on) reasons.add(why); else reasons.delete(why); if (had !== reasons.size > 0) say({ type: 'awake', on: !had }); }

export const settings = () => say({ type: 'settings' });
export const ready = () => say({ type: 'ready' });
export const memo = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* private mode */ } } };

// files the app has put where the page can reach them: [{ url, name }]
export const fetched = (list) => Promise.all(list.map(async (f) => { const r = await fetch(f.url); if (!r.ok) throw new Error('Could not read ' + f.name); return new File([await r.blob()], f.name); }));

if (APP) {
  // every "choose a file" opens Files directly
  document.addEventListener('click', async (e) => {
    let i = e.target.closest && e.target.closest('input[type=file]'); if (!i) return; e.preventDefault(); e.stopPropagation();
    const got = await say({ type: 'pick', multiple: i.multiple }); if (!got || !got.length) return;
    const dt = new DataTransfer(); for (const f of await fetched(got)) dt.items.add(f);
    if (!i.isConnected) i = document.querySelector(i.dataset.files !== undefined ? 'input[type=file][data-files]' : 'input[type=file]'); if (!i) return;   // (the panel may have been drawn anew meanwhile)
    i.files = dt.files; i.dispatchEvent(new Event('change', { bubbles: true }));
  }, true);
  for (const el of document.querySelectorAll('[data-app]')) el.textContent = el.dataset.app;
  for (const el of document.querySelectorAll('[data-app-label]')) el.setAttribute('aria-label', el.dataset.appLabel);
}
