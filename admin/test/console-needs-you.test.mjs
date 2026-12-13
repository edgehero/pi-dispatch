import assert from "node:assert/strict";
import { test } from "node:test";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { stateOf } from "../src/console/live.mjs";
import { NEED_KINDS, NEED_UNSUGGESTED, NEED_VIEWER_TEXT, NEEDS_YOU_HOME_MAX, needItemHtml, needsYouOrder, needsYouRequestIds } from "../src/console/needs-you.mjs";
import { loadPageData, renderPage } from "../src/console/pages.mjs";
import { html } from "../src/console/html.mjs";

/**
 * Issue #1356, the Needs you item (the WorkNeedsYou card): its order, which requests a page reads the words of, its
 * three sizes, and that a request's words reach an operator escaped and nobody else (REQ-CONSOLE-SECURITY (l)).
 */

const MIN = 60_000;
const QID = "a".repeat(64);
const AID = "b".repeat(64);

test("Needs you's order: Blocking, then High, then the oldest; an item whose start is not known last, in the order built", () => {
  const items = [
    { kind: "failed", at: NOW - 50 * MIN, ref: "old-failed" },
    { kind: "question", prio: "high", at: NOW - 5 * MIN, ref: "high-new" },
    { kind: "doctor", at: null, ref: "doctor" },
    { kind: "question", prio: "blocking", at: NOW - 1 * MIN, ref: "blocking" },
    { kind: "question", prio: "high", at: NOW - 30 * MIN, ref: "high-old" },
    { kind: "resident", at: null, ref: "resident" },
    { kind: "question", prio: "low", at: NOW - 60 * MIN, ref: "low-oldest" },
  ];
  assert.deepEqual(needsYouOrder(items).map((i) => i.ref), ["blocking", "high-old", "high-new", "low-oldest", "old-failed", "doctor", "resident"]);
  assert.equal(NEEDS_YOU_HOME_MAX, 5);
});

test("a page reads the words of the most urgent open requests only, at most five of each kind, never an answered one", () => {
  const q = (n, over = {}) => ({ jobId: `gh-q${n}`, parkedAt: NOW - n * MIN, question: { id: String(n).repeat(64).slice(0, 64).replace(/[^a-f0-9]/g, "a"), state: "open" }, ...over });
  const parked = [
    ...Array.from({ length: 7 }, (_, i) => ({ jobId: `gh-q${i}`, parkedAt: NOW - i * MIN, question: { id: `${i}`.padStart(64, "c"), state: "open" } })),
    { jobId: "gh-a1", parkedAt: NOW, reason: "awaiting-approval", approval: { requestId: AID }, request: { priority: "blocking" } },
    { jobId: "gh-done", parkedAt: NOW - 100 * MIN, answered: true, question: { id: "d".repeat(64), state: "open" } },
    { jobId: "gh-busy", parkedAt: NOW - 100 * MIN, answering: "gh-x", question: { id: "e".repeat(64), state: "open" } },
    q(9, { question: { id: "not hex", state: "open" } }),
  ];
  const ids = needsYouRequestIds({ parked });
  assert.deepEqual(ids.approvals, [AID]);
  assert.equal(ids.questions.length, 5, "the five most urgent questions");
  assert.deepEqual(ids.questions, ["6", "5", "4", "3", "2"].map((n) => n.padStart(64, "c")), "the oldest first");
  assert.deepEqual(needsYouRequestIds({}), { questions: [], approvals: [] });
});

const ITEM = Object.freeze({
  kind: "question", project: "api", prio: "blocking", at: NOW - 26 * MIN, ref: "acme/api#131", title: "Needs a decision",
  lead: "Per API key, or per account?", quote: true, by: html`pi asked in <span class="code">gh-2f6a</span>`,
  why: "pi asked a person, and its run waits for the answer", suggest: html`<b>Per API key</b>, likely: billing meters per key`,
  blocks: html`<span class="code">#140</span>: the fix waits on it`,
  more: { summary: "The export limit is 60 a minute.", details: [{ title: "Now", body: "It counts per key." }], links: [{ label: "The limiter", url: "https://github.com/acme/api/blob/main/rate.ts" }], effects: [{ label: "Per API key", effect: "each key its own" }], change: "billing needs it per account" },
  acts: html`<a class="btn btn--sm" href="/run?id=gh-2f6a">Answer</a>`,
});

test("one item in three sizes: a row, a lane card and in full, each with the parts the card gives that size", () => {
  const row = String(needItemHtml(ITEM, { now: NOW }));
  assert.ok(row.startsWith('<li class="ny"><div class="ny__top"><span class="mk mk--ask" role="img" aria-label="Asks you" title="Asks you">?</span><span class="wf-ptag">api</span><span class="ny__ref" title="acme/api#131">acme/api#131</span><span class="ny__kind">Question</span><span class="ny__prio" title="Priority: blocking">'), row);
  assert.match(row, /<time class="ny__when" datetime="2026-10-08T15:13:08\.000Z" title="Asked 8 Oct, 15:13 UTC" data-ago>26m ago<\/time>/, "an age the script's local-time pass leaves as it is, what began it on hover");
  assert.match(row, /<blockquote class="ny__q"><p>“Per API key, or per account\?”<\/p><footer><span class="wf-pi wf-pi--sm">pi<\/span>pi asked in <span class="code">gh-2f6a<\/span><\/footer><\/blockquote>/);
  assert.match(row, /<dt>Why you<\/dt><dd>pi asked a person, and its run waits for the answer<\/dd><\/div><div><dt>pi suggests<\/dt>[^]*<dt>Blocks<\/dt>/);
  assert.match(row, /<div class="ny__more"><details class="wf-fold"><summary>[^]*<b>More from pi<\/b><span>In short, 1 detail, 1 link<\/span><\/summary>/, "folded under a row");
  const card = String(needItemHtml(ITEM, { size: "card", now: NOW }));
  assert.ok(card.startsWith('<article class="tk ny ny--card" data-slot-here>'), card);
  assert.ok(!card.includes("ny__kind"), "a lane card is narrow: its mark names the kind");
  assert.match(card, /<p class="ny__s">pi suggests <b>Per API key<\/b>/);
  assert.match(card, /More on its task: In short, 1 detail, 1 link/);
  const full = String(needItemHtml(ITEM, { size: "full", now: NOW }));
  assert.ok(full.startsWith('<div class="ny ny--full" data-slot-here>'), full);
  assert.match(full, /<p class="ny__short"><b>In short<\/b> The export limit is 60 a minute\.<\/p><dl class="ny__f">/, "In short open, under the ask");
  assert.ok(!full.includes("More from pi"), "nothing folded under More from pi on its task");
  // What pi-dispatch raises draws its fixed words and What to do.
  const failed = String(needItemHtml({ kind: "failed", ref: "gh-5d10", title: "A failed job", lead: "Failed: gh-5d10 stopped.", why: "a failed job stays", todo: html`<b>Retry</b> it` }, { now: NOW }));
  assert.match(failed, /<span class="mk mk--fix"[^>]*><svg[^]*<span class="ny__kind">Failed job<\/span>[^]*<p class="ny__lead">Failed: gh-5d10 stopped\.<\/p>[^]*<dt>What to do<\/dt>/);
  for (const kind of Object.keys(NEED_KINDS)) assert.ok(String(needItemHtml({ ...ITEM, kind }, { now: NOW })).includes(`<span class="ny__kind">${NEED_KINDS[kind].word}</span>`), kind);
  // Who asked stays where the agent's words were not read, and says why they are missing.
  const unread = String(needItemHtml({ ...ITEM, lead: null, unread: "Its words could not be read just now." }, { now: NOW }));
  assert.match(unread, /<p class="ny__s">pi asked in <span class="code">gh-2f6a<\/span>\. Its words could not be read just now\.<\/p>/);
  // What pi-dispatch checked, folded last under More from pi; a request with nothing of its own folds nothing.
  const checked = String(needItemHtml({ ...ITEM, checked: [["Asked", "2026-10-08 15:13 UTC by gh-2f6a"]] }, { now: NOW }));
  assert.match(checked, /<b>What would change pi&#39;s mind<\/b>[^]*<b>Links<\/b>[^]*<b>Checked by pi-dispatch<\/b><span>pi-dispatch<\/span><\/summary><div class="wf-fold__b"><dl class="ny__f"><div><dt>Asked<\/dt><dd>2026-10-08 15:13 UTC by gh-2f6a<\/dd>/);
  assert.ok(!String(needItemHtml({ ...ITEM, more: null, checked: [["Asked", "x"]] }, { now: NOW })).includes("More from pi"), "a request with nothing of its own folds nothing (the card's older runner)");
  // A console that takes no change: the item's words, the card's read-only line, and no answer or note after it.
  const ro = String(needItemHtml({ ...ITEM, acts: null, answer: { jobId: "gh-2f6a", choices: [{ key: "per-key", label: "Per API key" }], suggested: "per-key" }, after: "Each opens a preview first.", readOnly: true }, { now: NOW, solid: true }));
  assert.match(ro, /<p class="ny__s">This console is read-only: the choices are made on one that takes changes\.<\/p><\/li>$/);
  assert.ok(!ro.includes("data-action") && !ro.includes("Each opens"));
});

test("an item's answers, as the card draws them: one row of small buttons, pi's suggestion first, solid only on the item that holds its card's one", async () => {
  const { needAnswerForms } = await import("../src/console/kit.mjs");
  const buttons = (out) => [...String(out).matchAll(/<button class="([^"]+)" type="submit">([^<]+)<\/button>/g)].map((m) => `${m[2]}:${m[1]}`);
  const choices = [{ key: "per-account", label: "Per account" }, { key: "per-key", label: "Per API key" }, { key: "Bad Key", label: "dropped" }];
  assert.deepEqual(buttons(needAnswerForms({ jobId: "gh-2f6a", choices, suggested: "per-key", solid: true })), ["Per API key:btn btn--sm btn--answer", "Per account:btn btn--sm"]);
  assert.deepEqual(buttons(needAnswerForms({ jobId: "gh-2f6a", choices, suggested: "per-key" })), ["Per API key:btn btn--sm", "Per account:btn btn--sm"], "first, but not solid, on any other item");
  assert.deepEqual(buttons(needAnswerForms({ jobId: "gh-2f6a", choices })), ["Per account:btn btn--sm", "Per API key:btn btn--sm"], "no suggestion, nothing solid");
  const approval = String(needAnswerForms({ jobId: "gh-7b21", approve: true, choices: [{ key: "ship", label: "Ship what works" }], suggested: "ship", solid: true }));
  assert.deepEqual(buttons(approval), ["Ship what works:btn btn--sm btn--answer", "Approve:btn btn--sm", "Decline:btn btn--sm"]);
  assert.match(approval, /<input type="hidden" name="decision" value="approve">[^]*<input type="hidden" name="decision" value="decline">/);
  assert.equal((approval.match(/data-action="parked-answer"/g) ?? []).length, 3, "each its own form, through the same preview");
  assert.ok(!approval.includes("textarea"), "a decline's reason is the Parked page's");
  assert.throws(() => needAnswerForms({ jobId: "gh-2f6a", choices: [] }), TypeError);
});

test("an item's reference is plain text in the one element that cuts it, a link where it has a page, and a link the kit refuses is text", () => {
  const top = (over) => String(needItemHtml({ kind: "doctor", title: "t", ...over }, { now: NOW })).match(/<(?:a|span) class="ny__ref"[^]*?<\/(?:a|span)>/)[0];
  const long = `build-${"x".repeat(51)}-gpu-03`;
  assert.equal(top({ ref: long }), `<span class="ny__ref" title="${long}">${long}</span>`);
  assert.equal(top({ ref: "acme/api#131", refHref: "https://github.com/acme/api/issues/131", refOut: true }), '<a class="ny__ref" title="acme/api#131" href="https://github.com/acme/api/issues/131" rel="noreferrer noopener" target="_blank">acme/api#131</a>');
  assert.equal(top({ ref: "triage", refHref: "/automation/residents/triage" }), '<a class="ny__ref" title="triage" href="/automation/residents/triage">triage</a>');
  assert.equal(top({ ref: "x", refHref: "javascript:alert(1)", refOut: true }), '<span class="ny__ref" title="x">x</span>', "refused, so text");
  assert.equal(top({ ref: "hourly-sync, 2026-10-08 15:00 UTC run", refTitle: "repeat:abc:1" }), '<span class="ny__ref" title="repeat:abc:1">hourly-sync, 2026-10-08 15:00 UTC run</span>');
});

test("a request's item as a viewer reads it: its kind, project, reference, priority and wait, never its words, whatever it is handed", () => {
  for (const size of ["row", "card", "full"]) {
    const out = String(needItemHtml(ITEM, { size, now: NOW, viewer: true }));
    assert.ok(out.includes(NEED_VIEWER_TEXT), size);
    for (const word of ["Per API key, or per account", "Needs a decision", "billing meters", "the fix waits", "The export limit", "The limiter", "each key its own", "Answer"]) assert.ok(!out.includes(word), `${size}: ${word}`);
    assert.ok(out.includes("acme/api#131") && out.includes("Blocking") && out.includes("26m ago"));
  }
});

// The hostile-text walk: every word a request carries, markup and all, through each role's page and /api/state.
const MARK = "HOSTILE";
const BAD = (field) => `${MARK}-${field}<script>alert(1)</script><img src=x onerror=alert(2)>"'&`;
const TEXTS = {
  [QID]: { text: BAD("text"), request: { summary: BAD("summary"), recommendation: { choice: "per-key", sure: "likely", why: BAD("why"), change: BAD("change") }, blocks: [{ ref: "#140", kind: "issue", why: BAD("block") }], effects: { "per-key": BAD("effect") }, details: [{ title: BAD("dtitle"), body: BAD("dbody") }], links: [{ label: BAD("label"), url: "https://example.com/a" }] } },
  [AID]: { summary: BAD("asummary"), request: { recommendation: { choice: "approve", sure: "sure", why: BAD("awhy") }, choices: [{ key: "ship", label: BAD("alabel"), effect: BAD("aeffect") }] } },
};
const PARKED = [
  { target: "acme/api#131", kind: "github", jobId: "gh-2f6a", project: "api", parkedAt: NOW - 26 * MIN, ageMs: 26 * MIN, answered: false, chainCount: null, pendingScan: { jobId: null }, question: { id: QID, state: "open", mode: "resume", cue: "decision", cueWords: "Needs a decision", options: "choice", choiceKeys: ["per-key"], generation: 1 }, request: { priority: "blocking", blocks: 1, choices: 1, details: 1, links: 1 } },
  { target: "acme/web#415", kind: "github", jobId: "gh-7b21", project: "web", parkedAt: NOW - 12 * MIN, ageMs: 12 * MIN, answered: false, chainCount: null, pendingScan: { jobId: null }, reason: "awaiting-approval", approval: { requestId: AID, action: "budget-raise" }, request: { priority: "high", blocks: 0, choices: 1, details: 0, links: 0 } },
];
const SNAPSHOT = { parked: PARKED, failed: { rows: [], more: 0 }, doctor: { hosts: [], more: 0 }, hostBudgets: [], queue: { workers: 1, counts: {} } };
let asked = 0;
const FLEET = {
  snapshot: async () => SNAPSHOT,
  parkedAnswerCheck: async () => ({ ok: true }),
  questionChoices: async () => ({ choices: { [QID]: [{ key: "per-key", label: BAD("qlabel") }] } }),
  approvalChoices: async () => ({ choices: { [AID]: TEXTS[AID].request.choices } }),
  requestTexts: async () => {
    asked += 1;
    return { texts: TEXTS };
  },
};

async function draw(role, { readOnly = false, who = { role, readOnly } } = {}) {
  const data = await loadPageData("overview", { rows: null, zoom: null, project: null }, { fleet: FLEET, now: () => NOW, deployment: { folder: "pi-dispatch" } }, who);
  const page = await renderPage("overview", { query: { rows: null, zoom: null, project: null }, session: { name: "ops", role }, data, readOnly, theme: null, flash: null, maxStreams: 4 });
  return { data, html: String(page.html) };
}

test("a request's words reach an operator escaped, and a viewer, an agent's page and /api/state never, not even read", async () => {
  asked = 0;
  const op = await draw("operator");
  assert.equal(asked, 1, "an operator's load reads them");
  for (const field of ["text", "summary", "why", "change", "block", "effect", "dtitle", "dbody", "label", "asummary", "awhy"]) assert.ok(op.html.includes(`${MARK}-${field}`), `the operator reads ${field}`);
  assert.ok(!op.html.includes("<script>alert(1)") && !op.html.includes("<img src=x"), "escaped, never markup");
  assert.ok(op.html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  for (const role of ["viewer", "agent"]) {
    asked = 0;
    const got = await draw(role);
    assert.equal(asked, 0, `${role}: its load never reads them`);
    assert.equal(got.data.requestTexts, undefined, role);
    assert.ok(!got.html.includes(MARK), `${role}: no word of a request`);
  }
  // A live load reads once for every tab, an operator's among them, and each view draws what its role may see: a viewer's
  // page drawn from the operator's data, words and all, still holds none.
  for (const role of ["viewer", "agent"]) {
    const page = await renderPage("overview", { query: { rows: null, zoom: null, project: null }, session: { name: "watcher", role }, data: op.data, readOnly: false, theme: null, flash: null, maxStreams: 4 });
    assert.ok(!String(page.html).includes(MARK), `${role}, drawn from an operator's data`);
  }
  // A live load names no role: it reads once for every tab, and the hub draws each tab from it by its role.
  asked = 0;
  const live = await loadPageData("overview", { rows: null, zoom: null, project: null }, { fleet: FLEET, now: () => NOW, deployment: { folder: "pi-dispatch" } }, { live: true });
  assert.equal(asked, 1, "a live load reads them once");
  assert.ok(JSON.stringify(live.requestTexts).includes(MARK));
  assert.equal((await loadPageData("overview", { rows: null, zoom: null, project: null }, { fleet: FLEET, now: () => NOW, deployment: { folder: "pi-dispatch" } }, { live: true, role: "viewer" })).requestTexts, undefined, "a live load for viewers alone reads none");
  const liveRo = JSON.stringify((await loadPageData("overview", { rows: null, zoom: null, project: null }, { fleet: FLEET, now: () => NOW, deployment: { folder: "pi-dispatch" } }, { live: true, readOnly: true })).requestTexts);
  assert.ok(liveRo.includes(`${MARK}-text<`) && !liveRo.includes(`${MARK}-aeffect<`) && !liveRo.includes(`${MARK}-why<`), "a read-only console's live load drops the choices as it reads");
  // A read-only console: the ask and the request's words, never a choice, its label or effect, or pi's suggestion
  // among them, neither in what its load holds nor in what its page draws, even from an operator's full data.
  const ro = await draw("operator", { readOnly: true });
  for (const field of ["text", "summary", "block", "dtitle", "dbody", "label", "asummary"]) assert.ok(ro.html.includes(`${MARK}-${field}`), `read-only reads ${field}`);
  for (const field of ["qlabel", "alabel", "aeffect", "effect", "why", "awhy", "change"]) {
    assert.ok(!ro.html.includes(`${MARK}-${field}`), `read-only: no ${field}`);
    assert.ok(!JSON.stringify(ro.data.requestTexts).includes(`${MARK}-${field}<`), `read-only's load: no ${field}`);
  }
  const roFromFull = String((await renderPage("overview", { query: { rows: null, zoom: null, project: null }, session: { name: "ops", role: "operator" }, data: op.data, readOnly: true, theme: null, flash: null, maxStreams: 4 })).html);
  assert.ok(!roFromFull.includes('data-action="parked-answer"'), "a read-only console draws no choices");
  for (const field of ["qlabel", "alabel", "aeffect", "effect", "why", "awhy", "change"]) assert.ok(!roFromFull.includes(`${MARK}-${field}`), `read-only, drawn from full data: no ${field}`);
  assert.ok(roFromFull.includes("This console is read-only: the choices are made on one that takes changes."));
  // /api/state, from a snapshot that carries the words where a careless reader might put them, for every role.
  const laden = { ...SNAPSHOT, parked: PARKED.map((p) => ({ ...p, text: BAD("ptext"), question: p.question && { ...p.question, text: BAD("qtext") }, request: { ...p.request, summary: BAD("psummary") } })), requestTexts: { texts: TEXTS } };
  for (const role of ["operator", "viewer", "agent"]) assert.ok(!JSON.stringify(stateOf(laden, role, { now: NOW })).includes(MARK), `/api/state for ${role}`);
});

test("a question's choice keyed approve or decline is its own, never an approval's Approve or Decline", async () => {
  const qid = "c".repeat(64);
  const row = { ...PARKED[0], jobId: "gh-9q01", question: { ...PARKED[0].question, id: qid, choiceKeys: ["approve", "revise"] } };
  const fleet = { ...FLEET, snapshot: async () => ({ ...SNAPSHOT, parked: [row] }), questionChoices: async () => ({ choices: { [qid]: [{ key: "approve", label: "Ship it" }, { key: "revise", label: "Revise it" }] } }), requestTexts: async () => ({ texts: { [qid]: { text: "Ship?", request: { recommendation: { choice: "approve", sure: "likely", why: "it passes" } } } } }) };
  const data = await loadPageData("overview", { rows: null, zoom: null, project: null }, { fleet, now: () => NOW, deployment: { folder: "pi-dispatch" } }, { role: "operator" });
  const out = String((await renderPage("overview", { query: { rows: null, zoom: null, project: null }, session: { name: "ops", role: "operator" }, data, readOnly: false, theme: null, flash: null, maxStreams: 4 })).html);
  const buttons = [...out.matchAll(/<button class="([^"]+)" type="submit">([^<]+)<\/button>/g)].map((m) => `${m[2]}:${m[1]}`);
  assert.deepEqual(buttons.filter((b) => /Ship it|Revise it|Approve|Decline/.test(b)), ["Ship it:btn btn--sm btn--answer", "Revise it:btn btn--sm"]);
  assert.match(out, /<dt>pi suggests<\/dt><dd><b>Ship it<\/b>, likely: it passes<\/dd>/);
});

test("words that could not be read are said, and no item claims pi said nothing", async () => {
  const fleet = { ...FLEET, requestTexts: async () => ({ unreachable: true }) };
  const data = await loadPageData("overview", { rows: null, zoom: null, project: null }, { fleet, now: () => NOW, deployment: { folder: "pi-dispatch" } }, { role: "operator" });
  const out = String((await renderPage("overview", { query: { rows: null, zoom: null, project: null }, session: { name: "ops", role: "operator" }, data, readOnly: false, theme: null, flash: null, maxStreams: 4 })).html);
  assert.equal((out.match(/pi asked in <span class="code">gh-[0-9a-f]+<\/span>\. Its words could not be read just now\./g) ?? []).length, 2);
});

test("an item's More from pi, opened to read, holds its panel still: a live update waits until it is closed", async () => {
  const { CONSOLE_SCRIPT } = await import("../src/console/script.mjs");
  const { runConsoleScript } = await import("./helpers/script-dom.mjs");
  const { page } = await import("../src/console/html.mjs");
  const { shellHtml } = await import("../src/console/shell.mjs");
  const item = needItemHtml(ITEM, { now: NOW });
  const ctx = { session: { name: "ops", role: "operator" }, readOnly: false, data: { parkedCount: 0, now: NOW }, query: {}, theme: null, maxStreams: 4 };
  const body = shellHtml("overview", ctx, html`<section id="p-needs" data-panel><ul class="nys">${item}</ul></section>`);
  const w = runConsoleScript(CONSOLE_SCRIPT, String(page({ title: "x", name: "overview", body, live: "overview", query: "" })));
  // Shut, with its first detail drawn open inside it, it holds nothing: an update lands.
  assert.ok(w.document.querySelector("#p-needs .ny__acc details[open]"), "the first detail is drawn open");
  w.streams[0].emit("panel", { id: "p-needs", html: `<ul class="nys">${item}</ul>` });
  assert.equal(w.document.querySelectorAll("#p-needs .held").length, 0, "no hold while More from pi is shut");
  const more = w.document.querySelector("#p-needs .ny__more details");
  more.setAttribute("open", "");
  w.streams[0].emit("panel", { id: "p-needs", html: "<p>fresh</p>" });
  assert.ok(w.document.querySelector("#p-needs .ny__more details"), "kept while it is open");
  more.removeAttribute("open");
  const { Event } = await import("./helpers/script-dom.mjs");
  // A browser hands the fold's toggle to the document's capture listener; this DOM has no capture phase, so it bubbles here.
  more.dispatchEvent(new Event("toggle", { bubbles: true }));
  w.tick(0);
  assert.equal(w.document.getElementById("p-needs").innerHTML, "<p>fresh</p>", "and taken once it is closed");
});

test("Show it now folds an open More from pi and shows the update; a toggle elsewhere never swaps a panel under a press", async () => {
  const { CONSOLE_SCRIPT } = await import("../src/console/script.mjs");
  const { runConsoleScript, Event } = await import("./helpers/script-dom.mjs");
  const { page } = await import("../src/console/html.mjs");
  const { shellHtml } = await import("../src/console/shell.mjs");
  const item = needItemHtml(ITEM, { now: NOW });
  const ctx = { session: { name: "ops", role: "operator" }, readOnly: false, data: { parkedCount: 0, now: NOW }, query: {}, theme: null, maxStreams: 4 };
  const body = shellHtml("overview", ctx, html`<section id="p-needs" data-panel><ul class="nys">${item}</ul></section><section id="p-other" data-panel><button id="press-me" type="button">x</button><details id="elsewhere"><summary>s</summary></details></section>`);
  const w = runConsoleScript(CONSOLE_SCRIPT, String(page({ title: "x", name: "overview", body, live: "overview", query: "" })));
  w.document.querySelector("#p-needs .ny__more details").setAttribute("open", "");
  w.streams[0].emit("panel", { id: "p-needs", html: "<p>fresh</p>" });
  const show = w.document.querySelector("#p-needs [data-held-show]");
  assert.ok(show, "the held note offers Show it now");
  show.dispatchEvent(new Event("click", { bubbles: true }));
  assert.equal(w.document.getElementById("p-needs").innerHTML, "<p>fresh</p>", "Show it now folds More from pi and shows it");
  // A press on a panel's button holds that panel's update until the release; a fold toggled elsewhere meanwhile does not.
  const button = w.document.getElementById("press-me");
  button.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  w.streams[0].emit("panel", { id: "p-other", html: "<p>other fresh</p>" });
  w.document.getElementById("elsewhere").dispatchEvent(new Event("toggle", { bubbles: true }));
  w.tick(0);
  assert.ok(w.document.getElementById("press-me"), "still the pressed button under the press");
  // Only the pressed panel waits: a release the browser never sends (a context menu takes it) holds no other.
  w.document.getElementById("p-needs").innerHTML = String(needItemHtml(ITEM, { now: NOW }));
  const fold = w.document.querySelector("#p-needs .ny__more details");
  fold.setAttribute("open", "");
  w.streams[0].emit("panel", { id: "p-needs", html: "<p>needs fresh</p>" });
  fold.removeAttribute("open");
  fold.dispatchEvent(new Event("toggle", { bubbles: true }));
  w.tick(0);
  assert.equal(w.document.getElementById("p-needs").innerHTML, "<p>needs fresh</p>", "another panel is released under the press");
  button.dispatchEvent(new Event("pointerup", { bubbles: true }));
  w.tick(0);
  assert.equal(w.document.getElementById("p-other").innerHTML, "<p>other fresh</p>", "taken at the release");
  // A browser's toggle does not bubble: the listener is the document's capture listener, which this DOM cannot tell
  // apart, so its source is held to the capture flag here.
  assert.ok(CONSOLE_SCRIPT.includes('document.addEventListener("toggle", function () { later(release, 0); }, true);'));
});

test("issue #1357: a lane card draws two choices, the suggested one first, and says how many more; a row draws them all", () => {
  const choices = [{ key: "a", label: "First" }, { key: "b", label: "Second" }, { key: "c", label: "Third" }, { key: "d", label: "Fourth" }];
  const item = { ...ITEM, more: null, acts: null, answer: { jobId: "gh-2f6a", choices, suggested: "c" } };
  const labels = (out) => [...String(out).matchAll(/<button class="[^"]+" type="submit">([^<]+)<\/button>/g)].map((m) => m[1]);
  const card = needItemHtml(item, { size: "card", now: NOW, solid: true });
  assert.deepEqual(labels(card), ["Third", "First"]);
  assert.match(String(card), /More on its task: 2 more choices/);
  assert.deepEqual(labels(needItemHtml(item, { now: NOW })), ["Third", "First", "Second", "Fourth"]);
  // An approval's Approve and Decline are two of its choices, so a named one makes one more.
  const approval = String(needItemHtml({ ...item, kind: "approval", answer: { jobId: "gh-7b21", approve: true, choices: [{ key: "ship", label: "Ship what works" }] } }, { size: "card", now: NOW }));
  assert.deepEqual(labels(approval), ["Approve", "Decline"]);
  assert.match(approval, /More on its task: 1 more choice</);
});

test("issue #1357: a lane card's own short forms: the suggestion and what it blocks without their reasons, none suggested, Answer where there is no choice, its title a link to its task", () => {
  const short = String(needItemHtml({ ...ITEM, suggestShort: html`<b>Per API key</b>`, blocksShort: "web#520", titleHref: "/tasks?open=x", detail: "The limit is 60.", meta: html`<span>$0.40 spent</span>` }, { size: "card", now: NOW, open: true }));
  assert.ok(short.startsWith('<article class="tk ny ny--card tk--open" data-slot-here>'), short.slice(0, 60));
  assert.match(short, /<b class="ny__t"><a href="\/tasks\?open=x">/);
  assert.match(short, /<p class="ny__s">pi suggests <b>Per API key<\/b><\/p>/);
  assert.match(short, /Blocks web#520<\/p>/);
  assert.match(short, /<p class="ny__s">The limit is 60\.<\/p>[^]*<p class="tk__meta"><span>\$0\.40 spent<\/span><\/p><\/article>$/, "the detail under the ask, the numbers last");
  const none = String(needItemHtml({ ...ITEM, suggest: null, blocks: null, unsuggested: true, acts: null, answer: null, answerHref: "/parked#q", pageHref: "/automation/residents/inbox-desk" }, { size: "card", now: NOW }));
  assert.match(none, new RegExp(`<p class="ny__s">${NEED_UNSUGGESTED}</p>`));
  assert.match(none, /<a class="btn btn--sm btn--answer" href="\/parked#q">[^]*Answer<\/a><a class="btn btn--sm" href="\/automation\/residents\/inbox-desk">[^]*Open its page<\/a>/);
  const readOnly = String(needItemHtml({ ...ITEM, acts: null, answer: null, answerHref: "/parked#q", readOnly: true }, { size: "card", now: NOW }));
  assert.ok(!readOnly.includes("/parked#q"), "no Answer on a console that takes none");
  // The same item as a row keeps the row's own forms: no link in its title, no Answer of the card's.
  const row = String(needItemHtml({ ...ITEM, titleHref: "/tasks?open=x", unsuggested: true, suggest: null, acts: null, answer: null, answerHref: "/parked#q" }, { now: NOW }));
  assert.ok(!row.includes("/tasks?open=x") && !row.includes(NEED_UNSUGGESTED) && !row.includes("/parked#q"), row);
});

test("issue #1357: an item in full without its top line, its Answer the solid one where it has no choices, a smaller line under what it says, and a viewer's copy without a word of it", () => {
  const full = String(needItemHtml(ITEM, { size: "full", top: false, now: NOW }));
  assert.ok(full.startsWith('<div class="ny ny--full" data-slot-here>') && !full.includes("ny__top"), full.slice(0, 120));
  assert.ok(String(needItemHtml(ITEM, { size: "full", now: NOW })).includes("ny__top"), "with it, where nothing said it");
  const item = { ...ITEM, answer: null, acts: html`<a class="btn btn--sm" href="/parked#q">Answer</a>`, answerHref: "/parked#q" };
  assert.match(String(needItemHtml(item, { size: "full", now: NOW, solid: true })), /<a class="btn btn--sm btn--answer" href="\/parked#q">/);
  assert.match(String(needItemHtml(item, { size: "full", now: NOW })), /<a class="btn btn--sm" href="\/parked#q">/);
  assert.match(String(needItemHtml({ kind: "setup", lead: "Refused.", detail: "Why it was.", why: "x" }, { size: "full", now: NOW })), /<p class="ny__lead">Refused\.<\/p><p class="ny__s">Why it was\.<\/p>/);
  assert.equal(String(needItemHtml(ITEM, { size: "full", top: false, now: NOW, viewer: true })), `<div class="ny ny--full"><p class="ny__s">${NEED_VIEWER_TEXT}</p></div>`);
});
