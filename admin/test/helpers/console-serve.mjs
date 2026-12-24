/**
 * The real console over real HTTP (issue #1360): `pi-dispatch-console serve` as a child process on a deployment of the test's
 * own, signed in once for each role. A page is asked and an action previewed and confirmed as a browser does it.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./temp-dir.mjs";

const CLI = fileURLToPath(new URL("../../src/console/cli.mjs", import.meta.url));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** What a child inherits: its path, a home of its own and the test's own guard on what may be dialled. */
const childEnv = (home) => ({ PATH: process.env.PATH, HOME: home, PI_DISPATCH_DEPLOYMENT_FILE: join(home, "no-pointer.json"), ...Object.fromEntries(["NODE_OPTIONS", "DIAL_GUARD_OWN", "DIAL_GUARD_LOG"].filter((name) => process.env[name] !== undefined).map((name) => [name, process.env[name]])) });

/** A deployment on `store` (a Valkey URL), its `.env` lines after the ones every one has. */
export function deploymentOn(store, { env = [], triggers = [], version = 24, prefix = "console-serve-" } = {}) {
  const dir = tempDir(prefix);
  const logsDir = join(dir, "logs");
  const triggersPath = join(dir, "triggers.json");
  mkdirSync(logsDir);
  writeFileSync(join(dir, ".env"), `${[`VALKEY_URL=${store}`, "PI_WORKER_NAME=mini1", `PI_LOGS_DIR=${logsDir}`, "PI_CONSOLE_LISTEN=127.0.0.1:0", ...env].join("\n")}\n`);
  chmodSync(join(dir, ".env"), 0o600);
  const writeTriggers = (entries) => writeFileSync(triggersPath, JSON.stringify({ version, triggers: entries }));
  writeTriggers(triggers);
  return { dir, logsDir, triggersPath, writeTriggers, env: { ...childEnv(dir), VALKEY_URL: String(store) } };
}

const run = (args, env) => new Promise((resolve) => {
  const child = spawn(process.execPath, [CLI, ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  for (const s of [child.stdout, child.stderr]) s.on("data", (c) => (out += c));
  child.on("exit", (code) => resolve({ code, out }));
});

/** The console of `dep` with a session for each role: `ask` one request, `page` a run's page, `preview` and `confirm` an action. */
export async function servedConsole(dep) {
  const tokens = {};
  for (const role of ["operator", "viewer", "agent"]) {
    const made = await run(["token", "add", "--name", `the-${role}`, "--role", role, "--deployment", dep.dir], dep.env);
    assert.equal(made.code, 0, made.out);
    tokens[role] = made.out.split("\n").find((line) => line.startsWith("pdc_")).trim();
  }
  const child = spawn(process.execPath, [CLI, "serve", "--deployment", dep.dir], { env: dep.env, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  for (const s of [child.stdout, child.stderr]) s.on("data", (c) => (out += c));
  let port = null;
  for (let i = 0; port === null && i < 400; i += 1) {
    port = /pi-dispatch console on http:\/\/[^:]+:(\d+)\//.exec(out)?.[1] ?? null;
    if (port === null) await sleep(50);
  }
  const stop = async () => { const gone = new Promise((resolve) => child.on("exit", resolve)); child.kill("SIGKILL"); await gone; };
  if (port === null) { await stop(); assert.fail(`serve did not start: ${out}`); }
  const ask = (path, { cookie = null, method = "GET", body = null, headers = {} } = {}) => new Promise((resolve) => {
    const text = body === null ? null : JSON.stringify(body);
    const from = body === null ? {} : { origin: `http://127.0.0.1:${port}`, "sec-fetch-site": "same-origin", "content-type": "application/json", "content-length": Buffer.byteLength(text) };
    const req = request({ host: "127.0.0.1", port, method, path, headers: { host: `127.0.0.1:${port}`, ...from, ...(cookie && { cookie }), ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => { const whole = Buffer.concat(chunks).toString("utf8"); resolve({ status: res.statusCode, headers: res.headers, text: whole, get json() { return JSON.parse(whole); } }); });
    });
    req.on("error", () => resolve({ status: "gone", headers: {}, text: "" }));
    req.end(text);
  });
  const cookies = {};
  for (const [role, token] of Object.entries(tokens)) {
    const got = await ask("/login", { method: "POST", body: { token } });
    assert.equal(got.status, 200, `${role}: ${got.text}`);
    cookies[role] = got.headers["set-cookie"][0].split(";")[0];
  }
  const act = (step) => (name, body, over = {}) => ask(`/api/act/${name}/${step}`, { method: "POST", body, cookie: cookies.operator, ...over });
  return { ask, cookies, tokens, stop, out: () => out, page: async (id, role = "operator") => (await ask(`/run?id=${encodeURIComponent(id)}`, { cookie: cookies[role] })).text, preview: act("preview"), confirm: act("confirm") };
}
