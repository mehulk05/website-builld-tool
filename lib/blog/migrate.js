// Blog migration: a client's blog posts on their current site, copied to their beta site as posts
// (resources/posts/<slug>/ in the GitOps repo).
//
// The code only fetches and checks. Each post's raw data is saved as a file — the WordPress REST
// record when the site has one, the page HTML when it does not — and a Claude agent turns those
// files into the repo's post format: it knows the format from the brief, cleans builder markup,
// sorts out images, categories, SEO and internal links, and works the same on any site. The check
// afterwards counts the words, so a post the agent shortened or rewrote does not ship.
//
// Never rewritten: the wording of a post is the client's, copied as it is.

const fs = require("fs");
const path = require("path");

const slugOfPath = (p) => String(p || "").replace(/\/+$/, "").split("/").pop().toLowerCase()
  .replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "post";

const wordsOf = (htmlText) => String(htmlText || "").replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
  .replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/gi, " ").split(/\s+/).filter((w) => /[a-z0-9]/i.test(w)).length;

/**
 * Save each post's raw data under srcDir: <slug>.json (WordPress REST, with the page's SEO tags) or
 * <slug>.html (the page itself). fetchText(url) returns the body or "" — no throw.
 * @returns {Promise<{slug, url, from, words}[]>}
 */
async function readPosts(posts, { srcDir, fetchText: fetchOnce, log = () => {} }) {
  fs.mkdirSync(srcDir, { recursive: true });
  // One retry: a busy site drops the odd request (nuvoaestheticsclinic.com: 1 of 34, fine a minute later).
  // A bot-check page (Cloudflare "Just a moment...") is no post: it would be saved as the post's HTML.
  const { isChallengeBody } = require("../coverage/access");
  let blocked = 0;
  const once = async (u) => { const t = await fetchOnce(u); if (t && isChallengeBody(t)) { blocked++; return ""; } return t; };
  const fetchText = async (u) => (await once(u)) || (await new Promise((r) => setTimeout(r, 2000)), await once(u));
  const out = [];
  for (const p of posts) {
    const slug = p.slug || slugOfPath(p.url);
    if (p.record) {                                // from a WordPress export file: nothing to fetch
      fs.writeFileSync(path.join(srcDir, `${slug}.json`), JSON.stringify({ ...p.record, slug }, null, 2));
      out.push({ slug, url: p.url, from: "export", words: wordsOf(p.record.content) });
      log(`read ${out.length}/${posts.length}: ${slug} (export)`);
      continue;
    }
    const origin = new URL(p.url).origin;
    const before = blocked;
    const page = await fetchText(p.url);
    let rec = null;
    try {
      const raw = await fetchText(`${origin}/wp-json/wp/v2/posts?slug=${encodeURIComponent(slug)}&_embed=1`);
      // Some plugins print markup before the JSON (Elementor: a <style> block, nuvoaestheticsclinic.com).
      const at = raw ? raw.indexOf("[{") : -1;
      const list = at >= 0 ? JSON.parse(raw.slice(at)) : [];
      rec = list[0] || null;
    } catch (e) { rec = null; }
    if (rec) {
      const head = (re) => ((page.match(re) || [])[1] || "");
      const emb = rec._embedded || {};
      const terms = (emb["wp:term"] || []).flat();
      const fm = (emb["wp:featuredmedia"] || [])[0] || {};
      const keep = {
        url: p.url, slug, date: rec.date, modified: rec.modified,
        title: rec.title && rec.title.rendered, excerpt: rec.excerpt && rec.excerpt.rendered,
        content: rec.content && rec.content.rendered,
        categories: terms.filter((t) => t.taxonomy === "category").map((t) => ({ slug: t.slug, name: t.name })),
        tags: terms.filter((t) => t.taxonomy === "post_tag").map((t) => ({ slug: t.slug, name: t.name })),
        featured_image: fm.source_url ? { url: fm.source_url, alt: fm.alt_text || "" } : null,
        seo: { title: head(/<title[^>]*>([\s\S]*?)<\/title>/i), description: head(/<meta name="description" content="([^"]*)"/i) },
      };
      fs.writeFileSync(path.join(srcDir, `${slug}.json`), JSON.stringify(keep, null, 2));
      out.push({ slug, url: p.url, from: "rest", words: wordsOf(keep.content) });
    } else if (page) {
      fs.writeFileSync(path.join(srcDir, `${slug}.html`), page);
      out.push({ slug, url: p.url, from: "html", words: null });   // the article's words are counted after the agent finds it
    } else {
      out.push({ slug, url: p.url, from: "none", words: null,
        error: blocked > before ? "blocked by the live site (Cloudflare challenge)" : "could not be read" });
    }
    log(`read ${out.length}/${posts.length}: ${slug} (${out[out.length - 1].from})`);
  }
  return out;
}

/** The agent's brief for one batch of posts. */
// A link's path in the form the beta site's pages answer to: no host, query or fragment, one trailing slash.
const normPath = (href) => {
  const p = String(href || "").split(/[?#]/)[0];
  return !p || p === "/" ? "/" : "/" + p.replace(/^\/+|\/+$/g, "") + "/";
};

/**
 * Every path the beta site answers to, read from the repo: its pages (the front page is "/"), the posts
 * already there, and the posts being moved now. A post's internal links have to land on one of these.
 */
function knownPaths(repoDir, postSlugs = []) {
  const out = new Set(["/"]);
  let front = null;
  try { front = JSON.parse(fs.readFileSync(path.join(repoDir, "resources", "site.json"), "utf8")).front_page_git_id || null; } catch (e) { /* no site.json */ }
  for (const kind of ["pages", "posts"]) {
    const dir = path.join(repoDir, "resources", kind);
    if (!fs.existsSync(dir)) continue;
    for (const d of fs.readdirSync(dir)) {
      try {
        const r = JSON.parse(fs.readFileSync(path.join(dir, d, "resource.json"), "utf8"));
        if (r.git_id && r.git_id === front) continue;
        const url = String(r.public_url || "").replace(/^\{\{SITE_URL\}\}/, "");
        out.add(normPath(url || r.slug || d));
      } catch (e) { /* not a resource folder */ }
    }
  }
  for (const s of postSlugs) out.add(normPath(s));
  return out;
}

// Relative links in a post's HTML that are not one of the site's paths (files under /wp-content/ are not pages).
function unknownLinks(html, allowed) {
  const bad = new Set();
  for (const m of String(html || "").matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"']+)["']/gi)) {
    const h = m[1];
    if (!h.startsWith("/") || h.startsWith("//") || /^\/wp-(content|includes)\//i.test(h)) continue;
    if (!allowed.has(normPath(h))) bad.add(normPath(h));
  }
  return [...bad];
}

function linksBlock(sitePaths) {
  if (!sitePaths || !sitePaths.length) return [];
  return [
    `LINKS — the beta site's pages and posts are exactly these paths:`,
    `  ${sitePaths.join("  ")}`,
    `  Every link to a page of the old site must point at one of them. The old site's slugs often differ`,
    `  (/about-us/ is /about/ here, /services/dermal-fillers-in-<city>/ is /dermal-fillers/): pick the page about the`,
    `  same thing; a service with no page of its own goes to /services/, anything else with no match to /.`,
    `  A link to another post being moved keeps that post's own /<slug>/. Links to other websites stay as they are.`,
    ``,
  ];
}

function brief({ posts, srcDir, repoDir, liveOrigin, betaOrigin, example, sitePaths }) {
  return [
    `You are moving blog posts from a client's current website (${liveOrigin}) to their new beta site (${betaOrigin}).`,
    `The new site is a WordPress site managed from a Git repository. You write files only; nothing else.`,
    ``,
    `SOURCE FILES (read each one): ${srcDir.replace(/\\/g, "/")}`,
    ...posts.map((p) => `  - ${p.slug}.${p.from === "rest" || p.from === "export" ? "json" : "html"}   (from ${p.url})`),
    `  A .json file is the post as WordPress stores it (title, date, excerpt, content HTML, categories, tags,`,
    `  featured_image, and the page's SEO title/description). A .html file is the whole published page: find the`,
    `  article in it (title, date, body) and ignore the header, footer, menus, sidebars, forms and related-post lists.`,
    ``,
    `WRITE, for each post, into ${repoDir.replace(/\\/g, "/")}/resources/posts/<slug>/ :`,
    `  resource.json — exactly this shape${example ? " (a real post already in this repo:)" : ":"}`,
    example ? example : `{"schema_version":1,"git_id":"post-<slug>-migrated","type":"post","slug":"<slug>","public_url":"{{SITE_URL}}/<slug>/","title":"…","status":"publish","publication_approved":true,"date":"<ISO date from the source>","excerpt":"<plain text>","menu_order":0,"taxonomies":{"category":[{"slug":"…","name":"…"}]},"featured_image":{"url":"…","alt":"…"},"content":"<HTML>","builder":"classic"}`,
    `  seo.json — {"schema_version":1,"provider":"rank_math","fields":{"rank_math_title":"…","rank_math_description":"…"}}`,
    `  Use "git_id": "post-<slug>-migrated", "status": "publish", "builder": "classic", and keep the source's date.`,
    `  Always add "featured_image": {"url","alt"} when the source has one (featured_image in the .json, og:image in`,
    `  the .html), and "taxonomies.post_tag" for its tags — even if the example above has no such field.`,
    `  If resources/posts/<slug>/resource.json already exists, keep its git_id and wp_post_id and replace the rest.`,
    ``,
    `RULES — the wording is the client's and must not change:`,
    `  - Copy the post's text word for word: every heading, paragraph, list item, quote and table. Do not summarise,`,
    `    shorten, reword, fix or add anything. Keep the heading levels.`,
    `  - Your copy is checked afterwards: its word count must be within 2% of the source, or the post is held back.`,
    `    So keep every sentence, list item, FAQ answer, caption and call-to-action line inside the article — even short ones.`,
    `  - Clean only the markup: drop page-builder wrappers (elementor-*, wp-block wrappers that only add layout), inline`,
    `    styles, scripts, empty tags and share/related/comment widgets. Keep h2–h6, p, ul/ol/li, blockquote, table,`,
    `    strong/em, a, img, figure/figcaption, iframe (video embeds).`,
    `  - Images: use the real image address (data-src / data-lazy-src / srcset when src is a placeholder), absolute,`,
    `    with its alt text. Leave them on the source site's address.`,
    `  - Links to other pages of ${liveOrigin} become relative ("/slug/") so they point at the new site; other links stay.`,
    ...linksBlock(sitePaths).map((l) => (l ? "  " + l : l)),
    `  - Categories and tags come from the source; if a post has none, use {"slug":"uncategorized","name":"Uncategorized"}.`,
    `  - SEO title/description: the source page's own; if missing, the post title and the excerpt.`,
    `  - Excerpt: plain text, no HTML.`,
    `  - A source that could not be read, or that is not a blog post: skip it and say so.`,
    ``,
    `When done, reply with one line per post: <slug> — ok | skipped (reason).`,
  ].join("\n");
}

/**
 * What the agent wrote, checked: valid files, the right post, and the words kept (within 2% of the
 * source when the source count is known: a copy word for word differs only by markup). Returns one row per post; ok=false rows are not pushed.
 */
function check({ posts, repoDir, allowed }) {
  return posts.map((p) => {
    const dir = path.join(repoDir, "resources", "posts", p.slug);
    const row = { slug: p.slug, url: p.url, from: p.from, sourceWords: p.words, ok: false };
    try {
      const r = JSON.parse(fs.readFileSync(path.join(dir, "resource.json"), "utf8"));
      JSON.parse(fs.readFileSync(path.join(dir, "seo.json"), "utf8"));
      row.title = r.title; row.words = wordsOf(r.content);
      const problems = [];
      if (r.type !== "post") problems.push("type is not post");
      if (r.slug !== p.slug) problems.push(`slug is ${r.slug}`);
      if (!r.title) problems.push("no title");
      if (!row.words) problems.push("no content");
      if (p.words && Math.abs(row.words - p.words) / p.words > 0.02) problems.push(`${row.words} words, the source has ${p.words}`);
      row.badLinks = allowed ? unknownLinks(r.content, allowed) : [];
      if (row.badLinks.length) problems.push(`links to ${row.badLinks.join(", ")} — not a page on the beta site`);
      row.problems = problems; row.ok = problems.length === 0;
    } catch (e) {
      row.problems = [fs.existsSync(dir) ? `unreadable files (${e.message.slice(0, 80)})` : "not written"];
    }
    return row;
  });
}

/** One repair turn for posts whose only fault is links to pages the beta site does not have. */
function linkRepairBrief({ rows, repoDir, sitePaths }) {
  return [
    `Some blog posts in ${repoDir.replace(/\\/g, "/")}/resources/posts/ link to pages the new site does not have.`,
    `Edit only the href of those links in each post's resource.json "content"; change nothing else.`,
    ``,
    ...linksBlock(sitePaths),
    `POSTS AND THEIR BROKEN LINKS:`,
    ...rows.map((r) => `  - ${r.slug}: ${r.badLinks.join(", ")}`),
    ``,
    `When done, reply with one line per post: <slug> — fixed.`,
  ].join("\n");
}

/**
 * The page the site lists its posts on, at the old site's own blog address so the URL carries over.
 *
 * A canvas page (postsPage false, the default): its Elementor document is the site's header, a grid of the
 * posts and the footer (chrome.js indexDoc), so it looks like the rest of the site without Elementor Pro.
 * It is deliberately NOT WordPress's posts page: WordPress renders the posts page with the theme's archive
 * template and ignores the page's own content. A site that already has a posts page keeps it as it is.
 * @returns {{path: string, created: boolean, gitId: string|null, isPostsPage: boolean, dir: string, changed: string[]}}
 */
function ensureBlogPage({ repoDir, slug = "blog", postsPage = false }) {
  const sitePath = path.join(repoDir, "resources", "site.json");
  let site;
  try { site = JSON.parse(fs.readFileSync(sitePath, "utf8")); } catch (e) { return { path: "", created: false, gitId: null, isPostsPage: false, dir: "", changed: [] }; }
  const pagesDir = path.join(repoDir, "resources", "pages");
  const pageOf = (gitId) => {
    if (!gitId || !fs.existsSync(pagesDir)) return null;
    for (const d of fs.readdirSync(pagesDir)) {
      try { const r = JSON.parse(fs.readFileSync(path.join(pagesDir, d, "resource.json"), "utf8")); if (r.git_id === gitId) return { ...r, _dir: d }; } catch (e) { /* skip */ }
    }
    return null;
  };
  const existing = pageOf(site.posts_page_git_id);
  if (existing) return { path: normPath(existing.slug), created: false, gitId: existing.git_id, isPostsPage: true, dir: existing._dir, changed: [] };
  const s = String(slug || "blog").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "blog";
  const file = path.join(pagesDir, s, "resource.json");
  let page = null;
  try { page = JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { /* new page */ }
  const created = !page;
  if (!page) {
    page = { schema_version: 1, git_id: `page-${s}-g99blog`, type: "page", slug: s, title: "Blog", status: "publish",
      publication_approved: true, excerpt: "", menu_order: 0, ...(postsPage ? {} : { page_template: "elementor_canvas" }), content: "" };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(page, null, 4) + "\n");
  }
  const changed = created ? [`resources/pages/${s}/resource.json`] : [];
  if (postsPage) {
    site.posts_page_git_id = page.git_id;
    // In the file's own encoding (indent, escaping, last newline), so the diff is the one line that changed.
    require("../../gitops-json").writeJson(sitePath, site);
    changed.push("resources/site.json");
  }
  return { path: normPath(s), created, gitId: page.git_id, isPostsPage: postsPage, dir: s, changed };
}

// The blog's address on the old site, from where /blog/ ends up (nuvo: /blog/ -> /blogs/). "blog" when unknown.
function blogSlugFrom(finalUrl) {
  try { return new URL(finalUrl).pathname.split("/").filter(Boolean)[0] || "blog"; } catch (e) { return "blog"; }
}

// Pages whose Elementor document has no link to the blog yet.
function pagesWithoutLink(repoDir, linkPath) {
  const dir = path.join(repoDir, "resources", "pages");
  if (!fs.existsSync(dir)) return [];
  const want = normPath(linkPath);
  // A link is a url field ("/blogs/") or an href inside an html widget's markup.
  const links = (v) => (typeof v === "string"
    ? (v.startsWith("/") && !/\s/.test(v) ? [v] : [...v.matchAll(/href\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1]))
    : v && typeof v === "object" ? Object.values(v).flatMap(links) : []);
  return fs.readdirSync(dir).filter((d) => {
    const f = path.join(dir, d, "elementor.json");
    if (!fs.existsSync(f)) return false;
    let doc;
    try { doc = JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return true; }
    return !links(doc).some((h) => h.startsWith("/") && normPath(h) === want);
  });
}

function navBrief({ repoDir, blogPath, pages }) {
  return [
    `The site in ${repoDir.replace(/\\/g, "/")} now has a blog at ${blogPath}. Add a "Blog" link to the header navigation`,
    `of these pages' resources/pages/<page>/elementor.json: ${pages.join(", ")}.`,
    `  - Find the header's menu (the links to the site's own pages: /, /services/, /about/, /contact/ …) and add one item`,
    `    "Blog" -> ${blogPath} just before the Contact item (at the end if there is none), written exactly like its`,
    `    siblings: same widget, same settings, a new unique "_id" if the items have one. Do the same in the mobile menu`,
    `    if the header has a separate one.`,
    `  - Change nothing else. Keep the files valid JSON.`,
    ``,
    `When done, reply with one line per page: <page> — added | no header menu found.`,
  ].join("\n");
}

/**
 * Each post's featured image, as the WordPress control plugin needs it: the file in resources/media
 * with its <ref>.json beside it (the plugin's own exporter layout) and "featured_image": "media:<ref>".
 *
 * The agent writes {url, alt}. The plugin reads featured_image only as a string — its Validator calls
 * str_starts_with() on it — so an object rejected the whole commit (tedtest PR 34, 2026-10-06).
 * An image that cannot be fetched is dropped from the post rather than shipped broken: no featured
 * image is what the plugin does with an absent key, and the post still goes out.
 *
 * encode(buf) -> {buf} (WebP) | null; when it gives nothing the original bytes are kept.
 * @returns {Promise<{changed: string[], localised: number, dropped: string[]}>}
 */
async function localiseFeaturedImages({ repoDir, slugs, encode = async () => null, fetchImpl = fetch }) {
  const mediaDir = path.join(repoDir, "resources", "media");
  const out = { changed: [], localised: 0, dropped: [] };
  for (const slug of slugs) {
    const file = path.join(repoDir, "resources", "posts", slug, "resource.json");
    let r;
    try { r = JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { continue; }
    const fi = r.featured_image;
    if (fi == null || typeof fi === "string") continue;
    const url = fi && typeof fi === "object" ? String(fi.url || "") : "";
    let buf = null, ext = "";
    if (/^https?:\/\//i.test(url)) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 30000);
      try {
        const res = await fetchImpl(url, { signal: ctrl.signal, redirect: "follow", headers: { "User-Agent": "G99BlogMigrate/1.0" } });
        if (res.ok) {
          buf = Buffer.from(await res.arrayBuffer());
          ext = (url.split(/[?#]/)[0].match(/\.(jpe?g|png|gif|webp|avif)$/i) || [])[1] || "";
        } else {
          try { await res.body?.cancel(); } catch (_) { /* already drained */ }
        }
      } catch (e) { buf = null; }
      finally { clearTimeout(timer); }
    }
    if (!buf || !buf.length) {
      delete r.featured_image;
      fs.writeFileSync(file, JSON.stringify(r, null, 4) + "\n");
      out.changed.push(`resources/posts/${slug}/resource.json`);
      out.dropped.push(slug);
      continue;
    }
    const webp = await encode(buf).catch(() => null);
    if (webp && webp.buf && webp.buf.length) { buf = webp.buf; ext = "webp"; }
    const ref = `${slug}-featured`.slice(0, 100);
    const name = `${ref}.${(ext || "jpg").toLowerCase().replace("jpeg", "jpg")}`;
    fs.mkdirSync(mediaDir, { recursive: true });
    fs.writeFileSync(path.join(mediaDir, name), buf);
    fs.writeFileSync(path.join(mediaDir, `${ref}.json`),
      JSON.stringify({ ref, file: name, alt: String(fi.alt || ""), caption: "" }, null, 4) + "\n");
    r.featured_image = `media:${ref}`;
    fs.writeFileSync(file, JSON.stringify(r, null, 4) + "\n");
    out.changed.push(`resources/media/${name}`, `resources/media/${ref}.json`, `resources/posts/${slug}/resource.json`);
    out.localised++;
  }
  return out;
}

/**
 * Keep the live site's post addresses. When every migrated post lived under the same folder on the live
 * site (/blog/<slug>/), the beta uses that folder too: site.json's permalink_structure becomes
 * "/blog/%postname%/" and each post's public_url follows. Old links and search results keep working after
 * launch. Posts at the root, under dated paths, or under different folders leave the site as it is.
 * @param {{repoDir: string, posts: {url: string, slug: string}[]}} o
 * @returns {{prefix: string, changed: string[]}}
 */
function matchLivePermalinks({ repoDir, posts }) {
  const out = { prefix: "", changed: [] };
  const prefixes = new Set();
  for (const p of posts || []) {
    let segs;
    try { segs = new URL(p.url).pathname.split("/").filter(Boolean); } catch (e) { return out; }
    if (!segs.length || segs[segs.length - 1].toLowerCase() !== String(p.slug).toLowerCase()) return out;
    prefixes.add(segs.slice(0, -1).join("/").toLowerCase());
  }
  if (prefixes.size !== 1) return out;
  const prefix = [...prefixes][0];
  if (!prefix || !/^[a-z0-9-]+(\/[a-z0-9-]+)?$/.test(prefix) || /(^|\/)\d+(\/|$)/.test(prefix)) return out;
  const sitePath = path.join(repoDir, "resources", "site.json");
  let site;
  try { site = JSON.parse(fs.readFileSync(sitePath, "utf8")); } catch (e) { return out; }
  const structure = `/${prefix}/%postname%/`;
  const json = require("../../gitops-json");
  if (site.permalink_structure !== structure) {
    site.permalink_structure = structure;
    json.writeJson(sitePath, site);
    out.changed.push("resources/site.json");
  }
  for (const p of posts) {
    const rel = `resources/posts/${p.slug}/resource.json`;
    const file = path.join(repoDir, rel);
    let r;
    try { r = JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { continue; }
    const want = `{{SITE_URL}}/${prefix}/${p.slug}/`;
    if (r.public_url !== want) { r.public_url = want; json.writeJson(file, r); out.changed.push(rel); }
  }
  out.prefix = prefix;
  return out;
}

module.exports = { matchLivePermalinks, readPosts, brief, check, wordsOf, slugOfPath, localiseFeaturedImages,
  normPath, knownPaths, unknownLinks, linkRepairBrief, ensureBlogPage, blogSlugFrom, pagesWithoutLink, navBrief };
