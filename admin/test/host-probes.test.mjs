/** A machine's health probes on its page (issue #1316, the WorkHost card's `p-who-probes`): who sees what, the forms, and what is refused before a Confirm. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHealthProbes } from "@edgehero/pi-dispatch/health-profiles";
import { ownProbes } from "../src/health-view.mjs";
import { HOST_SETTING_ACTIONS, HOST_SETTING_WRITE_RULES } from "../src/console/host-settings.mjs";
import { HOST_PROBE_WORDS, hostProbes, probeNamesOf } from "../src/console/panels/host-probes.mjs";
import { changeSetting } from "../src/console/panels/settings.mjs";
import { createFleetReader } from "../src/read-model.mjs";
import { loadPageData } from "../src/console/pages.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { runConsoleScript } from "./helpers/script-dom.mjs";

const A = { name: "error-rate", path: "/srv/probes/error-rate.sh" };
const B = { name: "coverage", path: "/srv/probes/coverage.sh" };
const view = (over = {}, data = {}) => ({ role: "operator", readOnly: false, query: { name: "mini1" }, data: { snapshot: { doctorSelf: "mini1", hostBudgets: [] }, host: { name: "mini1", caps: ["b:local", "h:error-rate"], capsSeen: true }, setupGranted: true, hostProbes: { host: "mini1", state: "read", probes: [A, B] }, ...data }, ...over });
const draw = (...a) => String(hostProbes(view(...a))).replaceAll("&#39;", "'");
const formsOf = (page) => [...page.matchAll(/<form class="act[^"]*" data-action="([a-z-]+)".*?<\/form>/gs)].map((m) => ({ action: m[1], fields: Object.fromEntries([...m[0].matchAll(/<input[^>]*name="([a-z]+)"[^>]*?(?: value="([^"]*)")?[^>]*>/g)].map((f) => [f[1], f[2] ?? ""])) }));
const refusalOf = async (value) => (await HOST_SETTING_ACTIONS.find((a) => a.name === "host-env-set").preview({ host: "mini1", key: "PI_HEALTH_PROBES", value }, { a: { hostRequests: { askHost: async () => { throw new Error("asked"); } } }, session: { name: "ops" } })).refusal;

test("this machine's probes for an operator: each with its script, a change that keeps the others, a remove, and one more", () => {
  const forms = formsOf(draw());
  assert.deepEqual(forms.map((f) => f.action), ["host-env-set", "host-env-set", "host-env-set", "host-env-set", "host-env-set"]);
  const [change, remove, , , add] = forms;
  assert.deepEqual([change.fields.name, change.fields.path, change.fields.rest], [A.name, A.path, `${B.name}:${B.path}`]);
  assert.equal(remove.fields.value, `${B.name}:${B.path}`);
  assert.equal(add.fields.rest, `${A.name}:${A.path},${B.name}:${B.path}`);
  assert.deepEqual(ownProbes({ PI_HEALTH_PROBES: add.fields.rest }).probes, [A, B], "what a form sends back is what the machine reads");
  // The last one goes by taking the key away: an empty value is no value a machine takes.
  const last = formsOf(draw({}, { hostProbes: { host: "mini1", state: "read", probes: [A] } }));
  assert.deepEqual(last.map((f) => f.action), ["host-env-set", "host-env-unset", "host-env-set"]);
  assert.deepEqual(forms.map((f) => f.fields.seen), Array(5).fill(`${A.name}:${A.path},${B.name}:${B.path}`), "each says what its page was drawn from");
  assert.equal(last[1].fields.seen, `${A.name}:${A.path}`);
});

test("what its worker has not read yet, or still has, is said beside each", () => {
  const page = draw({}, { host: { name: "mini1", caps: ["h:error-rate", "h:old"], capsSeen: true } });
  assert.equal(page.split(HOST_PROBE_WORDS.waits).length - 1, 1);
  assert.match(page, /<b>old<\/b><small>not declared any more/);
  // A row that says nothing of what it can do is not one that has read nothing.
  assert.ok(!draw({}, { host: { name: "mini1", caps: [], capsSeen: false } }).includes(HOST_PROBE_WORDS.waits));
});

test("a viewer, and an operator on another machine's page, read the names and no path and no form", () => {
  for (const page of [draw({ role: "viewer" }), draw({}, { hostProbes: undefined, snapshot: { doctorSelf: "mini2", hostBudgets: [] } }), draw({}, { hostProbes: { host: "mini2", state: "read", probes: [A] } })]) {
    assert.match(page, /error-rate/);
    assert.ok(!page.includes("/srv/probes") && !page.includes("<form"), page);
  }
  assert.match(draw({ role: "viewer" }, { host: { name: "mini1", caps: [], capsSeen: false } }), /Not known: its worker publishes no list/);
  assert.match(draw({ role: "viewer" }, { host: { name: "mini1", caps: ["b:local"], capsSeen: true } }), /declares no probe/);
  assert.equal(probeNamesOf({ name: "x", notRead: true, caps: ["h:a"] }), null);
  // Which of the two it is, is said: only the first is a read that failed.
  const [row, silent] = [{ notRead: true }, { capsSeen: false }].map((over) => draw({ role: "viewer" }, { host: { name: "mini1", caps: [], ...over } }));
  assert.ok(row.includes(HOST_PROBE_WORDS.rowUnread) && !row.includes(HOST_PROBE_WORDS.unknown) && silent.includes(HOST_PROBE_WORDS.unknown) && !silent.includes(HOST_PROBE_WORDS.rowUnread));
});

test("a console that may not change its machine has no form and says how it is done", () => {
  for (const [over, data, words] of [[{ readOnly: true }, {}, HOST_PROBE_WORDS.readOnly], [{}, { setupGranted: false }, HOST_PROBE_WORDS.noGrant]]) {
    const page = draw(over, data);
    assert.ok(page.includes(words) && !page.includes("<form"), words);
    assert.ok(page.includes(A.path), "an operator still reads which script it is");
  }
});

test("a value its worker refuses is said as it is, with no form that would drop what could not be read", () => {
  const own = ownProbes({ PI_HEALTH_PROBES: "error-rate:probes/x.sh" });
  assert.equal(own.state, "refused");
  const page = draw({}, { hostProbes: { host: "mini1", ...own } });
  assert.match(page, /needs an ABSOLUTE path/);
  assert.ok(!page.includes("<form") && !page.includes("probes/x.sh"));
});

test("what the machine refuses is said at the preview, in its own words, before any host is asked", async () => {
  assert.match(await refusalOf(`${A.name}:${A.path},${A.name}:/other`), /The worker refuses that: PI_HEALTH_PROBES declares "error-rate" twice\. Nothing was changed/);
  assert.match(await refusalOf("slow:bin/x.sh"), /"slow" needs an ABSOLUTE path/);
  assert.match(await refusalOf(":/srv/x.sh"), /must be name:\/absolute\/path/);
  assert.ok(!(await refusalOf("slow:bin/private.sh")).includes("private.sh"), "a path is not said back");
  for (const value of [`${A.name}:${A.path}`]) assert.doesNotThrow(() => parseHealthProbes(value));
});

test("the page's data holds a script's path for an operator on this console's own machine and for nobody else", async () => {
  let asked = 0;
  const fleet = { snapshot: async () => ({ hosts: [{ name: "mini1" }, { name: "mini2" }] }), healthProbes: async () => { asked += 1; return { host: "mini1", state: "read", probes: [A] }; } };
  const load = (name, role) => loadPageData("host", { name }, { now: () => 1_800_000_000_000, env: {}, fleet }, { role });
  assert.deepEqual((await load("mini1", "operator")).hostProbes?.probes, [A]);
  for (const [name, role] of [["mini2", "operator"], ["mini1", "viewer"], ["mini1", "agent"]]) assert.ok(!JSON.stringify(await load(name, role)).includes("/srv/probes"), `${role} on ${name}`);
  // An agent reads the names, as a viewer does: a list that came out empty would say that the machine declares none.
  const rows = { ...fleet, snapshot: async () => ({ hostBudgets: [{ name: "mini1", caps: ["b:local", "s:vault", "h:error-rate"], capsSeen: true }] }) };
  const copy = await loadPageData("host", { name: "mini1" }, { now: () => 1_800_000_000_000, env: {}, fleet: rows }, { role: "agent" });
  assert.deepEqual([probeNamesOf(copy.host), JSON.stringify(copy).includes("vault")], [["error-rate"], false]);
  assert.equal(asked, 2, "a reader who may not see it asks for nothing");
  assert.equal((await loadPageData("host", { name: "mini1" }, { now: () => 1_800_000_000_000, env: {}, fleet: { ...fleet, healthProbes: async () => { throw new Error("down"); } } }, { role: "operator" })).hostProbes, undefined, "a read that failed costs its own panel only");
});

test("this machine's probes are the ones its settings hold now, not at the console's start: a form would send the others back without the newest", () => {
  let held = `${A.name}:${A.path}`;
  const reader = createFleetReader({ valkeyUrl: "redis://unused", logsDir: "/nonexistent-pd-1316" }, { redisFn: () => ({ on() {}, disconnect() {} }), dollarEnvFn: () => ({ PI_WORKER_NAME: "mini1", PI_HEALTH_PROBES: "at-start:/srv/x.sh" }), probeEnvFn: () => ({ PI_WORKER_NAME: "mini1", PI_HEALTH_PROBES: held }) });
  assert.deepEqual(reader.healthProbes(), { host: "mini1", state: "read", probes: [A] });
  held = `${held},${B.name}:${B.path}`;
  assert.deepEqual(reader.healthProbes().probes, [A, B]);
});

const C = { name: "slow-pages", path: "/srv/probes/slow-pages.sh" };
const D = { name: "queue-age", path: "/srv/probes/queue-age.sh" };
const joined = (...probes) => probes.map((p) => `${p.name}:${p.path}`).join(",");
/** A machine whose settings file holds `probes`: `page()` is what a tab draws of it now, `press` an action through its preview and its Confirm. */
function machine(...probes) {
  const world = { value: joined(...probes), cancelled: 0 };
  const setup = {
    preview: async (_op, { value }) => {
      const before = { set: world.value !== "", value: world.value === "" ? null : world.value };
      return value === (before.value ?? undefined) ? { unchanged: "x" } : { envPlan: { before, after: { set: value !== undefined, value: value ?? null } }, payload: { setupRef: "r1", value: value ?? "" } };
    },
    apply: async (_op, entry) => { world.value = entry.payload.value; return { ok: true }; },
    cancel: ({ ref }) => { if (ref === "r1") world.cancelled += 1; },
  };
  const ctx = { a: { setup, hostRequests: { askHost: async ({ op }) => ({ transport: "child", operation: op }) } }, session: { name: "ops", id: "s1" } };
  const page = () => draw({}, { hostProbes: { host: "mini1", ...ownProbes({ PI_HEALTH_PROBES: world.value }) } });
  const press = async ({ action, body }) => {
    const act = HOST_SETTING_ACTIONS.find((a) => a.name === action);
    const preview = await act.preview(body, ctx);
    if (preview.payload) assert.equal((await act.apply({ payload: preview.payload }, ctx)).ok, true);
    return preview;
  };
  return { world, page, press };
}
/** What the page's own script sends of a form it drew: `at` picks the form, `typed` is what a person wrote in its boxes. */
function sends(page, at, typed = {}) {
  const w = runConsoleScript(CONSOLE_SCRIPT, `<!doctype html><html><body data-page="host"><main>${page}</main><div id="confirm-slot" hidden></div></body></html>`, { url: "/fleet/mini1" });
  const form = w.document.querySelectorAll("form.act")[at];
  for (const [name, value] of Object.entries(typed)) form.querySelector(`[name="${name}"]`).value = value;
  w.submit(form);
  const action = form.getAttribute("data-action");
  return { action, body: w.fetch.open(`/api/act/${action}/preview`).body };
}

test("the page's own script sends one probe with the others beside it, and what the page was drawn from", () => {
  const { page } = machine(A, B);
  assert.deepEqual(sends(page(), 4, { name: ` ${C.name} `, path: C.path }), { action: "host-env-set", body: { host: "mini1", key: "PI_HEALTH_PROBES", value: joined(A, B, C), seen: joined(A, B) } });
  assert.deepEqual(sends(page(), 0, { path: "/srv/new.sh" }).body.value, joined(B, { ...A, path: "/srv/new.sh" }));
  assert.deepEqual(sends(page(), 1).body, { host: "mini1", key: "PI_HEALTH_PROBES", value: joined(B), seen: joined(A, B) });
  assert.deepEqual(sends(machine().page(), 0, C).body, { host: "mini1", key: "PI_HEALTH_PROBES", value: joined(C), seen: "" }, "the first one");
});

test("two tabs drawn from the same probes: the second is refused in words, in both orders and for a removal, and the first one's change stays", async () => {
  const add = (p) => (page) => sends(page, 4, p);
  const remove = (page) => sends(page, 1);
  for (const [first, second, left, since] of [
    [add(C), add(D), [A, B, C], /: slow-pages added\./], [add(D), add(C), [A, B, D], /: queue-age added\./],
    [add(C), remove, [A, B, C], /: slow-pages added\./], [remove, add(C), [B], /: error-rate removed\./],
    [(page) => sends(page, 0, { path: "/srv/moved.sh" }), add(C), [B, { ...A, path: "/srv/moved.sh" }], /: error-rate changed\./],
  ]) {
    const m = machine(A, B);
    const [one, two] = [first(m.page()), second(m.page())];
    assert.equal((await m.press(one)).refusal, undefined);
    const got = await m.press(two);
    assert.equal(got.status, 409);
    assert.match(got.refusal, /^The health probes of mini1 changed since this page was drawn/);
    assert.match(got.refusal, since);
    assert.match(got.refusal, /Nothing was changed\. Reload the page/);
    assert.ok(!got.refusal.includes("/srv/"), "names, never a path");
    assert.deepEqual([m.world.value, m.world.cancelled], [joined(...left), 1], "the file is as the first tab left it, and the refused plan is let go");
    // Read again, the same press is made of what is there now.
    assert.equal((await m.press(second === remove ? sends(m.page(), 1) : sends(m.page(), left.length * 2, D.name === two.body.value.split(",").at(-1).split(":")[0] ? D : C))).refusal, undefined);
  }
  // The last one taken away in one tab and one added in the other.
  const m = machine(A);
  const [last, more] = [sends(m.page(), 1), sends(m.page(), 2, C)];
  assert.equal(last.action, "host-env-unset");
  await m.press(more);
  assert.match((await m.press(last)).refusal, /slow-pages added/);
  assert.equal(m.world.value, joined(A, C));
});

test("the preview says which probe is added, changed or removed and that the others stay, not two long values", async () => {
  const m = machine(A, B);
  const lines = async (at, typed) => (await m.press(sends(m.page(), at, typed))).summary.join(" | ");
  const added = await lines(4, C);
  assert.match(added, /Adds the probe slow-pages: \/srv\/probes\/slow-pages\.sh \| The other 2 stay as they are/);
  assert.ok(!added.includes("Now:") && !added.includes(A.path), added);
  assert.match(await lines(0, { path: "/srv/new.sh" }), /Changes the probe error-rate: \/srv\/new\.sh, where it was \/srv\/probes\/error-rate\.sh/);
  assert.match(await lines(1), /Removes the probe coverage \(\/srv\/probes\/coverage\.sh\).* \| The other 2 stay/);
  const one = machine(A);
  assert.match((await one.press(sends(one.page(), 1))).summary.join(" | "), /Removes the probe error-rate .* \| No probe is left on this machine/);
});

test("an Undo puts back what was there and is refused once another tab changed the probes", async () => {
  const m = machine(A, B);
  const undoOf = (done) => HOST_SETTING_WRITE_RULES["host-env-set"].inverse({ payload: done.payload });
  const undo = undoOf(await m.press(sends(m.page(), 4, C)));
  assert.equal((await m.press(undo)).refusal, undefined);
  assert.equal(m.world.value, joined(A, B));
  const late = undoOf(await m.press(sends(m.page(), 4, C)));
  await m.press(sends(m.page(), 6, D));
  assert.match((await m.press(late)).refusal, /queue-age added/);
  assert.equal(m.world.value, joined(A, B, C, D));
});

test("`seen` is the probes' alone: another key's request with it is refused", async () => {
  const got = await HOST_SETTING_ACTIONS.find((a) => a.name === "host-env-set").preview({ host: "mini1", key: "PI_CONCURRENCY", value: "3", seen: "2" }, { a: {}, session: { name: "ops" } });
  assert.match(got.refusal, /seen is a text, and for PI_HEALTH_PROBES alone/);
});

test("on Defaults for every job the same value is set and unset with what that page was drawn from, and a stale press is refused there too", async () => {
  const card = (world, over = {}, probes = { host: "mini1", ...ownProbes({ PI_HEALTH_PROBES: world.value }) }, data = {}) => String(changeSetting({ page: "settings-defaults", role: "operator", readOnly: false, query: { change: "PI_HEALTH_PROBES" }, ...over, data: { snapshot: { doctorSelf: "mini1", hostBudgets: [] }, connections: { environment: [{ key: "PI_HEALTH_PROBES", value: "set" }] }, hostProbes: probes, ...data } }));
  for (const start of [[A, B], []]) {
    for (const [at, typed, action] of [[0, { value: joined(D) }, "host-env-set"], [1, {}, "host-env-unset"]]) {
      const m = machine(...start);
      const stale = sends(card(m.world), at, typed);
      assert.deepEqual([stale.action, stale.body.seen], [action, joined(...start)], "none is said too");
      await m.press(sends(m.page(), start.length * 2, C));
      const got = await m.press(stale);
      assert.deepEqual([got.status, m.world.value], [409, joined(...start, C)]);
      assert.match(got.refusal, /: slow-pages added\. Nothing was changed/);
      assert.equal((await m.press(sends(card(m.world), at, typed))).refusal, undefined, "read again, it is made");
    }
  }
  // Where the page cannot say what it was drawn from it has no form, and says why; a viewer reads neither.
  const m = machine(A);
  for (const [probes, words] of [[undefined, /could not be read just now/], [{ host: "mini2", state: "read", probes: [A] }, /could not be read just now/], [{ host: "mini1", ...ownProbes({ PI_HEALTH_PROBES: "error-rate:probes/x.sh" }) }, /The worker refuses the value it holds now: .*ABSOLUTE path.*Change it whole on the machine/]]) {
    const page = card(m.world, {}, probes ?? null);
    assert.ok(!page.includes("<form"), page);
    assert.match(page, words);
  }
  assert.ok(!card(m.world, { role: "viewer" }).includes("/srv/"));
  // Another machine's: with the ones it answered, and none before it did.
  const other = (machineSettings) => card(m.world, { query: { change: "PI_HEALTH_PROBES", host: "mini2" } }, null, { machineSettings });
  assert.match(other({ at: 1, shown: { overlay: {}, env: { PI_HEALTH_PROBES: joined(A) }, set: [], unread: [], pending: [] } }), new RegExp(`name="seen"[^>]*value="${joined(A)}"`));
  for (const got of [null, { at: 1, shown: { overlay: {}, env: {}, set: [], unread: ["PI_HEALTH_PROBES"], pending: [] } }]) {
    const page = other(got);
    assert.ok(!page.includes("<form"), page);
    assert.match(page, /What mini2 has now is not read yet/);
  }
  let asked = 0;
  const deps = { now: () => 1_800_000_000_000, env: {}, fleet: { snapshot: async () => ({}), healthProbes: async () => { asked += 1; return { host: "mini1", state: "read", probes: [A] }; } } };
  assert.deepEqual((await loadPageData("settings-defaults", {}, deps, { role: "operator" })).hostProbes?.probes, [A]);
  for (const role of ["viewer", "agent"]) assert.equal((await loadPageData("settings-defaults", {}, deps, { role })).hostProbes, undefined);
  assert.equal(asked, 1);
});
