// Freedom Ferret: filters, search-in-page, "show more", sorting, and URL state for lists. No dependencies.
// Without JavaScript every item is simply shown.
(() => {
  const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch { /* private mode */ } } };
  const setUrl = (edit) => {
    const q = new URLSearchParams(location.search); edit(q); const qs = q.toString();
    try { history.replaceState(null, "", location.pathname + (qs ? "?" + qs : "") + location.hash); } catch { /* embedded viewers may refuse */ }
  };
  // Project map: hide pins with their cards, zoom to the chosen towns, and show a tapped project under the map.
  const map = document.getElementById("cmap");
  if (map) {
    const wrap = document.getElementById("mapwrap"), boxes = JSON.parse(map.dataset.boxes), sel = wrap.querySelector(".mapsel"), full = [0, 0, 1000, 740];
    const pick = (pin) => {
      map.querySelectorAll(".pin").forEach((p) => p.classList.toggle("on", p === pin)); sel.textContent = "";
      if (!pin) return;
      map.appendChild(pin);
      const c = document.getElementById(pin.dataset.for).cloneNode(true); c.removeAttribute("id"); const b = document.createElement("div"); b.className = c.className; b.style.cssText = c.style.cssText; b.append(...c.childNodes); sel.append(b);
      if (sel.getBoundingClientRect().bottom > innerHeight - 70) sel.scrollIntoView({ block: "end" });
    };
    const zoom = (v) => {
      map.setAttribute("viewBox", v.map((n) => Math.round(n)).join(" "));
      // Keep pins and labels the same size on screen at any zoom or screen width.
      const k = v[2] / (map.clientWidth || 1000); map.style.setProperty("--k", k.toFixed(3));
    };
    let view = full;
    wrap.addEventListener("ff:filtered", (e) => {
      map.querySelectorAll(".pin").forEach((p) => p.toggleAttribute("hidden", document.getElementById(p.dataset.for).hidden));
      const bs = e.detail.gov.map((g) => boxes[g]).filter(Boolean);
      view = full;
      if (bs.length && bs.length === e.detail.gov.length) {
        const x0 = Math.min(...bs.map((b) => b[0])), y0 = Math.min(...bs.map((b) => b[1])), x1 = Math.max(...bs.map((b) => b[2])), y1 = Math.max(...bs.map((b) => b[3]));
        const w = Math.max(x1 - x0, (y1 - y0) / 0.74) * 1.2, h = w * 0.74;
        view = [(x0 + x1 - w) / 2, (y0 + y1 - h) / 2, w, h];
      }
      const on = map.querySelector(".pin.on"); if (on && on.hasAttribute("hidden")) pick(null);
      zoom(view);
    });
    map.addEventListener("click", (e) => { const p = e.target.closest(".pin"); if (p) { e.preventDefault(); pick(p); } });
    // FF-18: nudge pins apart when they overlap on screen, so each one can be tapped. Pins move only on screen;
    // the card under the map and the agenda link stay tied to the real address. Runs again after zoom or resize.
    const spread = () => {
      const pins = [...map.querySelectorAll(".pin")].filter((q) => !q.hasAttribute("hidden"));
      const base = pins.map((q) => { if (!q._home) q._home = q.getAttribute("transform"); q.setAttribute("transform", q._home); const m = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(q._home); return { q, x: +m[1], y: +m[2], dx: 0, dy: 0 }; });
      const k = parseFloat(map.style.getPropertyValue("--k")) || 1, min = 27 * k;  // about 27 screen px between pin centres
      for (let it = 0; it < 60; it++) {
        let moved = false;
        for (let i = 0; i < base.length; i++) for (let j = i + 1; j < base.length; j++) {
          const a = base[i], b = base[j];
          let vx = (b.x + b.dx) - (a.x + a.dx), vy = (b.y + b.dy) - (a.y + a.dy), d = Math.hypot(vx, vy);
          if (d >= min) continue;
          if (d < 0.01) { vx = 1; vy = 0; d = 1; }
          const push = (min - d) / 2 / d; a.dx -= vx * push; a.dy -= vy * push; b.dx += vx * push; b.dy += vy * push; moved = true;
        }
        if (!moved) break;
      }
      base.forEach((o) => { if (Math.abs(o.dx) > 0.05 || Math.abs(o.dy) > 0.05) o.q.setAttribute("transform", `translate(${(o.x + o.dx).toFixed(1)} ${(o.y + o.dy).toFixed(1)})`); });
    };
    window.addEventListener("resize", () => { zoom(view); spread(); }); zoom(view); spread();
    wrap.addEventListener("ff:filtered", () => setTimeout(spread, 0));
  }
  document.querySelectorAll("[data-filterbar]").forEach((bar) => {
    const scope = document.querySelector(bar.dataset.scope || "main") || document;
    const state = {}, params = new URLSearchParams(location.search);
    const owned = new Set(); // filter keys this bar owns, so several bars on one page don't overwrite each other
    const remember = bar.dataset.remember; // remembers the chosen government on this device
    const box = bar.querySelector("input[data-find]");
    const chips = [...bar.querySelectorAll("button[data-group]")];
    chips.forEach((b) => {
      const g = b.dataset.group; owned.add(g);
      const saved = remember && g === "gov" && !params.has("gov") ? store.get(remember) : null;
      const vals = (params.get(g) || saved || "").split(",").filter(Boolean);
      if (vals.includes(b.dataset.value)) (state[g] ||= new Set()).add(b.dataset.value);
    });
    if (box && params.get("find")) box.value = params.get("find");
    const counter = bar.querySelector("[data-shown]"), more = bar.querySelector("details.fmore");
    const steps = new Map(); // list -> how many extra pages are open
    const text = new WeakMap();
    const textOf = (c) => { let t = text.get(c); if (t === undefined) { t = c.textContent.toLowerCase(); text.set(c, t); } return t; };
    const lists = [...scope.querySelectorAll("[data-limit]")].map((l) => {
      const btn = document.createElement("button"); btn.type = "button"; btn.className = "showmore"; btn.hidden = true;
      l.after(btn); btn.addEventListener("click", () => {
        const before = [...l.querySelectorAll("[data-card]")].filter((c) => !c.hidden).length;
        steps.set(l, (steps.get(l) || 0) + 1); apply();
        const next = [...l.querySelectorAll("[data-card]")].filter((c) => !c.hidden)[before], a = next && next.querySelector("a,summary");
        if (a) a.focus({ preventScroll: true });
      });
      return [l, btn];
    });
    const apply = () => {
      const words = box ? box.value.trim().toLowerCase().split(/\s+/).filter(Boolean) : [];
      let shown = 0, total = 0;
      scope.querySelectorAll("[data-card]").forEach((c) => {
        let ok = true;
        for (const g in state) {
          const s = state[g]; if (!s.size) continue;
          const attr = c.dataset[g]; if (attr === undefined) { ok = false; break; } // card has no value for this filter: no match
          if (!attr.split(" ").some((v) => s.has(v))) { ok = false; break; }
        }
        if (ok && words.length) { const t = textOf(c); ok = words.every((w) => t.includes(w)); }
        c.hidden = !ok; total++; if (ok) shown++;
      });
      lists.forEach(([l, btn]) => {
        const size = +l.dataset.limit, max = size * (1 + (steps.get(l) || 0));
        const hits = [...l.querySelectorAll("[data-card]")].filter((c) => !c.hidden);
        hits.slice(max).forEach((c) => { c.hidden = true; });
        const left = hits.length - max; btn.hidden = left <= 0;
        if (left > 0) btn.textContent = `Show ${Math.min(size, left)} more (${left} left)`;
        l.classList.toggle("nohits", !hits.length);
      });
      scope.querySelectorAll("[data-cardlist]").forEach((l) => {
        const any = [...l.querySelectorAll("[data-card]")].some((c) => !c.hidden);
        l.classList.toggle("isempty", !any);
        if (l.hasAttribute("data-hideempty")) l.hidden = !any;
      });
      scope.dispatchEvent(new CustomEvent("ff:filtered", { detail: { gov: state.gov ? [...state.gov] : [] } }));
      const active = words.length > 0 || Object.values(state).some((s) => s.size);
      if (counter) counter.textContent = active ? `${shown} of ${total} match` : `${total} items`;
      bar.classList.toggle("active", active);
      chips.forEach((b) => b.setAttribute("aria-pressed", state[b.dataset.group] && state[b.dataset.group].has(b.dataset.value) ? "true" : "false"));
      if (more) { const n = more.querySelectorAll("button[aria-pressed=true]").length, tag = more.querySelector("[data-n]"); if (tag) tag.textContent = n ? ` (${n} on)` : ""; }
      setUrl((q) => {
        [...owned].forEach((g) => { const s = state[g]; s && s.size ? q.set(g, [...s].join(",")) : q.delete(g); });
        if (box) box.value.trim() ? q.set("find", box.value.trim()) : q.delete("find");
      });
      const gov = state.gov ? [...state.gov].join(",") : "";
      if (remember) store.set(remember, gov);
      document.querySelectorAll("a[data-carry]").forEach((a) => { const u = new URL(a.href); gov ? u.searchParams.set("gov", gov) : u.searchParams.delete("gov"); a.href = u.href; });
    };
    const reset = () => { for (const g in state) state[g].clear(); if (box) box.value = ""; steps.clear(); apply(); };
    bar.addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b) return;
      if (b.hasAttribute("data-reset")) return reset();
      if (!b.dataset.group) return;
      const s = (state[b.dataset.group] ||= new Set()), v = b.dataset.value;
      s.has(v) ? s.delete(v) : s.add(v);
      steps.clear(); apply();
    });
    let t; if (box) box.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => { steps.clear(); apply(); }, 90); });
    scope.addEventListener("ff:sorted", () => { steps.clear(); apply(); });
    window.addEventListener("pageshow", (e) => { if (e.persisted) apply(); });
    if (more && more.querySelector("button[data-group]") && Object.keys(state).some((g) => more.querySelector(`button[data-group="${g}"]`))) more.open = true;
    apply();
    // A link to one item must show it even if it sits past the first page of results.
    const el = location.hash.length > 1 && document.getElementById(decodeURIComponent(location.hash.slice(1)));
    if (el && scope.contains(el) && el.matches("[data-card]") && el.hidden) { reset(); el.hidden = false; const p = el.closest("[data-hideempty]"); if (p) p.hidden = false; el.scrollIntoView(); }
  });
  document.querySelectorAll("select[data-sort]").forEach((sel) => {
    const box = document.querySelector(sel.dataset.sort); if (!box) return;
    const num = (v, fb) => (v !== undefined && v !== "" && Number.isFinite(+v) ? +v : fb);
    const recent = (d) => (d ? -Number(d.replaceAll("-", "")) : 0);
    const key = {
      default: (c) => [num(c.dataset.sevrank, 99), -(+c.dataset.amt || 0), num(c.dataset.idx, 1e9)],
      amt: (c) => [-(+c.dataset.amt || 0), num(c.dataset.sevrank, 99), num(c.dataset.idx, 1e9)],
      date: (c) => [recent(c.dataset.date), num(c.dataset.sevrank, 99), num(c.dataset.idx, 1e9)],
    };
    const cmp = (a, b) => { for (let i = 0; i < a.length; i++) { if (a[i] < b[i]) return -1; if (a[i] > b[i]) return 1; } return 0; };
    const p = new URLSearchParams(location.search); if (p.get("sort") && key[p.get("sort")]) sel.value = p.get("sort");
    const run = () => {
      const f = key[sel.value] || key.default, empty = box.querySelector(".emptymsg");
      [...box.querySelectorAll("[data-card]")].sort((a, b) => cmp(f(a), f(b))).forEach((c) => { if (empty && empty.parentNode === box) box.insertBefore(c, empty); else box.appendChild(c); });
      setUrl((q) => (sel.value === "default" ? q.delete("sort") : q.set("sort", sel.value)));
      box.dispatchEvent(new Event("ff:sorted", { bubbles: true }));
    };
    sel.addEventListener("change", run); run();
  });
  // Close the phone menu when tapping outside it or pressing Escape.
  // Looked up on each event, because the menu sits below this script in the page.
  const openMenu = () => document.querySelector("details.tabmore[open]");
  document.addEventListener("click", (e) => { const m = openMenu(); if (m && !m.contains(e.target)) m.open = false; });
  document.addEventListener("keydown", (e) => { const m = openMenu(); if (e.key === "Escape" && m) { m.open = false; m.querySelector("summary").focus(); } });
})();
