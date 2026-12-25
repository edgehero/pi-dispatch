/** A machine's health probes on its page (issue #1316, the WorkHost card's `p-who-probes`): who sees what, the forms, and what is refused before a Confirm. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHealthProbes } from "@edgehero/pi-dispatch/health-profiles";
import { ownProbes } from "../src/health-view.mjs";
import { HOST_SETTING_ACTIONS } from "../src/console/host-settings.mjs";
import { HOST_PROBE_WORDS, hostProbes, probeNamesOf } from "../src/console/panels/host-probes.mjs";
import { createFleetReader } from "../src/read-model.mjs";
import { loadPageData } from "../src/console/pages.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";

const A = { name: "error-rate", path: "/srv/probes/error-rate.sh" };
const B = { name: "coverage", path: "/srv/probes/coverage.sh" };
const view = (over = {}, data = {}) => ({ role: "operator", readOnly: false, query: { name: "mini1" }, data: { snapshot: { doctorSelf: "mini1", hostBudgets: [] }, host: { name: "mini1", caps: ["b:local", "h:error-rate"], capsSeen: true }, setupGranted: true, hostProbes: { host: "mini1", state: "read", probes: [A, B] }, ...data }, ...over });
const draw = (...a) => String(hostProbes(view(...a))).replaceAll("&#39;", "'");
const formsOf = (page) => [...page.matchAll(/<form class="act" data-action="([a-z-]+)".*?<\/form>/gs)].map((m) => ({ action: m[1], fields: Object.fromEntries([...m[0].matchAll(/<input[^>]*name="([a-z]+)"[^>]*?(?: value="([^"]*)")?[^>]*>/g)].map((f) => [f[1], f[2] ?? ""])) }));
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
  assert.match(CONSOLE_SCRIPT, /if \(structured === "probe"\) return \{ host: out\.host, key: out\.key, value: /);
});

test("what its worker has not read yet, or still has, is said beside each", () => {
  const page = draw({}, { host: { name: "mini1", caps: ["h:error-rate", "h:old"], capsSeen: true } });
  assert.equal(page.split(HOST_PROBE_WORDS.waits).length - 1, 1);
  assert.match(page, /old<\/p>.*?not declared any more/s);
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
