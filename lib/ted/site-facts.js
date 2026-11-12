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

module.exports = { siteFacts, linksFromHtml, headerHtml, anchorsIn, visibleText, isBookingHost, BOOKING_HOSTS, MORE_BOOKING_HOSTS, BOOK_WORDS };
