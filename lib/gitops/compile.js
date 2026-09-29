// GitOps resource compiler — turns the generated GEN/site pages into the G99
// GitOps `resources/` format (mcptest2.gogroth.com template): per page a folder
// resources/pages/<slug>/{resource.json, elementor.json, seo.json}.
//
// Format facts (verified against mcptest2 repo + g99-control plugin source):
// - The reconciler resolves "media:<ref>" only in STRUCTURED fields ({url,id}
//   image objects, featured_image) — raw <img src> inside an `html` widget is
//   NOT rewritten (MediaResolver::resolvePlaceholders uses str_starts_with, so
//   it cannot see a ref in the middle of a string). Images therefore reference
//   their absolute source URL — a hotlink — unless they sit in a control;
//   assets/img/* local paths are mapped back via GEN/site/assets/img-map.json.
//   GITOPS_IMAGE_CONTROLS=on lifts a section's backdrop into the container's
//   background_image control, which the pre-release image pass can then localise.
// - `html` widgetType is already used by real pages in the repo → accepted.
// - page_template "elementor_canvas" renders WITHOUT the site's Elementor
//   theme-builder header/footer, so our pages (which carry their own chrome)
//   don't get double headers.
// - git_id must stay stable per WordPress object: when the target repo already
//   has resources/pages/<slug>/resource.json we REUSE its git_id so the import
//   updates the page in place instead of delete+create.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

// Elementor element ids: 7-char hex, stable per slug+role so re-deploys diff clean.
const eid = (...parts) => crypto.createHash("md5").update(parts.join("|")).digest("hex").slice(0, 7);

const PAGES = [
  { file: "index.html", slug: "home", title: "Home" },
  { file: "services.html", slug: "services", title: "Services" },
  { file: "about.html", slug: "about", title: "About" },
  { file: "contact.html", slug: "contact", title: "Contact" },
];

// Internal links: generated pages link to *.html; on WordPress they are /slug/.
function rewriteLinks(html) {
  // The sitegen agent sometimes writes its own work folder into links
  // (href="/tmp/g99-agent-site/run-<n>/about.html"); reduce those to the file name first.
  let h = html.replace(/href="[^"]*?g99-agent-site[\\/]run-\d+[\\/]/g, 'href="');
  const map = { "index.html": "/", "services.html": "/services/", "about.html": "/about/", "team.html": "/about/", "contact.html": "/contact/" };
  for (const [f, to] of Object.entries(map)) h = h.split(`href="${f}"`).join(`href="${to}"`);
  // Any other generated page (service pages): medical-weight-loss.html -> /medical-weight-loss/
  h = h.replace(/href="([a-z0-9][a-z0-9-]*)\.html(#[^"]*)?"/g, (m, slug, hash) => `href="/${slug}/${hash || ""}"`);
  return h;
}

// assets/img/<md5>.<ext> → original absolute URL (from localizeImages' map).
function unlocalizeImages(html, imgMap) {
  let h = html;
  for (const [local, url] of Object.entries(imgMap)) h = h.split(local).join(url);
  return h;
}

// A card grid sometimes gets the same photo in two slots. Replace repeat
// <img src> occurrences with images from the site's own harvested set that the
// page isn't using yet (decor/logo/svg excluded). Only <img> tags — CSS
// backgrounds are shared chrome and are meant to repeat.
function dedupeImages(html, imgMap) {
  const DECOR = /logo|icon|favicon|sprite|\.svg(\?|$)/i;
  const used = new Set([...html.matchAll(/<img\b[^>]*\bsrc=["']([^"']+)["']/gi)].map((m) => m[1]));
  const spare = Object.values(imgMap).filter((u) => !used.has(u) && !DECOR.test(u));
  const seen = new Set();
  return html.replace(/(<img\b[^>]*\bsrc=["'])([^"']+)(["'])/gi, (m, pre, src, post) => {
    if (!seen.has(src) || DECOR.test(src)) { seen.add(src); return m; }
    const alt = spare.shift();
    if (!alt) return m;
    seen.add(alt);
    return pre + alt + post;
  });
}

function splitHtml(html) {
  const styles = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join("\n");
  // Google Fonts must survive without any "&" — WordPress HTML-escapes the stored
  // custom_css ("&"→"&amp;", ">"→"&gt;"), which breaks multi-family URLs. One
  // @import per family, no query separators.
  const fontHrefs = [...html.matchAll(/<link[^>]+href=["'](https:\/\/fonts\.googleapis\.com\/css2?[^"']+)["']/gi)].map((m) => m[1].replace(/&amp;/g, "&"));
  const families = new Set();
  for (const u of fontHrefs) for (const m of u.matchAll(/family=([^&]+)/g)) families.add(m[1]);
  const imports = [...families].map((f) => `@import url('https://fonts.googleapis.com/css2?family=${f}');`).join("\n");
  let body = (html.match(/<body[^>]*>([\s\S]*?)<\/body>/i) || [, html])[1];
  // The import runs with no WP user → no unfiltered_html → Elementor kses-strips
  // <style>/<script> TAGS from widget html (their inner text then renders as page
  // text — the "CSS printed on the page" bug). So: no tags in the widget at all.
  // CSS ships via document_settings.custom_css; scripts are dropped, with a
  // no-JS override so reveal-on-scroll content is never left hidden.
  body = body.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<style[\s\S]*?<\/style>/gi, "");
  body = unwrapMain(body);   // position classes baked in → sections become splittable
  const noJs = "\n[data-reveal]{opacity:1!important;transform:none!important}\n";
  // WordPress stores Additional CSS through wp_slash()/wp_unslash(), which eats a
  // lone backslash: content:"\201C" comes back as content:"201C" and the plugin's
  // exact-match verify then rolls the whole deploy back. Decode CSS unicode
  // escapes to the literal character (\201C → “) so no backslash ships at all.
  // Keep the stylesheet plain ASCII too: WordPress round-trips Additional CSS
  // through kses + wp_slash and the plugin then compares the stored string byte
  // for byte, so every character that WP might re-encode is a rollback risk.
  // Comments go (they only carried em-dashes), and typographic glyphs become
  // their ASCII equivalents — content:"“" is emitted as content:'"'.
  const deEscape = (s) => s
    .replace(/\\([0-9a-fA-F]{2,6})\s?/g, (m, hex) => { const ch = String.fromCodePoint(parseInt(hex, 16)); return /["'\\]/.test(ch) ? "" : ch; })
    .replace(/\\/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(["'])[\u201C\u201D]\1/g, "'\"'")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[^\x00-\x7F]/g, "");
  // The stored custom_css gets HTML-escaped: ">" becomes "&gt;" and kills every
  // child-combinator rule (.cards>* etc.). Our markup nests exactly one level in
  // those spots, so the descendant combinator is a safe equivalent.
  const css = deEscape((imports + "\n" + classifyMainCss(styles) + noJs).replace(/\s*>\s*(?=[^{}]*\{)/g, " "));
  return { css, body };
}

// Split the page body into its top-level elements (header, each <section>, the
// marquee strips between them, footer) with a small balanced-tag scanner, so
// each one can become its own Elementor container — editable per-section in
// the WP editor instead of one giant blob.
const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
function topLevelChunks(body) {
  const chunks = [];
  let depth = 0, start = -1;
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;
  let m;
  while ((m = re.exec(body))) {
    const closing = !!m[1], tag = m[2].toLowerCase();
    if (VOID_TAGS.has(tag) || /\/\s*$/.test(m[3])) continue;   // void / self-closing: no depth change
    if (!closing) {
      if (depth === 0) start = m.index;
      depth++;
    } else {
      depth = Math.max(0, depth - 1);
      if (depth === 0 && start > -1) {
        chunks.push(body.slice(start, m.index + m[0].length));
        start = -1;
      }
    }
  }
  return chunks.filter((c) => c.trim());
}

// Sub-pages wrap their sections in <main>, whose CSS uses sibling-positional
// selectors (main>section+section, nth-of-type(even), :not(:first-child)) for
// alternating tints and separators. Those only work when the sections stay
// siblings in one block — which blocked per-section splitting. So: bake the
// position into classes on each section, rewrite the CSS to those classes, and
// unwrap <main> so every section becomes its own top-level (splittable) chunk.
function addClass(tagHtml, cls) {
  return /\bclass=["']/.test(tagHtml)
    ? tagHtml.replace(/\bclass=(["'])/, `class=$1${cls} `)
    : tagHtml.replace(/^<([a-zA-Z0-9-]+)/, `<$1 class="${cls}"`);
}
function unwrapMain(body) {
  const m = body.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  if (!m) return body;
  const chunks = topLevelChunks(m[1]);
  if (!chunks.length) return body;
  let secIdx = 0;
  const annotated = chunks.map((c) => {
    if (!/^<section\b/i.test(c)) return c;
    const classes = ["g99-sec"];
    if (secIdx > 0) classes.push("g99-sec-next");        // section+section / :not(:first-child)
    if (secIdx % 2 === 1) classes.push("g99-sec-even");  // nth-of-type(even) = 2nd, 4th…
    secIdx++;
    return c.replace(/^<section\b[^>]*>/i, (tag) => addClass(tag, classes.join(" ")));
  });
  return body.replace(m[0], annotated.join("\n"));
}
function classifyMainCss(css) {
  return css
    .replace(/main\s*>\s*section\s*\+\s*section/g, ".g99-sec-next")
    .replace(/main\s*>\s*section:nth-of-type\(even\)/g, ".g99-sec-even")
    .replace(/main\s*>\s*section:not\(:first-child\)/g, ".g99-sec-next")
    .replace(/main\s*>\s*section/g, ".g99-sec");
}

// Human name for the Elementor navigator: Header / Hero / Specialties / Footer…
function chunkTitle(chunk, i) {
  const tag = (chunk.match(/^<([a-zA-Z0-9-]+)/) || [, ""])[1].toLowerCase();
  if (tag === "header") return "Header";
  if (tag === "footer") return "Footer";
  const id = (chunk.match(/\bid=["']([^"']+)["']/) || [, ""])[1];
  if (id) return id.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  const h = (chunk.match(/<h[12][^>]*>([\s\S]*?)<\/h[12]>/i) || [, ""])[1].replace(/<[^>]+>/g, "").trim();
  if (h) return h.slice(0, 40);
  const cls = ((chunk.match(/\bclass=["']([^"']+)/i) || [, ""])[1] || "").split(/\s+/).find((c) => c && !/^g99-/.test(c));
  return cls ? cls.replace(/[-_]+/g, " ") : `Section ${i + 1}`;
}

// ---- images into Elementor media controls -----------------------------------
// g99-control's MediaResolver resolves "media:<ref>" in exactly two shapes: a
// whole string, or an object whose `id` is one — the Elementor media control
// {url, id, size, alt, source}, whose `url` it then rewrites to the real
// attachment URL. It never looks inside markup, so an <img src> in an html
// widget can be localised on disk and still have nothing to point at.
//
// Every generated section puts its photo in a dedicated wrapper —
// <div class="c-hero__media"><img ...></div> — so a section whose photo is
// really a backdrop can hand it to the container and drop the wrapper. The
// pre-release image pass then localises it like any other control.
//
// Off by default: this removes an element the section's own CSS was written
// around, so it changes rendering and wants a real Elementor render per template
// before it becomes how every site is built.
const MEDIA_CONTROLS = String(process.env.GITOPS_IMAGE_CONTROLS || "").toLowerCase() === "on";
// The tool a review link points back at. Set GITOPS_REVIEW_TOOL to the tool's
// public origin to ship the content-review loader on every generated page;
// opts.reviewTool overrides it per build. Unset means no carrier at all, so a
// build that has not asked for one is byte-for-byte unchanged.
const REVIEW_TOOL = String(process.env.GITOPS_REVIEW_TOOL || "").trim();

// The content-review widget, delivered as page CONTENT because a GitOps site
// cannot take a plugin: the deployer promotes only g99-control and its loader
// (MuPluginUpdater::managesRepoPath), so an mu-plugin written beside them merges
// into git and never runs. installReviewPlugin() refuses such a site for exactly
// that reason.
//
// A <script> inside an html widget DOES survive the reconcile — verified
// 2026-09-09 by reconciling one into a local WordPress and watching it execute.
// The kses note further down is about post_content, which is a different path:
// an html widget lives in _elementor_data, which is postmeta, and WordPress
// hangs its kses filters on content_save_pre. Nothing registers a sanitize
// callback for that meta key and the engine never calls wp_kses.
//
// What ships is a LOADER, not the widget. The widget is 49KB, and putting it on
// every page of every site for a feature one reviewer uses for two hours is not
// a trade worth making. Until a page is opened through a review link this makes
// no request, defines no global and renders nothing.
function reviewCarrier(tool) {
  const base = String(tool || "").replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(base)) return null;
  // Assembled as one line on purpose: this becomes a JSON string in every
  // page's elementor.json, where a newline is only bytes.
  const js = [
    "(function(){",
    "var T=" + JSON.stringify(base) + ",K='g99r',t=null;",
    // The token rides the URL for exactly one request, then moves to
    // sessionStorage and is scrubbed from the address bar — so it stays out of
    // history, the referrer, and any screenshot the reviewer takes.
    "try{var m=location.search.match(/[?&]g99r=([^&]*)/);",
    "if(m){t=decodeURIComponent(m[1]);sessionStorage.setItem(K,t);",
    "var q=location.search.replace(/([?&])g99r=[^&]*(&|$)/,'$1').replace(/[?&]$/,'');",
    "history.replaceState(null,'',location.pathname+q+location.hash);}",
    "else{t=sessionStorage.getItem(K);}}catch(e){}",
    "if(!t)return;",
    // The tool is the only judge of a token. A forged or expired one comes back
    // {ok:false} and this stops here, having rendered nothing.
    "fetch(T+'/api/webhook/review/verify?t='+encodeURIComponent(t),{credentials:'omit',headers:{'ngrok-skip-browser-warning':'1'}})",
    ".then(function(r){return r.json();}).then(function(d){",
    "if(!d||!d.ok){try{sessionStorage.removeItem(K);}catch(e){}return;}",
    // CFG.token is what puts review-widget.js into its direct-to-tool transport:
    // credentials omitted, the token as the credential, no WordPress REST proxy
    // and no nonce — which is precisely what a site with no plugin can offer.
    "window.G99_REVIEW={reviewer:d.reviewer,path:location.pathname,rest:T+'/api/webhook/review',token:t};",
    "var s=document.createElement('script');s.src=T+'/review-widget.js';s.async=true;document.body.appendChild(s);",
    "}).catch(function(){});",
    "})();",
  ].join("");
  return '<div hidden data-g99-review><script>' + js + '</script></div>';
}

// The substring of `html` starting at `from` that closes the element opening
// there, brace-... tag-depth aware so a nested <div> does not end it early.
function balancedFrom(html, from) {
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;
  re.lastIndex = from;
  let depth = 0, m;
  while ((m = re.exec(html))) {
    const closing = !!m[1], tag = m[2].toLowerCase();
    if (VOID_TAGS.has(tag) || /\/\s*$/.test(m[3])) continue;
    depth += closing ? -1 : 1;
    if (depth === 0) return html.slice(from, m.index + m[0].length);
  }
  return null;
}

// A section with exactly ONE "__media" wrapper holding exactly ONE <img> is a
// backdrop. Anything else — a five-card grid, a gallery — has images that are
// content in their own right, and a container has only one background, so those
// are left in markup for now.
function liftSectionBackground(chunk) {
  const wrappers = [...chunk.matchAll(/<div\b[^>]*\bclass=["'][^"']*__media[^"']*["'][^>]*>/gi)];
  if (wrappers.length !== 1) return null;
  const block = balancedFrom(chunk, wrappers[0].index);
  if (!block) return null;
  const tags = block.match(/<img\b[^>]*>/gi) || [];
  if (tags.length !== 1) return null;
  const src = (tags[0].match(/\ssrc\s*=\s*["']([^"']+)["']/i) || [])[1] || "";
  if (!/^https?:\/\//i.test(src)) return null;
  const alt = (tags[0].match(/\salt\s*=\s*["']([^"']*)["']/i) || [])[1] || "";
  return {
    html: chunk.slice(0, wrappers[0].index) + chunk.slice(wrappers[0].index + block.length),
    // `id` is empty here on purpose: compile only puts the photo somewhere a ref
    // CAN live. The pre-release image pass downloads it, writes
    // resources/media/<ref>.{webp,json} and fills the id in.
    settings: {
      background_background: "classic",
      background_image: { url: src, id: "", size: "", alt, source: "library" },
      background_size: "cover",
      background_position: "center center",
      background_repeat: "no-repeat",
    },
  };
}

function elementorDoc(slug, css, body, cssInline = false, reviewTool = "") {
  const chunks = topLevelChunks(body);
  const parts = chunks.length ? chunks : [body];   // scanner failure → whole page (never drop content)
  if (cssInline) parts.unshift(`<div hidden data-g99-css><style>\n${css}\n</style></div>`);
  // Last, so the widget it loads finds a finished page. Appended rather than
  // unshifted for that reason alone — it renders nothing either way.
  const carrier = reviewCarrier(reviewTool);
  if (carrier) parts.push(carrier);
  return {
    schema_version: 1,
    elementor_version: "3",
    // Elementor Pro page-level Custom CSS — stored in _elementor_page_settings,
    // printed by Pro's CSS file manager, and NOT subject to the html-widget kses.
    document_settings: { custom_css: css },
    elements: parts.map((chunk, i) => {
      const lifted = MEDIA_CONTROLS ? liftSectionBackground(chunk) : null;
      const html = lifted ? lifted.html : chunk;
      return {
        id: eid(slug, "sec", String(i)),
        elType: "container",
        settings: {
          _title: chunkTitle(chunk, i),
          flex_direction: "column",
          content_width: "full",
          padding: { unit: "px", top: "0", right: "0", bottom: "0", left: "0", isLinked: false },
          ...(lifted ? lifted.settings : {}),
        },
        elements: [
          {
            id: eid(slug, "html", String(i)),
            elType: "widget",
            settings: { html },
            elements: [],
            widgetType: "html",
          },
        ],
        isInner: false,
      };
    }),
  };
}

// Split a stylesheet into top-level pieces: @import statements, plain rules and
// whole @media blocks (brace-depth aware, so nested rules stay with their block).
function cssBlocks(css) {
  const blocks = [];
  let depth = 0, paren = 0, start = 0;
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (c === "(") paren++;
    else if (c === ")") paren = Math.max(0, paren - 1);
    else if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth <= 0) { depth = 0; blocks.push(css.slice(start, i + 1).trim()); start = i + 1; }
    } else if (c === ";" && depth === 0 && paren === 0) {
      // Statement end (@import / @charset). The paren guard matters: a Google
      // Fonts URL carries ";" between font weights inside url(...), and splitting
      // there truncated the @import mid-URL.
      blocks.push(css.slice(start, i + 1).trim()); start = i + 1;
    }
  }
  const tail = css.slice(start).trim();
  if (tail) blocks.push(tail);
  return blocks.filter(Boolean);
}

// One site-wide stylesheet for all pages. Page-level custom_css is an Elementor
// PRO feature — on a site running free Elementor it is stored but never printed,
// which renders every page unstyled. The Customizer's "Additional CSS"
// (resources/custom-css.css → wp_update_custom_css_post) is WordPress core, so
// it works on every site. @imports are hoisted: CSS requires them first.
function mergeCss(cssList) {
  const imports = [], rules = [], seen = new Set();
  for (const css of cssList) {
    for (const b of cssBlocks(css)) {
      if (seen.has(b)) continue;
      seen.add(b);
      (b.startsWith("@import") ? imports : rules).push(b);
    }
  }
  return imports.concat(rules).join("\n");
}

function resourceDoc(slug, title, existingGitId, pageTemplate = "elementor_canvas") {
  return {
    schema_version: 1,
    git_id: existingGitId || `page-${slug}-g99gen`,
    type: "page",
    slug,
    title,
    status: "publish",
    publication_approved: true,
    excerpt: "",
    menu_order: 0,
    page_template: pageTemplate,
    content: "",
  };
}

function seoDoc(title, biz) {
  const name = biz.business_name || "";
  const loc = biz.location || "";
  return {
    schema_version: 1,
    provider: "rank_math",
    fields: {
      rank_math_title: `${title === "Home" ? name : title + " | " + name}${loc ? " | " + loc.split(",")[0] : ""}`.slice(0, 70),
      rank_math_description: (biz.tagline || biz.about_blurb || `${name} — premium medical aesthetics${loc ? " in " + loc : ""}.`).slice(0, 160),
    },
  };
}

/**
 * Compile GEN/site → map of repo-relative resource files.
 * @param {string} siteDir           GEN/site
 * @param {object} biz               onboarding answers (business_name, location, tagline)
 * @param {function} existingGitId   (slug) => git_id|null — from the cloned target repo
 * @returns {{files: Map<string,string>, pages: string[]}}
 */
// The review tool loads from a carrier widget at the very end of each page. An
// agent-written document doesn't include one, so append it exactly as
// elementorDoc() does — otherwise converted pages would lose client feedback.
function withReviewCarrier(doc, slug, reviewTool) {
  const carrier = reviewCarrier(reviewTool);
  if (!carrier) return doc;
  return {
    ...doc,
    elements: [...doc.elements, {
      id: eid(slug, "sec", "review"),
      elType: "container",
      settings: {
        _title: "Review tool",
        flex_direction: "column",
        content_width: "full",
        padding: { unit: "px", top: "0", right: "0", bottom: "0", left: "0", isLinked: false },
      },
      elements: [{ id: eid(slug, "html", "review"), elType: "widget", settings: { html: carrier }, elements: [], widgetType: "html" }],
      isInner: false,
    }],
  };
}

/**
 * The pages to ship, each with its HTML already prepared for WordPress: local
 * images mapped back to their source URLs, repeated photos swapped, and internal
 * links rewritten to /slug/. The Elementor agent converts exactly this HTML.
 */
function pageSources(siteDir, list = PAGES) {
  const mapFile = path.join(siteDir, "assets", "img-map.json");
  const imgMap = fs.existsSync(mapFile) ? JSON.parse(fs.readFileSync(mapFile, "utf8")) : {};
  const out = [];
  for (const p of list) {
    const src = path.join(siteDir, p.file);
    if (!fs.existsSync(src)) continue;
    const html = rewriteLinks(dedupeImages(unlocalizeImages(fs.readFileSync(src, "utf8"), imgMap), imgMap));
    out.push({ ...p, html });
  }
  return out;
}

function compileGitops(siteDir, biz, existingGitId = () => null, opts = {}) {
  const pageTemplate = opts.pageTemplate || "elementor_canvas";
  // cssInline: carry the stylesheet inside the page itself, in a hidden wrapper
  // (<div hidden><style>…</style></div>). A <style> tag survives only where the
  // importer is allowed unfiltered HTML; where it is stripped, the leftover CSS
  // text stays inside the hidden div instead of printing across the page — so
  // this is safe to attempt on a site whose Additional CSS channel is unusable.
  const cssInline = !!opts.cssInline;
  // The explicit option wins, so one build can differ from the deployment default.
  const reviewTool = opts.reviewTool !== undefined ? String(opts.reviewTool || "") : REVIEW_TOOL;
  // Native-widget documents written by the Elementor agent (lib/gitops/elementor-agent),
  // keyed by slug. A page without one keeps the html-widget document below.
  const agentDocs = opts.agentDocs || {};
  // opts.pages: ship these pages instead of the four core ones ({file, slug, title}).
  // opts.pagesOnly: write nothing site-wide (stylesheet, JS snippets) — a services
  // push must touch only its own page folders, never what the core push shipped.
  const list = opts.pages || PAGES;
  const files = new Map();
  const pages = [];
  const cssList = [];
  for (const p of pageSources(siteDir, list)) {
    const { css, body } = splitHtml(p.html);
    cssList.push(css);
    const dir = `resources/pages/${p.slug}`;
    const doc = agentDocs[p.slug]
      ? withReviewCarrier(agentDocs[p.slug], p.slug, reviewTool)
      : elementorDoc(p.slug, css, body, cssInline, reviewTool);
    files.set(`${dir}/elementor.json`, JSON.stringify(doc, null, 4));
    files.set(`${dir}/resource.json`, JSON.stringify(resourceDoc(p.slug, p.title, existingGitId(p.slug), pageTemplate), null, 4));
    files.set(`${dir}/seo.json`, JSON.stringify(seoDoc(p.title, biz), null, 4));
    pages.push(p.slug);
  }
  if (!pages.length) throw new Error("gitops compile: no pages found in " + siteDir);
  if (opts.pagesOnly) return { files, pages };
  files.set("resources/custom-css.css", mergeCss(cssList));
  // Site-wide JavaScript (e.g. the designgen premium motion engine), shipped as
  // one global snippet (body_end, all pages) rather than per page. Only emitted
  // when the engine wrote assets/site.js, so other engines (webgen) are
  // unaffected.
  //
  // This used to say a <script> in an html widget is kses-stripped. It is not,
  // and the distinction matters: an html widget lives in _elementor_data, which
  // is postmeta and never kses-filtered (see reviewCarrier — verified by
  // reconciling one into a real WordPress). It is the CPT body below that is
  // post_content, which IS filtered, and that is why the JS here is stored raw
  // and wrapped at output time. One global snippet still beats the same bytes
  // on every page, so this stays the right channel for site-wide JS regardless.
  const siteJsFile = path.join(siteDir, "assets", "site.js");
  if (fs.existsSync(siteJsFile)) {
    // Raw JS in both snippets, NOT wrapped in <script>: the reconcile writes
    // post_content without unfiltered_html, so kses would strip a stored tag.
    // The carrier wraps at output time (WPCode natively; elementor_snippet via
    // the g99-control wp_footer hook).
    const js = fs.readFileSync(siteJsFile, "utf8");
    // PRIMARY channel: WPCode (free, Elementor-Pro-independent, admin-audited).
    // Renders on any site with the WPCode plugin once g99-control's
    // CptSyncConfig::POST_TYPES includes "wpcode" (canonical rollout).
    files.set("resources/cpt/wpcode/g99-site-js/cpt.json", JSON.stringify({
      schema_version: 1,
      git_id: "cpt-wpcode-g99-site-js",
      type: "wpcode",
      slug: "g99-site-js",
      title: "G99 generated site JavaScript",
      status: "publish",
      content: js,
      meta: { _wpcode_code_type: "js", _wpcode_location: "site_wide_footer", _wpcode_auto_insert: "1", _wpcode_priority: "10" },
      media: [],
    }, null, 4));
    // LEGACY channel: Elementor Pro Custom Code — kept so sites already running
    // motion through it (self-healed g99-control wp_footer, e.g. mcptest2) keep
    // working. Importers skip whichever type their site doesn't support.
    files.set("resources/cpt/elementor_snippet/g99-site-js/cpt.json", JSON.stringify({
      schema_version: 1,
      git_id: "cpt-elementor-snippet-g99-site-js",
      type: "elementor_snippet",
      slug: "g99-site-js",
      title: "G99 generated site JavaScript",
      status: "publish",
      content: js,
      meta: { _elementor_location: "body_end", _elementor_conditions: ["include/general"] },
      media: [],
    }, null, 4));
  }
  return { files, pages };
}

// elementorDoc and liftSectionBackground are exported so the image-control
// conversion can be exercised against a real page without running a build.
module.exports = { compileGitops, pageSources, elementorDoc, liftSectionBackground, topLevelChunks, reviewCarrier };
