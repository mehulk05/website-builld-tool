// "Build blog page": the beta site's blog listing page on its own, without migrating posts.
//
// Posts are already on the beta site (Migrate blog, or added by other means). This builds only the page that lists
// them, in the site's own header and footer (the front page's chrome, lib/blog/chrome.js), and keeps it current:
//   - Elementor Pro: Pro's Posts widget, a live query of the latest posts with pagination. New posts show up by
//     themselves.
//   - No Pro: one static card per post the beta has, newest first. Re-running the job rewrites the cards.
// Both are canvas pages (elementor_canvas) framed as [page CSS, header, body, footer], like every other beta page.
//
// Code writes the document: it is a fixed layout around the site's own chrome, so there is nothing for an agent to
// judge, and the same input gives the same file (stable ids), so a re-run changes only what changed.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const CH = require("./chrome");
const { ensureBlogPage, normPath } = require("./migrate");

const BODY_TITLE = "G99 blog page";
const PER_PAGE = 12;

/** A stable 7-hex Elementor id from a seed: the same page rebuilt gets the same ids. */
const idOf = (seed) => crypto.createHash("sha1").update(String(seed)).digest("hex").slice(0, 7);
const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const plain = (html) => String(html || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/g, " ").replace(/&#8217;|&rsquo;/g, "'")
  .replace(/&#8220;|&#8221;|&ldquo;|&rdquo;/g, '"').replace(/&#8211;|&ndash;/g, "-").replace(/&#8230;|&hellip;/g, "...")
  .replace(/&amp;/g, "&").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim();

/** A short excerpt: the post's own excerpt (or the start of its content), at most `words` words. */
function excerptOf(post, words = 24) {
  const src = plain(post.excerpt) || plain(post.content);
  const w = src.split(" ").filter(Boolean);
  return w.length > words ? w.slice(0, words).join(" ").replace(/[,.;:!?-]+$/, "") + "..." : w.join(" ");
}

/** A post's featured image as an Elementor image value: a media ref from the repo, or the beta's own URL. */
function imageOf(post) {
  const f = post.featured_image;
  if (typeof f === "string" && f.startsWith("media:")) return { url: "", id: f, alt: post.imageAlt || post.title || "" };
  if (f && typeof f === "object" && f.url) return { url: f.url, id: "", alt: f.alt || post.title || "" };
  if (typeof f === "string" && /^https?:/.test(f)) return { url: f, id: "", alt: post.title || "" };
  return null;
}

/**
 * The beta's published posts: resources/posts in the repo first (what the next push sends), then the beta's REST
 * posts the repo does not have (posts added by other means). Newest first.
 * @param {object[]} restPosts  the beta's /wp-json/wp/v2/posts records (with _embed), or []
 * @returns {{slug,title,date,excerpt,content,featured_image,path,from}[]}
 */
function betaPosts(repoDir, restPosts = []) {
  const dir = path.join(repoDir, "resources", "posts");
  const out = new Map();
  for (const d of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    try {
      const r = JSON.parse(fs.readFileSync(path.join(dir, d, "resource.json"), "utf8"));
      if (r.status && r.status !== "publish") continue;
      const slug = r.slug || d;
      out.set(slug, { slug, title: plain(r.title) || slug, date: r.date || "", excerpt: r.excerpt || "", content: r.content || "",
        featured_image: r.featured_image || null, path: normPath(slug), from: "repo" });
    } catch (e) { /* not a post */ }
  }
  for (const p of restPosts || []) {
    if (!p || !p.slug || out.has(p.slug) || (p.status && p.status !== "publish")) continue;
    const fm = ((p._embedded || {})["wp:featuredmedia"] || [])[0] || {};
    let link = "";
    try { link = new URL(p.link).pathname; } catch (e) { /* none */ }
    out.set(p.slug, { slug: p.slug, title: plain(p.title && p.title.rendered) || p.slug, date: p.date || "",
      excerpt: (p.excerpt && p.excerpt.rendered) || "", content: (p.content && p.content.rendered) || "",
      featured_image: fm.source_url ? { url: fm.source_url, alt: fm.alt_text || "" } : null,
      path: link ? normPath(link) : normPath(p.slug), from: "rest" });
  }
  return [...out.values()].sort((a, b) => String(b.date).localeCompare(String(a.date)) || a.slug.localeCompare(b.slug));
}

const CARD = "article, .post, .elementor-post, .blog-post, .type-post, .elementor-posts-container";

/**
 * The live blog page's heading and intro, word for word: its h1 (else its first h2 outside the header, footer and
 * post cards: embodiedrelationshipscenter.com titles /articles/ with an h2) and the paragraph(s) right after it,
 * up to the next heading or post card. null when there is no such heading (unreadable, blocked, or a JS shell).
 */
function liveHeading(html) {
  if (!html || !/<h[12][\s>]/i.test(html)) return null;
  const cheerio = require("cheerio");
  const $ = cheerio.load(html);
  $("script,style,noscript,header,nav,footer").remove();
  let h1 = $("h1").filter((_, e) => !!$(e).text().trim()).first();
  if (!h1.length) h1 = $("h2").filter((_, e) => !!$(e).text().trim() && !$(e).closest(CARD).length).first();
  const heading = h1.text().replace(/\s+/g, " ").trim();
  if (!heading) return null;
  // Paragraphs after the heading in document order, up to the next heading or the first post card.
  const intro = [];
  let seenH1 = false, stop = false;
  $("h1, h2, h3, p, " + CARD).each((_, el) => {
    if (stop) return;
    if (el === h1.get(0)) { seenH1 = true; return; }
    if (!seenH1) return;
    const $el = $(el);
    if (el.tagName !== "p" || $el.closest(CARD).length) { stop = true; return; }
    const t = $el.text().replace(/\s+/g, " ").trim();
    if (t.split(" ").length >= 6 && intro.length < 3) intro.push(t);
  });
  return { heading, intro };
}

const widget = (seed, widgetType, settings) => ({ id: idOf(seed), elType: "widget", widgetType, isInner: false, settings, elements: [] });
const box = (seed, settings, elements) => ({ id: idOf(seed), elType: "container", isInner: true, settings, elements });

/** Elementor Pro's Posts widget: latest posts, cards with image/title/excerpt/date/Read more, 3/2/1 columns, pagination. */
function postsWidget(seed) {
  return widget(seed + ":posts", "posts", {
    _skin: "cards",
    posts_post_type: "post", posts_orderby: "post_date", posts_order: "desc",
    cards_columns: "3", cards_columns_tablet: "2", cards_columns_mobile: "1",
    cards_posts_per_page: PER_PAGE,
    cards_thumbnail: "top", cards_masonry: "",
    cards_show_title: "yes", cards_title_tag: "h3",
    cards_show_excerpt: "yes", cards_excerpt_length: 24,
    cards_meta_data: ["date"],
    cards_show_read_more: "yes", cards_read_more_text: "Read more",
    cards_show_badge: "",
    pagination_type: "numbers_and_prev_next", pagination_page_limit: "",
    pagination_prev_label: "Previous", pagination_next_label: "Next",
    nothing_found_message: "No posts yet.",
  });
}

const fmtDate = (d) => { const t = Date.parse(d); return Number.isFinite(t) ? new Date(t).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }) : ""; };

/** One static card: image (linking to the post), date, title (h3 linking), excerpt, Read more. */
function card(seed, post) {
  const s = `${seed}:card:${post.slug}`;
  const img = imageOf(post);
  return box(s, { _css_classes: "g99-blog-card", flex_direction: "column", flex_gap: { unit: "px", size: 12, column: "12", row: "12" },
    padding: { unit: "px", top: "0", right: "0", bottom: "20", left: "0", isLinked: false } }, [
    ...(img ? [widget(s + ":img", "image", { image: img, image_size: "medium_large", link_to: "custom", link: { url: post.path, is_external: "", nofollow: "" }, _css_classes: "g99-blog-card-img" })] : []),
    ...(fmtDate(post.date) ? [widget(s + ":date", "text-editor", { editor: `<p class="g99-blog-date">${esc(fmtDate(post.date))}</p>` })] : []),
    widget(s + ":title", "heading", { title: esc(post.title), header_size: "h3", link: { url: post.path, is_external: "", nofollow: "" },
      __globals__: { title_color: "globals/colors?id=primary", typography_typography: "globals/typography?id=primary" } }),
    widget(s + ":excerpt", "text-editor", { editor: `<p>${esc(excerptOf(post))}</p>` }),
    widget(s + ":more", "button", { text: "Read more", link: { url: post.path, is_external: "", nofollow: "" }, size: "sm",
      __globals__: { background_color: "globals/colors?id=accent" } }),
  ]);
}

/** Static cards in pages of PER_PAGE, 3/2/1 columns; the pages switch with #blog-page-N anchors (CSS only, no script). */
function staticGrid(seed, posts) {
  const pages = [];
  for (let i = 0; i < posts.length; i += PER_PAGE) pages.push(posts.slice(i, i + PER_PAGE));
  const many = pages.length > 1;
  const css = `<div hidden><style>
.g99-blog-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:32px}
@media(max-width:1024px){.g99-blog-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:767px){.g99-blog-grid{grid-template-columns:1fr}}
.g99-blog-card img{width:100%;aspect-ratio:3/2;object-fit:cover}
.g99-blog-date{font-size:.85em;opacity:.75;margin:0}
.g99-blog-pages>.g99-blog-pg{display:none}
.g99-blog-pages>.g99-blog-pg:first-child,.g99-blog-pages>.g99-blog-pg:target{display:block}
.g99-blog-pages:has(.g99-blog-pg:target)>.g99-blog-pg:first-child:not(:target){display:none}
.g99-blog-nav{display:flex;gap:8px;justify-content:center;margin-top:32px}
.g99-blog-nav a{padding:6px 12px;border:1px solid currentColor;border-radius:4px;text-decoration:none}
</style></div>`;
  const nav = (n) => many ? [widget(`${seed}:nav:${n}`, "html", { html: `<nav class="g99-blog-nav" aria-label="Blog pages">`
    + (n > 1 ? `<a href="#blog-page-${n - 1}">Previous</a>` : "")
    + pages.map((_, i) => i + 1 === n ? `<span aria-current="page">${i + 1}</span>` : `<a href="#blog-page-${i + 1}">${i + 1}</a>`).join("")
    + (n < pages.length ? `<a href="#blog-page-${n + 1}">Next</a>` : "") + `</nav>` })] : [];
  return [
    widget(`${seed}:css`, "html", { html: css }),
    box(`${seed}:pages`, { _css_classes: "g99-blog-pages", content_width: "full" }, pages.map((pg, i) =>
      box(`${seed}:pg:${i + 1}`, { _css_classes: "g99-blog-pg", _element_id: `blog-page-${i + 1}`, content_width: "full" }, [
        box(`${seed}:grid:${i + 1}`, { _css_classes: "g99-blog-grid", content_width: "full" }, pg.map((p) => card(seed, p))),
        ...nav(i + 1),
      ]))),
  ];
}

/**
 * The blog page's Elementor document.
 *   chrome (no Theme Builder): [page CSS, header, body, footer], the frame copied from the front page (canvas page).
 *   theme (Elementor Pro with site-wide header/footer templates): [banner…, body] — Pro renders the header and footer,
 *   `lead` keeps the page's own leading banner (a page-title template), which then shows the heading.
 * @param {{chrome?, lead?: object[], documentSettings?, heading: string, intro: string[], pro: boolean, posts: object[], dir: string}} o
 */
function buildDoc({ chrome = null, lead = [], documentSettings, heading, intro = [], pro, posts = [], dir = "blog" }) {
  const seed = `g99-blog-page:${dir}`;
  const body = {
    id: idOf(seed + ":body"), elType: "container", isInner: false,
    settings: { _title: BODY_TITLE, content_width: "boxed", boxed_width: { unit: "px", size: 1180, sizes: [] }, flex_direction: "column",
      flex_gap: { unit: "px", size: 24, column: "24", row: "24" },
      padding: { unit: "px", top: "64", right: "20", bottom: "80", left: "20", isLinked: false } },
    elements: [
      ...(lead.length ? [] : [widget(seed + ":h1", "heading", { title: esc(heading || "Blog"), header_size: "h1", align: "center",
        __globals__: { title_color: "globals/colors?id=primary", typography_typography: "globals/typography?id=primary" } })]),
      ...(intro.length ? [widget(seed + ":intro", "text-editor", { editor: intro.map((p) => `<p>${esc(p)}</p>`).join(""), align: "center" })] : []),
      ...(pro ? [postsWidget(seed)] : staticGrid(seed, posts)),
    ],
  };
  const elements = chrome ? [...(chrome.css ? [chrome.css] : []), chrome.header, body, chrome.footer] : [...lead, body];
  return { schema_version: 1, elementor_version: "3", document_settings: documentSettings || {}, elements };
}

const widgetsOf = (doc) => { const all = []; const walk = (v) => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === "object") { if (v.elType === "widget") all.push(v); Object.values(v).forEach(walk); } }; walk(doc); return all; };
// A top-level container holding only Elementor template widgets (a page-title banner), kept as it is.
const isBanner = (el) => { const w = widgetsOf(el); return w.length > 0 && w.every((x) => x.widgetType === "template"); };

/**
 * What the page must be: framed by the front page's chrome (chrome mode) or free of copied chrome (theme mode), a
 * heading, a Pro Posts widget with pagination and 3/2/1 columns, or (no Pro) one card per post, newest first.
 * @returns {string[]} problems; [] when good
 */
function check(doc, { chrome = null, pro, posts = [] }) {
  const p = [];
  const els = (doc && doc.elements) || [];
  const top = els.map((e) => e.id);
  if (chrome) {
    if (top[0] !== (chrome.css ? chrome.css.id : chrome.header.id)) p.push("does not start with the front page's page CSS/header");
    if (!top.includes(chrome.header.id)) p.push("the front page's header is missing");
    if (top[top.length - 1] !== chrome.footer.id) p.push("does not end with the front page's footer");
  }
  const all = widgetsOf(doc);
  if (!all.some((w) => w.widgetType === "heading" && w.settings.header_size === "h1") && !(els.length && isBanner(els[0]))) p.push("no h1 heading");
  if (pro) {
    const w = all.find((x) => x.widgetType === "posts");
    if (!w) p.push("no Posts widget");
    else {
      const s = w.settings;
      if (!s.pagination_type) p.push("Posts widget has no pagination");
      if (`${s.cards_columns}/${s.cards_columns_tablet}/${s.cards_columns_mobile}` !== "3/2/1") p.push("Posts widget is not 3/2/1 columns");
    }
  } else {
    const links = all.filter((w) => w.widgetType === "heading" && w.settings.header_size === "h3").map((w) => w.settings.link && w.settings.link.url);
    const want = posts.map((x) => x.path);
    if (JSON.stringify(links) !== JSON.stringify(want)) p.push(`cards do not match the beta's posts (${links.length} card(s), ${want.length} post(s))`);
  }
  return p;
}

/** Elementor Pro Theme Builder header AND footer templates shown site-wide (include/general) in the repo. */
function themeHeaderFooter(repoDir) {
  const dir = path.join(repoDir, "resources", "templates");
  const have = new Set();
  for (const d of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    try {
      const r = JSON.parse(fs.readFileSync(path.join(dir, d, "resource.json"), "utf8"));
      if ((r.conditions || []).includes("include/general") && fs.existsSync(path.join(dir, d, "elementor.json"))) have.add(r.elementor_template_type);
    } catch (e) { /* skip */ }
  }
  return have.has("header") && have.has("footer");
}

/**
 * The page the beta serves at /<slug>/, whatever its folder or own slug: a page's address can come from its
 * public_url or from resources/permalinks.json (embodiedrelationshipscenter: pages/blog, slug "blog", served at
 * /articles/). The served address wins over the slug. null when no page answers there.
 */
function pageBySlug(repoDir, slug) {
  const dir = path.join(repoDir, "resources", "pages");
  let links = {};
  try { links = JSON.parse(fs.readFileSync(path.join(repoDir, "resources", "permalinks.json"), "utf8")) || {}; } catch (e) { /* none */ }
  const flat = {}; const walk = (v) => { if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { if (typeof x === "string" && /^post:/.test(k)) flat[k] = x; else walk(x); } };
  walk(links);
  const served = (r) => {
    if (flat["post:" + r.git_id]) return String(flat["post:" + r.git_id]).replace(/^\/+|\/+$/g, "");
    const m = String(r.public_url || "").match(/^\{\{SITE_URL\}\}\/?(.*?)\/?$/);
    return m ? m[1] : r.slug;
  };
  let bySlug = null;
  for (const d of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    try {
      const r = JSON.parse(fs.readFileSync(path.join(dir, d, "resource.json"), "utf8"));
      if (served(r) === slug) return { dir: d, resource: r, path: normPath(slug) };
      if (!bySlug && r.slug === slug) bySlug = { dir: d, resource: r, path: normPath(served(r) || slug) };
    } catch (e) { /* skip */ }
  }
  return bySlug;
}

/**
 * Builds the blog page into the repo. Pure file work: the caller fetched the posts, the live heading and Pro.
 * The site's header/footer: with Pro and site-wide Theme Builder header/footer templates, Pro renders them (the page
 * keeps the default template, no copied chrome); otherwise the front page's own header/footer are copied around the
 * body on a canvas page.
 * @param {{repoDir, slug?, restPosts?, live?: {heading, intro}|null, pro: boolean}} o
 * @returns {{ok, posts, path, dir, created, pro, frame, heading, headingFrom, changed: string[], notes: string[], problems: string[], skipped?: string}}
 */
function buildBlogPage({ repoDir, slug = "blog", restPosts = [], live = null, pro = false }) {
  const notes = [];
  const posts = betaPosts(repoDir, restPosts);
  const base = { ok: false, posts: posts.length, path: "", dir: "", created: false, pro: !!pro, frame: "", heading: "", headingFrom: "", changed: [], notes, problems: [] };
  if (!posts.length) return { ...base, skipped: "No posts on the beta yet — nothing built. Migrate the posts first, then build the blog page." };
  const front = CH.frontPageFile(repoDir);
  let frontDoc = null; try { frontDoc = JSON.parse(fs.readFileSync(front.file, "utf8")); } catch (e) { /* none */ }
  const theme = !!pro && themeHeaderFooter(repoDir);
  const chrome = theme ? null : CH.chromeOf(frontDoc);
  if (!theme && !chrome) return { ...base, skipped: "The front page has no Elementor header/footer to copy, and there are no Theme Builder header/footer templates — nothing built." };
  const s = String(slug || "blog").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "blog";
  // The same page every run: the page served at /<slug>/ (any folder), else ensureBlogPage creates it.
  let found = pageBySlug(repoDir, s), created = false, dir, pagePath = normPath(s);
  if (found) { dir = found.dir; pagePath = found.path; }
  else {
    const idx = ensureBlogPage({ repoDir, slug: s });
    if (!idx.dir) return { ...base, skipped: "The repo has no resources/site.json — nothing built." };
    if (idx.isPostsPage) return { ...base, skipped: `The beta's blog is WordPress's posts page (/${idx.dir}/), which renders the theme's archive and ignores page content — not changed.` };
    dir = idx.dir; created = idx.created;
  }
  const heading = live && live.heading ? live.heading : "Blog";
  const headingFrom = live && live.heading ? "live" : "fallback";
  if (headingFrom === "fallback") notes.push(`The live blog page could not be read — heading set to "Blog", no intro.`);
  const pageDir = path.join(repoDir, "resources", "pages", dir);
  const resFile = path.join(pageDir, "resource.json"), docFile = path.join(pageDir, "elementor.json");
  let oldDoc = null; try { oldDoc = JSON.parse(fs.readFileSync(docFile, "utf8")); } catch (e) { /* new */ }
  // Theme mode keeps the page's leading page-title banner (template widgets only); it shows the page's title.
  const lead = theme && oldDoc ? (() => { const out = []; for (const e of oldDoc.elements || []) { if (!isBanner(e)) break; out.push(e); } return out; })() : [];
  const documentSettings = theme ? ((oldDoc && oldDoc.document_settings) || (frontDoc && frontDoc.document_settings) || { hide_title: "yes" })
    : (frontDoc && frontDoc.document_settings) || {};
  const doc = buildDoc({ chrome, lead, documentSettings, heading, intro: (live && live.intro) || [], pro, posts, dir });
  const problems = check(doc, { chrome, pro, posts });
  const changed = [];
  const writeIf = (file, text) => {
    let old = null; try { old = fs.readFileSync(file, "utf8"); } catch (e) { /* new */ }
    if (old !== text) { fs.writeFileSync(file, text); changed.push(path.relative(repoDir, file).replace(/\\/g, "/")); }
  };
  if (!problems.length) {
    const r = JSON.parse(fs.readFileSync(resFile, "utf8"));
    const next = { ...r, builder: "elementor" };
    if (theme) delete next.page_template;           // the default template: Pro's header/footer render around it
    else next.page_template = "elementor_canvas";  // the copied header/footer are the page's own
    // A banner shows the page's title, so the title carries the live heading.
    if (lead.length && headingFrom === "live") next.title = heading;
    // Rewritten only when a value changed, so an untouched page keeps its file (and its formatting) as it was.
    if (JSON.stringify(next) !== JSON.stringify(r)) writeIf(resFile, JSON.stringify(next, null, 4) + "\n");
    if (created && !changed.includes(`resources/pages/${dir}/resource.json`)) changed.push(`resources/pages/${dir}/resource.json`);
    writeIf(docFile, JSON.stringify(doc, null, 4) + "\n");
  }
  if (!pro) notes.push(`Static cards for ${posts.length} post(s) — re-run after adding posts to refresh them.`);
  const restOnly = posts.filter((p) => p.from === "rest" || p.from === "export").length;
  if (restOnly && !pro) notes.push(`${restOnly} post(s) are on the beta but not in the repo; their cards use the beta's own image URLs.`);
  return { ok: !problems.length, posts: posts.length, path: pagePath, dir, created, pro: !!pro,
    frame: theme ? "theme-builder" : "front-page", heading, headingFrom, changed: [...new Set(changed)], notes, problems };
}

/** Whether resources/menus.json has an item for the page (by its git_id or its address): a Theme Builder header's menu. */
function inMenu(repoDir, dir, pagePath) {
  let menus; try { menus = JSON.parse(fs.readFileSync(path.join(repoDir, "resources", "menus.json"), "utf8")); } catch (e) { return false; }
  let gitId = ""; try { gitId = JSON.parse(fs.readFileSync(path.join(repoDir, "resources", "pages", dir, "resource.json"), "utf8")).git_id; } catch (e) { /* none */ }
  return ((menus && menus.menus) || []).some((m) => (m.items || []).some((i) => (gitId && i.object_git_id === gitId)
    || normPath(String(i.url || "").replace(/^\{\{SITE_URL\}\}/, "")) === pagePath));
}

module.exports = { inMenu, buildBlogPage, buildDoc, check, betaPosts, liveHeading, excerptOf, pageBySlug, themeHeaderFooter, idOf, PER_PAGE, BODY_TITLE };
