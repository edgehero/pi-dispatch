// Issue #1683 (the WorkPoolMix card): the drawing of a pool's mix, in every size and state, and what a screen reader is told.
import assert from "node:assert/strict";
import { test } from "node:test";
import { POOL_CSS } from "../src/console/pool-css.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { mixChange, mixDrawn, mixFit, mixFull, mixLine, mixNow, mixOfRefs, mixParts, shortOf, splitOf } from "../src/console/pool-mix.mjs";

const PLAN = { planOrKey: "Claude" }, KEY = { planOrKey: "OpenRouter" };
const row = (ref, share, shareNow, more = {}) => ({ ref, share, shareNow, ...(ref.startsWith("openrouter/") ? KEY : PLAN), ...more });
const POOL = [row("anthropic/a", 60, 0), row("anthropic/b", 20, 50), row("openrouter/x/c", 20, 50)];
const widths = (svg) => [...String(svg).matchAll(/<rect x="([\d.]+)%" width="([\d.]+)%"/g)].map((m) => [Number(m[1]), Number(m[2])]);
const labels = (doc) => [...String(doc).matchAll(/aria-label="([^"]*)"/g)].map((m) => m[1]);
const words = (doc) => String(doc).replace(/<svg[^]*?<\/svg>/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

test("two bars: what a person set, and who draws now, with the split by who pays under them", () => {
  const doc = mixFull(mixParts({ candidates: POOL }), "Strong");
  assert.deepEqual(labels(doc), ["Strong, as you set it: a 60%, b 20%, c 20%", "Strong, who draws now: b 50%, c 50%. Left out: a"]);
  assert.equal(words(doc), "Set Now Plans 50% OpenRouter 50% Left out");
  assert.match(String(doc), /mx__g--out"><title>a: 60%/, "a model that is left out keeps its place above, dashed");
  assert.match(String(doc), /mx__g--paid"><title>c/); assert.match(String(doc), /mx__g--plan"><title>b/);
});

test("who draws now is not known: what a person set stands alone, and nothing says now", () => {
  const doc = mixFull(mixParts({ candidates: POOL }, { known: false }), "Strong");
  assert.deepEqual(labels(doc), ["Strong, as you set it: a 60%, b 20%, c 20%"]);
  assert.equal(words(doc), "Set Plans 80% OpenRouter 20%");
  assert.deepEqual(labels(mixNow(mixParts({ candidates: POOL }, { known: false }), "Strong")), ["Strong, as you set it: a 60%, b 20%, c 20%"]);
});

test("none can run: an empty outline, and no share of anything", () => {
  const parts = mixParts({ candidates: POOL.map((c) => ({ ...c, shareNow: 0 })) }), doc = mixFull(parts, "Strong");
  assert.match(labels(doc)[1], /who draws now: no model\. Left out: a, b, c/);
  assert.match(String(doc), /mx__g--out"><rect width="100%"/);
  assert.deepEqual([splitOf(parts).none, words(mixLine(parts, "now"))], [true, "3 models, none can run"]);
});

test("a model with a very small share is never thinner than 4 pixels, and the bar still ends where it ends", () => {
  const parts = mixParts({ candidates: [row("anthropic/a", 100, 100), row("openrouter/x/c", 0.2, 0.2)] }), drawn = widths(mixNow(parts, "Strong"));
  assert.ok((drawn[1][1] / 100) * 520 >= 3.9, `${drawn[1][1]}% of 520 px`);
  assert.ok(Math.abs(drawn[1][0] + drawn[1][1] - 100) < 0.05);
});

test("weights nobody gave count as one, by the worker's own share", () => {
  assert.deepEqual(mixOfRefs(["anthropic/a", "openrouter/x/c"], { "anthropic/a": 3 }).map((p) => [p.name, p.set, p.kind]), [["a", 75, "paid"], ["c", 25, "paid"]], "a proposal read no login, so nobody says a plan pays");
});

test("colour says who pays: paid extra usage costs dollars on a plan's login, and an agent's copy says a plan pays without whose", () => {
  assert.deepEqual(mixParts({ candidates: [row("anthropic/a", 100, 100, { onExtraUsage: { id: "x" } })] }).map((p) => p.kind), ["paid"]);
  assert.deepEqual(mixParts({ candidates: [{ ref: "anthropic/a", onPlan: true }, { ref: "openai/b", onPlan: false }] }).map((p) => [p.kind, p.on]), [["plan", "Claude"], ["paid", "OpenAI API"]]);
});

test("two models that end the same are told apart, and no name is longer than it has to be", () => {
  const name = shortOf(["openrouter/x/large", "openrouter/y/large", "anthropic/a"]);
  assert.deepEqual(["openrouter/x/large", "openrouter/y/large", "anthropic/a"].map(name), ["x/large", "y/large", "a"]);
});

test("a run shows the model it drew and what share it had then; a record that does not say which draws no one", () => {
  const parts = mixOfRefs(["anthropic/a", "openrouter/x/c"], { "anthropic/a": 3 });
  assert.match(words(mixDrawn(parts, "anthropic/a")), /drew a, 75% then/);
  assert.equal((String(mixDrawn(parts, "anthropic/a")).match(/mx__g--rest/g) ?? []).length, 1, "the others are grey");
  assert.equal(words(mixDrawn(parts, "openai/gone")), "2 models");
});

test("a name is text, never markup", () => {
  for (const doc of [mixFull, mixNow].map((draw) => String(draw(mixParts({ candidates: [row("anthropic/<img src=x>", 100, 100)] }), "<b>")))) assert.doesNotMatch(doc, /<img|<b>S|label="<b/);
});

test("while weights change every row has its segment, one that is out a segment of no width, which the page's script moves", () => {
  const rows = [{ letter: "A", name: "a", kind: "plan", today: 60, after: 0 }, { letter: "B", name: "c", kind: "paid", today: 40, after: 100 }];
  const doc = mixChange(rows, "Strong", { plans: ["anthropic"] });
  assert.deepEqual(labels(doc), ["Strong today: a 60%, c 40%", "Strong after the change: c 100%"]);
  assert.match(words(doc), /Plans 60% to 0% API keys 40% to 100%/);
  assert.equal(widths(String(doc).slice(String(doc).indexOf("data-mix-after"))).length, 2);
});

test("a share that rounds to nothing is still drawn: under 1%, and only a model that is stopped is left out", () => {
  const thin = mixParts({ candidates: [{ ref: "openai/big", share: 100, shareNow: 100 }, { ref: "anthropic/tiny", share: 0, shareNow: 0, stoppedBy: null, stoppedCode: null }] });
  assert.ok(thin[1].now > 0 && thin[1].set > 0);
  const out = mixParts({ candidates: [{ ref: "openai/big", share: 50, shareNow: 100 }, { ref: "anthropic/tiny", share: 50, shareNow: 0, stoppedBy: "cooling down", stoppedCode: "cooling-down" }] });
  assert.equal(out[1].now, 0);
  assert.deepEqual([splitOf([{ kind: "plan", now: 100 }, { kind: "paid", now: 0.4 }]).plan, splitOf([{ kind: "plan", now: 100 }, { kind: "paid", now: 0 }]).plan], [99, 100], "where both draw, neither is said to draw nothing");
});

test("a name stands on its segment only where the bar is wide enough for it, on the page and as it is typed", () => {
  const parts = mixParts({ candidates: [row("anthropic/claude-sonnet-5-5", 75, 75), row("google/gemini-4-neon", 25, 25)] }), full = String(mixFull(parts, "Strong"));
  // 13 letters on a quarter of the bar: the bar has to be four times as wide as the words, with the label beside it.
  assert.equal(mixFit("gemini-4-neon", 25), "mx__f--640"); assert.ok(full.includes('<text class="mx__n mx__f--640"'), full.slice(0, 900));
  assert.match(String(mixNow(parts, "Strong")), /<tspan class="mx__f--\d+">gemini-4-neon <\/tspan>25%/);
  assert.equal(mixFit("a".repeat(60), 5), "mx__n--s", "no bar is that wide"); assert.equal(mixFit("14%", 0), "mx__n--s", "a segment of no width");
  assert.equal(mixFit("m".repeat(60), 60), "mx__n--s", "an m is wider than most letters"); assert.notEqual(mixFit("a".repeat(60), 60), "mx__n--s");
  // Where the letters stand, each has its share behind it, or the letter alone where that has no room.
  assert.ok(full.includes(`<text class="mx__c ${mixFit("B 25%", 25, 6)}" x="75.00%" dx="21"`), full.slice(0, 1500)); assert.notEqual(mixFit("B", 5, 6), mixFit("B 5%", 5, 6));
  for (const at of full.matchAll(/mx__f--(\d+)/g)) assert.ok(POOL_CSS.includes(`@container mix (max-width: ${at[1] - 0.02}px) { .mx__b .mx__f--${at[1]} { display: none; } }`), at[1]);
  assert.ok(POOL_CSS.lastIndexOf("@media") < POOL_CSS.indexOf("@container mix"), "the rules that hide stand last, or a phone's own rule shows the words again");
  const typed = new Function(`${/function mixFit\([^]*?\n  \}/.exec(CONSOLE_SCRIPT)[0]} return mixFit;`)();
  for (const [words, width] of [["gemini-4-neon", 25], ["14%", 14.29], ["mmm", 5], ["", 0], ["claude-sonnet-5-5", 43]]) assert.deepEqual([typed(words, width), typed(words, width, 6)], [mixFit(words, width), mixFit(words, width, 6)]);
});
