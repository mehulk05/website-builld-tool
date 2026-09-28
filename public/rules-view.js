// Growth99 Website Studio: reads the content-guideline text the page writer is
// given (lib/sitegen/guidelines.js) and lays it out for people: headings, bullet
// lists, label/value rows and one card per page brief, instead of raw prompt text.
// Used by /guidelines and the "Content sources" panel on /job.
(function () {
  "use strict";
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const inline = (t) => esc(t);

  const css = `
    .rv { font-size: 13px; line-height: 1.6; color: var(--ink-2); }
    .rv-note { font-size: 12px; color: var(--ink-2); margin: 0 0 12px; }
    .rv-h { font-size: 12px; font-weight: 800; letter-spacing: .05em; text-transform: uppercase; color: var(--ink-2); margin: 18px 0 6px; }
    .rv-h:first-child { margin-top: 0; }
    .rv p { margin: 4px 0 8px; }
    .rv ul { margin: 4px 0 10px; padding-left: 20px; }
    .rv li { margin: 4px 0; }
    .rv li::marker { color: var(--accent); }
    .rv-kv { display: grid; grid-template-columns: minmax(150px, 34%) 1fr; border: 1px solid var(--line); border-radius: 12px; overflow: hidden; margin: 6px 0 10px; }
    .rv-kv > div { padding: 9px 12px; border-top: 1px solid var(--line-2); }
    .rv-kv > div:nth-child(-n+2) { border-top: 0; }
    .rv-kv .k { background: var(--surface-2); font-size: 12px; font-weight: 700; color: var(--ink-2); }
    @media (max-width: 640px) { .rv-kv { grid-template-columns: 1fr; } .rv-kv > div:nth-child(2) { border-top: 1px solid var(--line-2); } }
    .rv-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 10px; margin: 8px 0; }
    .rv-card { border: 1px solid var(--line); border-radius: 12px; padding: 12px 14px; background: var(--surface); }
    .rv-card h4 { margin: 0 0 8px; font-size: 13.5px; font-weight: 800; }
    .rv-card h4 span { font-weight: 600; color: var(--ink-3); font-size: 12px; margin-left: 6px; }
    .rv-card dl { margin: 0; display: grid; grid-template-columns: 96px 1fr; gap: 5px 10px; font-size: 12.5px; }
    .rv-card dt { color: var(--ink-3); font-weight: 700; }
    .rv-card dd { margin: 0; }
    .rv-chips { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0 4px; }
    .rv-chip { font-size: 12px; font-weight: 600; background: var(--surface-2); border: 1px solid var(--line); border-radius: 99px; padding: 2px 10px; color: var(--ink-2); }
  `;
  if (!document.getElementById("rv-css")) {
    const st = document.createElement("style"); st.id = "rv-css"; st.textContent = css; document.head.appendChild(st);
  }

  /** The "=== TITLE (note) ===" line's note, or "". */
  const noteOf = (line) => { const m = line.match(/^===\s*.*?\((.*)\)\s*===$/); return m ? m[1] : ""; };

  // The client brand profile: "Label: value" rows (a Voice label carries its own colon).
  function brand(lines) {
    const rows = [];
    for (const l of lines) {
      const m = l.match(/^(Voice: [^:]+|[^:]{2,70}):\s(.*)$/);
      if (m) rows.push([m[1], m[2]]);
      else if (rows.length) rows[rows.length - 1][1] += " " + l.trim();
    }
    return `<div class="rv-kv">${rows.map(([k, v]) => `<div class="k">${esc(k)}</div><div>${inline(v)}</div>`).join("")}</div>`;
  }

  // Page briefs: a "file.html" line, then indented "field: value" lines.
  function briefs(lines) {
    const out = []; const cards = []; let cur = null;
    for (const l of lines) {
      if (/^\S+\.html$/.test(l.trim()) && !/^\s/.test(l)) { cur = { page: l.trim(), rows: [] }; cards.push(cur); continue; }
      const m = l.match(/^\s+([a-z ]+):\s+(.*)$/);
      if (cur && m) { cur.rows.push([m[1], m[2]]); continue; }
      if (!cur && l.trim()) out.push(`<p>${inline(l)}</p>`);
    }
    const label = { index: "Home", services: "Services", about: "About", contact: "Contact" };
    return out.join("") + `<div class="rv-cards">${cards.map((c) => {
      const slug = c.page.replace(/\.html$/, "");
      const name = label[slug] || slug.replace(/-/g, " ").replace(/\b\w/, (x) => x.toUpperCase());
      return `<div class="rv-card"><h4>${esc(name)}<span>${esc(c.page)}</span></h4><dl>${c.rows.map(([k, v]) =>
        `<dt>${esc(k.replace(/^\w/, (x) => x.toUpperCase()))}</dt><dd>${inline(v.replace(/^about 50 to 60 chars, e\.g\. /, "50–60 chars, e.g. "))}</dd>`).join("")}</dl></div>`;
    }).join("")}</div>`;
  }

  // Writing / compliance rules: "Heading:" or "Heading: text" lines, "- " bullets
  // (indented lines continue the bullet above), anything else is prose.
  function rules(lines) {
    const out = []; let list = null, para = null;
    const flush = () => {
      if (para) { out.push(`<p>${inline(para)}</p>`); para = null; }
      if (list) { out.push(`<ul>${list.map((x) => `<li>${inline(x)}</li>`).join("")}</ul>`); list = null; }
    };
    for (const l of lines) {
      if (!l.trim()) { flush(); continue; }
      let m;
      if ((m = l.match(/^-\s+(.*)$/))) { if (para) flush(); (list = list || []).push(m[1]); continue; }
      if (/^\s{2,}\S/.test(l) && list) { list[list.length - 1] += " " + l.trim(); continue; }
      if ((m = l.match(/^([A-Z][A-Za-z\-/ ()]{1,60}?):\s*(.*)$/)) && !/^\s/.test(l)) {
        flush(); out.push(`<div class="rv-h">${esc(m[1])}</div>`);
        if (m[2]) para = m[2];
        continue;
      }
      if (list) flush();
      para = para ? para + " " + l.trim() : l.trim();
    }
    flush();
    return out.join("");
  }

  /** Human-readable HTML for one guideline block. kind: brand | brief | rules (default). */
  function render(text, kind) {
    const all = String(text || "").replace(/\r/g, "").split("\n");
    const head = all[0] && all[0].startsWith("===") ? all.shift() : "";
    const note = head ? noteOf(head) : "";
    const body = kind === "brand" ? brand(all) : kind === "brief" ? briefs(all) : rules(all);
    return `<div class="rv">${note ? `<p class="rv-note">${esc(note.replace(/^\w/, (x) => x.toUpperCase()))}</p>` : ""}${body}</div>`;
  }

  /** An onboarding answer key as a label: "services_offered" → "Services offered". */
  const label = (k) => String(k).replace(/_/g, " ").replace(/\s+/g, " ").trim().replace(/^\w/, (x) => x.toUpperCase());
  const chips = (keys) => `<div class="rv-chips">${(keys || []).map((k) => `<span class="rv-chip">${esc(label(k))}</span>`).join("")}</div>`;

  window.G99Rules = { render, chips, label };
})();
