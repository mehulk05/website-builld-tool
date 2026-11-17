// node test-guidelines-writers.js
// Every writer gets the team's content guidelines (TED Content guidelines, Cowork "Content Production" docs, 16 Nov 2026):
// the Content Agent's brief, the design agent's page builds, and the compliance verdict on a plan.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

test("B3: the Content Agent brief names guidelines/INSTRUCTIONS.md", () => {
  const src = fs.readFileSync(path.join(__dirname, "lib/ted/content-agent/index.js"), "utf8");
  const brief = src.slice(src.indexOf("function brief(work)"), src.indexOf("function repairBrief"));
  assert.match(brief, /guidelines\/INSTRUCTIONS\.md exists, read it FIRST/);
  const plan = fs.readFileSync(path.join(__dirname, "lib/ted/content-agent/PLAN.md"), "utf8");
  assert.match(plan, /INSTRUCTIONS\.md` \(when it is there\) is the team's agent instructions/);
  assert.match(plan, /"compliance": \{ "verdict": "PASS"/);
});

test("compliance verdict: only PASS / PROVISIONAL PASS / BLOCK, only when guidelines were given", () => {
  const { complianceOf } = require("./lib/ted/content-agent/index.js");
  assert.deepStrictEqual(complianceOf({ verdict: "provisional  pass", changes: ["a", " "] }, [{}]), { verdict: "PROVISIONAL PASS", changes: ["a"] });
  assert.strictEqual(complianceOf({ verdict: "LOOKS GOOD" }, [{}]), null, "a made-up verdict is never shown as a pass");
  assert.strictEqual(complianceOf({ verdict: "PASS" }, []), null, "no guidelines given: no verdict");
  assert.strictEqual(complianceOf(null, [{}]), null);
});

test("B4: a design-agent page build puts the guidelines in its folder and every prompt names them", async () => {
  const DA = require("./lib/design-agent");
  const prompts = [];
  let workSeen = null;
  const home = "<!doctype html><html><head></head><body><header><a href=\"/\">Home</a><a href=\"/services/\">Services</a></header><main><h1>Clinic</h1><p>" + "words ".repeat(800) + "</p></main><footer>f</footer></body></html>";
  const agent = DA.createDesignAgent({
    claude: async (parts) => { prompts.push(parts[0].text); throw new Error("stop after the first prompt"); },
    db: { latestPages: async () => [{ slug: "home", title: "Home", html: home }], latestVersion: async () => null, latestDesign: async () => null },
    jobStep: () => {}, saveJobs: () => {}, unpack: () => {},
    fetchText: async () => home,
    guidelines: async (job, work) => {
      workSeen = work;
      const dir = path.join(work, "guidelines");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "INSTRUCTIONS.md"), "StoryBrand. Ask, never invent.");
      fs.writeFileSync(path.join(dir, "INDEX.md"), "# Content guidelines\n");
      return { files: [{ name: "Agent instructions", kind: "instructions", text: "INSTRUCTIONS.md" }], missing: [], note: null };
    },
  });
  const job = agent.newBuildJob({ clientKey: "test-client", betaUrl: "https://beta.example.com", businessName: "Test",
    pages: [{ slug: "botox", title: "Botox", isNew: true, section: "services", liveUrl: "https://example.com/botox/" }] });
  await agent.runBuildJob(job).catch(() => {});
  assert.ok(workSeen, "the job asked for guidelines");
  assert.ok(fs.existsSync(path.join(workSeen, "guidelines", "INSTRUCTIONS.md")));
  assert.deepStrictEqual(job.guidelines.given, ["Agent instructions"]);
  assert.ok(prompts.length >= 1, "a prompt was sent");
  assert.match(prompts[0], /Content guidelines: read guidelines\/INDEX\.md and guidelines\/INSTRUCTIONS\.md first/);
  assert.match(prompts[0], /stay exactly as they are/, "copied words stay exact");
});

test("B4: no guidelines collaborator / TED down: the build still runs, prompt has no guidelines line", async () => {
  const DA = require("./lib/design-agent");
  const prompts = [];
  const home = "<!doctype html><html><body><header><a href=\"/\">Home</a></header><main><p>" + "words ".repeat(800) + "</p></main></body></html>";
  const agent = DA.createDesignAgent({
    claude: async (parts) => { prompts.push(parts[0].text); throw new Error("stop"); },
    db: { latestPages: async () => [{ slug: "home", title: "Home", html: home }], latestVersion: async () => null, latestDesign: async () => null },
    jobStep: () => {}, saveJobs: () => {}, unpack: () => {}, fetchText: async () => home,
    guidelines: async () => { throw new Error("TED down"); },
  });
  const job = agent.newBuildJob({ clientKey: "test-client-2", betaUrl: "https://beta.example.com", businessName: "Test",
    pages: [{ slug: "botox", title: "Botox", isNew: true, section: "services", liveUrl: "https://example.com/botox/" }] });
  await agent.runBuildJob(job).catch(() => {});
  assert.match(job.guidelines.note, /Guidelines not loaded: TED down/);
  if (prompts.length) assert.doesNotMatch(prompts[0], /Content guidelines: read/);
});

test("B5/B6: edit jobs and service pages carry the agent instructions in their prompts", () => {
  const server = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");
  assert.match(server, /req\.writingRules \? "\\n" \+ req\.writingRules : ""/, "edit planner prompt");
  assert.match(server, /\(req && req\.writingRules\) \? "\\n" \+ req\.writingRules : ""/, "file editor prompt");
  assert.match(server, /P\.contentAgent \? "" : await editWritingRules\(job\)/, "not for a Content Agent apply");
  assert.match(server, /writingRules: await editWritingRules\(job\)\.catch/, "services job");
  const run = fs.readFileSync(path.join(__dirname, "lib/oneshot/run.js"), "utf8");
  assert.match(run, /\.\.\.\(o\.writingRules \? \["", o\.writingRules\] : \[\]\)/, "service page writer prompt");
});
