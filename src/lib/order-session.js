// The customer's choices (cart, configurator selection, contact and payment draft) are kept in browser
// storage for a limited time only: after SESSION_TTL_MS without any activity they are cleared and the
// page starts over. After a paid order they are cleared at once (see endOrderSession).
export const SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const PREFIX = 'handypad.';
const TOUCHED_KEY = 'handypad.session-touched.v1';
const TOUCH_EVERY_MS = 60 * 1000;

let ended = false, lastTouch = 0;
const browserStores = () => ['localStorage', 'sessionStorage'].flatMap(name => { try { return window[name] ? [window[name]] : []; } catch { return []; } });

function clearStored() {
  for (const store of browserStores()) {
    try {
      const keys = [];
      for (let i = 0; i < store.length; i++) { const key = store.key(i); if (key?.startsWith(PREFIX)) keys.push(key); }
      keys.forEach(key => store.removeItem(key));
    } catch { /* Storage may be blocked. */ }
  }
}
function touchedAt() { try { return Number(localStorage.getItem(TOUCHED_KEY)) || 0; } catch { return 0; } }
function touch(force = false) {
  if (ended || (!force && Date.now() - lastTouch < TOUCH_EVERY_MS)) return;
  lastTouch = Date.now();
  try { localStorage.setItem(TOUCHED_KEY, String(lastTouch)); } catch { /* Storage may be blocked. */ }
}
const expired = () => { const at = touchedAt(); return at > 0 && Date.now() - at > SESSION_TTL_MS; };

// Reload on a clean slate, back at the configurator (the language parameter is kept).
export function restartOrderSession() {
  ended = true;
  clearStored();
  const url = new URL(location.href);
  url.hash = 'configure-order';
  history.replaceState(null, '', url);
  location.reload();
}

// Order paid: forget the choices now, and ignore anything the stores still write, so a reload or a later
// visit starts a new order even if the page is closed before it restarts by itself.
export function endOrderSession() {
  if (ended) return;
  ended = true;
  clearStored();
}

// Storage handed to the stores: writes count as activity and stop once the order has ended.
export function sessionStorageFor(storage) {
  if (!storage) return storage;
  return {
    getItem: key => storage.getItem(key),
    setItem(key, value) { if (ended) return; storage.setItem(key, value); touch(); },
    removeItem(key) { if (!ended) storage.removeItem(key); },
  };
}

// Call before anything reads storage.
export function startOrderSession() {
  if (expired()) clearStored();
  touch(true);
  for (const type of ['pointerdown', 'keydown']) addEventListener(type, () => touch(), { passive: true });
  // A tab left open past the limit starts over when the customer comes back to it.
  const check = () => { if (!ended && document.visibilityState === 'visible' && expired()) restartOrderSession(); };
  document.addEventListener('visibilitychange', check);
  setInterval(check, TOUCH_EVERY_MS);
}
