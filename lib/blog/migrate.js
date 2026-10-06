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
  const fetchText = async (u) => (await fetchOnce(u)) || (await new Promise((r) => setTimeout(r, 2000)), await fetchOnce(u));
  const out = [];
  for (const p of posts) {
    const slug = p.slug || slugOfPath(p.url);
    const origin = new URL(p.url).origin;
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
      out.push({ slug, url: p.url, from: "none", words: null, error: "could not be read" });
    }
    log(`read ${out.length}/${posts.length}: ${slug} (${out[out.length - 1].from})`);
  }
  return out;
}

/** The agent's brief for one batch of posts. */
function brief({ posts, srcDir, repoDir, liveOrigin, betaOrigin, example }) {
  return [
    `You are moving blog posts from a client's current website (${liveOrigin}) to their new beta site (${betaOrigin}).`,
    `The new site is a WordPress site managed from a Git repository. You write files only; nothing else.`,
    ``,
    `SOURCE FILES (read each one): ${srcDir.replace(/\\/g, "/")}`,
    ...posts.map((p) => `  - ${p.slug}.${p.from === "rest" ? "json" : "html"}   (from ${p.url})`),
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
function check({ posts, repoDir }) {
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
      row.problems = problems; row.ok = problems.length === 0;
    } catch (e) {
      row.problems = [fs.existsSync(dir) ? `unreadable files (${e.message.slice(0, 80)})` : "not written"];
    }
    return row;
  });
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

module.exports = { readPosts, brief, check, wordsOf, slugOfPath, localiseFeaturedImages };
