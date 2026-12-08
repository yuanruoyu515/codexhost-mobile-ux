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

const MARK = { on: "on", ios: "ios", kb: "kb", tabs: "tabs", rowMenu: "rowmenu" };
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
// the menu; this only records which side of the trigger it landed on and
// which third of the menu the trigger sits over, so the stylesheet can set
// the transform origin. Runs once per opened menu (one layout read).
function markMenuOrigin(api, doc, menu, pressed) {
  // Not every opener declares aria-haspopup; the control just pressed is the
  // next best guess.
  const trigger = (menu.id && doc.querySelector(`[aria-controls="${CSS.escape(menu.id)}"]`))
    || [...doc.querySelectorAll('[aria-haspopup][aria-expanded="true"]')].at(-1)
    || (pressed?.isConnected && !menu.contains(pressed) ? pressed : null);
  if (!trigger) return;
  const t = trigger.getBoundingClientRect();
  const m = menu.getBoundingClientRect();
  if (!m.width) return;
  if (m.top + m.height / 2 > t.top + t.height / 2) api.dom.mark(menu, "drop");
  const x = (t.left + t.width / 2 - m.left) / m.width;
  if (x < 0.34) api.dom.mark(menu, "start");
  else if (x > 0.66) api.dom.mark(menu, "end");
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

  // Variables live in an owned <style> so nothing native is restyled inline.
  const slot = api.dom.mount(doc.body);
  const vars = doc.createElement("style");
  vars.dataset.mobileUx = "vars";
  slot?.container.append(vars);
  let lastVars = "";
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
    setMark(MARK.ios, phone && ios);
    if (!phone) {
      setMark(MARK.kb, false);
      setMark(MARK.tabs, false);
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
    const conv = f.querySelector('[data-cx-region="conversation"]');
    const tabs = conv?.querySelector("#ruoyu-chat-tabs");
    const ownRow = conv?.querySelector('[data-slot="conversation.header.shortcuts"] nav');
    const active = conv?.getAttribute("data-phase") === "active";
    setMark(MARK.tabs, Boolean(tabs && !tabs.hidden && (!active || ownRow)));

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
        const still = !keyboard && marks.has(MARK.ios) && orientation() === o && (!vv || Math.abs(vv.scale - 1) < 0.01);
        if (still && (win.scrollY || vv?.offsetTop)) win.scrollTo(0, 0);
      }, 80);
    }
    keyboard = open;
    setMark(MARK.kb, open);
    // With the keyboard closed, use the whole home-screen window even when
    // WebKit reports a shorter visual viewport after a keyboard transition.
    if (standalone && !open) {
      height = win.innerHeight;
      top = 0;
    }
    writeVars(ios
      ? `:root{--igm-vvh:${Math.round(height)}px;--igm-vvtop:${Math.round(top)}px}`
      : "");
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
  doc.addEventListener("focusin", () => { schedule(); later(schedule, 350); }, opts);
  doc.addEventListener("focusout", () => { schedule(); later(schedule, 350); }, opts);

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
  const seenMenus = new WeakSet();
  let lastPressed = null;
  doc.addEventListener("pointerdown", (e) => {
    lastPressed = e.target.closest?.('button, [role="button"]') ?? null;
  }, { capture: true, passive: true, signal });
  function syncMenus() {
    const phone = marks.has(MARK.on);
    rowMenus.sync(phone);
    setMark(MARK.rowMenu, phone && Boolean(doc.querySelector("body > [data-cx-ext-mobile-ux-row-menu]")));
    if (!phone) return;
    for (const menu of doc.querySelectorAll("body > [data-menu-material], body > * > [data-menu-material]")) {
      if (seenMenus.has(menu) || menu.hasAttribute("data-cx-ext-mobile-ux-row-menu")) continue;
      seenMenus.add(menu);
      markMenuOrigin(api, doc, menu, lastPressed);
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
    rowMenus.clear();
    syncReturnFooter(null);
    if (pending) win.cancelAnimationFrame(pending);
    for (const id of timers) win.clearTimeout(id);
    timers.clear();
    frameWatch.disconnect();
    treeWatch.disconnect();
    settingsWatch.disconnect();
  };
}
