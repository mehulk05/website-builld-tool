// A live WordPress site's own list of published posts (/wp-json/wp/v2/posts). Used by the coverage scan
// when the sitemap gives no posts: sites with date permalinks (/2019/03/06/slug/) and no post sitemap
// never link most posts from the homepage, so the scan saw "no posts" and hid blog migration.

/**
 * @param {string} origin  e.g. "https://whiteorchidspa.info"
 * @param {(url: string) => Promise<string>} get  the crawl's reader ("" when refused / missing)
 * @param {number} [maxPages=5]  100 posts per page
 * @returns {Promise<string[]>} post URLs, in WordPress order
 */
async function listPostLinks(origin, get, maxPages = 5) {
  const links = [];
  for (let pg = 1; pg <= maxPages; pg++) {
    let arr = null;
    try { arr = JSON.parse((await get(`${origin}/wp-json/wp/v2/posts?per_page=100&page=${pg}&_fields=link`)) || "null"); } catch (e) { arr = null; }
    if (!Array.isArray(arr) || !arr.length) break;
    for (const x of arr) if (x && typeof x.link === "string" && x.link) links.push(x.link);
    if (arr.length < 100) break;
  }
  return links;
}

module.exports = { listPostLinks };
