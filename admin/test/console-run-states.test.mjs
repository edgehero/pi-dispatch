import assert from "node:assert/strict";
import { test } from "node:test";
import { CHAT_REFUSALS } from "@edgehero/pi-dispatch/chat-mode";
import { DEFER_BUCKETS, DEFER_WHYS } from "@edgehero/pi-dispatch/defer-reasons";
import { REASONS } from "@edgehero/pi-dispatch/reason-catalog";
import { PAGE_PATHS } from "../src/console/addresses.mjs";
import { PAGES } from "../src/console/pages.mjs";
import { runStateOf } from "../src/console/panels/run-live.mjs";
import { BUCKET_STATES, CHAT_STATE_OF, LIFE_STATES, REASON_FAMILIES, WAIT_STATES, familyOf } from "../src/console/run-states.mjs";
import { START_NOW_WHYS, WAIT_REASONS } from "../src/console/wait-words.mjs";
import { cardText } from "./helpers/card-structure.mjs";
import { LIVE_WORLDS, inLine, liveData, livePanels, refused, refusedRecord, stopped } from "./helpers/run-live-goldens.mjs";

/**
 * Issue #1360, the WorkRunLive card: every state of a run that has not ended is ONE row of `run-states.mjs`, with its title, its
 * sentence and its one move. These fail when the worker learns a wait, a chat's refusal or a reason the table has no row for,
 * and draw each through the page's own load.
 */
const ROLES = ["operator", "viewer"];
/** What a page draws before a fold is opened: its closed folds taken out. */
const unfolded = (markup) => { let s = markup, was; do { was = s; s = s.replace(/<details(?![^>]*\sopen)[^>]*>(?:(?!<details)[\s\S])*?<\/details>/g, ""); } while (s !== was); return s; };
/** The solid buttons of a page's own panels, by their words. */
const solid = (panels) => Object.entries(panels).filter(([id]) => !id.startsWith("p-nav-")).flatMap(([, markup]) => [...unfolded(markup).matchAll(/<(?:a|button)\b[^>]*class="[^"]*\bbtn--(?:primary|answer|confirm)\b[^"]*"[^>]*>([\s\S]*?)<\/(?:a|button)>/g)].map((m) => cardText(m[1]).trim()));

test("every wait the worker records, every bucket and every refusal of the chat has its state", () => {
  assert.deepEqual(Object.keys(WAIT_STATES).sort(), Object.keys(DEFER_WHYS).sort());
  for (const bucket of DEFER_BUCKETS) assert.ok(Object.hasOwn(BUCKET_STATES, bucket) || Object.values(DEFER_WHYS).some((w) => w.bucket === bucket), `${bucket}: a job in it with no reason of its own has a state`);
  assert.deepEqual(Object.keys(CHAT_STATE_OF).sort(), Object.keys(CHAT_REFUSALS).sort());
  for (const id of Object.values(CHAT_STATE_OF)) assert.ok(Object.hasOwn(LIFE_STATES, id), id);
});

test("a state's words: a title of its own, no dash, and a move that is an action of the row or a page its own wait links", () => {
  const titles = [...Object.values(WAIT_STATES), ...Object.values(BUCKET_STATES)].map((s) => s.title);
  assert.equal(new Set(titles).size, titles.length, "no two waits read the same");
  for (const title of [...titles, ...Object.values(LIFE_STATES).flatMap((s) => [s.title, s.say ?? "x"]), ...REASON_FAMILIES.map((f) => f.title)]) assert.ok(title.length > 0 && !/[\u2013\u2014]/.test(title), title);
  for (const [why, state] of Object.entries(WAIT_STATES)) {
    const row = { jobId: "gh-1", queue: "pi-jobs", state: "delayed", bucket: DEFER_WHYS[why].bucket, known: true, why, trigger: 2, host: "mini1", holder: "gh-0", lock: "staging", connection: "chatgpt-main", scope: "0123456789abcdef", dispatcher: "work", limit: 2 };
    const pages = WAIT_REASONS[why].levers(row, { role: "operator" }).filter((l) => l.kind === "page").map((l) => l.page);
    for (const act of state.act) {
      if (act === "start-now") assert.ok(Object.hasOwn(START_NOW_WHYS, why), `${why}: Start now lifts it`);
      else if (act === "cooldown-clear") assert.equal(why, "model-cooldown");
      else if (act === "host-upgrade") assert.equal(why, "newer-release");
      else assert.ok(pages.includes(act), `${why}: ${act} is a page its wait links (${pages.join(", ")})`);
    }
    if (pages.length > 0 && state.act.length === 0) assert.fail(`${why}: its wait links ${pages.join(", ")} and its state offers none`);
  }
});

test("every reason of the catalog is in one family, by the first that names it, and every family's page is there", () => {
  const used = new Map(REASON_FAMILIES.map((f) => [f.id, []]));
  for (const token of Object.keys(REASONS)) {
    const family = familyOf(token);
    assert.ok(family !== null, `${token}: no family of run-states.mjs holds it`);
    used.get(family.id).push(token);
  }
  assert.equal(new Set(REASON_FAMILIES.map((f) => f.id)).size, REASON_FAMILIES.length);
  for (const [id, tokens] of used) assert.ok(tokens.length > 0, `${id}: a family with no reason in it`);
  for (const { id, act } of REASON_FAMILIES) if (act !== null) assert.ok(Object.hasOwn(PAGE_PATHS, act.page) && Object.hasOwn(PAGES, act.page), `${id}: ${act.page} is a page`);
  assert.equal(familyOf("a-newer-workers-word"), null); assert.equal(familyOf(null), null);
  // The sign-ins to an MCP server (#1264) lead to where they are made.
  for (const token of Object.keys(REASONS).filter((t) => t.startsWith("mcp-"))) assert.deepEqual([familyOf(token).act.page, familyOf(token).act.anchor], ["connections", "p-mcp"], token);
});

test("each state is reached by a real load, for both roles, and the page never shows two solid buttons", async () => {
  // Three have no page of this kind to load: no such run, no such id (each its own not-found page) and a run nothing pauses yet (#1567).
  assert.deepEqual([...Object.keys(LIVE_WORLDS), "not-an-id", "absent", "paused"].sort(), Object.keys(LIFE_STATES).sort());
  for (const role of ROLES) for (const [id, world] of Object.entries(LIVE_WORLDS)) {
    const { query, data } = await liveData(world(), role);
    assert.equal(runStateOf({ query, data, role, now: data.now, env: {} })?.id, id, `${role}: ${id}`);
    const panels = await livePanels(world(), role), buttons = solid(panels);
    assert.ok(buttons.length <= (role === "viewer" ? 0 : 1), `${role}, ${id}: ${buttons.join(" | ")}`);
    const row = LIFE_STATES[id], card = cardText(panels["p-wrl-state"]);
    if (card !== "") assert.ok(["queued", "queued-again"].includes(id) || card.includes(row.title), `${role}, ${id}: ${card.slice(0, 80)}`);
    else assert.ok(["working", "asks", "asks-elsewhere", "refused", "cancelled"].includes(id), `${role}, ${id}: the page says what state it is in`);
  }
});

test("every wait draws its own title and the worker's sentence, one move at most, and none for a viewer", async () => {
  for (const [why, state] of Object.entries(WAIT_STATES)) {
    const row = { bucket: DEFER_WHYS[why].bucket, why, trigger: 0, host: "mini2", holder: "gh-9a41", lock: "staging", connection: "chatgpt-main", scope: "0123456789abcdef", dispatcher: "work", limit: 2, attempt: 1, attempts: 3 };
    for (const role of ROLES) {
      const panels = await livePanels(inLine(row), role), card = panels["p-wrl-state"], text = cardText(card);
      assert.ok(text.includes(state.title) && text.includes("Why it waits: "), `${role}, ${why}: ${text.slice(0, 120)}`);
      assert.doesNotMatch(text, /\{\w+\}|undefined|\bnull\b|NaN/, `${role}, ${why}`);
      assert.deepEqual(solid(panels), [], `${role}, ${why}: waiting is nobody's one button`);
      if (role === "viewer") assert.doesNotMatch(card, /<form|<button/, why);
      else if (state.act.length > 0 && why !== "newer-release" && why !== "scope-folder") assert.match(card, /class="tk__acts"/, `${why}: its move is a button`);
    }
  }
  // A job the waiting list does not hold is said to be in line, and why is said to be not known.
  assert.match(cardText((await livePanels(inLine(null)))["p-wrl-state"]), /In line.*Why it waits is not in the waiting list this page read\./s);
});

test("every reason a run can be refused for draws its catalog sentence, its next step and at most one solid button", async () => {
  for (const token of Object.keys(REASONS)) {
    const record = refusedRecord({ reason: token });
    if (["awaiting-input", "awaiting-approval", "recovery-enqueued"].includes(token)) continue;
    const { query, data } = await liveData(refused({ record }));
    if (!["refused", "cancelled"].includes(runStateOf({ query, data, role: "operator", now: data.now, env: {} })?.id)) continue;
    const panels = await livePanels(refused({ record })), text = cardText(panels["p-wrl-refused"]);
    assert.ok(text.includes(token), token);
    assert.doesNotMatch(text, /undefined|\bnull\b|NaN|\{\w+\}/, token);
    assert.ok(solid(panels).length <= 1, `${token}: ${solid(panels).join(" | ")}`);
    assert.deepEqual(solid(await livePanels(refused({ record }), "viewer")), [], token);
  }
});

test("each of the recovery's own endings reads its own sentence, on whichever page says it", async () => {
  const tokens = Object.keys(REASONS).filter((t) => t.startsWith("recovery-") && t !== "recovery-enqueued");
  assert.ok(tokens.length >= 6, tokens.join(", "));
  const said = new Set();
  for (const token of tokens) {
    const never = await livePanels(refused({ record: refusedRecord({ reason: token }) }));
    const ran = await livePanels({ record: stopped({ outcome: "failed", reason: token, recoveryOf: "gh-8d13", exitCode: null }), state: { found: true, state: "failed" }, id: "gh-8d14" });
    for (const [at, text] of [["refused", cardText(never["p-wrl-refused"])], ["failed", cardText(ran["p-wr-outcome"])]]) assert.ok(text.includes(cardText(REASONS[token].sentence).trim().slice(0, 60)) || text.includes(token), `${token}, ${at}: ${text.slice(0, 200)}`);
    said.add(cardText(never["p-wrl-refused"]));
  }
  assert.equal(said.size, tokens.length, "no two read the same");
});
