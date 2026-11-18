// A WordPress export file (Tools → Export → Posts, "WXR") read into the same record the blog migration
// saves from the live site's REST API. The route for a live site that blocks our server: the site owner
// exports, someone uploads, and the posts go through the same dry run → check → push.
// Only published posts are taken; drafts, pages and attachments stay out (attachments only give the
// featured image's URL).

const cheerio = require("cheerio");

const slugOfPath = (p) => String(p || "").replace(/\/+$/, "").split("/").pop().toLowerCase()
  .replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");

/**
 * @param {string} xml the export file's text
 * @returns {{ site: string, posts: object[], skipped: { drafts: number, other: number } }}
 *   posts: { url, slug, title, record } — record has the REST-shaped fields readPosts saves.
 */
function parseWxr(xml) {
  const text = String(xml || "");
  if (!/<rss[\s>]/i.test(text) || !/xmlns:wp=|<wp:wxr_version/i.test(text)) throw new Error("not a WordPress export file (no <rss> with wp: fields)");
  const $ = cheerio.load(text, { xmlMode: true });
  const site = $("channel > link").first().text().trim();
  const val = (el, tag) => $(el).children(tag.replace(":", "\\:")).first().text().trim();
  const attachments = new Map();
  $("item").each((_, el) => {
    if (val(el, "wp:post_type") === "attachment") attachments.set(val(el, "wp:post_id"), { url: val(el, "wp:attachment_url"), alt: "" });
  });
  const posts = [], skipped = { drafts: 0, other: 0 };
  $("item").each((_, el) => {
    const type = val(el, "wp:post_type");
    if (type !== "post") { if (type !== "attachment") skipped.other++; return; }
    if (val(el, "wp:status") !== "publish") { skipped.drafts++; return; }
    const url = val(el, "link");
    const slug = val(el, "wp:post_name") || slugOfPath(url);
    if (!slug) { skipped.other++; return; }
    const terms = (domain) => $(el).children("category").filter((_, c) => $(c).attr("domain") === domain)
      .map((_, c) => ({ slug: $(c).attr("nicename") || slugOfPath($(c).text()), name: $(c).text().trim() })).get();
    const meta = {};
    $(el).children("wp\\:postmeta").each((_, m) => { meta[val(m, "wp:meta_key")] = val(m, "wp:meta_value"); });
    const date = (val(el, "wp:post_date_gmt") && val(el, "wp:post_date_gmt") !== "0000-00-00 00:00:00" ? val(el, "wp:post_date_gmt") : val(el, "wp:post_date")).replace(" ", "T");
    const thumb = attachments.get(meta._thumbnail_id || "");
    const title = val(el, "title");
    posts.push({
      url, slug, title,
      record: {
        url, slug, date, modified: (val(el, "wp:post_modified_gmt") || val(el, "wp:post_modified") || date).replace(" ", "T"),
        title, excerpt: val(el, "excerpt:encoded"), content: val(el, "content:encoded"),
        categories: terms("category"), tags: terms("post_tag"),
        featured_image: thumb && thumb.url ? thumb : null,
        seo: { title: meta._yoast_wpseo_title || meta.rank_math_title || "", description: meta._yoast_wpseo_metadesc || meta.rank_math_description || "" },
      },
    });
  });
  return { site, posts, skipped };
}

module.exports = { parseWxr };
