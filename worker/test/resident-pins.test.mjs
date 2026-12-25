// Issue #1192: a resident's own pins, from its /pages/pins.json, reconciled on each pages pass, answered in its /inbox.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { makeRedisClient } from "../src/connection.mjs";
import { ARTIFACT_PINS_HELD_KEY, ARTIFACT_PINS_KEY, ARTIFACT_PIN_HOLD_MS, addArtifactPin, artifactPinId, readArtifactPins, removeArtifactPin } from "../src/artifact-pins.mjs";
import { RESIDENT_PINS_FILE, RESIDENT_PINS_REFUSED, makeResidentPinsSync, readResidentPinsFile } from "../src/resident-pins.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const NOW = Date.UTC(2026, 11, 3, 12, 0, 0);

test("pins.json: a version and up to eight distinct page names, at most 2 KiB; anything else is refused whole; no file asks for none", () => {
  const dir = tempDir("resident-pins-file-");
  const write = (body) => writeFileSync(join(dir, RESIDENT_PINS_FILE), typeof body === "string" ? body : JSON.stringify(body));
  assert.deepEqual(readResidentPinsFile(dir), { absent: true });
  write({ version: 1, pins: ["decisions.html", "chart.png"] });
  assert.deepEqual(readResidentPinsFile(dir), { wanted: ["decisions.html", "chart.png"] });
  write({ version: 1, pins: [] });
  assert.deepEqual(readResidentPinsFile(dir), { wanted: [] });
  for (const bad of ["", "nope", "[]", { version: 2, pins: [] }, { version: 1 }, { version: 1, pins: [], extra: 1 }, { version: 1, pins: ["a", "a"] }, { version: 1, pins: ["../x"] }, { version: 1, pins: ["page.json"] }, { version: 1, pins: ["pins.json"] }, { version: 1, pins: Array.from({ length: 9 }, (_, i) => `p${i}.html`) }, { version: 1, pins: ["x".repeat(3000)] }]) {
    write(bad);
    assert.deepEqual(readResidentPinsFile(dir), { refused: RESIDENT_PINS_REFUSED }, JSON.stringify(bad).slice(0, 60));
  }
  const other = tempDir("resident-pins-link-");
  writeFileSync(join(other, "real.json"), JSON.stringify({ version: 1, pins: [] }));
  const linked = tempDir("resident-pins-linked-");
  symlinkSync(join(other, "real.json"), join(linked, RESIDENT_PINS_FILE));
  assert.deepEqual(readResidentPinsFile(linked), { refused: RESIDENT_PINS_REFUSED }, "a link is never followed");
});

// Database 14, where no other file keeps a pin: a deployment's pins have one name, and artifact-pins.test.mjs writes it too.
const VALKEY = process.env.VALKEY_TEST_URL ? Object.assign(new URL(process.env.VALKEY_TEST_URL), { pathname: "/14" }).href : undefined;
if (!VALKEY && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS) throw new Error("resident-pins.test REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS is set");
const live = { skip: VALKEY ? false : "needs VALKEY_TEST_URL (CI sets it)" };
async function withValkey(fn) {
  const redis = makeRedisClient(VALKEY, {});
  const wipe = () => redis.del(ARTIFACT_PINS_KEY, ARTIFACT_PINS_HELD_KEY);
  try {
    await wipe();
    await fn(redis);
  } finally {
    await wipe().catch(() => {});
    redis.disconnect();
  }
}
const answerOf = (inbox) => JSON.parse(readFileSync(join(inbox, RESIDENT_PINS_FILE), "utf8"));
const KEPT = [{ name: "decisions.html", type: "text/plain" }, { name: "chart.png", type: "image/png" }];

test("a resident pins its own kept pages, the answer in its inbox; a name it keeps no page of is said; a person's pin is never touched; dropping a name unpins only its own (#1192)", live, async () => {
  await withValkey(async (redis) => {
    let t = NOW;
    const inbox = tempDir("resident-pins-inbox-");
    const sync = makeResidentPinsSync({ redis, now: () => t });
    const person = { kind: "resident", host: "mini2", subject: "triage", name: "chart.png", type: "image/png", by: { role: "operator", who: "ops" }, at: NOW - 1000 };
    await addArtifactPin(redis, person, { nowMs: NOW });
    const first = await sync.sync({ name: "triage", host: "mini2", file: { wanted: ["decisions.html", "chart.png", "gone.html"] }, kept: KEPT, inbox });
    assert.deepEqual(first.states, [{ name: "decisions.html", state: "pinned" }, { name: "chart.png", state: "pinned" }, { name: "gone.html", state: "not-a-page" }]);
    const pins = (await readArtifactPins(redis)).pins;
    assert.deepEqual(pins.map((p) => [p.name, p.by.role, p.by.who]), [["chart.png", "operator", "ops"], ["decisions.html", "resident", "triage"]]);
    assert.deepEqual(answerOf(inbox), { version: 1, limit: 8, pins: first.states, at: new Date(NOW).toISOString() });
    assert.deepEqual(readdirSync(inbox), [RESIDENT_PINS_FILE], "written whole by a rename, no temporary left");
    // It lists none now: its own pin goes, the person's stays.
    t += 60_000;
    const none = await sync.sync({ name: "triage", host: "mini2", file: { wanted: [] }, kept: KEPT, inbox });
    assert.deepEqual(none.states, []);
    assert.deepEqual((await readArtifactPins(redis)).pins.map((p) => p.name), ["chart.png"]);
    // And no file at all: the same.
    await sync.sync({ name: "triage", host: "mini2", file: { absent: true }, kept: KEPT, inbox });
    assert.deepEqual((await readArtifactPins(redis)).pins.map((p) => p.by.role), ["operator"]);
  });
});

test("the shared eight, a person's seven-day hold, a refused file and a lost lease, each said in the inbox, and an unchanged answer not written again (#1192)", live, async () => {
  await withValkey(async (redis) => {
    const inbox = tempDir("resident-pins-inbox-");
    const sync = makeResidentPinsSync({ redis, now: () => NOW });
    for (let i = 0; i < 8; i++) await addArtifactPin(redis, { kind: "run", host: "mini1", subject: `gh-${i}`, name: "a.txt", type: "text/plain", by: { role: "agent", who: "bot" }, at: NOW }, { nowMs: NOW });
    const full = await sync.sync({ name: "triage", host: "mini2", file: { wanted: ["decisions.html"] }, kept: KEPT, inbox });
    assert.deepEqual(full.states, [{ name: "decisions.html", state: "full" }]);
    await redis.del(ARTIFACT_PINS_KEY);
    // A person unpinned its page: held for seven days, and said with its end.
    const mine = { kind: "resident", host: "mini2", subject: "triage", name: "decisions.html", type: "text/plain", by: { role: "resident", who: "triage" }, at: NOW };
    await addArtifactPin(redis, mine, { nowMs: NOW });
    await removeArtifactPin(redis, artifactPinId(mine), { nowMs: NOW, holdUntilMs: NOW + ARTIFACT_PIN_HOLD_MS });
    const held = await sync.sync({ name: "triage", host: "mini2", file: { wanted: ["decisions.html"] }, kept: KEPT, inbox });
    assert.deepEqual(held.states, [{ name: "decisions.html", state: "held", until: new Date(NOW + ARTIFACT_PIN_HOLD_MS).toISOString() }]);
    assert.deepEqual(answerOf(inbox).pins, held.states);
    // A file that is not one: refused, said, nothing changed.
    const refused = await sync.sync({ name: "triage", host: "mini2", file: { refused: RESIDENT_PINS_REFUSED }, kept: KEPT, inbox });
    assert.equal(refused.refused, RESIDENT_PINS_REFUSED);
    assert.equal(answerOf(inbox).refused, RESIDENT_PINS_REFUSED);
    // The same answer twice is written once.
    writeFileSync(join(inbox, RESIDENT_PINS_FILE), "marker");
    await sync.sync({ name: "triage", host: "mini2", file: { refused: RESIDENT_PINS_REFUSED }, kept: KEPT, inbox });
    assert.equal(readFileSync(join(inbox, RESIDENT_PINS_FILE), "utf8"), "marker", "unchanged: not written again");
    // A worker that lost the lease writes nothing.
    await redis.del(ARTIFACT_PINS_HELD_KEY);
    const lost = await sync.sync({ name: "triage", host: "mini2", file: { wanted: ["decisions.html"] }, kept: KEPT, inbox, held: () => false });
    assert.deepEqual(lost, { skipped: true });
    assert.deepEqual((await readArtifactPins(redis)).pins, []);
    // A file being written, or unread, changes nothing this pass.
    assert.deepEqual(await sync.sync({ name: "triage", host: "mini2", file: { changing: true }, kept: KEPT, inbox }), { skipped: true });
  });
});

test("the pages pass: pins.json is never kept as a page, and the runtime hands the pins file and the pages it holds to the sync (#1192)", async () => {
  const { makeResidentPagesRuntime } = await import("../src/resident-pages.mjs");
  const root = tempDir("resident-pins-pages-");
  const residentsDir = join(root, "residents");
  const pages = join(residentsDir, "triage", "pages");
  mkdirSync(pages, { recursive: true });
  writeFileSync(join(pages, "decisions.html"), "<!doctype html><p>x</p>");
  writeFileSync(join(pages, RESIDENT_PINS_FILE), JSON.stringify({ version: 1, pins: ["decisions.html"] }));
  const runtime = makeResidentPagesRuntime({ residentsDir, storeDir: join(root, "artifacts"), limits: { maxFiles: 20, maxFileMb: 10, maxRunMb: 25 }, now: () => NOW });
  const got = runtime.read({ name: "triage", pages: {} });
  assert.deepEqual(got.pinsFile, { wanted: ["decisions.html"] });
  assert.deepEqual(got.kept, [{ name: "decisions.html", type: "text/plain" }]);
  assert.ok(!existsSync(join(root, "artifacts", ".residents", "triage", "files", RESIDENT_PINS_FILE)), "never kept as a page");
});
