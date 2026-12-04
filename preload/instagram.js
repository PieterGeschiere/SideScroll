// Instagram-only page behaviour (see also sites/instagram.js).
(function () {
  // Timings (ms)
  const STEP_COOLDOWN = 600; // ignore steps closer together than this
  const RELOAD_GAP_END = 4000; // min gap between end-of-feed reloads
  const RELOAD_GAP_RESIZE = 8000; // min gap between resize reloads
  const RESIZE_SETTLE = 700; // wait for a resize to stop before reloading
  const RESIZE_ARM_DELAY = 4000; // ignore resizes while the app applies page zoom
  const AFTER_RELOAD_STEP_DELAY = 1500; // let autoplay / video-only mode settle

  if (location.hostname !== 'instagram.com' && !location.hostname.endsWith('.instagram.com')) return;
  const onReels = () => location.pathname.startsWith('/reel');

  // ---- Reloading the feed (workarounds for two Instagram quirks, below) -------------
  // NEVER reload a direct reel URL (/reels/<id>/): Instagram answers a direct load with
  // its "view this reel in the app" wall and tries to open instagram://..., and the feed
  // restarts at the same reel (looks like a loop). Go through the home page and tap the
  // Reels tab like a user would (see resume() below), which gives a fresh feed.
  // Reloads are also rate-limited per tab (sessionStorage) so nothing can ever loop.
  function mayReload(kind, gapMs) {
    try {
      const k = '__sv_rl_' + kind;
      const t = Number(sessionStorage.getItem(k) || 0);
      if (Date.now() - t < gapMs) return false;
      sessionStorage.setItem(k, String(Date.now()));
    } catch (e) { /* sessionStorage blocked: skip the rate limit */ }
    return true;
  }
  function reloadFeed(lastSrc) {
    try {
      sessionStorage.setItem('__sv_goreels', '1');
      if (lastSrc) sessionStorage.setItem('__sv_last_src', lastSrc);
      else sessionStorage.removeItem('__sv_last_src');
    } catch (e) { /* sessionStorage blocked: reload without the flags */ }
    location.href = location.origin + '/';
  }

  // ---- Scrolling the Reels feed ---------------------------------------------------
  // The feed is a scrollable container that ignores the wheel and arrow keys, so scroll
  // that container one reel at a time ourselves.
  //
  // Step to the NEXT VIDEO'S real position, not a fixed distance: the reels' spacing is
  // fractional (e.g. 656.4px) while clientHeight is a whole number, so fixed steps drift
  // about 1px per reel until a sliver of the previous reel shows.
  let last = 0;
  let bottomHitAt = 0;
  let bottomScrollH = 0;
  const visibleArea = (r) =>
    Math.max(0, Math.min(innerHeight, r.bottom) - Math.max(0, r.top)) *
    Math.max(0, Math.min(innerWidth, r.right) - Math.max(0, r.left));
  function step(dir) {
    const now = Date.now();
    if (now - last < STEP_COOLDOWN) return;
    last = now;
    const vids = [...document.querySelectorAll('video')];
    if (!vids.length) return;
    let cur = vids[0], best = -1;
    for (const v of vids) {
      const a = visibleArea(v.getBoundingClientRect());
      if (a > best) { best = a; cur = v; }
    }
    let scroller = null;
    for (let e = cur.parentElement; e; e = e.parentElement) {
      const o = getComputedStyle(e).overflowY;
      if ((o === 'auto' || o === 'scroll') && e.scrollHeight > e.clientHeight + 5) { scroller = e; break; }
    }
    if (!scroller) {
      // Single-reel page (/reel/<id>/) has no feed scroller: scrolling down opens /reels/.
      if (dir > 0 && mayReload('end', RELOAD_GAP_END)) reloadFeed(cur.currentSrc || cur.src || '');
      return;
    }
    const curTop = cur.getBoundingClientRect().top;
    let target = null, targetTop = 0;
    for (const v of vids) {
      const t = v.getBoundingClientRect().top;
      if (dir > 0 ? t > curTop + 4 && (!target || t < targetTop) : t < curTop - 4 && (!target || t > targetTop)) {
        target = v;
        targetTop = t;
      }
    }
    // Logged-in Reels virtualises/lazy-loads batches as you scroll; only fall back to
    // reloadFeed() if we are genuinely stuck at the bottom with no new reels loading
    // (the logged-out 8-reel cap).
    if (dir > 0 && !target) {
      const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 20;
      if (!atBottom) {
        bottomHitAt = 0;
        scroller.scrollBy({ top: scroller.clientHeight, behavior: 'smooth' });
        return;
      }
      if (!bottomHitAt || scroller.scrollHeight > bottomScrollH + 20) {
        bottomHitAt = now;
        bottomScrollH = scroller.scrollHeight;
        scroller.scrollBy({ top: scroller.clientHeight, behavior: 'smooth' });
        return;
      }
      if (now - bottomHitAt >= 2500 && mayReload('end', RELOAD_GAP_END)) {
        bottomHitAt = 0;
        reloadFeed(cur.currentSrc || cur.src || '');
      }
      return;
    }
    bottomHitAt = 0;
    // Line the target up with the top of the feed (exact, so nothing accumulates).
    const delta = target ? targetTop - scroller.getBoundingClientRect().top : dir * scroller.clientHeight;
    scroller.scrollBy({ top: delta, behavior: 'smooth' });
  }

  // After reloadFeed(): we are on the home page. Tap the Reels tab, and only step past
  // reel 0 if the fresh batch started with the exact same reel we just left.
  (function resume() {
    let goReels = false, lastSrc = '';
    try {
      goReels = sessionStorage.getItem('__sv_goreels') === '1';
      lastSrc = sessionStorage.getItem('__sv_last_src') || '';
      sessionStorage.removeItem('__sv_goreels');
      sessionStorage.removeItem('__sv_last_src');
    } catch (e) { /* sessionStorage blocked: nothing to resume */ }
    if (!goReels) return;
    let tries = 0, clicked = false, stepped = false;
    const t = setInterval(() => {
      if (++tries > 80) return clearInterval(t);
      if (!clicked && !onReels()) {
        const a = document.querySelector('a[href="/reels/"]');
        if (a) { clicked = true; a.click(); }
        return;
      }
      if (onReels()) {
        if (!lastSrc) return clearInterval(t);
        const vids = document.querySelectorAll('video');
        if (!stepped && vids.length >= 2) {
          stepped = true;
          clearInterval(t);
          const firstSrc = vids[0].currentSrc || vids[0].src || '';
          if (firstSrc && firstSrc === lastSrc) {
            last = 0;
            setTimeout(() => step(1), AFTER_RELOAD_STEP_DELAY);
          }
        }
      }
    }, 300);
  })();

  // ---- Window resize -----------------------------------------------------------------
  // Instagram does not re-lay-out its reel feed when the window changes size: reels get
  // the new height but keep their old spacing, so several overlap on screen. Once the
  // resize settles, restart the feed so it lays out fresh. Also covers zoom changes.
  // Resizes in the first seconds are the app applying its page zoom while the page loads:
  // just remember the size, do not reload for them.
  let lastW = innerWidth, lastH = innerHeight, resizeTimer = 0;
  const armedAt = Date.now() + RESIZE_ARM_DELAY;
  window.addEventListener('resize', () => {
    if (Date.now() < armedAt || !onReels()) {
      lastW = innerWidth;
      lastH = innerHeight;
      return;
    }
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (innerWidth <= 0 || innerHeight <= 0) return;
      if (Math.abs(innerWidth - lastW) < 4 && Math.abs(innerHeight - lastH) < 4) return;
      lastW = innerWidth;
      lastH = innerHeight;
      if (mayReload('resize', RELOAD_GAP_RESIZE)) reloadFeed('');
    }, RESIZE_SETTLE);
  });

  // ---- Guest wall ----------------------------------------------------------------------
  // Logged out, reels come with a modal ("view this reel in the app" + Log in / Sign up)
  // that blocks the page. Hide it. (Log in with the side panel's sign-in button.)
  // Recognised by its login/sign-up links, so it works in any language, and legitimate
  // dialogs (comments, share sheet) are left alone.
  function hideWall() {
    if (!onReels()) return;
    for (const d of document.querySelectorAll('[role=dialog][aria-modal=true]')) {
      if (d.getAttribute('data-sv-wall')) continue;
      if (!d.querySelector('a[href*="/accounts/login"], a[href*="/accounts/emailsignup"], a[href*="signup"]')) continue;
      d.setAttribute('data-sv-wall', '1');
      let root = d;
      for (let e = d; e && e !== document.body; e = e.parentElement) {
        if (getComputedStyle(e).position === 'fixed') root = e;
      }
      root.style.setProperty('display', 'none', 'important');
    }
  }
  setInterval(hideWall, 400);

  // ---- Cookie consent --------------------------------------------------------------------
  // Instagram shows a GDPR cookie dialog over the login form whose scrollable body also
  // contains "Learn more" links and accordion buttons. The two consent actions ("Allow all
  // cookies" and "Decline optional cookies") are the sticky <button>s at the bottom of the
  // dialog (the last two <button> elements). Pick the first of those two ("Allow all")
  // without relying on language.
  function dismissCookieDialog() {
    for (const d of document.querySelectorAll('[role=dialog]')) {
      if (d.getAttribute('data-sv-cookie')) continue;
      if (!/cookie/i.test(d.innerText || '')) continue;
      const buttons = [...d.querySelectorAll('button')].filter((b) => {
        const r = b.getBoundingClientRect();
        return r.width > 40 && r.height > 20;
      });
      if (buttons.length < 2) continue;
      const inView = buttons.filter((b) => {
        const r = b.getBoundingClientRect();
        return r.top >= 0 && r.top < innerHeight;
      });
      const allowBtn = inView.length >= 2 ? inView[0] : buttons[buttons.length - 2];
      d.setAttribute('data-sv-cookie', '1');
      allowBtn.click(); // "Allow all cookies"
    }
  }
  setInterval(dismissCookieDialog, 500);

  // ---- Input -----------------------------------------------------------------------------
  window.addEventListener(
    'wheel',
    (e) => {
      if (!onReels() || e.ctrlKey) return;
      e.preventDefault();
      if (Math.abs(e.deltaY) >= 4) step(e.deltaY > 0 ? 1 : -1);
    },
    { passive: false, capture: true }
  );
  window.addEventListener(
    'keydown',
    (e) => {
      if (!onReels() || e.ctrlKey || e.altKey || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
      if (/^(INPUT|TEXTAREA)$/.test((e.target && e.target.tagName) || '')) return;
      e.preventDefault();
      step(e.key === 'ArrowDown' ? 1 : -1);
    },
    true
  );
})();
