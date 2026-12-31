import { boardOf } from "../src/console/task-board.mjs";
import { needKeyOf } from "../src/console/panels/needs.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { stateOf } from "../src/console/live.mjs";
import { REQUEST_IMAGE_HELD } from "@edgehero/pi-dispatch/artifacts-record";
import { heldHostsText, heldUnnamedOf, heldImagesText, NEED_IMAGE_HELD, NEED_IMAGE_HELD_OWN, NEED_KINDS, NEED_UNSUGGESTED, NEED_VIEWER_TEXT, NEEDS_YOU_HOME_MAX, needItemHtml, needsYouImageRuns, needsYouOrder, taskHoldId, needsYouRequestIds, requestDetailsOf } from "../src/console/needs-you.mjs";
import { PAGE_READS, loadPageData, renderPage } from "../src/console/pages.mjs";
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
  assert.ok(row.startsWith('<li class="ny" data-slot-here><div class="ny__top"><span class="mk mk--ask" role="img" aria-label="Asks you" title="Asks you">?</span><span class="wf-ptag">api</span><span class="ny__ref" title="acme/api#131">acme/api#131</span><span class="ny__kind">Question</span><span class="ny__prio" title="Priority: blocking">'), row);
  assert.match(row, /<time class="ny__when" datetime="2026-10-08T15:13:08\.000Z" title="Asked 2026-10-08 15:13 UTC">26m ago<\/time>/, "an age, what began it and when on hover");
  assert.match(row, /<blockquote class="ny__q"><p><span class="ny__body">“Per API key, or per account\?”<\/span><\/p><footer><span class="wf-pi wf-pi--sm">pi<\/span>pi asked in <span class="code">gh-2f6a<\/span><\/footer><\/blockquote>/);
  assert.match(row, /<dt>Why you<\/dt><dd>pi asked a person, and its run waits for the answer<\/dd><\/div><div><dt>pi suggests<\/dt>[^]*<dt>Blocks<\/dt>/);
  assert.match(row, /<div class="ny__more"><details class="wf-fold"><summary>[^]*<b>More from pi<\/b><span>In short, 1 detail, 1 link<\/span><\/summary>/, "folded under a row");
  const card = String(needItemHtml(ITEM, { size: "card", now: NOW }));
  assert.ok(card.startsWith('<article class="tk ny ny--card" data-slot-here>'), card);
  assert.match(card, /<span class="ny__kind">Decide<\/span>/, "a lane card is narrow: its mark names the kind, and one word says which of the three it is (issue #1573)");
  assert.ok(!row.includes("Decide"), "the tab over a row says that");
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
  assert.ok(!ro.includes("data-action") && !ro.includes("Each opens a preview"));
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
  assert.ok(!approval.includes("textarea"), "a decline's reason is on the open task");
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
  [QID]: { text: BAD("text"), request: { summary: BAD("summary"), recommendation: { choice: "per-key", sure: "likely", why: BAD("why"), change: BAD("change") }, blocks: [{ ref: "#140", kind: "issue", why: BAD("block") }], effects: { "per-key": BAD("effect") }, details: [{ title: BAD("dtitle"), body: BAD("dbody"), images: [{ file: "shot.png", caption: BAD("caption"), size: 2048 }, { file: "gone.svg", caption: BAD("hcaption"), held: "svg" }] }], links: [{ label: BAD("label"), url: "https://example.com/a" }] } },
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

const OVERVIEW = { rows: null, zoom: null, project: null };
/** A page for `role`: Home, or Needs you with the request of `pick`'s task open (issue #1706), whose words are all there. */
async function draw(role, { readOnly = false, who = { role, readOnly }, page: name = "overview", query = OVERVIEW, fleet = FLEET } = {}) {
  const data = await loadPageData(name, query, { fleet, now: () => NOW, deployment: { folder: "pi-dispatch" } }, who);
  const page = await renderPage(name, { query, session: { name: "ops", role }, data, readOnly, theme: null, flash: null, maxStreams: 4 });
  return { data, html: String(page.html) };
}

test("a request's words reach an operator escaped, and a viewer, an agent's page and /api/state never, not even read", async () => {
  asked = 0;
  const home = await draw("operator");
  assert.equal(asked, 1, "an operator's load reads them");
  assert.ok(home.html.includes(`${MARK}-text`) && !home.html.includes("<script>alert(1)") && !home.html.includes("<img src=x"));
  // Each open in Needs you, where the whole of a request is.
  const both = await Promise.all(PARKED.map((p) => draw("operator", { page: "parked", query: { pick: needKeyOf({ kind: p.reason === "awaiting-approval" ? "approval" : "question", request: p }) } })));
  const op = { html: both.map((got) => got.html).join("") };
  for (const field of ["text", "summary", "why", "change", "block", "effect", "dtitle", "dbody", "caption", "hcaption", "label", "asummary", "awhy"]) assert.ok(op.html.includes(`${MARK}-${field}`), `the operator reads ${field}`);
  assert.ok(!op.html.includes("<script>alert(1)") && !op.html.includes("<img src=x"), "escaped, never markup");
  assert.ok(op.html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.deepEqual([...op.html.matchAll(/<img\b[^>]*>/g)].map(([tag]) => tag.match(/ src="([^"]*)"/)[1]), ["/api/artifact?id=gh-2f6a&amp;name=shot.png"], "one picture, from the console's own route (issue #1405)");
  for (const role of ["viewer", "agent"]) {
    asked = 0;
    const got = await draw(role);
    assert.equal(asked, 0, `${role}: its load never reads them`);
    assert.equal(got.data.requestTexts, undefined, role);
    assert.ok(!got.html.includes(MARK) && !got.html.includes("shot.png"), `${role}: no word of a request, and no name of its images`);
  }
  // A live load reads once for every tab, an operator's among them, and each view draws what its role may see: a viewer's
  // page drawn from the operator's data, words and all, still holds none.
  for (const role of ["viewer", "agent"]) {
    const page = await renderPage("overview", { query: { rows: null, zoom: null, project: null }, session: { name: "watcher", role }, data: op.data, readOnly: false, theme: null, flash: null, maxStreams: 4 });
    assert.ok(!String(page.html).includes(MARK) && !String(page.html).includes("shot.png"), `${role}, drawn from an operator's data`);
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
  const open = await Promise.all(PARKED.map((p) => draw("operator", { readOnly: true, page: "parked", query: { pick: needKeyOf({ kind: p.reason === "awaiting-approval" ? "approval" : "question", request: p }) } })));
  const ro = { html: open.map((got) => got.html).join(""), data: { requestTexts: open.map((got) => got.data.requestTexts) } };
  for (const field of ["text", "summary", "block", "dtitle", "dbody", "caption", "label", "asummary"]) assert.ok(ro.html.includes(`${MARK}-${field}`), `read-only reads ${field}`);
  for (const field of ["qlabel", "alabel", "aeffect", "effect", "why", "awhy", "change"]) {
    assert.ok(!ro.html.includes(`${MARK}-${field}`), `read-only: no ${field}`);
    assert.ok(!JSON.stringify(ro.data.requestTexts).includes(`${MARK}-${field}<`), `read-only's load: no ${field}`);
  }
  const roFromFull = String((await renderPage("overview", { query: { rows: null, zoom: null, project: null }, session: { name: "ops", role: "operator" }, data: op.data, readOnly: true, theme: null, flash: null, maxStreams: 4 })).html);
  assert.ok(!roFromFull.includes('data-action="parked-answer"'), "a read-only console draws no choices");
  for (const field of ["qlabel", "alabel", "aeffect", "effect", "why", "awhy", "change"]) assert.ok(!roFromFull.includes(`${MARK}-${field}`), `read-only, drawn from full data: no ${field}`);
  assert.ok(ro.html.includes("This console is read-only: the choices are made on one that takes changes."), "said where the request is open");
  // /api/state, from a snapshot that carries the words where a careless reader might put them, for every role.
  const laden = { ...SNAPSHOT, parked: PARKED.map((p) => ({ ...p, text: BAD("ptext"), question: p.question && { ...p.question, text: BAD("qtext") }, request: { ...p.request, summary: BAD("psummary") } })), requestTexts: { texts: TEXTS } };
  for (const role of ["operator", "viewer", "agent"]) assert.ok(!JSON.stringify(stateOf(laden, role, { now: NOW })).includes(MARK), `/api/state for ${role}`);
});

// Issue #1405: images in a request's details.
const IMAGES = Object.freeze({ imagesHost: "mini2", held: { secrets: 0, links: 0, images: { svg: 1, "not-kept": 1, secret: 1 } }, details: [
  { title: "Which tests are left", body: "All 14 time out.", images: [{ file: "report.png", caption: "11 passed", size: 59_392 }, { file: "flow.svg", caption: "The flow", held: "svg" }] },
  { title: "The change", body: "It waits.", images: [{ file: "diff.png", caption: "The diff", held: "not-kept" }] },
  { title: "No picture", body: "Words." },
] });
const kept = (files) => ({ state: "kept", files });
const png = (size = 59_392) => ({ type: "image/png", size });
const drawnWith = (over, opts = {}) => String(needItemHtml({ ...ITEM, more: { run: "gh-7b21", details: requestDetailsOf(IMAGES, { run: "gh-7b21", kept: over }), held: heldUnnamedOf(IMAGES) } }, { now: NOW, ...opts }));

test("an image as the card draws it: its thumbnail from the kept-file route, opening full size, its caption, name, size and run; one held back is its caption, name and why (#1405)", () => {
  const out = drawnWith(kept({ "report.png": png() }));
  const at = "/api/artifact?id=gh-7b21&amp;name=report.png&amp;host=mini2";
  assert.ok(out.includes(`<figure class="ny__fig"><a class="ny__img" href="${at}" target="_blank" rel="noopener noreferrer" aria-label="Open report.png full size, in a new tab"><img class="ny-img" src="${at}" alt="" loading="lazy"></a><figcaption>11 passed<span>report.png · 58 KB · kept by gh-7b21</span></figcaption></figure>`), out);
  assert.match(out, /<figure class="ny__fig"><figcaption>The flow<span>flow\.svg<\/span><\/figcaption><p class="ny__s">[^]*?<\/svg>Held back: an SVG is not an image pi-dispatch draws\.<\/p><\/figure>/);
  assert.match(out, /The diff<span>diff\.png<\/span><\/figcaption><p class="ny__s">[^]*?<\/svg>Held back: the run did not keep this file\. Its run page says what it kept\./);
  assert.equal((out.match(/<img/g) ?? []).length, 1);
  // What is shown is counted as a link is, and what was held back beside it, so a closed item never reads as if there
  // had been no image: the one whose name held a secret is in no detail and still counted.
  assert.match(out, /<b>Which tests are left<\/b><span>pi · 1 image, 1 held back<\/span>/);
  assert.match(out, /<b>The change<\/b><span>pi, 1 held back<\/span>/);
  assert.match(out, /<b>No picture<\/b><span>pi<\/span>/);
  assert.match(out, /<b>More from pi<\/b><span>3 details, 1 image, 3 images held back<\/span>/);
  const source = "Images are files gh-7b21 kept, shown from the console&#39;s own address and not scrubbed. Each opens full size; a tall one shows only its top here.</p>";
  for (const size of ["row", "full"]) assert.ok(drawnWith(kept({ "report.png": png() }), { size }).includes(source), `${size}: said where the words are said to be scrubbed`);
  assert.match(drawnWith(kept({ "report.png": png() }), { size: "full" }), /<\/details><\/div><p class="ny__src">From pi: [^<]*<\/p><\/div>$/, "under the accordion, on its task");
  assert.match(drawnWith(kept({ "report.png": png() }), { size: "card" }), /More on its task: 3 details, 1 image, 3 images held back/, "the board's card counts them");
  assert.doesNotMatch(drawnWith(kept({ "report.png": png() }), { size: "card" }), /<img|report\.png|11 passed/);
  assert.match(drawnWith(kept({ "report.png": png() }), { size: "full" }), /<div class="ny__acc">[^]*<img class="ny-img"/, "a task's page draws them in full, by the same part");
  for (const size of ["row", "card", "full"]) assert.doesNotMatch(drawnWith(kept({ "report.png": png() }), { size, viewer: true }), /<img|report\.png|11 passed|1 image/, `a viewer's ${size}`);
  // A request without images draws as it did.
  const plain = { details: [{ title: "Now", body: "It counts per key." }] };
  assert.equal(requestDetailsOf(plain, { run: "gh-1" })[0], plain.details[0]);
  assert.doesNotMatch(String(needItemHtml({ ...ITEM, more: { run: "gh-1", details: requestDetailsOf(plain, { run: "gh-1" }) } }, { now: NOW })), /ny__fig|Images are|image/);
});

test("an image whose file is not there now: its caption and name stay, and it says where it went; nothing read draws it and leaves the route to answer (#1405)", () => {
  const gone = (state) => { const out = drawnWith(state); assert.ok(out.includes("11 passed<span>report.png</span>"), "its caption stays"); assert.ok(!out.includes("<img")); assert.match(out, /pi · 1 image, 1 held back/); assert.ok(!out.includes("Images are files"), "nothing is shown, so nothing says it is"); return out.match(/report\.png<\/span><\/figcaption><p class="ny__s">[^]*?<\/svg>([^<]*)<\/p>/)[1].replaceAll("&#39;", "'"); };
  assert.equal(gone({ state: "removed" }), "Removed: this run's files are past the days its machine keeps them.");
  // The run's files are there and this one is not among them: it was kept again without it, so no day took it.
  for (const without of [kept({}), kept({ "other.png": png() })]) assert.equal(gone(without), "No longer kept. Its run page says what the run kept.");
  assert.equal(gone({ state: "away", host: "mini2" }), "Kept on mini2, which is not running now: it shows here once mini2 runs again.");
  assert.equal(gone({ state: "closed" }), "Kept, but the machine that keeps it cannot open it now.");
  // The store's word beats the request's: a file of that name that is no image now is not drawn as one.
  assert.match(drawnWith(kept({ "report.png": { type: "text/plain", size: 9 } })), /report\.png<\/span><\/figcaption><p class="ny__s">[^]*?<\/svg>Held back: not an image/);
  for (const unread of [null, undefined, { state: "other" }]) assert.match(drawnWith(unread), /<img class="ny-img"[^>]*>[^]*report\.png · 58 KB/);
  assert.equal(requestDetailsOf({ details: [{ title: "t", body: "b", images: [{ file: "constructor", caption: "x", size: 1 }] }] }, { run: "gh-1", kept: kept({}) })[0].images[0].gone, true, "a name is looked up among the files alone");
});

test("what was held back is counted by reason under Checked by pi-dispatch, in words for each the worker gives (#1405)", () => {
  assert.deepEqual(Object.keys(NEED_IMAGE_HELD_OWN).sort(), [...REQUEST_IMAGE_HELD].sort());
  assert.deepEqual(REQUEST_IMAGE_HELD.filter((why) => !Object.hasOwn(NEED_IMAGE_HELD, why)), ["size", "full", "leaks"], "an always-on automation's alone (#1704)");
  assert.equal(heldImagesText(IMAGES), "3 images: 1 the run did not keep, 1 is an SVG, 1 had a secret in its name");
  assert.equal(heldImagesText({ held: { secrets: 2, links: 1, images: { off: 2 } } }), "2 images: 2 on a machine that keeps no files");
  assert.equal(heldImagesText({ held: { secrets: 0, links: 0, images: { "not-image": 1 } } }), "1 image: 1 is not an image pi-dispatch draws");
  assert.equal(heldImagesText({ held: { secrets: 0, links: 0, images: { svg: 2, "not-image": 2, secret: 2 } } }), "6 images: 2 are SVGs, 2 are not images pi-dispatch draws, 2 had a secret in their names");
  for (const none of [null, undefined, {}, { held: { secrets: 1, links: 0 } }, { held: { images: { other: 3, svg: 0 } } }]) assert.equal(heldImagesText(none), null);
  const later = requestDetailsOf({ details: [{ title: "t", body: "b", images: [{ file: "a.png", caption: "x", held: "a-later-word" }] }] }, { run: "gh-1" })[0].images[0];
  assert.equal(later.why, NEED_IMAGE_HELD["not-kept"], "a word of a newer worker still holds it back");
  for (const said of [...Object.values(NEED_IMAGE_HELD), ...Object.values(NEED_IMAGE_HELD_OWN)]) assert.match(said, /^Held back: /);
  assert.equal(heldImagesText({ held: { images: { "not-kept": 1, size: 2, full: 1, leaks: 1 } } }, { own: true }), "5 images: 1 its machine could not read or keep, 2 larger than one may be, 1 past what its machine keeps for its questions, 1 holds a secret");
});

test("a page reads which runs' files its images are once their words are read, an operator's load alone; a live tick asks no other host (#1405)", async () => {
  const snapshot = { parked: [{ jobId: "gh-1", question: { id: QID, state: "open" } }, { jobId: "gh-2", reason: "awaiting-approval", approval: { requestId: AID } }, { jobId: "gh-3", question: { id: "c".repeat(64), state: "open" } }] };
  const texts = { [QID]: { request: IMAGES }, [AID]: { request: { details: [{ title: "t", body: "b", images: [{ file: "a.png", caption: "x", held: "off" }] }] } } };
  assert.deepEqual(needsYouImageRuns(snapshot, texts), [{ runId: "gh-1", host: "mini2" }], "a request that shows none names no run");
  assert.deepEqual(needsYouImageRuns(snapshot, null), []);
  const calls = [];
  const fleet = { ...FLEET, requestImages: async (runs, opts) => { calls.push([runs, opts.ask]); return { "gh-2f6a": { state: "removed" } }; } };
  const load = (who) => loadPageData("overview", { rows: null, zoom: null, project: null }, { fleet, now: () => NOW, deployment: { folder: "pi-dispatch" } }, who);
  const data = await load({ role: "operator" });
  assert.deepEqual(calls, [[[{ runId: "gh-2f6a", host: null }], true]]);
  assert.deepEqual(data.requestImages, { "gh-2f6a": { state: "removed" } });
  await load({ live: true });
  assert.equal(calls[1][1], false);
  for (const who of [{ role: "viewer" }, { role: "agent" }, { live: true, role: "viewer" }]) assert.equal((await load(who)).requestImages, undefined);
  assert.equal(calls.length, 2);
});

test("a question's choice keyed approve or decline is its own, never an approval's Approve or Decline", async () => {
  const qid = "c".repeat(64);
  const row = { ...PARKED[0], jobId: "gh-9q01", question: { ...PARKED[0].question, id: qid, choiceKeys: ["approve", "revise"] } };
  const fleet = { ...FLEET, snapshot: async () => ({ ...SNAPSHOT, parked: [row] }), questionChoices: async () => ({ choices: { [qid]: [{ key: "approve", label: "Ship it" }, { key: "revise", label: "Revise it" }] } }), requestTexts: async () => ({ texts: { [qid]: { text: "Ship?", request: { recommendation: { choice: "approve", sure: "likely", why: "it passes" } } } } }) };
  const { html: out } = await draw("operator", { page: "parked", query: {}, fleet });
  assert.deepEqual([...out.matchAll(/<input type="radio" name="ans-1" value="([^"]+)" data-key="([^"]+)"[^>]*><span><b>([^<]+)<\/b>/g)].map((m) => m.slice(1)), [["approve", "choice", "Ship it"], ["revise", "choice", "Revise it"]], "each is sent as the question's own choice");
  assert.match(out, /<h3>Why pi suggests Ship it<\/h3><p>It passes\. pi calls it likely\.<\/p>/);
  const { html: home } = await draw("operator", { fleet });
  assert.deepEqual([...home.matchAll(/<button class="([^"]+)" type="submit">([^<]+)<\/button>/g)].map((m) => `${m[2]}:${m[1]}`).filter((b) => /Ship it|Revise it|Approve|Decline/.test(b)), ["Ship it:btn btn--sm btn--answer", "Revise it:btn btn--sm"]);
});

test("words that could not be read are said, and no item claims pi said nothing", async () => {
  const fleet = { ...FLEET, requestTexts: async () => ({ unreachable: true }) };
  for (const p of PARKED) {
    const { html } = await draw("operator", { page: "parked", query: { pick: needKeyOf({ kind: p.reason === "awaiting-approval" ? "approval" : "question", request: p }) }, fleet });
    assert.equal((html.match(/Its words could not be read just now\./g) ?? []).length, 1, p.jobId);
  }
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

test("a host left out as a possible secret is counted, and the count is all that is said (#1416)", () => {
  assert.equal(heldHostsText({ held: { hosts: 1 } }), "1 host it asked to reach left out: a part of it may be a secret");
  assert.equal(heldHostsText({ held: { hosts: 3 } }), "3 hosts it asked to reach left out: a part of each may be a secret");
  for (const none of [null, {}, { held: null }, { held: { hosts: 0 } }, { held: { hosts: -1 } }, { held: { hosts: "2" } }]) assert.equal(heldHostsText(none), null);
});

test("what holds up the most goals stands first, then the least slack, then today's order (#1674)", () => {
  const held = { a: { goals: ["g1"], slack: 2 }, b: { goals: ["g1", "g2"], slack: 30 }, c: { goals: ["g3"], slack: null }, "task:github:acme/web#4": { goals: ["g2"], slack: -3 } };
  const items = [
    { ref: "blocking", prio: "blocking", at: 1, hold: [] }, { ref: "one goal, 2 days", at: 9, hold: ["a"] }, { ref: "one goal, slack not known", prio: "blocking", at: 1, hold: ["c"] },
    { ref: "two goals", prio: "low", at: 99, hold: ["b"] }, { ref: "one goal, late", at: 50, hold: [taskHoldId("github:Acme/web#4")] }, { ref: "old", at: 2 },
  ];
  assert.deepEqual(needsYouOrder(items, held).map((i) => i.ref), ["two goals", "one goal, late", "one goal, 2 days", "one goal, slack not known", "blocking", "old"]);
  assert.deepEqual(needsYouOrder(items).map((i) => i.ref), needsYouOrder(items.map(({ hold, ...i }) => i)).map((i) => i.ref), "without goals nothing changes");
  const twice = [{ ref: "one goal by two requests", at: 1, hold: ["x", "y"] }, { ref: "two goals by one", at: 2, hold: ["z"] }];
  assert.deepEqual(needsYouOrder(twice, { x: { goals: ["a"], slack: 1 }, y: { goals: ["a"], slack: 1 }, z: { goals: ["a", "b"], slack: 9 } }).map((i) => i.ref), ["two goals by one", "one goal by two requests"], "a goal counts once");
  const snapshot = { goalsHeld: held, parked: [
    { jobId: "r1", reason: "awaiting-input", question: { id: "a" } }, { jobId: "r2", reason: "awaiting-approval", approval: { requestId: "b" } }, { jobId: "r3", question: { id: "z" }, request: { priority: "blocking" } },
  ], work: { cards: { you: [{ item: "github:acme/web#3", asks: ["r3"], since: 1 }, { item: "github:acme/web#1", asks: ["r1"], since: 2 }, { item: "github:acme/web#4", since: 9 }, { item: "github:acme/web#2", asks: ["r2"], since: 3 }] } } };
  assert.deepEqual(boardOf(snapshot).lanes.you.cards.map((c) => c.item.slice(-2)), ["#2", "#4", "#1", "#3"]);
});

test("every page that lists what waits for a person reads the goals its order goes by (#1674)", () => {
  // One item's own page draws that item's card alone, and a project's page of main the one question about it, so nothing there has an order.
  const lists = Object.entries(PAGE_READS).filter(([page, reads]) => reads.includes("workCards") && !["project-roadmap-item", "project-main"].includes(page));
  assert.ok(lists.length >= 10);
  assert.deepEqual(lists.filter(([, reads]) => !reads.includes("goals")).map(([page]) => page), []);
});
