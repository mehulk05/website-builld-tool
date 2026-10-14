"use strict";
const assert = require("assert");
const { verifyItem } = require("./lib/browser/verify");

const desired = ["About Us", "Treatments", "Gift Cards", "Shop", "Reviews", "Contact Us"];
const hrefs = ["/about-us/", "/treatments/", "https://booking.example/giftcards", "/shop/", "/reviews/", "/contact-us/"];
const link = (text, href, type, ids = []) => ({ tag: "a", text, href, visible: true, doc: { type }, ids, id: ids[0] || "", style: {} });
const header = desired.map((label, i) => link(label, hrefs[i], "header"));
const snapshot = (footer) => ({ views: { desktop: { elements: [
  ...header, ...footer.map(([label, href]) => link(label, href, "footer", ["ddca33b"])),
] } } });
const request = { kind: "menu", pages: ["footer"], ids: { changed: ["ddca33b"] },
  instruction: "In the site-wide footer's EXPLORE menu, add Gift Cards and Shop so the footer matches the header menu shown in the screenshot (About Us, Treatments, Gift Cards, Shop, Reviews, Contact Us). Point each new footer item to the same URL as the header." };
const correct = snapshot(desired.map((label, i) => [label, hrefs[i]]));
const duplicated = snapshot([
  ["About Us", hrefs[0]], ["Treatments", hrefs[1]], ["Gift Cards", "/blogs/"],
  ["Shop", "/memberships/"], ["Reviews", hrefs[4]], ["Contact Us", hrefs[5]],
  ["GIFT CARDS", "/contact-us/"], ["SHOP", "/contact-us/"],
]);
const wrongLink = snapshot(desired.map((label, i) => [label, i === 3 ? "/contact-us/" : hrefs[i]]));
const ordered = { ...request, title: "Reorder footer Explore menu to match header order",
  instruction: "Reorder the items in the site-wide footer's EXPLORE menu so they read top to bottom: About Us, Treatments, Gift Cards, Shop, Reviews, Contact Us — exactly the header order." };
const removed = { ...request, title: "Remove Blogs and Memberships from footer Explore menu",
  instruction: "In the site-wide footer's EXPLORE menu, remove the BLOGS and MEMBERSHIPS menu items." };

assert.strictEqual(verifyItem(request, duplicated, correct).status, "done");
assert.match(verifyItem(request, duplicated, duplicated).note, /duplicate|order|link/i);
assert.strictEqual(verifyItem(ordered, duplicated, correct).status, "done");
assert.strictEqual(verifyItem(ordered, duplicated, duplicated).status, "not_done");
assert.match(verifyItem(request, duplicated, wrongLink).note, /footer "Shop" link goes to/);
assert.strictEqual(verifyItem(removed, duplicated, duplicated).status, "done");
console.log("TED footer menu verification tests passed");
