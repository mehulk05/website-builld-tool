// Page text as TED shows it: named HTML entities are read as the characters they stand for, and a page
// stored before that fix is corrected in place — same version, same approvals — when only its punctuation
// reads differently. Contour content test (2026-11-20): TED showed "Laura s transition" for Laura&rsquo;s
// and dropped the ® marks.
//
// No database: recordPage runs against a stand-in q that answers its two reads and records every write.
"use strict";
const assert = require("assert");
const { createRegistry, extractSections, hash } = require("./lib/content/registry");

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.stack}`); fail++; }
};

const html = (h1, p) => `<html><head><title>About | Contour</title></head><body><main><h1>${h1}</h1><p>${p}</p></main></body></html>`;

/** A registry over one existing page (version 3) whose current sections are `stored`. */
function registry(stored) {
  const writes = [];
  const q = async (sql, params) => {
    if (/INSERT INTO content_pages\b/.test(sql)) return { rows: [{ id: 7, current_version: 3, status: "approved", inserted: false }] };
    if (/SELECT section_id, text, text_hash/.test(sql)) return { rows: stored };
    writes.push({ sql: sql.replace(/\s+/g, " ").trim(), params });
    return { rows: [] };
  };
  const R = createRegistry({ q, quietMs: 3600000 });
  return { R, writes };
}

const meta = { client_id: 1, client_key: "contour", beta_site_url: "https://contour.example", ted_client_id: 77, engine: "content_agent", job_draft_id: "t" };
const row = (s, text, approved = true) => ({ section_id: s.section_id, text, text_hash: hash(text), approved, approved_by_email: approved ? "shielo@example.com" : null, approved_at: approved ? new Date(0) : null });

(async () => {
  console.log("registry entities");

  await t("extract: curly quotes, ® and dashes are read as themselves, not as spaces", async () => {
    const s = extractSections(html("Botox&reg; in Virginia Beach", "Laura&rsquo;s transition &mdash; &ldquo;natural&rdquo; results&hellip;"));
    assert.strictEqual(s.find((x) => x.kind === "H1").text, "Botox® in Virginia Beach");
    assert.strictEqual(s.find((x) => x.kind === "BODY").text, "Laura’s transition — “natural” results…");
  });

  await t("extract: an entity it does not know is still a space, as before", async () => {
    const s = extractSections(html("Title", "a&zzunknown;b &amp; c"));
    assert.strictEqual(s.find((x) => x.kind === "BODY").text, "a b & c");
  });

  await t("record: a page stored as 'Laura s' is corrected in place: no new version, approvals kept", async () => {
    const now = extractSections(html("About Contour", "Laura&rsquo;s transition to Botox&reg;"));
    const stored = now.map((s) => row(s, s.kind === "BODY" ? "Laura s transition to Botox" : s.text));
    // The apostrophe changes the hash (norm drops ’ but not a space), the ® does not.
    assert.notStrictEqual(stored.find((r) => r.text.startsWith("Laura")).text_hash, now.find((s) => s.kind === "BODY").text_hash);
    const { R, writes } = registry(stored);

    const out = await R.recordPage({ slug: "about", html: html("About Contour", "Laura&rsquo;s transition to Botox&reg;"), meta, source: "sync" });

    assert.strictEqual(out.kind, "unchanged");
    assert.ok(!writes.some((w) => /INSERT INTO content_page_sections/.test(w.sql)), "no new version's sections");
    assert.ok(!writes.some((w) => /SET current_version/.test(w.sql)), "the version number stays");
    const fixes = writes.filter((w) => /^UPDATE content_page_sections SET text = \$1, text_hash = \$2/.test(w.sql));
    assert.strictEqual(fixes.length, 1, "only the section whose text differs");
    const body = now.find((s) => s.kind === "BODY");
    assert.deepStrictEqual(fixes[0].params, ["Laura’s transition to Botox®", body.text_hash, 7, hash("Laura s transition to Botox"), "Laura s transition to Botox"]);
    assert.ok(!/approved/.test(fixes[0].sql), "the update never touches approval");
  });

  await t("record: a lost ® alone (same hash) is corrected in place too", async () => {
    const now = extractSections(html("Sculptra&reg; in Virginia Beach", "Results build gradually."));
    const stored = now.map((s) => row(s, s.kind === "H1" ? "Sculptra in Virginia Beach" : s.text));
    const { R, writes } = registry(stored);
    const out = await R.recordPage({ slug: "sculptra", html: html("Sculptra&reg; in Virginia Beach", "Results build gradually."), meta, source: "sync" });
    assert.strictEqual(out.kind, "unchanged");
    const fixes = writes.filter((w) => /^UPDATE content_page_sections SET text/.test(w.sql));
    assert.deepStrictEqual(fixes.map((w) => w.params[0]), ["Sculptra® in Virginia Beach"]);
  });

  await t("record: a real edit that differs only in punctuation-like digits is still a new version for review", async () => {
    const now = extractSections(html("Pricing", "Packages from $15.00 per session."));
    const stored = now.map((s) => row(s, s.kind === "BODY" ? "Packages from $1,500 per session." : s.text));
    const { R, writes } = registry(stored);
    const out = await R.recordPage({ slug: "pricing", html: html("Pricing", "Packages from $15.00 per session."), meta, source: "sync" });
    assert.strictEqual(out.kind, "changed");
    assert.ok(!writes.some((w) => /^UPDATE content_page_sections SET text/.test(w.sql)), "nothing corrected in place");
    const inserted = writes.filter((w) => /INSERT INTO content_page_sections/.test(w.sql));
    const priceRow = inserted.find((w) => w.params[5] === "Packages from $15.00 per session.");
    assert.ok(priceRow, "the new text is a section of the new version");
    assert.strictEqual(priceRow.params[7], false, "the changed price goes back to review");
    assert.strictEqual(inserted.find((w) => w.params[5] === "Pricing").params[7], true, "an unchanged heading keeps its approval");
  });

  await t("record: an unchanged page writes nothing", async () => {
    const now = extractSections(html("About Contour", "Plain text, nothing typographic."));
    const { R, writes } = registry(now.map((s) => row(s, s.text)));
    const out = await R.recordPage({ slug: "about", html: html("About Contour", "Plain text, nothing typographic."), meta, source: "sync" });
    assert.strictEqual(out.kind, "unchanged");
    assert.strictEqual(writes.length, 0);
  });

  // "Sync pages" (reconcile) reads every page off the beta site anyway. Contour re-test (2026-11-21): About still
  // said "Laura s transition" because nothing had recorded the page since the entity fix.
  const syncRegistry = (stored, page) => {
    const writes = [];
    const q = async (sql, params) => {
      if (/FROM content_pages p JOIN clients c/.test(sql)) return { rows: [page] };
      if (/SELECT s\.\* FROM content_page_sections/.test(sql)) return { rows: stored };
      writes.push({ sql: sql.replace(/\s+/g, " ").trim(), params });
      return { rows: [] };
    };
    return { R: createRegistry({ q, quietMs: 3600000 }), writes };
  };
  const aboutPage = { id: 9, slug: "about", url: "https://contour.example/about/", status: "pending_review", live_seen_at: new Date(0), ted_client_id: 77 };

  await t("sync: a page whose live text is the same words is corrected in place, nothing else changes", async () => {
    const live = html("About Contour", "Laura&rsquo;s transition to Botox&reg;");
    const now = extractSections(live);
    const stored = now.map((s) => row(s, s.kind === "BODY" ? "Laura s transition to Botox" : s.text, false));
    const { R, writes } = syncRegistry(stored, aboutPage);
    const out = await R.reconcile("contour", async () => ({ status: 200, html: live }));
    assert.deepStrictEqual(out.same.map((p) => p.slug), ["about"]);
    const fixes = writes.filter((w) => /^UPDATE content_page_sections SET text = \$1/.test(w.sql));
    assert.strictEqual(fixes.length, 1);
    assert.strictEqual(fixes[0].params[0], "Laura’s transition to Botox®");
    assert.ok(!writes.some((w) => /INSERT INTO content_page_sections|SET current_version|SET status/.test(w.sql)), writes.map((w) => w.sql).join("\n"));
  });

  await t("sync: a page whose live words differ is not rewritten by the sync", async () => {
    const live = html("About Contour", "Laura&rsquo;s transition to Botox&reg; and fillers");
    const stored = extractSections(live).map((s) => row(s, s.kind === "BODY" ? "Laura s transition to Botox" : s.text, false));
    const { R, writes } = syncRegistry(stored, aboutPage);
    await R.reconcile("contour", async () => ({ status: 200, html: live }));
    assert.ok(!writes.some((w) => /^UPDATE content_page_sections SET text/.test(w.sql)));
  });

  // Edited outside TED: the beta's wording becomes the next version (Contour, Dec 1: TED kept showing About's old text and
  // H1s already fixed on beta). Only for the same page; anything else keeps the old flag.
  const outsideRegistry = (stored, page) => {
    const writes = [];
    const q = async (sql, params) => {
      if (/FROM content_pages p JOIN clients c/.test(sql)) return { rows: [page] };
      if (/SELECT s\.\* FROM content_page_sections/.test(sql)) return { rows: stored };
      if (/FROM clients c JOIN content_pages p ON p\.client_id = c\.id/.test(sql)) {
        return { rows: [{ client_id: 1, client_key: "contour", beta_site_url: "https://contour.example", ted_client_id: 77 }] };
      }
      if (/INSERT INTO content_pages\b/.test(sql)) return { rows: [{ id: page.id, current_version: 1, status: page.status, inserted: false }] };
      if (/SELECT section_id, text, text_hash/.test(sql)) return { rows: stored };
      writes.push({ sql: sql.replace(/\s+/g, " ").trim(), params });
      return { rows: [] };
    };
    return { R: createRegistry({ q, quietMs: 3600000 }), writes };
  };
  const oldDermal = html("Dermal Fillers in 523 Hilltop Plaza, Suite 4, Virginia Beach", "Old copy about lips and cheeks with the street address.");
  const newDermal = html("Dermal Fillers in Virginia Beach, VA", "Restore volume where it has thinned, with a plan built in your consultation.")
    .replace("</main>", "<h2>Who it suits</h2><p>Adults with early volume loss in the cheeks or lips.</p></main>");
  const dermalPage = { id: 61, slug: "dermal-fillers", url: "https://contour.example/dermal-fillers/", status: "pending_review", live_seen_at: new Date(0), ted_client_id: 77 };
  const storedDermal = () => extractSections(oldDermal).map((s) => row(s, s.text, true));

  await t("sync: a page edited outside TED takes the beta's wording as its next version (followed to /portfolio/)", async () => {
    const { R, writes } = outsideRegistry(storedDermal(), dermalPage);
    const out = await R.reconcile("contour", async () => ({ status: 200, url: "https://contour.example/portfolio/dermal-fillers/", html: newDermal }));
    assert.deepStrictEqual(out.fromBeta.map((p) => [p.slug, p.version]), [["dermal-fillers", 2]]);
    assert.deepStrictEqual(out.outside, [], "not reported as an unrecorded outside edit");
    const inserted = writes.filter((w) => /INSERT INTO content_page_sections/.test(w.sql));
    assert.ok(inserted.some((w) => w.params[5] === "Dermal Fillers in Virginia Beach, VA" && w.params[1] === 2), "the beta's H1 is in version 2");
    assert.ok(inserted.every((w) => w.params[7] === false || w.params[5] === "About | Contour"), "changed sections go back to review");
    assert.ok(writes.some((w) => /SET current_version = \$2/.test(w.sql) && w.params[2] === "pending_review"), "the page is pending review");
    assert.ok(!writes.some((w) => /status = 'outside_edit'/.test(w.sql)), "not left flagged");
  });

  for (const [name, got] of [
    ["the address landed on another page (WordPress guessed a similar slug)", { status: 200, url: "https://contour.example/portfolio/dermal-fillers-for-lips/", html: newDermal }],
    ["no final address is known", { status: 200, html: newDermal }],
    ["the page has no H1 / too little to be a page", { status: 200, url: "https://contour.example/dermal-fillers/", html: "<html><body><main><p>Coming soon, check back later.</p><p>Thanks.</p></main></body></html>" }],
    ["it is an empty placeholder", { status: 200, url: "https://contour.example/dermal-fillers/", html: newDermal.replace("<main>", "<main class=\"g99-placeholder\">") }],
  ]) {
    await t(`sync: an outside edit is only flagged, not recorded, when ${name}`, async () => {
      const { R, writes } = outsideRegistry(storedDermal(), dermalPage);
      const out = await R.reconcile("contour", async () => got);
      assert.deepStrictEqual(out.fromBeta, []);
      assert.deepStrictEqual(out.outside.map((p) => p.slug), ["dermal-fillers"]);
      assert.ok(writes.some((w) => /status = 'outside_edit'/.test(w.sql)), "flagged as before");
      assert.ok(!writes.some((w) => /INSERT INTO content_page_sections/.test(w.sql)), "nothing recorded");
    });
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
