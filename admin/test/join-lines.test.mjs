/** Issue #1762: the lines of Add a machine and each machine's own password, over a Valkey of names and users that lives in memory. */
import assert from "node:assert/strict";
import { existsSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { envValueProblem } from "@edgehero/pi-dispatch/env-registry";
import { openJoinBox } from "@edgehero/pi-dispatch/join-code";
import { JOINED_PREFIX, readMachines } from "@edgehero/pi-dispatch/valkey-machines";
import { CANNOT_WORDS, JOIN_NEW_MS, lineAddress, makeJoinLines, privateAddresses, sendableOf } from "../src/join-lines.mjs";
import { JOIN_ACTIONS, JOIN_ACTION_NAMES, JOIN_WRITE_RULES } from "../src/console/join-actions.mjs";
import { actionAgentPolicy } from "../src/action-policy.mjs";
import { HERE, KEY, SECRET, T0, joinWorld as world } from "./helpers/join-world.mjs";

const list = (w) => readMachines(w.path).machines;

test("where no line can be made each reason has its own sentence, and nothing is written", async () => {
  const cases = [["elsewhere", { place: { here: false } }], ["valkey-unread", { place: { unread: true } }], ["read-only", { over: { readOnly: () => true } }], ["no-grant", { over: { hostSetup: () => false } }],
    ["valkey-refuses", { refuses: (c, word) => (c === "ACL" && word === "DRYRUN" ? "NOPERM User default has no permissions to run the 'acl|dryrun' command" : null) }]];
  for (const [why, o] of cases) {
    const w = world(o), view = await w.lines.view();
    assert.equal(await w.lines.cannot(), why);
    assert.deepEqual([view.cannot, view.words], [why, CANNOT_WORDS[why]]);
    assert.equal((await w.lines.make()).refusal, CANNOT_WORDS[why]);
    assert.equal(existsSync(w.path), false, why);
    assert.deepEqual([...w.users], ["default"]);
  }
  const w = world();
  writeFileSync(w.path, "{ not json");
  assert.equal(await w.lines.cannot(), "list-unread");
  assert.equal(readFileSync(w.path, "utf8"), "{ not json", "a list that does not read is never written over");
});

test("a line that is made holds this machine's files and settings, and no key, path or label", async () => {
  const w = world({ env: { PI_IMAGE: "pi-job:latest", TZ: "Europe/Amsterdam", OPENROUTER_API_KEY: SECRET, PI_WORKER_NAME: "build3", VALKEY_PASSWORD: "the-shared-one" } });
  const got = await w.lines.make();
  assert.equal(got.ok, true, got.refusal);
  const { waiting } = await w.lines.view(), code = waiting[0].code;
  assert.match(code, /^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
  assert.equal(waiting[0].until, T0 + 60 * 60_000);
  const [[, box]] = [...w.keys].filter(([key]) => key.startsWith("pi-dispatch:join:"));
  for (const text of [box, readFileSync(w.path, "utf8"), w.logs.join("\n"), JSON.stringify(got)]) for (const secret of [SECRET, "the-shared-one", code, code.replaceAll("-", "")]) assert.ok(!text.includes(secret));
  const opened = await openJoinBox(code, box), said = JSON.stringify(opened);
  assert.match(said, /Europe\/Amsterdam/); assert.match(said, /\\"version\\":17/);
  for (const never of [SECRET, "the-shared-one", w.dir]) assert.ok(!said.includes(never), never);
  // Taken back: nobody can use it, and its code is gone from here.
  assert.equal((await w.lines.drop(got.user)).ok, true);
  assert.deepEqual([list(w), [...w.users], (await w.lines.view()).waiting], [[], ["default"], []]);
  assert.match((await w.lines.drop(got.user)).refusal, /no password here any more/);
});

test("a file of this machine that does not read makes no line, and says which", async () => {
  const w = world();
  writeFileSync(join(w.dir, "projects.json"), "x".repeat(2 * 1024 * 1024 + 1));
  assert.match((await w.lines.make()).refusal, /^projects\.json of this machine could not be read/);
  assert.match((await world({ unread: ["TZ"] }).lines.make()).refusal, /^\.env of this machine/);
  assert.match((await world({ over: { readEnv: () => { throw new Error("no"); } } }).lines.make()).refusal, /^\.env of this machine/);
  assert.match((await world({ place: { local: true, host: null, listen: null } }).lines.make()).refusal, /Let them in first/);
  const down = world();
  await down.lines.cannot();
  down.down = true;
  assert.match((await down.lines.make()).refusal, /Nothing was made/);
  assert.deepEqual(list(down) ?? [], []);
});

test("a sixth line is refused, and one that ran out is no longer shown", async () => {
  const w = world();
  for (let n = 0; n < 5; n++) assert.equal((await w.lines.make()).ok, true);
  assert.match((await w.lines.make()).refusal, /5 lines wait already/);
  assert.equal((await w.lines.view()).waiting.length, 5);
  w.at += 61 * 60_000;
  assert.equal((await w.lines.view()).waiting.length, 0);
});

test("a console that started again tells of a line without its code", async () => {
  const w = world(), { user } = await w.lines.make();
  const again = makeJoinLines({ redis: { status: "wait", on() {}, off() {}, call: async (c, word) => (word === "WHOAMI" ? "default" : "OK"), get: async () => null }, paths: { triggersPath: join(w.dir, "triggers.json") }, at: () => HERE, hostSetup: () => true, readEnv: () => ({ env: {}, unread: [] }), now: () => w.at });
  assert.deepEqual((await again.view()).waiting.map((l) => [l.user, l.code]), [[user, null]]);
});

test("a password of its own is sealed to the machine, and taken away again where the machine did not take it", async () => {
  const w = world({ asks: (r) => (r.phase === "plan" ? { state: "planned", digest: "d".repeat(64), sealKeyId: KEY } : { state: "applied" }) });
  const can = await w.lines.canGive({ host: "mini1", by: "ops" });
  assert.deepEqual([can.keyId, can.changed, list(w) ?? []], [KEY, null, []], "asking makes nobody");
  assert.equal((await w.lines.give({ host: "mini1", by: "ops", keyId: can.keyId })).ok, true);
  const mine = list(w).find((m) => m.name === "mini1");
  assert.deepEqual((await w.lines.machines()).own, { mini1: mine.user });
  const sent = w.asked.at(-1);
  assert.deepEqual([sent.op, sent.phase, sent.input.user, sent.input.confirm.name, sent.secret.keyId], ["valkey-own", "apply", mine.user, "mini1", KEY]);
  assert.ok(!JSON.stringify({ ...sent, secret: null }).includes(sent.secret.value.toString("utf8")) && !readFileSync(w.path, "utf8").includes(sent.secret.value.toString("utf8")), "it is in the sealed part alone");
  for (const [apply, keeps, says] of [[{ state: "refused", reason: "valkey-unknown" }, false, /could not sign in with it/], [{ state: "unknown" }, true, /is not known/], [{ state: "refused", reason: "holds-valkey" }, false, /has the queue itself/]]) {
    const o = world({ asks: (r) => (r.phase === "plan" ? { state: "planned", digest: "d".repeat(64), sealKeyId: KEY } : apply) }), got = await o.lines.give({ host: "mini1", by: "ops", keyId: KEY });
    assert.match(got.refusal, says);
    assert.deepEqual([list(o).length, o.users.size], keeps ? [1, 2] : [0, 1], JSON.stringify(apply));
  }
  const other = world({ asks: () => ({ state: "planned", digest: "d".repeat(64), sealKeyId: "b".repeat(16) }) });
  assert.match((await other.lines.give({ host: "mini1", by: "ops", keyId: KEY })).refusal, /another key now/);
  assert.deepEqual([list(other), other.asked.some((r) => r.secret)], [[], false], "nothing went to a machine whose key is not the one a person saw");
});

test("what can be sent is named by what this machine has, and never a person's whole GitHub login", () => {
  assert.deepEqual(sendableOf({ GITHUB_AUTH_SOURCE: "gh", OPENROUTER_API_KEY: SECRET, FORGEJO_TOKEN: "t", FORGEJO_URL: "https://git.example" }, ["openrouter", "anthropic"]).map(({ id, plain }) => [id, plain]),
    [["provider:openrouter", []], ["forge:forgejo", [["FORGEJO_URL", "https://git.example"]]]]);
  const app = sendableOf({ GITHUB_AUTH_SOURCE: "app", GITHUB_APP_ID: "12", GITHUB_APP_INSTALLATION_ID: "34", GITHUB_APP_PRIVATE_KEY_PATH: "/k.pem" }, []);
  assert.deepEqual([app[0].id, app[0].secret, app[0].file, app[0].plain.at(-1)[0]], ["forge:github", "GITHUB_APP_PRIVATE_KEY", "/k.pem", "GITHUB_AUTH_SOURCE"], "how it signs in is said last, after the key is there");
});

test("a key goes sealed, its plain settings after it, and the machine starts again once", async () => {
  const w = world({ env: { FORGEJO_TOKEN: SECRET, FORGEJO_URL: "https://git.example", FORGEJO_BOT_ID: "7" }, asks: (r) => (r.phase === "plan" ? { state: "planned", digest: "d".repeat(64), sealKeyId: KEY } : { state: "applied" }) });
  const can = await w.lines.canSend({ id: "forge:forgejo", host: "build4", by: "ops" });
  assert.equal(can.row.secret, "FORGEJO_TOKEN");
  assert.deepEqual((await w.lines.send({ id: "forge:forgejo", host: "build4", by: "ops", keyId: can.keyId })).sent, ["FORGEJO_TOKEN", "FORGEJO_URL", "FORGEJO_BOT_ID"]);
  const applied = w.asked.filter((r) => r.phase === "apply");
  assert.deepEqual(applied.map((r) => [r.input.key, r.input.restart, r.secret?.value.toString("utf8") === SECRET]), [["FORGEJO_TOKEN", "later", true], ["FORGEJO_URL", "later", false], ["FORGEJO_BOT_ID", "drained", false]]);
  assert.ok(!JSON.stringify(w.asked.map(({ secret, ...r }) => r)).includes(SECRET));
  assert.match((await world({ env: { FORGEJO_TOKEN: SECRET }, asks: () => ({ state: "unchanged" }) }).lines.canSend({ id: "forge:forgejo", host: "build4" })).refusal, /has a FORGEJO_TOKEN already/);
  assert.match((await w.lines.canSend({ id: "provider:openrouter", host: "build4" })).refusal, /no such key/);
  for (const state of ["unknown", "partial"]) assert.deepEqual(await world({ env: { FORGEJO_TOKEN: SECRET }, asks: (r) => (r.phase === "plan" ? { state: "planned", digest: "d".repeat(64), sealKeyId: KEY } : { state, reason: "process-failed" }) }).lines.send({ id: "forge:forgejo", host: "build4", keyId: KEY }), { refusal: "Whether build4 has FORGEJO_TOKEN now is not known. Look at its Settings before you send it again.", status: 409, unknown: true });
  const half = world({ env: { FORGEJO_TOKEN: SECRET, FORGEJO_URL: "https://git.example" }, asks: (r, n) => (r.phase === "plan" ? { state: "planned", digest: "d".repeat(64), sealKeyId: KEY } : n > 2 ? { state: "refused", reason: "host-did-not-answer" } : { state: "applied" }) });
  assert.match((await half.lines.send({ id: "forge:forgejo", host: "build4", keyId: KEY })).refusal, /build4 has FORGEJO_TOKEN, and not FORGEJO_URL: .* Send it again\./);
});

test("the address of the line is as short as it can be said, and only a private one is proposed", () => {
  assert.equal(lineAddress(HERE), "10.0.0.5");
  assert.equal(lineAddress({ ...HERE, port: 6380, db: 2 }), "10.0.0.5:6380/2");
  assert.equal(lineAddress({ ...HERE, scheme: "rediss", host: "fd00::5" }), "rediss://[fd00::5]");
  assert.equal(lineAddress({ ...HERE, local: true, listen: null }), null);
  const v4 = (address, internal = false) => [{ family: "IPv4", address, internal }];
  assert.deepEqual(privateAddresses(() => ({ lo0: v4("127.0.0.1", true), en0: v4("192.168.1.7"), docker0: v4("172.17.0.1"), en5: v4("8.8.8.8"), tailscale0: v4("100.100.1.2") })), ["192.168.1.7", "100.100.1.2"]);
  assert.deepEqual(privateAddresses(() => { throw new Error("no"); }), []);
});

test("a machine that came is new for a day", async () => {
  const w = world(), { user } = await w.lines.make(), doc = JSON.parse(readFileSync(w.path, "utf8"));
  const rows = doc.machines.map((m) => (m.user === user ? { ...m, name: "build4", until: null, line: null, used: T0 + 60_000 } : m));
  // The other was here before, and was given a password of its own: it did not come by a line.
  writeFileSync(w.path, JSON.stringify({ ...doc, machines: [...rows, { user: "machine-0a0b0c0d", hash: "a".repeat(64), name: "mini1", at: T0, until: null, line: null, used: null }] }), { mode: 0o600 });
  const view = await w.lines.view();
  assert.deepEqual([view.came, view.own, view.waiting], [[{ user, name: "build4", at: T0 + 60_000, line: T0 }], { build4: user, mini1: "machine-0a0b0c0d" }, []]);
  w.at += JOIN_NEW_MS + 60_000 - 1;
  assert.equal((await w.lines.view()).came.length, 1, "a day from when it came, and not from when its line was made");
  w.at += 1;
  assert.deepEqual((await w.lines.view()).came, []);
});

test("only a person has these buttons, and nothing secret is in what they show or keep", async () => {
  for (const name of JOIN_ACTION_NAMES) assert.equal(actionAgentPolicy(name).mode, "person", name);
  const w = world({ env: { OPENROUTER_API_KEY: SECRET }, asks: (r) => (r.phase === "plan" ? { state: "planned", digest: "d".repeat(64), sealKeyId: KEY } : { state: "applied" }) });
  const ctx = { a: { joinLines: w.lines, hostRequests: {} }, session: { name: "ops", role: "operator" } }, action = (name) => JOIN_ACTIONS.find((a) => a.name === name);
  const press = async (name, body) => { const entry = await action(name).preview(body, ctx); assert.equal(entry.refusal, undefined, entry.refusal); return [entry, await action(name).apply(entry, ctx)]; };
  const [made, done] = await press("host-join-line", {});
  const { user, code } = (await w.lines.view()).waiting[0];
  assert.equal(made.extra.atOnce, true);
  assert.ok(done.auditNote.includes(user));
  const [back] = await press("host-join-drop", { user });
  assert.deepEqual([back.danger, back.payload.machine, back.summary[0]], [false, false, "Take this line back"]);
  const [own] = await press("host-own-password", { host: "mini1" });
  const [off] = await press("host-join-drop", { user: list(w)[0].user });
  assert.deepEqual([off.danger, off.target], [true, "mini1"]);
  const [sent] = await press("host-key-send", { host: "mini1", id: "provider:openrouter" });
  assert.match(sent.summary[0], /^Send the OpenRouter key to mini1$/);
  const said = JSON.stringify([made, done, back, own, off, sent]);
  for (const secret of [SECRET, code, code.replaceAll("-", ""), w.asked.find((r) => r.op === "valkey-own" && r.secret).secret.value.toString("utf8")]) assert.ok(!said.includes(secret));
  for (const [name, body] of [["host-join-drop", { user: "machine-zzzzzzzz" }], ["host-join-drop", {}], ["host-own-password", { host: "../x" }], ["host-key-send", { host: "mini1" }]]) assert.ok((await action(name).preview(body, ctx)).refusal, name);
  assert.deepEqual(Object.keys(JOIN_WRITE_RULES).sort(), [...JOIN_ACTION_NAMES].sort());
});

test("the page's live load holds the lines too, and a viewer's or an agent's load of it never does", async () => {
  // A load that a page's streams share says `live` and no role. The first drawing is an operator's own, so only a stream shows it missing.
  const deps = {
    now: () => T0, fleet: { snapshot: async () => ({}), parkedCount: async () => 0 }, fleetChanges: { valkey: () => ({ local: true, here: true, listen: null, port: 6379 }) },
    joinLines: { words: {}, view: async () => ({ cannot: null, address: "10.0.0.5", waiting: [{ user: "machine-0a1b2c3d", code: "K7QX-9M2D-4TFA" }] }) },
  };
  const { loadPageData } = await import("../src/console/pages.mjs");
  for (const [who, has] of [[{ role: "operator" }, true], [{ live: true, readOnly: false }, true], [{ live: true, role: "viewer" }, false], [{ role: "viewer" }, false], [{ live: true, role: "agent" }, false], [{ role: "operator", chat: true }, false]]) {
    const data = await loadPageData("host-add", {}, deps, who);
    assert.equal(JSON.stringify(data).includes("K7QX"), has, JSON.stringify(who));
  }
});

const planned = (r) => (r.phase === "plan" ? { state: "planned", digest: "d".repeat(64), sealKeyId: KEY } : { state: "applied" });

test("nothing is sent to another key than the one a person saw, and a key that changed is said in red and kept once it is confirmed", async () => {
  const other = world({ env: { OPENROUTER_API_KEY: SECRET }, asks: planned }), got = await other.lines.send({ id: "provider:openrouter", host: "build4", by: "ops", keyId: "b".repeat(16) });
  assert.match(got.refusal, /another key now than when you looked\. Nothing was sent/);
  assert.equal(other.asked.some((r) => r.secret), false);

  const pins = new Map([["build4", { keyId: "b".repeat(16), at: T0 - 60_000 }], ["mini1", { keyId: "b".repeat(16), at: T0 - 60_000 }]]);
  const w = world({ env: { OPENROUTER_API_KEY: SECRET }, asks: planned, over: { pins } }), ctx = { a: { joinLines: w.lines, hostRequests: {} }, session: { name: "ops", role: "operator" } };
  for (const [name, body] of [["host-key-send", { host: "build4", id: "provider:openrouter" }], ["host-own-password", { host: "mini1" }]]) {
    const action = JOIN_ACTIONS.find((a) => a.name === name), entry = await action.preview(body, ctx);
    assert.equal(entry.danger, true, name);
    assert.match(entry.summary.at(-1) + entry.summary.at(-2), /seal key is not the one this console saw/);
    assert.equal(pins.get(body.host).keyId, "b".repeat(16), "looking pins nothing over");
    const done = await action.apply(entry, ctx);
    assert.equal(done.ok, true, done.invalid);
    assert.match(done.auditNote, /seal key pinned for \w+ changed/);
    assert.equal(pins.get(body.host).keyId, KEY);
    assert.equal((await action.preview(body, ctx)).danger, false);
  }
});

test("a key of several lines goes as the one line that a machine's .env takes, from the .env or from its file", async () => {
  const pem = "-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n+/def==\n-----END RSA PRIVATE KEY-----\n", app = { GITHUB_AUTH_SOURCE: "app", GITHUB_APP_ID: "12" };
  const sent = async (env) => { const w = world({ env, asks: planned }), got = await w.lines.send({ id: "forge:github", host: "build4", by: "ops", keyId: KEY }); return [got.refusal, w.asked.find((r) => r.secret)?.secret.value.toString("utf8")]; };
  const file = join(world().dir, "app.pem");
  writeFileSync(file, pem);
  const flat = pem.trim().replaceAll("\n", "\\n");
  for (const env of [{ ...app, GITHUB_APP_PRIVATE_KEY: pem }, { ...app, GITHUB_APP_PRIVATE_KEY: flat }, { ...app, GITHUB_APP_PRIVATE_KEY_PATH: file }]) {
    assert.deepEqual(await sent(env), [undefined, flat]);
    assert.equal(envValueProblem("GITHUB_APP_PRIVATE_KEY", flat, { secret: true }), null, "and the machine takes it");
  }
  assert.match((await sent({ ...app, GITHUB_APP_PRIVATE_KEY_PATH: `${file}.gone` }))[0], /could not be read on this machine/);
});

test("a key of the .env that does not read is not offered, and a full list says so", async () => {
  assert.deepEqual(world({ env: { OPENROUTER_API_KEY: SECRET }, unread: ["OPENROUTER_API_KEY"] }).lines.sendable(), []);
  const w = world({ asks: planned });
  writeFileSync(w.path, JSON.stringify({ v: 1, machines: Array.from({ length: 200 }, (_, i) => ({ user: `machine-${String(i).padStart(8, "0")}`, hash: "a".repeat(64), name: `m${i}`, at: 1 })) }), { mode: 0o600 });
  assert.match((await w.lines.give({ host: "mini1", by: "ops", keyId: KEY })).refusal, /no room for another machine's password/);
  assert.match((await w.lines.make()).refusal, /no room for another machine/);
  assert.equal(list(w).length, 200);
});

test("a machine that is taken off while another change waits for Valkey is told so, and nothing changes", async () => {
  const w = world(), got = await w.lines.make();
  // By the clock of this process, which the later-clock run moves and a file's own time does not.
  writeFileSync(`${w.path}.lock`, "");
  utimesSync(`${w.path}.lock`, new Date(), new Date());
  const said = await w.lines.drop(got.user);
  assert.match(said.refusal, /^Nothing was changed: another change waits for Valkey, which is slow to answer\. Try again in ten seconds\./);
  assert.equal(list(w).length, 1);
});

test("who loses the queue with an earlier release: a listed machine until it started on the shared password, one whose row says so, and never a guess", async () => {
  const w = world(), machine = (n, name, over = {}) => ({ user: `machine-0a1b2c3${n}`, hash: String(n).repeat(64), name, at: T0, until: null, line: null, ...over });
  const put = (machines) => writeFileSync(w.path, JSON.stringify({ v: 1, machines }), { mode: 0o600 });
  put([machine(1, "build3"), machine(2, null, { until: T0 + 1000 }), machine(3, null, { until: T0 + 1000, line: "K7QX" })]);
  const self = w.lines.needs({ host: HERE.self, rows: [] });
  assert.deepEqual(self, { names: ["build3", "the machine that just joined"] }, "a line that waits is nobody yet");
  const row = (name, valkeyUser, startedAt) => ({ name, valkeyUser, startedAt });
  assert.deepEqual(w.lines.needs({ host: HERE.self, rows: [row("build3", "", T0 + 5), row("build4", "machine-0a1b2c32", T0)] }), { names: ["build4"] }, "build3 started on the shared one since");
  assert.deepEqual(w.lines.needs({ host: HERE.self, rows: [row("build3", "", T0 - 5), row("build9", "machine-zzzzzzzz", T0)] }).names, ["build3", "the machine that just joined", "build9"]);
  assert.deepEqual(w.lines.needs({ host: HERE.self, rows: [row("build3", "machine-0a1b2c31", T0 + 5)] }).names, ["build3", "the machine that just joined"], "started since, and on its own password");
  assert.deepEqual(world({ place: { unread: true } }).lines.needs({ host: HERE.self, rows: [] }), { unread: true }, "not known is not elsewhere");
  assert.equal(w.lines.needs({ host: "another", rows: [] }), null, "not the machine of this console");
  assert.deepEqual(w.lines.needs({ host: HERE.self, rows: null }), { unread: true });
  writeFileSync(w.path, "{ not json");
  assert.deepEqual(w.lines.needs({ host: HERE.self, rows: [] }), { unread: true });
  assert.equal(world({ place: { here: false } }).lines.needs({ host: HERE.self, rows: [] }), null);
});

test("what a machine of an earlier release or with a full disk answers is said in words, and nothing of a password where a key was sent", async () => {
  const old = world({ asks: () => ({ state: "refused", reason: "unsupported" }) });
  assert.equal((await old.lines.canGive({ host: "build3", by: "ops" })).refusal, "build3 runs a release from before this. Upgrade it first. Nothing was changed.");
  const full = world({ asks: () => ({ state: "refused", reason: "process-failed" }) });
  assert.equal((await full.lines.canGive({ host: "build3", by: "ops" })).refusal, "That did not work on build3, and nothing was changed there. Look if its disk is full.");
});

test("a line that somebody used meanwhile is not taken back as if nobody had, and a machine is", async () => {
  const w = world(), got = await w.lines.make(), box = [...w.keys.keys()].find((key) => key.startsWith("pi-dispatch:join:"));
  w.keys.delete(box);
  assert.match((await w.lines.drop(got.user, { line: true })).refusal, /A machine used this line meanwhile, so it was not taken back/);
  assert.equal(list(w).length, 1);
  assert.equal((await w.lines.drop(got.user)).ok, true, "said of the machine, it goes");
  const unused = await w.lines.make();
  assert.equal((await w.lines.drop(unused.user, { line: true })).ok, true);
  // Past its hour its box is gone by itself. Then only a machine that said its name used it.
  const [old, took] = [await w.lines.make(), await w.lines.make()];
  w.keys.clear(); w.keys.set(`${JOINED_PREFIX}${took.user}`, "build4"); w.at += 60 * 60_000;
  assert.match((await w.lines.drop(took.user, { line: true })).refusal, /used this line meanwhile/);
  assert.equal((await w.lines.drop(old.user, { line: true })).ok, true);
  // The button of a line says it is one, and that of a machine that it is not.
  const asked = [], act = JOIN_ACTIONS.find((a) => a.name === "host-join-drop"), ctx = { a: { joinLines: { ...w.lines, of: w.lines.of, drop: async (...a) => { asked.push(a); return { ok: true }; } } }, session: { name: "ops", role: "operator" } };
  const line = await w.lines.make();
  await act.apply(await act.preview({ user: line.user }, ctx), ctx);
  await act.apply(await act.preview({ user: took.user }, ctx), ctx);
  assert.deepEqual(asked.map(([user, o]) => [user, o.line]), [[line.user, true], [took.user, true]]);
});

test("what this console sent is known for a day, and so is what the machine said it has", async () => {
  const w = world({ env: { OPENROUTER_API_KEY: SECRET, FORGEJO_TOKEN: SECRET }, asks: (r) => (r.input.key === "FORGEJO_TOKEN" ? { state: "unchanged" } : planned(r)) });
  assert.deepEqual((await w.lines.view({ send: true })).sent, {});
  assert.equal((await w.lines.send({ id: "provider:openrouter", host: "build4", by: "ops", keyId: KEY })).ok, true);
  assert.match((await w.lines.canSend({ id: "forge:forgejo", host: "build4", by: "ops" })).refusal, /already/);
  assert.deepEqual((await w.lines.view({ send: true })).sent, { build4: ["provider:openrouter", "forge:forgejo"] });
  assert.equal((await w.lines.view()).sent, undefined, "only where it is asked for");
  w.at += JOIN_NEW_MS;
  assert.deepEqual((await w.lines.view({ send: true })).sent, {});
  // Another machine that takes the name was sent nothing.
  assert.equal((await w.lines.send({ id: "provider:openrouter", host: "build4", by: "ops", keyId: KEY })).ok, true);
  const doc = existsSync(w.path) ? JSON.parse(readFileSync(w.path, "utf8")) : { v: 1, machines: [] };
  writeFileSync(w.path, JSON.stringify({ ...doc, machines: [{ user: "machine-0a0b0c0d", hash: "a".repeat(64), name: "build4", at: w.at, until: null, line: null, used: w.at }] }), { mode: 0o600 });
  assert.deepEqual((await w.lines.view({ send: true })).sent, {});
});

test("a name that is none is drawn as none, and each list has the newest first", async () => {
  const w = world(), row = (n, over) => ({ user: `machine-0a0b0c0${n}`, hash: String(n).repeat(64), name: null, at: T0 + n, until: T0 + 60 * 60_000, line: null, used: T0 + n, ...over });
  writeFileSync(w.path, JSON.stringify({ v: 1, machines: [row(1), row(2), row(3, { name: "a", until: null }), row(4, { name: "b", until: null }), row(5, { line: "K7QX", used: null }), row(6, { line: "HT4N", used: null })] }), { mode: 0o600 });
  w.keys.set(`${JOINED_PREFIX}machine-0a0b0c01`, "<b>odd</b>"); w.keys.set(`${JOINED_PREFIX}machine-0a0b0c02`, "build4"); w.keys.set("pi-dispatch:join:K7QX", "x"); w.keys.set("pi-dispatch:join:HT4N", "x");
  const view = await w.lines.view();
  assert.deepEqual([view.opened.map((m) => m.name), view.came.map((m) => m.name), view.waiting.map((m) => m.at - T0)], [["build4", null], ["b", "a"], [6, 5]]);
});

test("an .env that does not read, or a key of it, is said and never drawn as no key", async () => {
  const send = async (o) => { const view = await world(o).lines.view({ send: true }); return [view.sendable.map((s) => s.id), view.sendUnread]; };
  assert.deepEqual(await send({ env: { OPENROUTER_API_KEY: SECRET } }), [["provider:openrouter"], false]);
  assert.deepEqual(await send({ env: { OPENROUTER_API_KEY: SECRET }, unread: ["ANTHROPIC_API_KEY"] }), [["provider:openrouter"], true]);
  assert.deepEqual(await send({ over: { readEnv: () => { throw new Error("no"); } } }), [[], true]);
});

test("a machine that took itself away again is said until a newer line is made, and for a day at most", async () => {
  const w = world(), put = (undone, machines = []) => writeFileSync(w.path, JSON.stringify({ v: 1, machines, undone }), { mode: 0o600 }), said = async () => (await w.lines.view()).undone;
  put([{ line: T0 - 500, at: T0 - 5 }, { line: T0 - 400, at: T0 - 3 }]);
  assert.equal(await said(), T0 - 400);
  // One made before it left does not hide it: that line waits for another machine.
  put([{ line: T0 - 400, at: T0 + 10 }], [{ user: "machine-0a0b0c0d", hash: "a".repeat(64), name: null, at: T0, until: T0 + 60 * 60_000, line: "K7QX" }]);
  assert.equal(await said(), T0 - 400);
  w.at += 1000;
  await w.lines.make();
  assert.equal(await said(), null);
  put([{ line: w.at - JOIN_NEW_MS - 5, at: w.at - JOIN_NEW_MS }]);
  assert.equal(await said(), null);
  assert.equal(readMachines(w.path).undone.length, 1);
});

test("only a private address of the fourth version is proposed", () => {
  const at = (family, address) => ({ en0: [{ family, address, internal: false }] });
  assert.deepEqual([privateAddresses(() => at("IPv6", "fd00::5")), privateAddresses(() => at("IPv4", "10.1.2.3"))], [[], ["10.1.2.3"]]);
});
