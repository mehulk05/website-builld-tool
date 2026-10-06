// Blog posts and the blog page in the site's own header and footer.
//
// Our beta sites carry their header/footer inside each page's Elementor document (page_template
// elementor_canvas), not in the theme. A post has no such document, so WordPress rendered it with the
// theme's bare template: another header, a fallback menu listing every page, no footer. Without Elementor Pro
// there is no Theme Builder for a site-wide header, and the GitOps deploy cannot edit the theme. So each post
// and the blog page get what the pages have: an Elementor canvas document with the front page's own page CSS,
// header and footer around the post.
//
// The Claude agent writes those documents (brief below, rules in lib/gitops/elementor-agent/RULES.md); this
// file only finds the front page's header/footer and checks what the agent wrote.

const fs = require("fs");
const path = require("path");

const walk = (v, fn) => { if (Array.isArray(v)) v.forEach((x) => walk(x, fn)); else if (v && typeof v === "object") { fn(v); Object.values(v).forEach((x) => walk(x, fn)); } };

const isCssBlock = (el) => (el.settings && el.settings._title === "Page CSS")
  || (Array.isArray(el.elements) && el.elements.length === 1 && el.elements[0].widgetType === "html"
    && /^\s*<div hidden[^>]*>\s*<style/i.test(String((el.elements[0].settings || {}).html || "")));

function siteLinks(el) {
  const out = [];
  walk(el, (o) => {
    if (o.link && typeof o.link.url === "string" && o.link.url.startsWith("/")) out.push(o.link.url);
    if (typeof o.html === "string") for (const m of o.html.matchAll(/href\s*=\s*["'](\/[^"']*)["']/gi)) out.push(m[1]);
  });
  return out;
}

/** The front page's page CSS, header (the first section with a menu) and footer (the last section), or null. */
function chromeOf(doc) {
  const els = (doc && doc.elements) || [];
  const css = els.find(isCssBlock) || null;
  const body = els.filter((e) => e !== css);
  if (body.length < 3) return null;
  const header = body.slice(0, 3).find((e) => siteLinks(e).length >= 2) || null;
  const footer = body[body.length - 1];
  if (!header || header === footer) return null;
  return { css, header, footer };
}

/** The front page's Elementor document file, from site.json's front_page_git_id (or the page slugged home). */
function frontPageFile(repoDir) {
  const res = path.join(repoDir, "resources");
  let front = null; try { front = JSON.parse(fs.readFileSync(path.join(res, "site.json"), "utf8")).front_page_git_id; } catch (e) { /* none */ }
  let found = null;
  for (const d of fs.existsSync(path.join(res, "pages")) ? fs.readdirSync(path.join(res, "pages")) : []) {
    try {
      const r = JSON.parse(fs.readFileSync(path.join(res, "pages", d, "resource.json"), "utf8"));
      if (r.git_id === front) return { dir: d, file: path.join(res, "pages", d, "elementor.json") };
      if (!found && r.slug === "home") found = { dir: d, file: path.join(res, "pages", d, "elementor.json") };
    } catch (e) { /* skip */ }
  }
  return found;
}

function brief({ repoDir, front, chrome, slugs, blogDir, rulesPath }) {
  const ids = [chrome.css && chrome.css.id, chrome.header.id, chrome.footer.id].filter(Boolean);
  return [
    `Blog posts on this WordPress site render with the theme's bare template, so they do not look like the rest of the`,
    `site. Give them — and the blog page — the site's own header and footer. The site is in ${repoDir.replace(/\\/g, "/")}.`,
    ``,
    `READ FIRST: resources/pages/${front}/elementor.json — the front page. Its top-level containers with ids`,
    `${ids.join(", ")} are the page CSS, the header and the footer. Copy those three containers EXACTLY (same ids,`,
    `same settings, same children): the page CSS targets those ids. Also copy its "document_settings".`,
    ...(rulesPath ? [`Read ${rulesPath.replace(/\\/g, "/")} too: its widget, image and responsive rules apply to what you write.`] : []),
    ``,
    `FOR EACH POST (${slugs.length}): resources/posts/<slug>/ for ${slugs.join(", ")}`,
    `  - Write elementor.json: {"schema_version":1,"elementor_version":"3","document_settings":<the front page's>,`,
    `    "elements":[<page CSS>, <header>, <one body container>, <footer>]}.`,
    `  - The body: boxed (1180px), a row on desktop that stacks on phones. Main column (about two thirds): the date and`,
    `    categories small above the title, the title as an h1 heading widget, the featured image as an image widget whose`,
    `    image is {"url":"","id":"<featured_image from resource.json, e.g. media:x>","alt":"<that media's alt>"} (only`,
    `    when the post has one), then the post's "content" HTML in ONE text-editor widget — the words exactly as they are.`,
    `    Sidebar (about a third): a search form (<form action="/" method="get"> with input name="s"), "Recent Posts"`,
    `    linking 5 other posts (/<slug>/), and "Categories" linking /category/<slug>/.`,
    `  - Style the body with the front page's own fonts, colours and spacing (read them off its widgets), so it reads as`,
    `    the same site as the header. Put any CSS you need in an html widget's <style> scoped to a class on the body.`,
    `  - Every id you add is new: 7 hex characters, unique in the file.`,
    `  - In resource.json set "page_template": "elementor_canvas" and "builder": "elementor". Change nothing else.`,
    ...(blogDir ? [
      ``,
      `THE BLOG PAGE: resources/pages/${blogDir}/elementor.json, same frame (page CSS, header, body, footer). The body: an`,
      `  h1 "Blog", then a card per post in resources/posts/ (all of them, newest "date" first): the featured image as an`,
      `  image widget (media ref as above) linking to the post, the title as a heading linking to /<slug>/, a short excerpt`,
      `  and a "Read more" button. Three cards a row on desktop, two on tablet, one on phones.`,
    ] : []),
    ``,
    `Write valid JSON only, no backslash-escaped quotes inside HTML attributes you add. When done, reply with one line per`,
    `file: <path> — written.`,
  ].join("\n");
}

const wordsOf = (html) => String(html || "").replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ")
  .replace(/&[a-z#0-9]+;/gi, " ").split(/\s+/).filter((w) => /[a-z0-9]/i.test(w)).length;

/**
 * What the agent wrote, checked: valid JSON, the front page's header first and footer last, the post's words all
 * there (within 2%), its featured image as a media ref, the canvas template set. One problem list per file.
 */
function check({ repoDir, chrome, slugs, blogDir }) {
  const res = path.join(repoDir, "resources");
  const out = [];
  const frame = (doc) => {
    const top = (doc.elements || []).map((e) => e.id);
    const p = [];
    if (top[0] !== (chrome.css ? chrome.css.id : chrome.header.id)) p.push("does not start with the front page's page CSS/header");
    if (!top.includes(chrome.header.id)) p.push("the front page's header is missing");
    if (top[top.length - 1] !== chrome.footer.id) p.push("does not end with the front page's footer");
    return p;
  };
  for (const slug of slugs) {
    const dir = path.join(res, "posts", slug);
    const problems = [];
    try {
      const r = JSON.parse(fs.readFileSync(path.join(dir, "resource.json"), "utf8"));
      const doc = JSON.parse(fs.readFileSync(path.join(dir, "elementor.json"), "utf8"));
      problems.push(...frame(doc));
      if (r.page_template !== "elementor_canvas") problems.push("resource.json has no elementor_canvas template");
      let text = ""; walk(doc, (o) => { if (o.widgetType === "text-editor" && o.settings) text += " " + (o.settings.editor || ""); });
      const want = wordsOf(r.content), got = wordsOf(text);
      if (want && got < want * 0.98) problems.push(`${got} words in the document, the post has ${want}`);
      if (typeof r.featured_image === "string" && !JSON.stringify(doc).includes(`"${r.featured_image}"`)) problems.push(`featured image ${r.featured_image} not used`);
    } catch (e) {
      problems.push(fs.existsSync(path.join(dir, "elementor.json")) ? `unreadable (${e.message.slice(0, 80)})` : "elementor.json not written");
    }
    out.push({ file: `resources/posts/${slug}`, slug, problems });
  }
  if (blogDir) {
    const problems = [];
    try { problems.push(...frame(JSON.parse(fs.readFileSync(path.join(res, "pages", blogDir, "elementor.json"), "utf8")))); }
    catch (e) { problems.push("elementor.json not written or unreadable"); }
    out.push({ file: `resources/pages/${blogDir}`, slug: null, problems });
  }
  return out;
}

/** A post the agent could not frame goes back to the theme's template: a plain post beats a broken one. */
function revert(repoDir, slug) {
  const dir = path.join(repoDir, "resources", "posts", slug);
  fs.rmSync(path.join(dir, "elementor.json"), { force: true });
  try {
    const r = JSON.parse(fs.readFileSync(path.join(dir, "resource.json"), "utf8"));
    delete r.page_template; r.builder = "classic";
    fs.writeFileSync(path.join(dir, "resource.json"), JSON.stringify(r, null, 4) + "\n");
  } catch (e) { /* nothing to restore */ }
}

module.exports = { chromeOf, frontPageFile, brief, check, revert, siteLinks };
