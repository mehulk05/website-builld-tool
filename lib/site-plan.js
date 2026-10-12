// What a beta site is made of: every page of the client's existing site, plus every service named in the
// onboarding answers (typed by the client or pre-filled by AI) — nothing else unless someone asks for it.
// And its menu: the existing site's menu as it is, plus the onboarding services in the right dropdown.
//
// Aesthetics Montecito (Oct 2026) is why this exists: the build made one page per onboarding service and
// none of the existing site's own pages (its Injectables / Skin Rejuvenation / Body hubs, The Beauty Bank,
// Reviews, Letybo…), so its menu either 404'd or got replaced. The rules, agreed with Mehul:
// - a page of the existing site keeps its URL on the beta site (/services/injectables/letybo/ stays nested);
// - an onboarding service that IS a page there (MOXI Laser = /services/skin-rejuvenation/moxi/) is that page;
// - one that is only a section of a page there (Kybella = /services/injectables#kybella) gets its own page
//   under that page's URL (/services/injectables/kybella/) and the menu item points to it;
// - any other onboarding service gets its own page (/iv-vitamin-therapy/) under the dropdown it belongs to.
"use strict";

const STOP = new Set(["the", "and", "in", "of", "for", "with", "a", "an", "our", "your", "to", "at", "by", "on", "laser", "treatment", "treatments", "therapy", "services", "service"]);

/** Words that identify a treatment: lowercase, "Morpheus 8" -> "morpheus8", stop words dropped. */
function words(s) {
  return String(s || "").toLowerCase()
    .replace(/\(.*?\)/g, " ").replace(/&/g, " ")
    .replace(/([a-z])\s+(\d)/g, "$1$2")
    .replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/).filter((w) => w && !STOP.has(w));
}

const singular = (w) => (w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w);

/**
 * Two names for the same treatment: one's words are all in the other's (MOXI ⊂ MOXI Laser, BBL Heroic ⊂ BBL
 * HEROic Sciton), ignoring plurals (VI Peel = VI Peels) and spacing (SkinSmooth = Skin Smooth).
 */
function sameThing(a, b) {
  const A = words(a).map(singular), B = words(b).map(singular);
  if (!A.length || !B.length) return false;
  if (A.join("") === B.join("")) return true;
  const inB = A.every((w) => B.includes(w)), inA = B.every((w) => A.includes(w));
  return inA || inB;
}

function slugify(s) {
  return String(s || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "page";
}

/** "/services/injectables#kybella" -> { path: "/services/injectables/", anchor: "kybella" }; external -> null. */
function splitHref(href, liveOrigin) {
  let h = String(href || "").trim();
  if (!h || h === "#") return { path: null, anchor: null };
  try {
    const u = new URL(h, liveOrigin || "https://example.invalid");
    const live = liveOrigin ? new URL(liveOrigin) : null;
    if (live && u.hostname.replace(/^www\./, "") !== live.hostname.replace(/^www\./, "")) return { external: u.href };
    let p = u.pathname.replace(/\/+$/, "") + "/";
    if (p === "//") p = "/";
    return { path: p, anchor: u.hash ? decodeURIComponent(u.hash.slice(1)) : null };
  } catch { return { path: null, anchor: null }; }
}

/**
 * Parses a WordPress menu <ul> from the live page's HTML into a tree.
 * @param {string} html  the live home page
 * @param {"header"|"footer"} which
 * @returns {{label:string, href:string|null, children:object[]}[]}
 */
function parseMenu(html, which = "header") {
  const s = String(html || "");
  const lists = [];
  for (const m of s.matchAll(/<ul\b([^>]*)>/gi)) {
    const id = (m[1].match(/\bid="([^"]*)"/) || [])[1] || "", cls = (m[1].match(/\bclass="([^"]*)"/) || [])[1] || "";
    // A top-level menu list, not a dropdown; the mobile / toggle copies of the same menu are skipped by id
    // (a class such as "stack-on-mobile" is on the real menu too — Astra, Aesthetics Montecito).
    if (!/menu/i.test(id + " " + cls) || /\bsub-menu\b|\bchildren\b/i.test(cls)) continue;
    lists.push({ at: m.index, id, cls });
  }
  const inFooter = (at) => { const f = s.lastIndexOf("<footer", at); return f >= 0 && s.indexOf("</footer>", f) > at; };
  const pick = lists.filter((l) => (which === "footer" ? inFooter(l.at) : !inFooter(l.at) && !/mobile|toggle|off-?canvas/i.test(l.id)));
  if (!pick.length) return [];
  // The menu block: from the <ul> to its matching </ul>.
  const start = pick[0].at;
  let depth = 0, end = s.length;
  for (const t of s.slice(start).matchAll(/<(\/?)ul\b/gi)) {
    depth += t[1] ? -1 : 1;
    if (!depth) { end = start + t.index + t[0].length + 1; break; }
  }
  const block = s.slice(start, end);
  const root = [], stack = [root];
  let last = null;
  for (const t of block.matchAll(/<(\/?)ul\b[^>]*>|<li\b[^>]*>\s*<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    if (/^<\/?ul/i.test(t[0])) {
      if (t[1]) { if (stack.length > 1) stack.pop(); }
      else if (last) stack.push(last.children);                    // a sub-menu of the item just read
      continue;
    }
    const href = ((t[2] || "").match(/\bhref="([^"]*)"/) || [])[1] || null;
    const label = t[3].replace(/<[^>]+>/g, " ").replace(/&amp;|&#0?38;/g, "&").replace(/&#0?39;|&rsquo;/g, "'").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
    last = { label, href, children: [] };
    stack[stack.length - 1].push(last);
  }
  return root;
}

/** Keyword groups to place a service that the existing site never mentions under the right dropdown. */
const FAMILIES = [
  { re: /inject|botox|dysport|xeomin|jeuveau|daxxify|letybo|neuro|toxin|filler|kybella|sculptra|radiesse|lip/i },
  { re: /body|contour|hair removal|fat|cellulite|evolve|weight|semaglutide|tighten|sculpt/i },
  { re: /skin|peel|facial|laser|ipl|acne|rejuven|prp|micro|resurf|pigment|bbl|moxi|lumecca|morpheus|forma|exosome|smooth|tyte/i },
];

/**
 * @param {object} o
 * @param {{path:string,title:string}[]} o.livePages   every page of the existing site (path from its origin)
 * @param {object[]} o.liveMenu                        parseMenu(home, "header")
 * @param {object[]} [o.liveFooter]                    parseMenu(home, "footer")
 * @param {{name:string, slug?:string, ai?:boolean}[]} o.services  onboarding services (all three answers, deduped)
 * @param {string} o.liveOrigin                         "https://www.example.com"
 * @returns {{ pages: object[], menu: object[], footer: object[] }}
 *   pages: { path, slug, parentPath, title, source: "existing"|"onboarding"|"both", livePath, service }
 *   menu/footer: { label, href, children } with hrefs on the beta site (path, or path#anchor, or external)
 */
// The answers repeat themselves: revenue/growth answers name the same services as services_offered, shorter
// ("Xerf" = "Xerf-Structural Skin Tightening") or combined ("BBL HEROic & MOXI"). One page per service:
// a name that is the start of a longer one is that one; a combined name whose parts are all services or
// existing pages is those pages.
function distinctServices(services, livePages) {
  const ws = (n) => words(n).map(singular);
  const JOIN = /\s(?:&|and|\+)\s/i;
  const startsOther = (s) => services.some((t) => t !== s && !JOIN.test(t.name) && ws(t.name).length > ws(s.name).length
    && ws(s.name).every((w, i) => ws(t.name)[i] === w));
  const known = (part) => services.some((t) => !JOIN.test(t.name) && sameThing(part, t.name))
    || livePages.some((p) => sameThing(part, p.title) || sameThing(part, p.slug.replace(/-/g, " ")));
  const combined = (s) => JOIN.test(s.name) && s.name.split(JOIN).every(known);
  return services.filter((s) => !startsOther(s) && !combined(s));
}

function planSite(o) {
  const origin = o.liveOrigin;
  const pages = new Map();                                           // path -> page
  const live = (o.livePages || []).map((p) => ({ ...p, path: splitHref(p.path, origin).path || p.path })).filter((p) => p.path);
  for (const p of live) {
    const segs = p.path.split("/").filter(Boolean);
    const parentPath = segs.length > 1 ? "/" + segs.slice(0, -1).join("/") + "/" : null;
    pages.set(p.path, { path: p.path, slug: segs[segs.length - 1] || "home", parentPath, title: p.title || segs[segs.length - 1] || "Home",
      source: "existing", livePath: p.path, service: null });
  }
  for (const pg of pages.values()) if (pg.parentPath && !pages.has(pg.parentPath)) pg.parentPath = null;

  // Menu items of the existing site that are sections of a page (#anchor), by label.
  const sections = [];
  const walk = (items, parents) => { for (const it of items || []) {
    const h = splitHref(it.href, origin);
    if (h.path && h.anchor) sections.push({ item: it, path: h.path, anchor: h.anchor, label: it.label, top: parents[0] || it });
    walk(it.children, [...parents, it]);
  } };
  walk(o.liveMenu, []);

  const placed = new Map();                                          // service name -> beta path (for the menu)
  const extra = [];                                                  // services the existing menu never mentions
  for (const s of distinctServices(o.services || [], [...pages.values()])) {
    // 1. It is a page of the existing site.
    const page = [...pages.values()].find((p) => p.source !== "onboarding" && (sameThing(s.name, p.title) || sameThing(s.name, p.slug.replace(/-/g, " "))));
    if (page) { page.source = "both"; page.service = s.name; placed.set(s.name, page.path); continue; }
    // 2. It is a section of a page of the existing site: its own page under that page's URL.
    const matches = sections.filter((x) => sameThing(s.name, x.label) || sameThing(s.name, x.anchor.replace(/-/g, " ")));
    // A section already taken by an earlier service (Chemical Peels) is not given to a later, broader match
    // (TCA-Medium Depth Chemical Peel): that one gets its own menu item beside it instead.
    const secs = matches.filter((x) => !x.servicePath);
    const sec = secs[0] || null, near = matches[0] || null;
    const slug = s.slug || slugify(s.name);
    const under = sec || near;
    const path = under ? under.path + slug + "/" : "/" + slug + "/";
    if (!pages.has(path)) {
      pages.set(path, { path, slug, parentPath: under && pages.has(under.path) ? under.path : null, title: s.name,
        source: "onboarding", livePath: sec ? `${sec.path}#${sec.anchor}` : null, service: s.name, ai: !!s.ai });
    }
    placed.set(s.name, path);
    if (sec) secs.forEach((x) => { x.servicePath = path; });
    else extra.push({ name: s.name, path, beside: near ? near.item : null });
  }

  // The menu: the existing one, each link to its page on the beta site; a section that got its own page links there.
  const mapItem = (it) => {
    const h = splitHref(it.href, origin);
    let href = h.external || (h.path ? h.path + (h.anchor ? "#" + h.anchor : "") : null);
    const sec = sections.find((x) => x.item === it);
    if (sec && sec.servicePath) href = sec.servicePath;
    const out = { label: it.label, href, children: (it.children || []).map(mapItem) };
    Object.defineProperty(out, "src", { value: it, enumerable: false });
    return out;
  };
  const menu = (o.liveMenu || []).map(mapItem);
  const footer = (o.liveFooter || []).map(mapItem);

  // Services the existing menu never mentions: under the dropdown of their family, else a "Services" item.
  const text = (it) => [it.label, ...(it.children || []).map(text)].join(" ");
  const findItem = (items, target) => { for (const it of items) { if (it.src === target) return { list: items, it }; const r = findItem(it.children, target); if (r) return r; } return null; };
  for (const e of extra) {
    if (e.beside) {
      const at = findItem(menu, e.beside);
      if (at) { at.list.splice(at.list.indexOf(at.it) + 1, 0, { label: e.name, href: e.path, children: [] }); continue; }
    }
    const fam = FAMILIES.find((f) => f.re.test(e.name));
    let parent = fam && menu.find((m) => m.children.length && fam.re.test(text(m)));
    if (!parent) {
      parent = menu.find((m) => m.label === "Services");
      if (!parent) {
        parent = { label: "Services", href: pages.has("/services/") ? "/services/" : null, children: [] };
        const contact = menu.findIndex((m) => /contact/i.test(m.label));
        menu.splice(contact >= 0 ? contact : menu.length, 0, parent);
      }
    }
    // Deepest matching branch: "Face & Skin" -> "Skin Rejuvenation" when that child already holds treatments.
    const branch = parent.children.find((c) => c.children && c.children.length && fam && fam.re.test(text(c))) || parent;
    branch.children.push({ label: e.name, href: e.path, children: [] });
  }

  return { pages: [...pages.values()], menu, footer };
}

/** Every href of a menu tree that is a page on this site (no anchors, no external). */
function menuPaths(menu) {
  const out = [];
  const walk = (items) => { for (const it of items || []) { if (it.href && it.href.startsWith("/") && !it.href.includes("#")) out.push(it.href); walk(it.children); } };
  walk(menu);
  return [...new Set(out)];
}

module.exports = { distinctServices, planSite, parseMenu, menuPaths, sameThing, words, splitHref, slugify };
