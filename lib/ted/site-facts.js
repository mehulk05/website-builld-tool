"use strict";
/**
 * Links the site already shows, read from its home page, so a revision request
 * like "make Schedule a Consultation go to the online booking" uses the booking
 * link in the header's Book Now button instead of asking (user, 12 Nov 2026).
 *
 * The booking words, booking systems and link reader also serve the QA and
 * pre-release checks in server.js, which used to hold them.
 */

// Booking systems by name: the theme check names the provider it finds.
const BOOKING_HOSTS = [["Boulevard", /joinblvd\.com|blvd\.co|boulevard\.io|dashboard\.boulevard/i], ["Aesthetic Record", /myaestheticrecord\.com/i],
  ["Vagaro", /vagaro\.com/i], ["Mindbody", /mindbodyonline\.com|mindbody\.io/i], ["Zenoti", /zenoti\.com/i], ["Jane", /janeapp\.com/i],
  ["Mangomint", /mangomint\.com/i], ["GlossGenius", /glossgenius\.com/i], ["Calendly", /calendly\.com/i], ["Square", /square\.site|squareup\.com\/appointments/i],
  ["Acuity", /acuityscheduling\.com/i], ["Fresha", /fresha\.com/i], ["PatientNow", /patientnow\.com/i], ["Nextech", /nextech\.com/i]];
// Systems BOOKING_HOSTS does not list (Aesthetic Record's app. domain is what prodteam links to).
const MORE_BOOKING_HOSTS = /(^|\.)(aestheticrecord\.com|blvd\.app|booker\.com|phorest\.com|meevo\.com|schedulicity\.com|setmore\.com|simplybook\.me|as\.me)$/i;
const isBookingHost = (h) => MORE_BOOKING_HOSTS.test(h) || BOOKING_HOSTS.some(([, re]) => re.test(h));
// Words that ask to book. "Consultation" alone does not: "DEKA Consultation" is a
// service's name (btyco.gogroth.com), "Request a consultation" is a booking.
const BOOK_WORDS = /\b(book|booking|schedule|appointment|reserve)\b|\b(request|get|claim)\s+(a\s+|an\s+|your\s+)?(free\s+)?consult(ation)?\b/i;

function visibleText(html) {
  return String(html || "")
    .replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<br\s*\/?>|<\/(p|div|li|h\d|span|a|td|section)>/gi, " \n ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ").replace(/&amp;/gi, "&").replace(/&#0*39;|&#8217;|&rsquo;/gi, "'")
    .replace(/&#8211;|&#8212;|&ndash;|&mdash;/gi, "-").replace(/&quot;|&#8220;|&#8221;/gi, '"')
    .replace(/[ \t]+/g, " ");
}

// Every link in a stretch of HTML: address, the words on it, its attributes.
function anchorsIn(html) {
  const out = [];
  for (const m of String(html || "").matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const attrs = m[1];
    const href = ((attrs.match(/\bhref\s*=\s*["']([^"']*)["']/i) || [])[1] || "").replace(/&amp;|&#0*38;|&#x0*26;/gi, "&").trim();
    const text = visibleText(m[2]).replace(/\s+/g, " ").trim() || ((attrs.match(/\baria-label\s*=\s*["']([^"']*)["']/i) || [])[1] || "").trim();
    out.push({ href, text, attrs });
  }
  return out;
}

// The header part of an Elementor page: its <header>, or the header template's block.
function headerHtml(html) {
  const s = String(html || "");
  const tag = s.match(/<header\b[\s\S]*?<\/header>/i);
  if (tag) return tag[0];
  const at = s.search(/data-elementor-type=["']header["']/i);
  if (at < 0) return "";
  const next = s.slice(at + 30).search(/data-elementor-type=["'](?!header)/i);
  return next < 0 ? s.slice(at, at + 60000) : s.slice(at, at + 30 + next);
}

const BUTTONISH = /\bclass\s*=\s*["'][^"']*\b(?:elementor-button|button|btn)\b/i;
// Not a booking, though the booking system hosts it or the words say "appointment":
// a gift card shop, the appointment policies page (freshfacesrx.gogroth.com).
const NOT_BOOKING = /\b(gift|shop|store|card|cards|membership|package|polic(?:y|ies)|terms|faq|login|log in|sign in)\b/i;

/**
 * Booking and button links on one page's HTML.
 * @returns {{ booking: {label,url,where}[], ctas: {label,url,where}[] }}
 */
function linksFromHtml(html, pageUrl) {
  let origin = "", siteHost = "";
  try { const u = new URL(pageUrl); origin = u.origin; siteHost = u.hostname.replace(/^www\./, ""); } catch (_) { /* relative links stay out */ }
  const head = headerHtml(html);
  const inHeader = new Set(anchorsIn(head).map((a) => a.href));
  const booking = [], ctas = [], seen = new Set();
  for (const a of anchorsIn(html)) {
    if (!a.href || /^(#|javascript:|tel:|mailto:|sms:)/i.test(a.href)) continue;
    let url, host;
    try { const u = new URL(a.href, origin + "/"); url = u.href; host = u.hostname.toLowerCase().replace(/^www\./, ""); } catch (_) { continue; }
    if (!/^https?:/i.test(url)) continue;
    const words = a.text.split(/\s+/).filter(Boolean).length;
    const shop = NOT_BOOKING.test(a.text);
    const byHost = host !== siteHost && isBookingHost(host) && !shop;
    const byWords = words > 0 && words <= 6 && BOOK_WORDS.test(a.text) && !shop;
    const where = inHeader.has(a.href) ? "header" : "page";
    const key = `${url}|${a.text.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (byHost || byWords) booking.push({ label: a.text.slice(0, 80), url, where, provider: byHost ? ((BOOKING_HOSTS.find(([, re]) => re.test(host)) || [])[0] || host) : "" });
    else if (words > 0 && words <= 6 && BUTTONISH.test(a.attrs)) ctas.push({ label: a.text.slice(0, 80), url, where });
  }
  // The header's own Book Now first, and a booking system before a page on the site.
  const rank = (l) => (l.where === "header" ? 0 : 2) + (l.provider ? 0 : 1);
  booking.sort((x, y) => rank(x) - rank(y));
  return { booking: booking.slice(0, 10), ctas: ctas.slice(0, 15) };
}

/** The home page's booking and button links; empty when the page cannot be read. */
async function siteFacts(liveUrl, fetchImpl = fetch, timeoutMs = 20000) {
  const base = String(liveUrl || "").replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(base)) return { booking: [], ctas: [] };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetchImpl(base + "/", { signal: ctl.signal, headers: { "user-agent": "Mozilla/5.0 (Growth99 revision tool)" } });
    if (!r.ok) return { booking: [], ctas: [] };
    return linksFromHtml(await r.text(), base + "/");
  } catch (_) {
    return { booking: [], ctas: [] };
  } finally { clearTimeout(timer); }
}

// ---- What the site shows now, page by page --------------------------------
// A request that points at something already on the site - "link the About
// page", "use the same image as the About page", "same hours as the Contact
// page", "update the booking link here too" - is answered from the site, not
// asked (user, 12 Nov 2026). So the pages the request names are read before the
// check: their links, pictures, opening hours, phone numbers and headings, each
// with the page it is on, so the check can say where a value came from.

// "Daily: 9AM-6PM" (freshfacesrx.gogroth.com, Portland) is hours too.
const DAY = "(?:(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day|nesday|rsday|urday|sday)?\\.?|daily|every\\s?day|weekdays|weekends|7\\s+days(?:\\s+a\\s+week)?)";
const TIME = "\\d{1,2}(?::\\d{2})?\\s*(?:am|pm|a\\.m\\.|p\\.m\\.)";
const HOURS_LINE = new RegExp(`\\b${DAY}\\b[^\\n]{0,40}?(?:${TIME}[^\\n]{0,12}?${TIME}|\\bclosed\\b|by appointment)`, "i");
const DAY_ONLY = new RegExp(`^\\s*${DAY}(?:\\s*(?:-|–|—|to|&|,)\\s*${DAY})?\\s*:?\\s*$`, "i");
const TIME_ONLY = new RegExp(`^\\s*(?:${TIME}\\s*(?:-|–|—|to)\\s*${TIME}|closed|by appointment)\\s*$`, "i");
const PHONE = /(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g;
// A street number not glued to the phone number before it ("880-5755 2235 NW Savier St").
const ADDRESS = /(?<![\d-])\b\d{2,6}\s+[A-Za-z][A-Za-z0-9 .'#-]{2,60}(?:,\s*[A-Za-z0-9 .'#-]{2,40}){0,3},?\s*[A-Z]{2}\s+\d{5}(?:-\d{4})?\b/g;
const digits = (p) => String(p).replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");

function footerHtml(html) {
  const s = String(html || "");
  const tag = s.match(/<footer\b[\s\S]*?<\/footer>/i);
  if (tag) return tag[0];
  const at = s.search(/data-elementor-type=["']footer["']/i);
  return at < 0 ? "" : s.slice(at, at + 60000);
}

// "Monday - Friday" on one line and "9am - 5pm" on the next (an icon list) is one line.
// Hours under a location's name carry it ("Portland Location: Daily: 9AM-6PM"): two
// locations with different hours must read as two, so the check asks which.
const PLACE_LINE = /\b(location|office|clinic|studio|spa|suite|branch)\b/i;
function hoursIn(text) {
  const lines = String(text || "").split(/\n/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const out = [];
  const placeBefore = (i) => {
    for (let k = i - 1; k >= Math.max(0, i - 4); k--) {
      if (HOURS_LINE.test(lines[k]) || DAY_ONLY.test(lines[k])) return "";
      if (PLACE_LINE.test(lines[k]) && lines[k].length <= 50 && !/\d{3}/.test(lines[k])) return lines[k].replace(/[:\s]+$/, "") + ": ";
    }
    return "";
  };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.length <= 140 && HOURS_LINE.test(l)) out.push(placeBefore(i) + l);
    else if (DAY_ONLY.test(l) && lines[i + 1] && TIME_ONLY.test(lines[i + 1])) { out.push(`${placeBefore(i)}${l} ${lines[i + 1]}`); i++; }
  }
  return [...new Set(out)].slice(0, 14);
}

const abs = (href, origin) => { try { return new URL(href, origin + "/").href; } catch (_) { return ""; } };
// The same picture in another size: "photo-300x200.jpg" is "photo.jpg".
const imageKey = (src) => String(src || "").replace(/[?#].*$/, "").replace(/-\d{2,4}x\d{2,4}(?=\.\w+$)/, "").toLowerCase();

// Pictures in order, each with the heading above it (where on the page it is).
function imagesIn(html, origin) {
  const s = String(html || "");
  const marks = [];
  for (const m of s.matchAll(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/gi)) marks.push({ at: m.index, text: visibleText(m[1]).replace(/\s+/g, " ").trim() });
  const out = [], seen = new Set();
  for (const m of s.matchAll(/<img\b([^>]*)>/gi)) {
    const a = m[1];
    const attr = (k) => ((a.match(new RegExp(`\\b${k}\\s*=\\s*["']([^"']*)["']`, "i")) || [])[1] || "").trim();
    const src = abs(attr("data-src") || attr("data-lazy-src") || attr("src"), origin);
    if (!/^https?:/i.test(src) || /\.svg(\?|$)/i.test(src)) continue;
    const w = Number(attr("width")) || 0;
    if (w && w < 40) continue;
    const key = imageKey(src);
    if (seen.has(key)) continue;
    seen.add(key);
    const under = marks.filter((h) => h.at < m.index && h.text).pop();
    out.push({ src, alt: attr("alt").slice(0, 100), under: under ? under.text.slice(0, 80) : "" });
  }
  return out.slice(0, 30);
}

function linksIn(html, origin, skip = new Set()) {
  const out = [], seen = new Set();
  for (const a of anchorsIn(html)) {
    if (!a.href || /^(#|javascript:)/i.test(a.href)) continue;
    const url = /^(tel|mailto|sms):/i.test(a.href) ? a.href : abs(a.href, origin);
    if (!url || skip.has(url)) continue;
    const key = `${url}|${a.text.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ label: a.text.slice(0, 80), url });
  }
  return out.slice(0, 45);
}

/** One page's facts: links, pictures, hours, phone numbers, addresses, headings. */
function pageFactsFromHtml(html, pageUrl, { skipChrome = false } = {}) {
  let origin = "";
  try { origin = new URL(pageUrl).origin; } catch (_) { /* relative links stay relative */ }
  const s = String(html || "");
  const head = headerHtml(s), foot = footerHtml(s);
  // The header and footer are the same on every page: listed once, for the home page.
  const chrome = new Set([...linksIn(head, origin), ...linksIn(foot, origin)].map((l) => l.url));
  const body = skipChrome ? s.replace(head, " ").replace(foot, " ") : s;
  const text = visibleText(body);
  // One entry per number, however many ways it is written.
  const phoneSeen = new Set();
  const phones = [...(text.match(PHONE) || []), ...anchorsIn(body).filter((a) => /^tel:/i.test(a.href)).map((a) => a.href.replace(/^tel:/i, ""))]
    .filter((p) => { const d = digits(p); if (d.length < 10 || phoneSeen.has(d)) return false; phoneSeen.add(d); return true; }).slice(0, 6);
  return {
    headings: [...body.matchAll(/<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/gi)].map((m) => visibleText(m[1]).replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, 20),
    links: linksIn(body, origin, skipChrome ? chrome : new Set()),
    images: imagesIn(body, origin),
    hours: hoursIn(text),
    phones,
    emails: [...new Set(anchorsIn(body).filter((a) => /^mailto:/i.test(a.href)).map((a) => a.href.replace(/^mailto:/i, "").split("?")[0]))].slice(0, 4),
    addresses: [...new Map((text.replace(/\s+/g, " ").match(ADDRESS) || []).map((x) => x.trim())
      .map((x) => [x.toLowerCase().replace(/[^a-z0-9]/g, ""), x])).values()].slice(0, 4),
    header: skipChrome ? null : { links: linksIn(head, origin) },
    footer: skipChrome ? null : { links: linksIn(foot, origin), hours: hoursIn(visibleText(foot)), phones: [...new Set(visibleText(foot).match(PHONE) || [])].slice(0, 4) },
  };
}

// Words too common to pick a page by ("the main page", "the service page").
const PAGE_STOP = new Set(["page", "pages", "main", "home", "service", "services", "treatment", "treatments", "with", "your", "about", "contact", "location", "locations", "the", "and"]);
const CONTACT_WORDS =/\b(hours?|timings?|opening|open|closed|schedule|address|location|directions|phone|call|contact|email)\b/i;
/**
 * The pages a request points at, from the site's page list: named by address, by
 * title ("the About page", "Contact Us") or by slug, plus the contact page when
 * the request is about hours, address or phone. The home page always comes first
 * (its header and footer are on every page).
 */
function pagesToRead(pages, text, max = 6) {
  const t = String(text || "").toLowerCase().replace(/&amp;/g, "&");
  const out = [{ path: "/", title: "Home" }];
  const add = (p) => { if (p && !out.some((x) => x.path === p.path)) out.push({ path: p.path, title: p.title || "" }); };
  const scored = [];
  for (const p of pages || []) {
    if (!p || !p.path || p.path === "/") continue;
    const title = String(p.title || "").toLowerCase().trim();
    const slugWords = String(p.slug || "").replace(/-/g, " ").trim();
    let score = 0;
    if (t.includes(p.path.toLowerCase()) && p.path.length > 2) score += 5;
    if (title && title.length >= 4 && new RegExp(`\\b${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(t)) score += 3 + title.split(" ").length;
    if (slugWords && slugWords.length >= 4 && t.includes(slugWords)) score += 2;
    // "the Botox page" for the page titled "Botox and Dysport".
    for (const w of new Set(title.split(/[^a-z0-9+]+/).filter((x) => x.length >= 4 && !PAGE_STOP.has(x)))) {
      if (new RegExp(`\\b${w.replace(/[+]/g, "\\+")}\\s+page\\b`).test(t)) { score += 2; break; }
    }
    if (score) scored.push({ p, score });
  }
  scored.sort((a, b) => b.score - a.score).forEach(({ p }) => add(p));
  if (CONTACT_WORDS.test(t)) add((pages || []).find((p) => /^\/contact(-us)?\/?$/i.test(p.path)) || (pages || []).find((p) => /contact/i.test(p.path)));
  return out.slice(0, max);
}

/**
 * The home page's booking and button links (as siteFacts), and the facts of the
 * pages the request points at. Pages that cannot be read are left out.
 * @param {string} liveUrl the beta site
 * @param {object} o
 * @param {object[]} [o.pages] the site's page list (lib/ted/inventory.js)
 * @param {string} [o.text] the request, the task's description and earlier comments, the answers
 */
async function siteFactsFor(liveUrl, { pages = [], text = "", fetchImpl = fetch, timeoutMs = 20000, maxPages = 6 } = {}) {
  const base = String(liveUrl || "").replace(/\/+$/, "");
  const empty = { booking: [], ctas: [], pages: [] };
  if (!/^https?:\/\//i.test(base)) return empty;
  const read = async (p) => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const r = await fetchImpl(base + p, { signal: ctl.signal, headers: { "user-agent": "Mozilla/5.0 (Growth99 revision tool)" } });
      return r.ok ? await r.text() : null;
    } catch (_) { return null; } finally { clearTimeout(timer); }
  };
  const want = pagesToRead(pages, text, maxPages);
  const out = { ...empty };
  for (const p of want) {
    const html = await read(p.path);
    if (html == null) continue;
    if (p.path === "/") Object.assign(out, linksFromHtml(html, base + "/"));
    out.pages.push({ path: p.path, title: p.title, ...pageFactsFromHtml(html, base + p.path, { skipChrome: p.path !== "/" }) });
  }
  return out;
}

module.exports = {
  siteFacts, siteFactsFor, pageFactsFromHtml, pagesToRead, hoursIn, linksFromHtml, headerHtml, footerHtml, anchorsIn, visibleText,
  isBookingHost, BOOKING_HOSTS, MORE_BOOKING_HOSTS, BOOK_WORDS,
};
