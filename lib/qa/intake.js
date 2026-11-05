// The client's confirmed details, read from the Onboarding QA task description.
//
// The QA skill opens by asking ten questions (business name, address, phone,
// email, booking link, social links, services, trademark rules, approved CTA,
// Figma). Here nobody is asked anything: a person writes the answers into the
// TED task description as "Label: value" lines, and the run reads them
// (user, 2026-10-06 - the TED description is the only source).
//
// TED stores the description as editor HTML, so this reads both:
//   <p><strong>Booking Link:</strong> <a href="https://...">Book here</a></p>
//   Booking Link: https://...
// A label alone on its line takes the lines under it (a bulleted list of
// services or social links). Any other "Label:" line ends the field, so the
// rest of the description - notes, the task text - is left alone.
//
// A field that is empty, or says N/A / TBD, is missing: the checks that need it
// say "Needs Verification" and the run carries on. For trademark rules and
// Figma, "None" / "No" is an answer (there are none), not a gap.
//
// Pure: no network, no disk.
"use strict";

const FIELDS = [
  { key: "name", label: "Business Name", re: /^(business|practice|clinic|company|brand)\s*name$|^name$/i },
  { key: "address", label: "Business Address", re: /^(business\s+|office\s+|clinic\s+|approved\s+)?(address(es)?|locations?)$/i },
  { key: "phone", label: "Contact Number", re: /^(primary\s+|main\s+|business\s+)?(contact\s+number|phone(\s+numbers?)?|telephone|tel)$/i },
  { key: "email", label: "Email Address", re: /^(approved\s+|business\s+|contact\s+)?e-?mail(\s+address(es)?)?$/i },
  { key: "booking", label: "Booking Link", re: /^(approved\s+)?(booking|appointment|scheduling|book(\s+now)?)(\s+(link|url|page))?s?$/i },
  { key: "social", label: "Social Media Links", re: /^(approved\s+)?social(\s+media)?(\s+(links?|handles?|accounts?|profiles?))?(\s*\/\s*handles?)?$/i },
  { key: "services", label: "Services/Treatments", re: /^(services?|treatments?)(\s*(\/|and|&)\s*(services?|treatments?))?$/i },
  { key: "trademark", label: "Trademark / Brand Naming", re: /^(trademarks?(\s+symbols?)?|brand\s+naming|naming\s+rules?)(\s*(\/|and|&)\s*(brand\s+naming|trademarks?))?(\s+rules?)?$/i, noneOk: true },
  { key: "cta", label: "Approved CTA", re: /^(approved\s+)?(cta|ctas|call\s+to\s+action)(\s+wording)?$/i },
  { key: "figma", label: "Figma / Design Reference", re: /^(figma|design)(\s+(link|reference|file))?(\s*\/\s*design\s+reference)?$|^design\s+reference$/i, noneOk: true },
  // The 11th line (user, 2026-10-07): the client's business in the Growth99 app. The
  // site's contact forms and floating buttons must use it; TED has no filled-in copy.
  { key: "businessId", label: "Growth99 Business ID", re: /^(growth99\s+|g99\s+)?business\s+id$/i },
];

// A social platform named as a label ("Instagram: @beautyco") is a social link.
const SOCIAL_HOSTS = [
  ["facebook", /(^|\.)(facebook|fb)\.com$/], ["instagram", /(^|\.)instagram\.com$/], ["tiktok", /(^|\.)tiktok\.com$/],
  ["youtube", /(^|\.)(youtube\.com|youtu\.be)$/], ["x", /(^|\.)(x|twitter)\.com$/], ["linkedin", /(^|\.)linkedin\.com$/],
  ["pinterest", /(^|\.)pinterest\.[a-z.]+$/], ["yelp", /(^|\.)yelp\.[a-z.]+$/], ["threads", /(^|\.)threads\.(net|com)$/],
];
const PLATFORM_WORD = /^(facebook|fb|instagram|insta|ig|tiktok|tik tok|youtube|yt|x|twitter|linkedin|pinterest|yelp|threads)$/i;
const PLATFORM_ALIAS = { fb: "facebook", insta: "instagram", ig: "instagram", "tik tok": "tiktok", yt: "youtube", twitter: "x" };

const EMPTY = /^(n\/?a|na|none|nil|no|-+|tbd|tbc|pending|unknown|not\s+(provided|available|applicable)|\?+)\.?$/i;
const NONE = /^(n\/?a|na|none|nil|no|-+|not\s+applicable|no\s+(rules?|figma|design))\.?$/i;

// Trademark rules arrive as &reg; / &trade; from TED's editor, so those matter most.
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'", reg: "®", trade: "™", copy: "©",
  rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—", hellip: "…",
  eacute: "é", egrave: "è", aacute: "á", iacute: "í", oacute: "ó", uacute: "ú", ntilde: "ñ", uuml: "ü", ouml: "ö", auml: "ä" };
function decode(s) {
  return String(s)
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&([a-z#0-9]+);/gi, (m, k) => (k.toLowerCase() in ENTITIES ? ENTITIES[k.toLowerCase()] : m));
}

// Editor HTML to plain lines. A link keeps its address: "Book here (https://...)",
// or just the address when the words are the address.
function toLines(input) {
  let s = String(input || "");
  if (/<[a-z][^>]*>/i.test(s)) {
    s = s
      .replace(/<img\b[^>]*>/gi, " ")
      .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ")
      .replace(/<a\b[^>]*\bhref\s*=\s*["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href, inner) => {
        const h = decode(href).trim().replace(/^mailto:/i, "").replace(/^tel:/i, "");
        const t = decode(inner.replace(/<[^>]+>/g, "")).trim();
        if (!t || t === h || t.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "") === h.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "")) return h;
        return /^(https?:|www\.)/i.test(h) ? `${t} (${h})` : t;
      })
      .replace(/<li\b[^>]*>/gi, "\n- ")
      .replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr|ul|ol)>/gi, "\n")
      .replace(/<[^>]+>/g, "");
  }
  // Plain text can carry entities too ("Botox&reg;") - decoded before the ";" splits it.
  s = decode(s);
  return s.replace(/ /g, " ").split(/\r?\n/).map((l) => l.replace(/[ \t]+/g, " ").trim()).filter(Boolean);
}

function fieldFor(label) {
  const l = String(label).replace(/[*_]/g, "").replace(/\s+/g, " ").trim();
  for (const f of FIELDS) if (f.re.test(l)) return f;
  return null;
}

// The skill's own ten questions, answered after the "?" (how PMs actually fill
// it in - TED 2264, Anurag, 2026-10-06):
//   1. What is the Business Name? - BeautyCo
//   6. What are the approved Social Media Links/Handles? -
//      https://www.facebook.com/beautycoraleigh
// The question's words decide the field; order matters (an address question
// mentions "business", a social question mentions "links").
const QUESTION_KEYS = [
  ["businessId", /\bbusiness\s+id\b|\bgrowth99\s+id\b/i],
  ["social", /\bsocial\b/i], ["booking", /\bbooking\b|\bappointment\s+link\b|\bscheduling\b/i],
  ["trademark", /\btrademark|brand\s+naming/i], ["cta", /\bcta\b|call\s+to\s+action/i], ["figma", /\bfigma\b|design\s+reference/i],
  ["email", /\be-?mail\b/i], ["address", /\baddress\b/i], ["phone", /\bphone\b|contact\s+number|telephone/i],
  ["services", /\bservices?\b|\btreatments?\b/i], ["name", /\b(business|practice|clinic|company)\s+name\b/i],
];
const QUESTION_LINE = /^(?:[-*•]\s*)?(?:\d{1,2}[.)]\s*)?([^?]{3,160}\?)\s*(?:[-–—:]+\s*)?(.*)$/;
function questionField(q) {
  const hit = QUESTION_KEYS.find(([, re]) => re.test(q));
  return hit ? FIELDS.find((f) => f.key === hit[0]) : null;
}

// "List all out from below page https://..." - the answer is a page to read.
const FROM_PAGE = /\b(list|see|refer|check|take|use|read)\b[^.]*\b(page|link|below|here)\b|\bfrom\s+(the\s+)?(below|this|following)\b/i;

// "Label: value" - the label is short words, the separator a colon.
const LABEL_LINE = /^(?:[-*•]\s*)?(?:\d{1,2}[.)]\s*)?([A-Za-z][A-Za-z0-9 /&()'-]{0,40}?)\s*[:：]\s*(.*)$/;

function parseClientInfo(description) {
  const raw = {};
  for (const f of FIELDS) raw[f.key] = [];
  let current = null;
  for (const line of toLines(description)) {
    // A question with its answer. A URL's own "?" (…?view_as=subscriber) is not one.
    const q = line.match(QUESTION_LINE);
    if (q && !/:\/\/|www\./i.test(q[1])) {
      const f = questionField(q[1]);
      current = f ? f.key : null;
      if (f && q[2].trim()) raw[current].push(q[2].trim());
      continue;
    }
    const m = line.match(LABEL_LINE);
    // A URL's "https:" is not a label.
    if (m && !/^https?$/i.test(m[1])) {
      const f = fieldFor(m[1]);
      if (f) { current = f.key; if (m[2].trim()) raw[current].push(m[2].trim()); continue; }
      if (PLATFORM_WORD.test(m[1].trim())) {
        const p = PLATFORM_ALIAS[m[1].trim().toLowerCase()] || m[1].trim().toLowerCase();
        if (m[2].trim()) raw.social.push(`${p}: ${m[2].trim()}`);
        if (current !== "social") current = "social";
        continue;
      }
      current = null;   // another label: this field is over
      continue;
    }
    if (current) raw[current].push(line.replace(/^[-*•]\s*/, ""));
  }

  const fields = {}, given = [], missing = [], none = [], fromPage = {};
  for (const f of FIELDS) {
    const vals = raw[f.key].map((v) => v.trim()).filter(Boolean);
    // Services and brand names given as a page to read: the run reads it.
    if ((f.key === "services" || f.key === "trademark") && vals.length) {
      const all = vals.join(" "), links = urls(all);
      const words = all.replace(URL_RE, " ").replace(/[()]/g, " ").trim();
      if (links.length && (!words || FROM_PAGE.test(words))) {
        fromPage[f.key] = links; given.push(f.key); fields[f.key] = []; continue;
      }
    }
    const joined = vals.join(" ").trim();
    if (!vals.length || EMPTY.test(joined)) {
      if (f.noneOk && vals.length && NONE.test(joined)) { none.push(f.key); given.push(f.key); fields[f.key] = valueFor(f.key, []); continue; }
      missing.push(f.key); fields[f.key] = valueFor(f.key, []); continue;
    }
    given.push(f.key);
    fields[f.key] = valueFor(f.key, vals);
  }
  return { fields, given, missing, none, fromPage, labels: Object.fromEntries(FIELDS.map((f) => [f.key, f.label])) };
}

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s()<>"']+[^\s()<>"'.,;:!?]/gi;
const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
const urls = (s) => (String(s).match(URL_RE) || []).map((u) => (/^www\./i.test(u) ? "https://" + u : u));
const splitList = (vals, re) => vals.flatMap((v) => v.split(re)).map((v) => v.replace(/^[-*•]\s*/, "").replace(/^["'“‘]+|["'”’]+$/g, "").trim()).filter((v) => v && !EMPTY.test(v));

function valueFor(key, vals) {
  switch (key) {
    case "name": return vals.join(" ").trim();
    case "businessId": return (vals.join(" ").match(/\b\d{2,9}\b/) || [""])[0];
    case "figma": return urls(vals.join(" "))[0] || vals.join(" ").trim();
    // Several locations: one address per line (or separated by ";").
    // An address written as a map link keeps its words, not the map address.
    case "address": return splitList(vals.map((v) => v.replace(/\s*\((https?:\/\/|www\.)[^)]*\)/g, "")), /\s*;\s*/).reduce((acc, v) => {
      // An address written over two lines ("123 Main St" / "Raleigh, NC 27601")
      // is one address: a line with no house number joins the one above it.
      if (acc.length && !/^\d/.test(v)) acc[acc.length - 1] += ", " + v; else acc.push(v);
      return acc;
    }, []);
    case "phone": return [...new Set(vals.join(" ").split(/[,;/]|\bor\b|\band\b/i)
      .map((v) => v.replace(/\D/g, "")).filter((d) => d.length >= 10 && d.length <= 11).map((d) => d.slice(-10)))];
    case "email": return [...new Set((vals.join(" ").match(EMAIL_RE) || []).map((e) => e.toLowerCase()))];
    case "booking": return [...new Set(urls(vals.join(" ")))];
    case "social": return socialEntries(vals);
    case "services": return [...new Set(splitList(vals.map((v) => v.replace(/\s*\((https?:\/\/|www\.)[^)]*\)/g, "")), /\s*(?:[,;|\n]|\s•\s)\s*/))];
    case "trademark": return splitList(vals, /\s*(?:[;|\n])\s*/);
    // "Book An Appointment or Book + Service name for service page" is two wordings.
    case "cta": return [...new Set(splitList(vals, /\s*(?:[;|\n]|\s\/\s|,\s(?=[A-Z])|\s+or\s+)\s*/i))];
    default: return vals;
  }
}

// One entry per social account: { platform, handle, url }. A handle with no
// platform (just "@beautyco") keeps platform "" - it matches any platform.
function socialEntries(vals) {
  const out = [];
  for (const v of vals) {
    const m = v.match(/^([A-Za-z ]{1,12}):\s*(.*)$/);
    const named = m && PLATFORM_WORD.test(m[1].trim()) ? (PLATFORM_ALIAS[m[1].trim().toLowerCase()] || m[1].trim().toLowerCase()) : "";
    const rest = m && named ? m[2] : v;
    const found = urls(rest);
    for (const u of found) { const s = socialFromUrl(u); if (s) out.push(s); }
    if (!found.length) for (const h of rest.split(/[,\s]+/).filter((x) => /^@?[\w.]{2,}$/.test(x))) {
      if (PLATFORM_WORD.test(h)) continue;
      out.push({ platform: named, handle: h.replace(/^@/, "").toLowerCase(), url: "" });
    }
  }
  const seen = new Set();
  return out.filter((s) => { const k = s.platform + "|" + s.handle; if (seen.has(k)) return false; seen.add(k); return true; });
}

// The platform and account a social URL points at. Share buttons
// (facebook.com/sharer...) are not accounts and return null; so do non-social URLs.
function socialFromUrl(u) {
  let url;
  try { url = new URL(/^https?:/i.test(u) ? u : "https://" + u); } catch (_) { return null; }
  const host = url.hostname.toLowerCase().replace(/^(www|m|mobile|web)\./, "");
  const hit = SOCIAL_HOSTS.find(([, re]) => re.test(host));
  if (!hit) return null;
  const platform = hit[0];
  const segs = url.pathname.split("/").filter(Boolean).map((s) => decodeURIComponent(s));
  // Share buttons and links to one post or video are not the client's account.
  if (/^(sharer|share|sharer\.php|intent|pin|dialog|plugins|hashtag|search|explore|watch|embed|p|reel|reels|tv|stories|shorts)$/i.test(segs[0] || "") || /share/i.test(url.pathname) && !segs[1]) return { platform, handle: "", url: url.href, share: true };
  let handle = "";
  if (platform === "facebook" && /^profile\.php$/i.test(segs[0] || "")) handle = url.searchParams.get("id") || "";
  else if (platform === "facebook" && /^(pages|pg)$/i.test(segs[0] || "")) handle = segs[segs.length - 1] || "";
  else if (platform === "linkedin" && /^(company|in|school|showcase)$/i.test(segs[0] || "")) handle = segs[1] || "";
  else if (platform === "youtube" && /^(c|channel|user)$/i.test(segs[0] || "")) handle = segs[1] || "";
  else if (platform === "yelp" && /^biz$/i.test(segs[0] || "")) handle = segs[1] || "";
  else handle = segs[0] || "";
  return { platform, handle: handle.replace(/^@/, "").toLowerCase(), url: url.href };
}

// Trademark rules as checkable terms. "Botox®", "CoolSculpting® Elite", a lone
// brand spelling ("HydraFacial") become { term, base, mark }; a sentence the run
// cannot turn into a term ("Always add ® after the first mention") comes back
// in `unread` so a person checks it by hand - never guessed.
function trademarkTerms(rules) {
  const terms = [], unread = [];
  for (const rule of rules || []) {
    const r = String(rule).trim();
    const marked = [...r.matchAll(/((?:[A-Z][\w-]*\s){0,2}[A-Z][\w-]*)\s?(®|™|\(R\)|\(TM\))/g)];
    if (marked.length) {
      for (const m of marked) {
        const mark = /R/.test(m[2]) && m[2].length > 1 ? "®" : /TM/.test(m[2]) ? "™" : m[2];
        terms.push({ term: m[1].trim() + mark, base: m[1].trim(), mark });
      }
      continue;
    }
    // A short name, not a sentence: an exact spelling to keep.
    const words = r.replace(/^["'“]|["'”]$/g, "").split(/\s+/);
    if (words.length <= 3 && /[A-Za-z]/.test(r) && !/\b(always|never|use|must|should|after|before|every|first)\b/i.test(r)) {
      const base = words.join(" ").replace(/^["'“]|["'”]$/g, "");
      terms.push({ term: base, base, mark: "" });
    } else unread.push(r);
  }
  return { terms, unread };
}

// The client's details are written ONCE, in the description of "Obtain beta site
// release approval", and both pre-release and Onboarding QA read them there (user,
// 2026-11-05). The QA task's own description still counts for anything the release
// approval task does not say, so the QA tasks filled in before then keep working.
// sources: [{ from: "release approval", info: parseClientInfo(...) }, ...], first wins.
// Same shape as parseClientInfo, plus `from`: field key -> where its value came from.
function mergeClientInfo(sources) {
  const list = (sources || []).filter((s) => s && s.info);
  const base = parseClientInfo("");
  const out = { fields: { ...base.fields }, given: [], missing: [], none: [], fromPage: {}, labels: base.labels, from: {} };
  for (const f of FIELDS) {
    const src = list.find((s) => s.info.given.includes(f.key));
    if (!src) { out.missing.push(f.key); continue; }
    out.given.push(f.key);
    out.fields[f.key] = src.info.fields[f.key];
    if (src.info.none.includes(f.key)) out.none.push(f.key);
    if (src.info.fromPage[f.key]) out.fromPage[f.key] = src.info.fromPage[f.key];
    out.from[f.key] = src.from;
  }
  return out;
}

module.exports = { parseClientInfo, mergeClientInfo, toLines, socialFromUrl, trademarkTerms, FIELDS };
