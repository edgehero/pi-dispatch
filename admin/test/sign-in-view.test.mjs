/** Issue #1756: until when a login is signed in, as every page says it. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { byEnd, endsBetween, endsShort, signInStands, signInText, signedInUntil } from "../src/sign-in-view.mjs";
import { subscriptionAuthForAgent, subscriptionAuthView } from "../src/subscription-auth-view.mjs";

const HOUR = 3_600_000, DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 9, 15, 50);
const login = (more) => ({ id: "claude", provider: "anthropic", state: "connected", ...more });
const between = (from, to, basis = "expected") => ({ basis, from, to });

test("the five forms", () => {
  assert.equal(signInText(login({ ends: between(NOW + 21 * DAY, NOW + 24 * DAY) }), NOW), "Signed in until 2 Jan 2027");
  assert.equal(signInText(login({ ends: between(NOW + DAY, NOW + 4 * DAY) }), NOW), "Sign in before Thu 10 Dec");
  assert.equal(signInText(login({ provider: "openai", ends: between(NOW + 30 * DAY, NOW + 30 * DAY, "renews") }), NOW), "Renews its sign-in itself");
  assert.equal(signInText(login({ state: "reauth-required", outSince: NOW - HOUR }), NOW), "Signed out since Wed 9 Dec");
  assert.equal(signInText(login({ ends: { basis: "unknown", from: null, to: null } }), NOW), "When it ends is not known");
});

test("what is beside them: a day that passed, a renewal that keeps failing, no since, and a login nobody could read", () => {
  assert.equal(signInText(login({ ends: between(NOW - 4 * DAY, NOW - DAY) }), NOW), "Expected to end 8 Dec, and still works");
  assert.equal(signInText(login({ ends: between(NOW - DAY, NOW + 2 * DAY) }), NOW), "Sign in before Fri 11 Dec");
  assert.equal(signInText(login({ provider: "openai", ends: between(NOW + 2 * DAY, NOW + 2 * DAY, "renews") }), NOW), "Sign in before Fri 11 Dec");
  assert.equal(signInText(login({ state: "disconnected" }), NOW), "Signed out");
  for (const state of ["other-host", "adapter-unavailable", "unknown"]) assert.equal(signInText(login({ state }), NOW), null, state);
  assert.equal(signInStands(login({ ends: undefined }), NOW).kind, "unknown");
});

test("a person is asked from 3 days before the first day a Claude login can end, and from 1 day before for Google", () => {
  const soon = (provider, from, to) => signInStands(login({ provider, ends: between(from, to) }), NOW).soon;
  assert.deepEqual([soon("anthropic", NOW + 3 * DAY + 1, NOW + 6 * DAY), soon("anthropic", NOW + 3 * DAY, NOW + 6 * DAY)], [false, true]);
  assert.deepEqual([soon("google-ai-ultra", NOW + DAY + 1, NOW + DAY + 1), soon("google-ai-ultra", NOW + DAY, NOW + DAY)], [false, true]);
});

test("an end that its provider named: a time on its last day, ended once it passed, and no question right after a short one was made", () => {
  const google = (to, more = {}) => login({ provider: "google-ai-ultra", ends: { basis: "said", from: to, to, ...more } }), MIN = 60_000;
  assert.equal(signInText(google(NOW + 5 * HOUR), NOW), "Sign in before 20:50 UTC");
  assert.equal(signInText(google(NOW + 75 * MIN, { short: true }), NOW), "Signed in until 17:05 UTC");
  assert.equal(signInText(google(NOW + 10 * HOUR), NOW), "Sign in before 10 Dec 01:50 UTC");
  assert.equal(signInText(google(NOW + 5 * DAY), NOW), "Signed in until 14 Dec");
  assert.equal(signInText(google(NOW - 5 * MIN), NOW), "Ended at 15:45 UTC");
  assert.equal(signInText(google(NOW - 3 * DAY), NOW), "Ended on 6 Dec");
  assert.deepEqual([NOW + 75 * MIN, NOW - MIN].map((to) => signInStands(google(to, { short: true }), NOW).soon), [false, true]);
  assert.equal(signedInUntil({ basis: "said", from: NOW + 75 * MIN, to: NOW + 75 * MIN, short: true }, NOW), "signed in until 17:05 UTC");
  const at = (to) => signInStands(google(to), NOW);
  assert.equal(endsBetween(at(NOW + 75 * MIN), NOW), "at 17:05 UTC");
  assert.deepEqual([NOW + 75 * MIN, NOW + 40 * MIN, NOW + 5 * HOUR, NOW + 5 * DAY].map((to) => endsShort(at(to), NOW)), [["17:05 UTC", "in about 1 hour"], ["16:30 UTC", "in 40 minutes"], ["20:50 UTC", "in about 5 hours"], ["Mon 14 Dec", "in 5 days"]]);
});

test("the days in words", () => {
  assert.equal(endsBetween(between(NOW + DAY, NOW + 4 * DAY), NOW), "between Thu and Sun");
  assert.equal(endsBetween(between(NOW + 5 * DAY, NOW + 5 * DAY), NOW), "on Mon 14 Dec");
  assert.equal(endsBetween(between(NOW - DAY, NOW + 2 * DAY), NOW), "by Fri 11 Dec");
  assert.deepEqual(endsShort(between(NOW + DAY, NOW + 4 * DAY), NOW), ["Thu to Sun", "in 1 to 4 days"]);
  assert.deepEqual(endsShort(between(NOW + 5 * DAY, NOW + 5 * DAY), NOW), ["Mon 14 Dec", "in 5 days"]);
  assert.deepEqual(endsShort(between(NOW + 21 * DAY, NOW + 24 * DAY), NOW), ["2 Jan 2027", "in 24 days"]);
  assert.deepEqual(endsShort(between(NOW + HOUR, NOW + HOUR), NOW), ["Wed 9 Dec", "within a day"]);
});

test("the order: out, then the first to end, then what renews itself, then what nobody can say", () => {
  const rows = [login({ id: "away", state: "other-host" }), login({ id: "unknown", ends: null }), login({ id: "gpt", provider: "openai", ends: between(NOW + 9 * DAY, NOW + 9 * DAY, "renews") }), login({ id: "later", ends: between(NOW + 20 * DAY, NOW + 23 * DAY) }), login({ id: "first", ends: between(NOW + DAY, NOW + 4 * DAY) }), login({ id: "out", state: "disconnected" })];
  assert.deepEqual(byEnd(rows, NOW).map((row) => row.id), ["out", "first", "later", "gpt", "unknown", "away"]);
});

test("no day is taken from a row whose adapter is another provider's", () => {
  const of = (row) => subscriptionAuthView({ state: "ready", partial: false, connections: [{ id: "a", state: "connected", ownerHost: "mini1", ...row }] }, { now: NOW }).connections[0].ends;
  const day = 1_800_000_000_000, loginEnds = { basis: "expected", from: day, to: day };
  assert.deepEqual(of({ provider: "openai", adapter: "openai-chatgpt", loginEnds }), loginEnds);
  assert.equal(of({ provider: "openai", adapter: "google-ai-ultra", loginEnds }).basis, "unknown");
  assert.equal(of({ provider: "google-ai-ultra", adapter: "openai-chatgpt", estimatedGrantEndAt: day }).basis, "unknown");
});

test("what a machine publishes: held to its shape, from an older release too, and the same once an agent reads it", () => {
  const row = (more) => ({ id: "l", provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.11", ownerHost: "mini1", state: "connected", ...more });
  const read = (more) => { const view = subscriptionAuthView({ state: "ready", partial: false, connections: [row(more)] }, { now: NOW }); const again = subscriptionAuthForAgent(view); assert.deepEqual(again.connections, view.connections); const { ends, outSince, keepsSignIn } = view.connections[0]; return { ends, outSince, keepsSignIn }; };
  const unknown = { basis: "unknown", from: null, to: null };
  assert.deepEqual(read({ loginEnds: between(NOW, NOW + DAY, "said") }), { ends: between(NOW, NOW + DAY, "said"), outSince: null, keepsSignIn: true });
  assert.deepEqual(read({}), { ends: unknown, outSince: null, keepsSignIn: false }, "an older worker");
  assert.deepEqual(read({ provider: "google-ai-ultra", adapter: "google-ai-ultra", estimatedGrantEndAt: NOW + DAY }), { ends: between(NOW + DAY, NOW + DAY), outSince: null, keepsSignIn: false }, "which says Google's week");
  for (const bad of ["soon", { basis: "said", from: 2, to: 1 }, { basis: "<b>", from: 1, to: 2 }]) assert.deepEqual(read({ loginEnds: bad }).ends, unknown);
  assert.deepEqual(read({ state: "reauth-required", loginEnds: null, outSince: NOW }), { ends: null, outSince: NOW, keepsSignIn: true });
  assert.equal(read({ state: "disconnected", loginEnds: null, outSince: "x" }).outSince, null);
  assert.equal(Object.hasOwn(subscriptionAuthView({ connections: [row({ state: "other-host", loginEnds: between(1, 2) })] }, { now: NOW }).connections[0], "ends"), false, "another machine's word is not its owner's");
});
