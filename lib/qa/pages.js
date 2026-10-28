// Which pages each Onboarding QA check opens in a browser - so a run takes
// minutes, not hours.
//
// A full run opened every published page: btyco.gogroth.com has 41 pages, 31
// service pages, 87 blog posts and 108 products, and Forms & Interactive alone
// took about an hour (two fresh loads per page, every click tried). Two cuts:
//
// 1. Template pages are sampled. A blog post or product with no Elementor
//    content of its own is the theme's single-post / single-product template
//    around its own words and pictures - 108 products are one layout. Each such
//    group is checked on the few pages most likely to break it (longest title,
//    longest text, a table or embed in the text); the rest are not opened.
//    QA_TEMPLATE_SAMPLE sets how many (default 3; 0 = open every page).
// 2. Forms & Interactive opens in a browser only the pages that have something
//    to try: a form, accordion, tab, slider, pop-up link or embed of their own
//    (the header, footer and pop-ups are tried on the home page, which is always
//    opened). Every other page - sampled-out ones included - is read as plain
//    HTML for the Growth99 script and business ID, so "on every page" stays true.
//    QA_FORMS_ALL_PAGES=on opens every page again.
"use strict";
const fs = require("fs");
const path = require("path");

const sampleSize = () => {
  const n = Number(process.env.QA_TEMPLATE_SAMPLE);
  return process.env.QA_TEMPLATE_SAMPLE !== undefined && process.env.QA_TEMPLATE_SAMPLE !== "" && Number.isFinite(n) && n >= 0 ? Math.floor(n) : 4;
};

// The page's own content: its Elementor JSON (if built in Elementor) and the
// classic editor's HTML from resource.json.
function pageContent(root, d) {
  const out = { elementor: "", html: "" };
  if (!root || !d || !d.src) return out;
  const dir = path.join(root, "resources", d.src);
  try { out.elementor = fs.readFileSync(path.join(dir, "elementor.json"), "utf8"); } catch (_) { /* a classic page has none */ }
  try { out.html = String(JSON.parse(fs.readFileSync(path.join(dir, "resource.json"), "utf8")).content || ""); } catch (_) { /* no content */ }
  // An Elementor file with no elements in it is not content of its own.
  if (!/"elType"/.test(out.elementor)) out.elementor = "";
  return out;
}
const words = (html) => String(html || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().length;
// The longest run a browser cannot break (a hyphen or slash is a break point).
const longestWord = (title) => Math.max(0, ...decode(title).replace(/<[^>]+>/g, " ").split(/[\s\-/–—]+/).map((w) => w.length));
// Something in the text itself that can stretch or break a layout.
const RISKY_HTML = /<(table|iframe|video|form|details|pre)\b|\[(contact-form-7|gravityforms?|wpforms|ninja_forms?|formidable|fluentform|forminator_form|embed|video|gallery|caption)\b/i;

// 1. Sampling. Returns the docs to open (in their original order) and, per
// sampled group, what was picked and why and what was left out.
function sampleTemplatePages(root, docs, n = sampleSize()) {
  const keep = [], groups = new Map();
  for (const d of docs || []) {
    const c = pageContent(root, d);
    if ((d.kind === "blog" || d.kind === "product") && d.src && !c.elementor) {
      if (!groups.has(d.kind)) groups.set(d.kind, []);
      groups.get(d.kind).push({ d, c });
    } else keep.push(d);
  }
  const sampled = [];
  for (const [kind, list] of groups) {
    if (!n || list.length <= n) { keep.push(...list.map((x) => x.d)); continue; }
    const picks = [];
    const add = (x, why) => { if (x && picks.length < n && !picks.some((p) => p.x === x)) picks.push({ x, why }); };
    // One long word cannot wrap: "Sunforgettable®" in a product title pushed btyco's
    // phones sideways while longer titles of short words were fine.
    add([...list].sort((a, b) => longestWord(b.d.name) - longestWord(a.d.name))[0], "longest word in its title");
    add([...list].sort((a, b) => String(b.d.name).length - String(a.d.name).length)[0], "longest title");
    add([...list].sort((a, b) => words(b.c.html) - words(a.c.html))[0], "longest text");
    for (const x of list) if (RISKY_HTML.test(x.c.html)) add(x, "a table, video, embed or form in its text");
    for (const x of list) add(x, "one more of the same layout");
    keep.push(...picks.map((p) => p.x.d));
    sampled.push({ kind, total: list.length,
      picked: picks.map((p) => ({ label: p.x.d.name, path: p.x.d.path, why: p.why })),
      skipped: list.filter((x) => !picks.some((p) => p.x === x)).map((x) => x.d) });
  }
  const order = new Map((docs || []).map((d, i) => [d, i]));
  keep.sort((a, b) => order.get(a) - order.get(b));
  return { docs: keep, sampled };
}

// 2. What does a page have to try? What Forms & Interactive tries: a form, an
// accordion or tab, a slider, a pop-up link. An html/shortcode/text widget counts
// only when its markup holds a form, iframe or <details> - btyco's breadcrumb is an
// html widget holding a scrolling marquee, on every page.
const WIDGET_TRIED = /form|accordion|toggle|tab|carousel|slide|swiper|faq/i;
// Only a form plugin's shortcode - not "[Business Name]" in legal text, nor the
// [elementor-tag ...] placeholder Elementor puts in every dynamic button link.
const MARKUP_TRIED = /<(iframe|form|details)\b|\[(contact-form-7|gravityforms?|wpforms|ninja_forms?|formidable|fluentform|forminator_form|elementor-template)\b/i;
const POPUP_LINK = /elementor-action/i;
// Walks one Elementor document: does it hold something to try itself, and which
// saved templates (Template widget) does it embed?
function scanElementor(text) {
  const out = { own: false, templates: [] };
  if (!text) return out;
  let json; try { json = JSON.parse(text); } catch (_) { out.own = MARKUP_TRIED.test(text) || POPUP_LINK.test(text); return out; }
  (function walk(o) {
    if (Array.isArray(o)) return o.forEach(walk);
    if (!o || typeof o !== "object") return;
    const s = o.settings || {};
    if (o.widgetType) {
      if (/^(template|global)$/.test(o.widgetType) && s.template_id) out.templates.push(String(s.template_id));
      else if (WIDGET_TRIED.test(o.widgetType)) out.own = true;
      else if (MARKUP_TRIED.test(JSON.stringify(s))) out.own = true;
    }
    if (o.settings && POPUP_LINK.test(JSON.stringify(o.settings))) out.own = true;
    for (const v of Object.values(o)) if (v && typeof v === "object") walk(v);
  })(json);
  return out;
}
// Saved templates by WordPress id, and whether each (with what it embeds) has
// anything to try.
function templateIndex(root) {
  const dir = path.join(root || "", "resources", "templates");
  const raw = new Map();
  let names = []; try { names = fs.readdirSync(dir); } catch (_) { /* none */ }
  for (const n of names) {
    try {
      const r = JSON.parse(fs.readFileSync(path.join(dir, n, "resource.json"), "utf8"));
      let text = ""; try { text = fs.readFileSync(path.join(dir, n, "elementor.json"), "utf8"); } catch (_) { /* empty template */ }
      for (const id of [r.wp_post_id, r.git_id].filter((x) => x != null && x !== "")) raw.set(String(id), { title: String(r.title || n), scan: scanElementor(text) });
    } catch (_) { /* unreadable template: skipped */ }
  }
  // The templates that hold something themselves, reached from this one: a
  // wrapper around "Form CTA" is "Form CTA" - tried once, whoever embeds it.
  const memo = new Map();
  const leaves = (id, stack = new Set()) => {
    if (memo.has(id)) return memo.get(id);
    const t = raw.get(id);
    if (!t || stack.has(id)) return [];
    stack.add(id);
    const v = [...new Set([...(t.scan.own ? [id] : []), ...t.scan.templates.flatMap((x) => leaves(x, stack))])];
    memo.set(id, v);
    return v;
  };
  return { leaves, tried: (id) => leaves(id).length > 0, title: (id) => (raw.get(id) || {}).title || "a shared template" };
}
// { own, templates: [template ids with something to try] } for one page. A page
// whose source was not read counts as having something - never skip what was not read.
function interactiveOf(root, d, idx = templateIndex(root)) {
  if (!d || !d.src) return { own: true, templates: [] };
  const c = pageContent(root, d);
  const s = scanElementor(c.elementor);
  return { own: s.own || MARKUP_TRIED.test(c.html), templates: [...new Set(s.templates.flatMap((id) => idx.leaves(id)))] };
}
const hasInteractive = (root, d) => { const i = interactiveOf(root, d); return i.own || i.templates.length > 0; };
// Which pages Forms & Interactive opens in the browser. The home page always (the
// header, footer and pop-ups are tried there); a page with something of its own;
// and the first page to embed each saved template that has something - the same
// template on page after page is one form, one slider, tried once (the browser
// check already tries a shared element only once per run).
function splitForForms(root, docs, all = false) {
  const list = [...(docs || [])];
  if (all || String(process.env.QA_FORMS_ALL_PAGES || "").toLowerCase() === "on") return { browser: list, plain: [], templates: [] };
  const idx = templateIndex(root);
  const browser = [], plain = [], covered = new Set();
  list.sort((a, b) => (a.path === "/" ? -1 : b.path === "/" ? 1 : 0));
  // The contact page too: it is where everyone expects the form to be checked.
  const always = (d) => d.path === "/" || /^\/contact(-us)?\/$/i.test(d.path);
  for (const d of list) {
    const i = interactiveOf(root, d, idx);
    const fresh = i.templates.filter((id) => !covered.has(id));
    if (always(d) || i.own || fresh.length) { browser.push(d); i.templates.forEach((id) => covered.add(id)); }
    else plain.push(d);
  }
  const order = new Map((docs || []).map((d, i) => [d, i]));
  browser.sort((a, b) => order.get(a) - order.get(b));
  return { browser, plain, templates: [...covered].map((id) => idx.title(id)) };
}

// The plain-HTML read: is the Growth99 script there, and with which business ID?
// { status, integration, business } or { error }.
async function htmlFacts(url, { timeout = 20000, fetchImpl = fetch } = {}) {
  try {
    const r = await fetchImpl(url + (url.includes("?") ? "&" : "?") + "qa=" + Date.now(), { headers: { "User-Agent": "G99OnboardingQA/1.0" }, signal: AbortSignal.timeout(timeout), redirect: "follow" });
    const html = await r.text();
    // Growth99's own spelling is "buisness-id"; "business-id" is accepted too.
    const tag = html.match(/<[^>]*\bid=["']?bu(?:is|si)ness-id\b[^>]*>/i);
    const id = tag && tag[0].match(/\bdata-id=["']?([^"'\s>]+)/i);
    return { status: r.status, integration: /chatbot\.growth99\.com\/assets\/js\/integration/i.test(html), business: tag ? (id ? id[1] : "") : null };
  } catch (e) { return { error: String((e && e.message) || e).slice(0, 120) }; }
}

// Page titles come from WordPress with entities ("Kiss &amp; Tell").
const decode = (s) => String(s || "").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&amp;/g, "&").replace(/&quot;/g, "\"").replace(/&#039;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ");

// What the reports say about the pages that were not opened.
function coverageLines({ sampled = [], plain = 0, plainUntrusted = false, templates = [] } = {}) {
  const NOUN = { blog: ["blog post", "blog posts"], product: ["product", "products"] };
  const out = [];
  for (const s of sampled) {
    const [one, many] = NOUN[s.kind] || [s.kind, s.kind + "s"];
    out.push(`${s.total} ${many} use the same ${one} template, so ${s.picked.length} were checked and the other ${s.total - s.picked.length} were not opened: ${s.picked.map((p) => `${decode(p.label)} (${p.why})`).join("; ")}. A problem on just one other ${one} is only found if it is in the shared template.`);
  }
  if (plain) {
    const shared = templates.length ? ` Shared sections (${templates.map(decode).join(", ")}) were tried once, on the first page that has them.` : "";
    out.push(plainUntrusted
      ? `${plain} pages have no form, accordion, tab, slider or pop-up of their own, so they were not opened in the browser; the Growth99 script on this site is added after the page loads, so those pages could not be checked for it.${shared}`
      : `${plain} pages have no form, accordion, tab, slider or pop-up of their own, so they were not opened in the browser - they were read only for the Growth99 script and business ID.${shared}`);
  }
  return out;
}

module.exports = { sampleTemplatePages, splitForForms, hasInteractive, interactiveOf, scanElementor, templateIndex, pageContent, htmlFacts, coverageLines, sampleSize, decode };
