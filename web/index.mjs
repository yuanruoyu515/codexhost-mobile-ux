/**
 * Mobile UX for CodexHost Web and its home-screen app.
 *
 * The stylesheet does the visual work. This module owns what CSS cannot:
 *
 * - The viewport. iOS Safari ignores `interactive-widget=resizes-content`, so the
 *   soft keyboard does not shrink the layout viewport; Safari pans the page to
 *   reveal the caret instead, which pushes the header off screen and leaves the
 *   composer floating mid-screen. On iOS the page is pinned and the app frame
 *   and modal overlays are sized to the visual viewport, so the header stays at
 *   the top and the composer sits right on the keyboard.
 * - Keyboard state. The keyboard is "open" when the visual viewport is clearly
 *   shorter than the tallest one seen in the same orientation. That works on
 *   iOS (visual viewport shrinks) and on Android (resizes-content shrinks
 *   everything), and ignores external keyboards and a kept focus.
 * - State markers the stylesheet keys off: phone layout, iOS, keyboard, and
 *   whether Codex Tabs is showing (it then replaces CodexHost's own shortcut row).
 *
 * Markers go through `api.dom.mark`; CSS variables live in a <style> element this
 * extension owns. Native elements' own `style` and `class` are never written,
 * and scroll positions are left to the host.
 */

const MARK = { on: "on", ios: "ios", vv: "vv", kb: "kb", kbWide: "kbwide", tabs: "tabs", rowMenu: "rowmenu" };
/** Smaller viewport losses are browser chrome or rounding, not a keyboard. */
const KEYBOARD_MIN = 120;

function isAppleTouch(win) {
  const nav = win.navigator;
  return /iPhone|iPad|iPod/u.test(nav.userAgent) || (nav.platform === "MacIntel" && nav.maxTouchPoints > 1);
}

// Workspace and section menus are portaled to body. Keep the host's menu
// items and selection handlers, adding only the phone sheet's navigation.
function rowMenuPresentation(api, doc) {
  let current;
  const clear = () => {
    if (!current) return;
    const { menu, header } = current;
    current = null;
    header.dispose();
    api.dom.unmark(menu, "row-menu");
  };
  const sync = (phone) => {
    const menu = phone && doc.querySelector('body > [role="menu"][class*="_portal"]');
    if (menu && current?.menu === menu) return;
    clear();
    if (!menu) return;
    const trigger = doc.querySelector('[data-phone-drawer][data-open] :is([data-row-key^="workspace:"], [data-row-key^="section:"]) button[aria-haspopup="menu"][aria-expanded="true"]');
    if (!trigger) return;
    const header = api.dom.mount(menu, "prepend");
    if (!header) return;
    const zh = (doc.documentElement.lang || navigator.language).toLowerCase().startsWith("zh");
    const close = () => {
      if (trigger.isConnected && trigger.getAttribute("aria-expanded") === "true") {
        trigger.click();
        trigger.focus({ preventScroll: true });
      }
    };
    const title = doc.createElement("h2");
    const row = trigger.closest("[data-row-key]");
    title.textContent = row.querySelector('[class*="_titleText"], [class*="_title"], [class*="_label"]')?.textContent.trim()
      || trigger.getAttribute("aria-label");
    const back = doc.createElement("button");
    back.type = "button";
    back.setAttribute("aria-label", zh ? "返回" : "Back");
    back.addEventListener("click", close);
    header.container.className = "igm-row-menu-header";
    header.container.append(back, title);
    api.dom.mark(menu, "row-menu");
    current = { menu, header };
  };
  return { sync, clear };
}

// Pop-up menus grow out of the control that opened them. The host positions
// the menu; this works out where the trigger's center falls on the menu's
// box (clamped to its edges) and hands that point to the stylesheet as the
// transform origin. Runs once per opened menu (one layout read).
function markMenuOrigin(api, doc, menu, pressed, setOrigin) {
  // Not every opener declares aria-haspopup; the control just pressed is the
  // next best guess.
  const trigger = (menu.id && doc.querySelector(`[aria-controls="${CSS.escape(menu.id)}"]`))
    || [...doc.querySelectorAll('[aria-haspopup][aria-expanded="true"]')].at(-1)
    || (pressed?.isConnected && !menu.contains(pressed) ? pressed : null);
  if (!trigger) return;
  const t = trigger.getBoundingClientRect();
  // Mid-grow the menu is scaled; offsets from its (unscaled) offset parent
  // give the box it settles into.
  const parent = menu.offsetParent?.getBoundingClientRect() ?? { left: 0, top: 0 };
  const m = menu.offsetWidth
    ? { left: parent.left + menu.offsetLeft, top: parent.top + menu.offsetTop, width: menu.offsetWidth, height: menu.offsetHeight }
    : menu.getBoundingClientRect();
  if (!m.width) return;
  const clamp = (v, max) => Math.round(Math.min(max, Math.max(0, v)));
  setOrigin(menu, clamp(t.left + t.width / 2 - m.left, m.width), clamp(t.top + t.height / 2 - m.top, m.height));
}

// Pull a sheet down to dismiss it, like a UIKit sheet: the grabber, the
// header, or a list already scrolled to its top follows the finger 1:1; on
// release the sheet projects the flick's momentum and either springs back or
// slides off and closes through the host's own Escape handling. Motion runs
// through Web Animations, so native elements' `style` is never written.
// The non-passive touchmove listener sits only on the sheets themselves, so
// every other scroller keeps scrolling on the compositor.
const SPRING_BACK = { response: 0.3, damping: 0.8 };
const SPRING_AWAY = { response: 0.28, damping: 1 };
const project = (v) => (v * 0.998) / (1 - 0.998); // v in px/ms → px (Apple's decay)
const rubberband = (x, d, c = 0.55) => (x * d * c) / (d + c * Math.abs(x));

/**
 * Velocity (px/ms) over the last ~100ms of [time, position] samples. A finger
 * that stopped before lifting has no velocity left, however fast it came in.
 */
function velocity(samples, now) {
  const a = samples[0];
  const b = samples.at(-1);
  if (!a || !b || b[0] <= a[0] || now - b[0] > 60) return 0;
  return (b[1] - a[1]) / (b[0] - a[0]);
}
function sample(samples, time, pos) {
  samples.push([time, pos]);
  while (samples.length > 2 && time - samples[0][0] > 100) samples.shift();
}

/**
 * A damped spring from `from` to `to`, starting at velocity `v` (px/ms),
 * stepped on animation frames. `frame(x)` paints; `stop(x)` may end early;
 * `end()` runs once at rest. Returns a cancel function.
 */
function runSpring(win, { from, to, v, response, damping, frame, stop, end }) {
  const k = (2 * Math.PI / response) ** 2;
  const c = (4 * Math.PI * damping) / response;
  let x = from - to;
  let vel = v * 1000;
  let last = win.performance.now();
  let raf = win.requestAnimationFrame(function step(now) {
    let dt = Math.min(0.064, (now - last) / 1000);
    last = now;
    while (dt > 0) {
      const h = Math.min(dt, 1 / 240);
      vel += (-k * x - c * vel) * h;
      x += vel * h;
      dt -= h;
    }
    if (stop?.(to + x) || (Math.abs(x) < 0.5 && Math.abs(vel) < 20)) {
      raf = 0;
      frame(stop?.(to + x) ? to + x : to);
      end();
      return;
    }
    frame(to + x);
    raf = win.requestAnimationFrame(step);
  });
  return () => { if (raf) win.cancelAnimationFrame(raf); raf = 0; };
}

/** Offsets held on native elements through Web Animations, never `style`. */
function holder() {
  const holds = new Map();
  return {
    paint(el, keyframe, options) {
      // A sheet removed mid-gesture never ends its touch; drop its hold.
      for (const [node, held] of holds) if (!node.isConnected) { held.cancel(); holds.delete(node); }
      let a = holds.get(el);
      if (!a || a.playState === "idle") {
        a = el.animate(keyframe, { duration: 0, fill: "forwards", ...options });
        holds.set(el, a);
      } else a.effect.setKeyframes(keyframe);
    },
    release(el) { holds.get(el)?.cancel(); holds.delete(el); },
    releaseAll() { for (const a of holds.values()) a.cancel(); holds.clear(); },
  };
}

/** Where a drag must never start: text entry and sliders keep their touches. */
const NO_DRAG = 'input, textarea, select, [role="slider"], [contenteditable=""], [contenteditable="true"]';
const SHEET_SLOP = 3;

function sheetDrag(doc, win, signal, isPhone) {
  const reduce = win.matchMedia("(prefers-reduced-motion: reduce)");
  const armed = new WeakSet();
  const { paint, release, releaseAll } = holder();
  const timers = new Set();
  let g = null; // the touch being tracked
  let settling = null; // the sheet whose spring is still running

  function sheetAt(target) {
    if (!isPhone() || target.closest?.(NO_DRAG)) return null;
    const settings = target.closest?.('[data-shortcut-modal="settings"]');
    if (settings) return { el: settings, scrim: settings.parentElement?.querySelector(':scope > [aria-hidden="true"]') };
    const row = target.closest?.("body > [data-cx-ext-mobile-ux-row-menu]");
    if (row) return { el: row, scrim: doc.body, pseudo: "::after" };
    const view = target.closest?.("[data-phone-drawer] [data-phone-sidebar-view]");
    // Only a single-level sheet; a pushed level goes back with its own button.
    const sibling = (el) => el?.hasAttribute?.("data-phone-sidebar-view");
    if (view && !sibling(view.previousElementSibling) && !sibling(view.nextElementSibling)) return { el: view };
    return null;
  }

  // The list under the finger, if it can still scroll up.
  function scrollerAbove(target, sheet) {
    for (let el = target; el && el !== sheet; el = el.parentElement) {
      if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(win.getComputedStyle(el).overflowY)) return el;
    }
    return null;
  }

  function setOffset(s, y) {
    s.y = y;
    paint(s.el, { transform: `translate3d(0, ${y}px, 0)` });
    if (s.scrim) paint(s.scrim, { opacity: String(Math.max(0, 1 - y / s.h)) }, s.pseudo && { pseudoElement: s.pseudo });
  }
  // Another sheet may already be using the same scrim (the row menus share body::after).
  const scrimBusy = (scrim) => (g?.el.isConnected && g.scrim === scrim) || (settling?.el.isConnected && settling.scrim === scrim);

  function finish(s, dismiss) {
    if (settling === s) settling = null;
    if (!dismiss) {
      release(s.el);
      if (s.scrim && !scrimBusy(s.scrim)) release(s.scrim);
      return;
    }
    // Close through the host so focus, history and state stay its own. Only
    // focus inside the sheet may receive it; anything behind it must not.
    const active = doc.activeElement;
    const target = active && s.el.contains(active) ? active : s.el;
    target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true, cancelable: true }));
    // If something kept the sheet open, bring it back.
    const id = win.setTimeout(() => {
      timers.delete(id);
      if (signal.aborted) return;
      if (s.scrim && !scrimBusy(s.scrim)) release(s.scrim);
      // Unless the finger has already caught it again.
      if (s.el.isConnected) { if (g?.el !== s.el) spring(s, 0, 0, false); }
      else release(s.el);
    }, 400);
    timers.add(id);
  }

  // Damped spring from the current offset and the finger's velocity (px/ms).
  function spring(s, to, v, dismiss) {
    if (reduce.matches) { setOffset(s, to); finish(s, dismiss); return; }
    settling = s;
    s.cancel = runSpring(win, {
      from: s.y, to, v, ...(dismiss ? SPRING_AWAY : SPRING_BACK),
      frame: (y) => { if (!signal.aborted) setOffset(s, y); },
      // Leaving: done once it is out of sight, no need to settle exactly.
      stop: dismiss ? (y) => y >= s.h : null,
      end: () => finish(s, dismiss),
    });
  }

  // A second finger anywhere ends the drag where it is: back to rest.
  function onAnyStart(e) {
    if (e.touches.length === 1 || !g) return;
    const s = g;
    g = null;
    if (s.dragging) spring(s, 0, 0, false);
  }
  doc.addEventListener("touchstart", onAnyStart, { capture: true, passive: true, signal });

  function onStart(e) {
    if (e.touches.length !== 1) return;
    g = null;
    const el = e.target instanceof Element ? e.target : e.target?.parentElement;
    if (!el) return;
    const sheet = sheetAt(el);
    if (!sheet) return;
    const t = e.touches[0];
    const caught = settling && settling.el === sheet.el ? settling : null;
    if (caught) {
      // Grabbed mid-flight: carry on from where it is on screen.
      caught.cancel?.();
      settling = null;
    }
    g = {
      ...sheet,
      id: t.identifier,
      x0: t.clientX,
      y0: t.clientY,
      base: caught ? caught.y : 0,
      y: caught ? caught.y : 0,
      h: sheet.el.getBoundingClientRect().height || win.innerHeight,
      // The header and grabber always move the sheet, even over a scrolled list.
      scroller: el.closest('[class*="_header"], [class*="_grabber"], .igm-row-menu-header') ? null : scrollerAbove(el, sheet.el),
      dragging: Boolean(caught),
      samples: [],
    };
  }

  function onMove(e) {
    if (!g) return;
    const t = [...e.changedTouches].find((x) => x.identifier === g.id);
    if (!t) return;
    const dx = t.clientX - g.x0;
    const dy = t.clientY - g.y0;
    if (!g.dragging) {
      if (Math.hypot(dx, dy) < SHEET_SLOP) return;
      // Decide early, while iOS still lets the move be cancelled; once the
      // browser has started its own scroll, leave the gesture to it.
      if (!e.cancelable || Math.abs(dx) > Math.abs(dy) || dy <= 0 || (g.scroller && g.scroller.scrollTop > 0)) { g = null; return; }
      g.dragging = true;
      g.y0 = t.clientY;
    }
    if (e.cancelable) e.preventDefault();
    e.stopPropagation(); // keep the drawer's own swipe out of it
    const raw = g.base + (t.clientY - g.y0);
    setOffset(g, raw >= 0 ? raw : -rubberband(-raw, g.h));
    sample(g.samples, e.timeStamp || win.performance.now(), t.clientY);
  }

  function onEnd(e) {
    const s = g;
    if (!s?.dragging) { if (!e.touches?.length) g = null; return; }
    if (e.type !== "touchcancel" && [...e.changedTouches].every((x) => x.identifier !== s.id)) return;
    g = null;
    const v = velocity(s.samples, e.timeStamp || win.performance.now());
    const dismiss = e.type !== "touchcancel" && s.y + project(v) > s.h * 0.5 && s.y > 8;
    spring(s, dismiss ? s.h : 0, v, dismiss);
  }

  return {
    // Called whenever a sheet host may have appeared.
    arm(el) {
      if (!el || armed.has(el)) return;
      armed.add(el);
      el.addEventListener("touchstart", onStart, { passive: true, signal });
      el.addEventListener("touchmove", onMove, { passive: false, signal });
      el.addEventListener("touchend", onEnd, { passive: true, signal });
      el.addEventListener("touchcancel", onEnd, { passive: true, signal });
    },
    dispose() {
      settling?.cancel?.();
      settling = null;
      g = null;
      for (const id of timers) win.clearTimeout(id);
      timers.clear();
      releaseAll();
    },
  };
}

// Swipe the open sidebar away from anywhere on it, not only from the strip
// of backdrop beside it. The drawer follows the finger (added on top of the
// host's own offset), the backdrop fades with it, and on release the flick is
// projected: it springs back, or slides off and the host's backdrop button
// closes it. Lists keep scrolling vertically; the host's own drag edge,
// horizontal scrollers, controls, sheets and a long press (the host's
// drag-to-reorder) are left alone.
const DRAWER_SLOP = 10;
const LONG_PRESS = 300;

function drawerSwipe(doc, win, signal, isPhone) {
  const reduce = win.matchMedia("(prefers-reduced-motion: reduce)");
  const { paint, release, releaseAll } = holder();
  const armed = new WeakSet();
  let g = null;
  let springing = null; // { s, cancel } while springing back or out
  let closing = null; // dispose of the hold kept while the host closes
  let swallowUntil = 0; // a swipe must not also tap what it started on

  const backdropOf = (drawer) => drawer.parentElement?.querySelector(':scope > button[class*="_phoneBackdrop"]');
  function blocked(target, drawer) {
    // A session sheet over the drawer (and the scrim around it) is its own layer.
    if (drawer.querySelector("[data-phone-sidebar-view]")) return true;
    if (target.closest(`[data-phone-drawer-edge], .rt-list, ${NO_DRAG}`)) return true;
    for (let el = target; el && el !== drawer; el = el.parentElement) {
      if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(win.getComputedStyle(el).overflowX)) return true;
    }
    return false;
  }
  function setX(s, x) {
    s.x = x;
    paint(s.drawer, { transform: `translate3d(${x}px, 0, 0)` }, { composite: "add" });
    if (s.backdrop) paint(s.backdrop, { opacity: String(Math.max(0, 1 + x / s.w)) });
  }
  const letGoOf = (s) => { release(s.drawer); if (s.backdrop) release(s.backdrop); };

  // After the host's backdrop button is pressed, the host runs its own close
  // motion under our hold. Let go once it has dropped data-open, or as soon
  // as the drawer starts coming back (reopened mid-close), or after 2s.
  function holdWhileClosing(s) {
    const inlineX = () => Number(/translate3d\((-?[\d.eE+-]+)px/.exec(s.drawer.getAttribute("style") || "")?.[1] ?? 0);
    if (!s.drawer.hasAttribute("data-open")) { letGoOf(s); return; }
    let lowest = inlineX();
    let timer = 0;
    const watch = new MutationObserver(() => {
      const x = inlineX();
      if (!s.drawer.hasAttribute("data-open") || x > lowest + 1) { dispose(); return; }
      lowest = Math.min(lowest, x);
    });
    const dispose = () => {
      watch.disconnect();
      win.clearTimeout(timer);
      if (closing === dispose) closing = null;
      letGoOf(s);
    };
    watch.observe(s.drawer, { attributes: true, attributeFilter: ["data-open", "style"] });
    timer = win.setTimeout(dispose, 2000);
    closing = dispose;
    s.backdrop?.click();
  }

  function settle(s, close, v) {
    const done = () => {
      springing = null;
      if (close) holdWhileClosing(s);
      else letGoOf(s);
    };
    if (reduce.matches) { setX(s, close ? -s.w : 0); done(); return; }
    springing = {
      s,
      cancel: runSpring(win, {
        from: s.x, to: close ? -s.w : 0, v, ...(close ? SPRING_AWAY : SPRING_BACK),
        frame: (x) => { if (!signal.aborted) setX(s, x); },
        stop: close ? (x) => x <= -s.w : null,
        end: done,
      }),
    };
  }

  // A second finger anywhere (the scrim beside the drawer included) ends the
  // drag at rest.
  function onAnyStart(e) {
    if (e.touches.length === 1 || !g) return;
    const s = g;
    g = null;
    if (s.dragging) { swallowUntil = win.performance.now() + 400; settle(s, false, 0); }
  }
  doc.addEventListener("touchstart", onAnyStart, { capture: true, passive: true, signal });

  function onStart(e) {
    if (e.touches.length !== 1) return;
    g = null;
    // A fresh touch is its own tap; only the swipe's own click is swallowed.
    swallowUntil = 0;
    const drawer = e.currentTarget;
    const el = e.target instanceof Element ? e.target : e.target?.parentElement;
    if (!el || !isPhone() || !drawer.hasAttribute("data-open") || closing || blocked(el, drawer)) return;
    const t = e.touches[0];
    // Caught while springing back: carry on from where it is.
    const caught = springing && springing.s.drawer === drawer ? springing.s : null;
    if (caught) { springing.cancel(); springing = null; }
    g = {
      drawer,
      backdrop: backdropOf(drawer),
      id: t.identifier,
      x0: t.clientX,
      y0: t.clientY,
      t0: e.timeStamp,
      base: caught ? caught.x : 0,
      x: caught ? caught.x : 0,
      w: drawer.getBoundingClientRect().width || 320,
      dragging: Boolean(caught),
      samples: [],
    };
  }
  function onMove(e) {
    if (!g) return;
    const t = [...e.changedTouches].find((x) => x.identifier === g.id);
    if (!t) return;
    const dx = t.clientX - g.x0;
    const dy = t.clientY - g.y0;
    if (!g.dragging) {
      if (Math.hypot(dx, dy) < DRAWER_SLOP) return;
      if (!e.cancelable || dx >= 0 || Math.abs(dx) < Math.abs(dy) * 1.2 || e.timeStamp - g.t0 > LONG_PRESS) { g = null; return; }
      g.dragging = true;
      g.x0 = t.clientX;
    }
    if (e.cancelable) e.preventDefault();
    e.stopPropagation();
    const raw = g.base + (t.clientX - g.x0);
    setX(g, raw <= 0 ? Math.max(raw, -g.w) : rubberband(raw, g.w));
    sample(g.samples, e.timeStamp || win.performance.now(), t.clientX);
  }
  function onEnd(e) {
    const s = g;
    if (!s?.dragging) { if (!e.touches?.length) g = null; return; }
    if (e.type !== "touchcancel" && [...e.changedTouches].every((x) => x.identifier !== s.id)) return;
    g = null;
    // WebKit sends no click after a cancelled move, so this must expire.
    swallowUntil = win.performance.now() + 400;
    const v = velocity(s.samples, e.timeStamp || win.performance.now());
    const close = e.type !== "touchcancel" && s.x + project(v) < -s.w / 2;
    settle(s, close, v);
  }
  function onClick(e) {
    if (win.performance.now() > swallowUntil) return;
    swallowUntil = 0;
    e.preventDefault();
    e.stopPropagation();
  }

  return {
    arm(drawer) {
      if (!drawer || armed.has(drawer)) return;
      armed.add(drawer);
      drawer.addEventListener("touchstart", onStart, { passive: true, signal });
      drawer.addEventListener("touchmove", onMove, { passive: false, signal });
      drawer.addEventListener("touchend", onEnd, { passive: true, signal });
      drawer.addEventListener("touchcancel", onEnd, { passive: true, signal });
      drawer.addEventListener("click", onClick, { capture: true, signal });
    },
    dispose() {
      springing?.cancel();
      springing = null;
      closing?.();
      g = null;
      releaseAll();
    },
  };
}

export function activate(api) {
  const doc = document;
  const win = doc.defaultView;
  const root = doc.documentElement;
  const vv = win.visualViewport;
  const ios = isAppleTouch(win);
  const standalone = ios && (win.navigator.standalone === true || win.matchMedia("(display-mode: standalone)").matches);
  const coarse = win.matchMedia("(pointer: coarse)");
  const signal = api.signal;
  const rowMenus = rowMenuPresentation(api, doc);
  let hiddenReturnFooter = null;
  function syncReturnFooter(frame) {
    const footer = frame?.querySelector('[data-phone-sidebar-view] > :has(> button[class*="_footerBack"])');
    if (footer === hiddenReturnFooter) return;
    if (hiddenReturnFooter) hiddenReturnFooter.hidden = false;
    hiddenReturnFooter = footer && !footer.hidden ? footer : null;
    if (hiddenReturnFooter) hiddenReturnFooter.hidden = true;
  }

  const marks = new Set();
  const setMark = (name, on) => {
    if (signal.aborted || on === marks.has(name)) return;
    if (on) { api.dom.mark(root, name); marks.add(name); }
    else { api.dom.unmark(root, name); marks.delete(name); }
  };

  const sheets = sheetDrag(doc, win, signal, () => marks.has(MARK.on));
  const drawers = drawerSwipe(doc, win, signal, () => marks.has(MARK.on));
  const armSheet = sheets.arm;
  const armDrawer = drawers.arm;

  // Variables live in an owned <style> so nothing native is restyled inline.
  const slot = api.dom.mount(doc.body);
  const vars = doc.createElement("style");
  vars.dataset.mobileUx = "vars";
  slot?.container.append(vars);
  let lastVars = "";
  // The newest menu's grow origin, in its own owned rule.
  const origin = doc.createElement("style");
  origin.dataset.mobileUx = "menu-origin";
  slot?.container.append(origin);
  let originMenu = null;
  const clearOrigin = () => {
    if (originMenu?.isConnected) api.dom.unmark(originMenu, "origin");
    originMenu = null;
    origin.textContent = "";
  };
  const setOrigin = (menu, x, y) => {
    if (originMenu && originMenu !== menu) api.dom.unmark(originMenu, "origin");
    originMenu = menu;
    api.dom.mark(menu, "origin");
    origin.textContent = `[data-menu-material][data-cx-ext-mobile-ux-origin]{--igm-origin-x:${x}px;--igm-origin-y:${y}px}`;
  };
  const writeVars = (text) => { if (text !== lastVars) { lastVars = text; vars.textContent = text; } };

  // Tallest 1x visual viewport per screen orientation: the "no keyboard"
  // reference. Keyed by the screen, not the viewport aspect, because Android's
  // resizes-content makes a portrait viewport wider than tall while typing.
  // It only ever grows, so a sample taken with the keyboard up cannot stick.
  const baseline = { portrait: 0, landscape: 0 };
  const orientation = () => {
    const type = win.screen.orientation?.type;
    if (type) return type.startsWith("landscape") ? "landscape" : "portrait";
    return win.screen.width > win.screen.height ? "landscape" : "portrait";
  };
  let keyboard = false;
  let frozen = null; // last geometry while pinch-zoomed
  let settle = 0; // pending post-keyboard scroll reset
  let rotating = 0; // baseline writes pause while a rotation settles

  const timers = new Set();
  const later = (fn, ms) => {
    const id = win.setTimeout(() => { timers.delete(id); if (!signal.aborted) fn(); }, ms);
    timers.add(id);
    return id;
  };

  let frame = null;
  const frameWatch = new MutationObserver(schedule);
  function findFrame() {
    if (frame?.isConnected) return frame;
    frameWatch.disconnect();
    frame = doc.querySelector('[data-cx-region="app"]');
    if (frame) frameWatch.observe(frame, { attributes: true, attributeFilter: ["data-phone"] });
    return frame;
  }

  let pending = 0;
  function schedule() {
    if (pending || signal.aborted) return;
    pending = win.requestAnimationFrame(() => { pending = 0; update(); });
  }

  function update() {
    if (signal.aborted) return;
    const f = findFrame();
    // A narrow desktop window also takes the phone posture; only touch phones get the restyle.
    const phone = Boolean(f?.hasAttribute("data-phone")) && coarse.matches;
    const phoneChanged = phone !== marks.has(MARK.on);
    setMark(MARK.on, phone);
    if (phoneChanged) {
      syncMenus();
      syncSettings();
    }
    syncReturnFooter(phone ? f : null);
    if (phone) {
      const drawer = f.querySelector("[data-phone-drawer]");
      armSheet(drawer);
      armDrawer(drawer);
      // Form pages (Move to project, Rename) close the sheet from their leading
      // button, which the stylesheet draws as an xmark; name it to match.
      for (const back of drawer?.querySelectorAll('[data-phone-sidebar-view]:not(:has([class*="_phoneDetails"])):not([data-phone-sidebar-view] ~ [data-phone-sidebar-view]) [class*="_header"] > button[class*="_back"]') ?? []) {
        const label = (root.lang || win.navigator.language || "").toLowerCase().startsWith("zh") ? "关闭" : "Close";
        if (back.getAttribute("aria-label") !== label) back.setAttribute("aria-label", label);
      }
    }
    setMark(MARK.ios, phone && ios);
    // An iPhone turned sideways is wider than the host's phone breakpoint, so
    // the restyle steps aside, but the keyboard still pans the page and covers
    // the composer. Keep the page pinned to the visual viewport there too.
    const pin = ios && (phone || (Boolean(f) && coarse.matches && Math.min(win.screen.width, win.screen.height) < 600));
    setMark(MARK.vv, pin);
    if (!phone) {
      setMark(MARK.kb, false);
      setMark(MARK.tabs, false);
    }
    if (!phone && !pin) {
      setMark(MARK.kbWide, false);
      writeVars("");
      keyboard = false;
      return;
    }

    // Codex Tabs and CodexHost's own shortcut row list the same threads. When
    // the user has installed Codex Tabs, it floats under the header and the
    // host row steps aside; otherwise the host row shows as usual.
    // The title's up/down arrow toggles CodexHost's own shortcut row. With
    // Codex Tabs installed, that arrow controls the Codex Tabs row instead:
    // the host row's presence is the switch, Codex Tabs is what shows.
    if (phone) {
      const conv = f.querySelector('[data-cx-region="conversation"]');
      const tabs = conv?.querySelector("#ruoyu-chat-tabs");
      const ownRow = conv?.querySelector('[data-slot="conversation.header.shortcuts"] nav');
      const active = conv?.getAttribute("data-phase") === "active";
      setMark(MARK.tabs, Boolean(tabs && !tabs.hidden && (!active || ownRow)));
    }

    let height, top;
    const zoomed = vv && Math.abs(vv.scale - 1) > 0.01;
    if (zoomed) {
      // Pinch zoom also shrinks the visual viewport. Hold the last 1x layout.
      if (!frozen) return;
      ({ height, top } = frozen);
    } else {
      height = vv ? vv.height : win.innerHeight;
      top = ios && vv ? vv.offsetTop : 0;
      frozen = { height, top };
      const o = orientation();
      // With no baseline yet and the editor focused, this sample may already
      // be keyboard-shortened. iOS keeps the layout viewport full height, so
      // that is a safe stand-in; elsewhere wait for an unfocused sample.
      if (!baseline[o] && ios) baseline[o] = win.innerHeight;
      const typing = doc.activeElement?.matches?.('input, textarea, [contenteditable=""], [contenteditable="true"]');
      if (!rotating && height > baseline[o] && (baseline[o] || !typing)) baseline[o] = height;
    }
    const base = baseline[orientation()];
    const lost = base ? Math.max(0, base - height) : 0;
    const open = lost > KEYBOARD_MIN;
    if (keyboard && !open && ios) {
      // iOS can leave the pinned page panned after the keyboard closes. Reset
      // once, only if it is still closed, unzoomed and in the same orientation.
      const o = orientation();
      if (settle) { win.clearTimeout(settle); timers.delete(settle); }
      settle = later(() => {
        settle = 0;
        const still = !keyboard && marks.has(MARK.vv) && orientation() === o && (!vv || Math.abs(vv.scale - 1) < 0.01);
        if (still && (win.scrollY || vv?.offsetTop)) win.scrollTo(0, 0);
      }, 80);
    }
    if (open && !keyboard && !phone) {
      // Outside the phone layout (iPhone sideways) the host does not dock the
      // composer, so the field can sit under the keyboard. Bring it into view
      // once, inside its own scroller.
      later(() => {
        // Only the new-chat layout; a conversation keeps its composer docked
        // at the bottom of the transcript, under a header it must not slide into.
        const field = doc.activeElement?.closest?.('[data-phase="hero"] [data-composer-card]');
        if (field && keyboard) field.scrollIntoView({ block: "nearest" });
      }, 60);
    }
    keyboard = open;
    setMark(MARK.kb, open && phone);
    setMark(MARK.kbWide, open && !phone);
    // With the keyboard closed, use the whole home-screen window even when
    // WebKit reports a shorter visual viewport after a keyboard transition.
    if (standalone && !open) {
      height = win.innerHeight;
      top = 0;
    }
    // Android resizes the layout for the keyboard itself; only iOS needs the pin.
    writeVars(pin ? `:root{--igm-vvh:${Math.round(height)}px;--igm-vvtop:${Math.round(top)}px}` : "");
  }

  // Watch only what changes the result: the frame's mount, the conversation
  // phase and the shortcut rows. Records are filtered so streaming text is free.
  const relevant = (node) => node.nodeType === 1 && (
    node.matches?.('[data-cx-region], [data-phone-sidebar-view], [data-slot^="conversation.header"], .rt-web-slot, #ruoyu-chat-tabs, nav')
    || node.querySelector?.('[data-cx-region="app"], [data-cx-region="conversation"]'));
  const treeWatch = new MutationObserver((records) => {
    if (pending) return;
    for (const r of records) {
      if (r.type === "attributes") { schedule(); return; }
      // Inside the transcript only a region (the composer dock) mounting
      // matters; streamed content is skipped without searching its subtree.
      if (r.target.closest?.("[data-conversation-scroll]")) {
        if ([...r.addedNodes, ...r.removedNodes].some((n) => n.matches?.("[data-cx-region]"))) { schedule(); return; }
        continue;
      }
      for (const n of r.addedNodes) if (relevant(n)) { schedule(); return; }
      for (const n of r.removedNodes) if (relevant(n)) { schedule(); return; }
    }
  });
  treeWatch.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-phase", "hidden"] });

  const opts = { signal, passive: true };
  // The two host menu implementations use different backdrops. Route a tap
  // through the visible sheet's own back button so nested views pop one level.
  function backdropBackButton(target) {
    if (!marks.has(MARK.on)) return null;
    if (target === doc.body) return doc.querySelector('body > [data-cx-ext-mobile-ux-row-menu] .igm-row-menu-header button');
    if (!target.matches?.('[data-phone-drawer] [class*="_phoneViews"]')) return null;
    const sheet = [...target.children].filter(el => el.hasAttribute("data-phone-sidebar-view")).at(-1);
    return sheet?.querySelector('[class*="_header"] > button') ?? null;
  }
  let backdropPress = null;
  doc.addEventListener("pointerdown", (event) => {
    backdropPress = null;
    const back = backdropBackButton(event.target);
    if (!back || !event.isPrimary || event.button !== 0) return;
    backdropPress = { back, x: event.clientX, y: event.clientY };
    event.stopPropagation(); // The host's portaled menu otherwise unmounts on press.
  }, { capture: true, signal });
  doc.addEventListener("pointercancel", () => { backdropPress = null; }, { capture: true, signal });
  doc.addEventListener("click", (event) => {
    const press = backdropPress;
    backdropPress = null;
    if (!press || backdropBackButton(event.target) !== press.back) return;
    event.preventDefault();
    event.stopPropagation();
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) <= 8) press.back.click();
  }, { capture: true, signal });
  win.addEventListener("resize", schedule, opts);
  const rotated = () => {
    frozen = null;
    if (rotating) { win.clearTimeout(rotating); timers.delete(rotating); }
    rotating = later(() => { rotating = 0; schedule(); }, 500);
  };
  win.addEventListener("orientationchange", rotated, opts);
  win.screen.orientation?.addEventListener("change", rotated, opts);
  win.addEventListener("pageshow", schedule, opts);
  vv?.addEventListener("resize", schedule, opts);
  vv?.addEventListener("scroll", schedule, opts);
  coarse.addEventListener("change", schedule, opts);
  // Keyboard geometry can land a beat after focus changes (WebKit 265578).
  // While the keyboard slides, iOS pans the visual viewport and then snaps
  // it back, often without a visualViewport scroll event; a page pinned to
  // the old offset shows a blank band until the next event. Follow the
  // viewport every frame for the length of the slide instead.
  let follow = 0;
  let followUntil = 0;
  let seen = "";
  const followFrame = () => {
    follow = 0;
    if (signal.aborted) return;
    const now = vv ? `${vv.offsetTop}|${vv.height}|${vv.scale}` : "";
    if (now !== seen) { seen = now; if (pending) { win.cancelAnimationFrame(pending); pending = 0; } update(); }
    if (win.performance.now() < followUntil) follow = win.requestAnimationFrame(followFrame);
  };
  const followKeyboard = () => {
    schedule();
    later(schedule, 350);
    if (!vv || !marks.has(MARK.vv)) return;
    followUntil = win.performance.now() + 900;
    if (!follow) follow = win.requestAnimationFrame(followFrame);
  };
  doc.addEventListener("focusin", followKeyboard, opts);
  doc.addEventListener("focusout", followKeyboard, opts);

  // Codex Tabs on a touch screen: its pointer handling selects a tab on press
  // and turns any 5px move into a drag-to-reorder, so swiping the tab row
  // switches threads and shuffles tabs instead of scrolling. While the phone
  // layout is on, touch presses on the row are kept from it: the row scrolls
  // natively, and a press released without moving opens the tab (through the
  // tab button's own keyboard-click path). Close buttons keep their click.
  let tap = null;
  const TAP_SLOP = 8;
  doc.addEventListener("pointerdown", (e) => {
    if (!marks.has(MARK.on) || e.pointerType === "mouse") return;
    const list = e.target.closest?.("#ruoyu-chat-tabs .rt-list");
    if (!list) return;
    e.stopImmediatePropagation();
    const item = e.target.closest(".rt-item");
    tap = item && !e.target.closest(".rt-close")
      ? { id: e.pointerId, x: e.clientX, y: e.clientY, open: item.querySelector(".rt-open") }
      : null;
  }, { capture: true, signal });
  doc.addEventListener("pointermove", (e) => {
    if (tap && e.pointerId === tap.id && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > TAP_SLOP) tap = null;
  }, { capture: true, passive: true, signal });
  doc.addEventListener("pointercancel", () => { tap = null; }, { capture: true, passive: true, signal });
  doc.addEventListener("pointerup", (e) => {
    if (!tap || e.pointerId !== tap.id) return;
    const open = tap.open;
    tap = null;
    if (open?.isConnected) open.click();
  }, { capture: true, signal });

  // Settings as a two-level iOS list. Level one is the section list (the
  // host's own section buttons, shown as grouped cells); tapping one lets the
  // host switch sections as usual and pushes level two, the section's
  // content, with a back button. Nothing is re-rendered: only a marker on the
  // dialog and an owned back button decide which level shows.
  const zh = () => (root.lang || win.navigator.language || "").toLowerCase().startsWith("zh");
  let settings = null;
  let backSlot = null;
  let selectedSection = null;
  const setLevel = (two) => {
    if (!settings) return;
    if (two) api.dom.mark(settings, "level2");
    else api.dom.unmark(settings, "level2");
  };
  function syncSettings() {
    const dlg = marks.has(MARK.on) ? doc.querySelector('[data-shortcut-modal="settings"]') : null;
    if (dlg === settings) return;
    backSlot?.dispose();
    backSlot = null;
    if (settings) { api.dom.unmark(settings, "level2"); api.dom.unmark(settings, "popped"); }
    selectedSection = null;
    settings = dlg;
    if (!dlg) return;
    armSheet(dlg);
    backSlot = api.dom.mount(dlg, "prepend");
    if (backSlot) {
      backSlot.container.className = "igm-settings-back";
      const b = doc.createElement("button");
      b.type = "button";
      b.textContent = zh() ? "返回设置" : "Back to Settings";
      b.setAttribute("aria-label", b.textContent);
      b.addEventListener("click", () => {
        // The section list slides back in only on the way back, never when
        // the sheet first rises (that sideways slide made the rise wander).
        api.dom.mark(dlg, "popped");
        later(() => { if (settings === dlg) api.dom.unmark(dlg, "popped"); }, 400);
        setLevel(false);
        const target = selectedSection?.isConnected ? selectedSection
          : dlg.querySelector('button[class*="_navCell"][aria-current="true"]');
        target?.focus({ preventScroll: true });
      });
      backSlot.container.append(b);
    }
    setLevel(false);
  }
  doc.addEventListener("click", (e) => {
    if (!marks.has(MARK.on)) return;
    // WebKit leaves a tapped button unfocused. Let the host capture the actual
    // opener when it mounts the sheet, including for keyboard dismissal.
    const trigger = e.target.closest?.('[data-phone-drawer][data-open] [data-row-key] button[aria-haspopup="menu"]');
    if (trigger?.getAttribute("aria-expanded") === "false") trigger.focus({ preventScroll: true });
    const section = e.target.closest?.('button[class*="_navCell"]');
    if (settings && section && settings.contains(section)) {
      selectedSection = section;
      setLevel(true);
      backSlot?.container.querySelector("button")?.focus({ preventScroll: true });
      settings.querySelector('[class*="_options"]')?.scrollTo?.(0, 0);
    }
  }, { capture: true, signal });
  // The system back gesture (CodexHost keeps a history sentinel for it) closes
  // the top overlay. Inside a navigation stack it should go back one level
  // instead: from a Settings section to the list, and from a stacked session
  // sheet to the one below it. Capture listeners on the
  // target run first, so the host never sees this one; the sentinel is put
  // back as the host would.
  const BACK_KEY = "__codexhostMobileBack";
  function stackBack() {
    if (!marks.has(MARK.on)) return null;
    // A menu or another dialog above takes Back first; the host closes it.
    const shown = (el) => !el.closest("[hidden], [inert]");
    if ([...doc.querySelectorAll('body > [data-menu-material], body > * > [data-menu-material], [role="listbox"]')].some(shown)) return null;
    const top = [...doc.querySelectorAll('[role="dialog"][aria-modal="true"]')].filter(shown).at(-1);
    if (settings?.isConnected) {
      if (top && top !== settings) return null;
      return settings.hasAttribute("data-cx-ext-mobile-ux-level2") ? backSlot?.container.querySelector("button") : null;
    }
    const views = doc.querySelectorAll("[data-phone-drawer][data-open] [data-phone-sidebar-view]");
    const last = views[views.length - 1];
    if (views.length < 2 || (top && !last.contains(top) && !top.contains(last))) return null;
    return last.querySelector('[class*="_header"] > button');
  }
  win.addEventListener("popstate", (e) => {
    if (e.state?.[BACK_KEY] !== "base") return;
    const back = stackBack();
    if (!back) return;
    e.stopImmediatePropagation();
    win.history.pushState({ ...e.state, [BACK_KEY]: "sentinel" }, "");
    back.click();
  }, { capture: true, signal });

  const seenMenus = new WeakSet();
  let lastPressed = null;
  doc.addEventListener("pointerdown", (e) => {
    lastPressed = e.target.closest?.('button, [role="button"]') ?? null;
  }, { capture: true, passive: true, signal });
  // Composer menus (the plus menu) mount inside the card, out of the body
  // watch's sight; look for one right after a composer button is used.
  doc.addEventListener("click", (e) => {
    if (!e.target.closest?.("[data-composer-card] button")) return;
    win.requestAnimationFrame(() => { if (!signal.aborted) syncMenus(); });
  }, { capture: true, passive: true, signal });
  function syncMenus() {
    const phone = marks.has(MARK.on);
    rowMenus.sync(phone);
    const rowMenu = phone && doc.querySelector("body > [data-cx-ext-mobile-ux-row-menu]");
    setMark(MARK.rowMenu, Boolean(rowMenu));
    if (rowMenu) armSheet(rowMenu);
    if (originMenu && !originMenu.isConnected) clearOrigin();
    if (!phone) return;
    for (const menu of doc.querySelectorAll("body > [data-menu-material], body > * > [data-menu-material], [data-composer-card] [data-trigger-menu][data-menu-material]")) {
      if (seenMenus.has(menu) || menu.hasAttribute("data-cx-ext-mobile-ux-row-menu")) continue;
      seenMenus.add(menu);
      // The host mounts a menu hidden at 0,0 and places it a frame later;
      // measure once it is placed (a few frames at most).
      const pressed = lastPressed;
      let tries = 4;
      const measure = () => {
        if (signal.aborted || !menu.isConnected) return;
        if (win.getComputedStyle(menu).visibility === "hidden" && --tries > 0) { win.requestAnimationFrame(measure); return; }
        markMenuOrigin(api, doc, menu, pressed, setOrigin);
      };
      measure();
    }
  }
  const settingsWatch = new MutationObserver(() => {
    syncSettings();
    syncMenus();
  });
  settingsWatch.observe(doc.body, { childList: true });

  update();
  syncSettings();

  // The host removes markers and the mount on deactivation; only our own
  // observers, frames and timers need releasing here.
  return () => {
    clearOrigin();
    rowMenus.clear();
    sheets.dispose();
    drawers.dispose();
    syncReturnFooter(null);
    if (pending) win.cancelAnimationFrame(pending);
    for (const id of timers) win.clearTimeout(id);
    timers.clear();
    frameWatch.disconnect();
    treeWatch.disconnect();
    settingsWatch.disconnect();
  };
}
