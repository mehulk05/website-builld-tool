// node test-service-template.js — one service template per client: every service page is the template
// filled with its own content, and its words come out exactly as they were (the restyle's word check).
const ST = require("./lib/design-agent/serviceTemplate");
const { textDifference } = require("./lib/design-agent/index");

let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; } else { fail++; console.log("FAIL", name); } };

const chrome = (main, title = "Botox | Drip Docx") => `<!doctype html><html><head><title>${title}</title><meta name="description" content="About ${title}"></head>
<body><header class="g99-site-header"><a href="/">Drip Docx</a><nav><a href="/botox/">Botox</a></nav></header>${main}
<footer class="g99-site-footer"><p>Vienna, VA</p></footer><div class="bar"><a href="tel:1">Call us</a></div></body></html>`;

const MAIN = `<main>
<section data-g99-block="hero"><h1 data-g99-slot="heading"></h1><div data-g99-slot="content"></div><img data-g99-slot="image" src="" alt=""></section>
<section data-g99-block="section"><h2 data-g99-slot="heading"></h2><div data-g99-slot="content"></div></section>
<section data-g99-block="section-image"><h2 data-g99-slot="heading"></h2><div data-g99-slot="content"></div><figure data-g99-slot="image"><img src="" alt=""></figure></section>
<section data-g99-block="faq"><h2 data-g99-slot="heading"></h2><div data-g99-slot="content"></div><details data-g99-item><summary data-g99-slot="question"></summary><div data-g99-slot="answer"></div></details></section>
<section data-g99-block="cta"><h2 data-g99-slot="heading"></h2><div data-g99-slot="content"></div></section>
</main>`;
const TPL = chrome(MAIN, "Dermal Fillers | Drip Docx");

const page = chrome(`<main>
<section class="page-hero"><h1>Botox in Vienna, VA</h1><p>Smooth lines with <strong>Botox</strong>.</p><img src="/a.jpg" alt="Botox"><a class="btn" href="/contact/">Book now</a></section>
<div class="marquee"><span>Forehead</span><span>Crow's feet</span></div>
<section><h2>Benefits of Botox</h2><img src="/b.jpg" alt="Results"><ul><li>Quick</li><li>No downtime</li></ul></section>
<section><h2>What to expect</h2><h3>Consultation</h3><p>We talk first.</p><div class="step">Then we treat.</div></section>
<section><h2>Frequently asked questions</h2><details><summary>Does it hurt?</summary><p>Very little.</p></details><details><summary>How long?</summary><p>3 months.</p></details></section>
<section><h2>Visit Drip Docx</h2><p>Book today.</p><a href="/contact/">Contact us</a><a href="tel:1">Call</a></section>
</main>`);

// The template rules.
ok("a template that keeps the rules passes", ST.checkTemplate(TPL) === "");
ok("words of the template's own are refused", /words of its own/.test(ST.checkTemplate(TPL.replace('<div data-g99-slot="content"></div></section>\n<section data-g99-block="section-image">', '<div data-g99-slot="content"></div><p>Our treatments</p></section>\n<section data-g99-block="section-image">'))));
ok("a button label in the template is refused", /words of its own/.test(ST.checkTemplate(TPL.replace('<section data-g99-block="cta"><h2 data-g99-slot="heading"></h2><div data-g99-slot="content"></div>', '<section data-g99-block="cta"><h2 data-g99-slot="heading"></h2><div data-g99-slot="content"></div><a href="/contact/">Book</a>'))));
ok("no section block is refused", /section/.test(ST.checkTemplate(chrome("<main><div data-g99-block=\"hero\"><div data-g99-slot=\"content\"></div></div></main>"))));
ok("no <main> is refused", /main/.test(ST.checkTemplate("<html><body><header></header><footer></footer></body></html>")));
ok("a heading after its content is refused", /before the content/.test(ST.checkTemplate(TPL.replace('<section data-g99-block="section"><h2 data-g99-slot="heading"></h2><div data-g99-slot="content"></div>', '<section data-g99-block="section"><div data-g99-slot="content"></div><h2 data-g99-slot="heading"></h2>'))));

// Filling: same words in the same order, links and photos kept.
const r = ST.fill(TPL, page);
ok("the filled page keeps every word in order", r.html && textDifference(page, r.html) === "");
ok("the page keeps its own title", /<title>Botox \| Drip Docx<\/title>/.test(r.html));
ok("the page keeps its own description", /content="About Botox \| Drip Docx"/.test(r.html));
ok("every link is kept", ["/contact/", "tel:1"].every((h) => r.html.includes(`href="${h}"`)) && (r.html.match(/href="\/contact\/"/g) || []).length >= 2);
ok("every photo is kept", ['src="/a.jpg"', 'src="/b.jpg"'].every((s) => r.html.includes(s)));
ok("the hero is the template's hero", /data-g99-block="hero"[\s\S]*Botox in Vienna/.test(r.html));
ok("the FAQ uses the template's FAQ items", (r.html.match(/data-g99-item/g) || []).length === 2);
ok("the last section with buttons is the closing call", /data-g99-block="cta"[\s\S]*Visit Drip Docx/.test(r.html));
ok("a section with a photo uses the photo block", /data-g99-block="section-image"[\s\S]*Benefits of Botox/.test(r.html));
ok("the template's empty example blocks are gone", (r.html.match(/data-g99-block=/g) || []).length === 6);
ok("header and footer are the template's", r.html.includes("g99-site-header") && r.html.includes("g99-site-footer"));
ok("a page without <main> is left to the restyle", !!ST.fill(TPL, "<html><body><p>Hi</p></body></html>").why);

// Two service pages from one template: the same blocks in the same look.
const other = chrome(`<main><section><h1>Microneedling</h1><p>Renew skin.</p><img src="/m.jpg" alt=""></section><section><h2>Who is it for?</h2><p>Most skin types.</p></section></main>`, "Microneedling");
const r2 = ST.fill(TPL, other);
ok("a second service page passes the word check", r2.html && textDifference(other, r2.html) === "");
ok("both pages open with the same hero block", /<section data-g99-block="hero">/.test(r2.html) && /<section data-g99-block="hero">/.test(r.html));

// 6 Nov rerun: the template copied the anchor's header, which had an address bar the site's pages do not;
// every filled page failed by those words. With a restyled service page as the chrome, they pass.
const TPL_ADDR = TPL.replace('<header class="g99-site-header">', '<header class="g99-site-header"><p>2102B Gallows Road, second floor, Vienna</p>').replace("</head>", "<style>.hero{color:red}</style></head>");
ok("the anchor's extra header words fail the word check", textDifference(page, ST.fill(TPL_ADDR, page).html) !== "");
const restyled = chrome("<main><p>restyled body</p></main>", "Botox | Drip Docx").replace('<header class="g99-site-header">', '<header class="g99-site-header g99-new">');
const rc = ST.fill(TPL_ADDR, page, { chrome: restyled });
ok("with the restyled page's header and footer the words pass", rc.html && textDifference(page, rc.html) === "");
ok("the restyled page's header is used", rc.html.includes("g99-new") && !rc.html.includes("Gallows Road"));
ok("the template's block CSS comes along", rc.html.includes(".hero{color:red}"));
ok("the body is the template's", /data-g99-block="hero"[\s\S]*Botox in Vienna/.test(rc.html) && !rc.html.includes("restyled body"));
ok("a chrome page without <main> is refused", !!ST.fill(TPL, page, { chrome: "<html><body><header></header></body></html>" }).why);

// 7 Nov local run: a row of buttons in a wrapper kept the page's own classes and turned cream on cream.
const btnRow = chrome('<main><section><h1>Dermal Fillers</h1><p>Soft volume.</p><div class="hero-ctas"><a class="btn btn-light" href="/contact/">Book dermal fillers</a> <a class="btn btn-outline-light" href="/services/">View all treatments</a></div></section></main>');
const rb = ST.fill(TPL, btnRow);
ok("a row of buttons becomes the template's buttons", (rb.html.match(/class="g99-btn"/g) || []).length === 2 && !rb.html.includes("btn-light"));
ok("the button row keeps its words and links", textDifference(btnRow, rb.html) === "" && rb.html.includes('href="/services/"'));
ok("a sentence with a link is still a paragraph", /<p>Call <a href="tel:1">us<\/a> today<\/p>/.test(ST.fill(TPL, chrome('<main><section><h2>Visit</h2><div>Call <a href="tel:1">us</a> today</div></section></main>')).html));

// Which pages are services.
const pages = [{ slug: "services", html: chrome('<main><a href="/botox/">Botox</a><a href="https://x.com/microneedling/">M</a><a href="/skin-services/">Skin</a><a href="/contact/">C</a></main>') },
  { slug: "botox", html: page }, { slug: "microneedling", html: other }, { slug: "skin-services", html: other }, { slug: "contact", html: other }];
ok("services are the pages the services page links to", JSON.stringify(ST.servicePagesOf({ rest: ["botox", "microneedling", "skin-services", "contact"], pages })) === '["botox","microneedling"]');
ok("TED's list wins when given", JSON.stringify(ST.servicePagesOf({ rest: ["botox", "microneedling"], pages, given: [{ slug: "microneedling" }] })) === '["microneedling"]');
ok("an exact copy is never a templated page", JSON.stringify(ST.servicePagesOf({ rest: ["botox", "microneedling"], pages, skip: ["botox"] })) === '["microneedling"]');
ok("stored pages' relative links (botox.html) are understood", JSON.stringify(ST.servicePagesOf({ rest: ["botox", "microneedling"],
  pages: [{ slug: "services", html: chrome('<main><a href="botox.html">B</a><a href="microneedling.html#x">M</a></main>') }] })) === '["botox","microneedling"]');
const gallery = chrome('<main><section><h2>Inside the world of Drip Docx</h2><a href="https://instagram.com/x/"><img src="/g1.jpg" alt=""></a><a href="https://instagram.com/y/"><img src="/g2.jpg" alt=""></a></section></main>');
const rg = ST.fill(TPL, gallery);
ok("a linked photo keeps its link", rg.html.includes('<a href="https://instagram.com/x/"><img src="/g1.jpg"') && rg.html.includes('href="https://instagram.com/y/"'));
ok("a linked photo page still keeps its words", textDifference(gallery, rg.html) === "");
ok("a page outside this restyle is not touched", JSON.stringify(ST.servicePagesOf({ rest: ["botox"], pages })) === '["botox"]');

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
