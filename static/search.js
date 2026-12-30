// Client-side search: Pagefind full-text index + precomputed watch-list category reports.
const ROOT = window.SITE_ROOT ?? "../";
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// Only relative URLs, fragments, and http(s) URLs are allowed as links (blocks javascript:, data:, etc.).
const safeUrl = (u) => {
  const s = String(u || "").trim();
  if (!s) return "#";
  if (/^(?:\/|\.\/|\.\.\/|#)/.test(s)) return esc(s);
  try {
    const p = new URL(s, location.href);
    return p.protocol === "http:" || p.protocol === "https:" ? esc(s) : "#";
  } catch { return "#"; }
};
// Pagefind excerpts are plain text with <mark> highlights: escape everything, then restore only <mark>/</mark>.
const sanitizeExcerpt = (html) =>
  esc(String(html || "")).replace(/&lt;(\/?mark)&gt;/gi, "<$1>");
const fmtDate = (s) => {
  if (!s) return "Date unknown";
  // Parse YYYY-MM-DD as a local date so the day never shifts by time zone.
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s).trim());
  const d = m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(s);
  if (Number.isNaN(d.getTime())) return String(s || "");
  if (m && (d.getFullYear() !== +m[1] || d.getMonth() !== +m[2] - 1 || d.getDate() !== +m[3])) return String(s);
  return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" });
};
const PAGE = 10, REPORT_PAGE = 150;
let meta, pagefind, state = { results: [], shown: 0, mode: null };
let searchGen = 0; // incremented on every new search/report/clear so stale async results are dropped
let debounceT;

async function init() {
  const need = ["q", "fgov", "fbody", "fcat", "ffrom", "fto", "sform", "clear", "results", "status"];
  const missing = need.filter((id) => !$(id));
  if (missing.length) { console.warn("Search page is missing elements: " + missing.join(", ")); return; }
  try {
    const r = await fetch(ROOT + "data/meta.json");
    if (!r.ok) throw new Error("HTTP " + r.status);
    meta = await r.json();
    if (!meta || !Array.isArray(meta.governments) || !Array.isArray(meta.categories) || !Array.isArray(meta.bodies)) throw new Error("unexpected format");
  } catch (e) {
    $("status").textContent = "Search data failed to load (" + (e && e.message ? e.message : e) + "). Reload the page to try again.";
    return;
  }
  for (const g of meta.governments) $("fgov").add(new Option(g, g));
  for (const c of meta.categories) $("fcat").add(new Option(`${c.name} (${c.count})`, c.name));
  fillBodies();
  const p = new URLSearchParams(location.search);
  $("q").value = p.get("q") || "";
  if (p.get("government")) { $("fgov").value = p.get("government"); fillBodies(); }
  if (p.get("body")) $("fbody").value = p.get("body");
  $("ffrom").value = p.get("from") || ""; $("fto").value = p.get("to") || "";
  if (p.get("cat")) $("fcat").value = p.get("cat");
  $("fgov").addEventListener("change", () => { fillBodies(); rerun(); });
  for (const id of ["fbody", "ffrom", "fto"]) $(id).addEventListener("change", rerun);
  // Changing the category while a category report is open switches the report. Choosing "Any" leaves the
  // report and searches with the other filters, or shows the category list if there is nothing to search.
  $("fcat").addEventListener("change", () => {
    if (state.mode !== "report") { state.mode = "search"; runSearch(); return; }
    const c = meta.categories.find((x) => x.name === $("fcat").value);
    if (c) { runReport(c.slug); return; }
    state.report = null;
    const hasQuery = $("q").value.trim() || $("fgov").value || $("fbody").value || $("ffrom").value || $("fto").value;
    if (hasQuery) { state.mode = "search"; runSearch(); return; }
    searchGen++;
    state.mode = null; state.results = []; state.shown = 0;
    document.querySelectorAll(".catbtn").forEach((b) => b.classList.remove("active"));
    $("results").innerHTML = "";
    $("status").textContent = "Choose a category below, or type a search.";
    setUrl();
  });
  $("sform").addEventListener("submit", (e) => { e.preventDefault(); state.mode = "search"; runSearch(); });
  $("clear").addEventListener("click", () => {
    clearTimeout(debounceT);
    searchGen++;
    for (const id of ["q", "ffrom", "fto"]) $(id).value = "";
    $("fgov").value = ""; fillBodies(); $("fcat").value = "";
    document.querySelectorAll(".catbtn").forEach((b) => b.classList.remove("active"));
    $("results").innerHTML = ""; $("status").textContent = "";
    state.mode = null; state.report = null; state.results = []; state.shown = 0;
    setUrl();
  });
  document.querySelectorAll(".catbtn").forEach((b) => b.addEventListener("click", () => runReport(b.dataset.cat)));
  $("q").addEventListener("input", () => { clearTimeout(debounceT); debounceT = setTimeout(() => { if (state.mode !== "report") { state.mode = "search"; runSearch(); } }, 300); });
  if (p.get("report")) runReport(p.get("report"));
  else if ($("q").value || p.get("government") || p.get("body") || p.get("cat") || p.get("from") || p.get("to")) { state.mode = "search"; runSearch(); }
}

function fillBodies() {
  const g = $("fgov").value, cur = $("fbody").value, sel = $("fbody");
  sel.length = 1;
  for (const [gov, body] of meta.bodies) if (!g || gov === g) sel.add(new Option(g ? body : `${body} (${gov.replace(/^(City|Town) of /, "")})`, body));
  if ([...sel.options].some((o) => o.value === cur)) sel.value = cur;
}

function rerun() { if (state.mode === "report") runReport(state.report); else if (state.mode === "search") runSearch(); else setUrl(); }

function datesInRange() {
  const f = $("ffrom").value, t = $("fto").value;
  if (!f && !t) return null;
  return meta.dates.filter((d) => (!f || d >= f) && (!t || d <= t));
}

function setUrl(extra = {}) {
  const p = new URLSearchParams();
  if ($("q").value) p.set("q", $("q").value);
  if ($("fgov").value) p.set("government", $("fgov").value);
  if ($("fbody").value) p.set("body", $("fbody").value);
  if ($("ffrom").value) p.set("from", $("ffrom").value);
  if ($("fto").value) p.set("to", $("fto").value);
  if ($("fcat").value) p.set("cat", $("fcat").value);
  for (const [k, v] of Object.entries(extra)) p.set(k, v);
  const qs = p.toString();
  history.replaceState(null, "", location.pathname + (qs ? "?" + qs : "") + location.hash);
}

async function loadPagefind() {
  if (pagefind) return pagefind;
  const pf = await import(ROOT + "pagefind/pagefind.js");
  await pf.options({ baseUrl: new URL(ROOT, location.href).pathname, excerptLength: 40 });
  pf.init();
  pagefind = pf;
  return pagefind;
}

async function runSearch() {
  const gen = ++searchGen;
  document.querySelectorAll(".catbtn").forEach((b) => b.classList.remove("active"));
  setUrl();
  const q = $("q").value.trim();
  const filters = {};
  if ($("fgov").value) filters.government = $("fgov").value;
  if ($("fbody").value) filters.body = $("fbody").value;
  if ($("fcat").value) filters.category = $("fcat").value;
  const dr = datesInRange();
  if (dr) { if (!dr.length) { show([], q); return; } filters.date = { any: dr }; }
  if (!q && !Object.keys(filters).length) { $("results").innerHTML = ""; $("status").textContent = ""; return; }
  $("status").textContent = "Searching\u2026";
  try {
    const pf = await loadPagefind();
    const res = await pf.debouncedSearch(q || null, { filters, sort: q ? undefined : { date: "desc" } }, 150);
    if (res === null || gen !== searchGen) return; // superseded
    show(res.results, q);
  } catch (e) { if (gen === searchGen) $("status").textContent = "Search index failed to load: " + e; }
}

function show(results, q) {
  state.results = results; state.shown = 0; state.q = q;
  $("results").innerHTML = "";
  $("status").textContent = results.length ? `${results.length} matching agenda section${results.length === 1 ? "" : "s"}${q ? ` for \u201c${q}\u201d` : ""}.` : "No matches. Try fewer words or wider filters.";
  more();
}

async function more() {
  const gen = searchGen;
  const box = $("results");
  const btn = box.querySelector(".morebtn");
  if (btn) { btn.disabled = true; btn.textContent = "Loading\u2026"; }
  const start = state.shown;
  const slice = state.results.slice(start, start + PAGE);
  let datas;
  try {
    datas = await Promise.all(slice.map((r) => r.data()));
  } catch (e) {
    if (gen !== searchGen) return;
    if (btn) {
      btn.disabled = false;
      btn.textContent = `Show more (${state.results.length - state.shown} left)`;
    } else if (state.results.length) {
      const b = document.createElement("button"); b.className = "morebtn secondary"; b.textContent = "Try again";
      b.onclick = more; box.appendChild(b);
    }
    $("status").textContent = "Could not load more results (" + (e && e.message ? e.message : e) + "). Try again.";
    return;
  }
  if (gen !== searchGen) return; // a newer search, report, or clear replaced these results
  btn?.remove();
  state.shown = start + slice.length;
  for (const d of datas) {
    const m = d.meta || {};
    const subs = (d.sub_results || []).filter((s) => s.excerpt).slice(0, 3);
    const quotes = (subs.length ? subs : [{ url: d.url, excerpt: d.excerpt }]).map((s) => `<li><blockquote>${sanitizeExcerpt(s.excerpt)}</blockquote><a href="${safeUrl(s.url)}">View in agenda text</a></li>`).join("");
    const el = document.createElement("article");
    el.className = "result";
    el.innerHTML = `<h3><a href="${safeUrl(d.url)}">${esc(m.title || d.url)}</a></h3>
      <p class="muted">${esc(m.government || "")}${m.doctitle ? " \u00b7 " + esc(m.doctitle) : ""}${m.source ? ` \u00b7 <a href="${safeUrl(m.source)}" rel="noopener">Official agenda</a>` : ""}</p>
      ${state.q ? `<ul class="quotes">${quotes}</ul>` : ""}`;
    box.appendChild(el);
  }
  if (state.shown < state.results.length) {
    const b = document.createElement("button"); b.className = "morebtn secondary"; b.textContent = `Show more (${state.results.length - state.shown} left)`;
    b.onclick = more; box.appendChild(b);
  }
}

// ---------------- category reports
const catCache = {};
async function runReport(slug) {
  if (!meta) return;
  const cat = meta.categories.find((c) => c.slug === slug);
  if (!cat) return;
  const gen = ++searchGen;
  state.mode = "report"; state.report = slug; $("fcat").value = cat.name;
  document.querySelectorAll(".catbtn").forEach((b) => b.classList.toggle("active", b.dataset.cat === slug));
  setUrl({ report: slug });
  $("status").textContent = "Loading report\u2026";
  let items;
  try {
    if (catCache[slug]) items = catCache[slug];
    else {
      const r = await fetch(ROOT + `data/categories/${encodeURIComponent(slug)}.json`);
      if (!r.ok) throw new Error("HTTP " + r.status);
      items = await r.json();
      if (!Array.isArray(items)) throw new Error("unexpected format");
      catCache[slug] = items;
    }
  } catch (e) {
    if (gen !== searchGen || state.report !== slug) return;
    $("results").innerHTML = "";
    $("status").textContent = "Could not load this report (" + (e && e.message ? e.message : e) + "). Click the category again to retry.";
    return;
  }
  if (gen !== searchGen || state.report !== slug) return;
  const g = $("fgov").value, b = $("fbody").value, f = $("ffrom").value, t = $("fto").value, q = $("q").value.trim().toLowerCase();
  const rows = items.filter((it) => {
    const d = meta.docs[it.d]; if (!d) return false;
    if (g && d.g !== g) return false; if (b && d.b !== b) return false;
    if (f && (!d.date || d.date < f)) return false; if (t && (!d.date || d.date > t)) return false;
    if (q && !(it.line + " " + it.b.join(" ") + " " + it.a.join(" ")).toLowerCase().includes(q)) return false;
    return true;
  });
  const byDoc = new Map();
  for (const it of rows) { if (!byDoc.has(it.d)) byDoc.set(it.d, []); byDoc.get(it.d).push(it); }
  const docs = [...byDoc.keys()].sort((a, c) => (meta.docs[c].date || "").localeCompare(meta.docs[a].date || "") || meta.docs[a].b.localeCompare(meta.docs[c].b));
  const termCounts = Object.create(null);
  for (const it of rows) for (const x of it.t) termCounts[x] = (termCounts[x] || 0) + 1;
  const tc = Object.entries(termCounts).sort((a, c) => c[1] - a[1]).map(([k, v]) => `<span class="tag">${esc(k)} ${v}</span>`).join(" ");
  const filt = [g, b, f && "from " + f, t && "to " + t, q && `containing \u201c${q}\u201d`].filter(Boolean).join(", ");
  $("status").textContent = `${rows.length} matching line${rows.length === 1 ? "" : "s"} in ${docs.length} document${docs.length === 1 ? "" : "s"}.`;
  const box = $("results");
  box.innerHTML = `<section class="catreport"><h2>Report: ${esc(cat.name)}</h2>
    <p class="muted">Every agenda line containing one of this category's watch-list terms${filt ? " (" + esc(filt) + ")" : ""}. A match means the term appears in the text; read the full item in the official document.</p>
    <details><summary>Terms in this category (${cat.terms.length})</summary><p class="terms">${esc(cat.terms.join(", "))}</p></details>
    ${tc ? `<p class="tagline">Matches by term: ${tc}</p>` : ""}<div id="repdocs"></div></section>`;
  let budget = 0; const out = $("repdocs");
  const renderDoc = (id) => {
    const d = meta.docs[id], list = byDoc.get(id);
    const el = document.createElement("article"); el.className = "repdoc";
    el.innerHTML = `<h3>${esc(d.b)} <span class="muted">\u00b7 ${esc(fmtDate(d.date))}</span></h3>
      <p class="muted">${esc(d.g)} \u00b7 ${esc(d.title)} \u00b7 <a href="${safeUrl(d.src)}" rel="noopener">Official agenda</a> \u00b7 ${list.length} line${list.length === 1 ? "" : "s"}</p>
      <ul class="quotes">${list.map((it) => `<li><blockquote>${it.b.map((l) => `<span class="ctx">${esc(l)}</span>`).join("")}<span class="hit">${hl(it.line, it.t)}</span>${it.a.map((l) => `<span class="ctx">${esc(l)}</span>`).join("")}</blockquote>
        <span class="muted">Terms: ${esc(it.t.join(", "))} \u00b7 <a href="${safeUrl(ROOT + it.u)}">line ${esc(it.ln)} in agenda text</a></span></li>`).join("")}</ul>`;
    out.appendChild(el); budget += list.length;
  };
  let i = 0;
  const step = () => {
    if (gen !== searchGen) return;
    out.parentElement.querySelector(".morebtn")?.remove();
    budget = 0;
    while (i < docs.length && (budget < REPORT_PAGE || budget === 0)) renderDoc(docs[i++]);
    if (i < docs.length) {
      const btn = document.createElement("button"); btn.className = "morebtn secondary";
      btn.textContent = `Show more (${docs.length - i} more documents)`; btn.onclick = step; out.after(btn);
    }
  };
  step();
}

// Single-pass highlight on plain text, so <mark> tags and HTML entities are never matched or broken.
function hl(line, terms) {
  line = String(line ?? "");
  const clean = [...(terms || [])].filter(Boolean).map(String).sort((a, b) => b.length - a.length);
  if (!clean.length) return esc(line);
  const pat = clean
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "[\\s\\-]+"))
    .join("|");
  const re = new RegExp(`(^|[^A-Za-z0-9])(${pat})`, "gi");
  let out = "", last = 0, m;
  while ((m = re.exec(line))) {
    out += esc(line.slice(last, m.index + m[1].length)) + "<mark>" + esc(m[2]) + "</mark>";
    last = m.index + m[0].length;
    if (!m[0].length) re.lastIndex++;
  }
  return out + esc(line.slice(last));
}

init();
