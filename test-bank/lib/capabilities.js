// What the revision tool can carry out today, per kind of change. Every labelled
// "do" item names the capability it needs; the coverage report counts how much
// of the real work the tool can actually finish, and moves when this table does.
//
// Update the status here when a capability ships, with the PR that shipped it.
"use strict";

const CAPABILITIES = {
  text:           { status: "yes",     what: "change, fix or remove visible wording (headings, paragraphs, buttons, stats)", since: "PR #16" },
  menu:           { status: "yes",     what: "rename, relink, add or remove a menu item",                                     since: "PR #21" },
  style:          { status: "partial", what: "spacing, font size/weight/colour, letter spacing, shadows, hover, backgrounds — via page CSS only" },
  responsive:     { status: "partial", what: "mobile/tablet-only fixes — via CSS media queries only" },
  link:           { status: "yes",     what: "where a button, image, card or menu item points; every link to one target at once; same/new tab; broken links", since: "link commands (::links)" },
  "image-reuse":  { status: "yes",     what: "swap an image for one already on the site, exchange two, keep heads in view", since: "image commands (::images)" },
  "image-upload": { status: "yes",     what: "put a photo the requester attached onto the site (not one behind a link)", since: "image commands (::images)" },
  section:        { status: "yes",     what: "move, remove, duplicate or reorder sections/blocks; copy a section or a design from another page", since: "section commands (::layout)" },
  setting:        { status: "no",      what: "a widget option: autoplay, 'show more', accordion, carousel arrows, animations" },
  "page-new":     { status: "no",      what: "create a new page (team page, landing page, provider page)" },
  // Never the tool's, by design — a person does these, and the tool's job is to
  // say so and route them.
  "image-new":    { status: "person",  what: "a new image that was not provided (stock number, 'something else', Drive folder)" },
  "image-edit":   { status: "person",  what: "retouch or edit a photo" },
  content:        { status: "person",  what: "write or rewrite copy" },
  design:         { status: "person",  what: "a redesign or new layout concept" },
  ecommerce:      { status: "person",  what: "shop / product migration / checkout" },
  form:           { status: "person",  what: "Growth99 form, chatbot, integrations" },
  video:          { status: "person",  what: "video hosting / speed" },
  clarify:        { status: "question", what: "the request needs an answer before anything can be done" },
};

const doable = (cap) => ["yes", "partial"].includes((CAPABILITIES[cap] || {}).status);

module.exports = { CAPABILITIES, doable };
