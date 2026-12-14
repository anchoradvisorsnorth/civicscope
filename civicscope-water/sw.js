/*
 * civicscope-water/sw.js — make the plant log OPEN in a well house with no signal.
 *
 * WHAT THIS FIXES
 * The submit queue already survives a lost connection: entries are held in localStorage and
 * flushed when signal returns. What it could not survive was a COLD START. An operator who walks
 * into a concrete well house, opens the tablet, and has no cached page gets nothing at all — the
 * queue is irrelevant because the app never loads. That is the one failure that loses a round.
 *
 * DELIBERATELY NETWORK-FIRST, NOT CACHE-FIRST.
 * A cache-first service worker is the usual advice and it is the wrong trade here. This app
 * computes numbers that are filed with the state; if a stale shell can pin an old copy of
 * derive.js on a tablet, the screen and the filed record can disagree — which is the exact class
 * of defect this whole product exists to remove, reintroduced by the offline layer. So:
 *
 *     network first  →  fall back to cache only when the network genuinely fails
 *
 * With signal, the operator always runs current code. Without it, they run the last version that
 * loaded. There is no state in which the tablet is silently pinned to something old.
 *
 * NEVER intercepts /api/* — writes must fail loudly so the app's own queue takes them. A service
 * worker that "helpfully" served a cached API response would tell the operator a reading was
 * recorded when it was not.
 */
/*
 * ONE CANONICAL TABLET PAGE (water-v2, 2026-12-14, Codex WT-1b).
 * water-v1 cached every navigation under its exact address. A tablet that was upgraded only through
 * numbered links (/water?wssn=...) refreshed those entries and kept the OLD page at bare /water — and
 * with no signal that old page ran the old sender. Now every successful load of the tablet page at
 * ANY /water address (bare, ?wssn=, any query; a #hash never reaches a worker) is written to ONE
 * entry, '/water', and with no signal every /water address is answered from that one entry. There
 * is no second copy to go stale.
 *
 * UPGRADE ORDER. The new page and derive.js are fetched past the browser's HTTP cache and stored in
 * water-v2 during INSTALL; if either fails, install fails, the previous worker stays in charge and
 * the browser tries again at the next visit with signal. Only after activation, and only if both
 * are in water-v2, are the old caches deleted. The fetch handler reads water-v2 only, so an old
 * cache is never served even while it still exists. skipWaiting + clients.claim (unchanged from
 * water-v1): the new worker takes over as soon as it has installed; a page already open keeps the
 * code it loaded until it is reloaded.
 *
 * The other pages under /water (the office review page, town settings) are handled exactly as
 * before: network first, cached under their own address, and with no signal and no copy of their
 * own they are answered with the tablet page, as water-v1 did.
 */
const VERSION = 'water-v2';
const TABLET = '/water';
const DERIVE = '/civicscope-water/derive.js';
const SHELL = [TABLET, DERIVE];
const isTablet = (url) => url.pathname === TABLET;
const CANON = { ignoreSearch: true, ignoreVary: true };

/*
 * ONLY THE GENUINE PAGE IS EVER STORED (2026-12-14). With one canonical entry, one bad answer would
 * cover every /water address: a plant wifi sign-in page answering "200" would be stored as the tablet
 * and served with no signal until signal returned. So an answer is stored only when it is
 * demonstrably the file it claims to be:
 *   - status exactly 200, same origin, a plain ('basic') answer that was NOT redirected, and its final
 *     address has the same path as the one asked for;
 *   - the right content type (an HTML page; JavaScript for derive.js);
 *   - its own fixed marker near the top — the opening of the file's header comment, which every
 *     release of that file has carried — and, for a page, the closing </html> (an empty or cut-off
 *     answer fails);
 * An answer that fails is passed to the browser exactly as it came, and the stored copy is left
 * alone. The install step applies the same test, so a bad first install fails instead of storing
 * junk. Addresses with no marker below (an unknown /water/... path) are never stored.
 */
const MARK = {
  [TABLET]: 'civicscope-water — the tablet that replaces the clipboard at a water plant.',
  '/water/review': 'civicscope-water/review.html —',
  '/water/admin': 'civicscope-water/admin.html —',
  [DERIVE]: '// civicscope-water/derive.js —',
};
async function genuine(res, path) {
  const mark = MARK[path];
  if (!mark || !res || res.status !== 200 || res.type !== 'basic' || res.redirected) return false;
  let u; try { u = new URL(res.url); } catch { return false; }
  if (u.origin !== self.location.origin || u.pathname !== path) return false;
  const ct = (res.headers.get('Content-Type') || '').toLowerCase();
  const js = path === DERIVE;
  if (js ? !/javascript|ecmascript/.test(ct) : !ct.startsWith('text/html')) return false;
  let t; try { t = await res.clone().text(); } catch { return false; }
  if (!t.slice(0, 600).includes(mark)) return false;
  return js ? t.includes('export function derive(') : /<\/html>\s*$/i.test(t);
}

self.addEventListener('install', (e) => {
  // Pre-cache so the very first offline open works. Unlike water-v1 this must not half-succeed: a
  // worker that took over without the new page would delete the old cache and leave nothing to open.
  e.waitUntil((async () => {
    const c = await caches.open(VERSION);
    for (const u of SHELL) {
      const res = await fetch(new Request(u, { cache: 'reload' }));
      if (!(await genuine(res, u))) throw new Error('not the genuine file, not cached: ' + u);
      await c.put(u, res);
    }
    await self.skipWaiting();
  })());
});

// Old caches go only once the new page and derive.js are both in water-v2.
async function tidy() {
  const c = await caches.open(VERSION);
  if (!(await c.match(TABLET, CANON)) || !(await c.match(DERIVE))) return;
  const keys = await caches.keys();
  await Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)));
}

self.addEventListener('activate', (e) => {
  e.waitUntil(tidy().catch(() => {}).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;                       // submits are the app's job, not ours

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;           // never serve a stale API answer

  const isShell = req.mode === 'navigate' || SHELL.includes(url.pathname);
  if (!isShell) return;
  // every address of the tablet page is stored as, and answered from, the one canonical entry
  const tablet = isTablet(url);
  const key = tablet ? TABLET : req;

  e.respondWith(
    fetch(req)
      .then((res) => {
        // Only the genuine file is stored (see genuine() above). Anything else — a 404, an error page,
        // a wifi sign-in page — goes to the browser as it came and the stored copy is left alone.
        if (res && res.status === 200) {
          const copy = res.clone();
          e.waitUntil(genuine(copy, url.pathname).then((ok) => (ok
            ? caches.open(VERSION).then((c) => c.put(key, copy)).then(() => (tablet ? tidy() : null))
            : null)).catch(() => {}));
        }
        return res;
      })
      .catch(async () => {
        const c = await caches.open(VERSION);
        const hit = await c.match(key, tablet ? CANON : undefined);
        if (hit) return hit;
        // A navigation with nothing cached: fall back to the shell so the operator gets the app
        // rather than the browser's offline dinosaur.
        if (req.mode === 'navigate') {
          const shell = await c.match(TABLET, CANON);
          if (shell) return shell;
        }
        return new Response(
          'Offline, and this tablet has no cached copy of the plant log yet. Open it once with '
          + 'signal — after that it works in the well house.',
          { status: 503, headers: { 'Content-Type': 'text/plain' } }
        );
      })
  );
});
