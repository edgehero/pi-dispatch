// Issue #1362 (DES-AGENT-LIMITS): what agents may do is a person's setting in the machine's own `.env`. It counts at once, and no
// agent, tool or token can change it.
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { actionAgentPolicy, authorizeTransition } from "../src/action-policy.mjs";
import { AGENT_LIMIT_KEYS, makeAgentLimits, paidStartEnvironment } from "../src/agent-starts.mjs";
import { ACTIONS } from "../src/console/actions.mjs";
import { POINTER_ENV_ALLOWLIST } from "../src/deployment-pointer.mjs";
import { TOOL_ACTIONS } from "../src/tool-actions.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const NONE = { PI_DISPATCH_RUN_ROOTS: undefined, PI_DISPATCH_RUN_PER_HOUR: undefined, PI_DISPATCH_AGENT_WRITES: undefined };
const deployment = (text) => { const dir = tempDir("pd-agent-limits-"); const write = (now) => writeFileSync(join(dir, ".env"), now, { mode: 0o600 }); write(text); return { dir, write }; };

test("a person's change counts at the next call, on and off, without a restart", () => {
  const d = deployment("");
  const limits = makeAgentLimits({ env: {}, dir: () => d.dir });
  assert.deepEqual({ ...limits() }, NONE);
  d.write("PI_DISPATCH_RUN_ROOTS=/srv/work\nPI_DISPATCH_RUN_PER_HOUR=6\nPI_DISPATCH_AGENT_WRITES=1\n");
  assert.deepEqual({ ...limits() }, { PI_DISPATCH_RUN_ROOTS: "/srv/work", PI_DISPATCH_RUN_PER_HOUR: "6", PI_DISPATCH_AGENT_WRITES: "1" });
  assert.equal(paidStartEnvironment({}, limits()).env.PI_DISPATCH_RUN_ROOTS, "/srv/work");
  d.write("PI_DISPATCH_RUN_PER_HOUR=2\n");
  assert.deepEqual({ ...limits() }, { ...NONE, PI_DISPATCH_RUN_PER_HOUR: "2" });
  assert.match(paidStartEnvironment({}, limits()).refusal, /require explicit/);
});

test("a console started from that file holds copies, which do not outlive the change; of two that differ the narrower holds", () => {
  const d = deployment("PI_DISPATCH_AGENT_WRITES=1\nPI_DISPATCH_RUN_ROOTS=/srv/work\n");
  const limits = makeAgentLimits({ env: { PI_DISPATCH_AGENT_WRITES: "1", PI_DISPATCH_RUN_ROOTS: "/srv/other" }, dir: () => d.dir });
  d.write("PI_DISPATCH_RUN_ROOTS=/srv/new\n");
  assert.deepEqual({ ...limits() }, NONE, "no folder is in both");
  d.write("PI_DISPATCH_RUN_ROOTS=/srv/new\n");
  const given = (env) => ({ ...makeAgentLimits({ env, dir: () => d.dir })() });
  assert.equal(given({ PI_DISPATCH_RUN_ROOTS: `/srv/new/site${delimiter}/srv/old` }).PI_DISPATCH_RUN_ROOTS, "/srv/new/site");
  d.write("PI_DISPATCH_RUN_PER_HOUR=1\nPI_DISPATCH_AGENT_WRITES=0\n");
  assert.deepEqual(given({ PI_DISPATCH_RUN_PER_HOUR: "10", PI_DISPATCH_AGENT_WRITES: "1", PI_DISPATCH_RUN_ROOTS: "/srv/own" }), { PI_DISPATCH_RUN_PER_HOUR: "1", PI_DISPATCH_AGENT_WRITES: "0", PI_DISPATCH_RUN_ROOTS: "/srv/own" }, "what the file does not name is the process's own");
  d.write("PI_DISPATCH_AGENT_WRITES=1\nPI_DISPATCH_RUN_PER_HOUR=9\n");
  assert.deepEqual(given({ PI_DISPATCH_AGENT_WRITES: "0", PI_DISPATCH_RUN_PER_HOUR: "2" }), { ...NONE, PI_DISPATCH_AGENT_WRITES: "0", PI_DISPATCH_RUN_PER_HOUR: "2" });
});

test("a file somebody else can write grants nothing, no deployment grants nothing, and the pointer carries none of them", { skip: process.platform === "win32" }, () => {
  const d = deployment("PI_DISPATCH_AGENT_WRITES=1\n");
  const limits = makeAgentLimits({ env: {}, dir: () => d.dir });
  assert.equal(limits().PI_DISPATCH_AGENT_WRITES, "1");
  chmodSync(join(d.dir, ".env"), 0o666);
  assert.deepEqual({ ...limits() }, NONE);
  assert.deepEqual({ ...makeAgentLimits({ env: {} })() }, NONE);
  for (const key of AGENT_LIMIT_KEYS) assert.ok(!POINTER_ENV_ALLOWLIST.includes(key), key);
});

test("no agent changes a setting of a machine: every such action is a person's, for each tool, for an agent's token and for the Assistant", () => {
  const machine = ACTIONS.filter((a) => /^(?:host-|setup-|env-)/.test(a.name)).map((a) => a.name);
  assert.ok(machine.includes("host-env-set") && machine.includes("host-env-unset"), machine.join(" "));
  const tools = new Set(Object.values(TOOL_ACTIONS));
  for (const name of machine) {
    assert.equal(tools.has(name), false, `${name} has no tool`);
    if (!/env/.test(name)) continue;
    assert.equal(actionAgentPolicy(name).mode, "person", name);
    for (const ask of [{ actor: { role: "agent" }, surface: "api" }, { actor: { role: "agent" }, surface: "tool", granted: true }, { actor: { role: "operator" }, surface: "tool", interactive: true }]) assert.equal(authorizeTransition({ action: name, transition: {}, ...ask }).ok, false, `${name} ${JSON.stringify(ask)}`);
  }
});

test("where the file was there and could not be trusted at the start, what the process was given is not held once the file names it no more", { skip: process.platform === "win32" }, () => {
  const d = deployment("PI_DISPATCH_AGENT_WRITES=1\n");
  chmodSync(join(d.dir, ".env"), 0o666);
  const limits = makeAgentLimits({ env: { PI_DISPATCH_AGENT_WRITES: "1", PI_DISPATCH_RUN_PER_HOUR: "4" }, dir: () => d.dir });
  chmodSync(join(d.dir, ".env"), 0o600);
  assert.equal(limits().PI_DISPATCH_AGENT_WRITES, "1", "the file still says so");
  d.write("PI_DISPATCH_RUN_PER_HOUR=2\n");
  chmodSync(join(d.dir, ".env"), 0o600);
  assert.deepEqual({ ...limits() }, { ...NONE, PI_DISPATCH_RUN_PER_HOUR: "2" }, "a person took it out");
  // No number means 3 an hour to pi's own tool, so one below that is never lost.
  d.write("PI_DISPATCH_RUN_ROOTS=/srv/work\n");
  chmodSync(join(d.dir, ".env"), 0o666);
  const off = makeAgentLimits({ env: { PI_DISPATCH_RUN_PER_HOUR: "0" }, dir: () => d.dir });
  chmodSync(join(d.dir, ".env"), 0o600);
  assert.equal(off().PI_DISPATCH_RUN_PER_HOUR, "0");
});
