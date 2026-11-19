"use strict";
// node test-loom.js - a Loom video in a request, watched (lib/ted/loom.js), with
// stand-ins for Loom, ffmpeg and the model. The real Skinflection video (TED 96314)
// was checked through /api/ted-understand.
const assert = require("assert");
const fs = require("fs");
const L = require("./lib/ted/loom");
const ATTACH = require("./lib/ted/attachments");
const { parseJsonLoose } = require("./lib/ted/understand");

let pass = 0, fail = 0;
const t = async (name, fn) => { try { await fn(); pass++; console.log("  ok  ", name); } catch (e) { fail++; console.log("  FAIL", name, "\n      ", e.stack.split("\n").slice(0, 2).join("\n       ")); } };

const ID = "fdbfad68c31c40f6a1c47729f8df0b55";
const ok = (body, type = "application/json") => ({ ok: true, status: 200, type, buf: Buffer.isBuffer(body) ? body : Buffer.from(typeof body === "string" ? body : JSON.stringify(body)) });
function site({ transcoded = { url: "https://cdn.loom.example/v.mp4" }, duration = 116 } = {}) {
  const calls = [];
  return {
    calls,
    fetch: async (url, init) => {
      calls.push(`${(init && init.method) || "GET"} ${url}`);
      if (url.startsWith("https://www.loom.com/v1/oembed")) return ok({ title: "Update Wilmette Location and Page Name", duration });
      if (url.includes("/transcoded-url")) return transcoded ? ok(transcoded) : { ok: false, status: 404, type: "", buf: Buffer.from("{}") };
      if (url === "https://cdn.loom.example/v.mp4") return ok(Buffer.alloc(1000, 7), "video/mp4");
      return { ok: false, status: 404, type: "", buf: Buffer.alloc(0) };
    },
  };
}
// ffmpeg stand-in: writes whatever output file it is asked for.
function ffmpeg(log = []) {
  return async (args) => {
    log.push(args);
    const out = args[args.length - 1];
    fs.writeFileSync(out, out.endsWith(".jpg") ? Buffer.from(`frame@${args[args.indexOf("-ss") + 1]}`) : Buffer.alloc(500, 1));
    return { code: 0, stderr: "" };
  };
}
const answer = {
  summary: "Update the Wilmette location and rename a page.",
  transcript: [{ t: "0:01", text: "Hi team, so we just need to fix the..." }, { t: "1:19", text: "So the facial rejuvenation page will be updated to Laser Skin Renewal." }],
  changes: [
    { t: "0:10", say: "add a photo here", what: "Add a photo and 'Coming Soon' to the Wilmette location", page: "Home", onScreen: "WILMETTE - COMING SOON" },
    { t: "1:19", say: "updated to Laser Skin Renewal", what: "Rename 'Facial Rejuvenation' to 'Laser Skin Renewal'", page: "https://skinflectionspa.gogroth.com/services/facial-rejuvenation/", onScreen: "FACIAL REJUVENATION" },
    { t: "9:99", what: "beyond the end of the video" },
    { t: "0:30", what: "" },
  ],
};

(async () => {
  await t("loomId: share and embed links, nothing else", () => {
    assert.strictEqual(L.loomId(`https://www.loom.com/share/${ID}`), ID);
    assert.strictEqual(L.loomId(`https://loom.com/embed/${ID}?sid=x`), ID);
    assert.strictEqual(L.loomId("https://www.loom.com/looms/videos"), null);
    assert.strictEqual(L.loomId(`https://evil.example/www.loom.com/share/${ID}`), null);
  });
  await t("seconds and clock", () => {
    assert.strictEqual(L.seconds("1:19"), 79);
    assert.strictEqual(L.seconds("0:42.5"), 42.5);
    assert.strictEqual(L.seconds("x"), null);
    assert.strictEqual(L.clock(79), "1:19");
  });
  await t("readLoom: watches the small copy, keeps real changes, a frame at each", async () => {
    const s = site(), log = [];
    let sent = null;
    const r = await L.readLoom(`https://www.loom.com/share/${ID}`, {
      fetch: s.fetch, ffmpeg: ffmpeg(log), parseJson: parseJsonLoose, tmpRoot: require("os").tmpdir(),
      gemini: async (parts) => { sent = parts; return "```json\n" + JSON.stringify(answer) + "\n```"; },
    });
    assert.strictEqual(r.title, "Update Wilmette Location and Page Name");
    assert.strictEqual(r.changes.length, 2, "no empty change, nothing past the end");
    assert.deepStrictEqual(r.changes.map((c) => c.t), [10, 79]);
    assert.deepStrictEqual(r.frames.map((f) => f.buf.toString()), ["frame@10.50", "frame@79.50"]);
    assert.strictEqual(sent[1].inlineData.mimeType, "video/mp4");
    assert.ok(log[0].includes("-vf") && /scale='min\(960,iw\)'/.test(log[0].join(" ")), "the copy for the model is small");
    assert.ok(s.calls.some((c) => c.startsWith("POST https://www.loom.com/api/campaigns/sessions/" + ID)));
  });
  await t("readLoom: a private video, a long one, a model that cannot answer", async () => {
    const base = { ffmpeg: ffmpeg(), parseJson: parseJsonLoose, gemini: async () => "{}" };
    await assert.rejects(L.readLoom(`https://www.loom.com/share/${ID}`, { ...base, fetch: site({ transcoded: null }).fetch }), /private or not shared/);
    await assert.rejects(L.readLoom(`https://www.loom.com/share/${ID}`, { ...base, fetch: site({ duration: 3600 }).fetch }), /more than 15 minutes/);
    await assert.rejects(L.readLoom(`https://www.loom.com/share/${ID}`, { ...base, fetch: site().fetch }), /could not be read into a list/);
  });
  await t("loomText: changes in order with their moment, page, words and screenshot", () => {
    const r = { url: `https://www.loom.com/share/${ID}`, title: "T", duration: 116, summary: "S",
      transcript: [{ t: 1, text: "Hi" }], changes: [{ t: 10, what: "A", page: "Home", onScreen: "X", say: "a" }, { t: 79, what: "B", page: "", onScreen: "", say: "" }] };
    const s = L.loomText(r, [17, null]);
    assert.match(s, /LOOM VIDEO https:\/\/www\.loom\.com\/share\/\w+ "T" \(1:56\) - the tool watched it/);
    assert.match(s, /make that item a "question" instead of guessing/);
    assert.match(s, /1\. \[0:10\] A - page: Home - on screen: X - they say: "a" \[Screenshot 17\] is the video at that moment\./);
    assert.match(s, /2\. \[1:19\] B$/m);
    assert.match(s, /\[0:01\] Hi/);
  });
  // Loom's own transcript: GraphQL -> a signed cdn.loom.com link -> {phrases:[{ts, value}]}.
  const PHRASES = { phrases: [{ ts: 1.84, value: "Hey team,  hope you are well." }, { ts: 79.2, value: "Rename facial rejuvenation to Laser Skin Renewal." }, { ts: "x", value: "bad" }, { ts: 90, value: "" }] };
  function withTranscript(base, { gql = true, cdn = "https://cdn.loom.com/mediametadata/transcription/x.json?sig=1", phrases = PHRASES } = {}) {
    return async (url, init) => {
      if (url === "https://www.loom.com/graphql") {
        base.calls.push(`POST ${url} ${init.body}`);
        return gql ? ok({ data: { fetchVideoTranscript: cdn ? { source_url: cdn, __typename: "VideoTranscriptDetails" } : { __typename: "InvalidRequestWarning" } } }) : { ok: false, status: 500, type: "", buf: Buffer.from("") };
      }
      if (cdn && url === cdn) return ok(phrases);
      return base.fetch(url, init);
    };
  }
  await t("loomTranscript: Loom's phrases, cleaned; [] when there is none, never throws", async () => {
    const s = site();
    const tr = await L.loomTranscript(ID, withTranscript(s));
    assert.deepStrictEqual(tr, [{ t: 1.84, text: "Hey team, hope you are well." }, { t: 79.2, text: "Rename facial rejuvenation to Laser Skin Renewal." }]);
    assert.ok(s.calls[0].includes(`"videoId":"${ID}"`) && s.calls[0].includes("FetchVideoTranscript"));
    assert.deepStrictEqual(await L.loomTranscript(ID, withTranscript(site(), { cdn: null })), [], "private / not transcribed");
    assert.deepStrictEqual(await L.loomTranscript(ID, withTranscript(site(), { gql: false })), [], "Loom not answering");
    assert.deepStrictEqual(await L.loomTranscript(ID, withTranscript(site(), { cdn: "https://evil.example/x.json" })), [], "only Loom's own cdn");
    assert.deepStrictEqual(await L.loomTranscript(ID, async () => { throw new Error("offline"); }), []);
  });
  await t("readLoom: Loom's transcript goes to the model, and is the one the request carries", async () => {
    let sent = null;
    const r = await L.readLoom(`https://www.loom.com/share/${ID}`, {
      fetch: withTranscript(site()), ffmpeg: ffmpeg(), parseJson: parseJsonLoose,
      gemini: async (parts) => { sent = parts[0].text; return JSON.stringify(answer); },
    });
    assert.match(sent, /Loom's own transcript of what is said/);
    assert.match(sent, /\[1:19\] Rename facial rejuvenation to Laser Skin Renewal\./);
    assert.match(sent, /"transcript": \[\],/, "the model does not write the transcript out again");
    assert.strictEqual(r.watched, true);
    assert.strictEqual(r.transcriptFrom, "loom");
    assert.deepStrictEqual(r.transcript.map((x) => x.text), ["Hey team, hope you are well.", "Rename facial rejuvenation to Laser Skin Renewal."]);
    assert.strictEqual(r.changes.length, 2);
    const s = L.loomText(r, [5, 6]);
    assert.match(s, /What is said, word for word \(Loom's own transcript\):/);
  });
  await t("readLoom: no Loom transcript - the model writes it, as before", async () => {
    let sent = null;
    const r = await L.readLoom(`https://www.loom.com/share/${ID}`, {
      fetch: withTranscript(site(), { cdn: null }), ffmpeg: ffmpeg(), parseJson: parseJsonLoose,
      gemini: async (parts) => { sent = parts[0].text; return JSON.stringify(answer); },
    });
    assert.ok(!/Loom's own transcript/.test(sent));
    assert.match(sent, /"transcript": \[\{"t": "m:ss"/);
    assert.strictEqual(r.transcriptFrom, "model");
    assert.strictEqual(r.transcript.length, 2);
  });
  await t("readLoom: not watchable, but Loom's transcript read - the request is read from what is said", async () => {
    const long = await L.readLoom(`https://www.loom.com/share/${ID}`, {
      fetch: withTranscript(site({ duration: 3600 })), ffmpeg: ffmpeg(), parseJson: parseJsonLoose, gemini: async () => { throw new Error("not called"); },
    });
    assert.strictEqual(long.watched, false);
    assert.match(long.notWatched, /more than 15 minutes/);
    assert.deepStrictEqual(long.frames, []);
    const failed = await L.readLoom(`https://www.loom.com/share/${ID}`, {
      fetch: withTranscript(site()), ffmpeg: ffmpeg(), parseJson: parseJsonLoose, gemini: async () => { throw new Error("Gemini 503"); },
    });
    assert.strictEqual(failed.watched, false);
    assert.match(failed.notWatched, /Gemini 503/);
    const s = L.loomText(failed, []);
    assert.match(s, /the tool could NOT watch it \(Gemini 503\), but read Loom's own transcript/);
    assert.match(s, /make that item a "question" instead of guessing/);
    assert.match(s, /\[1:19\] Rename facial rejuvenation/);
    assert.ok(!/asks for no changes/.test(s), "no transcript-only read says 'no changes'");
    // No transcript either: as before, the caller hands it to a person.
    await assert.rejects(L.readLoom(`https://www.loom.com/share/${ID}`, {
      fetch: withTranscript(site(), { cdn: null }), ffmpeg: ffmpeg(), parseJson: parseJsonLoose, gemini: async () => { throw new Error("Gemini 503"); },
    }), /Gemini 503/);
  });
  await t("loomText: a long transcript is kept up to MAX_TRANSCRIPT characters", () => {
    const transcript = Array.from({ length: 400 }, (_, i) => ({ t: i * 2, text: "word ".repeat(10).trim() }));
    const s = L.loomText({ url: "u", title: "", duration: 0, summary: "", transcript, transcriptFrom: "loom", watched: true, changes: [] }, []);
    const body = s.split("-----\n")[1].split("\n-----")[0];
    assert.ok(body.length > 6000 && body.length <= L.MAX_TRANSCRIPT + 3, `kept ${body.length}`);
  });
  await t("a Loom the tool read is not also handed to the developer", async () => {
    const link = `https://www.loom.com/share/${ID}`;
    const read = await ATTACH.readDocuments({ links: [link], done: [link], fetch: async () => ({ ok: false }) });
    assert.ok(!/LOOM VIDEOS ARE NOT DONE BY THE TOOL/.test(read.text));
    const unread = await ATTACH.readDocuments({ links: [link], done: [], fetch: async () => ({ ok: false }) });
    assert.match(unread.text, /LOOM VIDEOS ARE NOT DONE BY THE TOOL/);
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
