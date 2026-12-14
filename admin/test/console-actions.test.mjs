import { SETUP_ACTION_NAMES } from "../src/setup-actions.mjs";
import { makeSandboxService, SANDBOX_END_TIMEOUT, SANDBOX_END_UNCONFIRMED } from "../src/sandbox-data.mjs";
import { restoreLines } from "../src/console/backup-words.mjs";
import { HEAD, ITEM, memoryAsks, sentOne, stopped } from "./helpers/follow-up-asks-fixture.mjs";
import { FOLLOW_ENTRY } from "./helpers/follow-up-goldens.mjs";
import { sandboxFixture } from "./helpers/sandbox-goldens.mjs";
import assert from "node:assert/strict";
import { actionAgentPolicy } from "../src/action-policy.mjs";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import * as nodeFs from "node:fs";
import { request } from "node:http";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { tempDir } from "./helpers/temp-dir.mjs";
import { freezingProxy } from "../../worker/test/helpers/freezing-proxy.mjs";
import { trippingProxy } from "./helpers/tripping-proxy.mjs";
import { executeToolAction } from "../src/tool-actions.mjs";
import { CONSOLE_STOPPING, makeWritesInFlight, STOPPED_UNCONFIRMED } from "../src/console/writes-in-flight.mjs";
import { PAGE_DEADLINE_MS, PAGE_VIEW_GRACE_MS } from "../src/console/page-deadline.mjs";
import { makeConsoleAudit, verifyConsoleAudit } from "@edgehero/pi-dispatch/console-audit";
import { makeRedisClient, parseConnection } from "@edgehero/pi-dispatch/connection";
import { DEFER_BUCKET_WORDS, DEFER_TIME_MAX_MS, DEFER_WHYS } from "@edgehero/pi-dispatch/defer-reasons";
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { roadmapId } from "@edgehero/pi-dispatch/roadmap-plan";
import { emptyListRoadmap, storedListOf } from "@edgehero/pi-dispatch/roadmap-lists";
import { LIST_PROJECT_EDITS_GO_OFF, LIST_PROJECT_EDITS_GO_ON, LIST_PROJECT_EDITS_OFF } from "../src/console/list-actions.mjs";
import { enqueueForgeJob, forgeDeliveryJobId, makeQueue } from "@edgehero/pi-dispatch/queue";
import { buildRecord, makeRecordWriter, sanitizeJobId } from "@edgehero/pi-dispatch/run-history";
import { closeInbox, markState, readInbox, registerLive } from "@edgehero/pi-dispatch/steer-inbox";
import { requestSandboxEnd } from "@edgehero/pi-dispatch/sandbox-sessions";
import { ENVELOPE_EXPECTED_LINES, PACKAGE_MOVED_SENTENCE, PACKAGE_NOT_TAKEN_SENTENCE, UPDATES_UNREAD_SENTENCE } from "../src/console/actions.mjs";
import { switchPartialWords, actionNamed, agentFailure, AGENT_QUEUES_SHORT, AGENT_QUEUES_SHORT_LASTING, agentShortWord, AGENT_REFUSED, AGENT_UNCONFIRMED, PAUSE_SNAPSHOT_TIMEOUT_MS, START_USED } from "../src/console/actions.mjs";
import { ACTIONS, SUPERSEDED_UNREAD_SENTENCE, supersededLeftOut, CONFIG_FIX_ACTIONS, atIndex, AUDIT_FAILED, BULK_MAX, CANCEL_TIMEOUT_SENTENCE, capturingAudit, confirmAction, DIFF_LINES_MAX, diffHtmlOf, dryRunFs, lineDiff, PREVIEW_AGAIN, previewAction, previewPaid, reserveText, queueErroredRefusal, queueUnreadRefusal, RESUME_WAITING_UNKNOWN, resumeManyUndo, SNAPSHOT_TIMEOUT_MS, SNAPSHOT_TIMEOUT_SENTENCE, SNAPSHOT_UNREAD_SENTENCE, SWITCH_ERRORED_LINE, SWITCH_QUEUES_NAMED, SWITCH_SILENT_LINE, SWITCH_SHORT_LINES, SWITCH_UNREAD_LINES, switchReadLine, textHtml, TRIGGER_FORM, UNDO_SENTENCES, VALKEY_UNREACHABLE, waitingLine, START_NOW_STILL_LINE, START_NOW_OLDER_LINE, COOLDOWN_CLEAR_LINE } from "../src/console/actions.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { makeConfirmTickets } from "../src/console/confirm.mjs";
import { CONFIRM_SLOT_ID, doneBannerHtml, PARTIAL_NOTE } from "../src/console/confirm-view.mjs";
import { html } from "../src/console/html.mjs";
import { fieldNamed, QUEUE_ERRORS_NAMED, queueErrorsLead, queueErrorsLine, queueErrorsOf, switchShortCause, switchShortNote, switchShortThen, UNNAMED_FIELD } from "../src/words.mjs";
import { answeredWith, discoveryRedis, keyedRedis, noAnswer, quietQueue, registryKeys } from "./helpers/fleet-reader-fakes.mjs";
import { FLASH_MAX_BYTES, makeSessionStore } from "../src/console/sessions.mjs";
import { makeLoginLimiter } from "../src/console/guards.mjs";
import { readJobsData } from "../src/console/job-data.mjs";
import { openRequest } from "./helpers/open-request.mjs";
import { fleetActive, fleetFailed, fleetHeld, fleetQueues, configTriggers, runSummary, runActionsPanel, runWorkspace } from "../src/console/panels.mjs";
import { createConsoleServer } from "../src/console/server.mjs";
// After the action table, which the host modules' own imports reach back into (issue #1293 PR 5).
import { makePrivateInputs } from "../src/private-inputs.mjs";
import { makeHostSecrets } from "../src/console/host-secrets.mjs";
import { LAN_LINE, makeGithubAppActions } from "../src/console/github-app-actions.mjs";
import * as RM from "../src/read-model.mjs";
import * as WP from "../src/write-plans.mjs";
import { FIX_STAGE_IN_PART, FIX_STAGE_UNCONFIRMED, SETTLE_IN_PART, SETTLE_NOTHING, UNDO_UNMARKED, causeOf, makeZeroTouchService } from "../src/zero-touch-data.mjs";
import { zeroTouchLog } from "../src/console/cli.mjs";
import { UNDO_ALREADY_WRITTEN } from "../src/zero-touch-actions.mjs";
import { makeAnswererService } from "../src/answerer-data.mjs";
import { makeQuestionGroupStore } from "@edgehero/pi-dispatch/question-groups";
import { makeTouchStore } from "@edgehero/pi-dispatch/touch-state";
import { makeTouchOutbox } from "@edgehero/pi-dispatch/touch-outbox";
import { zeroTouchView } from "../src/zero-touch-view.mjs";
import { makeZeroTouchFixStore } from "@edgehero/pi-dispatch/zero-touch-fixes";
import { createModelRoleActions, MODEL_ROLE_EDIT_FIELDS } from "../src/model-role-plans.mjs";
import { RESIDENT_ENTRY_FIELDS, createResidentEntryActions, defaultEgressOf, residentEntryDigestOf, residentProposalRefusal } from "../src/resident-plans.mjs";
import { STARTER_APPLY_FIELDS, STARTER_UNDO_FIELDS, createStarterActions } from "../src/starter-apply.mjs";
import { createTriggerEnvironmentActions } from "../src/trigger-environment-plans.mjs";
import { createMergeGrantModeActions } from "../src/merge-grant-mode.mjs";
import { createFileFormActions } from "../src/file-forms.mjs";
import { fileFormValueDigest } from "../src/file-form-fields.mjs";
import { triggersFileText } from "@edgehero/pi-dispatch/triggers-file";
import { triggerEntryDigest } from "../src/trigger-edit-core.mjs";

// The console's action table over HTTP (issue #642, REQ-OPERATOR-CONSOLE-ACTIONS): every action through its GENERATED
// route, preview then confirm, against the read model's real funnels and the tools' real planners. File actions run on
// a deployment in a temp directory; the BullMQ-backed ones on database 13 of VALKEY_TEST_URL, flushed before each test
// (the queue names are fixed, so a database of its own is the isolation). The auth pieces are small fakes; the tickets
// and the audit log are the real ones, and the audit chain is verified at the end.

const T0 = Date.UTC(2026, 9, 15, 12, 0, 0);
const sha256 = (s) => createHash("sha256").update(s).digest("hex");
const OP_TOKEN = `pdc_${"o".repeat(43)}`;
const VIEW_TOKEN = `pdc_${"v".repeat(43)}`;
const AGENT_TOKEN = `pdc_${"a".repeat(43)}`;
const FILE = {
  version: 1,
  generation: 0,
  tokens: [
    { name: "alice", role: "operator", sha256: sha256(OP_TOKEN), createdAt: "2026-10-01T00:00:00.000Z" },
    { name: "vic", role: "viewer", sha256: sha256(VIEW_TOKEN), createdAt: "2026-10-01T00:00:00.000Z" },
    { name: "automation", role: "agent", sha256: sha256(AGENT_TOKEN), createdAt: "2026-10-01T00:00:00.000Z" },
  ],
};
// The answer text the parked test types: it must reach the job and never an audit row, a log line or a session id.
const ANSWER = "use the staging db, answer-canary-7f3e";
// The message the steer test sends into a running job (issue #646): the same rule, it reaches the inbox and nothing else.
const STEER_TEXT = "stop and run the migrations first, steer-canary-2d9a";

const BASE = process.env.VALKEY_TEST_URL;
const URL13 = BASE
  ? (() => {
      const u = new URL(BASE);
      u.pathname = "/13";
      return u.toString();
    })()
  : null;
const live = { skip: URL13 ? false : "needs VALKEY_TEST_URL", timeout: 60_000 };

const seen = { logs: [], audit: [], bodies: [], previewed: new Set() };

/**
 * An arrow, ASCII or Unicode, as text or as the page's escape of it (issue #737): a bar's lines and a confirm's
 * words say a change or a mapping in words ("maxTurns: 30 to 40", "dev: /opt/d.sh"), never an arrow. The Unicode ranges
 * are the Arrows block, the dingbat arrows, Supplemental Arrows A and B and the arrows of Miscellaneous Symbols and Arrows.
 */
const ARROW_RE = /-(?:>|&gt;)|(?:<|&lt;)-|=(?:>|&gt;)|[\u2190-\u21ff\u2794-\u27bf\u27f0-\u27ff\u2900-\u297f\u2b00-\u2bff]/;

/**
 * The copy rules every preview answer a test here gets is held to, whatever the test asserts besides (issue #737): the
 * words it says (its `summary`, its `error`, and its bar outside the diff, which shows the file's own bytes and so is
 * not the console's words) hold no arrow, and the bar draws no empty list item (a blank planner line is a
 * paragraph break in the pi panel's dialog, never a bullet in a list). The action is counted, so the last test can
 * hold that every action's preview met these rules at least once.
 */
function heldToCopyRules(name, res) {
  let j;
  try {
    j = res.json();
  } catch {
    return;
  }
  seen.previewed.add(name);
  const bar = typeof j.html === "string" ? j.html.replace(/<div class="diff(?: diff--text)?">[^]*?<\/div><\/div>/g, "") : "";
  const said = [...(Array.isArray(j.summary) ? j.summary : []), String(j.error ?? ""), bar].map(String);
  if (Object.hasOwn(ARROW_PENDING, name) && res.status === 200) assert.ok(said.some((t) => ARROW_RE.test(t)), `${name} draws no arrow any more: take it out of ARROW_PENDING`);
  else for (const text of said) assert.doesNotMatch(text, ARROW_RE, `${name}: words, never an arrow: ${text}`);
  assert.doesNotMatch(bar, /<li>\s*<\/li>/, `${name}: no empty list item: ${bar}`);
}

/**
 * The actions whose bar still draws an arrow, and why, a ratchet that only shrinks (`write-plans.test.mjs` holds the
 * planner's twin): a preview of one must still show one, so the entry goes once it is fixed.
 */
const ARROW_PENDING = Object.freeze({});
const logsDirs = [];

let sessionCount = 0;
/**
 * The session store's surface as the server and the actions call it (issue #737 added `verdict`, `endedOf`,
 * `destroy(id, reason)` and the flash), on a Map. `flashes` records every `setFlash` in order, so a test can hold what a
 * write left for the session's next page; `setFlash` copies through JSON and refuses past `FLASH_MAX_BYTES`, as the
 * real store does.
 */
function fakeSessions() {
  const liveSessions = new Map();
  const flash = new Map();
  const flashes = [];
  return {
    flashes,
    create({ name, role, tokenHash }) {
      sessionCount += 1;
      const id = `s${String(sessionCount).padStart(42, "0")}`;
      liveSessions.set(id, { id, name, role, tokenHash });
      return { id };
    },
    get: (id) => (liveSessions.has(id) ? { ...liveSessions.get(id) } : null),
    peek: (id) => (liveSessions.has(id) ? { ...liveSessions.get(id) } : null),
    verdict: (id) => (liveSessions.has(id) ? { session: { ...liveSessions.get(id) } } : { ended: null }),
    endedOf: () => null,
    destroy: (id) => {
      flash.delete(id);
      return liveSessions.delete(id);
    },
    setFlash(id, change) {
      const text = JSON.stringify(change);
      if (!liveSessions.has(id) || Buffer.byteLength(text, "utf8") > FLASH_MAX_BYTES) return false;
      flashes.push({ id, change: JSON.parse(text) });
      flash.set(id, JSON.parse(text));
      return true;
    },
    takeFlash(id) {
      const f = flash.get(id) ?? null;
      flash.delete(id);
      return f;
    },
    streamAcquire: () => true,
    streamRelease() {},
  };
}
const fakeCookies = {
  sessionCookie: (id) => `pdc_session=${id}; HttpOnly; SameSite=Strict; Path=/`,
  clearSessionCookie: () => "pdc_session=; Max-Age=0",
  readSessionCookie: (header) => /(?:^|;\s*)pdc_session=([A-Za-z0-9_-]{43})/.exec(header ?? "")?.[1] ?? null,
  sessionDigest: (id) => sha256(id).slice(0, 12),
  // Issue #849: no device cookie in these tests; the remembered-device paths have their own (`console-remembered.test.mjs`).
  readDeviceCookie: () => null,
  readDeviceCookies: () => [],
};

/** A deployment's config files in a temp dir, and its paths as `resolvePaths` names them. */
function deployment(valkeyUrl = "redis://127.0.0.1:1/0") {
  const dir = tempDir("console-actions-");
  const paths = {
    triggersPath: join(dir, "triggers.json"),
    settingsFile: join(dir, "settings.json"),
    pauseWindowsPath: join(dir, "pause-windows.json"),
    scopedLimitsPath: join(dir, "scoped-limits.json"),
    projectsFile: join(dir, "projects.json"),
    envelopeFile: null,
    logsDir: join(dir, "logs"),
    valkeyUrl,
  };
  mkdirSync(paths.logsDir, { recursive: true });
  const json = (p, v) => writeFileSync(p, `${JSON.stringify(v, null, 2)}\n`);
  json(paths.triggersPath, { triggers: [{ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "triage", secrets: { TOKEN: "op://vault/secret-ref-canary" } } }] });
  json(paths.settingsFile, { maxTurns: 30, maxCostUsd: "2" });
  json(paths.pauseWindowsPath, { windows: [{ scope: "*", from: "01:00", to: "02:00" }] });
  json(paths.scopedLimitsPath, { version: 1, limits: [{ scope: "acme/web", day: 10 }] });
  json(paths.projectsFile, { version: 1, projects: [{ id: "web", members: ["github:acme/web"] }] });
  return { dir, paths };
}

const servers = [];
after(async () => {
  for (const s of servers) await new Promise((resolve) => s.close(resolve));
});

/** A running console over `paths` with the real tickets and audit log; `actionDeps` overrides go in `a`. */
async function start({ paths, a = {}, readOnly = false, hub = null, realSessions = false, fs = nodeFs, devices = null, writes = null, setupLogins = null } = {}) {
  const tokenFile = structuredClone(FILE);
  let t = T0;
  const now = () => t;
  const logsDir = paths.logsDir;
  logsDirs.push(logsDir);
  const real = makeConsoleAudit({ logsDir, now });
  const audit = {
    failNext: 0,
    // When a number: that many more appends land, then the next one fails (once); the Nth-append failure.
    failAfter: null,
    rows: [],
    append(row) {
      if (audit.failAfter !== null) {
        if (audit.failAfter === 0) {
          audit.failAfter = null;
          throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
        }
        audit.failAfter -= 1;
      }
      if (audit.failNext > 0) {
        audit.failNext -= 1;
        throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
      }
      const stored = real.append(row);
      audit.rows.push(stored);
      seen.audit.push(JSON.stringify(stored));
      return stored;
    },
  };
  const sessions = realSessions ? makeSessionStore({ now }) : fakeSessions();
  const server = createConsoleServer({
    config: { allowedHosts: [], readOnly, maxMs: 12 * 3600000, pauseWindowsPath: paths.pauseWindowsPath, dir: null },
    now,
    audit,
    sessions,
    cookies: fakeCookies,
    tickets: makeConfirmTickets({ now }),
    limiter: makeLoginLimiter({ now }),
    log: (line) => seen.logs.push(line),
    readTokens: () => ({ file: tokenFile }),
    findToken: (file, presented) => file.tokens.find((e) => e.sha256 === sha256(presented)) ?? null,
    consumeLoginCode: () => ({ refusal: "unknown" }),
    fs,
    writePauseWindows: RM.writePauseWindows,
    actionDeps: { rm: RM, plans: WP, paths, env: {}, urlShown: (u) => u.replace(/\/\/[^@]*@/, "//"), readJobsData, host: "console-test", ...a },
    pageDeps: { fleet: a.fleet ?? { snapshot: async () => ({}) } },
    hub,
    devices,
    writes,
    setupLogins,
  });
  servers.push(server);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const host = `127.0.0.1:${port}`;
  function send({ path, headers = {}, body = null }) {
    return new Promise((resolve, reject) => {
      const length = body !== null ? { "content-length": String(Buffer.byteLength(body)) } : {};
      const req = request({ host: "127.0.0.1", port, method: "POST", path, headers: { host, ...length, ...headers }, setHost: false }, (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          seen.bodies.push(text);
          resolve({ status: res.statusCode, text, json: () => JSON.parse(text) });
        });
      });
      req.on("error", reject);
      if (body !== null) req.write(body);
      req.end();
    });
  }
  const writeHeaders = (extra = {}) => ({ origin: `http://${host}`, "sec-fetch-site": "same-origin", "content-type": "application/json", ...extra });
  const post = (path, obj, extra = {}) => send({ path, headers: writeHeaders(extra), body: JSON.stringify(obj) });
  async function cookieFor(token = OP_TOKEN) {
    const res = await new Promise((resolve, reject) => {
      const body = JSON.stringify({ token });
      const req = request({ host: "127.0.0.1", port, method: "POST", path: "/login", headers: { host, ...writeHeaders(), "content-length": String(Buffer.byteLength(body)) }, setHost: false }, resolve);
      req.on("error", reject);
      req.end(body);
    });
    res.resume();
    return res.headers["set-cookie"][0].split(";")[0];
  }
  const op = await cookieFor(OP_TOKEN);
  const act = async (name, body, cookie = op) => {
    const preview = await post(`/api/act/${name}/preview`, body, { cookie });
    heldToCopyRules(name, preview);
    return preview;
  };
  const confirm = (name, ticket, cookie = op) => post(`/api/act/${name}/confirm`, { ticket }, { cookie });
  /** Preview then confirm; asserts the preview issued a ticket. */
  async function both(name, body) {
    const p = await act(name, body);
    assert.equal(p.status, 200, `${name} preview: ${p.text}`);
    const pj = p.json();
    assert.equal(typeof pj.ticket, "string", `${name} preview issued a ticket: ${p.text}`);
    const c = await confirm(name, pj.ticket);
    return { preview: pj, confirm: c };
  }
  return { server, audit, sessions, tokenFile, post, op, cookieFor, act, confirm, both, advance: (ms) => (t += ms), writeHeaders, send };
}

const read = (p) => readFileSync(p, "utf8");
const lastWrite = (c) => c.audit.rows.filter((r) => r.action === "write").at(-1);
/** A sentence as the page's markup escapes it (the console's own `html`). */
const esc = (s) => String(html`${s}`);
/** Check the policy disclosure separately, then retain the confirm bar's exact shape assertions. */
function confirmHtml(preview) {
  assert.ok(["unattended", "confirm", "chat-card", "person"].includes(preview.agent?.mode));
  const titles = { unattended: "Agent may act alone", confirm: "Person confirms for an agent", "chat-card": "Person only, or on the fleet chat's card", person: "Person only" };
  const prefix = `<p class="agent-policy"><b>${titles[preview.agent.mode]}:</b> ${esc(preview.agent.reason)}</p>`;
  assert.ok(preview.html.startsWith(prefix), "the displayed policy and reason are exactly the evaluated transition");
  return preview.html.slice(prefix.length);
}


// ---- the table -------------------------------------------------------------------------------------------------------

test("the action table: unique names, the audit kind charset, two generated routes each, and the job-actions bound", async () => {
  const names = ACTIONS.map((a) => a.name);
  assert.equal(new Set(names).size, names.length);
  for (const a of ACTIONS) {
    assert.match(a.name, /^[a-z0-9-]{1,40}$/);
    assert.match(a.kind, /^[a-z0-9-]{1,40}$/, `${a.name}: kind fits INT-CONSOLE-AUDIT-LOG's charset`);
    assert.equal(typeof a.preview, "function");
    assert.equal(typeof a.apply, "function");
  }
  // The kinds the contract names, held to the table so a spec and the code cannot drift apart.
  assert.deepEqual(Object.fromEntries(ACTIONS.map((a) => [a.name, a.kind])), {
    ...Object.fromEntries(SETUP_ACTION_NAMES.map(name => [name, name])),
    "sandbox-prepare": "sandbox-prepare", "sandbox-pin": "sandbox-pin", "sandbox-end": "sandbox-end", "sandbox-host-set": "sandbox-host-set",
    "device-remove": "device-remove", "sessions-end-all": "sessions-end-all",
    "host-doctor": "host-doctor", "host-restart": "host-restart", "receiver-restart": "receiver-restart", "egress-start": "egress-start", "host-leftover-remove": "host-leftover-remove", "host-import-pi": "host-import-pi", "host-upgrade": "host-upgrade", "host-pi-update": "host-pi-update", "host-canary": "host-canary", "host-backup": "host-backup", "host-restore": "host-restore",
    "host-env-set": "host-env-set", "host-env-unset": "host-env-unset", "host-setting-set": "host-setting-set", "host-setting-unset": "host-setting-unset", "console-restart": "console-restart",
    "host-secret-add": "host-secret-add", "host-secret-replace": "host-secret-replace", "host-webhook-secret": "host-webhook-secret", "project-bundle-set": "project-bundle-set", "project-bundle-unset": "project-bundle-unset",
    "host-auth-login": "host-auth-login", "host-auth-logout": "host-auth-logout", "host-auth-usage": "host-auth-usage", "host-auth-trial": "host-auth-trial",
    "github-app-create": "github-app-create", "github-app-callback": "github-app-callback", "github-app-write": "github-app-write", "github-app-installation": "github-app-installation", "github-app-share": "github-app-share", "github-app-end": "github-app-end",
    "cancel-active": "cancel-active",
    "run-enqueue": "run-enqueue",
    "standing-answer-add": "standing-answer-add", "answer-draft-drop": "answer-draft-drop",
    "model-role-edit": "model-role-edit",
    "resident-add": "resident-add", "resident-edit": "resident-edit", "resident-delete": "resident-delete", "fleet-chat-declare": "fleet-chat-declare",
    "starter-apply": "starter-apply", "starter-undo": "starter-undo",
    "trigger-environment-edit": "trigger-edit",
    "merge-grant-on": "merge-grant-on", "merge-grant-shadow": "merge-grant-shadow",
    "trigger-run-set": "trigger-run-set", "trigger-arm": "trigger-arm", "watch-rule-set": "watch-rule-set", "watch-source-set": "watch-source-set", "answer-rule-set": "answer-rule-set", "envelope-rebase": "envelope-rebase",
    // Issue #1309: a trigger's follow-ups and a project's opt-out, each audited as the edit of its file it is.
    "trigger-follow-up": "trigger-edit", "project-follow-ups": "project-edit",
    // What a person does about a task whose follow-ups stopped, each audited under its own name.
    "follow-up-again": "follow-up-again", "follow-up-stop": "follow-up-stop", "follow-up-resume": "follow-up-resume",
    "merge-gate-stop": "merge-gate-stop", "merge-gate-resume": "merge-gate-resume",
    "roadmap-update-now": "roadmap-update-now", "roadmap-move": "roadmap-move", "roadmap-add": "roadmap-add", "roadmap-make": "roadmap-make", "roadmap-pin": "roadmap-pin", "roadmap-unpin": "roadmap-unpin", "roadmap-apply": "roadmap-apply", "roadmap-dismiss": "roadmap-dismiss", "roadmap-view": "roadmap-view", "roadmap-drive-on": "roadmap-drive-on", "roadmap-drive-off": "roadmap-drive-off", "roadmap-drive-stop": "roadmap-drive-stop", "roadmap-drive-resume": "roadmap-drive-resume", "roadmap-settings": "roadmap-settings",
    "list-add": "list-add", "list-edit": "list-edit", "list-delete": "list-delete", "list-move": "list-move", "list-pin": "list-pin", "list-unpin": "list-unpin",
    "cancel-held": "cancel-held",
    "cancel-all-held": "held-cancel-all",
    "cancel-queued": "cancel-queued",
    "start-now": "start-now",
    "cooldown-clear": "cooldown-clear",
    "retry-failed": "failed-retry",
    "remove-failed": "failed-remove",
    "retry-all-failed": "failed-retry-all",
    "remove-all-failed": "failed-remove-all",
    "run-fork": "run-fork",
    "trigger-fire": "trigger-fire",
    rerun: "run-rerun",
    "parked-answer": "parked-answer",
    "question-answer": "question-answer",
    "question-withdraw": "question-withdraw",
    "approval-end": "approval-end",
    "answer-withdraw": "answer-withdraw",
    steer: "steer",
    "steer-withdraw": "steer-withdraw",
    "fleet-pause": "fleet-pause",
    "fleet-resume": "fleet-resume", "fleet-resume-deployment": "fleet-resume-deployment",
    "queue-pause": "queue-pause",
    "queue-resume": "queue-resume",
    "resident-pause": "resident-pause",
    "artifact-pin": "artifact-pin", "artifact-unpin": "artifact-unpin",
    "model-pool-check": "model-pool-check",
    "dispatcher-pause": "dispatcher-pause", "dispatcher-resume": "dispatcher-resume",
    "workflow-pause": "workflow-pause", "workflow-resume": "workflow-resume", "workflow-cancel": "workflow-cancel",
    "resident-resume": "resident-resume",
    "resident-restart": "resident-restart",
    "resident-message": "resident-message", "resident-message-withdraw": "resident-message-withdraw",
    "pause-windows": "pause-windows-set",
    "trigger-add": "trigger-add",
    "trigger-edit": "trigger-edit",
    "trigger-delete": "trigger-delete",
    "setting-set": "setting-set",
    "setting-unset": "setting-unset",
    "secret-profile-add": "secret-profile-add",
    "secret-profile-remove": "secret-profile-remove",
    "secret-bundle-add": "secret-bundle-add",
    "secret-bundle-remove": "secret-bundle-remove",
    "pause-window-add": "pause-window-add",
    "pause-window-edit": "pause-window-edit",
    "pause-window-delete": "pause-window-delete",
    "limit-add": "limit-add",
    "limit-edit": "limit-edit",
    "limit-delete": "limit-delete",
    "project-add": "project-add",
    "project-edit": "project-edit",
    "project-delete": "project-delete",
    "envelope-set": "envelope-set",
    "priorities-set": "priorities-set",
    "allocation-revert": "allocation-revert",
    "zero-touch-group": "zero-touch-group", "zero-touch-name": "zero-touch-name", "zero-touch-instruction": "zero-touch-instruction", "zero-touch-undo": "zero-touch-undo", "zero-touch-settle": "zero-touch-settle",
    "board-freeze": "board-freeze", "board-unfreeze": "board-unfreeze", "board-clear": "board-clear", "board-revert": "board-revert", "board-adopt": "board-adopt",
    "package-canary": "package-canary", "package-adopt": "package-adopt", "package-undo": "package-undo",
  });
  assert.deepEqual(ACTIONS.filter((a) => a.paid).map((a) => a.name).sort(), ["fleet-resume", "fleet-resume-deployment", "follow-up-again", "follow-up-resume", "host-canary", "model-pool-check", "package-canary", "parked-answer", "project-delete", "project-edit", "project-follow-ups", "question-answer", "queue-resume", "rerun", "resident-message", "resident-restart", "resident-resume", "retry-all-failed", "retry-failed", "roadmap-update-now", "run-enqueue", "run-fork", "start-now", "steer", "trigger-environment-edit", "trigger-fire", "trigger-follow-up", "trigger-run-set", "zero-touch-group"]);
  assert.deepEqual(ACTIONS.filter((a) => a.bulk).map((a) => a.name).sort(), ["cancel-all-held", "remove-all-failed", "retry-all-failed"]);
  assert.equal(BULK_MAX, RM.BULK_MAX, "the console's bulk bound is job-actions' own");
});

// Issue #737: every write carries the rules its bar and its banner read. Iterated over ACTIONS, so a new action that
// lacks one fails here before any page offers it.
test("every action has frozen fields, a danger flag never beside paid, and its undo, inverse and confirm label", () => {
  const pause = ["scope", "from", "to", "tz", "days", "dateFrom", "dateTo"];
  const FIELDS = {
    "run-enqueue": ["folder", "flow", "task"], "standing-answer-add": ["title", "text", "projects", "repo", "runId"], "answer-draft-drop": ["runId", "draftRunId", "digest"],
    "model-role-edit": [...MODEL_ROLE_EDIT_FIELDS],
    "resident-add": [...RESIDENT_ENTRY_FIELDS], "resident-edit": [...RESIDENT_ENTRY_FIELDS], "resident-delete": [...RESIDENT_ENTRY_FIELDS], "fleet-chat-declare": [...RESIDENT_ENTRY_FIELDS],
    "starter-apply": [...STARTER_APPLY_FIELDS], "starter-undo": [...STARTER_UNDO_FIELDS],
    "trigger-environment-edit": ["index", "pageDigest", "flow", "provider", "model", "maxCostUsd", "maxSubscriptionUsd", "models", "fallbackModels", "modelSelection", "mcp", "packages", "excludeTools", "excludeExtensions", "excludeExtensionTools", "keyOrder"],
    "sandbox-prepare": ["repo", "index", "ref", "host", "pin"], "sandbox-pin": ["host", "id"], "sandbox-end": ["host", "id", "nonce", "containerId"], "device-remove": ["id"], "sessions-end-all": [], "sandbox-host-set": ["host", "target", "deployment", "nodePath", "cliPath", "shell"],
    "host-doctor": ["host"], "host-restart": ["host", "mode", "deadlineMin"], "receiver-restart": ["host"], "egress-start": ["host"], "host-leftover-remove": ["host", "name", "all"], "host-import-pi": ["host"], "host-upgrade": ["host", "version", "undo"], "host-pi-update": ["host"], "host-canary": ["host", "role", "model", "flow", "count", "capUsd"], "host-backup": ["host", "jobs", "sessions"], "host-restore": ["host", "backup", "jobs"],
    "host-env-set": ["host", "key", "value", "restart"], "host-env-unset": ["host", "key", "restart"], "host-setting-set": ["host", "key", "value"], "host-setting-unset": ["host", "key"], "console-restart": [],
    "host-secret-add": ["host", "key", "value", "restart"], "host-secret-replace": ["host", "key", "value", "restart"], "host-webhook-secret": ["host", "key", "mode"], "project-bundle-set": ["project", "bundle", "profile", "ref", "forkReviews"], "project-bundle-unset": ["project"],
    "host-auth-login": ["host", "connection"], "host-auth-logout": ["host", "connection"], "host-auth-usage": ["host", "connection"], "host-auth-trial": ["host", "connection"],
    "github-app-create": ["shape", "webhookUrl", "org", "name"], "github-app-callback": ["id", "address"], "github-app-write": ["id"], "github-app-installation": ["id", "installation"], "github-app-share": ["id", "host"], "github-app-end": ["id"],
    "cancel-active": ["jobId"], "cancel-held": ["jobId"], "cancel-all-held": [], "cancel-queued": ["jobId", "queue"], "start-now": ["jobId", "queue"], "cooldown-clear": ["model"],
    "retry-failed": ["jobId", "queue"], "remove-failed": ["jobId", "queue"], "retry-all-failed": ["queue", "repo"], "remove-all-failed": ["queue", "repo"],
    "run-fork": ["jobId", "entry", "position", "point", "provider", "model", "thinking", "message"],
    "trigger-fire": ["index", "after"],
    "package-canary": ["index", "name", "version"], "package-adopt": ["name", "version"], "package-undo": ["name"],
    rerun: ["jobId", "after"], "parked-answer": ["jobId", "text", "decision", "choice", "draftRunId", "draftDigest"], steer: ["jobId", "mode", "text"], "steer-withdraw": ["jobId", "id"],
    "question-answer": ["questionId", "generation", "text", "decision", "choice"], "question-withdraw": ["questionId", "generation"], "approval-end": ["requestId"], "answer-withdraw": ["jobId", "queue"],
    "fleet-pause": [], "fleet-resume": [], "fleet-resume-deployment": [], "queue-pause": ["queue"], "queue-resume": ["queue"],
    "resident-pause": ["name"], "resident-resume": ["name"], "resident-restart": ["name"], "resident-message": ["name", "text"], "resident-message-withdraw": ["name", "id"],
    "artifact-pin": ["id", "resident", "name", "host"], "artifact-unpin": ["pin"],
    "model-pool-check": ["index", "capUsd"],
    "dispatcher-pause": ["id"], "dispatcher-resume": ["id"],
    "merge-grant-on": ["index", "pageDigest"], "merge-grant-shadow": ["index", "pageDigest"],
    "trigger-run-set": ["index", "pageDigest", "key", "value", "keyOrder"], "trigger-arm": ["index", "pageDigest", "disarmed"], "watch-rule-set": ["id", "rule", "at", "expectedDigest"], "watch-source-set": ["id", "source", "expectedDigest"], "answer-rule-set": ["id", "rule", "at", "expectedDigest"], "envelope-rebase": ["to"],
    "trigger-follow-up": ["index", "pageDigest", "mode", "form", "checks", "conflict", "maxTries", "maxCostUsd", "maxItemUsd", "followUp", "keyOrder"], "project-follow-ups": ["project", "on"], "follow-up-again": ["item"], "follow-up-stop": ["item"], "follow-up-resume": ["item"],
    "workflow-pause": ["id", "wf"], "workflow-resume": ["id", "wf"], "workflow-cancel": ["id", "wf"],
    "merge-gate-stop": [], "merge-gate-resume": [],
    "roadmap-update-now": ["project"], "roadmap-move": ["project", "ref", "refs", "lane", "position", "above", "below", "places"], "roadmap-add": ["project", "item", "repository", "lane", "position", "above", "below"], "roadmap-make": ["project", "repository", "title", "body", "lane", "position"], "roadmap-pin": ["project", "ref"], "roadmap-unpin": ["project", "ref"], "roadmap-apply": ["project", "request"], "roadmap-dismiss": ["project", "request"], "roadmap-view": ["project", "view"], "roadmap-drive-on": ["project"], "roadmap-drive-off": ["project"], "roadmap-drive-stop": ["project"], "roadmap-drive-resume": ["project"],
    "roadmap-settings": ["project", "mode", "goals", "clearGoals", "nowLimit", "movesPerUpdate", "hour", "alone", "aloneSet", "alone-reorder", "alone-next-later", "alone-add-later"],
    "list-add": ["id", "name", "projects", "goals", "nowLimit", "projectEdits"], "list-edit": ["id", "name", "projects", "goals", "nowLimit", "projectEdits"], "list-delete": ["id"], "list-move": ["list", "ref", "refs", "lane", "position", "above", "below", "places"], "list-pin": ["list", "ref"], "list-unpin": ["list", "ref"],
    "pause-windows": ["windows"], "trigger-add": ["trigger"], "trigger-edit": ["index", "flow", "backend", "provider", "model", "maxTurns", "progress", "statusComment", "recover", "steer"], "trigger-delete": ["index"],
    "setting-set": ["key", "value"], "setting-unset": ["key"],
    "secret-profile-add": ["name", "path"], "secret-profile-remove": ["name"], "secret-bundle-add": ["name", "path", "format"], "secret-bundle-remove": ["name"],
    "pause-window-add": pause, "pause-window-edit": ["index", ...pause], "pause-window-delete": ["index"],
    "limit-add": ["limit"], "limit-edit": ["index", "limit"], "limit-delete": ["index"],
    "project-add": ["id", "name", "members"], "project-edit": ["id", "name", "members"], "project-delete": ["id"],
    "envelope-set": ["envelope"], "priorities-set": ["projects", "validDays"], "allocation-revert": ["index"],
    "zero-touch-group": ["runId"], "zero-touch-name": ["groupId", "name"], "zero-touch-instruction": ["runId", "groupId", "index", "sentence"], "zero-touch-undo": ["fixId"], "zero-touch-settle": [],
    "board-freeze": ["rule", "expectedVersion"], "board-unfreeze": ["rule", "expectedVersion"], "board-clear": ["rule", "expectedVersion"], "board-revert": ["rule", "expectedVersion", "version"], "board-adopt": ["rule", "expectedVersion", "proposalId"],
  };
  Object.assign(FIELDS, Object.fromEntries(SETUP_ACTION_NAMES.map(name => [name, name.startsWith("setup-provider-key") ? ["provider", "value"] : name === "setup-viewer-add" ? ["name"] : name === "setup-viewer-revoke" ? ["name", "identity"] : []])));
  // Issue #1265: the six steps of the GitHub App's setup, beside PR 6b's sign-in actions, PR 8's upgrade, and PR 6c's Update pi and Run canary;
  // issue #1322 (#1293 PR 11): Back up now and Restore; issue #1357: End this request, and an answer taken back.
  // Issue #1309: a trigger's follow-ups and a project's opt-out of them; and one more of them, no more, or again, for one task.
  assert.equal(ACTIONS.length, 156 + SETUP_ACTION_NAMES.length);
  for (const name of CONFIG_FIX_ACTIONS) FIELDS[name].push("becauseRun");
  assert.deepEqual(Object.keys(FIELDS).sort(), ACTIONS.map((a) => a.name).sort());
  for (const a of ACTIONS) {
    assert.ok(Object.isFrozen(a.fields) && a.fields.every((f) => typeof f === "string"), `${a.name}: fields is a frozen list of names`);
    assert.deepEqual([...a.fields], FIELDS[a.name], `${a.name}: fields`);
    assert.ok(!a.fields.includes("ticket"), `${a.name}: the ticket is the confirm's, never a preview field`);
    assert.equal(typeof a.danger, "boolean", `${a.name}: danger`);
    assert.ok(!(a.danger && a.paid), `${a.name}: paid or destructive, never both`);
    // Issue #737: every one of the 38 says what it did, for the banner after the write.
    for (const fn of ["undo", "inverse", "confirmLabel", "done"]) assert.equal(typeof a[fn], "function", `${a.name}: ${fn}`);
  }
  assert.deepEqual(ACTIONS.filter((a) => a.danger).map((a) => a.name).sort(), ["board-clear", "board-freeze", "board-revert", "cancel-active", "cancel-all-held", "cancel-held", "cancel-queued", "device-remove", "fleet-pause", "host-auth-logout", "host-leftover-remove", "host-restore", "host-secret-replace", "host-upgrade", "limit-delete", "list-delete", "merge-grant-on", "pause-window-delete", "project-bundle-unset", "queue-pause", "receiver-restart", "remove-all-failed", "remove-failed", "resident-pause", "roadmap-drive-on", "roadmap-drive-resume", "sandbox-end", "secret-bundle-remove", "secret-profile-remove", "sessions-end-all", "setup-provider-key-replace", "setup-receiver-restart", "setup-receiver-stop", "setup-viewer-revoke", "setup-worker-restart", "setup-worker-stop", "starter-undo", "trigger-delete", "workflow-cancel"]);
  assert.ok(Object.isFrozen(UNDO_SENTENCES));
  for (const [k, v] of Object.entries(UNDO_SENTENCES)) assert.match(v, /^(?:[A-Z]|pi )[^]*\.$/, `${k}: a sentence`);
});

// Issue #737: every action's rules over the preview's own shapes, each sentence and label as a
// literal, so a reworded Undo, a dropped inverse or a label that says "$0.00" fails here by name. `undo` is `[bar,
// banner]` (one sentence twice where the bar's does not point at the preview); `done` is the banner's title.
test("each action's Undo, inverse, confirm label and banner title, as literals over the preview's own shapes", () => {
  // The Undo sentences themselves, word for word: a ledger's absent row reads one of these as what a person sees.
  assert.deepEqual({ ...UNDO_SENTENCES }, {
    delete: "Add the removed lines back: copy them from this preview; the console keeps no copy.",
    deleteAfter: "Add the removed lines back by hand: the console kept no copy of them.",
    deleteSecrets: "Add the removed trigger back: copy it from this preview and its secret references from your own copy of the file, since the preview does not show them; the console keeps no copy.",
    deleteSecretsAfter: "Add the removed trigger back by hand, with its secret references, from your own copy of the file: the console kept no copy of it.",
    retried: "A retried job keeps the attempts it made, so the console does not remove it from its queue; once it runs, Cancel stops it.",
    rerunBefore: "Cancel the new run before it starts: the banner after it is queued offers it.",
    starterUndo: "Apply the starter again from Starters, with the answers you gave it: its own source was not a built-in one, or it was one of several undone together.",
    rerunUnnamed: "The console could not name the run it queued, so this banner offers no Undo.",
    cancelled: "A cancelled run stays cancelled; re-run it from its run page (a re-run is paid).",
    held: "The job leaves its queue; a redelivery of the same event queues it again.",
    cancelledQueued: "The job leaves its queue before it starts; a redelivery of the same event, or its trigger's next fire, queues it again.",
    startedNow: "A start cannot be taken back; cancel the job from its run page before a worker takes it, or stop its run once it has started.",
    cooldownCleared: "The cooldown is not set back; the model's next failure sets a new one as usual.",
    removed: "The queue's copy is gone; the run records its attempts wrote stay.",
    answer: "pi has your answer and goes on with it.",
    answerWithdrawn: "If its request still asks, it is in Needs you, where you can answer it again.",
    residentAnswer: "The resident's own worker writes the answer into its /inbox, while it runs or at its next start; no run starts, so there is nothing to cancel.",
    withdrawn: "Send the message again if you still mean it.",
    questionWithdrawn: "The flow opens the question again the next time it asks it.",
    approvalEnded: "A request that ended stays ended; the task asks again if its next run needs an approval.",
    allocation: "Revert it from the allocation history, which keeps the split before it.",
    envelope: "Set it back with the envelope form: this preview's diff shows the old values; the console keeps no copy.",
    envelopeAfter: "Set it back with the envelope form: the console kept no copy of the old values.",
    tooBig: "Put the previous list back by hand: this preview showed it; the console keeps no copy.",
    tooBigAfter: "Put the previous list back by hand: the console kept no copy of it.",
    refusedList: "Put the previous list back by hand: the console would refuse it as an Undo (a window it does not take, or more than 256 windows or days); this preview showed it, and the console keeps no copy.",
    refusedListAfter: "Put the previous list back by hand: the console would refuse it as an Undo (a window it does not take, or more than 256 windows or days), and kept no copy of it.",
    resumeUnread: "Pause the queues that were paused again, each with its own Pause: the fleet was not read before the resume, so which they were is not known.",
    resumeShort: "Pause the queues that were paused again, each with its own Pause: not every queue was read before the resume, so which they were is not fully known.",
  });
  for (const [k, v] of Object.entries(UNDO_SENTENCES)) assert.ok(!/^Cannot be undone/.test(v), `${k}: the bar says "No undo:" before it`);
  const U = UNDO_SENTENCES;
  const twice = (s) => [s, s];
  const DEL = [U.delete, U.deleteAfter];
  const id = "a".repeat(32);
  const json = (v) => JSON.stringify(v);
  const r = (dollars) => ({ slots: 1, dollarsMicros: dollars, capMicros: dollars, zeroRated: false });
  const zero = { slots: 1, dollarsMicros: 0, capMicros: 1_500_000, zeroRated: true };
  const uncapped = { slots: 1, dollarsMicros: null, zeroRated: false };
  const bulk = (reserves, payload = {}) => ({ targets: reserves.map((reserve, i) => ({ jobId: `gh-${i}`, reserve })), reserve: { bulk: true, slots: reserves.length, dollarsMicros: reserves.reduce((n, x) => n + (Number.isSafeInteger(x?.dollarsMicros) && !x.unknown ? x.dollarsMicros : 0), 0), unknown: reserves.filter((x) => !x || x.unknown).length }, payload });
  const windows = { scope: "*", from: "01:00", to: "02:00", tz: "UTC" };
  // [action, out, undo, inverse (or null), label, done, done's result for a bulk act]
  const rows = [
    ...["worker", "receiver"].flatMap(component => ["install", "start"].map(verb => [`setup-${component}-${verb}`, {}, ["Preview Stop separately. SIGTERM can interrupt work, including a job admitted after this preview; stopping does not undo spending or remove the unit.", "Use Stop through a fresh confirmation. SIGTERM can interrupt in-flight or newly admitted work; stopping does not undo spending or remove the unit."], { action: `setup-${component}-stop`, body: {} }, "Confirm setup", "Applied host setup; check the live readiness observation"])),
    ...["worker", "receiver"].flatMap(component => ["stop", "restart"].map(verb => [`setup-${component}-${verb}`, {}, twice("Use the corresponding terminal service command after reviewing the interruption and current workload. Money already spent cannot be undone."), null, "Confirm interruption", "Applied host setup; check the live readiness observation"])),
    ["setup-egress-start", {}, twice("Use the host terminal to stop the proxy after its workers and attached jobs are stopped; this page cannot prove a destructive stop is safe."), null, "Confirm setup", "Applied host setup; check the live readiness observation"],
    ["setup-doctor", {}, twice("Run doctor again for a newer observation. Its published checks expire; no configuration was changed."), null, "Confirm setup", "Ran doctor; readiness follows its published checks"],
    ...["setup-provider-key", "setup-provider-key-replace"].map(name => [name, {}, twice("No previous credential is retained. Restore a key through a separately confirmed Add or Replace if needed; provider-side revocation is separate. Restarting a worker is a separate confirmed action."), null, name.endsWith("replace") ? "Replace key" : "Add key", "Saved the selected provider key; a running worker needs a separate restart"]),
    ["setup-viewer-add", {}, twice("Revoke the exact viewer entry through a fresh confirmation, or use pi-dispatch-console token revoke on the host."), null, "Create viewer invitation", "Created a viewer invitation"],
    ["setup-viewer-revoke", {}, twice("Create a new viewer invitation to restore access. The old entry and its sessions cannot be restored."), null, "Revoke viewer", "Revoked the created viewer entry"],
    ["resident-add", { plan: { name: "desk", inverseBody: { name: "desk" } } }, twice("Delete resident desk again"), { action: "resident-delete", body: { name: "desk" } }, "Add resident", "Added resident desk; its worker starts it on its next tick"],
    ["resident-edit", { plan: { name: "desk", inverseBody: { name: "desk", dayHoldUsd: "1", expectedDigest: "a".repeat(64) } } }, twice("Restore desk's previous entry; refused if it changed since"), { action: "resident-edit", body: { name: "desk", dayHoldUsd: "1", expectedDigest: "a".repeat(64) } }, "Change resident", "Changed resident desk; its worker restarts it"],
    ["resident-delete", { plan: { name: "desk", inverseBody: { name: "desk", purpose: "p" } } }, twice("Add resident desk back as it was"), { action: "resident-add", body: { name: "desk", purpose: "p" } }, "Delete resident", "Deleted resident desk; its worker stops it on its next tick"],
    ["starter-apply", { plan: { names: ["dev-light"], inverseBody: { names: ["dev-light"] } } }, twice("Undo dev-light: removes what it added, keeping anything changed since"), { action: "starter-undo", body: { names: ["dev-light"] } }, "Add the starter", "Added dev-light; the worker loads its triggers and starts its desks on its next tick"],
    ["starter-undo", { plan: { names: ["dev-light"], inverseBody: { starters: [{ name: "dev-light" }], folder: "/srv/web" } } }, twice("Apply dev-light again with the same answers"), { action: "starter-apply", body: { starters: [{ name: "dev-light" }], folder: "/srv/web" } }, "Undo the starter", "Undid dev-light"],
    ["fleet-chat-declare", { plan: { name: "fleet-chat", inverseBody: { name: "fleet-chat" } } }, twice("Switch the fleet chat off again (delete its entry)"), { action: "resident-delete", body: { name: "fleet-chat" } }, "Switch on the fleet chat", "Switched on the fleet chat; its worker starts it on its next tick"],
    ["model-role-edit", { plan: { scope: "default", role: "editor", inverseBody: { scope: "default", role: "editor", entry: "openai/old", expectedEntry: "openai/new" } }, payload: { body: { scope: "default", role: "editor" } } }, twice("Restore the previous mapping for default/editor; another role edit is refused if this mapping has changed"), { action: "model-role-edit", body: { scope: "default", role: "editor", entry: "openai/old", expectedEntry: "openai/new" } }, "Save role mapping", "Changed model role default/editor; no run was started"],
    ["trigger-environment-edit", { plan: { row: "trigger row 3", undo: "Put trigger row 3 back as it was", inverse: { action: "trigger-environment-edit", body: { index: 2, pageDigest: "a".repeat(64), mcp: null } } } }, twice("Put trigger row 3 back as it was"), { action: "trigger-environment-edit", body: { index: 2, pageDigest: "a".repeat(64), mcp: null } }, "Confirm: change trigger row 3", "Changed trigger row 3 in this host's triggers file; no run was started"],
    ["trigger-environment-edit", { plan: { row: "trigger row 3", undo: "Edit trigger row 3 back by hand: the file held run.model as null, which this page cannot write", inverse: null } }, twice("Edit trigger row 3 back by hand: the file held run.model as null, which this page cannot write"), null, "Confirm: change trigger row 3", "Changed trigger row 3 in this host's triggers file; no run was started"],
    ["merge-grant-on", { plan: { row: "trigger row 1", inverseDigest: "d".repeat(64) }, payload: { index: 0, mode: "merge" } }, twice("Back to shadow for trigger row 1; a pull request already merged stays merged"), { action: "merge-grant-shadow", body: { index: 0, pageDigest: "d".repeat(64) } }, "Turn shadow off for trigger row 1", "trigger row 1's merge grant now merges; no run was started"],
    ["merge-grant-shadow", { plan: { row: "trigger row 1", inverseDigest: "e".repeat(64) }, payload: { index: 0, mode: "shadow" } }, twice("Turn shadow off for trigger row 1 again"), { action: "merge-grant-on", body: { index: 0, pageDigest: "e".repeat(64) } }, "Back to shadow for trigger row 1", "trigger row 1's merge grant is back in shadow mode; nothing merges"],
    // Issue #1293 (PR 7): the triggers file's person-only forms carry their planner's own Undo, and Re-base its key's.
    ...["trigger-run-set", "trigger-arm", "watch-rule-set", "watch-source-set", "answer-rule-set"].map((name) => [name, { plan: { row: "trigger row 2", title: "Change run.image of trigger row 2", undo: "Put run.image of trigger row 2 back as it was", inverse: { action: name, body: name.startsWith("trigger") ? { index: 1, pageDigest: "f".repeat(64) } : { id: "x", expectedDigest: "f".repeat(64) } }, done: "Changed run.image of trigger row 2; no run was started" } }, twice("Put run.image of trigger row 2 back as it was"), { action: name, body: name.startsWith("trigger") ? { index: 1, pageDigest: "f".repeat(64) } : { id: "x", expectedDigest: "f".repeat(64) } }, "Confirm: change run.image of trigger row 2", "Changed run.image of trigger row 2; no run was started"]),
    ["envelope-rebase", { plan: { from: `0123abcd${"0".repeat(56)}`, to: `89abcdef${"0".repeat(56)}`, own: true } }, twice("Set alloc:envelope:expected back to 0123abcd"), { action: "envelope-rebase", body: { to: `0123abcd${"0".repeat(56)}` } }, "Re-base", "alloc:envelope:expected names 89abcdef"],
    // Issue #1309: turned on, what each may cost is on the button; turned off, nothing is spent and nothing is said of a cost.
    ["trigger-follow-up", { plan: { row: "trigger row 2", title: "Turn follow-ups on for trigger row 2", undo: "Back to shadow", inverse: { action: "trigger-follow-up", body: { index: 1, pageDigest: "a".repeat(64), followUp: null } }, done: "Follow-ups are on for trigger row 2", each: { micros: 2_000_000, from: "automation" }, followUp: { raises: true, before: { said: { mode: "shadow" } }, after: { said: { mode: "on" } } } } }, twice("Back to shadow"), { action: "trigger-follow-up", body: { index: 1, pageDigest: "a".repeat(64), followUp: null } }, "Turn on for up to $2.00 each", "Follow-ups are on for trigger row 2"],
    ["project-follow-ups", { plan: { project: "web", on: false } }, twice("Turn follow-ups on again for web"), { action: "project-follow-ups", body: { project: "web", on: true } }, "Turn follow-ups off", "Follow-ups are off for web"],
    ["follow-up-again", { plan: { ref: "web#538", each: { micros: 2_000_000, from: "automation" } } }, twice("Stop following drops it while no look has sent it, and cancelling its run stops it after that."), null, "Try once more for up to $2.00", "One more was asked for on web#538; the next look at its pull request sends it"],
    ["follow-up-stop", { plan: { ref: "web#538", item: "github:acme/web#538" } }, twice("Follow web#538 again"), { action: "follow-up-resume", body: { item: "github:acme/web#538" } }, "Stop following", "Stopped following web#538"],
    ["follow-up-resume", { plan: { ref: "web#538", item: "github:acme/web#538", each: { micros: 2_000_000, from: "automation" } } }, twice("Stop following web#538"), { action: "follow-up-stop", body: { item: "github:acme/web#538" } }, "Follow it again for up to $2.00 each", "Following web#538 again"],
    ["follow-up-resume", { free: true, plan: { ref: "web#538", item: "github:acme/web#538", each: null } }, twice("Stop following web#538"), { action: "follow-up-stop", body: { item: "github:acme/web#538" } }, "Follow it again", "Following web#538 again"],
    ["merge-gate-stop", {}, twice("Resume merging, a person's alone"), { action: "merge-gate-resume", body: {} }, "Stop all merging", "Stopped all merging, on every worker"],
    ["merge-gate-resume", {}, twice("Stop all merging again"), { action: "merge-gate-stop", body: {} }, "Resume merging", "Resumed merging, on every worker whose own switch allows it"],
    // Issue #1254: a person's changes to a roadmap.
    // Issue #1294: each item back in its lane and at its place; one that came from no lane off the lanes again; several
    // (from several lanes) back as places.
    ["roadmap-move", { payload: { project: "api", changes: [{ ref: "github:acme/api#12", from: "next", fromAt: 2, to: "now", toAt: 1 }] } }, twice("Move github:acme/api#12 back to Next, where it was"), { action: "roadmap-move", body: { project: "api", ref: "github:acme/api#12", lane: "next", position: 2 } }, "Move", "Moved github:acme/api#12 to Now"],
    ["roadmap-move", { payload: { project: "api", changes: [{ ref: "github:acme/api#12", from: null, fromAt: null, to: "later", toAt: 3 }] } }, twice("Take github:acme/api#12 off the roadmap's lanes again"), { action: "roadmap-move", body: { project: "api", ref: "github:acme/api#12", lane: null } }, "Move", "Moved github:acme/api#12 to Later"],
    ["roadmap-move", { payload: { project: "api", changes: [{ ref: "github:acme/api#12", from: "next", fromAt: 2, to: null, toAt: null }] } }, twice("Move github:acme/api#12 back to Next, where it was"), { action: "roadmap-move", body: { project: "api", ref: "github:acme/api#12", lane: "next", position: 2 } }, "Move", "Took github:acme/api#12 off the roadmap's lanes"],
    ["roadmap-move", { payload: { project: "api", changes: [{ ref: "github:acme/api#12", from: "later", fromAt: 4, to: "next", toAt: 1 }, { ref: "github:acme/api#9", from: null, fromAt: null, to: "next", toAt: 2 }] } }, twice("Put the 2 items back where they were"), { action: "roadmap-move", body: { project: "api", places: [{ ref: "github:acme/api#12", lane: "later", position: 4 }, { ref: "github:acme/api#9", lane: null }] } }, "Move", "Moved 2 items to Next"],
    ["roadmap-move", { payload: { project: "api", back: true, changes: [{ ref: "github:acme/api#12", from: "next", fromAt: 1, to: "later", toAt: 4 }, { ref: "github:acme/api#9", from: "next", fromAt: 2, to: null, toAt: null }] } }, twice("Put the 2 items back where they were"), { action: "roadmap-move", body: { project: "api", places: [{ ref: "github:acme/api#12", lane: "next", position: 1 }, { ref: "github:acme/api#9", lane: "next", position: 2 }] } }, "Move", "Put 2 items back where they were"],
    ["roadmap-pin", { payload: { project: "api", ref: "github:acme/api#12", lane: "now" } }, twice("Take the pin off github:acme/api#12"), { action: "roadmap-unpin", body: { project: "api", ref: "github:acme/api#12" } }, "Pin", "Pinned github:acme/api#12 to Now"],
    ["roadmap-unpin", { payload: { project: "api", ref: "github:acme/api#12", lane: "now" } }, twice("Pin github:acme/api#12 again"), { action: "roadmap-pin", body: { project: "api", ref: "github:acme/api#12" } }, "Take the pin off", "Took the pin off github:acme/api#12"],
    // Central lists: a declaration's add, change and delete, a person's; a list's moves and pins as a project's roadmap's.
    ["list-add", { payload: { list: { id: "launch", name: "Launch", projects: ["web", "api"] } } }, twice("Delete the list launch again"), { action: "list-delete", body: { id: "launch" } }, "Declare the list", "Declared the list Launch (launch)"],
    ["list-edit", { payload: { id: "launch", list: { id: "launch", name: "Go", projects: ["web"] }, before: { id: "launch", name: "Launch", projects: ["web", "api"], nowLimit: 2 } } }, twice("Change the list launch back to what it said"), { action: "list-edit", body: { id: "launch", name: "Launch", projects: ["web", "api"], goals: "", nowLimit: 2, projectEdits: true } }, "Change the list", "Changed the list Go (launch)"],
    // Issue #1346: a change's Undo names the switch either way (a body without it keeps the switch as it is then); a
    // delete's Undo declares it again off only when it was off.
    ["list-edit", { payload: { id: "launch", list: { id: "launch", name: "Launch", projects: ["web"] }, before: { id: "launch", name: "Launch", projects: ["web"], projectEdits: false } } }, twice("Change the list launch back to what it said"), { action: "list-edit", body: { id: "launch", name: "Launch", projects: ["web"], goals: "", nowLimit: "", projectEdits: false } }, "Change the list", "Changed the list Launch (launch)"],
    ["list-delete", { payload: { id: "launch", before: { id: "launch", name: "Launch", projects: ["web"], projectEdits: false } } }, twice("Declare the list launch again; its lanes, pins and log do not come back"), { action: "list-add", body: { id: "launch", name: "Launch", projects: ["web"], projectEdits: false } }, "Delete the list launch", "Deleted the list launch"],
    ["list-delete", { payload: { id: "launch", before: { id: "launch", name: "Launch", projects: ["web"], goals: "Ship" } } }, twice("Declare the list launch again; its lanes, pins and log do not come back"), { action: "list-add", body: { id: "launch", name: "Launch", projects: ["web"], goals: "Ship" } }, "Delete the list launch", "Deleted the list launch"],
    ["list-move", { payload: { list: "launch", changes: [{ ref: "github:acme/api#12", from: "next", fromAt: 2, to: "now", toAt: 1 }] } }, twice("Move github:acme/api#12 back to Next, where it was"), { action: "list-move", body: { list: "launch", ref: "github:acme/api#12", lane: "next", position: 2 } }, "Move", "Moved github:acme/api#12 to Now"],
    ["list-move", { payload: { list: "launch", changes: [{ ref: "github:acme/api#12", from: null, fromAt: null, to: "later", toAt: 3 }, { ref: "github:acme/web#3", from: "now", fromAt: 1, to: "later", toAt: 4 }] } }, twice("Put the 2 items back where they were"), { action: "list-move", body: { list: "launch", places: [{ ref: "github:acme/api#12", lane: null }, { ref: "github:acme/web#3", lane: "now", position: 1 }] } }, "Move", "Moved 2 items to Later"],
    ["list-pin", { payload: { list: "launch", ref: "github:acme/api#12", lane: "now" } }, twice("Take the pin off github:acme/api#12"), { action: "list-unpin", body: { list: "launch", ref: "github:acme/api#12" } }, "Pin", "Pinned github:acme/api#12 to Now on list launch"],
    ["list-unpin", { payload: { list: "launch", ref: "github:acme/api#12", lane: "now" } }, twice("Pin github:acme/api#12 again"), { action: "list-pin", body: { list: "launch", ref: "github:acme/api#12" } }, "Take the pin off", "Took the pin off github:acme/api#12 on list launch"],
    ["roadmap-apply", { payload: { project: "api", request: null } }, twice("Move items back one by one from the Roadmap tab; the log lists what changed"), null, "Apply the proposal", "Applied the proposal to api's roadmap"],
    ["roadmap-apply", { payload: { project: "api", request: 1, change: { ref: "github:acme/api#12", from: "next", to: "now" } } }, twice("Move github:acme/api#12 back to Next"), { action: "roadmap-move", body: { project: "api", ref: "github:acme/api#12", lane: "next" } }, "Apply the request", "Applied request 2"],
    ["roadmap-dismiss", { payload: { project: "api", request: null } }, twice("Nothing to put back: the roadmap did not change, and the next update may ask again"), null, "Keep as is", "Dropped the proposal; the roadmap is as it was"],
    // Issue #1294: an add the last read holds undoes as its move does; an ask, and a make, offer Undo on their line once placed.
    ["roadmap-add", { payload: { project: "api", mode: "now", changes: [{ ref: "github:acme/api#12", from: null, fromAt: null, to: "next", toAt: 1 }] } }, twice("Take github:acme/api#12 off the roadmap's lanes again"), { action: "roadmap-move", body: { project: "api", ref: "github:acme/api#12", lane: null } }, "Add", "Added github:acme/api#12 to Next"],
    ["roadmap-add", { payload: { project: "api", mode: "now", changes: [{ ref: "github:acme/api#12", from: "later", fromAt: 2, to: "next", toAt: 1 }] } }, twice("Move github:acme/api#12 back to Later, where it was"), { action: "roadmap-move", body: { project: "api", ref: "github:acme/api#12", lane: "later", position: 2 } }, "Add", "Moved github:acme/api#12 to Next"],
    ["roadmap-add", { payload: { project: "api", mode: "ask", ask: { kind: "add", ref: "github:acme/api#40", member: "github:acme/api", lane: "now" } } }, twice("once the host has placed it, its line under the board offers Undo, which takes it off the lanes again"), null, "Add", "Asked the host that keeps api's roadmap to read github:acme/api#40 and add it to Now"],
    ["roadmap-make", { payload: { project: "api", ask: { kind: "make", member: "gitlab:grp/ui", title: "T", body: null, lane: "next", position: null } } }, twice("once it is made and placed, its line under the board offers Undo, which takes it off the lanes; the issue stays open on the forge, since nothing is deleted on a forge"), null, "Make the issue", "Asked the host that keeps api's roadmap to make an issue on gitlab:grp/ui and put it in Next"],
    ["roadmap-view", { payload: { project: "api", view: "timeline", was: "lanes" } }, twice("Open api's roadmap as the Lanes by default again"), { action: "roadmap-view", body: { project: "api", view: "lanes" } }, "Make it the default", "api's roadmap opens as the Timeline"],
    ["roadmap-drive-on", { payload: { project: "api" } }, twice("Switch real starts off on the Roadmap tab; a run drive already started keeps running"), { action: "roadmap-drive-off", body: { project: "api" } }, "Switch real starts on", "Real starts are on for api"],
    ["roadmap-drive-off", { payload: { project: "api" } }, twice("Switch real starts on again on the Roadmap tab, once the shadow record meets its bar"), null, "Switch real starts off", "Real starts are off for api"],
    ["roadmap-drive-stop", { payload: { project: "api" } }, twice("A person resumes drive on any project's Roadmap tab"), null, "Stop every project's drive", "Every project's drive is stopped"],
    ["roadmap-drive-resume", { payload: { project: "api" } }, twice("Stop every project's drive again"), { action: "roadmap-drive-stop", body: { project: "api" } }, "Resume drive", "Drive is resumed"],
    ["roadmap-settings", { plan: { project: "api", before: { mode: "advise", goals: null, nowLimit: 2, movesPerUpdate: 3, hour: null, alone: ["reorder", "next-later", "add-later"] } } }, twice("Set api's roadmap settings back to what they said"), { action: "roadmap-settings", body: { project: "api", mode: "advise", clearGoals: true, nowLimit: 2, movesPerUpdate: 3, alone: ["reorder", "next-later", "add-later"] } }, "Confirm", "Changed api's roadmap settings"],
    ["roadmap-settings", { plan: { project: "api", before: null } }, twice("Turn api's roadmap off again"), { action: "roadmap-settings", body: { project: "api", mode: "off" } }, "Confirm", "Changed api's roadmap settings"],
    ["run-enqueue", { reserve: r(2_000_000) }, twice(U.rerunBefore), null, "Start run for up to $2.00", "Queued the local run"],
    ["standing-answer-add", {}, twice("Remove the standing answer by hand from triggers.json after reviewing any draft that cited it."), null, "Adopt standing answer", "Adopted the standing answer"],
    ["answer-draft-drop", {}, twice("Write your own answer on the run page. Dropping a draft never changes the parked question."), null, "Drop draft", "Dropped the draft; the question still waits for you"],
    ["sandbox-prepare", { payload: { params: { host: "mini1" } } }, twice("The host sweeps the prepared clone when its retention window ends. No shell starts until you open it."), null, "Prepare sandbox", "Requested sandbox preparation on mini1"],
    // Issue #1293: a host's operations; a restart cannot be taken back, and doctor changes nothing to put back.
    ["host-doctor", { target: "mini1" }, twice("Doctor changes nothing on the host, so there is nothing to put back; a later run replaces its result."), null, "Run doctor", "Started doctor on mini1; its result shows here when it publishes"],
    ["host-restart", { target: "mini1", danger: false }, twice("A restart cannot be taken back. Jobs it interrupted are not started again by this console; a durable run recovers on its own."), null, "Restart when its jobs finish", "Asked mini1's worker to restart; Fleet shows it back when its start time changes"],
    ["host-restart", { target: "mini1", danger: true }, twice("A restart cannot be taken back. Jobs it interrupted are not started again by this console; a durable run recovers on its own."), null, "Restart now", "Asked mini1's worker to restart; Fleet shows it back when its start time changes"],
    ["receiver-restart", { target: "mini1" }, twice("A restart cannot be taken back."), null, "Restart the receiver", "mini1's service manager restarted the receiver. Connections shows its beat once it is back; one that stops again at boot drops off the list."],
    ["egress-start", { target: "mini1" }, twice("Stopping the proxy is left to the host: this page cannot tell that no job still needs it."), null, "Start the proxy", "Started the egress proxy on mini1"],
    // Issue #1293 (PR 6): a removed container cannot be brought back; an import is replaced by the next; a pause reaches both Valkeys.
    ["host-leftover-remove", { target: "mini1", payload: { input: { name: "pi-job-gh-1" } } }, twice("A removed container cannot be brought back; what ran in it ended with it."), null, "Remove it", "Removed pi-job-gh-1 on mini1; the host budget gives its room back within seconds"],
    ["host-leftover-remove", { target: "mini1", payload: { input: { all: true } } }, twice("A removed container cannot be brought back; what ran in it ended with it."), null, "Remove them", "Removed the leftovers on mini1; the host budget gives their room back within seconds"],
    ["host-import-pi", { target: "mini1" }, twice("The import replaces the overlay's copy each time; to change what jobs load, change the host's own pi setup and import again."), null, "Import", "Started the import on mini1; its staged packages show on Connections when it finishes"],
    // Issue #1293 (PR 6c): pi keeps no copy of what it replaced; money a canary's replay spent stays spent.
    ["host-pi-update", { target: "mini1" }, twice("An update is not taken back from this page: pi keeps no copy of the version it replaced."), null, "Update pi", "Started pi update on mini1; Updates shows what changed when it finishes"],
    ["host-canary", { target: "mini1", reserve: { canary: true, dollarsMicros: 1_500_000, shareMicros: 750_000, runs: 2 } }, twice("Money a replay spent stays spent. The role map is not changed, so there is nothing to put back."), null, "Run the canary for up to $1.50", "Started a canary on mini1; its replays show on Models as each one finishes"],
    // Issue #1322 (#1293 PR 11): a backup changes nothing it copies; a restore is not taken back here.
    ["host-backup", { target: "mini1" }, twice("A backup changes nothing it copies, so there is nothing to put back. A backup folder is removed on the host."), null, "Back up now", "Asked mini1's worker to back up. Its services stop while it copies; its Backup card says how it ended once they are back"],
    ["host-backup", { target: "mini1", danger: true }, twice("A backup changes nothing it copies, so there is nothing to put back. A backup folder is removed on the host."), null, "Back up now, interrupting the jobs", "Asked mini1's worker to back up. Its services stop while it copies; its Backup card says how it ended once they are back"],
    ["host-restore", { target: "mini1", payload: { input: { backup: "2026-12-01T080000Z", jobs: "drain" } } }, twice("A restore is not taken back from this page: Back up now first to keep what is there now."), null, "Restore", "Asked mini1's worker to restore 2026-12-01T080000Z. Its services stop while it puts the files back; its Backup card says how it ended once they are back"],
    ["fleet-resume-deployment", { target: "fleet" }, twice("Pause the fleet again: a pause reaches both Valkeys"), { action: "fleet-pause", body: {} }, "Resume the deployment's Valkey", "Resumed the deployment's Valkey"],
    // Issue #1293 (PR 6b): a subscription connection on the host that owns it.
    ["host-auth-login", { target: "mini2/claude-work", payload: { host: "mini2", connection: "claude-work" } }, twice("A sign-in replaces the connection's credentials on its host; to undo it, sign the connection out."), null, "Start the sign-in", "Started the sign-in of claude-work on mini2; answer what it asks on this page"],
    ["host-auth-logout", { target: "mini2/claude-work", payload: { host: "mini2", connection: "claude-work" } }, twice("Signing out cannot be taken back; sign the connection in again."), null, "Sign it out", "Signed claude-work out on mini2"],
    ["host-auth-usage", { target: "mini2/claude-work", payload: { host: "mini2", connection: "claude-work" } }, twice("A usage read changes nothing to take back; a later read replaces it."), null, "Read usage", "Read claude-work's usage on mini2; this page shows the windows mini2 publishes within 15 seconds"],
    ["host-auth-trial", { target: "mini2/claude-work", payload: { host: "mini2", connection: "claude-work" } }, twice("A trial is used by the next pickup that needs it; one not used yet ends with the next usage read or refusal."), null, "Authorize the trial", "Authorized one quota trial for claude-work on mini2"],
    // Issue #1293 (PR 4): a host's settings: Undo is the inverse write with the value the plan saw, under the same restart.
    ["host-env-set", { target: "mini1", payload: { host: "mini1", key: "PI_CONCURRENCY", restart: "drained", before: { set: true, value: "3" } } }, twice("Set PI_CONCURRENCY back to 3 on mini1"), { action: "host-env-set", body: { host: "mini1", key: "PI_CONCURRENCY", value: "3", restart: "drained" } }, "Set it", "Set PI_CONCURRENCY on mini1; it applies at the next restart"],
    ["host-env-set", { target: "mini1", danger: true, payload: { host: "mini1", key: "PI_EGRESS", restart: "later", before: { set: false, value: null } } }, twice("Unset PI_EGRESS again on mini1"), { action: "host-env-unset", body: { host: "mini1", key: "PI_EGRESS", restart: "later" } }, "Confirm the wider setting", "Set PI_EGRESS on mini1; it applies at the next restart"],
    ["host-env-unset", { target: "mini1", payload: { host: "mini1", key: "PI_UPDATES_LOOK", restart: "now", before: { set: true, value: "1" } } }, twice("Set PI_UPDATES_LOOK back to 1 on mini1"), { action: "host-env-set", body: { host: "mini1", key: "PI_UPDATES_LOOK", value: "1", restart: "now" } }, "Unset it", "Unset PI_UPDATES_LOOK on mini1; it applies at the next restart"],
    ["host-setting-set", { target: "mini1", payload: { host: "mini1", key: "concurrency", before: { set: false, value: null } } }, twice("Unset concurrency again on mini1"), { action: "host-setting-unset", body: { host: "mini1", key: "concurrency" } }, "Set it", "Set concurrency on mini1; its worker applies it at the next job's start"],
    ["host-setting-unset", { target: "mini1", payload: { host: "mini1", key: "maxTurns", before: { set: true, value: "20" } } }, twice("Set maxTurns back to 20 on mini1"), { action: "host-setting-set", body: { host: "mini1", key: "maxTurns", value: "20" } }, "Unset it", "Unset maxTurns on mini1; its worker applies it at the next job's start"],
    ["console-restart", { target: "console" }, twice("A restart cannot be taken back; the console comes back on its own."), null, "Restart the console", "Restarting this console; this page reconnects when it is back"],
    // Issue #1293 (PR 5): a secret has no Undo (nothing of the old value is kept); a first binding is undone by unbinding.
    ["host-secret-add", { target: "mini2", payload: { host: "mini2", key: "WEBHOOK_SECRET", mode: "add", restart: "now", applies: "the receiver restarts", privateRef: "a".repeat(32) } }, twice("No previous value is kept, so this is not undone here: set another value through a separately confirmed Replace."), null, "Add the secret", "Added WEBHOOK_SECRET on mini2; the receiver restarts"],
    ["host-secret-replace", { target: "mini2", payload: { host: "mini2", key: "GITLAB_TOKEN", mode: "replace", restart: "drained", applies: "the receiver restarts and the worker restarts once its jobs finish", privateRef: "b".repeat(32) } }, twice("No previous value is kept, so this is not undone here: set another value through a separately confirmed Replace."), null, "Replace the secret", "Replaced GITLAB_TOKEN on mini2; the receiver restarts and the worker restarts once its jobs finish"],
    ["host-webhook-secret", { target: "mini2", payload: { host: "mini2", key: "WEBHOOK_SECRET", mode: "add", restart: "now", applies: "the receiver restarts", digest: "d".repeat(64), keyId: "0123456789abcdef", appHook: false } }, twice("Generate another through Replace; the forge then needs the new one too."), null, "Generate it", "Generated WEBHOOK_SECRET on mini2; the receiver restarts"],
    ["project-bundle-set", { target: "/srv/triggers.json", payload: { op: "project-bundle-set", project: "shop", id: "shop", entry: { profile: "shop-env", ref: "shop", project: "shop" }, undo: { action: "project-bundle-unset", body: { project: "shop" } } } }, twice("Unbind shop's bundle"), { action: "project-bundle-unset", body: { project: "shop" } }, "Bind the bundle", "Bound shop's secret bundle; its next jobs get it"],
    ["project-bundle-unset", { target: "/srv/triggers.json", payload: { op: "project-bundle-unset", project: "shop", id: "shop", entry: null, undo: null } }, twice("Bind it again on this page: the reference it had is not kept here."), null, "Unbind the bundle", "Unbound shop's secret bundle"],
    // Issue #1265: the GitHub App's setup: nothing to put back but by a fresh step, each a person's.
    ["github-app-create", { target: "mini1", payload: { shape: "webhook", webhookUrl: "https://hooks.example.test/", name: "pi-dispatch-mini1" } }, twice("Nothing was written on the host. Stop ends the setup; an App GitHub created stays on GitHub until you delete it on its settings page."), null, "Create on GitHub", "Opened GitHub's form for pi-dispatch-mini1; nothing is written on mini1 until you confirm Write the key"],
    ["github-app-callback", { target: "mini1", payload: { id: "c".repeat(32), privateRef: "d".repeat(32) } }, twice("GitHub's code is converted once and cannot be handed over again. Stop ends the setup."), null, "Hand it to mini1", "Handed GitHub's answer to mini1"],
    ["github-app-write", { target: "mini1", payload: { id: "c".repeat(32), digest: "e".repeat(64) } }, twice("No undo here: the key file stays, and the settings it replaced are not kept. Remove the App's lines on the host's page."), null, "Write the key on mini1", "Wrote the App's key on mini1; restart its worker from its page once the App is installed"],
    ["github-app-installation", { target: "mini1", payload: { id: "c".repeat(32), installation: 987654, digest: "e".repeat(64) } }, twice("Write another installation id from the Set up page."), null, "Write the installation id", "Wrote the installation id 987654 on mini1"],
    ["github-app-share", { target: "mini2", payload: { id: "c".repeat(32), host: "mini2", mode: "add" } }, twice("No previous key is kept. Send another from the Set up page, or remove it on the host's page."), null, "Copy the key to mini2", "Copied the App's key to mini2, sealed; it reads it when its worker starts"],
    ["github-app-share", { target: "mini2", payload: { id: "c".repeat(32), host: "mini2", mode: "replace" } }, twice("No previous key is kept. Send another from the Set up page, or remove it on the host's page."), null, "Replace the key on mini2", "Copied the App's key to mini2, sealed; it reads it when its worker starts"],
    ["github-app-end", { target: "mini1", payload: { id: "c".repeat(32) } }, twice("Start a new setup from Create on GitHub."), null, "Stop the setup", "Stopped the GitHub App setup on mini1"],
    // PR 8: an upgrade's Undo is the upgrade back to the versions it replaced, as Undo's own body; Undo's has none.
    ["host-upgrade", { target: "mini1", payload: { undo: false, from: "5.6.0", to: "5.7.0" } }, twice("Upgrade mini1 back to 5.6.0"), { action: "host-upgrade", body: { host: "mini1", version: "5.6.0", undo: true } }, "Upgrade", "Asked mini1's worker to upgrade to 5.7.0: it installs, checks, restarts its receiver and then itself once its jobs finish. Fleet shows 5.7.0 when it is back; if it does not come back, preview the upgrade again to see how it ended."],
    ["host-upgrade", { target: "mini1", payload: { undo: true, from: "5.7.0", to: "5.6.0" } }, twice("This is the way back already; upgrading again is the way forward."), null, "Put it back", "Asked mini1's worker to put back 5.6.0: it installs, checks, restarts its receiver and then itself once its jobs finish. Fleet shows 5.6.0 when it is back."],
    ["sandbox-pin", { payload: { params: { id: "gh-1" } } }, twice("The workspace is swept after its host's pin window. Restore an earlier deadline only from that host."), null, "Pin workspace", "Requested a pin for gh-1"],
    ["sandbox-end", { payload: { params: { id: "gh-1" } } }, twice("Open a new shell from the kept workspace; the ended shell's processes cannot be restored."), null, "End this shell", "Ended the shell for gh-1"],
    ["device-remove", { payload: { id: "0123456789ab", name: "rob", label: "Chrome on macOS" } }, twice("That browser signs in again with a token or a link, and can ask to be remembered again."), null, "Stop remembering it", "Stopped remembering Chrome on macOS for rob"],
    ["sessions-end-all", { payload: {} }, twice("Everyone signs in again with a token or a link; every token still works."), null, "Sign everyone out", "Signed everyone out"],
    ["sandbox-host-set", { payload: { params: { host: "mini1" } } }, twice("Edit this host's terminal target again. Import the changed file into the opener on your own computer."), null, "Save terminal target", "Saved terminal target for mini1"],
    ["zero-touch-group", {}, twice("A completed classification cannot be withdrawn; it never answers the question."), null, "Start grouping job", "Queued the capped question grouping job"],
    ["zero-touch-name", {}, twice("Rename the group again from Zero touch."), null, "Save group name", "Saved the group name"],
    ["zero-touch-instruction", {}, twice("Remove this sentence while the trigger still matches the confirmed change."), null, "Add instruction sentence", "Added the instruction sentence and linked its cause"],
    ["zero-touch-undo", {}, twice("Add a new reviewed sentence from the same cause."), null, "Remove instruction sentence", "Removed the instruction sentence"],
    ["zero-touch-settle", {}, twice("Settled accounting stays recorded until its retention ends; no action ran again."), null, "Settle pending accounting", "Settled the pending Zero touch accounting"],
    ...["freeze", "unfreeze", "clear", "revert", "adopt"].map((op) => [`board-${op}`, { target: "shop" }, twice("Restore a retained board version, or change its freeze state."), null, `${op[0].toUpperCase() + op.slice(1)} board`, "Changed board shop"]),
    ["run-fork", { target: "gh-f", reserve: r(2_000_000) }, twice(U.rerunBefore), null, "Fork for up to $2.00", "Queued a fork of gh-f"],
    ["cancel-active", { payload: { jobId: "gh-1" } }, twice(U.cancelled), null, "Cancel the run", "Cancelled running job gh-1"],
    ["cancel-held", { payload: { jobId: "gh-2" } }, twice(U.held), null, "Cancel the held job", "Cancelled held job gh-2"],
    ["cancel-all-held", bulk([null, null]), twice(U.held), null, "Cancel 2 held jobs", "Cancelled 2 held jobs", { done: 2, count: 2 }],
    ["cancel-all-held", bulk([null, null]), twice(U.held), null, "Cancel 2 held jobs", "Cancelled held jobs: 1 of 2 done", { done: 1, count: 2 }],
    ["cancel-all-held", bulk([null]), twice(U.held), null, "Cancel 1 held job", "Cancelled 1 held job", { done: 1, count: 1 }],
    ["retry-failed", { payload: { jobId: "gh-5d10" }, reserve: r(1_500_000) }, twice(U.retried), null, "Retry for up to $1.50", "Retried failed job gh-5d10"],
    ["retry-failed", { payload: { jobId: "gh-5d10" }, reserve: zero }, twice(U.retried), null, "Retry (zero-rated)", "Retried failed job gh-5d10"],
    ["retry-failed", { payload: { jobId: "gh-5d10" }, reserve: { unknown: true } }, twice(U.retried), null, "Retry (reserve unknown)", "Retried failed job gh-5d10"],
    ["retry-failed", { payload: { jobId: "gh-5d10" }, reserve: uncapped }, twice(U.retried), null, "Retry, 1 job slot", "Retried failed job gh-5d10"],
    ["cancel-queued", { payload: { jobId: "gh-q1", queue: "pi-jobs" } }, twice(U.cancelledQueued), null, "Cancel the queued job", "Cancelled queued job gh-q1"],
    ["start-now", { payload: { jobId: "gh-s1", queue: "pi-jobs" }, reserve: r(1_500_000) }, twice(U.startedNow), null, "Start now for up to $1.50", "Asked held job gh-s1 to start now"],
    ["start-now", { payload: { jobId: "gh-s1", queue: "pi-jobs" }, reserve: { unknown: true } }, twice(U.startedNow), null, "Start now (reserve unknown)", "Asked held job gh-s1 to start now"],
    ["cooldown-clear", { payload: { model: "openai/gpt-a" } }, twice(U.cooldownCleared), null, "Clear the cooldown", "Cleared the cooldown of openai/gpt-a"],
    ["remove-failed", { payload: { jobId: "gh-5d10" } }, twice(U.removed), null, "Remove the job", "Removed failed job gh-5d10"],
    ["retry-all-failed", bulk([r(1_500_000), r(1_500_000)], { queue: "pi-jobs" }), twice(U.retried), null, "Retry 2 for up to $3.00", "Retried 2 failed jobs in pi-jobs", { done: 2, count: 2 }],
    ["retry-all-failed", bulk([r(1_500_000), { unknown: true }], { repo: "acme/web" }), twice(U.retried), null, "Retry 2, at least $1.50", "Retried failed jobs for acme/web: 1 of 2 done", { done: 1, count: 2 }],
    ["retry-all-failed", bulk([{ unknown: true }, { unknown: true }]), twice(U.retried), null, "Retry 2 (reserve unknown)", "Retried 2 failed jobs", { done: 2, count: 2 }],
    // A zero-rated or uncapped list holds no dollars: words, never "$0.00", and never the count twice ("3, 3 job slots").
    ["retry-all-failed", bulk([zero, zero, zero]), twice(U.retried), null, "Retry 3 (zero-rated)", "Retried 3 failed jobs", { done: 3, count: 3 }],
    ["retry-all-failed", bulk([uncapped, uncapped, uncapped]), twice(U.retried), null, "Retry 3, no dollar reserve", "Retried 3 failed jobs", { done: 3, count: 3 }],
    ["retry-all-failed", bulk([zero, uncapped, r(0)]), twice(U.retried), null, "Retry 3, no dollar reserve", "Retried 3 failed jobs", { done: 3, count: 3 }],
    ["remove-all-failed", bulk([null, null], { queue: "pi-jobs" }), twice(U.removed), null, "Remove 2 jobs", "Removed failed jobs in pi-jobs: 1 of 2 done", { done: 1, count: 2 }],
    ["remove-all-failed", bulk([null]), twice(U.removed), null, "Remove 1 job", "Removed 1 failed job", { done: 1, count: 1 }],
    ["trigger-fire", { target: "daily", reserve: r(2_000_000) }, twice(U.rerunBefore), null, "Fire now for up to $2.00", "Fired cron trigger daily once"],
    ["roadmap-update-now", { target: "roadmap-web", reserve: r(2_000_000), payload: { project: "web" } }, twice(U.rerunBefore), null, "Update now for up to $2.00", "Queued an update of web's roadmap"],
    ["package-canary", { target: "pi-lint@1.4.3", reserve: r(2_000_000) }, twice(U.rerunBefore), null, "Run the canary for up to $2.00", "Queued a canary of pi-lint@1.4.3"],
    ["package-adopt", { target: "pi-lint@1.4.3", payload: { name: "pi-lint", from: "1.4.2" } }, twice("Put each host back as it was, at 1.4.2"), { action: "package-undo", body: { name: "pi-lint" } }, "Adopt pi-lint@1.4.3", "Asked every host to adopt pi-lint@1.4.3"],
    ["package-undo", { target: "pi-lint@1.4.2" }, twice("Adopt it again from the Updates page, while its canary's run is retained"), null, "Undo", "Asked every host to go back to pi-lint@1.4.2"],
    ["rerun", { target: "gh-r", reserve: r(2_000_000) }, twice(U.rerunBefore), null, "Re-run for up to $2.00", "Queued a re-run of gh-r"],
    ["rerun", { target: "gh-r", reserve: zero }, twice(U.rerunBefore), null, "Re-run (zero-rated)", "Queued a re-run of gh-r"],
    // Issue #1357: an answer's Undo is Withdraw until its run starts; the banner names the job its confirm queued.
    ["parked-answer", { target: "gh-p", reserve: r(2_000_000), payload: { says: { run: "gh-p", confirm: "Approve and resume", done: "Approved web#415's raise to $2.00" } } }, twice("Withdraw, until gh-p starts again: your answer is taken back, and the request waits for you again"), null, "Approve and resume for up to $2.00", "Approved web#415's raise to $2.00"],
    ["question-answer", { target: "b".repeat(64), reserve: r(2_000_000), payload: { plan: { target: "acme/web#1360", askedRunId: "gh-ask", said: { decision: null, label: "Fix it", words: null } } } }, twice("Withdraw, until its run starts again: your answer is taken back, and the request waits for you again"), null, "Answer for up to $2.00", "Answered web#1360: Fix it"],
    ["answer-withdraw", { target: "gh-console-1", payload: { item: "web#415" } }, twice(U.answerWithdrawn), null, "Take it back", "Took back the answer on web#415"],
    // Issue #1166: a resident's question, free: no job is queued for the worker to post, so the Undo says what happens.
    ["question-answer", { target: "e".repeat(64), free: true, reserve: null, payload: { plan: { resident: "triage", target: null } } }, twice(U.residentAnswer), null, "Send the answer", "Answered the question resident triage asked"],
    ["question-withdraw", { target: "b".repeat(64), payload: { plan: { target: "acme/web#1360", askedRunId: "gh-ask" } } }, twice(U.questionWithdrawn), null, "Confirm", "Withdrew the question on web#1360 (gh-ask)"],
    ["approval-end", { target: "gh-p", payload: { plan: { jobId: "gh-p", target: "acme/web#415" } } }, twice(U.approvalEnded), null, "End this request", "Ended the request of web#415 (gh-p)"],
    ["steer", { payload: { plan: { id, jobId: "gh-s", mode: "steer" } } }, twice(`Withdraw message ${id} before the agent reads it`), { action: "steer-withdraw", body: { jobId: "gh-s", id } }, "Send", "Sent a steer to running job gh-s"],
    ["steer", { payload: { plan: { id, jobId: "gh-s", mode: "followUp" } } }, twice(`Withdraw message ${id} before the agent reads it`), { action: "steer-withdraw", body: { jobId: "gh-s", id } }, "Send follow-up", "Sent a follow-up to running job gh-s"],
    ["steer-withdraw", { payload: { plan: { id, jobId: "gh-s" } } }, twice(U.withdrawn), null, "Confirm", `Withdrew message ${id} from job gh-s`],
    ["fleet-pause", { payload: {} }, twice("Resume the fleet"), { action: "fleet-resume", body: {} }, "Pause the fleet", "Paused the fleet"],
    // A resume's way back is exactly what was paused before it: the whole fleet, one queue, or a set no write carries.
    ["fleet-resume", { payload: {}, pausedBefore: { queues: 3, paused: ["pi-jobs", "pi-jobs@alpha", "pi-jobs@beta"] } }, twice("Pause the fleet again"), { action: "fleet-pause", body: {} }, "Resume", "Resumed the fleet"],
    ["fleet-resume", { payload: {}, pausedBefore: { queues: 3, paused: ["pi-jobs@beta"] } }, twice("Pause queue pi-jobs@beta again"), { action: "queue-pause", body: { queue: "pi-jobs@beta" } }, "Resume", "Resumed the fleet"],
    ["fleet-resume", { payload: {}, pausedBefore: { queues: 7, paused: ["pi-jobs@alpha", "pi-jobs@beta"] } }, twice("Pause queues pi-jobs@alpha, pi-jobs@beta again, each with its own Pause: no single write pauses only those."), null, "Resume", "Resumed the fleet"],
    ["fleet-resume", { payload: {}, pausedBefore: { queues: 3, paused: [] } }, twice("No queue of the fleet was paused, so there is nothing to pause again."), null, "Resume", "Resumed the fleet"],
    ["fleet-resume", { payload: {}, pausedBefore: null }, twice(U.resumeUnread), null, "Resume", "Resumed the fleet"],
    ["fleet-resume", { payload: {} }, twice(U.resumeUnread), null, "Resume", "Resumed the fleet"],
    // A short read (the queue scan did not finish, or more queues than a preview reads) saw part of the set: by hand,
    // even where every queue it read was paused, or only one.
    ["fleet-resume", { payload: {}, pausedBefore: { queues: 3, paused: ["pi-jobs", "pi-jobs@alpha", "pi-jobs@beta"], short: true } }, twice(U.resumeShort), null, "Resume", "Resumed the fleet"],
    ["fleet-resume", { payload: {}, pausedBefore: { queues: 3, paused: ["pi-jobs@beta"], short: true } }, twice(U.resumeShort), null, "Resume", "Resumed the fleet"],
    // Past SWITCH_QUEUES_NAMED paused queues no sentence names them all: by hand, and the banner says no list was kept.
    ["fleet-resume", { payload: {}, pausedBefore: { queues: 40, paused: Array.from({ length: 21 }, (_, i) => `pi-jobs@h${i}`) } }, ["Pause the 21 queues that were paused again, each with its own Pause: no single write pauses only those, and this preview names only the first 20.", "Pause the 21 queues that were paused again, each with its own Pause: no single write pauses only those, and the console kept no list of them."], null, "Resume", "Resumed the fleet"],
    ["fleet-resume", { payload: {}, pausedBefore: { queues: 40, paused: Array.from({ length: 20 }, (_, i) => `pi-jobs@h${i}`) } }, twice(`Pause queues ${Array.from({ length: 20 }, (_, i) => `pi-jobs@h${i}`).join(", ")} again, each with its own Pause: no single write pauses only those.`), null, "Resume", "Resumed the fleet"],
    ["queue-pause", { payload: { queue: "pi-jobs" } }, twice("Resume queue pi-jobs"), { action: "queue-resume", body: { queue: "pi-jobs" } }, "Pause queue pi-jobs", "Paused queue pi-jobs"],
    ["queue-resume", { payload: { queue: "pi-jobs" } }, twice("Pause queue pi-jobs again"), { action: "queue-pause", body: { queue: "pi-jobs" } }, "Resume", "Resumed queue pi-jobs"],
    ["resident-pause", { payload: { name: "triage" } }, twice("Resume triage, with Confirm"), { action: "resident-resume", body: { name: "triage" } }, "Pause triage", "Paused resident triage"],
    ["resident-resume", { payload: { name: "triage", expect: "{}" } }, twice("Pause triage again"), { action: "resident-pause", body: { name: "triage" } }, "Resume triage", "Resumed resident triage"],
    ["dispatcher-pause", { payload: { id: "infra-dispatch" } }, twice("Resume infra-dispatch"), { action: "dispatcher-resume", body: { id: "infra-dispatch" } }, "Pause infra-dispatch", "Paused dispatcher infra-dispatch"],
    ["dispatcher-resume", { payload: { id: "infra-dispatch" } }, twice("Pause infra-dispatch again"), { action: "dispatcher-pause", body: { id: "infra-dispatch" } }, "Resume infra-dispatch", "Resumed dispatcher infra-dispatch"],
    ["workflow-pause", { payload: { id: "release-watch", wf: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" } }, twice("Resume workflow aaaaaaaa"), { action: "workflow-resume", body: { id: "release-watch", wf: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" } }, "Pause workflow aaaaaaaa", "Paused workflow aaaaaaaa of release-watch"],
    ["workflow-resume", { payload: { id: "release-watch", wf: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" } }, twice("Pause workflow aaaaaaaa again"), { action: "workflow-pause", body: { id: "release-watch", wf: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" } }, "Resume workflow aaaaaaaa", "Resumed workflow aaaaaaaa of release-watch"],
    ["workflow-cancel", { payload: { id: "release-watch", wf: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" } }, twice("A cancel cannot be taken back: the checkpoint is gone. The next event its dispatcher's inputs admit starts a new workflow."), null, "Cancel workflow aaaaaaaa", "Cancelled workflow aaaaaaaa of release-watch"],
    ["resident-restart", { payload: { name: "triage" } }, twice("A restart cannot be taken back: the stopped container is gone. Pause it to keep it stopped."), null, "Restart triage", "Asked resident triage to restart"],
    // Issue #1266: a person's message to a resident, and its withdrawal, which says a delivered message may have been read.
    ["resident-message", { payload: { name: "triage", id: "c".repeat(32), text: "x" } }, twice(`Withdraw message ${"c".repeat(32)} while it is queued or delivered; once delivered, triage may have read it`), { action: "resident-message-withdraw", body: { name: "triage", id: "c".repeat(32) } }, "Send to triage", "Sent a message to resident triage"],
    ["resident-message-withdraw", { payload: { name: "triage", id: "c".repeat(32), delivered: true } }, twice(U.withdrawn), null, "Withdraw", `Withdrew message ${"c".repeat(32)} from resident triage, which it may have read`],
    ["resident-message-withdraw", { payload: { name: "triage", id: "c".repeat(32), delivered: false } }, twice(U.withdrawn), null, "Withdraw", `Withdrew message ${"c".repeat(32)} from resident triage`],
    ["artifact-pin", { target: "resident|mini2|triage|decisions.html", payload: { pin: { kind: "resident", host: "mini2", subject: "triage", name: "decisions.html", type: "text/plain" } } }, twice("Unpin decisions.html"), { action: "artifact-unpin", body: { pin: "resident|mini2|triage|decisions.html" } }, "Pin it", "Pinned decisions.html to Overview"],
    ["artifact-unpin", { target: "run|mini1|gh-9575|report.html", payload: { pin: { kind: "run", host: "mini1", subject: "gh-9575", name: "report.html", type: "text/plain" }, hold: false } }, twice("Pin report.html again"), { action: "artifact-pin", body: { id: "gh-9575", name: "report.html", host: "mini1" } }, "Unpin it", "Unpinned report.html"],
    ["model-pool-check", { target: "row 1 pool", payload: { index: 0, rowDigest: "a".repeat(64), capMicros: 50_000, candidates: ["anthropic/claude-opus-5-5"] }, reserve: { dollarsMicros: 50_000 } }, twice("A check that started cannot be withdrawn; cancel a queued one from Runs"), null, "Check for up to $0.05", "Queued 1 model pool check of row 1"],
    ["pause-windows", { beforeText: json({ windows: [windows] }), extra: { before: [windows] } }, twice("Put the previous pause windows back"), { action: "pause-windows", body: { windows: [windows] } }, "Confirm", "Replaced the pause windows"],
    ["pause-windows", { beforeText: '{ "later": true }', extra: { before: [] } }, [U.tooBig, U.tooBigAfter], null, "Confirm", "Replaced the pause windows"],
    ["pause-windows", { beforeText: json({ windows: [{ scope: "*", from: "25:00", to: "02:00" }] }), target: "pw.json", extra: { before: [{ scope: "*", from: "25:00", to: "02:00" }] } }, [U.refusedList, U.refusedListAfter], null, "Confirm", "Replaced the pause windows"],
    ["pause-windows", { beforeText: json({ windows: Array.from({ length: 257 }, () => windows) }), target: "pw.json", extra: { before: Array.from({ length: 257 }, () => windows) } }, [U.refusedList, U.refusedListAfter], null, "Confirm", "Replaced the pause windows"],
    ["trigger-add", { beforeText: json({ triggers: [{}, {}] }), plan: { entry: { on: { type: "label" } } } }, twice("Delete trigger row 3"), { action: "trigger-delete", body: { index: 2 } }, "Confirm", "Added trigger row 3 (label)"],
    ["trigger-edit", { beforeText: json({ triggers: [{ run: { flow: "triage" } }] }), plan: { index: 0, ref: {}, changes: [["flow", "triage", "review"]] } }, twice("Edit trigger row 1 back to what it said"), { action: "trigger-edit", body: { index: 0, flow: "triage" } }, "Confirm", "Changed trigger row 1: flow from triage to review"],
    ["trigger-edit", { beforeText: json({ triggers: [{ run: { flow: "triage" } }] }), plan: { index: 0, ref: { model: "m1" }, changes: [["flow", "triage", "triage"], ["model", "-", "m1"]] } }, twice("Edit trigger row 1 back by hand: model had no value before, and an edit cannot remove one."), null, "Confirm", "Changed trigger row 1: flow from triage to triage, model from - to m1"],
    ["trigger-delete", { beforeText: json({ triggers: [{ run: { flow: "triage" } }] }), plan: { index: 0 } }, DEL, null, "Delete trigger row 1", "Deleted trigger row 1"],
    // A trigger that names secret references, which the preview's diff hides, is put back from the operator's copy.
    ["trigger-delete", { beforeText: json({ triggers: [{ run: { flow: "triage" } }, { run: { flow: "fix", secrets: { T: "op://v/r" } } }] }), plan: { index: 1 } }, [U.deleteSecrets, U.deleteSecretsAfter], null, "Delete trigger row 2", "Deleted trigger row 2"],
    // An empty `run.secrets {}` names no reference, so the diff hides nothing and the plain delete sentence holds.
    ["trigger-delete", { beforeText: json({ triggers: [{ run: { flow: "triage", secrets: {} } }] }), plan: { index: 0 } }, DEL, null, "Delete trigger row 1", "Deleted trigger row 1"],
    ["setting-set", { beforeText: json({ maxTurns: 30 }), plan: { key: "maxTurns", value: 40 } }, twice("Set maxTurns back to 30"), { action: "setting-set", body: { key: "maxTurns", value: "30" } }, "Confirm", "Changed maxTurns from 30 to 40"],
    ["setting-set", { beforeText: json({}), plan: { key: "dailyCap", value: 5 } }, twice("Unset dailyCap again"), { action: "setting-unset", body: { key: "dailyCap" } }, "Confirm", "Set dailyCap to 5"],
    // An old value this form cannot send back (an empty string, an object): no inverse, so no Undo that refuses itself.
    ["setting-set", { beforeText: json({ model: "" }), plan: { key: "model", value: "m2" } }, twice("Set model back by hand: its old value is not one this form can send."), null, "Confirm", "Changed model to m2"],
    ["setting-set", { beforeText: json({ maxTurns: { n: 1 } }), plan: { key: "maxTurns", value: 40 } }, twice("Set maxTurns back by hand: its old value is not one this form can send."), null, "Confirm", "Changed maxTurns to 40"],
    ["setting-unset", { beforeText: json({ maxTurns: 30 }), plan: { key: "maxTurns" } }, twice("Set maxTurns back to 30"), { action: "setting-set", body: { key: "maxTurns", value: "30" } }, "Confirm", "Unset maxTurns"],
    ["setting-unset", { beforeText: json({ maxTurns: "" }), plan: { key: "maxTurns" } }, twice("Set maxTurns back by hand: its old value is not one this form can send."), null, "Confirm", "Unset maxTurns"],
    ["secret-profile-add", { beforeText: json({}), plan: { name: "dev" } }, twice("Remove profile dev"), { action: "secret-profile-remove", body: { name: "dev" } }, "Confirm", "Declared profile dev"],
    ["secret-profile-add", { beforeText: json({ secretProfiles: { dev: "/opt/old" } }), plan: { name: "dev" } }, twice("Declare dev again with the previous resolver; the console keeps no full path to replay it."), null, "Confirm", "Replaced the resolver of profile dev"],
    ["secret-profile-remove", { plan: { name: "dev" } }, twice("Declare dev again with the same resolver"), null, "Remove profile dev", "Removed profile dev"],
    ["secret-bundle-add", { beforeText: json({}), plan: { name: "op" } }, twice("Remove bundle resolver op"), { action: "secret-bundle-remove", body: { name: "op" } }, "Confirm", "Declared bundle resolver op"],
    ["secret-bundle-add", { beforeText: json({ secretBundles: { op: { path: "/b", format: "json" } } }), plan: { name: "op" } }, twice("Declare op again with the previous resolver; the console keeps no full path to replay it."), null, "Confirm", "Replaced bundle resolver op"],
    ["secret-bundle-remove", { plan: { name: "op" } }, twice("Declare op again with the same resolver"), null, "Remove bundle resolver op", "Removed bundle resolver op"],
    ["pause-window-add", { beforeText: json({ windows: [windows] }) }, twice("Delete pause window row 2"), { action: "pause-window-delete", body: { index: 1 } }, "Confirm", "Added pause window row 2"],
    ["pause-window-edit", { plan: { index: 0, before: windows, entry: { ...windows, to: "03:00" } } }, twice("Edit pause window row 1 back to what it said"), { action: "pause-window-edit", body: { index: 0, ...windows } }, "Confirm", "Edited pause window row 1"],
    ["pause-window-edit", { plan: { index: 0, before: null, entry: windows } }, ["Edit pause window row 1 back by hand: this preview's diff shows what it said.", "Edit pause window row 1 back by hand: the console kept no copy of what it said."], null, "Confirm", "Edited pause window row 1"],
    ["pause-window-delete", { plan: { index: 0 } }, DEL, null, "Delete pause window row 1", "Deleted pause window row 1"],
    ["limit-add", { beforeText: json({ limits: [{ scope: "a" }] }) }, twice("Delete scoped limit row 2"), { action: "limit-delete", body: { index: 1 } }, "Confirm", "Added scoped limit row 2"],
    ["limit-edit", { plan: { index: 0, before: { scope: "a", day: 1 }, entry: { scope: "a", day: 2 } } }, twice("Edit scoped limit row 1 back to what it said"), { action: "limit-edit", body: { index: 0, limit: { scope: "a", day: 1 } } }, "Confirm", "Edited scoped limit row 1"],
    ["limit-delete", { plan: { index: 0 } }, DEL, null, "Delete scoped limit row 1", "Deleted scoped limit row 1"],
    ["project-add", { plan: { added: { id: "api" } } }, twice("Delete project api"), { action: "project-delete", body: { id: "api" } }, "Confirm", "Added project api"],
    ["project-edit", { plan: { before: { id: "web", members: ["github:acme/web"] } } }, twice("Edit project web back to what it said"), { action: "project-edit", body: { id: "web", name: "", members: ["github:acme/web"] } }, "Confirm", "Edited project web"],
    ["project-delete", { plan: { deleted: "web" } }, DEL, null, "Delete project web", "Deleted project web"],
    ["envelope-set", {}, [U.envelope, U.envelopeAfter], null, "Confirm", "Changed the allocation envelope"],
    ["priorities-set", {}, twice(U.allocation), null, "Confirm", "Applied a priorities plan"],
    ["allocation-revert", { payload: { index: 1 } }, twice(U.allocation), null, "Confirm", "Reverted the allocation to row 2"],
  ];
  assert.deepEqual([...new Set(rows.map(([name]) => name))].sort(), ACTIONS.map((a) => a.name).sort(), "every action has a row");
  for (const [name, out, undo, inverse, label, done, result] of rows) {
    const a = ACTIONS.find((x) => x.name === name);
    const said = a.undo(out, {});
    assert.deepEqual(typeof said === "string" ? [said, said] : [said.bar, said.after], undo, `${name}: undo`);
    assert.deepEqual(a.inverse(out, {}), inverse, `${name}: inverse`);
    assert.equal(a.confirmLabel(out), label, `${name}: confirm label`);
    assert.equal(a.done(out, {}, result), done, `${name}: done`);
    assert.ok(!/\$0\.00/.test(label), `${name}: no "$0.00" on a button`);
    assert.ok(!(typeof said === "string" ? said : said.after).includes("preview"), `${name}: the banner's Undo never points at a preview`);
  }
  // A re-run's way back is the cancel of the job it queued, asked again at the confirm with the apply's answer
  // (`atConfirm`); no other rule is, and no bulk one can be (a bulk confirm asks no rule again).
  assert.deepEqual(ACTIONS.filter((a) => a.atConfirm).map((a) => a.name), ["run-enqueue", "run-fork", "trigger-fire", "roadmap-update-now", "rerun", "parked-answer", "question-answer", "zero-touch-instruction", "package-canary", "setup-viewer-add"]);
  assert.ok(ACTIONS.every((a) => typeof a.atConfirm === "boolean" && !(a.atConfirm && a.bulk)), "atConfirm is a single act's, and a boolean on every action");
  const rerun = ACTIONS.find((a) => a.name === "rerun");
  const landed = { ok: true, jobId: "cron:t0:1760000000000", queue: "pi-jobs@build3" };
  assert.equal(rerun.undo({}, null, landed), "Cancel cron:t0:1760000000000 before it starts");
  assert.deepEqual(rerun.inverse({}, null, landed), { action: "cancel-queued", body: { jobId: "cron:t0:1760000000000", queue: "pi-jobs@build3" } });
  // An answer that does not name both offers no button, and so no sentence that reads as one.
  for (const result of [{ ok: true }, { ok: true, jobId: "gh-n" }, { ok: true, queue: "pi-jobs" }, { ok: true, jobId: "", queue: "pi-jobs" }, { ok: true, jobId: 7, queue: "pi-jobs" }, null]) {
    assert.equal(rerun.undo({}, null, result), U.rerunUnnamed, JSON.stringify(result));
    assert.equal(rerun.inverse({}, null, result), null, JSON.stringify(result));
  }
  // The inverse is a write the table has, with only the fields it takes.
  const cancel = ACTIONS.find((a) => a.name === "cancel-queued");
  assert.deepEqual(Object.keys(rerun.inverse({}, null, landed).body).filter((k) => !cancel.fields.includes(k)), []);
  // The console's row words are the planners' (one rule, two modules): `atIndex` and `rowName(..., "console")`.
  for (const [what, i] of [["trigger", 0], ["pause window", 3], ["scoped limit", 12], ["history row", 1]]) assert.equal(atIndex(what, i), WP.rowName(what, i, "console"));
  assert.equal(WP.rowName("trigger", 0), "trigger #1", "the pi tools keep counting from 1");
});

/** A value for each body key the preview may read, so a preview reads on past it (an index a number, an id its charset). */
const SAMPLE_BODY = {
  pin: false, shell: "posix", host: "mini1", repo: "acme/web", ref: "HEAD", nonce: "a".repeat(32), containerId: "b".repeat(64), target: "ops@mini1", deployment: "/srv/pi", nodePath: "/usr/bin/node", cliPath: "/srv/pi/cli.mjs",
  rule: "shop", expectedVersion: 2, version: 1, proposalId: "p1", decision: "decline", index: 0, validDays: 1, jobId: "gh-1", id: "a".repeat(32), mode: "steer", text: "x", windows: [], trigger: {}, limit: {}, envelope: {}, projects: [{ id: "p", weight: 1 }], members: ["m"], days: ["mon"] };
/** A dependency that is anything: every property and every call is another one, so a preview runs until it needs a real value. */
function anything() {
  return new Proxy(function () {}, { get: (_t, k) => (k === "then" ? undefined : anything()), apply: () => anything() });
}

test("every action's fields are exactly the body keys its preview reads, through a recording Proxy (derived, both ways)", async () => {
  for (const a of ACTIONS) {
    const reads = new Set();
    const body = new Proxy({}, { get: (_t, k) => (typeof k === "string" ? (reads.add(k), SAMPLE_BODY[k] ?? "x") : undefined) });
    const ctx = { deps: anything(), a: anything(), session: { id: "s", name: "alice", role: "operator" }, now: () => T0, fs: anything(), config: anything(), log: () => {} };
    try {
      await a.preview(body, ctx);
    } catch {
      // A preview stops where it needs a real dependency; the body keys it read before that are what is counted.
    }
    assert.deepEqual([...reads].sort(), [...a.fields].sort(), `${a.name}: the preview reads exactly its fields`);
  }
});

/** Every page and panel golden: the forms an operator submits, each with the control names it sends. */
function goldenForms() {
  const root = fileURLToPath(new URL("./fixtures/console/", import.meta.url));
  const files = readdirSync(root, { recursive: true }).filter((f) => String(f).endsWith(".html"));
  const forms = [];
  for (const f of files) {
    const text = readFileSync(join(root, String(f)), "utf8");
    for (const m of text.matchAll(/<form\b[^>]*\sdata-action="([^"]+)"[^>]*>([^]*?)<\/form>/g)) {
      forms.push({ structured: /data-structured="(priorities|envelope|trigger|resolver|starter|entry-field)"/.exec(m[0])?.[1] ?? null, file: String(f), action: m[1], // A row of a request's form (issue #1357) is a radio named for its group: `bodyOf` sends its value under its `data-key`,
      // or nothing for the row whose words are the answer.
      names: [...m[2].matchAll(/<(?:input|select|textarea|button)\b[^>]*\sname="([^"]+)"[^>]*>/g)].flatMap((n) => (/ type="radio"/.test(n[0]) ? (/ data-key="([^"]+)"/.exec(n[0])?.[1] ?? []) : [n[1]])) });
    }
  }
  return forms;
}

test("every form a golden draws names a known action and sends only fields that action takes", () => {
  const forms = goldenForms();
  assert.ok(forms.length >= 20, `the goldens hold the console's forms (${forms.length})`);
  for (const { file, action, names, structured } of forms) {
    const a = ACTIONS.find((x) => x.name === action);
    assert.ok(a, `${file}: form[data-action="${action}"] is an action`);
    const sent = structured === "starter" ? ["starters", ...names.filter((n) => ["source", "forge", "repo", "folder"].includes(n))] : structured === "trigger" ? ["trigger"] : structured === "priorities" ? ["projects", "validDays"] : structured === "envelope" ? ["envelope"] : structured === "resolver" ? names.filter((n) => n !== "kind" && (action === "secret-bundle-add" || n !== "format")) : names;
    // Issue #1293 (PR 7): one field of a resident's entry, its name and its value packed into that key (or `unset`).
    if (structured === "entry-field") {
      assert.equal(action, "resident-edit", `${file}: the entry's field form is resident-edit's`);
      for (const name of names) assert.ok(["name", "expectedDigest", "field", "value"].includes(name), `${file}: structured ${name} is packed by bodyOf`);
      for (const n of ["name", "expectedDigest", "unset"]) assert.ok(a.fields.includes(n), `${file}: ${action} takes ${n}`);
      continue;
    }
    if (structured) {
      // Issue #1193: a starter's form packs its name, its parts left out and added, and its cap into one starter.
      if (structured === "starter") {
        assert.equal(action, "starter-apply");
        for (const name of names) assert.ok(["name", "source", "forge", "repo", "folder", "capUsd"].includes(name) || /^(?:leave|include):[a-z0-9-]+$/.test(name), `${file}: structured ${name} is packed by bodyOf`);
        for (const n of sent) assert.ok(a.fields.includes(n), `${file}: ${action} sends ${n}, which it does not take`);
        continue;
      }
      if (structured === "resolver") assert.ok(["secret-profile-add", "secret-bundle-add"].includes(action), `${file}: the resolver picker uses an existing declaration action`);
      else assert.equal(action, structured === "trigger" ? "trigger-add" : structured === "priorities" ? "priorities-set" : "envelope-set");
      for (const name of names) assert.ok(structured === "resolver" ? ["kind", "name", "path", "format"].includes(name) : structured === "trigger" ? Object.values(WP.TRIGGER_ADD_FIELDS).some(fields=>fields.includes(name)) : structured === "priorities" ? name === "validDays" || /^weight:(?:_other|[a-z0-9-]+)$/.test(name) : ["window", "totalUsd", "enabled", "writers", "maxStepPct", "minIntervalHours", "maxPlanDays"].includes(name) || /^(?:floor|weight):(?:_other|[a-z0-9-]+)$/.test(name), `${file}: structured ${name} is packed by bodyOf`);
    }
    for (const n of sent) assert.ok(a.fields.includes(n), `${file}: ${action} sends ${n}, which it does not take`);
  }
});

test("the cancel-timeout refusal is the TUI's sentence, byte for byte (REQ-OPERATOR-JOB-CANCEL)", () => {
  const dashboard = readFileSync(fileURLToPath(new URL("../src/dashboard.ts", import.meta.url)), "utf8");
  assert.ok(dashboard.includes(`if (res?.timeout) return ${JSON.stringify(CANCEL_TIMEOUT_SENTENCE)};`), "dashboard.ts cancelNote says the same sentence");
});

// ---- the dry run and the diff ------------------------------------------------------------------------------------------

test("dryRunFs keeps every write in memory: the real file and its directory are untouched", () => {
  const dir = tempDir("console-dry-");
  const p = join(dir, "f.json");
  writeFileSync(p, "old\n");
  const fs = dryRunFs(nodeFs);
  const fd = fs.openSync(`${p}.lock`, "wx");
  assert.throws(() => fs.openSync(`${p}.lock`, "wx"), { code: "EEXIST" });
  fs.closeSync(fd);
  fs.writeFileSync(`${p}.tmp`, "new\n", { flag: "wx" });
  fs.renameSync(`${p}.tmp`, p);
  fs.unlinkSync(`${p}.lock`);
  fs.mkdirSync(join(dir, "sub"), { recursive: true });
  fs.chmodSync(p, 0o600);
  assert.equal(fs.readFileSync(p, "utf8"), "new\n");
  assert.equal(fs.existsSync(`${p}.tmp`), false);
  assert.equal(read(p), "old\n", "the real file is as it was");
  assert.deepEqual(readdirSync(dir), ["f.json"], "nothing else appeared");
});

test("the diff is escaped, hides secret references, and cuts unchanged runs", () => {
  const before = JSON.stringify({ a: 1, b: "<script>", run: { secrets: { T: "op://v/ref" } }, c: [1, 2, 3, 4, 5, 6] }, null, 2);
  const after = JSON.stringify({ a: 2, b: "<script>", run: { secrets: { T: "op://v/other" } }, c: [1, 2, 3, 4, 5, 6] }, null, 2);
  const out = String(diffHtmlOf(before, after));
  assert.ok(!out.includes("<script>"), "escaped");
  assert.ok(out.includes("&lt;script&gt;"));
  assert.ok(!out.includes("op://"), "no secret reference");
  assert.match(out, /<span class="d-del">\s+&quot;a&quot;: 1,<\/span><span class="d-add">\s+&quot;a&quot;: 2,<\/span>/, "the old line, then the new");
  assert.match(out, /^<div class="diff"><div class="diff__b"><span class="d-ctx">\{<\/span>/, "no head without a file, and the lines in the body");
  // With a file: its name alone in the head, never the directory it sits in (a path of this host).
  const named = String(diffHtmlOf(before, after, { file: "/Users/someone/deploy/triggers.json" }));
  assert.match(named, /^<div class="diff"><div class="diff__h"><svg class="ic ic--sm" aria-hidden="true"><use href="#i-config"><\/use><\/svg>triggers\.json<\/div><div class="diff__b">/);
  assert.ok(!named.includes("/Users/"), "no host path");
  assert.equal(String(textHtml("one\n<two>")), '<div class="diff diff--text"><div class="diff__b"><span class="d-ctx">one</span><span class="d-ctx">&lt;two&gt;</span></div></div>');
  assert.ok(lineDiff(["x", "1", "2", "3", "4", "5", "6", "y"], ["x", "1", "2", "3", "4", "5", "6", "z"]).some((o) => o.t === "gap"), "a long unchanged run is cut");
});

test("reserveText never says $0 for a reserve it does not know", () => {
  assert.match(reserveText({ unknown: true }), /Reserve unknown/);
  assert.match(reserveText({ slots: 1, dollarsMicros: 1_500_000, capMicros: 1_500_000, zeroRated: false }), /\$1\.50/);
  assert.match(reserveText({ slots: 1, dollarsMicros: 0, zeroRated: true }), /zero-rated/);
  const bulk = reserveText({ bulk: true, slots: 2, dollarsMicros: 0, unknown: 2 });
  assert.ok(!bulk.includes("$0"), bulk);
  assert.match(bulk, /unknown/);
});

// ---- file actions over HTTP: preview, confirm, the file, the row --------------------------------------------------

/** Each file action: its body, the file it writes, and what the file must say after. */
const FILE_CASES = [
  ["trigger-add", { trigger: { kind: "comment", phrase: "@pi", flow: "fix" } }, "triggersPath", (j) => j.triggers.length === 2 && j.triggers[1].on.phrase === "@pi"],
  ["trigger-edit", { index: 0, flow: "review" }, "triggersPath", (j) => j.triggers[0].run.flow === "review" && j.triggers[0].run.secrets.TOKEN.startsWith("op://")],
  ["trigger-delete", { index: 0 }, "triggersPath", (j) => j.triggers.length === 0],
  ["setting-set", { key: "maxTurns", value: "40" }, "settingsFile", (j) => j.maxTurns === 40],
  ["setting-unset", { key: "maxTurns" }, "settingsFile", (j) => !("maxTurns" in j)],
  ["secret-profile-add", { name: "prod", path: "/opt/resolve-prod" }, "settingsFile", (j) => j.secretProfiles.prod === "/opt/resolve-prod"],
  ["secret-bundle-add", { name: "op-shop", path: "/opt/bundle-shop", format: "json" }, "settingsFile", (j) => j.secretBundles["op-shop"].path === "/opt/bundle-shop" && j.secretBundles["op-shop"].format === "json"],
  ["pause-window-add", { scope: "acme/web", from: "22:00", to: "23:00", days: ["sat"] }, "pauseWindowsPath", (j) => j.windows.length === 2 && j.windows[1].days[0] === "sat"],
  ["pause-window-edit", { index: 0, to: "03:00" }, "pauseWindowsPath", (j) => j.windows[0].to === "03:00" && j.windows[0].from === "01:00"],
  ["pause-window-delete", { index: 0 }, "pauseWindowsPath", (j) => j.windows.length === 0],
  ["limit-add", { limit: { scope: "acme/api", day: 5 } }, "scopedLimitsPath", (j) => j.limits.length === 2 && j.limits[1].day === 5],
  ["limit-edit", { index: 0, limit: { day: 20 } }, "scopedLimitsPath", (j) => j.limits[0].day === 20],
  ["limit-delete", { index: 0 }, "scopedLimitsPath", (j) => j.limits.length === 0],
  ["project-add", { id: "api", members: "github:acme/api" }, "projectsFile", (j) => j.projects.some((p) => p.id === "api")],
  ["project-edit", { id: "web", name: "Web shop" }, "projectsFile", (j) => j.projects[0].name === "Web shop"],
  ["project-delete", { id: "web" }, "projectsFile", (j) => j.projects.length === 0],
];

/** A file's JSON with every null and empty-object value dropped: an Undo's write may leave `"name": null` or `{}` behind. */
function settled(value) {
  if (Array.isArray(value)) return value.map(settled);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== null && !(typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 0)).map(([k, v]) => [k, settled(v)]));
}

/** The machine's own paths a page must never name (`console-pages-harness.mjs` `HOST_PATH_RE`). */
const HOST_PATH_RE = /\/Users\/|\/home\/|\/private\/|\/tmp\/|\/var\/folders\//;

for (const [name, body, field, holds] of FILE_CASES) {
  test(`${name}: preview writes nothing, confirm writes exactly the previewed bytes, the row carries kind and both digests, and its Undo puts the file back`, async () => {
    const { paths } = deployment();
    const c = await start({ paths });
    const file = paths[field];
    const before = read(file);
    // What the file says, as its reader takes it: a pause window's reader fills in the default time zone, which an
    // edit then writes, so the pause-windows file is compared as read and every other one as its JSON.
    const said = () => (field === "pauseWindowsPath" ? RM.readPauseWindows({ pauseWindowsPath: file, fs: nodeFs }).windows : settled(JSON.parse(read(file))));
    const saidBefore = said();
    const p = await c.act(name, body);
    assert.equal(p.status, 200, p.text);
    const pj = p.json();
    assert.equal(read(file), before, "the preview wrote nothing");
    assert.equal(pj.beforeDigest, sha256(before));
    const action = ACTIONS.find((a) => a.name === name);
    assert.equal(pj.kind, action.kind);
    assert.ok(pj.html.includes('<div class="diff">'), "a diff is shown");
    const head = /<div class="diff__h">([^]*?)<\/div>/.exec(pj.html)?.[1] ?? "";
    assert.ok(head.endsWith(`>${file.split("/").at(-1)}`) && !HOST_PATH_RE.test(head), `the diff names the file by its name alone, never this host's path: ${head}`);
    assert.ok(!pj.html.includes("op://") && !p.text.includes("op://"), "a secret reference never reaches the preview");
    // A project's delete says it itself: it is paid instead where it ends an opt-out of follow-ups (issue #1309).
    assert.equal(pj.danger, action.danger || name === "project-delete");
    assert.equal(pj.paid, false);
    // Issue #737: one inline run after the icon, "Undo: <b>the act</b>", or "No undo: <sentence>" with nothing bold.
    const undoLine = /<p class="confirm__undo"><svg[^>]*><use href="#i-rerun"><\/use><\/svg><span>((?:Undo: <b>|No undo: )[^]*?)<\/span><\/p>/.exec(pj.html)?.[1] ?? "";
    assert.ok(undoLine !== "", `the bar says how to undo it: ${pj.html}`);
    const res = await c.confirm(name, pj.ticket);
    assert.equal(res.status, 200, res.text);
    const after = read(file);
    assert.equal(sha256(after), pj.afterDigest, "the preview's after digest is the digest of what was written");
    assert.ok(holds(JSON.parse(after)), after);
    const row = lastWrite(c);
    assert.deepEqual([row.kind, row.outcome, row.target, row.beforeDigest, row.afterDigest], [pj.kind, "ok", file, pj.beforeDigest, pj.afterDigest]);
    assert.equal(row.actor.name, "alice");
    // The change: its audit row, who made it, the preview's own Undo; the flash holds the same for the next page.
    const { change } = res.json();
    assert.deepEqual([change.auditSeq, change.by, change.kind, change.count, change.done], [row.seq, "alice", pj.kind, 1, 1]);
    assert.deepEqual(c.sessions.flashes.at(-1).change, change, "the session's next page gets the same change");
    const banner = String(doneBannerHtml(change));
    assert.ok(!banner.includes("op://") && !HOST_PATH_RE.test(banner) && !JSON.stringify(change).includes("op://"), "the banner and the flash name no reference and no host path");
    assert.ok(banner.startsWith('<div class="banner tone-ok"'), "one write that landed: the ok tone");
    if (change.inverse === null) {
      // A delete keeps no copy, so no inverse: the bar says "No undo:" and how to put it back from the preview, and the
      // banner, on a page where no preview is, that the console kept no copy. The deployment's one trigger names a
      // secret reference, which the preview never shows, so its delete says where those come from instead.
      const secrets = name === "trigger-delete";
      assert.equal(pj.undo, secrets ? UNDO_SENTENCES.deleteSecrets : UNDO_SENTENCES.delete, `${name}: the bar's sentence`);
      assert.equal(undoLine, `No undo: ${esc(pj.undo)}`, `${name}: muted, nothing bold`);
      assert.equal(change.undo, secrets ? UNDO_SENTENCES.deleteSecretsAfter : UNDO_SENTENCES.deleteAfter, `${name}: the banner's sentence`);
      assert.ok(banner.includes(` No undo: ${esc(change.undo)}</p>`) && !banner.includes("this preview") && !banner.includes("<b>Undo:"), banner);
      return;
    }
    assert.equal(change.undo, pj.undo, "an act with an inverse says one Undo in the bar and the banner");
    assert.equal(undoLine, `Undo: <b>${esc(pj.undo)}</b>`, "the act alone in bold");
    assert.ok(banner.includes(` <b>Undo:</b> ${esc(change.undo)}.</p>`), banner);
    // Undo is a preview of the inverse like any write: previewed, confirmed, and the file says what it said.
    const back = await c.both(change.inverse.action, change.inverse.body);
    assert.equal(back.confirm.status, 200, `${name} undo: ${back.confirm.text}`);
    assert.deepEqual(said(), saidBefore, `${name}: Undo put the file back`);
  });
}

test("the console's trigger add, edit and delete, and each one's Undo, carry the residents block by value and keep the stamp of 14 (#1136)", async () => {
  const { paths } = deployment();
  const residents = { triage: { purpose: "Decides what to queue next", image: `ghcr.io/acme/triage@sha256:${"a".repeat(64)}`, command: "/triage", folder: "/srv/triage", worker: "mini2", venue: "local", egress: ["api.github.com"], forge: { profile: "acme-labeler-app", host: "github.com" } } };
  writeFileSync(paths.triggersPath, `${JSON.stringify({ version: 14, triggers: [{ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "triage" } }], residents }, null, 2)}\n`);
  const c = await start({ paths });
  const carried = (label) => {
    const after = JSON.parse(read(paths.triggersPath));
    assert.equal(JSON.stringify(after.residents), JSON.stringify(residents), `${label}: the block, byte for byte`);
    assert.equal(after.version, 14, `${label}: the stamp`);
    return after;
  };
  for (const [name, body] of [["trigger-add", { trigger: { kind: "comment", phrase: "@pi", flow: "fix" } }], ["trigger-edit", { index: 0, flow: "review" }], ["trigger-delete", { index: 0 }]]) {
    const p = await c.act(name, body);
    assert.equal(p.status, 200, p.text);
    const res = await c.confirm(name, p.json().ticket);
    assert.equal(res.status, 200, res.text);
    carried(name);
    const { change } = res.json();
    if (change.inverse === null) continue;
    const back = await c.both(change.inverse.action, change.inverse.body);
    assert.equal(back.confirm.status, 200, `${name} undo: ${back.confirm.text}`);
    carried(`${name} undo`);
  }
});

test("secret-profile-remove and the whole-list pause-windows write go through the same pipeline", async () => {
  const { paths } = deployment();
  writeFileSync(paths.settingsFile, `${JSON.stringify({ secretProfiles: { prod: "/opt/r" } }, null, 2)}\n`);
  const c = await start({ paths });
  const { confirm } = await c.both("secret-profile-remove", { name: "prod" });
  assert.equal(confirm.status, 200, confirm.text);
  assert.deepEqual(JSON.parse(read(paths.settingsFile)).secretProfiles, {});
  const whole = await c.both("pause-windows", { windows: [{ scope: "*", from: "05:00", to: "06:00" }] });
  assert.equal(whole.confirm.status, 200);
  assert.equal(lastWrite(c).kind, "pause-windows-set");
});

// Issue #704: the bundle resolvers through the console's form, the profiles' twin, and a bundled project's members.
test("secret-bundle-remove goes through the pipeline and names the bundles it strands; a name PI_SECRET_BUNDLES holds is refused at the preview (#704)", async () => {
  const { paths } = deployment();
  writeFileSync(paths.settingsFile, `${JSON.stringify({ secretBundles: { "op-shop": { path: "/opt/b", format: "dotenv" }, other: { path: "/opt/o", format: "json" } } }, null, 2)}\n`);
  writeFileSync(paths.triggersPath, `${JSON.stringify({ triggers: [], secretBundles: { shop: { profile: "op-shop", ref: "env-ref-canary", project: "web" } } }, null, 2)}\n`);
  const c = await start({ paths });
  const p = await c.act("secret-bundle-remove", { name: "op-shop" });
  assert.equal(p.status, 200, p.text);
  assert.ok(p.json().summary.join("\n").includes("The jobs of bundle shop are refused pre-spend after this (secret-bundle-profile-unknown), or on a multi-host worker's shared queue held"), p.text);
  assert.ok(!p.text.includes("env-ref-canary"), "a bundle's reference never reaches the preview");
  const res = await c.confirm("secret-bundle-remove", p.json().ticket);
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(JSON.parse(read(paths.settingsFile)).secretBundles, { other: { path: "/opt/o", format: "json" } });
  assert.equal(lastWrite(c).kind, "secret-bundle-remove");
  const held = await start({ paths, a: { env: { PI_SECRET_BUNDLES: "op-shop:/opt/env-b:json" } } });
  const refused = await held.act("secret-bundle-add", { name: "op-shop", path: "/opt/b", format: "json" });
  assert.equal(refused.status, 400);
  assert.match(refused.json().error, /^PI_SECRET_BUNDLES already declares op-shop on this deployment/);
  assert.equal((await held.act("secret-bundle-add", { name: "x", path: "/opt/b", format: "yaml" })).json().error, "the format is dotenv or json: what the resolver prints, declared, because the worker never guesses it from the output");
});

/** A real fs whose reads of `path` fail with `code` while `armed()` says so. */
const failingReads = (path, code, armed = () => true) => ({ ...nodeFs, readFileSync: (p, ...rest) => {
  if (p === path && armed()) throw Object.assign(new Error(code), { code });
  return nodeFs.readFileSync(p, ...rest);
} });

test("secret-bundle-remove on a triggers file it cannot read says it cannot tell, and never that no project's jobs depend on it", async () => {
  const { paths } = deployment();
  writeFileSync(paths.settingsFile, `${JSON.stringify({ secretBundles: { "op-shop": { path: "/opt/b", format: "dotenv" } } }, null, 2)}\n`);
  writeFileSync(paths.triggersPath, `${JSON.stringify({ triggers: [], secretBundles: { "web-env": { profile: "op-shop", ref: "r", project: "web" } } }, null, 2)}\n`);
  const read = await (await start({ paths })).act("secret-bundle-remove", { name: "op-shop" });
  assert.ok(read.json().summary.join("\n").includes("The jobs of bundle web-env are refused pre-spend"), "the control: the file it can read");
  const c = await start({ paths, fs: failingReads(paths.triggersPath, "EACCES") });
  const p = await c.act("secret-bundle-remove", { name: "op-shop" });
  assert.equal(p.status, 200, p.text);
  const said = p.json().summary.join("\n");
  assert.ok(said.includes("The triggers file could not be read, so the jobs of any bundle naming it are refused pre-spend"), said);
  assert.ok(!said.includes("No bundle in triggers.json names it"), said);
});

for (const [name, body] of [["trigger-edit", { index: 2, flow: "review" }], ["trigger-delete", { index: 2 }]]) {
  test(`${name} on a triggers file it cannot read says so, and never that the file has no such row`, async () => {
    const { paths } = deployment();
    const row = { on: { type: "label", any: ["x"] }, run: { kind: "github", flow: "fix" } };
    writeFileSync(paths.triggersPath, `${JSON.stringify({ triggers: Array.from({ length: 13 }, () => row) }, null, 2)}\n`);
    const before = read(paths.triggersPath);
    const c = await start({ paths, fs: failingReads(paths.triggersPath, "EACCES") });
    const p = await c.act(name, body);
    assert.notEqual(p.status, 200, p.text);
    assert.match(p.json().error, /cannot be read \(EACCES\)|could not be read \(EACCES\)/);
    assert.doesNotMatch(p.text, /no trigger at row|have 0/);
    assert.equal(read(paths.triggersPath), before);
  });
}

for (const [what, text, says] of [
  ["a stray comma", `{\n  "triggers": [,\n    { "on": { "type": "label", "any": ["bug"] }, "run": { "kind": "github", "flow": "fix" } }\n  ]\n}\n`, "is not valid JSON"],
  ["a bare list", `[{ "on": { "type": "label", "any": ["bug"] }, "run": { "kind": "github", "flow": "fix" } }]\n`, "is not a JSON object"],
]) {
  test(`trigger-add on a triggers file with ${what} is refused at the preview, in words, with every byte kept`, async () => {
    const { paths } = deployment();
    writeFileSync(paths.triggersPath, text);
    const c = await start({ paths });
    const got = await c.act("trigger-add", { trigger: { kind: "label", labels: ["x"], flow: "f" } });
    assert.equal(got.status, 400, got.text);
    assert.equal(got.json().error, `rejected: the triggers file ${paths.triggersPath} ${says}, so its triggers cannot be kept; nothing was written. Fix the file, or move it aside to start from an empty one`);
    assert.equal(read(paths.triggersPath), text);
  });
}

for (const [what, text, says] of [
  ["a stray comma", `{ "windows": [,\n  { "scope": "*", "from": "01:00", "to": "02:00" }\n] }\n`, "is not valid JSON"],
  ["a bare list", `[{ "scope": "*", "from": "01:00", "to": "02:00" }]\n`, "is not a JSON object"],
  ["an object for windows", `{ "windows": {} }\n`, 'has a "windows" that is not a list'],
  ["a key written twice over an empty list", `{ "windows": [{ "scope": "*", "from": "01:00", "to": "02:00" }], "windows": [] }\n`, "has a key written twice"],
  // Issue #846: a doubled `version` whose last value reads as newer is broken, as the worker reads it, never "upgrade".
  ["a version written twice", `{ "version": 1, "version": 2, "windows": [] }\n`, "has a key written twice"],
  ["a version written twice beside a windows that is no list", `{ "version": 1, "version": 2, "windows": {} }\n`, "has a key written twice"],
  ["a windows written twice, the last no list", `{ "windows": [], "windows": {} }\n`, "has a key written twice"],
]) {
  test(`every pause window action on a pause-windows file with ${what} is refused at the preview, in words, with every byte kept`, async () => {
    const { paths } = deployment();
    writeFileSync(paths.pauseWindowsPath, text);
    const c = await start({ paths });
    const window = { scope: "*", from: "05:00", to: "06:00" };
    const added = await c.act("pause-window-add", window);
    assert.equal(added.status, 400, added.text);
    assert.equal(added.json().error, `rejected: the pause-windows file ${paths.pauseWindowsPath} ${says}, so its windows cannot be kept; nothing was written. Fix the file, or move it aside to start from an empty one`);
    const whole = await c.act("pause-windows", { windows: [window] });
    assert.equal(whole.status, 400, whole.text);
    assert.equal(whole.json().error, `the pause-windows file ${paths.pauseWindowsPath} ${says}, so its windows cannot be kept; nothing was changed. Fix the file, or move it aside to start from an empty one`);
    assert.doesNotMatch(whole.text, /windows? now/);
    for (const [action, body] of [["pause-window-edit", { index: 0, to: "07:00" }], ["pause-window-delete", { index: 0 }]]) {
      const one = await c.act(action, body);
      assert.equal(one.status, 400, one.text);
      assert.match(one.json().error, /the pause-windows file does not load, so one window of it cannot be changed; nothing was changed\. Fix the file, or move it aside to start from an empty one/);
      assert.doesNotMatch(one.text, /have 0/);
    }
    assert.equal(read(paths.pauseWindowsPath), text);
  });
}

test("the whole-list pause action on a file a newer release wrote says to upgrade, whatever shape its windows have", async () => {
  const { paths } = deployment();
  const text = '{ "version": 99, "windows": { "future": true } }\n';
  writeFileSync(paths.pauseWindowsPath, text);
  const c = await start({ paths });
  const got = await c.act("pause-windows", { windows: [{ scope: "*", from: "05:00", to: "06:00" }] });
  assert.equal(got.status, 409, got.text);
  assert.match(got.json().error, /written by a newer pi-dispatch/);
  for (const [action, body] of [["pause-window-edit", { index: 0, to: "07:00" }], ["pause-window-delete", { index: 0 }]]) {
    const one = await c.act(action, body);
    assert.match(one.json().error, /written by a newer pi-dispatch/, action);
    assert.doesNotMatch(one.json().error, /move it aside/, `${action}: that would lose what the newer release wrote`);
  }
  assert.equal(read(paths.pauseWindowsPath), text);
});

test("the whole-list pause action on a file that cannot be read refuses it, not as a file with no windows", async () => {
  const { paths } = deployment();
  rmSync(paths.pauseWindowsPath);
  mkdirSync(paths.pauseWindowsPath);
  const c = await start({ paths });
  const got = await c.act("pause-windows", { windows: [{ scope: "*", from: "05:00", to: "06:00" }] });
  assert.equal(got.status, 409, got.text);
  assert.match(got.json().error, /cannot be read \(EISDIR\); nothing was changed/);
});

test("trigger-add on a missing or empty triggers file still starts one", async () => {
  for (const before of [null, "", "\n"]) {
    const { paths } = deployment();
    if (before === null) rmSync(paths.triggersPath, { force: true });
    else writeFileSync(paths.triggersPath, before);
    const c = await start({ paths });
    const result = await c.both("trigger-add", { trigger: { kind: "label", labels: ["x"], flow: "f" } });
    assert.equal(result.confirm.status, 200, result.confirm.text);
    assert.equal(JSON.parse(read(paths.triggersPath)).triggers.length, 1);
  }
});

test("project-edit on a project a secret bundle names is refused at the preview with the planner's sentence, nothing written (#704)", async () => {
  const { paths } = deployment();
  writeFileSync(paths.triggersPath, `${JSON.stringify({ triggers: [], secretBundles: { shop: { profile: "op-shop", ref: "r", project: "web" } } }, null, 2)}\n`);
  const before = read(paths.projectsFile);
  const c = await start({ paths });
  const got = await c.act("project-edit", { id: "web", members: "github:acme/web\ngithub:acme/api" });
  assert.equal(got.status, 400, got.text);
  assert.equal(got.json().error, WP.planProjectEdit({ params: { id: "web", members: ["github:acme/web", "github:acme/api"] }, paths, env: {} }).refusal);
  assert.match(got.json().error, /secretBundles "shop" \(project web\) in .* names this project.*change the bundle in triggers\.json first\. Nothing was written/);
  assert.equal(read(paths.projectsFile), before);
});

test("a refusal is the tool's own sentence, before any ticket: a tool-proof trigger field, an unknown key, a bad index", async () => {
  const { paths } = deployment();
  const c = await start({ paths });
  const proof = await c.act("trigger-add", { trigger: { kind: "label", labels: ["x"], flow: "f", run: { maxCostUsd: "9" } } });
  assert.equal(proof.status, 400);
  // The planner's own sentence, with the form's own word for itself where the tool says its name (issue #737).
  assert.equal(proof.json().error, WP.planTriggerAdd({ params: { kind: "label", labels: ["x"], flow: "f", run: { maxCostUsd: "9" } }, paths, env: {}, tool: TRIGGER_FORM }).refusal);
  assert.match(proof.json().error, /^this form cannot set run\.maxCostUsd/);
  const colour = (await c.act("trigger-add", { trigger: { kind: "label", labels: ["x"], flow: "f", colour: "red" } })).json();
  assert.match(colour.error, /^this form does not take colour for a label trigger; it takes kind, flow, /);
  assert.ok(colour.html.includes("This form does not take colour for a label trigger") && !colour.html.includes("dispatch_trigger_add") && !proof.json().html.includes("dispatch_trigger_add"), "a person on the console is never told a pi tool's name");
  // The kind it was sent is never echoed (a caller's bytes never reach the sentence); the kinds it takes are named.
  const kind = (await c.act("trigger-add", { trigger: { kind: "<img>kind-canary", flow: "f" } })).json();
  assert.equal(kind.error, "unknown trigger kind: kind must be one of cron, label, comment, pull_request, issue");
  assert.ok(!kind.html.includes("kind-canary") && !kind.html.includes("<img"), kind.html);
  assert.match((await c.act("setting-set", { key: "nope", value: "1" })).json().error, /^unknown key 'nope'/);
  assert.match((await c.act("pause-window-delete", { index: 7 })).json().error, /no pause window row 8 \(have 1\)/);
  // A value the funnel's own parser refuses is refused at the preview (the dry run), with the parser's words.
  const bad = await c.act("pause-window-add", { scope: "*", from: "25:00", to: "02:00" });
  assert.equal(bad.status, 400);
  assert.match(bad.json().error, /^rejected: /);
  assert.equal(c.audit.rows.filter((r) => r.action === "write").length, 0, "no preview writes a row");
  // Issue #737: each refusal also carries the slot's bar, refused, with the sentence (its first letter capitalised)
  // and "Nothing was changed." added once, only where the sentence does not already say so.
  const bar = proof.json().html;
  assert.match(bar, /^<div class="banner banner--sm tone-refused" role="status">/);
  assert.ok(bar.includes("<p class=\"banner__t\">The change was refused</p>") && bar.includes("data-close"), bar);
  assert.ok(bar.includes(" Nothing was changed.</p>"), "the planner's sentence lacks it, so the bar adds it");
  const said = (await c.act("pause-window-delete", { index: 7 })).json().html;
  assert.ok(said.includes("No pause window row 8 (have 1). Nothing was changed.</p>"), said);
  const already = (await c.act("pause-window-delete", { index: -1 })).json();
  assert.match(already.error, /; nothing was changed$/);
  assert.equal(already.html.match(/nothing was changed/gi).length, 1, "never said twice");
});

// Human row numbers agree across the console's table, preview and Undo; hidden values retain their indexes.
// A change reads "key: <b>before</b> to <b>after</b>".
test("the console's Configuration sentences count rows from one, the change in words with its values in bold; machine indexes stay unchanged", async () => {
  const { paths } = deployment();
  const c = await start({ paths });
  const edit = (await c.act("trigger-edit", { index: 0, flow: "review" })).json();
  assert.deepEqual(edit.summary, ["Edit trigger row 1", "trigger row 1 (label) flow: triage to review"]);
  assert.ok(edit.html.includes("<p class=\"confirm__h\"><svg class=\"ic\" aria-hidden=\"true\"><use href=\"#i-done\"></use></svg>Edit trigger row 1</p><ul class=\"confirm__list\"><li>trigger row 1 (label) flow: <b>triage</b> to <b>review</b></li><li>New deliveries use the edited fields. Jobs already in line retain their queued fields; a job missing a narrowing this trigger now sets is refused before spend and must be re-run.</li><li>Audited as trigger-edit, with your name.</li></ul>"), edit.html);
  const venue = (await c.act("trigger-edit", { index: 0, flow: "review", model: "m1" })).json();
  assert.equal(venue.summary[1], "trigger row 1 (label) flow: triage to review, model: - to m1");
  assert.ok(venue.html.includes("<li>trigger row 1 (label) flow: <b>triage</b> to <b>review</b>, model: <b>-</b> to <b>m1</b></li>"), venue.html);
  // The bar's line is the planner's words exactly, with only the bold added.
  const barLine = /<ul class="confirm__list"><li>([^]*?)<\/li>/.exec(venue.html)[1].replace(/<\/?b>/g, "");
  assert.equal(barLine, venue.summary[1]);
  assert.match((await c.act("trigger-edit", { index: 0, flow: "x", model: "a b" })).json().error, /trigger row 1/, "the loader's sentence names the row the same way");
  assert.deepEqual((await c.act("trigger-delete", { index: 0 })).json().summary, ["Delete trigger row 1", "Remove trigger row 1 (label) flow: triage"]);
  const pw = (await c.act("pause-window-edit", { index: 0, to: "03:00" })).json().summary;
  assert.deepEqual(pw.slice(0, 2), ["Edit pause window row 1", "pause window row 1:"]);
  assert.match(pw[3], /^to \{"scope":"\*","from":"01:00","to":"03:00"/, "words, never an arrow");
  assert.equal((await c.act("pause-window-delete", { index: 0 })).json().summary[0], "Delete pause window row 1");
  assert.equal((await c.act("limit-edit", { index: 0, limit: { day: 20 } })).json().summary[0], "Edit scoped limit row 1");
  assert.equal((await c.act("limit-delete", { index: 0 })).json().summary[0], "Delete scoped limit row 1");
  // The pi tools' own planners, unchanged: the number a person counts by.
  assert.equal(WP.planTriggerDelete({ index: 0, paths }).plan.title, "Delete trigger #1");
  assert.equal(WP.planPauseWindowDelete({ index: 0, paths }).plan.title, "Delete pause window #1");
  assert.equal(WP.planLimitDelete({ index: 0, paths, env: {} }).plan.title, "Delete scoped limit #1");
});

// Issue #737: what a planner says beyond its first pair reaches the bar: an edit's venue, and a dollar
// key's warning lines, each a line of the bar as the planner wrote it, with nothing blank drawn between.
test("the bar shows every change and line the planner says: a trigger edit's backend pair, a dollar setting's warning", async () => {
  const { paths } = deployment();
  const c = await start({ paths, a: { env: { PI_BACKENDS: "local" } } });
  const edit = (await c.act("trigger-edit", { index: 0, flow: "review", backend: "local" })).json();
  assert.deepEqual(edit.summary, ["Edit trigger row 1", "trigger row 1 (label) flow: triage to review, backend: - to local"]);
  assert.ok(edit.html.includes("<ul class=\"confirm__list\"><li>trigger row 1 (label) flow: <b>triage</b> to <b>review</b>, backend: <b>-</b> to <b>local</b></li><li>New deliveries use the edited fields. Jobs already in line retain their queued fields; a job missing a narrowing this trigger now sets is refused before spend and must be re-run.</li><li>Audited as trigger-edit, with your name.</li></ul>"), edit.html);
  // No per-job cap anywhere, so a daily dollar cap leaves its window unbounded: the planner warns, never refuses.
  writeFileSync(paths.settingsFile, `${JSON.stringify({ maxTurns: 30 }, null, 2)}\n`);
  const s = (await c.act("setting-set", { key: "dailyCostUsd", value: "5" })).json();
  const planned = WP.planSettingSet({ key: "dailyCostUsd", value: "5", paths, env: { PI_BACKENDS: "local" } }).plan;
  assert.ok(planned.warning, "the fixture is one the planner warns about");
  assert.deepEqual(s.summary, ["Set dailyCostUsd", ...planned.summary], "the answer's summary is the planner's, blank line and all");
  const list = /<ul class="confirm__list">([^]*?)<\/ul>/.exec(s.html)?.[1] ?? "";
  assert.deepEqual(list.split("</li>").filter(Boolean).map((li) => li.replace(/^<li>/, "")), [
    String(html`dailyCostUsd: <b>${planned.changes[0][1]}</b> to <b>5</b>`),
    esc(`Warning: ${planned.warning}`),
    "Audited as setting-set, with your name.",
  ], "the pair in bold, then the warning, and no empty item for the planner's blank line");
});

// Issue #1356 (the WorkConfirm card): every bar ends its list with the audit log's name for the write, one row a job for
// an action over many, unless the action's own lines say it already (with where else it is logged).
test("every preview bar says what the audit log will call the write, and says it once", async () => {
  const { auditedAsText } = await import("../src/console/actions.mjs");
  const named = (n) => ACTIONS.find((a) => a.name === n);
  assert.equal(auditedAsText(named("retry-failed")), "Audited as failed-retry, with your name.", "the card's words");
  assert.equal(auditedAsText(named("retry-all-failed")), "Audited as failed-retry-all, one row a job, with your name.", "the card's bulk words");
  for (const a of ACTIONS) assert.match(auditedAsText(a), /^Audited as [a-z0-9-]+(, one row a job)?, with your name\.$/, `${a.name}: its kind is a word the audit log shows`);
  const { paths } = deployment();
  const c = await start({ paths });
  const items = (j) => (/<ul class="confirm__list">([^]*?)<\/ul>/.exec(j.html)?.[1] ?? "").split("</li>").filter(Boolean).map((li) => li.replace(/^<li>/, ""));
  const set = (await c.act("setting-set", { key: "maxTurns", value: "40" })).json();
  assert.equal(items(set).at(-1), "Audited as setting-set, with your name.", "last in the list");
  // An action that says its own keeps its own, and the bar says it once.
  const own = (await c.act("secret-profile-add", { name: "dev", path: "/opt/d.sh" })).json();
  assert.equal(items(own).filter((l) => l.startsWith("Audited as")).length, 1, items(own).join("\n"));
});

// Issue #737: every count a bar says goes through the one plural rule, its noun and its verb with
// it: "0 windows", "1 job waits", "1 more matches and is", "1 more held is", "1 byte", and a list of one is "It holds".
test("every count in a bar agrees with its words, singular, plural and zero alike", async () => {
  const { paths } = deployment();
  writeFileSync(paths.pauseWindowsPath, `${JSON.stringify({ windows: [] }, null, 2)}\n`);
  let queueCounts = [];
  let held = { rows: [], more: 0 };
  const fleet = { snapshot: async () => ({ queueCounts, held }) };
  let failed = { jobs: [], more: 0, examinedAll: true };
  const id = "a".repeat(32);
  const rm = {
    ...RM,
    planFailedBulk: async () => failed,
    planSteer: async ({ text }) => ({ plan: { jobId: "gh-s", id, mode: "steer", text, bytes: Buffer.byteLength(text), digest: sha256(text) } }),
  };
  const c = await start({ paths, a: { fleet, rm, readJobsData: async () => new Map(), killSwitchPlanFn: () => ({ urls: ["redis://h/0"], disagreement: null }) } });
  assert.deepEqual((await c.act("pause-windows", { windows: [{ scope: "*", from: "05:00", to: "06:00" }] })).json().summary, ["Replace the pause windows", "0 windows now, 1 after"]);
  const waiting = async (n) => {
    queueCounts = [{ queue: "pi-jobs", paused: true, counts: { waiting: n } }];
    return (await c.act("queue-resume", { queue: "pi-jobs" })).json().summary[1];
  };
  assert.match(await waiting(0), /^0 jobs wait to start in it \(pi-jobs\): /);
  assert.match(await waiting(1), /^1 job waits to start in it \(pi-jobs\): /);
  assert.match(await waiting(2), /^2 jobs wait to start in it \(pi-jobs\): /);
  const past = async (more, examinedAll) => {
    failed = { jobs: [{ jobId: "gh-a", queue: "pi-jobs", attemptsMade: 1, finishedOn: 1 }], more, examinedAll };
    return (await c.act("remove-all-failed", {})).json().summary.at(-1);
  };
  assert.equal(await past(1, true), "1 more matches and is not in this action (at most 100 per action)");
  assert.equal(await past(2, true), "2 more match and are not in this action (at most 100 per action)");
  // A scan that stopped short counts a floor: "at least", never "1 or more more".
  assert.equal(await past(1, false), "at least 1 more matches and is not in this action (at most 100 per action)");
  assert.equal(await past(3, false), "at least 3 more match and are not in this action (at most 100 per action)");
  assert.equal((await c.act("remove-failed", { jobId: "gh-a" })).json().summary[0], "Remove failed job gh-a on pi-jobs, 1 attempt");
  const heldMore = async (more) => {
    held = { rows: [{ jobId: "gh-h1", label: "jira" }], more };
    return (await c.act("cancel-all-held", {})).json();
  };
  const one = await heldMore(1);
  assert.equal(one.summary.at(-1), "1 more held is not in this action");
  assert.ok(one.html.includes("<li>1 more held is <b>not in this action</b></li>"), one.html);
  assert.equal((await heldMore(2)).summary.at(-1), "2 more held are not in this action");
  assert.match((await c.act("steer", { jobId: "gh-s", text: "x" })).json().summary[0], /\(message a{32}, 1 byte\)$/);
  assert.match((await c.act("steer", { jobId: "gh-s", text: "xy" })).json().summary[0], /\(message a{32}, 2 bytes\)$/);
  // A bulk list of one holds what one job holds, said as a single act's reserve is; its known half counts too.
  assert.equal(reserveText({ bulk: true, slots: 1, dollarsMicros: 1_500_000, unknown: 0 }), "It holds 1 job slot and $1.50 in each dollar window that applies.");
  assert.equal(reserveText({ bulk: true, slots: 3, dollarsMicros: 3_000_000, unknown: 1 }), "Together they hold 3 job slots and $3.00 for the 2 jobs whose reserve is known in each dollar window that applies; the reserve of 1 job is unknown (its data could not be read), so the total is at least this.");
  assert.equal(reserveText({ bulk: true, slots: 2, dollarsMicros: 1_500_000, unknown: 1 }), "Together they hold 2 job slots and $1.50 for the 1 job whose reserve is known in each dollar window that applies; the reserve of 1 job is unknown (its data could not be read), so the total is at least this.");
});

// Issue #737: a resolver's add over one of the same name and its removal name it in words, "dev: /opt/d.sh",
// where an arrow stood; the bar draws the planner's lines, each one item, the blank one between them none.
test("a resolver's replace and removal are said in words in the bar, never an arrow, one item per line", async () => {
  const { paths } = deployment();
  writeFileSync(paths.settingsFile, `${JSON.stringify({ secretProfiles: { prod: "/opt/r" }, secretBundles: { "op-shop": { path: "/opt/b", format: "dotenv" } } }, null, 2)}\n`);
  const c = await start({ paths });
  const items = (j) => (/<ul class="confirm__list">([^]*?)<\/ul>/.exec(j.html)?.[1] ?? "").split("</li>").filter(Boolean).map((li) => li.replace(/^<li>/, ""));
  const removed = (await c.act("secret-profile-remove", { name: "prod" })).json();
  assert.deepEqual(items(removed), ["prod: …/r", "No trigger in the triggers file names this profile, so none of its jobs depend on it.", "The resolver script stays on disk; only the declaration goes.", "Audited as secret-profile-remove."]);
  const bundleGone = (await c.act("secret-bundle-remove", { name: "op-shop" })).json();
  assert.deepEqual(items(bundleGone), ["op-shop: …/b (dotenv)", "No bundle in triggers.json names it, so no project&#39;s jobs depend on it.", "The resolver script stays on disk; only the declaration goes.", "Audited as secret-bundle-remove."]);
  const replaced = (await c.act("secret-profile-add", { name: "prod", path: "/opt/r2" })).json();
  assert.ok(items(replaced).includes("This replaces the current resolver, prod: …/r"), items(replaced).join("\n"));
  const bundleReplaced = (await c.act("secret-bundle-add", { name: "op-shop", path: "/opt/b2", format: "json" })).json();
  assert.ok(items(bundleReplaced).includes("This replaces the current resolver, op-shop: …/b (dotenv)"), items(bundleReplaced).join("\n"));
  for (const j of [removed, bundleGone, replaced, bundleReplaced]) assert.ok(!items(j).includes(""), "a blank planner line is no item");
});

// Issue #737: a body key no preview reads is refused by name, before any planner runs or any ticket is issued.
test("a body key the action does not take is refused 400 by name, with the fields it does take, and never its value", async () => {
  const { paths } = deployment();
  const c = await start({ paths, a: { fleet: { snapshot: async () => ({}) } } });
  const before = read(paths.triggersPath);
  const named = await c.act("trigger-delete", { index: 0, colour: "red-canary" });
  assert.equal(named.status, 400);
  assert.equal(named.json().error, "trigger-delete takes index, becauseRun only; colour is not one of them, so nothing was changed");
  assert.equal((await c.act("pause-window-add", { scope: "*", from: "01:00", to: "02:00", tz: "UTC", weekday: "mon" })).json().error, "pause-window-add takes scope, from, to, tz, days, dateFrom, dateTo, becauseRun only; weekday is not one of them, so nothing was changed");
  assert.equal((await c.act("fleet-pause", { all: true })).json().error, "fleet-pause takes no fields; it refuses all, so nothing was changed");
  assert.equal((await c.act("trigger-delete", { index: 0, ticket: "t" })).json().error, "trigger-delete takes index, becauseRun only; ticket is not one of them, so nothing was changed", "a ticket belongs to the confirm");
  for (const key of ["a b", "x".repeat(41), "__proto__", "c\u202eolour", "<img src=x>", "<b>", "a<b", "x>"]) {
    const res = await c.post("/api/act/trigger-delete/preview", JSON.parse(`{"index":0,${JSON.stringify(key)}:"value-canary"}`), { cookie: c.op });
    assert.equal(res.status, 400, JSON.stringify(key));
    assert.equal(res.json().error, "trigger-delete takes index, becauseRun only; a field it was sent is not one of them, so nothing was changed", JSON.stringify(key));
    assert.ok(!res.text.includes("value-canary") && !res.text.includes("<img") && !res.text.includes("<b>") && !res.text.includes("&lt;"), "neither the key nor its value is echoed");
  }
  // A key holding a markup character is never a name, whatever else it holds.
  for (const key of ["<b>", "a<b", "x>", "a>b", "<"]) assert.equal(fieldNamed(key), UNNAMED_FIELD, JSON.stringify(key));
  assert.equal(fieldNamed("colour"), "colour");
  assert.ok(!named.text.includes("red-canary"));
  assert.match(named.json().html, /tone-refused/);
  // The bar names the action and the fields as code (issue #737), so its first word is never "Trigger-delete" or
  // "Setting-set": the JSON's sentence starts with the action's own name, and capitalising that names no action.
  assert.ok(named.json().html.includes('<p class="banner__s"><span class="code">trigger-delete</span> takes <span class="code">index</span>, <span class="code">becauseRun</span> only; <span class="code">colour</span> is not one of them, so nothing was changed.</p>'), named.json().html);
  const setting = (await c.act("setting-set", { key: "maxTurns", value: "40", colour: "red" })).json();
  assert.equal(setting.error, "setting-set takes key, value, becauseRun only; colour is not one of them, so nothing was changed");
  assert.ok(setting.html.includes('<span class="code">setting-set</span> takes <span class="code">key</span>, <span class="code">value</span>, <span class="code">becauseRun</span> only;') && !setting.html.includes("Setting-set"), setting.html);
  assert.ok((await c.act("fleet-pause", { all: true })).json().html.includes('<span class="code">fleet-pause</span> takes no fields; it refuses <span class="code">all</span>, so nothing was changed.</p>'));
  const unnamed = (await c.post("/api/act/trigger-delete/preview", { index: 0, "a b": 1 }, { cookie: c.op })).json();
  assert.ok(unnamed.html.includes("only; a field it was sent is not one of them, so nothing was changed.</p>"), "an unnamed field is plain words, not code");
  assert.equal(read(paths.triggersPath), before, "nothing was written");
  assert.equal(c.audit.rows.filter((r) => r.action === "write").length, 0, "no row: a preview is not audited");
});

// Issue #673: the console's setting-set refuses a model or provider outside the id shape at the preview (the dry run
// through the worker's writeOverlay), with the shape's sentence, never the value, and writes nothing.
test("setting-set: a model or provider outside the id shape is refused at the preview with the shape's sentence, nothing written (#673)", async () => {
  const { paths } = deployment();
  const c = await start({ paths });
  const before = readFileSync(paths.settingsFile, "utf8");
  for (const [key, bad, says] of [
    ["model", "Claude Sonnet", "model must be a model id of 1 to 64 characters: letters, digits and . _ - : / @, starting with a letter or digit (or ~ or @ then one)"],
    ["model", "a~b", "model must be a model id of 1 to 64 characters: letters, digits and . _ - : / @, starting with a letter or digit (or ~ or @ then one)"],
    ["provider", "a/b", "provider must be a provider id of 1 to 64 characters: letters, digits, dot, dash and underscore, starting with a letter or digit"],
  ]) {
    const res = await c.act("setting-set", { key, value: bad });
    assert.equal(res.status, 400, res.text);
    assert.equal(res.json().error, `rejected: ${says}`, `${key} ${bad}`);
  }
  assert.equal(readFileSync(paths.settingsFile, "utf8"), before, "nothing written");
  assert.equal(c.audit.rows.filter((r) => r.action === "write").length, 0, "no preview writes a row");
});

test("a stale ticket (the file changed after the preview) is refused 409, the file keeps the other writer's bytes, rows ok then failed", async () => {
  const { paths } = deployment();
  const c = await start({ paths });
  const p = (await c.act("setting-set", { key: "maxTurns", value: "41" })).json();
  const theirs = `${JSON.stringify({ maxTurns: 99 }, null, 2)}\n`;
  writeFileSync(paths.settingsFile, theirs);
  const res = await c.confirm("setting-set", p.ticket);
  assert.equal(res.status, 409, res.text);
  assert.equal(read(paths.settingsFile), theirs);
  const [ok, failed] = c.audit.rows.slice(-2);
  assert.deepEqual([ok.outcome, failed.outcome, failed.ticket], ["ok", "failed", ok.ticket]);
  assert.equal(failed.kind, "setting-set");
});

test("a ticket is single use, bound to its session and its action", async () => {
  const { paths } = deployment();
  const c = await start({ paths });
  const other = await c.cookieFor(OP_TOKEN);
  const p = (await c.act("trigger-delete", { index: 0 })).json();
  const stolen = await c.confirm("trigger-delete", p.ticket, other);
  assert.equal(stolen.status, 409);
  assert.match(stolen.json().error, /another sign-in/);
  const p2 = (await c.act("trigger-delete", { index: 0 })).json();
  const wrongAction = await c.confirm("limit-delete", p2.ticket);
  assert.equal(wrongAction.status, 409);
  assert.match(wrongAction.json().error, /another action/);
  assert.equal(JSON.parse(read(paths.triggersPath)).triggers.length, 1, "nothing was deleted");
  assert.equal(c.audit.rows.at(-1).outcome, "refused");
  // The slot's bar for a ticket refusal: attention, Preview again (a new preview is a new ticket), nothing changed.
  for (const r of [stolen, wrongAction]) {
    const bar = r.json().html;
    assert.match(bar, /tone-attention/);
    assert.ok(bar.includes("This confirmation cannot be used") && bar.includes(`data-again>`) && bar.includes(">Preview again</button>"), bar);
    assert.ok(bar.includes("Preview the change again and confirm the new preview. Nothing was changed.</p>"), bar);
  }
  assert.equal(c.sessions.flashes.length, 0, "a refused confirm leaves no banner");
});

test("an audit append failure refuses the confirm 500 and the file is untouched", async () => {
  const { paths } = deployment();
  const c = await start({ paths });
  const before = read(paths.triggersPath);
  const p = (await c.act("trigger-delete", { index: 0 })).json();
  c.audit.failNext = 1;
  const res = await c.confirm("trigger-delete", p.ticket);
  assert.equal(res.status, 500);
  assert.equal(res.json().error, AUDIT_FAILED);
  assert.equal(read(paths.triggersPath), before);
  // Failed, and Close alone: nothing in the page fixes a log directory, but a bar with no button kept the slot open, and
  // the panel it held still, until a reload.
  const bar = res.json().html;
  assert.match(bar, /tone-failed/);
  assert.ok(bar.includes("<p class=\"banner__t\">The audit log could not be written</p>"), bar);
  assert.deepEqual(bar.match(/<button[^>]*>[^<]*<\/button>/g), ['<button class="btn btn--sm" type="button" data-close>Close</button>'], "Close, and nothing that retries");
  assert.equal(bar.match(/nothing was changed/gi).length, 1, "the sentence says it, so the bar adds nothing");
  assert.equal(c.sessions.flashes.length, 0);
});

test("a write that may still run when Valkey wakes does not say nothing was changed, and offers Look again", async () => {
  const { paths } = deployment();
  const fleet = { snapshot: async () => ({}), cancelActive: async () => { throw Object.assign(new Error("Command timed out"), { code: "ETIMEDOUT", valkeyMayStillRun: true }); } };
  const c = await start({ paths, a: { fleet } });
  const threw = await c.both("cancel-active", { jobId: "gh-1" });
  assert.equal(threw.confirm.status, 500);
  assert.equal(threw.confirm.json().error, "Valkey did not confirm the cancel-active change, so it may or may not have been made. Look again once Valkey answers; the console's log has the reason");
  const bar = threw.confirm.json().html;
  assert.doesNotMatch(bar, /nothing was changed/i);
  assert.match(bar, /data-reload>Look again</);
});

test("a write that throws at the confirm refuses 500 with Close, the slot's one way out, as every refusal bar has", async () => {
  const { paths } = deployment();
  const fleet = { snapshot: async () => ({}), cancelActive: async () => { throw Object.assign(new Error("boom"), { code: "EBOOM" }); } };
  const c = await start({ paths, a: { fleet } });
  const threw = await c.both("cancel-active", { jobId: "gh-1" });
  assert.equal(threw.confirm.status, 500);
  // The answer's own sentence, its tail pinned (one act, one call: it threw before it did anything).
  assert.equal(threw.confirm.json().error, "the cancel-active change could not be made; nothing was changed, and the console's log has the reason");
  const bar = threw.confirm.json().html;
  assert.ok(bar.includes("tone-failed") && bar.includes("<p class=\"banner__t\">The change could not be made</p>"), bar);
  assert.deepEqual(bar.match(/<button[^>]*>[^<]*<\/button>/g), ['<button class="btn btn--sm" type="button" data-close>Close</button>'], bar);
  // Every refusal state the slot can show offers exactly one step, so no refusal leaves the slot open with nothing to
  // press (the script closes the slot on Close and Cancel, previews again on Preview again and Try again, reloads on
  // Look again).
  const { REFUSAL_STATES, refusalHtml } = await import("../src/console/confirm-view.mjs");
  for (const state of Object.keys(REFUSAL_STATES)) {
    const drawn = String(refusalHtml({ where: "confirm", sentence: "s", status: 409, state }));
    assert.equal(drawn.match(/<button /g)?.length ?? 0, 1, `${state}: one button`);
    assert.match(drawn, / data-(?:close|again|reload)>/, `${state}: one the script wires`);
  }
});

// A planner's answer may carry a field named `state` for something else (a job's BullMQ state): the bar's state comes
// from the slot's own set alone, so such a refusal is drawn as refused, never as a bar the slot has no state for.
test("a planner refusal whose state field is no slot state still draws the refused bar, never a thrown preview", async () => {
  const action = { name: "probe", kind: "probe", fields: [], needs: [], async preview() { return { refusal: "the job is active, so it cannot be removed", state: "active" }; } };
  const ctx = { deps: { log() {}, actionDeps: {} }, session: { id: "s", name: "ops", role: "operator" }, body: {}, json: (status, obj) => ({ status, obj }) };
  const got = await previewAction(ctx, action);
  assert.equal(got.status, 400);
  assert.match(got.obj.html, /The change was refused/);
});

// Issue #737: "Nothing was changed." only where it is true. A refusal that can come after part of the write
// was made is the action's own `partial`, never a reading of its words, and its bar offers Look again.
test("a refusal that can follow a write never says nothing was changed: the kill switch's partial pause, a switch that throws, and bulk applies that throw part-way offer Look again", async () => {
  const { paths } = deployment();
  let answer = null;
  const cancelled = [];
  const held = [{ jobId: "gh-h1", label: "jira" }, { jobId: "gh-h2", label: "jira" }, { jobId: "gh-h3", label: "jira" }];
  const fleet = {
    snapshot: async () => ({ held: { rows: held } }),
    pause: async () => {
      if (answer === "throw") throw Object.assign(new Error("lost"), { code: "ECONNRESET" });
      return answer;
    },
  };
  const rm = {
    ...RM,
    cancelHeldJob: async ({ jobId }) => {
      if (jobId === "gh-h2") throw Object.assign(new Error("down"), { code: "ECONNRESET" });
      cancelled.push(jobId);
      return { ok: true };
    },
  };
  const c = await start({ paths, a: { fleet, rm, killSwitchPlanFn: () => ({ urls: ["redis://a/0", "redis://b/0"], disagreement: null }) } });
  const mayHave = (bar) => {
    assert.ok(!/nothing was changed/i.test(bar), `never "nothing was changed": ${bar}`);
    assert.ok(bar.includes(` ${PARTIAL_NOTE}</p>`) && bar.includes('<p class="banner__t">The change did not finish</p>') && bar.includes('data-reload>Look again</button>'), bar);
    assert.match(bar, /^<div class="banner banner--sm tone-attention" role="status">/);
  };
  // One Valkey took the pause, the other stopped part-way: part of the fleet IS paused.
  answer = { results: [{ shown: "redis://a/0", res: { ok: true, queues: ["pi-jobs"] } }, { shown: "redis://b/0", res: { unreachable: "down", partial: { done: ["pi-jobs@m1"], failed: "pi-jobs@m2" } } }] };
  const part = await c.both("fleet-pause", {});
  assert.equal(part.confirm.status, 409);
  assert.equal(part.confirm.json().error, "done on redis://a/0; stopped after pi-jobs@m1, failed at pi-jobs@m2 on redis://b/0. The kill switch did not reach every queue. Look at the fleet and try again");
  mayHave(part.confirm.json().html);
  // One Valkey took the pause and the other never answered: part of the fleet IS paused, with no loop
  // stopped part-way to say so, so the Valkey that answered ok alone makes it partial.
  answer = { results: [{ shown: "redis://a/0", res: { ok: true, queues: ["pi-jobs"] } }, { shown: "redis://b/0", res: { unreachable: "down" } }] };
  const half = (await c.both("fleet-pause", {})).confirm;
  assert.equal(half.status, 409);
  assert.equal(half.json().error, "done on redis://a/0; could not reach redis://b/0. The kill switch did not reach every queue. Look at the fleet and try again");
  mayHave(half.json().html);
  // A loop that failed at its first queue: that queue's state is unknown (the error came back, not the state).
  answer = { results: [{ shown: "redis://a/0", res: { unreachable: "down", partial: { done: [], failed: "pi-jobs" } } }] };
  mayHave((await c.both("fleet-pause", {})).confirm.json().html);
  // The switch itself threw: what it reached is unknown.
  answer = "throw";
  const lost = (await c.both("fleet-pause", {})).confirm;
  assert.equal(lost.status, 409);
  assert.equal(lost.json().error, "the kill switch stopped with an error (ECONNRESET) before it said which queues it reached. Look at the fleet and try again");
  mayHave(lost.json().html);
  // No Valkey's loop started (every one unreachable before it): nothing changed, and the bar says so.
  answer = { results: [{ shown: "redis://a/0", res: { unreachable: "down" } }] };
  const untouched = (await c.both("fleet-pause", {})).confirm.json().html;
  assert.ok(untouched.includes("The change did not go through") && untouched.includes(" Nothing was changed.</p>") && untouched.includes("data-reload>"), untouched);
  // A bulk apply that throws at its second job: the first was cancelled.
  const bulk = (await c.both("cancel-all-held", {})).confirm;
  assert.equal(bulk.status, 500);
  assert.deepEqual(cancelled, ["gh-h1"], "the job before the throw was acted on");
  assert.equal(bulk.json().error, "the cancel-all-held change failed before it finished; the console's log has the reason");
  mayHave(bulk.json().html);
  // The same for a read-model funnel that throws part-way through a retry list.
  const jobs = ["gh-a", "gh-b"].map((jobId, i) => ({ jobId, queue: "pi-jobs", attemptsMade: 1, finishedOn: i + 1 }));
  const r = await start({ paths, a: { rm: { ...RM, planFailedBulk: async () => ({ jobs, more: 0 }), retryFailedJobs: async () => { throw Object.assign(new Error("closed"), { code: "ECONNRESET" }); } }, readJobsData: async () => new Map() } });
  const retry = (await r.both("retry-all-failed", {})).confirm;
  assert.equal(retry.status, 500);
  mayHave(retry.json().html);
  assert.equal(c.sessions.flashes.length + r.sessions.flashes.length, 0, "no banner over a write that did not finish");
});

// Issue #842: a write Valkey took and did not answer. The kill switch says which queues are known switched and which
// are not; a one-queue switch, a steer and a failed-job action say "may or may not", never "nothing was changed".
test("a confirm whose write was sent and not answered names what is known and what is not: the kill switch, one queue, a steer, a failed job (#842)", async () => {
  const { paths } = deployment();
  let answer = null;
  let queueAnswer = null;
  let steerAnswer = null;
  let retryAnswer = null;
  const id = "a".repeat(32);
  const fleet = {
    snapshot: async (opts) => ({ queueCounts: [{ queue: opts?.queue ?? "pi-jobs", paused: false, counts: {} }], held: { rows: [] } }),
    pause: async () => answer,
    resume: async () => answer,
    pauseQueue: async () => queueAnswer,
  };
  const rm = {
    ...RM,
    planSteer: async ({ text }) => ({ plan: { jobId: "gh-s", id, mode: "steer", text, bytes: 1, digest: sha256(text) } }),
    enqueueSteer: async () => steerAnswer,
    planFailedBulk: async () => ({ jobs: [{ jobId: "gh-f", queue: "pi-jobs", attemptsMade: 1, finishedOn: 5 }], more: 0, examinedAll: true }),
    retryFailedJob: async () => retryAnswer,
  };
  const c = await start({ paths, a: { fleet, rm, readJobsData: async () => new Map(), killSwitchPlanFn: () => ({ urls: ["redis://a/0"], disagreement: null }) } });
  const mayHave = (res) => {
    const bar = res.json().html;
    assert.equal(res.status, 409, res.text);
    assert.ok(!/nothing was changed/i.test(bar), `never "nothing was changed": ${bar}`);
    assert.ok(bar.includes(` ${PARTIAL_NOTE}</p>`) && bar.includes('<p class="banner__t">The change did not finish</p>') && bar.includes("data-reload>Look again</button>"), bar);
  };
  // A pause: one queue answered, one was sent and not answered, one was refused before it was sent.
  answer = { results: [{ shown: "redis://a/0", res: { unreachable: "Command timed out", partial: { done: ["pi-jobs"], failed: "pi-jobs@m1", error: "Command timed out", unconfirmed: ["pi-jobs@m1"], refused: ["pi-jobs@m2"], notTried: [] }, incomplete: "the scan for the deployment's queues did not finish" } }] };
  const paused = (await c.both("fleet-pause", {})).confirm;
  assert.equal(paused.json().error, "the list of queues may be short: not confirmed for pi-jobs@m1 (the pause may or may not have been made); not paused: pi-jobs@m2; paused: pi-jobs on redis://a/0. The kill switch did not reach every queue: a pause was sent that may or may not have been made. Other queues may exist and were not paused: pause the fleet again once Valkey answers");
  mayHave(paused);
  assert.ok(!paused.json().error.includes("Command timed out"), "queue names only, never a client's words");
  // The audit row keeps the start of the sentence, which is why the list that may be short (issue #964) and then the
  // queues, those not known first, come first (issue #1064): each list with what it means, and the Valkey after them.
  const row = c.audit.rows.at(-1);
  assert.deepEqual([row.outcome, paused.json().error.startsWith(row.reason), row.reason.includes("not confirmed for pi-jobs@m1 (the pause may or may not have been made)"), row.reason.includes("may be short"), row.reason.includes("not paused: pi-jobs@m2; paused: pi-jobs on redis://a/0")], ["failed", true, true, true, true], row.reason);
  // Issue #964: over a set that may be short with nothing sent and unanswered, the sentence does not say a pause may or
  // may not have been made.
  answer = { results: [{ shown: "redis://a/0", res: { unreachable: "refused", partial: { done: ["pi-jobs"], failed: "pi-jobs@m2", error: "refused", unconfirmed: [], refused: ["pi-jobs@m2"], notTried: [] }, blind: "registry down" } }] };
  assert.equal((await c.both("fleet-pause", {})).confirm.json().error, "the list of queues may be short: not paused: pi-jobs@m2; paused: pi-jobs on redis://a/0. The kill switch did not reach every queue. Other queues may exist and were not paused: pause the fleet again once Valkey answers");
  // A resume stops at the first lost answer: nothing known resumed, one not known, the rest not tried.
  answer = { results: [{ shown: "redis://a/0", res: { unreachable: "Command timed out", partial: { done: [], failed: "pi-jobs", error: "Command timed out", unconfirmed: ["pi-jobs"], refused: [], notTried: ["pi-jobs@m1", "pi-jobs@m2"] } } }] };
  const resumed = (await c.both("fleet-resume", {})).confirm;
  assert.equal(resumed.json().error, "not confirmed for pi-jobs (the resume may or may not have been made); not tried: pi-jobs@m1, pi-jobs@m2; resumed: none on redis://a/0. The kill switch did not reach every queue: a resume was sent that may or may not have been made. Look at the fleet and try again");
  mayHave(resumed);
  // Every queue refused before anything was sent: nothing changed, and the bar says so.
  answer = { results: [{ shown: "redis://a/0", res: { unreachable: "down", partial: { done: [], failed: "pi-jobs", error: "down", unconfirmed: [], refused: ["pi-jobs"], notTried: [] } } }] };
  const untouched = (await c.both("fleet-pause", {})).confirm.json();
  assert.equal(untouched.error, "not paused: pi-jobs; paused: none on redis://a/0. The kill switch did not reach every queue. Look at the fleet and try again");
  assert.ok(untouched.html.includes("The change did not go through") && untouched.html.includes(" Nothing was changed.</p>"), untouched.html);
  // Issue #1014: a queue Valkey answered with an error after the script may have run is said as it reads now, never
  // as not paused, and the bar says part of the fleet may have changed. An entry that is not a queue name and one of
  // the two words is left out, so a client's words never reach the sentence or the audit row.
  answer = { results: [{ shown: "redis://a/0", res: { unreachable: "WRONGTYPE Operation against a key holding the wrong kind of value script: b4514f4b39660691beec2ab3023b9b46b093b439, on @user_script:57.", partial: { done: [], failed: "pi-jobs", error: "WRONGTYPE", unconfirmed: [], refused: [], notTried: [], errored: [{ queue: "pi-jobs", reads: "paused" }, { queue: "pi-jobs@m1", reads: "WRONGTYPE script" }] } } }] };
  const answered = (await c.both("fleet-pause", {})).confirm;
  assert.equal(answered.json().error, "answered with an error for pi-jobs (reads paused now); confirmed paused: none on redis://a/0. The kill switch did not reach every queue: Valkey answered a pause with an error. Look at the fleet and try again", "beside a queue that reads paused, the known ones are said as confirmed");
  mayHave(answered);
  assert.ok(c.audit.rows.at(-1).reason.startsWith("answered with an error for pi-jobs (reads paused now); confirmed paused: none on redis://a/0"), c.audit.rows.at(-1).reason);
  // One queue: the reader's own sentence, kept partial.
  queueAnswer = { invalid: RM.queueSwitchErrored("pi-jobs@m1", true, "paused"), partial: true };
  const one = (await c.both("queue-pause", { queue: "pi-jobs@m1" })).confirm;
  assert.equal(one.json().error, "Valkey answered the pause of pi-jobs@m1 with an error; it reads paused now. Look at the fleet");
  mayHave(one);
  assert.equal(switchPartialWords({ done: ["q1"], failed: "q2" }, true), "stopped after q1, failed at q2", "a result without the lists keeps its sentence");
  // One queue: the reader's own sentence, kept partial.
  queueAnswer = { invalid: RM.queueSwitchUnconfirmed("pi-jobs@m1", true), partial: true };
  const queue = (await c.both("queue-pause", { queue: "pi-jobs@m1" })).confirm;
  assert.equal(queue.json().error, "the pause of pi-jobs@m1 may or may not have been made: Valkey did not answer it within the bound. Look at the fleet once Valkey answers");
  mayHave(queue);
  // One that never reached Valkey still says nothing was changed.
  queueAnswer = { unreachable: "refused before send" };
  assert.deepEqual([(await c.both("queue-pause", { queue: "pi-jobs@m1" })).confirm].map((r) => [r.status, r.json().error]), [[503, VALKEY_UNREACHABLE]]);
  // A steer and a failed job's retry: the funnel's sentence, partial.
  steerAnswer = { invalid: `message ${id} may or may not have been sent: Valkey took it and did not answer within the bound; the run's inbox shows it once Valkey answers (job gh-s)`, partial: true };
  mayHave((await c.both("steer", { jobId: "gh-s", text: "x" })).confirm);
  // A refusal a funnel marks partial keeps the mark, whichever of its three spellings carries it.
  for (const spelled of ["refusal", "refused"]) {
    steerAnswer = { [spelled]: "the message may have been sent before the run closed its inbox", partial: true };
    mayHave((await c.both("steer", { jobId: "gh-s", text: "x" })).confirm);
  }
  retryAnswer = { jobId: "gh-f", invalid: "the retry may or may not have been made: Valkey took it and did not answer within the bound; look at the fleet once Valkey answers (job gh-f)", partial: true };
  mayHave((await c.both("retry-failed", { jobId: "gh-f" })).confirm);
  assert.equal(c.sessions.flashes.length, 0, "no banner over a write that is not known to have been made");
});

// Issue #842: a stop of the console waits for the confirms in flight, and one it has to cut gets its outcome row.
test("a confirm is a write in flight until it has answered: a stop that cuts it appends its outcome row, one per job for a bulk action, and a confirm that answered leaves nothing (#842)", async () => {
  const { paths } = deployment();
  const writes = makeWritesInFlight();
  let release = null;
  const never = () => new Promise((resolve) => (release = resolve));
  const jobs = ["gh-a", "gh-b"].map((jobId, i) => ({ jobId, queue: "pi-jobs", attemptsMade: 1, finishedOn: i + 1 }));
  let pauseAnswer = never;
  const fleet = { snapshot: async () => ({ queueCounts: [], held: { rows: [] } }), pause: () => pauseAnswer() };
  const rm = { ...RM, planFailedBulk: async () => ({ jobs, more: 0, examinedAll: true }), removeFailedJobs: never };
  const c = await start({ paths, writes, a: { fleet, rm, readJobsData: async () => new Map(), killSwitchPlanFn: () => ({ urls: ["redis://a/0"], disagreement: null }) } });
  assert.equal(STOPPED_UNCONFIRMED, "the console stopped before this change answered, so it may or may not have been made; look at the fleet");
  // One change, sent and never answered.
  let ticket = (await c.act("fleet-pause", {})).json().ticket;
  assert.equal(writes.size(), 0, "a preview is no write");
  let pending = c.confirm("fleet-pause", ticket);
  await until(async () => writes.size() === 1 && c.audit.rows.at(-1)?.kind === "fleet-pause");
  const ok = c.audit.rows.at(-1);
  assert.equal(ok.outcome, "ok");
  assert.equal(writes.abandon(), 1);
  const cut = c.audit.rows.at(-1);
  assert.deepEqual([cut.kind, cut.outcome, cut.reason, cut.ticket, cut.target], ["fleet-pause", "failed", STOPPED_UNCONFIRMED, ok.ticket, ok.target], "the same ticket, so a reader takes this row as the write's outcome");
  assert.equal(writes.abandon(), 0, "and it is cut once");
  release({ results: [{ shown: "redis://a/0", res: { ok: true, queues: ["pi-jobs"] } }] });
  await pending;
  // A bulk action: which jobs it had reached is not known, so each job gets the row.
  ticket = (await c.act("remove-all-failed", {})).json().ticket;
  pending = c.confirm("remove-all-failed", ticket);
  await until(async () => writes.size() === 1 && c.audit.rows.filter((r) => r.kind === "failed-remove-all").length === 2);
  assert.equal(writes.abandon(), 1);
  assert.deepEqual(c.audit.rows.filter((r) => r.kind === "failed-remove-all").map((r) => [r.target, r.outcome, r.reason ?? null]), [["gh-a", "ok", null], ["gh-b", "ok", null], ["gh-a", "failed", STOPPED_UNCONFIRMED], ["gh-b", "failed", STOPPED_UNCONFIRMED]]);
  release({ results: [] });
  await pending;
  // A confirm that answers is no longer in flight, and a stop after it writes nothing.
  pauseAnswer = async () => ({ results: [{ shown: "redis://a/0", res: { ok: true, queues: ["pi-jobs"] } }] });
  const rows = c.audit.rows.length;
  assert.equal((await c.both("fleet-pause", {})).confirm.status, 200);
  // Its intent and its receipt (issue #1072), and no row of a cut.
  assert.deepEqual([writes.size(), writes.abandon(), c.audit.rows.length], [0, 0, rows + 2]);
  // A confirm refused before its `ok` row (a ticket nobody issued) has no outcome to record.
  assert.equal((await c.confirm("fleet-pause", "no-such-ticket")).status, 409);
  assert.equal(writes.size(), 0);
  // `idle` resolves only once a confirm in flight has answered.
  pauseAnswer = never;
  ticket = (await c.act("fleet-pause", {})).json().ticket;
  pending = c.confirm("fleet-pause", ticket);
  await until(async () => writes.size() === 1);
  let idle = false;
  const waiting = writes.idle().then(() => (idle = true));
  await sleep(50);
  assert.equal(idle, false, "the stop is still waiting");
  release({ results: [{ shown: "redis://a/0", res: { ok: true, queues: ["pi-jobs"] } }] });
  await waiting;
  assert.equal((await pending).status, 200);
  // An agent session's cut row carries the fixed word every agent refusal does, never the operator's sentence.
  const agent = await c.cookieFor(AGENT_TOKEN);
  ticket = (await c.act("fleet-pause", {}, agent)).json().ticket;
  assert.equal(typeof ticket, "string");
  pending = c.confirm("fleet-pause", ticket, agent);
  await until(async () => writes.size() === 1 && c.audit.rows.at(-1)?.actor?.role === "agent");
  const abandoned = writes.abandon();
  const cutRow = [c.audit.rows.at(-1).outcome, c.audit.rows.at(-1).reason];
  // The confirm is let go before anything is asserted of it, so a wrong row fails here and holds nothing open.
  release({ results: [{ shown: "redis://a/0", res: { ok: true, queues: ["pi-jobs"] } }] });
  await pending;
  assert.equal(abandoned, 1);
  // Issue #961: a write the stop cut was sent and is not known, which "refused" did not say.
  assert.deepEqual(cutRow, ["failed", "action-unconfirmed"]);
  // A cut row the audit log cannot take is said in the console's log and stops nothing: the next confirm is still cut.
  ticket = (await c.act("fleet-pause", {})).json().ticket;
  pending = c.confirm("fleet-pause", ticket);
  await until(async () => writes.size() === 1 && c.audit.rows.at(-1)?.outcome === "ok" && c.audit.rows.at(-1)?.actor?.role !== "agent");
  const before = c.audit.rows.length;
  c.audit.failNext = 1;
  assert.equal(writes.abandon(), 1);
  assert.equal(c.audit.rows.length, before, "no row could be written");
  assert.ok(seen.logs.some((line) => /^console: audit append failed \(ENOSPC\) for a fleet-pause write the stop cut; the log's last row for ticket [0-9a-f]{12} says ok and may be wrong$/.test(line)), seen.logs.at(-1));
  release({ results: [{ shown: "redis://a/0", res: { ok: true, queues: ["pi-jobs"] } }] });
  await pending;
});

test("a console that is stopping takes no new confirm: refused before its ticket is spent, its row is written or anything is sent (#842)", async () => {
  const { paths } = deployment();
  const writes = makeWritesInFlight();
  const sent = [];
  const fleet = { snapshot: async () => ({ queueCounts: [{ queue: "pi-jobs", paused: true, counts: {} }], held: { rows: [] } }), resume: async () => (sent.push("resume"), { results: [{ shown: "redis://a/0", res: { ok: true, queues: ["pi-jobs"] } }] }) };
  const jobs = [{ jobId: "gh-a", queue: "pi-jobs", attemptsMade: 1, finishedOn: 1 }];
  const rm = { ...RM, planFailedBulk: async () => ({ jobs, more: 0, examinedAll: true }), removeFailedJobs: async () => (sent.push("remove"), { results: [{ jobId: "gh-a", ok: true }] }) };
  const c = await start({ paths, writes, a: { fleet, rm, readJobsData: async () => new Map(), killSwitchPlanFn: () => ({ urls: ["redis://a/0"], disagreement: null }) } });
  const one = (await c.act("fleet-resume", {})).json().ticket;
  const bulk = (await c.act("remove-all-failed", {})).json().ticket;
  const rows = c.audit.rows.length;
  assert.equal(writes.stopping(), false);
  writes.stop();
  assert.equal(writes.stopping(), true);
  for (const [name, ticket] of [["fleet-resume", one], ["remove-all-failed", bulk]]) {
    const res = await c.confirm(name, ticket);
    assert.deepEqual([res.status, res.json().error], [503, CONSOLE_STOPPING], name);
    assert.ok(res.json().html.includes("This console cannot take this action") && !/may or may not/.test(res.json().html), res.json().html);
  }
  assert.equal(CONSOLE_STOPPING, "the console is stopping, so this change was not made; nothing was changed. Confirm it again once the console is back");
  assert.deepEqual([sent, writes.size(), c.audit.rows.length], [[], 0, rows], "nothing was sent, nothing is in flight, and no row says a write was made");
});

test("the tracker of confirms in flight: idle waits for each however it ends and never rejects, and one outcome row that cannot be written does not cost the others theirs (#842)", async () => {
  const writes = makeWritesInFlight();
  const unhandled = [];
  const note = (err) => unhandled.push(err);
  process.on("unhandledRejection", note);
  try {
    let fail;
    const rejecting = writes.run(() => {}, () => new Promise((_resolve, reject) => (fail = reject)));
    rejecting.catch(() => {});
    const throwing = writes.run(() => {}, () => { throw new Error("a confirm that throws at once"); });
    throwing.catch(() => {});
    let idle = "waiting";
    const waited = writes.idle().then(() => (idle = "idle"), () => (idle = "rejected"));
    await sleep(20);
    assert.equal(idle, "waiting");
    fail(new Error("the confirm failed"));
    await waited;
    assert.equal(idle, "idle", "a confirm that rejects still ends the wait, and the wait does not reject");
    assert.equal(writes.size(), 0);
    await assert.rejects(rejecting, /the confirm failed/);
    await assert.rejects(throwing, /throws at once/);
    // Three confirms cut at once, the first one's row writer throwing: the other two still get theirs.
    const cut = [];
    for (const name of ["a", "b", "c"]) void writes.run(() => { if (name === "a") throw new Error("no row"); cut.push(name); }, () => new Promise(() => {}));
    assert.equal(writes.abandon(), 3);
    assert.deepEqual(cut, ["b", "c"]);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(unhandled, []);
  } finally {
    process.off("unhandledRejection", note);
  }
});

// Issue #737: a preview that reads the fleet snapshot answers within its bound whatever Valkey does, and says what happened.
test("a preview that reads the fleet snapshot answers within its bound when the snapshot never settles: cancel-held, cancel-all-held, queue-resume and fleet-resume", async () => {
  const { paths } = deployment();
  const fleet = { snapshot: () => new Promise(() => {}) };
  const c = await start({ paths, a: { fleet, killSwitchPlanFn: () => ({ urls: ["redis://h/0"], disagreement: null }) } });
  const timed = async (name, body) => {
    const t0 = Date.now();
    let timer;
    const res = await Promise.race([c.act(name, body), new Promise((resolve) => (timer = setTimeout(() => resolve("hung"), SNAPSHOT_TIMEOUT_MS + 3_000)))]);
    clearTimeout(timer);
    return { name, res, ms: Date.now() - t0 };
  };
  const answers = await Promise.all([timed("cancel-held", { jobId: "gh-h1" }), timed("cancel-all-held", {}), timed("queue-resume", { queue: "pi-jobs" }), timed("fleet-resume", {})]);
  for (const { name, res, ms } of answers) {
    assert.notEqual(res, "hung", `${name}: the preview answered`);
    assert.ok(ms >= SNAPSHOT_TIMEOUT_MS - 50 && ms < SNAPSHOT_TIMEOUT_MS + 2_000, `${name}: ${ms} ms`);
  }
  const [held, allHeld, queue, resume] = answers.map((a) => a.res);
  const title = (r) => /<p class="banner__t">([^<]*)<\/p>/.exec(r.json().html)?.[1];
  for (const r of [held, allHeld, queue]) {
    assert.deepEqual([r.status, r.json().error], [503, SNAPSHOT_TIMEOUT_SENTENCE]);
    // Issue #737: its own bar, chosen by the refusal's state: a timeout blames no cause, so the title names no Valkey.
    assert.equal(title(r), "The fleet did not answer in time", r.text);
    assert.match(r.json().html, /^<div class="banner banner--sm tone-attention" role="status">/);
    assert.match(r.json().html, /<button class="btn btn--sm" type="button" data-again>Try again<\/button>/);
    assert.doesNotMatch(r.json().html, /Valkey/);
  }
  // The fleet's resume previews without its count, and says why: the bound fired, in its own words.
  assert.equal(resume.status, 200, resume.text);
  assert.ok(resume.json().summary.includes(RESUME_WAITING_UNKNOWN.timeout), resume.text);
  assert.equal(RESUME_WAITING_UNKNOWN.timeout, "How many jobs wait to start is not known: the fleet did not answer within 10 seconds. Each reserves up to its own per-job dollar cap when a worker picks it up");
  assert.equal(resume.json().undo, UNDO_SENTENCES.resumeUnread);
  // The Undo beside it is true of a bound that fired as of a read that failed: it says the fleet was not read, never why.
  assert.doesNotMatch(UNDO_SENTENCES.resumeUnread, /could not|did not answer/);
  // Past a slow but healthy deployment's first snapshot, and said in the refusal's own words.
  assert.equal(SNAPSHOT_TIMEOUT_MS, 10_000);
  assert.equal(SNAPSHOT_TIMEOUT_SENTENCE, "the fleet did not answer within 10 seconds, so this could not be previewed; nothing was changed");
  // A snapshot that fails at once keeps its own sentence and the Valkey bar: the read failed, which the timeout's words
  // do not say. A snapshot that answers nothing is such a read too, never a timeout.
  assert.equal(SNAPSHOT_UNREAD_SENTENCE, "the fleet could not be read (is Valkey reachable?); nothing was changed");
  assert.equal(RESUME_WAITING_UNKNOWN.unread, "How many jobs wait to start is not known: the fleet could not be read. Each reserves up to its own per-job dollar cap when a worker picks it up");
  for (const snapshot of [async () => { throw new Error("down"); }, async () => null]) {
    const failing = await start({ paths, a: { fleet: { snapshot }, killSwitchPlanFn: () => ({ urls: ["redis://h/0"], disagreement: null }) } });
    const failed = await failing.act("cancel-held", { jobId: "gh-h1" });
    assert.deepEqual([failed.status, failed.json().error], [503, SNAPSHOT_UNREAD_SENTENCE]);
    assert.equal(title(failed), "The deployment&#39;s Valkey could not be reached");
    const unread = await failing.act("fleet-resume", {});
    assert.ok(unread.json().summary.includes(RESUME_WAITING_UNKNOWN.unread), unread.text);
    assert.ok(!unread.json().summary.includes(RESUME_WAITING_UNKNOWN.timeout), "a failed read is not said to have timed out");
    // Issue #964: and that the switch still reaches every queue it finds, its answer saying when that list may be short.
    assert.ok(unread.json().summary.includes(SWITCH_UNREAD_LINES.resume), unread.text);
  }
  assert.equal(SWITCH_UNREAD_LINES.resume, "The queues could not be read; a resume still reaches every queue the kill switch finds, and its answer says when the list of queues may be short");
});

// Issue #737: a bulk cancel's row whose answer is partial keeps the mark, and its line says it did not finish.
test("cancel-all-held keeps each row's partial mark: its line says it did not finish, never not done, and its audit row says why", async () => {
  const { paths } = deployment();
  const held = [{ jobId: "gh-h1", label: "jira" }, { jobId: "gh-h2", label: "jira" }, { jobId: "gh-h3", label: "jira" }];
  const unanswered = "the job or its hold may or may not be gone: their removal was asked for and not answered within the bound; look at the fleet (job gh-h2)";
  const answers = { "gh-h1": { ok: true, jobId: "gh-h1", attemptsMade: 0 }, "gh-h2": { invalid: unanswered, partial: true }, "gh-h3": { invalid: "job gh-h3 is not waiting on a condition" } };
  const rm = { ...RM, cancelHeldJob: async ({ jobId }) => answers[jobId] };
  const c = await start({ paths, a: { fleet: { snapshot: async () => ({ held: { rows: held } }) }, rm } });
  const res = (await c.both("cancel-all-held", {})).confirm;
  assert.equal(res.status, 200, res.text);
  const j = res.json();
  assert.deepEqual(j.results, [
    { jobId: "gh-h1", ok: true },
    { jobId: "gh-h2", ok: false, partial: true, reason: unanswered },
    { jobId: "gh-h3", ok: false, reason: "job gh-h3 is not waiting on a condition" },
  ]);
  assert.ok(j.html.includes(`<span class="code">gh-h2</span>: did not finish, ${esc(unanswered)}</span>`), j.html);
  assert.ok(j.html.includes(`<span class="code">gh-h3</span>: not done, job gh-h3 is not waiting on a condition</span>`), j.html);
  assert.deepEqual(c.audit.rows.filter((r) => r.kind === "held-cancel-all" && r.outcome === "failed").map((r) => [r.target, r.reason]), [["gh-h2", unanswered], ["gh-h3", "job gh-h3 is not waiting on a condition"]]);
});

// Issue #1136: a job the console's two cancels remove before it ran ends in the console's own job lifecycle feed, which
// the surface hands its actions; the other job writes never get it, and a surface with none passes none.
test("issue #1136: cancel-held, cancel-all-held and cancel-queued hand the removal the surface's lifecycle feed; nothing else does", async () => {
  const { paths } = deployment();
  const lifecycleFeed = { write: () => true };
  const asked = [];
  const rm = {
    ...RM,
    cancelHeldJob: async (args) => (asked.push(["held", args]), { ok: true, jobId: args.jobId, attemptsMade: 0 }),
    planCancelQueued: async () => queuedPlan("gh-q1"),
    cancelQueuedJob: async (args) => (asked.push(["queued", args]), { ok: true, jobId: "gh-q1", queue: "pi-jobs@build3", held: false }),
  };
  const fleet = { snapshot: async () => ({ held: { rows: [{ jobId: "gh-h1", label: "jira" }] } }) };
  const c = await start({ paths, a: { rm, lifecycleFeed, fleet } });
  assert.equal((await c.both("cancel-held", { jobId: "gh-h1" })).confirm.status, 200);
  assert.equal((await c.both("cancel-all-held", {})).confirm.status, 200);
  assert.equal((await c.both("cancel-queued", { jobId: "gh-q1" })).confirm.status, 200);
  assert.deepEqual(asked.map(([what, args]) => [what, args.lifecycleFeed === lifecycleFeed]), [["held", true], ["held", true], ["queued", true]]);
  // A surface with no feed hands none: the args are exactly as before.
  const bare = [];
  const plain = await start({ paths, a: { fleet, rm: { ...rm, cancelHeldJob: async (args) => (bare.push(args), { ok: true, jobId: args.jobId, attemptsMade: 0 }) } } });
  assert.equal((await plain.both("cancel-held", { jobId: "gh-h1" })).confirm.status, 200);
  assert.ok(!("lifecycleFeed" in bare[0]));
});

// A preview that throws says so, once, with the console's log as where the reason is.
test("a preview that throws answers 500 with its own sentence and nothing was changed said once", async () => {
  const { paths } = deployment();
  const c = await start({ paths, a: { rm: { ...RM, planFailedBulk: async () => { throw new Error("boom"); } } } });
  const res = await c.act("retry-failed", { jobId: "gh-z" });
  assert.equal(res.status, 500);
  assert.equal(res.json().error, "the preview failed; the console's log has the reason; nothing was changed");
  assert.ok(res.json().html.includes('<p class="banner__t">The preview failed</p>') && res.json().html.includes("The preview failed; the console&#39;s log has the reason; nothing was changed.</p>"), res.json().html);
  assert.equal(res.json().html.match(/nothing was changed/gi).length, 1);
});

test("a preview whose Valkey read got no answer says Valkey could not be reached, with Try again and no audit row, over the real zero touch, answerer and sandbox services; any other throw keeps the 500 and its log line (#987)", async () => {
  const { dir, paths } = deployment();
  paths.projectsPath = paths.projectsFile;
  writeFileSync(paths.triggersPath, `${JSON.stringify({ triggers: [], zeroTouch: { capture: true, model: "classifier/small", maxCostUsd: "0.01", names: {} } }, null, 2)}\n`);
  const never = () => new Promise(() => {});
  // What a client's read fails with when Valkey does not answer: a command its bound ended before it left, one that
  // left and was lost, and a connection that was refused.
  const timedOut = () => Promise.reject(Object.assign(new Error("Command timed out"), { code: "ETIMEDOUT" }));
  const lost = () => Promise.reject(lostWrite());
  const refusedConnect = () => Promise.reject(Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:1"), { code: "ECONNREFUSED" }));
  const client = (get) => () => ({ on() {}, get, disconnect() {} });
  const unreachable = async (c, name, body, label) => {
    const rows = c.audit.rows.length;
    const res = await c.act(name, body);
    assert.equal(res.status, 503, `${label}: ${res.text}`);
    assert.equal(res.json().error, VALKEY_UNREACHABLE, label);
    assert.equal(res.json().ticket, undefined, label);
    // Valkey's own bar, with Try again: it was "The preview failed", with Close and the console's log as the reason.
    assert.ok(res.json().html.includes('<p class="banner__t">The deployment&#39;s Valkey could not be reached</p>') && /data-again[^>]*>\s*Try again/.test(res.json().html), `${label}: ${res.json().html}`);
    assert.equal(res.json().html.match(/nothing was changed/gi).length, 1, label);
    assert.equal(c.audit.rows.length, rows, `${label}: a preview writes no audit row`);
  };
  const failed = async (c, name, body, label) => {
    const logs = seen.logs.length;
    const res = await c.act(name, body);
    assert.equal(res.status, 500, `${label}: ${res.text}`);
    assert.equal(res.json().error, "the preview failed; the console's log has the reason; nothing was changed", label);
    assert.ok(res.json().html.includes('<p class="banner__t">The preview failed</p>'), label);
    assert.ok(seen.logs.slice(logs).some((line) => line.startsWith(`console: the ${name} preview failed (`)), `${label}: ${JSON.stringify(seen.logs.slice(logs))}`);
  };
  const run = { runId: "gh-question" };
  const fix = { fixId: "f".repeat(32) };
  const draft = { runId: "gh-source", draftRunId: "gh-draft", digest: "b".repeat(64) };
  // Zero touch: the grouping's read of the question and the Undo's read of the fix, each through its store.
  for (const [label, get] of [["a command the client's bound ended", timedOut], ["a read that was sent and lost", lost], ["a refused connection", refusedConnect]]) {
    const c = await start({ paths, a: { zeroTouch: makeZeroTouchService({ paths, now: () => T0, redisFn: client(get) }) } });
    await unreachable(c, "zero-touch-group", run, `zero-touch-group, ${label}`);
    await unreachable(c, "zero-touch-undo", fix, `zero-touch-undo, ${label}`);
    const a = await start({ paths, a: { answerer: makeAnswererService({ paths, now: () => T0, redisFn: client(get) }) } });
    await unreachable(a, "answer-draft-drop", draft, `answer-draft-drop, ${label}`);
  }
  // A read that never answers ends at the service's own step, whose error is Valkey's too.
  const slow = await start({ paths, a: { zeroTouch: makeZeroTouchService({ paths, now: () => T0, redisFn: client(never), stepTimeoutMs: 60 }), answerer: makeAnswererService({ paths, now: () => T0, redisFn: client(never), readTimeoutMs: 60 }) } });
  await unreachable(slow, "zero-touch-group", run, "zero-touch-group, no answer within the step");
  await unreachable(slow, "answer-draft-drop", draft, "answer-draft-drop, no answer within the read's bound");
  // A configuration change made because of a refusal reads that refusal's record first (the run mirror, where this host
  // has no file of it), on the same kind of step: its preview is Valkey's refusal too.
  await unreachable(slow, "setting-set", { key: "maxTurns", value: "35", becauseRun: "gh-refusal" }, "a configuration fix, its refusal's record not answered within the step");
  // The sandbox End, prepare and pin read the kept workspaces first; the host target's preview reads no Valkey.
  const inv = sandboxFixture(T0), shell = inv.sessions[0];
  const sandboxes = (sandboxInventory) => makeSandboxService({ paths, deploymentDir: dir, fleet: { sandboxInventory, sandboxSessions: async () => ({ sessions: inv.sessions }) }, now: () => T0 });
  const end = { host: shell.host, id: shell.id, nonce: shell.nonce, containerId: shell.containerId };
  const down = await start({ paths, a: { sandboxes: sandboxes(async () => ({ unreachable: true })) } });
  await unreachable(down, "sandbox-end", end, "sandbox-end");
  await unreachable(down, "sandbox-pin", { host: shell.host, id: shell.id }, "sandbox-pin");
  await unreachable(down, "sandbox-prepare", { repo: "acme/web", index: 0, ref: "HEAD", host: shell.host }, "sandbox-prepare");
  // A pin's confirm previews again before it asks for anything: Valkey gone by then is its 503 too, with nothing asked.
  let reads = 0;
  let asked = 0;
  const flaky = makeSandboxService({ paths, deploymentDir: dir, fleet: { sandboxInventory: async () => ((reads += 1) === 1 ? { hosts: inv.hosts } : { unreachable: true }), sandboxSessions: async () => ({ sessions: inv.sessions }), sandboxPrepare: async () => ((asked += 1), { id: "x", state: "pending" }) }, now: () => T0 });
  const pinning = await start({ paths, a: { sandboxes: flaky } });
  const pin = await pinning.both("sandbox-pin", { host: shell.host, id: shell.id });
  assert.equal(pin.confirm.status, 503, pin.confirm.text);
  assert.equal(pin.confirm.json().error, VALKEY_UNREACHABLE);
  assert.equal(asked, 0);
  assert.deepEqual(lastTwo(pinning), [["write", "ok", null], ["write", "failed", "the write threw (error); Valkey could not be reached, so nothing was changed"]]);
  // A preview that reads through a client of its own throws that client's error. One that was sent and lost carries
  // the client's own mark, which a confirm words as a change that may have been made: here nothing is written, so it
  // is Valkey's refusal too.
  await unreachable(await start({ paths, a: { rm: { ...RM, planFailedBulk: async () => { throw lostWrite(); } } } }), "retry-failed", { jobId: "gh-z" }, "a preview's own read, sent and lost");
  // Any other throw keeps the 500 and its line in the console's log, which is where its reason is.
  await failed(await start({ paths, a: { sandboxes: sandboxes(async () => { throw Object.assign(new Error("boom"), { code: "EBOOM" }); }) } }), "sandbox-end", end, "a fleet read that throws");
  // Valkey's own reply to a read is an answer, and an error the language raised is a fault of the code: neither is
  // Valkey out of reach.
  const replied = () => Promise.reject(Object.assign(new Error("WRONGTYPE Operation against a key holding the wrong kind of value"), { name: "ReplyError" }));
  await failed(await start({ paths, a: { zeroTouch: makeZeroTouchService({ paths, now: () => T0, redisFn: client(replied) }) } }), "zero-touch-group", run, "Valkey's own error reply");
  await failed(await start({ paths, a: { answerer: makeAnswererService({ paths, now: () => T0, redisFn: client(() => Promise.reject(new TypeError("not a function"))) }) } }), "answer-draft-drop", draft, "a fault of the code");
  // A triggers file that does not parse fails the grouping's preview before any read of Valkey.
  const broken = deployment();
  writeFileSync(broken.paths.triggersPath, "{ not json");
  await failed(await start({ paths: broken.paths, a: { zeroTouch: makeZeroTouchService({ paths: broken.paths, now: () => T0, redisFn: client(async () => null) }) } }), "zero-touch-group", run, "a triggers file that does not parse");
});

test("the run-enqueue preview says the hourly allowance could not be read, as Fire now does, with Valkey's bar and Try again (#987)", async () => {
  const { paths } = deployment();
  const grants = { grantsEnv: { PI_DISPATCH_RUN_ROOTS: "/srv/repos", PI_DISPATCH_RUN_PER_HOUR: "3" } };
  const input = { folder: "/srv/repos/example", flow: "triage", task: "run the tests" };
  const previewed = async (admission) => (await start({ paths, a: { ...grants, rm: { ...RM, checkDispatchRun: async () => admission, dispatchRunAlready: async () => null } } })).act("run-enqueue", input);
  const unread = await previewed({ unreachable: "Connection is closed." });
  assert.equal(unread.status, 503, unread.text);
  assert.equal(unread.json().error, "The dispatch_run hourly allowance could not be read. Nothing was queued.");
  assert.equal(unread.json().error, RM.ALLOWANCE_UNREAD, "one sentence, the read model's");
  assert.ok(unread.json().html.includes('<p class="banner__t">The deployment&#39;s Valkey could not be reached</p>') && /data-again[^>]*>\s*Try again/.test(unread.json().html), unread.json().html);
  // It said "The paid-start allowance could not be read." as a change refused, with no word of what had not answered.
  assert.doesNotMatch(unread.text, /paid-start allowance/);
  // A refusal of the run itself is still the change refused.
  const refused = await previewed({ refused: "folder not under PI_DISPATCH_RUN_ROOTS" });
  assert.equal(refused.status, 400, refused.text);
  assert.equal(refused.json().error, "folder not under PI_DISPATCH_RUN_ROOTS");
});

test("a dispatch run and an agent's re-run whose add was not confirmed say the start of this hour was used, within an audit row's field (#987)", async () => {
  const { paths } = deployment();
  const grants = { grantsEnv: { PI_DISPATCH_RUN_ROOTS: "/srv/repos", PI_DISPATCH_RUN_PER_HOUR: "3" } };
  const lostQueue = () => ({ add: async () => { throw lostWrite(); }, getJob: async () => undefined, close: async () => {}, disconnect() {} });
  const counter = () => ({ on() {}, eval: async () => 1, get: async () => "0", disconnect() {} });
  const local = { gitDirtyFn: () => false, localRepoProblemFn: () => null, revParseHeadFn: () => "deadbeef", readFlowGateFn: async () => ({ gate: "allow" }) };
  // The real enqueue, on a folder that exists: the hour's count answered, then an add that was sent and not answered.
  const root = nodeFs.realpathSync(paths.logsDir);
  const rm = { ...RM, checkDispatchRun: async () => ({}), dispatchRunAlready: async () => null, enqueueDispatchRun: (args) => RM.enqueueDispatchRun({ ...args, ...local, env: { ...args.env, PI_DISPATCH_RUN_ROOTS: root }, folder: root, makeQueueFn: lostQueue, parseConnectionFn: () => ({}), redisFn: counter }) };
  const c = await start({ paths, a: { ...grants, rm } });
  const out = await c.both("run-enqueue", { folder: "/srv/repos/example", flow: "triage", task: "run the tests" });
  const counted = "the run may or may not have been queued and one start of this hour was used: the queue did not confirm it. Preview it again first: the preview says when one is already queued or running";
  assert.equal(out.confirm.status, 409, out.confirm.text);
  assert.equal(out.confirm.json().error, counted);
  assert.ok([...counted].length <= 200, `${[...counted].length} code points`);
  assert.deepEqual(lastTwo(c), [["write", "ok", null], ["write", "failed", counted]], "the row keeps the whole sentence, the start it used included");
  assert.ok(out.confirm.json().html.includes("The change did not finish"), out.confirm.json().html);
  // An agent's re-run is counted against the same hour before its add, and its confirm hands that on to the enqueue.
  const plan = { kind: "local", jobId: "local-r", queue: "pi-jobs", job: { folder: "/srv/repos/example", flow: "fix", task: "t" }, reserve: null };
  const asked = [];
  const rerun = { ...RM, planRerun: async () => ({ plan }), checkDispatchRun: async () => ({}), enqueueRerun: async (p, options) => { asked.push(options.counted ?? false); return RM.enqueueRerun(p, { ...options, ...local, queueFn: lostQueue, parseConnectionFn: () => ({}) }); } };
  const r = await start({ paths, a: { ...grants, rm: rerun } });
  const agent = await r.cookieFor(AGENT_TOKEN);
  const p = await r.act("rerun", { jobId: "local-r" }, agent);
  assert.equal(p.status, 200, p.text);
  const lost = await r.confirm("rerun", p.json().ticket, agent);
  assert.equal(lost.status, 409, lost.text);
  assert.deepEqual(asked, [true]);
  assert.deepEqual([r.audit.rows.at(-1).outcome, r.audit.rows.at(-1).reason], ["failed", "action-unconfirmed"]);
  // What the enqueue answers for it: the start right after what may have been queued, so a cut at 200 keeps it.
  const said = await RM.enqueueRerun(plan, { url: "redis://x", ...local, queueFn: lostQueue, parseConnectionFn: () => ({}), counted: true });
  assert.deepEqual(said, { invalid: "the re-run of local-r may or may not have been queued and one start of this hour was used: the queue did not confirm it. Preview it again first: the preview says when one is already queued or running", partial: true });
  assert.ok([...said.invalid].slice(0, 200).join("").includes("one start of this hour was used"));
  // A person's re-run counts nothing against the hour and says nothing of a start.
  const person = await start({ paths, a: { ...grants, rm: rerun } });
  const mine = await person.both("rerun", { jobId: "local-r" });
  assert.equal(mine.confirm.status, 409, mine.confirm.text);
  assert.equal(mine.confirm.json().error, "the re-run of local-r may or may not have been queued: the queue did not confirm it. Preview it again first: the preview says when one is already queued or running");
  assert.deepEqual(asked, [true, false]);
});

test("the previewing skeleton's message state draws its own icon: the hourglass only while busy, the attention mark once the script says why", async () => {
  const { confirmSlotHtml } = await import("../src/console/confirm-view.mjs");
  const { SHELL_CSS } = await import("../src/console/page-css.mjs");
  const slot = String(confirmSlotHtml());
  // Both icons in the head, each marked, before the title the script fills.
  assert.ok(slot.includes('<p class="confirm__h"><span data-slot-icon="busy"><svg class="ic" aria-hidden="true"><use href="#i-hourglass"></use></svg></span><span data-slot-icon="said"><svg class="ic" aria-hidden="true"><use href="#i-attention"></use></svg></span><span data-slot-title>Previewing</span></p>'), slot);
  assert.match(slot, /^<div id="confirm-slot" class="cslot" [^>]*hidden><div class="confirm confirm--busy" aria-busy="true">/, "drawn busy");
  // Which one shows is the busy class's alone, the one thing the script takes off when it says a message (slotSays):
  // busy hides the attention mark, not busy hides the hourglass. Neither rule names the slot, so the preview bars, which
  // carry neither mark, are untouched.
  assert.ok(SHELL_CSS.includes('\n.confirm--busy [data-slot-icon="said"],.confirm:not(.confirm--busy) [data-slot-icon="busy"]{display:none}\n'), "one icon per state");
  assert.ok(SHELL_CSS.includes("\n.confirm__h>[data-slot-icon]{display:inline-flex}\n"), "the wrapper lays out as the icon does");
});

test("the confirm's refusal bars: a write the funnel refused offers Look again, Valkey Try again", async () => {
  const { paths } = deployment();
  let answer = { timeout: true };
  const fleet = { snapshot: async () => ({}), cancelActive: async () => answer };
  const c = await start({ paths, a: { fleet } });
  const late = await c.both("cancel-active", { jobId: "gh-1" });
  assert.equal(late.confirm.status, 409);
  const bar = late.confirm.json().html;
  assert.ok(bar.includes("tone-attention") && bar.includes("The change did not go through") && bar.includes("data-reload>") && bar.includes(">Look again</button>"), bar);
  assert.ok(bar.includes("No worker acknowledged: the job may have just finished"), "the funnel's own sentence, capitalised");
  const rm = { ...RM, retryFailedJob: async () => ({ unreachable: "down" }), planFailedBulk: async () => ({ jobs: [{ jobId: "gh-z", queue: "pi-jobs", attemptsMade: 1, finishedOn: 1 }], more: 0 }) };
  const v = await start({ paths, a: { rm, readJobsData: async () => new Map() } });
  const down = await v.both("retry-failed", { jobId: "gh-z" });
  assert.equal(down.confirm.status, 503);
  assert.equal(down.confirm.json().error, VALKEY_UNREACHABLE);
  assert.ok(down.confirm.json().html.includes("tone-failed") && down.confirm.json().html.includes(">Try again</button>") && down.confirm.json().html.includes("data-again>"));
});

test("the whole-list pause-windows refusals name a window by the index the Configuration page shows, and the list's Undo puts the old list back", async () => {
  const { paths } = deployment();
  const c = await start({ paths });
  const say = async (windows) => (await c.act("pause-windows", { windows })).json().error;
  assert.equal(await say(["x"]), "pause window row 1 is not an object; nothing was changed");
  assert.equal(await say([{ scope: "*", from: "01:00", to: "02:00" }, { scope: "*", from: "03:00", to: "04:00", colour: "red" }]), "pause window row 2 has a field this file does not take (scope, from, to, tz, days, dateFrom, dateTo only); nothing was changed");
  assert.equal(await say([{ scope: "*", from: 1, to: "02:00" }]), "pause window row 1: from must be a string; nothing was changed");
  const p = (await c.act("pause-windows", { windows: [{ scope: "*", from: "05:00", to: "06:00" }, { scope: "*", from: "07:00", to: "08:00" }] })).json();
  assert.equal(p.undo, "Put the previous pause windows back");
  assert.deepEqual(p.summary, ["Replace the pause windows", "1 window now, 2 after"], "a real plural");
  const done = (await c.confirm("pause-windows", p.ticket)).json();
  assert.deepEqual(done.change.inverse, { action: "pause-windows", body: { windows: [{ scope: "*", from: "01:00", to: "02:00" }] } });
  assert.equal(done.change.summary, "Replaced the pause windows", "the banner says what happened");
  // A file with no list reads as empty, and an empty list is not what it said: that one goes back by hand. The bar points
  // at the preview, which showed it; the banner, on a page with no preview, says the console kept no copy.
  writeFileSync(paths.pauseWindowsPath, '{ "later": true }\n');
  const unread = await c.both("pause-windows", { windows: [{ scope: "*", from: "05:00", to: "06:00" }] });
  assert.equal(unread.preview.undo, UNDO_SENTENCES.tooBig);
  assert.deepEqual([unread.confirm.json().change.inverse, unread.confirm.json().change.undo], [null, UNDO_SENTENCES.tooBigAfter]);
});

test("replacing a list that held a window the console refuses offers no Undo that its own preview would refuse, and says so (#846)", async () => {
  const { paths } = deployment();
  const c = await start({ paths });
  // A window the loader refuses (an hour past 23), and one with a field the whole-list action does not take: each is a list
  // a person replaces to get rid of, and neither can come back through the preview.
  for (const bad of [{ scope: "*", from: "25:00", to: "02:00" }, { scope: "*", from: "01:00", to: "02:00", colour: "red" }]) {
    writeFileSync(paths.pauseWindowsPath, `${JSON.stringify({ windows: [{ scope: "*", from: "01:00", to: "02:00" }, bad] }, null, 2)}\n`);
    const replaced = await c.both("pause-windows", { windows: [{ scope: "*", from: "05:00", to: "06:00" }] });
    assert.equal(replaced.preview.undo, UNDO_SENTENCES.refusedList);
    assert.deepEqual([replaced.confirm.json().change.inverse, replaced.confirm.json().change.undo], [null, UNDO_SENTENCES.refusedListAfter]);
    // What the old Undo did: its preview refused the list it was offered to put back.
    const back = await c.act("pause-windows", { windows: [{ scope: "*", from: "01:00", to: "02:00" }, bad] });
    assert.equal(back.status, 400);
  }
  // A good list still goes back.
  writeFileSync(paths.pauseWindowsPath, `${JSON.stringify({ windows: [{ scope: "*", from: "01:00", to: "02:00" }] }, null, 2)}\n`);
  const good = await c.both("pause-windows", { windows: [] });
  assert.deepEqual(good.confirm.json().change.inverse, { action: "pause-windows", body: { windows: [{ scope: "*", from: "01:00", to: "02:00" }] } });
});

test("a change too big for the session's flash keeps its banner and drops its inverse, saying to put the list back by hand", async () => {
  const { paths } = deployment();
  // A list of windows whose JSON is past FLASH_MAX_BYTES: its inverse (the whole old list) cannot ride the flash.
  // 250 windows: past the flash, and under the 256 a preview's body may hold (`plainBody`), so the Undo is one to begin with.
  const big = Array.from({ length: 250 }, (_, i) => ({ scope: `github:acme/repo-with-a-long-name-${i}`, from: "01:00", to: "02:00", tz: "Europe/Amsterdam", days: ["mon", "tue", "wed"] }));
  writeFileSync(paths.pauseWindowsPath, `${JSON.stringify({ windows: big }, null, 2)}\n`);
  assert.ok(Buffer.byteLength(JSON.stringify(big)) > FLASH_MAX_BYTES);
  const c = await start({ paths });
  const { confirm } = await c.both("pause-windows", { windows: [] });
  const { change } = confirm.json();
  // The banner's own sentence: no preview is on the page that shows it.
  assert.deepEqual([change.inverse, change.undo], [null, UNDO_SENTENCES.tooBigAfter]);
  assert.deepEqual(c.sessions.flashes.at(-1).change, change, "the flash was kept, without the inverse");
  assert.ok(Buffer.byteLength(JSON.stringify(change)) <= FLASH_MAX_BYTES);
});

test("the confirm button says what it does: a paid act's most, a destructive act's words, and the bar's ring and fill follow", async () => {
  const { paths } = deployment();
  const job = { jobId: "gh-z", queue: "pi-jobs", attemptsMade: 1, finishedOn: 1 };
  let data = { kind: "github", maxCostUsd: "1.5" };
  const rm = { ...RM, planFailedBulk: async () => ({ jobs: [job], more: 0 }) };
  const fleet = { snapshot: async () => ({ queueCounts: [{ queue: "pi-jobs", paused: false, counts: {} }], held: { rows: [{ jobId: "gh-h1", label: "jira" }, { jobId: "gh-h2", label: "jira" }] } }), cancelActive: async () => ({ ack: "" }) };
  const c = await start({ paths, a: { rm, fleet, killSwitchPlanFn: () => ({ urls: ["redis://h/0"], disagreement: null }), readJobsData: async () => new Map([["gh-z", data]]) } });
  const label = async (name, body = {}) => (await c.act(name, body)).json();
  const paid = await label("retry-failed", { jobId: "gh-z" });
  assert.deepEqual([paid.confirmLabel, paid.danger, paid.paid], ["Retry for up to $1.50", false, true]);
  assert.match(confirmHtml(paid), /^<div class="confirm confirm--paid"><p class="confirm__h"><svg class="ic" aria-hidden="true"><use href="#i-spend"><\/use><\/svg>Retry failed job gh-z on pi-jobs, 1 attempt<\/p>/, "a real plural");
  assert.match(paid.html, /<button class="btn btn--confirm-paid" type="button" data-confirm>Retry for up to \$1\.50<\/button><button class="btn btn--ghost" type="button" data-cancel>Cancel<\/button><span class="ticket">Preview expires in <b data-expires="300000">5:00<\/b><\/span><\/div><\/div>$/, "the expiry is the time left, which the script counts down");
  assert.equal(paid.expiresAt, T0 + 300000);
  // No inverse: "No undo:" and the sentence, in one run after the icon, nothing bold.
  assert.ok(paid.html.includes(`<p class="confirm__undo"><svg class="ic ic--sm" aria-hidden="true"><use href="#i-rerun"></use></svg><span>No undo: ${esc(UNDO_SENTENCES.retried)}</span></p>`), paid.html);
  data = null;
  assert.equal((await label("retry-failed", { jobId: "gh-z" })).confirmLabel, "Retry (reserve unknown)", "never $0 for an unknown reserve");
  data = { kind: "github" };
  writeFileSync(paths.settingsFile, `${JSON.stringify({ maxTurns: 30 }, null, 2)}\n`);
  assert.equal((await label("retry-failed", { jobId: "gh-z" })).confirmLabel, "Retry, 1 job slot", "no per-job cap: the slot is what it holds");
  writeFileSync(paths.settingsFile, `${JSON.stringify({ maxTurns: 30, maxCostUsd: "2" }, null, 2)}\n`);
  const danger = await label("fleet-pause");
  assert.deepEqual([danger.confirmLabel, danger.danger, danger.undo], ["Pause the fleet", true, "Resume the fleet"]);
  assert.match(confirmHtml(danger), /^<div class="confirm confirm--danger"><p class="confirm__h"><svg class="ic" aria-hidden="true"><use href="#i-attention">/);
  assert.match(danger.html, /<button class="btn btn--confirm-danger" type="button" data-confirm>Pause the fleet<\/button>/);
  assert.ok(danger.html.includes("<use href=\"#i-rerun\"></use></svg><span>Undo: <b>Resume the fleet</b></span></p>"), "the act alone in bold, in one run with \"Undo:\"");
  assert.equal((await label("queue-pause", { queue: "pi-jobs" })).confirmLabel, "Pause queue pi-jobs");
  assert.equal((await label("cancel-active", { jobId: "gh-1" })).confirmLabel, "Cancel the run");
  assert.equal((await label("cancel-all-held")).confirmLabel, "Cancel 2 held jobs");
  assert.equal((await label("remove-all-failed")).confirmLabel, "Remove 1 job");
  // The Configuration page's rows by the index its table and forms show, until it converts (PR 7a).
  assert.equal((await label("trigger-delete", { index: 0 })).confirmLabel, "Delete trigger row 1");
  assert.equal((await label("pause-window-delete", { index: 0 })).confirmLabel, "Delete pause window row 1");
  assert.equal((await label("limit-delete", { index: 0 })).confirmLabel, "Delete scoped limit row 1");
  assert.equal((await label("project-delete", { id: "web" })).confirmLabel, "Delete project web");
  const plain = await label("setting-set", { key: "maxTurns", value: "40" });
  assert.deepEqual([plain.confirmLabel, plain.danger, plain.undo], ["Confirm", false, "Set maxTurns back to 30"]);
  assert.match(confirmHtml(plain), /^<div class="confirm"><p class="confirm__h"><svg class="ic" aria-hidden="true"><use href="#i-done"><\/use><\/svg>Set maxTurns<\/p>/);
  assert.match(plain.html, /<button class="btn btn--confirm" type="button" data-confirm>Confirm<\/button>/);
  // The change in words, its values in bold (the Actions card): the planner says "maxTurns: 30 to 40".
  assert.ok(plain.html.includes('<ul class="confirm__list"><li>maxTurns: <b>30</b> to <b>40</b></li><li>Audited as setting-set, with your name.</li></ul>'), plain.html);
  assert.deepEqual(plain.summary, ["Set maxTurns", "maxTurns: 30 to 40"]);
  // Resume is paid (every job it lets start reserves), and its button says only what it does.
  const resume = await label("fleet-resume");
  assert.deepEqual([resume.confirmLabel, resume.paid, resume.danger], ["Resume", true, false]);
  // No change: Close only.
  writeFileSync(paths.settingsFile, `${JSON.stringify({ maxTurns: 40, maxCostUsd: "2" }, null, 2)}\n`);
  const same = await label("setting-set", { key: "maxTurns", value: "40" });
  assert.equal(same.unchanged, true);
  // What the file already says, by key and value, the key as code; the answer's summary says it in words.
  assert.equal(same.html, '<div class="confirm confirm--none"><p class="confirm__h"><svg class="ic" aria-hidden="true"><use href="#i-done"></use></svg>No change</p><p class="confirm__note">The file already says this: <span class="code">maxTurns</span> is 40.</p><div class="confirm__act"><button class="btn" type="button" data-close>Close</button></div></div>');
  assert.deepEqual(same.summary, ["the file already says this: maxTurns is 40"]);
  const unsetSame = await label("setting-unset", { key: "dailyCap" });
  assert.deepEqual([unsetSame.unchanged, unsetSame.summary], [true, ["the file already says this: dailyCap is not set"]]);
  assert.ok(unsetSame.html.includes('<p class="confirm__note">The file already says this: <span class="code">dailyCap</span> is not set.</p>'), unsetSame.html);
  // Any other file says the general sentence, capitalised with its full stop under the title that says "No change".
  const pausedSame = await label("pause-windows", { windows: [{ scope: "*", from: "01:00", to: "02:00" }] });
  assert.ok(pausedSame.html.includes('<p class="confirm__note">The file already says this.</p>'), pausedSame.html);
});

test("an Undo is the way back as it was: a key that had no value is unset again, a field an edit gave a value is put back by hand, a replaced resolver keeps no copy", async () => {
  const { paths } = deployment();
  const c = await start({ paths });
  const undoOf = async (name, body) => {
    const p = (await c.act(name, body)).json();
    assert.equal(typeof p.ticket, "string", `${name}: ${JSON.stringify(p)}`);
    const done = (await c.confirm(name, p.ticket)).json();
    assert.equal(done.change.undo, p.undo, "the bar and the banner say one Undo");
    return done.change;
  };
  // A key the overlay did not hold: its way back is an unset; a key it held: the value it had.
  const first = await undoOf("setting-set", { key: "dailyCap", value: "5" });
  assert.deepEqual([first.undo, first.inverse], ["Unset dailyCap again", { action: "setting-unset", body: { key: "dailyCap" } }]);
  const second = await undoOf("setting-set", { key: "dailyCap", value: "6" });
  assert.deepEqual([second.undo, second.inverse], ["Set dailyCap back to 5", { action: "setting-set", body: { key: "dailyCap", value: "5" } }]);
  const unset = await undoOf("setting-unset", { key: "maxCostUsd" });
  assert.deepEqual([unset.undo, unset.inverse], ["Set maxCostUsd back to 2", { action: "setting-set", body: { key: "maxCostUsd", value: "2" } }], "a dollar key's text as it was written");
  const fresh = deployment().paths;
  const f = await start({ paths: fresh });
  // A model a trigger did not name: an edit cannot remove it, so the way back is by hand.
  const edit = (await f.both("trigger-edit", { index: 0, flow: "review", model: "m1" })).confirm.json().change;
  assert.deepEqual([edit.undo, edit.inverse], ["Edit trigger row 1 back by hand: model had no value before, and an edit cannot remove one.", null]);
  // Weekdays a pause window did not have: the same. (Its time zone it did have: the reader's default, UTC.)
  const pw = (await f.both("pause-window-edit", { index: 0, days: ["sat"] })).confirm.json().change;
  assert.deepEqual([pw.undo, pw.inverse], ["Edit pause window row 1 back by hand: days had no value before, and an edit cannot remove one.", null]);
  // A resolver that REPLACED another: the console keeps no copy of the old path, so no inverse carries one.
  writeFileSync(fresh.settingsFile, `${JSON.stringify({ secretProfiles: { prod: "/opt/old-resolver" } }, null, 2)}\n`);
  const replaced = (await f.both("secret-profile-add", { name: "prod", path: "/opt/new-resolver" })).confirm.json().change;
  assert.equal(replaced.inverse, null);
  assert.equal(replaced.undo, "Declare prod again with the previous resolver; the console keeps no full path to replay it.", "the banner's sentence points at no preview");
  assert.equal(replaced.summary, "Replaced the resolver of profile prod");
  assert.ok(!JSON.stringify(replaced).includes("/opt/"), "no resolver path in the change");
  const added = (await f.both("secret-profile-add", { name: "dev", path: "/opt/dev-resolver" })).confirm.json().change;
  assert.deepEqual([added.undo, added.inverse], ["Remove profile dev", { action: "secret-profile-remove", body: { name: "dev" } }]);
  // A pause of one queue: its way back resumes that queue.
  const fleet = { snapshot: async () => ({ queueCounts: [{ queue: "pi-jobs", paused: false, counts: {} }] }), pauseQueue: async () => ({ ok: true }) };
  const q = await start({ paths: fresh, a: { fleet } });
  const paused = (await q.both("queue-pause", { queue: "pi-jobs" })).confirm.json().change;
  assert.deepEqual([paused.undo, paused.inverse], ["Resume queue pi-jobs", { action: "queue-resume", body: { queue: "pi-jobs" } }]);
});

/** The browser script's own `bodyOf`, cut out of the bundle, so a test reads a form exactly as the page will. */
function scriptBodyOf() {
  const at = CONSOLE_SCRIPT.indexOf("function bodyOf(form) {");
  assert.ok(at >= 0, "the script reads a form with bodyOf");
  const end = CONSOLE_SCRIPT.indexOf("\n  }\n", at);
  return new Function(`${CONSOLE_SCRIPT.slice(at, end + 4)}; return bodyOf;`)();
}
const unescaped = (v) => v.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
/** The Undo form of a done banner as the DOM would hold it: its hidden inputs, each with its name, value and data-type. */
function undoFormOf(banner) {
  const form = /<form data-action="([^"]+)" class="undo" autocomplete="off">([^]*?)<\/form>/.exec(banner);
  assert.ok(form, banner);
  const elements = [...form[2].matchAll(/<input type="hidden" name="([^"]*)" value="([^"]*)"(?: data-type="([a-z]+)")?>/g)].map((m) => ({ name: unescaped(m[1]), value: unescaped(m[2]), type: "hidden", disabled: false, getAttribute: (a) => (a === "data-type" ? m[3] ?? null : null) }));
  return { action: form[1], form: { elements } };
}

test("an Undo form reads back, through the script's own bodyOf, exactly the inverse body: an empty name, a list, an object, a number", () => {
  const bodyOf = scriptBodyOf();
  for (const inverse of [
    { action: "project-edit", body: { id: "web", name: "", members: ["github:acme/web", "folder:/srv/a b"] } },
    { action: "setting-set", body: { key: "maxTurns", value: "30" } },
    { action: "pause-window-edit", body: { index: 2, scope: "*", from: "01:00", to: "02:00", tz: "UTC", days: ["sat", "sun"] } },
    { action: "pause-windows", body: { windows: [{ scope: "acme/<web>", from: "01:00", to: "02:00" }] } },
    { action: "limit-edit", body: { index: 0, limit: { scope: "acme/web", day: 10, dayUsd: "2.50" } } },
    { action: "steer-withdraw", body: { jobId: "gh-1", id: "a".repeat(32) } },
    { action: "fleet-resume", body: {} },
  ]) {
    const { action, form } = undoFormOf(String(doneBannerHtml({ summary: "x", by: "alice", auditSeq: 1, undo: "u", inverse })));
    assert.equal(action, inverse.action);
    assert.deepEqual(bodyOf(form), inverse.body, JSON.stringify(inverse));
  }
});

test("capturingAudit remembers the first and the latest row an append returned, passes every row and throw through, and says null for a writer that returns none", () => {
  let seq = 40;
  const rows = [];
  const writer = { append: (row) => (rows.push(row), { ...row, seq: ++seq }) };
  const cap = capturingAudit(writer);
  assert.deepEqual([cap.first(), cap.last()], [null, null]);
  assert.equal(cap.append({ outcome: "ok" }).seq, 41);
  cap.append({ outcome: "ok" });
  cap.append({ outcome: "failed" });
  assert.deepEqual([cap.first(), cap.last(), rows.length], [41, 43, 3]);
  const silent = capturingAudit({ append: () => undefined });
  silent.append({});
  assert.deepEqual([silent.first(), silent.last()], [null, null]);
  const full = capturingAudit({ append: () => { throw Object.assign(new Error("disk full"), { code: "ENOSPC" }); } });
  assert.throws(() => full.append({}), { code: "ENOSPC" });
  assert.equal(full.first(), null, "a refused append is no row");
  // The banner with no seq says the log holds its row, with no link it cannot vouch for.
  const banner = String(doneBannerHtml({ summary: "Changed maxTurns from 30 to 40", by: "alice", auditSeq: null, count: 1, undo: "Set maxTurns back to 30", inverse: { action: "setting-set", body: { key: "maxTurns", value: "30" } } }));
  assert.ok(banner.includes("Changed by alice. The audit log holds its row. <b>Undo:</b> Set maxTurns back to 30.</p>") && !banner.includes("<a "), banner);
});

test("after a write lands the live hub is asked for a tick; a refused one asks for none", async () => {
  const { paths } = deployment();
  let ticks = 0;
  const c = await start({ paths, hub: { tick: () => (ticks += 1), endSession() {} } });
  await c.both("pause-window-delete", { index: 0 });
  assert.equal(ticks, 1);
  await c.act("pause-window-delete", { index: 0 });
  assert.equal(ticks, 1, "a preview does not tick");
});

test("an action without its deps answers 503 at the preview, naming what is missing", async () => {
  const { paths } = deployment();
  const c = await start({ paths, a: { rm: null } });
  const res = await c.act("trigger-delete", { index: 0 });
  assert.equal(res.status, 503);
  assert.match(res.json().error, /without what the trigger-delete action needs \(rm\)/);
});

test("priorities-set and allocation-revert refuse by the envelope read's own words when there is no envelope; nothing is written", async () => {
  const { paths } = deployment();
  const { envelopeProblem } = await import("../src/insights-assembly.mjs");
  const c = await start({ paths, a: { envelopeProblem } });
  const p = await c.act("priorities-set", { projects: [{ id: "web", weight: 3 }] });
  assert.equal(p.status, 409);
  assert.equal(p.json().error, envelopeProblem({ unset: true }));
  assert.equal((await c.act("allocation-revert", { index: 0 })).json().error, envelopeProblem({ unset: true }));
  assert.equal((await c.act("priorities-set", { projects: "web=3" })).status, 400);
  assert.equal(c.audit.rows.filter((r) => r.action === "write").length, 0);
});

// ---- fleet and job actions on fakes ------------------------------------------------------------------------------------

test("cancel-active: an ack is 200; no ack is 409 with REQ-OPERATOR-JOB-CANCEL's sentence and a failed row", async () => {
  const { paths } = deployment();
  let answer = { ack: "mini1" };
  const fleet = { snapshot: async () => ({}), cancelActive: async ({ jobId }) => (jobId === "gh-1" ? answer : null) };
  const c = await start({ paths, a: { fleet } });
  const ok = await c.both("cancel-active", { jobId: "gh-1" });
  assert.equal(ok.confirm.status, 200);
  assert.equal(ok.confirm.json().ack, "mini1");
  answer = { timeout: true };
  const late = await c.both("cancel-active", { jobId: "gh-1" });
  assert.equal(late.confirm.status, 409);
  assert.equal(late.confirm.json().error, CANCEL_TIMEOUT_SENTENCE);
  assert.equal(c.audit.rows.at(-1).reason, CANCEL_TIMEOUT_SENTENCE);
  assert.equal((await c.act("cancel-active", { jobId: "<b>" })).status, 400, "a job id outside the charset is refused");
});

// ---- cancel-queued, and the re-run's Undo it makes (issue #737) ---------------------------------------------------------
//
// The planner and the funnel (`planCancelQueued`, `cancelQueuedJob`, job-actions.mjs) are faked here, by the shapes
// their contract names: these tests hold what the console does with each answer. The funnel's own rules against real
// BullMQ are `cancel-queued.test.mjs`'s.

const UNTIL = T0 + 12 * 60_000;
/** A `readWaiting`-shaped row for job `jobId`, with `over` laid on top. */
const waitingRow = (jobId, over = {}) => ({ jobId, queue: "pi-jobs@build3", state: "delayed", bucket: "slot", why: "host-slot", known: true, dueAt: UNTIL, queuedAt: T0 - 60_000, recordedAt: T0 - 1000, untilAt: UNTIL, project: "web", projectFrom: "record", host: "build3", holder: null, endpoint: null, budgetWhy: null, trigger: 0, attempt: null, attempts: null, attemptsMade: 0, stalled: 0, kind: "github", held: null, ...over });
/** `planCancelQueued`'s plan for job `jobId`, its waiting row `waiting`. */
const queuedPlan = (jobId, waiting = waitingRow(jobId), over = {}) => ({ plan: { jobId, queue: "pi-jobs@build3", state: "delayed", held: false, attemptsMade: 0, stalledCounter: 0, kind: "github", target: "acme/web#4", waiting, ...over } });
const CANCEL_LINE = "It is removed from its queue before it starts; the run records of other jobs are not touched.";

test("a waiting job's line is the worker's own sentence filled from its row: times as <time>, a missing value says the bucket, an unknown reason its token", () => {
  const said = (over) => {
    const line = waitingLine(waitingRow("gh-w", over));
    return [line.text, String(html`${line.bar}`)];
  };
  assert.deepEqual(said({}), ["build3 has no free job slot", "build3 has no free job slot"]);
  assert.deepEqual(said({ why: "host-budget" }), ["build3's budget has no room for it yet", "build3&#39;s budget has no room for it yet"], "escaped in the bar, as typed in the text");
  assert.deepEqual(said({ why: "pause-window", bucket: "pause" }), ["In a pause window until 2026-10-15 12:12 UTC", 'In a pause window until <time datetime="2026-10-15T12:12:00.000Z">2026-10-15 12:12 UTC</time>']);
  // The record's own instant first; the delayed set's due when the record holds none.
  assert.equal(said({ why: "wait-after", bucket: "check", untilAt: UNTIL + 60_000 })[0], "Held until 2026-10-15 12:13 UTC");
  assert.equal(said({ why: "wait-after", bucket: "check", untilAt: null })[0], "Held until 2026-10-15 12:12 UTC");
  assert.deepEqual(said({ why: "retry", bucket: "retry", attempt: 2, attempts: 3 }), ["Attempt 2 of 3 at 2026-10-15 12:12 UTC", 'Attempt 2 of 3 at <time datetime="2026-10-15T12:12:00.000Z">2026-10-15 12:12 UTC</time>']);
  assert.equal(said({ why: "chained", bucket: "run", holder: "gh-parent" })[0], "Chained after gh-parent; starts when its folder is free");
  assert.equal(said({ why: "endpoint", endpoint: "local-gpu" })[0], "Every slot of model endpoint local-gpu is taken");
  assert.equal(said({ why: "scope-folder", host: null })[0], "Its folder is busy with another run", "a sentence with no placeholder needs no value");
  // A value the sentence needs and the row lacks: the bucket's title, which is true without it, never a hole.
  assert.equal(said({ host: null })[0], "Waiting for a free slot");
  assert.equal(said({ why: "chained", bucket: "run", holder: null })[0], "Waiting for another run to finish");
  assert.equal(said({ why: "wait-hold", bucket: "check", untilAt: null, dueAt: null })[0], "Waiting on a time or a check");
  assert.equal(said({ why: "retry", bucket: "retry", attempt: 2, attempts: null })[0], "Retry backoff");
  // A reason a newer worker wrote that this console has no words for: its token, and that there is no explanation yet.
  assert.deepEqual(said({ why: "frobnicate", known: false, bucket: "none" }), ["Recorded reason: frobnicate, no explanation yet", 'Recorded reason: <span class="code">frobnicate</span>, no explanation yet']);
  // The reader puts such a row in its own bucket, `unknown`; the line is the token's all the same, never a bucket title.
  assert.deepEqual(said({ why: "frobnicate", known: false, bucket: "unknown" }), said({ why: "frobnicate", known: false, bucket: "none" }));
  // No reason, or none a reason's charset admits: the bucket's title, "No reason was recorded" among them.
  assert.equal(said({ why: null, known: false, bucket: "none" })[0], "No reason was recorded");
  assert.equal(said({ why: "<b>x</b>", known: false, bucket: "none" })[0], "No reason was recorded");
  assert.equal(said({ why: null, known: false, bucket: "paused", state: "paused" })[0], "In a paused queue");
  assert.equal(said({ why: null, known: false, bucket: "slot", state: "waiting" })[0], "Waiting for a free slot");
  assert.equal(said({ why: null, known: false, bucket: "toString" })[0], "No reason was recorded", "a bucket outside the table is none");
  // A value is escaped wherever it comes from.
  assert.equal(said({ host: "<b>h</b>" })[1], "&lt;b&gt;h&lt;/b&gt; has no free job slot");
  assert.equal(waitingLine(null), null);
  // Past its due with no worker taking it: the due line, whatever the record said; without a due, the bucket's title.
  assert.deepEqual(said({ bucket: "due" }), ["Due since 2026-10-15 12:12 UTC; no worker has taken it", 'Due since <time datetime="2026-10-15T12:12:00.000Z">2026-10-15 12:12 UTC</time>; no worker has taken it']);
  assert.equal(said({ bucket: "due", why: null, known: false, untilAt: null })[0], "Due since 2026-10-15 12:12 UTC; no worker has taken it");
  assert.equal(said({ bucket: "due", dueAt: null })[0], DEFER_BUCKET_WORDS.due.title);
  // An instant no date can show is missing: never "at unknown", the record's own falls back to the due, then the title.
  assert.equal(said({ why: "retry", bucket: "retry", attempt: 5, attempts: 6, untilAt: 9e15 })[0], "Attempt 5 of 6 at 2026-10-15 12:12 UTC");
  assert.equal(said({ why: "retry", bucket: "retry", attempt: 5, attempts: 6, untilAt: 9e15, dueAt: -9e15 })[0], "Retry backoff");
  assert.equal(said({ why: "pause-window", bucket: "pause", untilAt: null, dueAt: 2.44e296 })[0], "In a pause window");
  assert.equal(said({ bucket: "due", dueAt: 8.64e15 + 1 })[0], DEFER_BUCKET_WORDS.due.title);
  // The last instant the leaf passes on is drawn with its four-digit year; past it is missing, though a Date holds it,
  // since the year 275760 cut to sixteen characters is a date that is not the instant's.
  assert.equal(said({ bucket: "due", dueAt: DEFER_TIME_MAX_MS })[0], "Due since 9999-12-31 23:59 UTC; no worker has taken it");
  assert.equal(said({ bucket: "due", dueAt: DEFER_TIME_MAX_MS + 1 })[0], DEFER_BUCKET_WORDS.due.title);
  assert.equal(said({ bucket: "due", dueAt: 8.64e15 })[0], DEFER_BUCKET_WORDS.due.title);
  // And before the epoch: an instant below 0 is missing too, never drawn as a date in 1969.
  assert.equal(said({ bucket: "due", dueAt: -1 })[0], DEFER_BUCKET_WORDS.due.title);
  assert.equal(said({ why: "pause-window", bucket: "pause", untilAt: 8.64e15, dueAt: null })[0], "In a pause window");
  for (const odd of [9e15, -9e15, 2.44e296, 8.64e15 + 1]) assert.ok(!said({ untilAt: odd, dueAt: odd, why: "wait-after", bucket: "check" })[0].includes("unknown"), String(odd));
  // Every reason the worker can record reads as its own sentence from a full row, with no placeholder left in it.
  const full = { untilAt: UNTIL, host: "build3", holder: "gh-parent", endpoint: "local-gpu", attempt: 2, attempts: 3 };
  for (const [why, { bucket, sentence }] of Object.entries(DEFER_WHYS)) {
    const [text, bar] = said({ ...full, why, bucket });
    assert.ok(!/[{}]/.test(text) && !/[{}]/.test(bar), `${why}: ${text}`);
    assert.notEqual(text, DEFER_BUCKET_WORDS[bucket].title, `${why}: its own sentence`);
    assert.equal(text.split(/build3|gh-parent|local-gpu|2026-10-15 12:12 UTC|\b[23]\b/).join("{}"), sentence.replace(/\{[a-z]+\}/g, "{}") + (why === "subscription-quota" || why === "subscription-reserve" ? ". Reset time unknown." : ""), `${why}: the worker's words plus the explicitly separate reset evidence`);
  }
});

test("cancel-queued: the preview says why the job waits, red with no undo; the confirm holds the job to the preview and writes one cancel-queued row", async () => {
  const { paths } = deployment();
  const plans = [];
  const removals = [];
  let plan = queuedPlan("gh-q1", waitingRow("gh-q1"), { target: "acme/web#4<b>" });
  let removed = { ok: true, jobId: "gh-q1", queue: "pi-jobs@build3", held: false };
  const rm = { ...RM, planCancelQueued: async (args) => (plans.push(args), plan), cancelQueuedJob: async (args) => (removals.push(args), removed) };
  const c = await start({ paths, a: { rm } });
  const p = await c.act("cancel-queued", { jobId: "gh-q1" });
  assert.equal(p.status, 200, p.text);
  const pj = p.json();
  assert.deepEqual(plans, [{ url: paths.valkeyUrl, jobId: "gh-q1", queue: null }], "the planner asked by id, the queue left to it");
  assert.deepEqual([pj.kind, pj.paid, pj.danger, pj.confirmLabel, pj.undo], ["cancel-queued", false, true, "Cancel the queued job", UNDO_SENTENCES.cancelledQueued]);
  assert.deepEqual(pj.summary, ["Cancel queued job gh-q1 (acme/web#4<b>)", "build3 has no free job slot", CANCEL_LINE]);
  assert.match(confirmHtml(pj), /^<div class="confirm confirm--danger"><p class="confirm__h"><svg class="ic" aria-hidden="true"><use href="#i-attention"><\/use><\/svg>Cancel queued job gh-q1 \(acme\/web#4&lt;b&gt;\)<\/p>/);
  assert.ok(pj.html.includes(`<ul class="confirm__list"><li>build3 has no free job slot</li><li>${CANCEL_LINE}</li><li>Audited as cancel-queued, with your name.</li></ul>`), pj.html);
  assert.ok(pj.html.includes(`<span>No undo: ${esc(UNDO_SENTENCES.cancelledQueued)}</span>`), "no inverse: muted, nothing bold");
  assert.ok(pj.html.includes('<button class="btn btn--confirm-danger" type="button" data-confirm>Cancel the queued job</button>'));
  // A time in the reason is a <time> in the bar, and UTC text in the answer's words.
  plan = queuedPlan("gh-q1", waitingRow("gh-q1", { why: "pause-window", bucket: "pause" }));
  const timed = (await c.act("cancel-queued", { jobId: "gh-q1", queue: "pi-jobs@build3" })).json();
  assert.equal(plans.at(-1).queue, "pi-jobs@build3", "a queue the form names goes to the planner");
  assert.equal(timed.summary[1], "In a pause window until 2026-10-15 12:12 UTC");
  assert.ok(timed.html.includes('<li>In a pause window until <time datetime="2026-10-15T12:12:00.000Z">2026-10-15 12:12 UTC</time></li>'), timed.html);
  // A plan whose waiting row could not be read says nothing about why, rather than guess.
  plan = queuedPlan("gh-q1", null);
  assert.deepEqual((await c.act("cancel-queued", { jobId: "gh-q1" })).json().summary, ["Cancel queued job gh-q1 (acme/web#4)", CANCEL_LINE]);
  // The confirm: the funnel gets the preview's expect, the job's row is written, the banner has no Undo button.
  plan = queuedPlan("gh-q1");
  const ok = await c.both("cancel-queued", { jobId: "gh-q1" });
  assert.equal(ok.confirm.status, 200, ok.confirm.text);
  assert.deepEqual(removals.at(-1), { url: paths.valkeyUrl, jobId: "gh-q1", expect: { queue: "pi-jobs@build3", attemptsMade: 0, stalledCounter: 0 }, interventionOrigin: "human" });
  const done = ok.confirm.json();
  assert.deepEqual([done.ok, done.jobId, done.queue, done.held], [true, "gh-q1", "pi-jobs@build3", false]);
  assert.deepEqual([done.change.summary, done.change.undo, done.change.inverse, done.change.kind], ["Cancelled queued job gh-q1", UNDO_SENTENCES.cancelledQueued, null, "cancel-queued"]);
  const row = lastWrite(c);
  assert.deepEqual([row.kind, row.target, row.outcome], ["cancel-queued", "gh-q1", "ok"]);
  // A held job's removal says so.
  removed = { ok: true, jobId: "gh-q1", queue: "pi-jobs@build3", held: true };
  assert.equal((await c.both("cancel-queued", { jobId: "gh-q1" })).confirm.json().held, true);
});

// ── Issues #1336 and #1337: Start now and Clear cooldown ─────────────────────────────────────────────────────────────

/** `planStartNow`'s plan for job `jobId`, held on `why`. */
const startPlan = (jobId, why = "wait-hold", over = {}) => ({ plan: { jobId, queue: "pi-jobs@build3", why, skip: why === "deferred-start" ? "date" : "check", recordedAt: T0 - 1000, untilAt: UNTIL, target: "acme/web#4", profiles: why === "deferred-start" ? [] : ["deploy-green"], afterAhead: false, waiting: waitingRow(jobId, { why, bucket: "check", trigger: 0 }), ...over } });

test("start-now: the preview says what is skipped and what still applies, paid; the confirm holds the job to the preview, names who, and writes one start-now row", async () => {
  const { paths } = deployment();
  const plans = [];
  const starts = [];
  let plan = startPlan("gh-s1");
  let started = { ok: true, jobId: "gh-s1", queue: "pi-jobs@build3", skip: "check" };
  const rm = { ...RM, planStartNow: async (args) => (plans.push(args), plan), startNowJob: async (args) => (starts.push(args), started) };
  const c = await start({ paths, a: { rm, readJobsData: async () => new Map() } });
  const p = await c.act("start-now", { jobId: "gh-s1" });
  assert.equal(p.status, 200, p.text);
  const pj = p.json();
  assert.deepEqual([plans[0].url, plans[0].jobId, plans[0].queue], [paths.valkeyUrl, "gh-s1", null]);
  assert.deepEqual([pj.kind, pj.paid, pj.danger, pj.confirmLabel, pj.undo], ["start-now", true, false, "Start now (reserve unknown)", UNDO_SENTENCES.startedNow]);
  assert.deepEqual(pj.summary, [
    "Start held job gh-s1 (acme/web#4) now",
    "Held on its wait check; asks again at 2026-10-15 12:12 UTC",
    "Skips its wait check (deploy-green), as if it had answered go; another delivery for the same item then finds it already cleared.",
    START_NOW_STILL_LINE,
    START_NOW_OLDER_LINE,
  ]);
  // A dated job: its date is what is skipped, and its trigger's own check still applies after it.
  plan = startPlan("gh-s2", "deferred-start", { profiles: ["deploy-green"], afterAhead: true });
  const dated = (await c.act("start-now", { jobId: "gh-s2", queue: "pi-jobs@build3" })).json();
  assert.equal(plans.at(-1).queue, "pi-jobs@build3");
  assert.deepEqual(dated.summary.slice(1, 4), [
    "Dated: starts after 2026-10-15 12:12 UTC",
    "Skips its date. Its item is read once more, as at its date: a date label taken off or an item that is gone still ends the request.",
    "Its trigger's own wait still applies after the date: its trigger's own time and its wait check (deploy-green).",
  ]);
  // The confirm: the funnel gets the preview's expect and the person's name; the row says who and what.
  plan = startPlan("gh-s1");
  const ok = await c.both("start-now", { jobId: "gh-s1" });
  assert.equal(ok.confirm.status, 200, ok.confirm.text);
  assert.deepEqual([starts.at(-1).jobId, starts.at(-1).by, starts.at(-1).expect], ["gh-s1", "alice", { queue: "pi-jobs@build3", why: "wait-hold", recordedAt: T0 - 1000 }]);
  const done = ok.confirm.json();
  assert.deepEqual([done.ok, done.jobId, done.queue, done.skip], [true, "gh-s1", "pi-jobs@build3", "check"]);
  assert.deepEqual([done.change.summary, done.change.inverse, done.change.kind], ["Asked held job gh-s1 to start now", null, "start-now"]);
  const row = lastWrite(c);
  assert.deepEqual([row.kind, row.target, row.outcome], ["start-now", "gh-s1", "ok"]);
  assert.ok(JSON.stringify(row).includes("alice"), "the audit row names who started it");
  // The job moved since the preview: the funnel's sentence, 409, and a failed row.
  started = { invalid: "it changed since the preview: its wait is not the one the preview read; preview again; nothing was changed (job gh-s1)" };
  const moved = await c.both("start-now", { jobId: "gh-s1" });
  assert.equal(moved.confirm.status, 409);
  assert.equal(moved.confirm.json().error, started.invalid);
  const rows = c.audit.rows.filter((r) => r.kind === "start-now" && r.action === "write");
  assert.deepEqual([rows[0].outcome, rows.at(-1).outcome, rows.at(-1).reason], ["ok", "failed", started.invalid]);
  // A person's alone: a viewer and an agent are refused, and so is a read-only console.
  assert.equal((await c.act("start-now", { jobId: "gh-s1" }, await c.cookieFor(VIEW_TOKEN))).status, 403);
  assert.equal((await c.act("start-now", { jobId: "gh-s1" }, await c.cookieFor(AGENT_TOKEN))).status, 403, "an agent names the page; it does not start a job");
  const ro = await start({ paths, a: { rm }, readOnly: true });
  assert.equal((await ro.act("start-now", { jobId: "gh-s1" })).status, 403);
  // The planner's refusals are kept, a Valkey that did not answer said in fixed words.
  plan = { refusal: "it is active now, not held on the delayed set, so there is nothing to start now; nothing was changed (job gh-s1)", status: 409 };
  assert.deepEqual([(await c.act("start-now", { jobId: "gh-s1" })).status, (await c.act("start-now", { jobId: "gh-s1" })).json().error], [409, plan.refusal]);
  plan = { unreachable: "connect ECONNREFUSED 10.9.8.7:6379" };
  const down = await c.act("start-now", { jobId: "gh-s1" });
  assert.deepEqual([down.status, down.json().error], [503, "the held job could not be read (is Valkey reachable?); nothing was changed"]);
  assert.ok(!down.text.includes("10.9.8.7"));
});

test("cooldown-clear: the preview names the model, when its cooldown would end and how many jobs wait on it; the confirm clears it once, a person's alone", async () => {
  const { paths } = deployment();
  const cleared = [];
  let plan = { plan: { model: "openai/gpt-a", kind: "rate-limited", until: UNTIL } };
  let result = { ok: true, model: "openai/gpt-a", woken: 2 };
  const rm = { ...RM, planCooldownClear: async () => plan, clearModelCooldown: async (args) => (cleared.push(args), result) };
  const cooling = (jobId, ref = "openai/gpt-a") => waitingRow(jobId, { why: "model-cooldown", bucket: "check", models: [{ ref, blocker: "cooldown", freeAt: UNTIL }] });
  let waiting = { rows: [cooling("gh-c1"), cooling("gh-c2"), cooling("gh-c3", "anthropic/claude-b"), waitingRow("gh-x")] };
  const fleet = { snapshot: async (opts) => (opts?.waiting ? { waiting } : {}) };
  const c = await start({ paths, a: { rm, fleet } });
  const p = await c.act("cooldown-clear", { model: "openai/gpt-a" });
  assert.equal(p.status, 200, p.text);
  const pj = p.json();
  assert.deepEqual([pj.kind, pj.paid, pj.danger, pj.confirmLabel, pj.undo], ["cooldown-clear", false, false, "Clear the cooldown", UNDO_SENTENCES.cooldownCleared]);
  assert.deepEqual(pj.summary, ["Clear the cooldown of openai/gpt-a", "Its cooldown would end at 2026-10-15 12:12 UTC.", "2 jobs wait on it.", COOLDOWN_CLEAR_LINE]);
  assert.ok(pj.html.includes('Its cooldown would end at <time datetime="2026-10-15T12:12:00.000Z">'), pj.html);
  waiting = { rows: [cooling("gh-c1")], truncated: true };
  assert.equal((await c.act("cooldown-clear", { model: "openai/gpt-a" })).json().summary[2], "At least 1 job waits on it (the waiting read was cut).");
  waiting = { unreachable: true };
  assert.equal((await c.act("cooldown-clear", { model: "openai/gpt-a" })).json().summary[2], "How many jobs wait on it could not be read.");
  const ok = await c.both("cooldown-clear", { model: "openai/gpt-a" });
  assert.equal(ok.confirm.status, 200, ok.confirm.text);
  assert.deepEqual([cleared.at(-1).model, cleared.at(-1).expect], ["openai/gpt-a", { until: UNTIL }]);
  assert.deepEqual([ok.confirm.json().model, ok.confirm.json().woken, ok.confirm.json().change.summary], ["openai/gpt-a", 2, "Cleared the cooldown of openai/gpt-a"]);
  const row = lastWrite(c);
  assert.deepEqual([row.kind, row.target, row.outcome], ["cooldown-clear", "openai/gpt-a", "ok"]);
  // A newer failure set a new cooldown since the preview: refused, a failed row.
  result = { invalid: "openai/gpt-a failed again since the preview and has a new cooldown; preview again; nothing was changed" };
  const again = await c.both("cooldown-clear", { model: "openai/gpt-a" });
  assert.deepEqual([again.confirm.status, again.confirm.json().error], [409, result.invalid]);
  plan = { refusal: "openai/gpt-a is not cooling down; nothing to clear", status: 409 };
  assert.equal((await c.act("cooldown-clear", { model: "openai/gpt-a" })).status, 409);
  assert.equal((await c.act("cooldown-clear", { model: "openai/gpt-a" }, await c.cookieFor(AGENT_TOKEN))).status, 403, "a person's alone");
  assert.equal((await c.act("cooldown-clear", { model: "openai/gpt-a" }, await c.cookieFor(VIEW_TOKEN))).status, 403);
  const ro = await start({ paths, a: { rm, fleet }, readOnly: true });
  assert.equal((await ro.act("cooldown-clear", { model: "openai/gpt-a" })).status, 403);
});

test("cancel-queued refusals: the planner's sentence as it is, a Valkey that did not answer in fixed words, and a job that started since the preview refused at the confirm with a failed row", async () => {
  const { paths } = deployment();
  let plan = { refusal: "job gh-q2 has made 1 attempt and waits to retry: a retry keeps its run's steer and held replies open for the next attempt, so the console cancels only a job that never started; once it runs, Cancel on its run page stops it; nothing was changed" };
  let removed = { invalid: "job gh-q2 started since the preview; nothing was changed" };
  const rm = { ...RM, planCancelQueued: async () => plan, cancelQueuedJob: async () => removed };
  const c = await start({ paths, a: { rm } });
  const retried = await c.act("cancel-queued", { jobId: "gh-q2" });
  assert.equal(retried.status, 400);
  assert.equal(retried.json().error, plan.refusal, "the planner's words, byte for byte");
  assert.equal(retried.json().ticket, undefined, "no ticket for a refusal");
  assert.match(retried.json().html, /The change was refused/);
  plan = { refusal: "job gh-q2 is active, not waiting to start; nothing was changed", status: 409 };
  assert.equal((await c.act("cancel-queued", { jobId: "gh-q2" })).status, 409, "the planner's status is kept");
  plan = { unreachable: "connect ECONNREFUSED 10.9.8.7:6379" };
  const down = await c.act("cancel-queued", { jobId: "gh-q2" });
  assert.deepEqual([down.status, down.json().error], [503, "the queued job could not be read (is Valkey reachable?); nothing was changed"]);
  assert.ok(!down.text.includes("10.9.8.7"), "the read's own error, which names a host, is not the page's");
  assert.match(down.json().html, /data-again>Try again<\/button>/);
  plan = { plan: { jobId: "gh-q2" } };
  assert.equal((await c.act("cancel-queued", { jobId: "gh-q2" })).json().error, "the change could not be planned", "a plan that names no queue is none");
  assert.equal((await c.act("cancel-queued", { jobId: "<b>" })).status, 400, "a job id outside the charset is refused");
  // The job started between the preview and the confirm: the funnel's sentence, 409, the ok row then a failed one.
  plan = queuedPlan("gh-q2");
  const started = await c.both("cancel-queued", { jobId: "gh-q2" });
  assert.equal(started.confirm.status, 409);
  assert.equal(started.confirm.json().error, removed.invalid);
  assert.match(started.confirm.json().html, /The change did not go through/);
  assert.deepEqual(c.audit.rows.filter((r) => r.kind === "cancel-queued").map((r) => [r.target, r.outcome, r.reason ?? null]), [["gh-q2", "ok", null], ["gh-q2", "failed", removed.invalid]]);
  removed = { unreachable: "connect ECONNREFUSED 10.9.8.7:6379" };
  const lost = await c.both("cancel-queued", { jobId: "gh-q2" });
  assert.deepEqual([lost.confirm.status, lost.confirm.json().error], [503, VALKEY_UNREACHABLE]);
  // The removal was sent and Valkey did not answer: it may have landed, so the bar says the change did not finish and
  // never that nothing was changed.
  removed = { invalid: "the job may or may not have been removed: its removal was asked for and not answered within the bound; look at the fleet (job gh-q2)", partial: true };
  const unsure = await c.both("cancel-queued", { jobId: "gh-q2" });
  assert.equal(unsure.confirm.status, 409);
  assert.match(unsure.confirm.json().html, /The change did not finish/);
  assert.ok(!unsure.confirm.json().html.includes("Nothing was changed"), unsure.confirm.json().html);
});

// Issue #1252: a model this console's host binds to a ChatGPT sign-in that its Codex catalog does not offer is said in
// the previews that name one: a line, never a refusal, since bindings are per host.
test("trigger add, trigger edit and a resident's entry say a model this host's ChatGPT sign-in does not offer, and only then (#1252)", async (t) => {
  const { dir, paths } = deployment();
  t.after(() => rmSync(`${dir}.residents`, { recursive: true, force: true }));
  writeFileSync(paths.triggersPath, `${JSON.stringify({ version: 16, triggers: [], residents: {} }, null, 2)}\n`);
  let held = [{ provider: "openai", kind: "subscription" }];
  const digest = `ghcr.io/edgehero/pi-job@sha256:${"e".repeat(64)}`;
  const residentEntries = createResidentEntryActions({ paths, now: () => T0, readHosts: async () => ({ hosts: [{ name: "mini1", imageRepoDigests: [digest] }] }), workerName: "mini1" });
  const c = await start({ paths, a: { residentEntries, catalogHeld: () => held } });
  const line = /openai\/gpt-5\.4-mini is not offered by the ChatGPT sign-in openai is bound to on this console's host \(its Codex catalog\): there, a job or resident naming it is refused \(auth-model-not-offered\)\. It offers openai\/gpt-/;
  const add = await c.act("trigger-add", { trigger: { kind: "label", labels: ["x"], flow: "f", provider: "openai", model: "gpt-5.4-mini" } });
  assert.equal(add.status, 200, add.text);
  assert.match(add.json().summary.join("\n"), line);
  const offered = await c.act("trigger-add", { trigger: { kind: "label", labels: ["x"], flow: "f", provider: "openai", model: "gpt-5.6-luna" } });
  assert.doesNotMatch(offered.json().summary.join("\n"), /not offered/);
  const desk = await c.act("resident-add", { name: "sorter", purpose: "sorts", command: "/triage --since 1h", models: ["openai/gpt-5.4-mini"], dayHoldUsd: "0.30", heartbeat: false });
  assert.equal(desk.status, 200, desk.text);
  assert.match(desk.json().summary.join("\n"), line);
  await c.both("trigger-add", { trigger: { kind: "label", labels: ["x"], flow: "f", provider: "openai", model: "gpt-5.6-luna" } });
  const edit = await c.act("trigger-edit", { index: 0, provider: "openai", model: "gpt-5.4-mini" });
  assert.equal(edit.status, 200, edit.text);
  assert.match(String(edit.json().summary), line);
  // A key reaches the whole openai catalog: nothing said.
  held = [{ provider: "openai", kind: "key" }];
  assert.doesNotMatch((await c.act("trigger-add", { trigger: { kind: "label", labels: ["x"], flow: "f", provider: "openai", model: "gpt-5.4-mini" } })).json().summary.join("\n"), /not offered/);
});

test("trigger add previews the actual per-run reserve and authorization without marking the file write paid (#750)", async () => {
  const { paths } = deployment();
  const modelEndpoints = { endpoints: [{ id: "ollama", host: "host.docker.internal", port: 11434, slots: 2 }], models: { providers: { ollama: { baseUrl: "http://host.docker.internal:11434/v1", api: "openai-completions", models: [{ id: "qwen3" }] } } } };
  const estimates = [];
  const rm = { ...RM, estimateReserve: (run, inputs) => { estimates.push({ run, inputs }); return RM.estimateReserve(run, inputs); } };
  const c = await start({ paths, a: { rm, env: { PI_MAX_COST_USD: "9" }, modelEndpoints: () => modelEndpoints, builtinModel: () => null } });
  const free = await c.act("trigger-add", { trigger: { kind: "comment", forge: "gitlab", phrase: "@pi", flow: "fix", provider: "ollama", model: "qwen3", maxTurns: 7 } });
  assert.equal(free.status, 200, free.text);
  assert.equal(free.json().paid, false, "the edit itself starts no run");
  assert.match(free.json().summary.join("\n"), /Each future run is paid\. It holds 1 job slot and \$0\.00/);
  assert.match(free.json().summary.join("\n"), /Developer access \(30\) or higher/);
  assert.equal(estimates[0].run.maxTurns, 7);
  assert.equal(estimates[0].inputs.modelEndpoints, modelEndpoints);
  assert.equal(estimates[0].inputs.overlay.maxCostUsd, "2");
  assert.equal(estimates[0].inputs.env.PI_MAX_COST_USD, "9");
  const paid = await c.act("trigger-add", { trigger: { kind: "pull_request", forge: "github", action: ["review_submitted"], reviewState: ["approved"], flow: "review", provider: "anthropic", model: "priced-model" } });
  assert.equal(paid.status, 200, paid.text);
  assert.match(paid.json().summary.join("\n"), /reviewer's association must be OWNER, MEMBER or COLLABORATOR/);
  assert.match(paid.json().summary.join("\n"), /1 job slot and \$2\.00/);
  assert.doesNotMatch(paid.json().summary.join("\n"), /\$9\.00/, "overlay precedence is the worker's reserve rule");
  for (const [trigger, who] of [
    [{ kind: "cron", id: "daily", pattern: "0 6 * * *", folder: "/srv/repo", task: "t", flow: "fix" }, /scheduler starts it on its schedule/],
    [{ kind: "label", labels: ["go"], flow: "fix" }, /label event supplies the approval/],
    [{ kind: "pull_request", action: ["opened"], flow: "review" }, /pull request author's association must be OWNER, MEMBER or COLLABORATOR/],
    [{ kind: "pull_request", action: ["labeled"], labels: ["ready"], flow: "review" }, /collaborator-applied matching label supplies approval/],
    [{ kind: "comment", phrase: "@pi", flow: "fix" }, /commenter's GitHub association must be OWNER, MEMBER or COLLABORATOR/],
    [{ kind: "issue", action: ["closed"], number: 7, once: true, flow: "fix" }, /closer must have repository write access/],
    [{ kind: "comment", forge: "forgejo", phrase: "@pi", flow: "fix" }, /owner, admin or write permission/],
    [{ kind: "comment", forge: "azure", repository: "web", phrase: "@pi", flow: "fix" }, /Azure DevOps project member/],
  ]) {
    const preview = await c.act("trigger-add", { trigger });
    assert.equal(preview.status, 200, preview.text);
    assert.match(preview.json().summary.join("\n"), who);
  }
  assert.equal(c.audit.rows.filter((r) => r.action === "write").length, 0, "preview starts and writes nothing");
  const edit = await c.act("trigger-edit", { index: 0, flow: "review", progress: true });
  assert.match(edit.json().html, /Jobs already in line retain their queued fields/);
  assert.match(edit.json().html, /missing a narrowing this trigger now sets is refused before spend/);
});

test("every console trigger add writes exactly the tool planner's entry, including its secret-bundle opt-out (#750)", async () => {
  const entries = [
    { kind: "cron", id: "nightly", pattern: "0 6 * * *", folder: "/srv/repo", flow: "fix", task: "operator task", maxTurns: 7, progress: true, steer: true },
    { kind: "label", forge: "github", labels: ["bug"], flow: "fix", provider: "anthropic", model: "claude-sonnet-4-5", maxTurns: 8 },
    { kind: "comment", forge: "gitlab", phrase: "/agent", flow: "fix", statusComment: true, recover: true, steer: false },
    { kind: "pull_request", forge: "github", action: ["review_submitted"], reviewState: ["approved"], flow: "review" },
    { kind: "issue", forge: "github", action: ["closed"], number: 7, once: true, flow: "follow-up" },
  ];
  for (const trigger of entries) {
    const { paths } = deployment();
    const planned = WP.planTriggerAdd({ params: trigger, paths, env: {} });
    assert.ok(planned.plan, planned.refusal);
    const c = await start({ paths });
    const result = await c.both("trigger-add", { trigger });
    assert.equal(result.confirm.status, 200, result.confirm.text);
    const actual = JSON.parse(read(paths.triggersPath)).triggers.at(-1);
    assert.deepEqual(actual, planned.plan.entry, `${trigger.kind}: same entry as add tool`);
    assert.equal(actual.run.secretBundle, false);
    assert.match(result.preview.html, /secretBundle(?:&quot;|"):\s*false/, "the person sees the opt-out before approving");
  }
});

test("console trigger edit writes all shared tool fields and its Undo restores numeric and false values (#750)", async () => {
  const { paths } = deployment();
  const before = { on: { type: "label", any: ["bug"] }, run: { kind: "github", flow: "fix", maxTurns: 30, progress: false, statusComment: true, recover: true, steer: true, secrets: { TOKEN: "op://vault/secret-ref-canary" } } };
  writeFileSync(paths.triggersPath, JSON.stringify({ triggers: [before] }));
  const c = await start({ paths });
  const values = { index: 0, flow: "review", maxTurns: 12, progress: true, statusComment: false, recover: false, steer: false };
  const result = await c.both("trigger-edit", values);
  assert.equal(result.confirm.status, 200, result.confirm.text);
  assert.deepEqual(JSON.parse(read(paths.triggersPath)).triggers[0].run, { ...before.run, ...Object.fromEntries(Object.entries(values).filter(([k]) => k !== "index")) });
  const inverse = result.confirm.json().change.inverse;
  assert.deepEqual(inverse, { action: "trigger-edit", body: { index: 0, flow: "fix", maxTurns: 30, progress: false, statusComment: true, recover: true, steer: true } });
  const undone = await c.both(inverse.action, inverse.body);
  assert.equal(undone.confirm.status, 200, undone.confirm.text);
  assert.deepEqual(JSON.parse(read(paths.triggersPath)).triggers[0], before);
  const invalid = await c.act("trigger-edit", { index: 0, flow: "fix", maxTurns: 0 });
  assert.equal(invalid.status, 400);
  assert.match(invalid.json().error, /maxTurns/);
  assert.deepEqual(JSON.parse(read(paths.triggersPath)).triggers[0], before, "invalid edit writes nothing");
});

test("Fire now uses paid single-use confirmation, protects the audit boundary and binds its trigger index (#750)", async () => {
  const { paths } = deployment();
  let queued = 0;
  const rm = { ...RM,
    planTriggerFire: async ({ index }) => ({ plan: { index, schedulerId: "daily", queue: "pi-jobs", fileDigest: "a".repeat(64), reserve: { slots: 1, dollarsMicros: 2_000_000, capMicros: 2_000_000, zeroRated: false }, summary: [`Fire cron trigger row ${index + 1} (daily) now, once`] } }),
    enqueueTriggerFire: async (p) => { assert.equal(p.index, 0); queued++; return { ok: true, jobId: "manual:daily:1", queue: "pi-jobs" }; },
  };
  const c = await start({ paths, a: { rm } });
  const viewer = await c.cookieFor(VIEW_TOKEN);
  assert.equal((await c.act("trigger-fire", { index: 0 }, viewer)).status, 403);
  const p = await c.act("trigger-fire", { index: 0 });
  assert.equal(p.status, 200, p.text);
  assert.equal(p.json().paid, true);
  assert.equal(p.json().confirmLabel, "Fire now for up to $2.00");
  assert.equal(queued, 0);
  assert.equal((await c.confirm("trigger-fire", p.json().ticket)).status, 200);
  assert.equal(queued, 1);
  assert.equal((await c.confirm("trigger-fire", p.json().ticket)).status, 409);
  const blocked = await c.act("trigger-fire", { index: 0 });
  c.audit.failNext = 1;
  assert.equal((await c.confirm("trigger-fire", blocked.json().ticket)).status, 500);
  assert.equal(queued, 1, "audit failure queues nothing");
  const stale = await c.act("trigger-fire", { index: 0 });
  c.advance(300001);
  assert.equal((await c.confirm("trigger-fire", stale.json().ticket)).status, 409);
  assert.equal(queued, 1, "expired ticket queues nothing");
  const ro = await start({ paths, a: { rm }, readOnly: true });
  assert.equal((await ro.act("trigger-fire", { index: 0 })).status, 403);
});

test("issue #1254: Update now fires the project's roadmap trigger once, through Fire now's planner and a paid confirm, a person's alone", async () => {
  const { paths } = deployment();
  writeFileSync(paths.triggersPath, JSON.stringify({ triggers: [{ on: { type: "cron", id: "nightly", schedule: "0 1 * * *" }, run: { kind: "local", folder: "/srv/x", flow: "fix" } }, { on: { type: "cron", id: "roadmap-web", schedule: "0 6 * * *" }, run: { kind: "local", folder: "/srv/web", flow: "roadmap-keeper", roadmap: { project: "web" } } }] }));
  const asked = [];
  let queued = null;
  const rm = { ...RM,
    planTriggerFire: async (o) => (asked.push(o), { plan: { index: o.index, schedulerId: "roadmap-web", queue: "pi-jobs", fileDigest: "a".repeat(64), roadmap: "web", reserve: { slots: 1, dollarsMicros: 2_000_000, capMicros: 2_000_000, zeroRated: false }, summary: ["Fire cron trigger row 2 (roadmap-web) now, once"] } }),
    enqueueTriggerFire: async (p) => ((queued = p), { ok: true, jobId: "manual:roadmap-web:1", queue: "pi-jobs" }),
  };
  const c = await start({ paths, a: { rm } });
  assert.equal((await c.act("roadmap-update-now", { project: "web" }, await c.cookieFor(VIEW_TOKEN))).status, 403);
  assert.equal((await c.act("roadmap-update-now", { project: "web" }, await c.cookieFor(AGENT_TOKEN))).status, 403, "a person's alone");
  const p = await c.act("roadmap-update-now", { project: "web" });
  assert.equal(p.status, 200, p.text);
  assert.equal(p.json().paid, true);
  assert.equal(p.json().summary[0], "Update web's roadmap now: its roadmap trigger runs once");
  assert.deepEqual([asked.at(-1).index, asked.at(-1).allowRoadmap], [1, true], "the row that keeps web's roadmap, as a roadmap's");
  assert.equal(queued, null, "the preview queues nothing");
  assert.equal((await c.confirm("roadmap-update-now", p.json().ticket)).status, 200);
  assert.equal(queued.roadmap, "web");
  assert.equal(lastWrite(c).kind, "roadmap-update-now");
  assert.match((await c.act("roadmap-update-now", { project: "api" })).json().error, /No cron trigger keeps api's roadmap/);
});

test("managed forks use single-use paid confirmation, preserve point binding and redact the message from audit", async () => {
  const { paths } = deployment();
  const message = "fork-message-canary-secret";
  let applied = 0;
  const rm = { ...RM,
    planRunFork: async (args) => {
      assert.deepEqual([args.jobId, args.entry, args.position, args.message], ["gh-source", "abc123", "before", message]);
      return { plan: { queue: "pi-jobs", branch: "pi/issue-7-fork-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", job: { fork: { id: "a".repeat(32), fromEntry: args.entry, position: args.position } }, reserve: { slots: 1, dollarsMicros: 2_000_000 }, request: args } };
    },
    enqueueRunFork: async (plan) => {
      applied++;
      assert.equal(plan.request.message, message);
      return { ok: true, jobId: "gh-fork", queue: "pi-jobs" };
    },
  };
  const c = await start({ paths, a: { rm } });
  const viewer = await c.cookieFor(VIEW_TOKEN);
  assert.equal((await c.act("run-fork", { jobId: "gh-source", point: "abc123:before", message }, viewer)).status, 403);
  const p = await c.act("run-fork", { jobId: "gh-source", point: "abc123:before", message });
  assert.equal(p.status, 200, p.text);
  assert.match(p.json().summary.join("\n"), /Branch pi\/issue-7-fork-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/);
  assert.equal(applied, 0);
  const ticket = p.json().ticket;
  const done = await c.confirm("run-fork", ticket);
  assert.equal(done.status, 200, done.text);
  assert.deepEqual(done.json().change.inverse, { action: "cancel-queued", body: { jobId: "gh-fork", queue: "pi-jobs" } });
  assert.equal((await c.confirm("run-fork", ticket)).status, 409);
  assert.equal(applied, 1);
  assert.doesNotMatch(JSON.stringify(c.audit.rows), new RegExp(message));
});

test("a re-run's Undo is decided at the confirm: the bar says the banner will offer it, and the banner's Undo is a cancel-queued form for the job it queued", async () => {
  const { paths } = deployment();
  const queued = { ok: true, jobId: "cron:t0:1760530000000", queue: "pi-jobs" };
  const plans = [];
  const rm = {
    ...RM,
    planRerun: async () => ({ plan: { kind: "cron", jobId: "cron:t0:1760520000000", queue: "pi-jobs", schedule: {}, job: { flow: "nightly" }, runFields: null, reserve: { slots: 1, dollarsMicros: 2_000_000, capMicros: 2_000_000, zeroRated: false } } }),
    enqueueRerun: async () => queued,
    planCancelQueued: async (args) => (plans.push(args), queuedPlan(args.jobId, waitingRow(args.jobId, { queue: "pi-jobs", why: null, known: false, bucket: "slot", state: "waiting" }), { queue: "pi-jobs", state: "waiting" })),
  };
  const c = await start({ paths, a: { rm } });
  const p = (await c.act("rerun", { jobId: "cron:t0:1760520000000" })).json();
  // Undoable at the preview although no inverse exists yet: the act in bold, never "No undo:".
  assert.equal(p.undo, UNDO_SENTENCES.rerunBefore);
  assert.ok(p.html.includes(`<span>Undo: <b>${esc(UNDO_SENTENCES.rerunBefore)}</b></span>`), p.html);
  const res = await c.confirm("rerun", p.ticket);
  assert.equal(res.status, 200, res.text);
  const { change } = res.json();
  assert.equal(change.undo, "Cancel cron:t0:1760530000000 before it starts");
  assert.deepEqual(change.inverse, { action: "cancel-queued", body: { jobId: "cron:t0:1760530000000", queue: "pi-jobs" } });
  assert.deepEqual(c.sessions.flashes.at(-1).change, change, "the banner the next page shows carries it");
  // The banner draws it as a form for that cancel, which the script reads back to exactly that body.
  const banner = String(doneBannerHtml(change));
  assert.ok(banner.includes("<b>Undo:</b> Cancel cron:t0:1760530000000 before it starts.</p>"), banner);
  const { action, form } = undoFormOf(banner);
  const body = scriptBodyOf()(form);
  assert.deepEqual([action, body], ["cancel-queued", change.inverse.body]);
  // Pressing it previews that cancel like any other write: a new ticket, the new job by id and queue.
  const undo = await c.act(action, body);
  assert.equal(undo.status, 200, undo.text);
  assert.deepEqual(plans, [{ url: paths.valkeyUrl, jobId: "cron:t0:1760530000000", queue: "pi-jobs" }]);
  assert.deepEqual(undo.json().summary, ["Cancel queued job cron:t0:1760530000000 (acme/web#4)", "Waiting for a free slot", CANCEL_LINE]);
});

test("an Undo decided at the confirm that cannot be offered costs the banner its button, never the answer: 200, a sentence that says so and a log line", async () => {
  const { paths } = deployment();
  const logs = [];
  const rows = [];
  let enqueued = 0;
  let t = T0;
  const deps = {
    now: () => t,
    log: (line) => logs.push(line),
    fs: nodeFs,
    config: {},
    tickets: makeConfirmTickets({ now: () => t }),
    audit: { append: (row) => (rows.push(row), { ...row, seq: rows.length }) },
    sessions: { setFlash: () => true },
    hub: null,
    actionDeps: { rm: { ...RM, planRerun: async () => ({ plan: { kind: "cron", queue: "pi-jobs", schedule: {}, job: {}, runFields: null, reserve: null } }), enqueueRerun: async () => ((enqueued += 1), { ok: true, jobId: "cron:t0:1", queue: "pi-jobs" }) }, paths, env: {} },
  };
  const ctxOf = (step, body) => ({ deps, session: { id: "s1", name: "alice", role: "operator" }, body, route: { path: `/api/act/rerun/${step}` }, record: () => {}, json: (status, b) => ({ status, body: b }), actor: () => ({ name: "alice", role: "operator", session: "a1b2c3d4e5f6" }) });
  const rerun = ACTIONS.find((a) => a.name === "rerun");
  // The rule at the confirm, broken two ways: an inverse naming no action, and an Undo sentence that throws.
  const broken = [
    { ...rerun, inverse: (out, body, result) => (result === undefined ? null : { action: "no-such-action", body: {} }) },
    { ...rerun, undo: (out, body, result) => { if (result !== undefined) throw new TypeError("no words"); return UNDO_SENTENCES.rerunBefore; } },
  ];
  for (const action of broken) {
    const p = await previewAction(ctxOf("preview", { jobId: "cron:t0:0" }), action);
    assert.equal(p.status, 200, JSON.stringify(p.body));
    const c = await confirmAction(ctxOf("confirm", { ticket: p.body.ticket }), action);
    assert.equal(c.status, 200, JSON.stringify(c.body));
    assert.deepEqual([c.body.ok, c.body.jobId, c.body.change.inverse, c.body.change.undo], [true, "cron:t0:1", null, UNDO_SENTENCES.rerunUnnamed]);
    assert.equal(logs.at(-1), "console: the rerun Undo could not be decided after the write (error); its banner offers none");
  }
  assert.equal(enqueued, 2, "each write landed once");
  assert.deepEqual(rows.map((r) => [r.kind, r.action, r.outcome]), [["run-rerun", "write", "ok"], ["run-rerun", "write-applied", "ok"], ["run-rerun", "write", "ok"], ["run-rerun", "write-applied", "ok"]], "an intent and a receipt each, no failed row: the write landed");
});

test("a successful re-run with incomplete touch accounting keeps success and warns in its response and next-page banner", async () => {
  const { paths } = deployment();
  let enqueued = 0;
  const rm = {
    ...RM,
    planRerun: async () => ({ plan: { kind: "cron", queue: "pi-jobs", schedule: {}, job: {}, runFields: null, reserve: null } }),
    enqueueRerun: async () => { enqueued++; return { ok: true, jobId: "cron:t0:1", queue: "pi-jobs", touchWarning: "touch-tracking-incomplete" }; },
    planCancelQueued: async () => ({ error: "already-started" }),
  };
  const c = await start({ paths, a: { rm } });
  const preview = await c.act("rerun", { jobId: "cron:t0:0" });
  assert.equal(preview.status, 200, preview.text);
  const result = await c.confirm("rerun", preview.json().ticket);
  assert.equal(result.status, 200, result.text);
  assert.equal(result.json().ok, true);
  assert.equal(result.json().touchWarning, "touch-tracking-incomplete");
  assert.match(result.json().change.summary, /accounting is incomplete and waiting to be settled on the Zero touch page/);
  const banner = String(doneBannerHtml(c.sessions.flashes.at(-1).change));
  assert.match(banner, /The action succeeded; do not repeat it for its metric/);
  assert.equal((await c.confirm("rerun", preview.json().ticket)).status, 409);
  assert.equal(enqueued, 1, "a telemetry warning never retries the successful paid action");
});

test("fleet-pause and fleet-resume: the kill switch's decision refuses a resume at the preview; the reader's funnel at the confirm", async () => {
  const { paths } = deployment();
  const calls = [];
  const fleet = {
    snapshot: async () => ({}),
    pause: async () => (calls.push("pause"), { results: [{ shown: "redis://h/0", res: { ok: true, queues: ["pi-jobs"] } }] }),
    resume: async () => (calls.push("resume"), { results: [{ shown: "redis://h/0", res: { unreachable: "down", partial: { done: ["pi-jobs"], failed: "pi-jobs@m" } } }] }),
  };
  let refuseResume = true;
  const c = await start({ paths, a: { fleet, killSwitchPlanFn: ({ paused }) => (!paused && refuseResume ? { refused: "VALKEY_URL disagrees: it resumes neither" } : { urls: ["redis://user:secret-pass@h/0"], disagreement: null }) } });
  const p = await c.act("fleet-pause", {});
  assert.ok(!p.text.includes("secret-pass"), "a Valkey password is never shown");
  const done = await c.confirm("fleet-pause", p.json().ticket);
  assert.equal(done.status, 200);
  assert.deepEqual(done.json().results, [{ valkey: "redis://h/0", ok: true, queues: ["pi-jobs"] }]);
  const refused = await c.act("fleet-resume", {});
  assert.equal(refused.status, 400);
  assert.match(refused.json().error, /resumes neither/);
  refuseResume = false;
  const partial = await c.both("fleet-resume", {});
  assert.equal(partial.confirm.status, 409);
  assert.match(partial.confirm.json().error, /^stopped after pi-jobs, failed at pi-jobs@m on redis:\/\/h\/0\. The kill switch did not reach every queue\./);
  assert.deepEqual(calls, ["pause", "resume"]);
  assert.equal(c.audit.rows.at(-1).outcome, "failed");
});

test("a fleet resume's Undo pauses again exactly what was paused before it, never every queue: the fleet, one queue, or the queues named to pause by hand", async () => {
  // From a fleet partly paused (one host's queue), Resume fleet and then its Undo paused all seven queues: the hosts
  // the operator had left running stopped too.
  const { paths } = deployment();
  const names = ["pi-jobs", "pi-jobs@alpha", "pi-jobs@beta", "pi-jobs@gamma", "pi-jobs@delta", "pi-jobs@eps", "pi-jobs@zeta"];
  let pausedNow = new Set(["pi-jobs@beta"]);
  let answers = true;
  const acted = [];
  const fleet = {
    snapshot: async () => (answers ? { queueCounts: names.map((queue) => ({ queue, paused: pausedNow.has(queue), counts: { waiting: 1 } })) } : null),
    resume: async () => (acted.push(["resume"]), (pausedNow = new Set()), { results: [{ shown: "redis://h/0", res: { ok: true, queues: names } }] }),
    pause: async () => (acted.push(["pause"]), (pausedNow = new Set(names)), { results: [{ shown: "redis://h/0", res: { ok: true, queues: names } }] }),
    pauseQueue: async ({ queue, paused }) => (acted.push([paused ? "pause" : "resume", queue]), paused ? pausedNow.add(queue) : pausedNow.delete(queue), { ok: true }),
  };
  const c = await start({ paths, a: { fleet, killSwitchPlanFn: () => ({ urls: ["redis://h/0"], disagreement: null }) } });
  // One queue paused: the Undo is that queue's pause, and previewing then confirming it pauses that queue alone.
  const one = await c.both("fleet-resume", {});
  assert.match(one.preview.html, /Undo: <b>Pause queue pi-jobs@beta again<\/b>/);
  const change = one.confirm.json().change;
  assert.deepEqual([change.undo, change.inverse], ["Pause queue pi-jobs@beta again", { action: "queue-pause", body: { queue: "pi-jobs@beta" } }]);
  await c.both(change.inverse.action, change.inverse.body);
  assert.deepEqual(acted, [["resume"], ["pause", "pi-jobs@beta"]], "the Undo paused the one queue that was paused, never the fleet");
  assert.deepEqual([...pausedNow], ["pi-jobs@beta"]);
  // Two of seven: no one write carries the set, so there is no inverse, and the sentence names them.
  pausedNow = new Set(["pi-jobs@alpha", "pi-jobs@gamma"]);
  const two = await c.both("fleet-resume", {});
  assert.match(two.preview.html, /No undo: Pause queues pi-jobs@alpha, pi-jobs@gamma again, each with its own Pause: no single write pauses only those\./);
  assert.deepEqual([two.confirm.json().change.inverse, two.confirm.json().change.undo], [null, "Pause queues pi-jobs@alpha, pi-jobs@gamma again, each with its own Pause: no single write pauses only those."]);
  // The whole fleet: the fleet's pause, as before.
  pausedNow = new Set(names);
  const all = await c.both("fleet-resume", {});
  assert.deepEqual(all.confirm.json().change.inverse, { action: "fleet-pause", body: {} });
  // A fleet that did not answer names no set: no inverse, never every queue.
  answers = false;
  const blind = await c.both("fleet-resume", {});
  assert.deepEqual([blind.confirm.json().change.inverse, blind.confirm.json().change.undo], [null, UNDO_SENTENCES.resumeUnread]);
  assert.ok(!acted.slice(2).some(([what]) => what === "pause"), "no Undo paused anything by itself");
});

test("a queue's own switch asks the reader for that queue, so one past the queues a preview reads is still found and switched", async () => {
  // The reader reads a bounded number of the switch's queues and always the one a preview names (`opts.queue`).
  const { paths } = deployment();
  const asked = [];
  const acted = [];
  const fleet = {
    snapshot: async (opts) => {
      asked.push(opts ?? null);
      const named = typeof opts?.queue === "string" ? [{ queue: opts.queue, paused: false, counts: { waiting: 0, paused: 0 } }] : [];
      return { queueCounts: [{ queue: "pi-jobs", paused: false, counts: { waiting: 0, paused: 0 } }, ...named], switchTotal: 250, switchTruncated: true, switchIncomplete: null };
    },
    pauseQueue: async ({ queue, paused }) => (acted.push([paused ? "pause" : "resume", queue]), { ok: true }),
  };
  const c = await start({ paths, a: { fleet, killSwitchPlanFn: () => ({ urls: ["redis://h/0"], disagreement: null }) } });
  const r = await c.both("queue-pause", { queue: "pi-jobs@far" });
  assert.equal(r.confirm.status, 200, r.confirm.text);
  assert.deepEqual(acted, [["pause", "pi-jobs@far"]]);
  assert.ok(asked.length > 0 && asked.every((o) => o?.switchQueues === true && o?.queue === "pi-jobs@far"), JSON.stringify(asked));
});

test("a fleet or queue switch previews over the queues the switch flips: a stopped host's paused queue is named, counted, and paused again by the Undo", async () => {
  // The registry names alpha and beta; zeta's host left it, while its queue, its paused flag and its two jobs stay. The
  // resume flips zeta too, so a preview over the registry's queues hid zeta's jobs and its Undo left zeta running.
  const { paths } = deployment();
  const registry = ["pi-jobs", "pi-jobs@alpha", "pi-jobs@beta"];
  const flipped = [...registry, "pi-jobs@zeta"];
  let pausedNow = new Set(["pi-jobs@beta", "pi-jobs@zeta"]);
  const asked = [];
  const acted = [];
  const rows = (names) => names.map((queue) => ({ queue, paused: pausedNow.has(queue), counts: { paused: queue === "pi-jobs@zeta" && pausedNow.has(queue) ? 2 : 0, waiting: 0 } }));
  const fleet = {
    snapshot: async (opts) => (asked.push(opts?.switchQueues === true), { queueCounts: rows(opts?.switchQueues === true ? flipped : registry) }),
    resume: async () => (acted.push(["resume"]), (pausedNow = new Set()), { results: [{ shown: "redis://h/0", res: { ok: true, queues: flipped } }] }),
    pauseQueue: async ({ queue, paused }) => (acted.push([paused ? "pause" : "resume", queue]), paused ? pausedNow.add(queue) : pausedNow.delete(queue), { ok: true }),
  };
  const c = await start({ paths, a: { fleet, killSwitchPlanFn: () => ({ urls: ["redis://h/0"], disagreement: null }) } });
  const two = await c.both("fleet-resume", {});
  assert.equal(two.preview.count, 2, "zeta's jobs are counted: the resume lets them start");
  assert.match(two.preview.html, /2 jobs wait to start in the paused queues \(pi-jobs@beta, pi-jobs@zeta\)/, "the preview names what it resumes");
  assert.deepEqual([two.confirm.json().change.inverse, two.confirm.json().change.undo], [null, "Pause queues pi-jobs@beta, pi-jobs@zeta again, each with its own Pause: no single write pauses only those."]);
  // Zeta alone: its queue's pause is the Undo, and that queue's own preview takes it (the write does: the reader's pauseQueue).
  pausedNow = new Set(["pi-jobs@zeta"]);
  const one = await c.both("fleet-resume", {});
  const change = one.confirm.json().change;
  assert.deepEqual([change.undo, change.inverse], ["Pause queue pi-jobs@zeta again", { action: "queue-pause", body: { queue: "pi-jobs@zeta" } }]);
  const undo = await c.both(change.inverse.action, change.inverse.body);
  assert.equal(undo.confirm.status, 200, undo.confirm.text);
  assert.deepEqual([...pausedNow], ["pi-jobs@zeta"], "the Undo paused zeta again, and nothing else");
  assert.deepEqual(acted, [["resume"], ["resume"], ["pause", "pi-jobs@zeta"]]);
  assert.ok(asked.length > 0 && asked.every(Boolean), "every switch preview read the switch's queues");
  // The fleet's pause only when every queue the switch flips was paused: the registry's three of four is a set no write
  // carries, since Pause fleet would stop zeta, which was running.
  pausedNow = new Set(registry);
  assert.equal((await c.both("fleet-resume", {})).confirm.json().change.inverse, null);
  pausedNow = new Set(flipped);
  assert.deepEqual((await c.both("fleet-resume", {})).confirm.json().change.inverse, { action: "fleet-pause", body: {} });
});

// Issue #1053: a switch preview's read where Valkey answered one queue's read with an error (its meta key holding a
// string) refused every one-queue preview as "the fleet could not be read (is Valkey reachable?)".
test("a switch read that Valkey answered with an error for one queue names it: that queue's preview refuses by name, another's goes on, the fleet's list it as not counted (#1053)", async () => {
  const { paths } = deployment();
  let errored = [{ queue: "pi-jobs@hostb", error: "WRONGTYPE" }];
  const acted = [];
  const fleet = {
    snapshot: async () => ({ queueCounts: [{ queue: "pi-jobs", paused: false, counts: { waiting: 1 } }, { queue: "pi-jobs@hosta", paused: true, counts: { paused: 2 } }], queueErrors: Object.fromEntries(errored.map((e) => [e.queue, e.error])) }),
    pause: async () => (acted.push("pause"), { results: [{ shown: "redis://h/0", res: { ok: true, queues: ["pi-jobs", "pi-jobs@hosta", "pi-jobs@hostb"] } }] }),
    resume: async () => (acted.push("resume"), { results: [{ shown: "redis://h/0", res: { ok: true, queues: ["pi-jobs", "pi-jobs@hosta", "pi-jobs@hostb"] } }] }),
    pauseQueue: async ({ queue, paused }) => (acted.push(`${paused ? "pause" : "resume"} ${queue}`), { ok: true }),
  };
  const c = await start({ paths, a: { fleet, killSwitchPlanFn: () => ({ urls: ["redis://h/0"], disagreement: null }) } });
  // Its own queue: refused, by name and code, never as the whole fleet unread.
  for (const action of ["queue-pause", "queue-resume"]) {
    const own = await c.act(action, { queue: "pi-jobs@hostb" });
    assert.equal(own.status, 400, own.text);
    assert.equal(own.json().error, queueErroredRefusal("pi-jobs@hostb", "WRONGTYPE"));
  }
  assert.equal(queueErroredRefusal("pi-jobs@hostb", "WRONGTYPE"), "pi-jobs@hostb could not be read: Valkey answers bull:pi-jobs@hostb:meta with WRONGTYPE, so whether it is paused is not known here. Remove or repair that key first; nothing was changed");
  // Another queue's preview goes on, and its switch is made.
  const other = await c.both("queue-pause", { queue: "pi-jobs" });
  assert.equal(other.confirm.status, 200, other.confirm.text);
  assert.ok(!JSON.stringify(other.preview).includes("hostb"), "another queue's error is no part of this one's preview");
  // The fleet's pause lists it, and says it is not in the counts.
  const line = SWITCH_ERRORED_LINE(errored);
  assert.equal(line, "Not read, so not in these counts: pi-jobs@hostb (Valkey answered WRONGTYPE); the switch is still sent to it");
  const pause = await c.both("fleet-pause", {});
  assert.ok(pause.preview.summary.includes("Queues: pi-jobs, pi-jobs@hosta, pi-jobs@hostb"), JSON.stringify(pause.preview.summary));
  assert.ok(pause.preview.summary.includes(line), JSON.stringify(pause.preview.summary));
  assert.equal(pause.confirm.status, 200, pause.confirm.text);
  // The fleet's resume: the queue may be paused and hold jobs, so the count is a floor and the Undo is not exact.
  const resume = await c.both("fleet-resume", {});
  assert.ok(resume.preview.summary.includes(line), JSON.stringify(resume.preview.summary));
  assert.ok(resume.preview.summary.some((one) => one.startsWith("At least 2 jobs wait to start in the paused queues (pi-jobs@hosta)")), JSON.stringify(resume.preview.summary));
  assert.equal(resume.preview.count, undefined, "a floor is no count");
  assert.deepEqual([resume.confirm.json().change.inverse, resume.confirm.json().change.undo], [null, UNDO_SENTENCES.resumeShort]);
  assert.deepEqual(acted, ["pause pi-jobs", "pause", "resume"]);
  // A code that is not one is left out, never shown; two errored queues are named together.
  errored = [{ queue: "pi-jobs@hostb", error: "WRONGTYPE" }, { queue: "pi-jobs@hostc", error: "NOSCRIPT" }, { queue: "pi-jobs@hostd", error: "WRONGTYPE Operation against a key" }];
  const two = await c.act("fleet-pause", {});
  assert.ok(two.json().summary.includes("Not read, so not in these counts: pi-jobs@hostb (Valkey answered WRONGTYPE), pi-jobs@hostc (Valkey answered NOSCRIPT); the switch is still sent to them"), two.text);
  assert.ok(!two.text.includes("Operation against"));
  // The line is the start every surface shares and the switch's own end (issue #1064); a page says the same start and
  // that the paused state is not known. One bound for the names, the previews' own.
  const three = [{ queue: "pi-jobs@hostb", error: "WRONGTYPE" }];
  assert.equal(SWITCH_ERRORED_LINE(three), `${queueErrorsLead(three)}; the switch is still sent to it`);
  assert.equal(queueErrorsLine(three), `${queueErrorsLead(three)}; whether it is paused is not known`);
  assert.equal(QUEUE_ERRORS_NAMED, SWITCH_QUEUES_NAMED);
  const many = Array.from({ length: SWITCH_QUEUES_NAMED + 2 }, (_, i) => ({ queue: `pi-jobs@h${i}`, error: "ERR" }));
  assert.ok(SWITCH_ERRORED_LINE(many).endsWith("pi-jobs@h19 (Valkey answered ERR), and 2 more; the switch is still sent to them"), SWITCH_ERRORED_LINE(many));
});

// Issue #1064: with a queue left out the fleet reads "partly paused" at most, never "paused". A fleet whose every queue
// that was read IS paused must stay resumable: the snapshot here is the real reader's over a queue whose paused read
// Valkey answers with an error.
test("a fleet whose every read queue is paused beside one Valkey answered with an error is still resumed: the previews say what they said and the confirm resumes (#1064)", async () => {
  const { paths } = deployment();
  const wrongtype = () => Promise.reject(Object.assign(new Error("WRONGTYPE Operation against a key holding the wrong kind of value"), { name: "ReplyError" }));
  const make = quietQueue();
  const reader = RM.createFleetReader({ valkeyUrl: "redis://unused", logsDir: paths.logsDir, triggersPath: paths.triggersPath }, {
    makeQueueFn: (c, opts) => {
      const q = make(c, opts);
      return q.name === "pi-jobs@hostb" ? { ...q, isPaused: wrongtype } : { ...q, async isPaused() { return true; }, async getJobCounts() { return { waiting: 0, active: 0, paused: 2, delayed: 0, failed: 0 }; } };
    },
    parseConnectionFn: () => ({}), redisFn: () => keyedRedis({}), nowFn: () => T0,
    readLiveHostsFn: async () => ({ hosts: [{ name: "hosta", routes: "true" }, { name: "hostb", routes: "true" }] }), discoverHostQueuesFn: async () => ({ names: [], incomplete: null }),
  });
  const acted = [];
  const all = ["pi-jobs", "pi-jobs@hosta", "pi-jobs@hostb"];
  const fleet = {
    snapshot: (opts) => reader.snapshot(opts),
    pause: async () => (acted.push("pause"), { results: [{ shown: "redis://h/0", res: { ok: true, queues: all } }] }),
    resume: async () => (acted.push("resume"), { results: [{ shown: "redis://h/0", res: { ok: true, queues: all } }] }),
    pauseQueue: async ({ queue, paused }) => (acted.push(`${paused ? "pause" : "resume"} ${queue}`), { ok: true }),
  };
  const c = await start({ paths, a: { fleet, killSwitchPlanFn: () => ({ urls: ["redis://h/0"], disagreement: null }) } });
  try {
    const s = await reader.snapshot({ switchQueues: true });
    assert.deepEqual([s.queue.pausedState, s.queue.pausedPartial, s.queueErrors, s.queueCounts.map((q) => [q.queue, q.paused])], [false, true, { "pi-jobs@hostb": "WRONGTYPE" }, [["pi-jobs", true], ["pi-jobs@hosta", true]]]);
    const line = SWITCH_ERRORED_LINE([{ queue: "pi-jobs@hostb", error: "WRONGTYPE" }]);
    // The fleet's resume: previewed with the queue named as not counted, its count a floor, and made.
    const resume = await c.both("fleet-resume", {});
    assert.ok(resume.preview.summary.includes(line), JSON.stringify(resume.preview.summary));
    assert.ok(resume.preview.summary.some((one) => one.startsWith("At least 4 jobs wait to start in the paused queues (pi-jobs, pi-jobs@hosta)")), JSON.stringify(resume.preview.summary));
    assert.equal(resume.confirm.status, 200, resume.confirm.text);
    assert.deepEqual([resume.confirm.json().change.inverse, resume.confirm.json().change.undo], [null, UNDO_SENTENCES.resumeShort]);
    // One paused queue that was read is resumed by itself; the errored one still refuses by its name and code.
    const one = await c.both("queue-resume", { queue: "pi-jobs@hosta" });
    assert.equal(one.confirm.status, 200, one.confirm.text);
    const own = await c.act("queue-resume", { queue: "pi-jobs@hostb" });
    assert.deepEqual([own.status, own.json().error], [400, queueErroredRefusal("pi-jobs@hostb", "WRONGTYPE")]);
    // And the fleet's pause is still offered and made: the queue nobody read may be running.
    const pause = await c.both("fleet-pause", {});
    assert.ok(pause.preview.summary.includes("Queues: pi-jobs, pi-jobs@hosta, pi-jobs@hostb"), JSON.stringify(pause.preview.summary));
    assert.ok(pause.preview.summary.includes(line), JSON.stringify(pause.preview.summary));
    assert.equal(pause.confirm.status, 200, pause.confirm.text);
    assert.deepEqual(acted, ["resume", "resume pi-jobs@hosta", "pause"]);
  } finally {
    await reader.dispose();
  }
});

// Issue #1064: "whether it is paused is not known" was said of every queue left out for an error reply, also of one
// whose paused flag WAS read and whose counts alone were answered with an error (a wait list holding a string, say).
// Through the real reader and the real status read, over queues whose counts read is answered with an error.
test("a queue whose paused flag was read and whose counts alone Valkey answers with an error is said as it reads, paused or running, and only a queue whose flag was not read as not known (#1064)", async () => {
  const { paths } = deployment();
  const reply = (message) => () => Promise.reject(Object.assign(new Error(message), { name: "ReplyError" }));
  const make = quietQueue();
  // hostb and hostd: the flag is read (paused, running) and the counts are answered with an error. hostc: the flag is.
  const makeQueueFn = (c, opts) => {
    const q = make(c, opts);
    if (q.name === "pi-jobs@hostb") return { ...q, async isPaused() { return true; }, getJobCounts: reply("ERR Error running script, on @user_script:12.") };
    if (q.name === "pi-jobs@hostd") return { ...q, async isPaused() { return false; }, getJobCounts: reply("WRONGTYPE Operation against a key holding the wrong kind of value") };
    if (q.name === "pi-jobs@hostc") return { ...q, isPaused: reply("WRONGTYPE Operation against a key holding the wrong kind of value") };
    return { ...q, async isPaused() { return true; } };
  };
  const hosts = ["hostb", "hostc", "hostd"];
  const seams = { makeQueueFn, parseConnectionFn: () => ({}), redisFn: () => keyedRedis(registryKeys(Object.fromEntries(hosts.map((h) => [h, { routes: "true", beatAt: String(T0) }])))) };
  const reader = RM.createFleetReader({ valkeyUrl: "redis://unused", logsDir: paths.logsDir, triggersPath: paths.triggersPath }, { ...seams, nowFn: () => T0, readOnly: true });
  try {
    const s = await reader.snapshot({ switchQueues: true });
    assert.deepEqual([s.queueErrors, s.queueErrorsPaused], [{ "pi-jobs@hostb": "ERR", "pi-jobs@hostc": "WRONGTYPE", "pi-jobs@hostd": "WRONGTYPE" }, { "pi-jobs@hostb": true, "pi-jobs@hostd": false }]);
    const LINE = "Not read, so not in these counts: pi-jobs@hostb (Valkey answered ERR for its counts; it is paused), pi-jobs@hostc (Valkey answered WRONGTYPE), pi-jobs@hostd (Valkey answered WRONGTYPE for its counts; it is running); whether the other is paused is not known";
    assert.equal(queueErrorsLine(queueErrorsOf(s)), LINE);
    // The page's bar and the status line say the same sentence, off the snapshot and off the status read.
    const { fleetBar } = await import("../src/console/panels/fleet.mjs");
    assert.ok(String(fleetBar({ data: { snapshot: s }, session: { role: "operator" } })).includes(LINE), String(fleetBar({ data: { snapshot: s }, session: { role: "operator" } })));
    const state = await RM.readQueueState({ url: "redis://unused", ...seams });
    assert.deepEqual([state.queueErrors, state.queueErrorsPaused, state.pausedState], [s.queueErrors, s.queueErrorsPaused, false]);
    const { renderStatus } = await import("../src/render.mjs");
    assert.ok(renderStatus(state).includes(`\n  ${LINE}\n`), renderStatus(state));
    // The one-queue switch refuses by what is missing: the counts of a queue whose flag was read, the queue itself
    // where it was not.
    const c = await start({ paths, a: { fleet: { snapshot: (opts) => reader.snapshot(opts), pauseQueue: async () => ({ ok: true }) }, killSwitchPlanFn: () => ({ urls: ["redis://h/0"], disagreement: null }) } });
    const counts = await c.act("queue-resume", { queue: "pi-jobs@hostb" });
    assert.deepEqual([counts.status, counts.json().error], [400, "the counts of pi-jobs@hostb could not be read: Valkey answers the read of its counts with ERR. It is paused, and what the switch would change there is not known here; nothing was changed"]);
    const running = await c.act("queue-pause", { queue: "pi-jobs@hostd" });
    assert.equal(running.json().error, "the counts of pi-jobs@hostd could not be read: Valkey answers the read of its counts with WRONGTYPE. It is running, and what the switch would change there is not known here. Waiting does not change that; nothing was changed");
    const flag = await c.act("queue-resume", { queue: "pi-jobs@hostc" });
    assert.equal(flag.json().error, "pi-jobs@hostc could not be read: Valkey answers bull:pi-jobs@hostc:meta with WRONGTYPE, so whether it is paused is not known here. Remove or repair that key first; nothing was changed");
  } finally {
    await reader.dispose();
  }
  // Each form of the sentence: every flag read (no closing clause), none read (as it was), and one or several not.
  const of = (map, flags) => queueErrorsLine(queueErrorsOf({ queueErrors: map, queueErrorsPaused: flags }));
  assert.equal(of({ a: "ERR" }, { a: false }), "Not read, so not in these counts: a (Valkey answered ERR for its counts; it is running)");
  assert.equal(of({ a: "WRONGTYPE" }, {}), "Not read, so not in these counts: a (Valkey answered WRONGTYPE); whether it is paused is not known");
  assert.equal(of({ a: "WRONGTYPE", b: "ERR" }, undefined), "Not read, so not in these counts: a (Valkey answered WRONGTYPE), b (Valkey answered ERR); whether they are paused is not known");
  assert.equal(of({ a: "WRONGTYPE", b: "ERR", c: "ERR" }, { c: true }), "Not read, so not in these counts: a (Valkey answered WRONGTYPE), b (Valkey answered ERR), c (Valkey answered ERR for its counts; it is paused); whether the others are paused is not known");
  // A flag that is no boolean, or of a queue that is not in `queueErrors`, is no flag.
  assert.deepEqual(queueErrorsOf({ queueErrors: { a: "ERR" }, queueErrorsPaused: { a: "yes", z: true } }), [{ queue: "a", error: "ERR" }]);
});

// Issue #1064: a fleet resume stopped at the first queue Valkey answered with an error, on every press, and every
// queue after it in the walk stayed paused: with the shared queue at fault (the first of every walk) it resumed
// nothing. The page then said "Look at the fleet and try again", which repeats the same stop, and its audit row was
// cut before it said which queues had been resumed. Through the real reader's walk, with the queue at fault first, in
// the middle and last, and with the longest name a host can have.
test("a fleet resume reaches every queue Valkey answers for, wherever the one it answers with an error stands: the confirm names it and the queues resumed, says what to put right and never to try again, and its audit row holds both lists (#1064)", async () => {
  const wrongtype = (tail = "") => Object.assign(new Error(`WRONGTYPE Operation against a key holding the wrong kind of value${tail}`), { name: "ReplyError" });
  const url = "redis://127.0.0.1:6483/8";
  const long = `hostb${"x".repeat(59)}`;
  assert.equal(long.length, 64, "the longest name a worker can have");
  const over = async (hosts, kinds) => {
    const { paths } = deployment(url);
    const sent = [];
    const make = quietQueue();
    const fleet = RM.createFleetReader(paths, {
      makeQueueFn: (conn, opts) => {
        const q = make(conn, opts);
        const kind = kinds[q.name] ?? "ok";
        return {
          ...q,
          isPaused: async () => { if (kind === "errored") throw wrongtype(); return true; },
          resume: () => { sent.push(q.name); return kind === "errored" ? Promise.reject(wrongtype(" script: b4514f4b39660691beec2ab3023b9b46b093b439, on @user_script:57.")) : kind === "silent" ? new Promise(() => {}) : Promise.resolve(); },
        };
      },
      parseConnectionFn: () => ({}),
      redisFn: () => keyedRedis(registryKeys(Object.fromEntries(hosts.map((h) => [h, { routes: "true", beatAt: String(Date.now()) }])))),
      readOnly: true,
      switchStepTimeoutMs: 80,
      closeTimeoutMs: 30,
    });
    try {
      const c = await start({ paths, a: { fleet, killSwitchPlanFn: () => ({ urls: [paths.valkeyUrl], disagreement: null, context: null }) } });
      const res = (await c.both("fleet-resume", {})).confirm;
      assert.equal(res.status, 409, res.text);
      const row = c.audit.rows.at(-1);
      assert.deepEqual([row.outcome, row.reason], ["failed", [...res.json().error].slice(0, 200).join("")]);
      return { said: res.json().error, sent, reason: row.reason };
    } finally {
      await fleet.dispose();
    }
  };
  for (const hosts of [["hosta", "hostb", "hostc"], ["hosta", long, "hostc"]]) {
    const names = ["pi-jobs", ...hosts.map((h) => `pi-jobs@${h}`)];
    for (const [where, bad] of [["first", names[0]], ["middle", names[2]], ["last", names[3]]]) {
      const { said, sent, reason } = await over(hosts, { [bad]: "errored" });
      const resumed = names.filter((n) => n !== bad);
      assert.equal(said, `answered with an error for ${bad} (its state could not be read, so it may have partly applied); confirmed resumed: ${resumed.join(", ")} on ${url}. The kill switch did not reach every queue: Valkey answered a resume with an error. Valkey answers the resume of ${bad} with WRONGTYPE: a key of that queue holds another kind of value. Trying again does not change that: remove or repair that key, then resume that queue`, where);
      assert.deepEqual(sent, names, `${where}: every queue was sent its resume, the ones after ${bad} too`);
      assert.ok(!said.includes("not tried") && !said.includes("try again"), said);
      // The row holds the queue at fault with what is known of it, and the queues resumed from the first of them on;
      // with ordinary names, every one of them.
      assert.ok(reason.startsWith(`answered with an error for ${bad} (its state could not be read, so it may have partly applied); confirmed resumed: ${resumed[0]}`), `${where}: ${reason}`);
      if (!hosts.includes(long)) assert.ok(reason.includes(`confirmed resumed: ${resumed.join(", ")} on `), `${where}: ${reason}`);
    }
  }
  // What still stops a resume is a queue that got no answer: the ones after it are not tried, and the row holds the
  // three lists, the longest host name among them.
  const lost = await over(["hosta", long, "hostc"], { [`pi-jobs@${long}`]: "silent" });
  assert.equal(lost.said, `not confirmed for pi-jobs@${long} (the resume may or may not have been made); not tried: pi-jobs@hostc; resumed: pi-jobs, pi-jobs@hosta on ${url}. The kill switch did not reach every queue: a resume was sent that may or may not have been made. Look at the fleet and try again`);
  assert.deepEqual(lost.sent, ["pi-jobs", "pi-jobs@hosta", `pi-jobs@${long}`]);
  assert.ok(lost.reason.includes(`not confirmed for pi-jobs@${long} (the resume may or may not have been made); not tried: pi-jobs@hostc; resumed: pi-jobs, pi-jobs@hosta`), lost.reason);
});

// Issue #737: the switch's queues as one preview read them can be short: a keyspace scan that did not finish
// (`switchIncomplete`), or a fleet of more queues than a preview reads (`switchTruncated`).
test("a short switch read never claims an exact Undo: paused before is not known, the waiting count is a floor, and a queue it did not read is not called foreign", async () => {
  const { paths } = deployment();
  const names = ["pi-jobs", "pi-jobs@alpha", "pi-jobs@beta"];
  let shape = {};
  const fleet = {
    snapshot: async () => ({ queueCounts: names.map((queue) => ({ queue, paused: true, counts: { waiting: 2 } })), ...shape }),
    resume: async () => ({ results: [{ shown: "redis://h/0", res: { ok: true, queues: names } }] }),
    pauseQueue: async () => ({ ok: true }),
  };
  const c = await start({ paths, a: { fleet, killSwitchPlanFn: () => ({ urls: ["redis://h/0"], disagreement: null }) } });
  // A whole read: every queue was paused, so the fleet's pause is the exact way back.
  const whole = await c.both("fleet-resume", {});
  assert.deepEqual(whole.confirm.json().change.inverse, { action: "fleet-pause", body: {} });
  assert.ok(whole.preview.summary.includes("6 jobs wait to start in the paused queues (pi-jobs, pi-jobs@alpha, pi-jobs@beta): each reserves up to its own per-job dollar cap, and one job slot, when a worker picks it up, so no single reserve figure applies"), JSON.stringify(whole.preview.summary));
  assert.equal(whole.preview.count, 6, "a whole read's count is exact");
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).count], ["fleet-resume", 6], "and rides the audit row");
  const read3 = "This preview read 3 of the 2003 queues the switch flips, so these counts are of those it read, and floors; the switch itself flips every queue";
  for (const [over, line] of [[{ switchIncomplete: "the queue scan stopped at 10.9.8.7" }, SWITCH_SHORT_LINES.incomplete], [{ switchTruncated: true }, SWITCH_SHORT_LINES.truncated], [{ switchTruncated: true, switchTotal: 2003 }, read3]]) {
    shape = over;
    const p = await c.both("fleet-resume", {});
    const said = JSON.stringify(over);
    assert.deepEqual([p.confirm.json().change.inverse, p.confirm.json().change.undo], [null, UNDO_SENTENCES.resumeShort], `${said}: no exact inverse over part of the set`);
    assert.ok(p.preview.summary.includes("At least 6 jobs wait to start in the paused queues (pi-jobs, pi-jobs@alpha, pi-jobs@beta): each reserves up to its own per-job dollar cap, and one job slot, when a worker picks it up, so no single reserve figure applies"), `${said}: a floor`);
    assert.ok(p.preview.summary.includes(line), `${said}: why it is a floor`);
    // A floor is said in the line ("At least"), never carried as a count: the ticket and the audit row take exact ones.
    assert.equal(p.preview.count, undefined, `${said}: a floor is no count`);
    assert.equal(p.confirm.status, 200, p.confirm.text);
    assert.deepEqual([lastWrite(c).kind, lastWrite(c).count ?? null], ["fleet-resume", null], `${said}: the audit row carries no count`);
    assert.ok(!JSON.stringify(p.preview).includes("10.9.8.7"), `${said}: the scan's own reason is never shown`);
    // A queue the short read did not see may exist: never "not a queue this deployment drains".
    const q = await c.act("queue-resume", { queue: "pi-jobs@zeta" });
    assert.equal(q.status, 400, q.text);
    assert.equal(q.json().error, queueUnreadRefusal("pi-jobs@zeta"));
  }
  assert.equal(queueUnreadRefusal("pi-jobs@zeta"), "\"pi-jobs@zeta\" is not among the queues this preview read, and it did not read every queue, so whether this deployment drains it is not known here; nothing was changed");
  // The read's numbers only where they say a read of fewer than all; else the line without them.
  assert.equal(switchReadLine(3, 2003), read3);
  for (const [n, total] of [[3, null], [3, 3], [3, 2], [null, 2003], [-1, 2003]]) assert.equal(switchReadLine(n, total), SWITCH_SHORT_LINES.truncated, `${n} of ${total}`);
  shape = { switchIncomplete: "x", switchTruncated: true };
  const both = await c.both("fleet-resume", {});
  assert.deepEqual(both.preview.summary.slice(-2), [SWITCH_SHORT_LINES.incomplete, SWITCH_SHORT_LINES.truncated], "both, in that order");
  // No reason and no flag: a whole read again.
  shape = { switchIncomplete: null, switchTruncated: false };
  assert.deepEqual((await c.both("fleet-resume", {})).confirm.json().change.inverse, { action: "fleet-pause", body: {} });
});

test("a cut fleet resume preview names how many queues it read, running ones included, of how many the switch flips", async () => {
  // Three queues read of ten, two of them paused: the line counts the queues the preview read, not the paused ones.
  const snap = {
    queueCounts: [
      { queue: "pi-jobs", paused: true, counts: { waiting: 1 } },
      { queue: "pi-jobs@a", paused: false, counts: { waiting: 0 } },
      { queue: "pi-jobs@b", paused: true, counts: { waiting: 2 } },
    ],
    switchTruncated: true,
    switchTotal: 10,
  };
  const ctx = { a: { fleet: { snapshot: async () => snap }, killSwitchPlanFn: () => ({ urls: ["redis://h/0"], disagreement: null }), urlShown: () => "redis://h/0" } };
  const p = await ACTIONS.find((a) => a.name === "fleet-resume").preview({}, ctx);
  assert.equal(switchReadLine(3, 10), "This preview read 3 of the 10 queues the switch flips, so these counts are of those it read, and floors; the switch itself flips every queue");
  assert.ok(p.summary.includes(switchReadLine(3, 10)), JSON.stringify(p.summary));
});

test("a switch preview names at most SWITCH_QUEUES_NAMED queues, then how many more; past that many paused queues its Undo is by hand", async () => {
  const { paths } = deployment();
  // Two thousand queues, the shape that once made a 134,000-character line: the registry's three running, the rest paused.
  const names = ["pi-jobs", "pi-jobs@alpha", "pi-jobs@beta", ...Array.from({ length: 2000 }, (_, i) => `pi-jobs@planted-${String(i).padStart(4, "0")}`)];
  const fleet = {
    snapshot: async () => ({ queueCounts: names.map((queue, i) => ({ queue, paused: i >= 3, counts: { waiting: i >= 3 ? 1 : 0 } })) }),
    resume: async () => ({ results: [{ shown: "redis://h/0", res: { ok: true, queues: names } }] }),
  };
  const c = await start({ paths, a: { fleet, killSwitchPlanFn: () => ({ urls: ["redis://h/0"], disagreement: null }) } });
  assert.equal(SWITCH_QUEUES_NAMED, 20);
  const p = await c.both("fleet-resume", {});
  const first = names.slice(3, 23).join(", ");
  const line = p.preview.summary.find((l) => l.includes("to start in the paused queues"));
  assert.equal(line, `2000 jobs wait to start in the paused queues (${first}, and 1980 more): each reserves up to its own per-job dollar cap, and one job slot, when a worker picks it up, so no single reserve figure applies`);
  assert.ok(!line.includes("planted-0020"), "the 21st is not named");
  assert.ok(JSON.stringify(p.preview).length < 20_000, `${JSON.stringify(p.preview).length} characters`);
  assert.deepEqual([p.confirm.json().change.inverse, p.confirm.json().change.undo], [null, "Pause the 2000 queues that were paused again, each with its own Pause: no single write pauses only those, and the console kept no list of them."]);
  assert.equal(p.preview.undo, "Pause the 2000 queues that were paused again, each with its own Pause: no single write pauses only those, and this preview names only the first 20.");
  assert.deepEqual(resumeManyUndo(2000), { bar: p.preview.undo, after: p.confirm.json().change.undo }, "the two sentences are resumeManyUndo's");
  // A queue's refusal names at most as many of them.
  const q = await c.act("queue-resume", { queue: "pi-jobs@ghost" });
  assert.equal(q.json().error, `"pi-jobs@ghost" is not a queue this deployment drains (${names.slice(0, 20).join(", ")}, and 1983 more); nothing was changed`);
  // Twenty are all named, and the Undo still names them; one queue named is that queue.
  const twenty = names.slice(0, 23);
  const small = await start({ paths, a: { fleet: { ...fleet, snapshot: async () => ({ queueCounts: twenty.map((queue, i) => ({ queue, paused: i >= 3, counts: { waiting: 0 } })) }) }, killSwitchPlanFn: () => ({ urls: ["redis://h/0"], disagreement: null }) } });
  const s = await small.both("fleet-resume", {});
  assert.ok(s.preview.summary.some((l) => l.includes(`(${twenty.slice(3).join(", ")}):`)), JSON.stringify(s.preview.summary));
  assert.equal(s.confirm.json().change.undo, `Pause queues ${twenty.slice(3).join(", ")} again, each with its own Pause: no single write pauses only those.`);
});

test("retry-all-failed leaves out a job whose work a later run has done since, says how many, and acts on the rest (issue #897)", async () => {
  const { paths } = deployment();
  const acted = [];
  const jobs = [{ jobId: "gh-a", queue: "pi-jobs", attemptsMade: 1, finishedOn: 5 }, { jobId: "gh-b", queue: "pi-jobs", attemptsMade: 2, finishedOn: 6 }];
  const rm = { ...RM, planFailedBulk: async () => ({ jobs, more: 0, examinedAll: true }), retryFailedJobs: async ({ jobs: js }) => (acted.push(js), { results: js.map((j) => ({ jobId: j.jobId, ok: true, queue: "pi-jobs" })) }) };
  const asked = [];
  const fleet = { supersededOf: async (rows) => (asked.push(rows), new Map([["gh-a", "gh-c"]])) };
  const c = await start({ paths, a: { rm, readJobsData: async () => new Map(), fleet } });
  const p = (await c.act("retry-all-failed", {})).json();
  assert.deepEqual(asked[0], [{ jobId: "gh-a", endedAt: 5 }, { jobId: "gh-b", endedAt: 6 }], "judged on each job's own end, the queue's finishedOn");
  assert.deepEqual(p.targets.map((t) => t.jobId), ["gh-b"], "the superseded job is not in the action");
  assert.equal(p.summary[0], "Retry 1 failed job; each is re-checked and acted on alone");
  assert.equal(p.summary.at(-1), supersededLeftOut(1));
  assert.match(supersededLeftOut(1), /^Left out: 1 failed job whose work ran again later and completed, so a retry would do it twice \(Remove clears it\)\.$/);
  assert.match(supersededLeftOut(2), /\(Remove clears them\)\.$/);
  const res = await c.confirm("retry-all-failed", p.ticket);
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(acted[0].map((j) => j.jobId), ["gh-b"]);
  // Remove takes every match: that is how a superseded job leaves the queue.
  const removed = (await c.act("remove-all-failed", {})).json();
  assert.deepEqual(removed.targets.map((t) => t.jobId), ["gh-a", "gh-b"]);
  assert.ok(!removed.summary.includes(supersededLeftOut(1)));
  // Every match superseded: nothing to retry, said, and nothing is changed.
  const all = await start({ paths, a: { rm, readJobsData: async () => new Map(), fleet: { supersededOf: async () => new Map([["gh-a", "gh-c"], ["gh-b", "gh-d"]]) } } });
  const none = await all.act("retry-all-failed", {});
  assert.equal(none.status, 400, none.text);
  assert.match(none.json().error, /^every failed job that matches ran again later and completed, so none needs a retry; Remove clears them$/);
  // No reader, or one that cannot read its window: nothing is left out, and the preview says it could not tell.
  for (const f of [undefined, { supersededOf: async () => null }, { supersededOf: async () => { throw new Error("down"); } }]) {
    const blind = await start({ paths, a: { rm, readJobsData: async () => new Map(), ...(f ? { fleet: f } : {}) } });
    const q = (await blind.act("retry-all-failed", {})).json();
    assert.deepEqual(q.targets.map((t) => t.jobId), ["gh-a", "gh-b"]);
    assert.equal(q.summary.at(-1), SUPERSEDED_UNREAD_SENTENCE);
  }
});

test("retry-all-failed shows each job's reserve and the sum; a job whose data cannot be read is 'reserve unknown', never $0", async () => {
  const { paths } = deployment();
  const acted = [];
  const rm = {
    ...RM,
    planFailedBulk: async () => ({ jobs: [{ jobId: "gh-a", queue: "pi-jobs", attemptsMade: 1, finishedOn: 5 }, { jobId: "gh-b", queue: "pi-jobs", attemptsMade: 2, finishedOn: 6 }], more: 3, examinedAll: true }),
    retryFailedJobs: async ({ jobs }) => (acted.push(jobs), { results: [{ jobId: "gh-a", ok: true, queue: "pi-jobs" }, { jobId: "gh-b", invalid: "job gh-b failed again since the preview (it changed since the preview)" }] }),
  };
  const readData = async ({ jobs }) => new Map(jobs.map((j) => [j.jobId, j.jobId === "gh-a" ? { kind: "github", maxCostUsd: "1.5" } : null]));
  // A reader that finds no job superseded (issue #897), so the preview is what it was before supersession.
  const c = await start({ paths, a: { rm, readJobsData: readData, fleet: { supersededOf: async () => new Map() } } });
  const p = (await c.act("retry-all-failed", {})).json();
  assert.deepEqual(p.reserve, { bulk: true, slots: 2, dollarsMicros: 1_500_000, unknown: 1 });
  assert.match(p.html, /<li>gh-a on pi-jobs, 1 attempt, reserve \$1\.50<\/li>/);
  assert.match(p.html, /<li>gh-b on pi-jobs, 2 attempts, reserve unknown<\/li>/);
  // Real plurals, and "not" lower case, in bold where it carries the meaning (the ConfirmStates card's line).
  assert.match(p.html, /<li>3 more match and are <b>not in this action<\/b> \(at most 100 per action\)<\/li>/);
  assert.deepEqual([p.summary[0], p.summary.at(-1)], ["Retry 2 failed jobs; each is re-checked and acted on alone", "3 more match and are not in this action (at most 100 per action)"]);
  assert.match(p.html, /Together they hold 2 job slots and \$1\.50 for the 1 job whose reserve is known in each dollar window that applies; the reserve of 1 job is unknown \(its data could not be read\), so the total is at least this\./);
  assert.equal(p.targets[1].reserve.unknown, true);
  const res = await c.confirm("retry-all-failed", p.ticket);
  assert.equal(res.status, 200, res.text);
  const r = res.json();
  assert.deepEqual([r.count, r.done], [2, 1]);
  assert.deepEqual(acted[0], [{ jobId: "gh-a", attemptsMade: 1, finishedOn: 5 }, { jobId: "gh-b", attemptsMade: 2, finishedOn: 6 }], "the funnel got exactly the previewed list and fingerprints");
  const rows = c.audit.rows.filter((x) => x.kind === "failed-retry-all");
  assert.deepEqual(rows.map((x) => [x.target, x.action, x.outcome, x.count, x.reserve ?? null]), [["gh-a", "write", "ok", 2, 1_500_000], ["gh-b", "write", "ok", 2, null], ["gh-b", "write", "failed", 2, null], ["gh-a", "write-applied", "ok", 2, 1_500_000]]);
  assert.equal(new Set(rows.map((x) => x.ticket)).size, 1, "one ticket digest shared by every job's rows");
  // Issue #737: the bar said what Confirm does, with a floor where a reserve is unknown; the answer links the rows.
  assert.deepEqual([p.confirmLabel, p.danger, p.undo], ["Retry 2, at least $1.50", false, UNDO_SENTENCES.retried]);
  assert.match(p.html, /<button class="btn btn--confirm-paid" type="button" data-confirm>Retry 2, at least \$1\.50<\/button>/);
  assert.match(confirmHtml(p), /^<div class="confirm confirm--paid">/);
  assert.deepEqual([r.change.auditSeq, r.change.auditLast, r.change.count, r.change.inverse], [rows[0].seq, rows[1].seq, 2, null], "the first and the last ok row, never a compensating one");
  // What happened, how many of how many, in the attention tone, since one job was not done.
  assert.deepEqual([r.change.summary, r.change.done, r.change.count], ["Retried failed jobs: 1 of 2 done", 1, 2]);
  assert.ok(String(doneBannerHtml(r.change)).startsWith('<div class="banner tone-attention" role="status" data-done>'), "a banner over part of a bulk act is not a success");
  assert.match(r.html, /^<div class="banner tone-attention" role="status">/, "a refused job makes it attention");
  assert.ok(r.html.includes("<p class=\"banner__t\">1 of 2 retried</p>"), r.html);
  // How many rows, from the first, linked to it; never "rows A to B", which another writer's row can sit inside.
  assert.ok(r.html.includes(`<a class="link" href="/settings/audit?seq=${rows[0].seq}#seq-${rows[0].seq}">2 audit rows, from row ${rows[0].seq}</a>.`), r.html);
  assert.ok(String(doneBannerHtml(r.change)).includes(`>2 audit rows, from row ${rows[0].seq}</a>.`));
  assert.ok(r.html.includes("<span class=\"code\">gh-b</span>: not done, job gh-b failed again since the preview (it changed since the preview)</span>"), r.html);
  assert.ok(r.html.includes(">Reload</button>") && r.html.includes("data-reload>"), "Reload is the step forward");
});

// Issue #737: a bulk act's banner says how many of its jobs landed, and only all of them is a success.
test("a bulk confirm where no job landed leaves no banner; part of the list is attention and says how many; all of it is ok; a one-job list's row is one row", async () => {
  const { paths } = deployment();
  const jobs = ["gh-a", "gh-b", "gh-c"].map((jobId, i) => ({ jobId, queue: "pi-jobs", attemptsMade: 1, finishedOn: i + 1 }));
  let landed = [];
  let list = jobs;
  let ticks = 0;
  const rm = { ...RM, planFailedBulk: async () => ({ jobs: list, more: 0 }), removeFailedJobs: async ({ jobs: sent }) => ({ results: sent.map((j) => (landed.includes(j.jobId) ? { jobId: j.jobId, ok: true } : { jobId: j.jobId, invalid: "it changed since the preview" })) }) };
  const c = await start({ paths, a: { rm }, hub: { tick: () => (ticks += 1), endSession() {} } });
  // None landed: the results bar says so, and no banner follows the reload.
  const none = (await c.both("remove-all-failed", { queue: "pi-jobs" })).confirm.json();
  assert.deepEqual([none.done, none.count, none.change], [0, 3, null]);
  assert.equal(c.sessions.flashes.length, 0, "no flash: a banner over nothing done read as a success");
  assert.equal(ticks, 0, "nothing changed, so no open tab is told to redraw");
  assert.ok(none.html.includes('<p class="banner__t">0 of 3 removed</p>'), none.html);
  // Part of it: the attention tone, and how many of how many.
  landed = ["gh-a"];
  const some = (await c.both("remove-all-failed", { queue: "pi-jobs" })).confirm.json();
  assert.deepEqual([some.change.summary, some.change.done, some.change.count], ["Removed failed jobs in pi-jobs: 1 of 3 done", 1, 3]);
  const someBanner = String(doneBannerHtml(c.sessions.flashes.at(-1).change));
  assert.match(someBanner, /^<div class="banner tone-attention" role="status" data-done>/);
  assert.ok(someBanner.includes('<p class="banner__t">Removed failed jobs in pi-jobs: 1 of 3 done</p>'), someBanner);
  // All of it: the ok tone, what happened in the past tense, and the rows it wrote counted from the first.
  landed = ["gh-a", "gh-b", "gh-c"];
  const all = (await c.both("remove-all-failed", { queue: "pi-jobs" })).confirm.json();
  assert.equal(all.change.summary, "Removed 3 failed jobs in pi-jobs");
  const allBanner = String(doneBannerHtml(all.change));
  assert.match(allBanner, /^<div class="banner tone-ok" role="status" data-done>/);
  assert.ok(allBanner.includes(`>3 audit rows, from row ${all.change.auditSeq}</a>.`), allBanner);
  assert.equal(ticks, 2);
  // A one-job list wrote one row, and both the bar and the banner say "Audit row N", never a range of one.
  list = [jobs[0]];
  const one = (await c.both("remove-all-failed", { queue: "pi-jobs" })).confirm.json();
  assert.equal(one.change.summary, "Removed 1 failed job in pi-jobs");
  assert.ok(String(doneBannerHtml(one.change)).includes(`>Audit row ${one.change.auditSeq}</a>.`) && one.html.includes(`>Audit row ${one.change.auditSeq}</a>.`), one.html);
});

test("a bulk confirm whose audit fails on the Nth row acts on NO job: every ok row first, then the apply; 500 and a compensating row for each written", async () => {
  const { paths } = deployment();
  const acted = [];
  const jobs = ["gh-a", "gh-b", "gh-c"].map((jobId, i) => ({ jobId, queue: "pi-jobs", attemptsMade: 1, finishedOn: i + 1 }));
  const rm = { ...RM, planFailedBulk: async () => ({ jobs, more: 0 }), removeFailedJobs: async (args) => (acted.push(args), { results: jobs.map((j) => ({ jobId: j.jobId, ok: true })) }) };
  const c = await start({ paths, a: { rm } });
  const p = (await c.act("remove-all-failed", {})).json();
  c.audit.failAfter = 1;
  const res = await c.confirm("remove-all-failed", p.ticket);
  assert.equal(res.status, 500, res.text);
  assert.match(res.json().error, /audit log could not be written/);
  assert.deepEqual(acted, [], "no job was touched");
  const rows = c.audit.rows.filter((r) => r.kind === "failed-remove-all");
  assert.deepEqual(rows.map((r) => [r.target, r.outcome]), [["gh-a", "ok"], ["gh-a", "failed"]], "the one written row is compensated, and no later job has a row");
});

/** An allocation read model on fakes: a mutable envelope digest, and the two apply funnels recorded. */
function allocationRm({ log = [], answer = { outcome: "applied", planId: "p1" } } = {}) {
  const state = { digest: "d1", applied: [], reverted: [], answer };
  const rm = {
    ...RM,
    envelopeJobCap: () => null,
    readEnvelope: () => ({ envelope: { version: 1 }, digest: state.digest, projects: [] }),
    readAllocations: async () => ({ log }),
    applyPriorities: async (args) => (state.applied.push(args), state.answer),
    revertAllocation: async (args) => (state.reverted.push(args), { outcome: "reverted", planId: "r1" }),
  };
  return { rm, state };
}

test("priorities-set: the preview lists repos and reason; an envelope changed after the preview is refused at the confirm, nothing applied; a worker refusal names its field and rule", async () => {
  const { paths } = deployment();
  const { rm, state } = allocationRm();
  const c = await start({ paths, a: { rm } });
  const p = (await c.act("priorities-set", { projects: [{ id: "web", weight: 3, repos: ["acme/web", "acme/api"], reason: "launch <week>" }] })).json();
  assert.match(p.html, /web: weight 3, repos acme\/web, acme\/api, reason: launch &lt;week&gt;/, "repos and reason, escaped");
  state.digest = "d2";
  const stale = await c.confirm("priorities-set", p.ticket);
  assert.equal(stale.status, 409, stale.text);
  assert.match(stale.json().error, /allocation envelope changed since the preview; nothing was applied/);
  assert.equal(state.applied.length, 0, "nothing applied");
  state.answer = { outcome: "refused", reason: "the plan moves too far", field: "projects[0].weight", rule: "step" };
  const p2 = (await c.act("priorities-set", { projects: [{ id: "web", weight: 9 }] })).json();
  const refused = await c.confirm("priorities-set", p2.ticket);
  assert.equal(refused.status, 409);
  assert.equal(refused.json().error, "refused: the plan moves too far (projects[0].weight: step)");
});

test("allocation-revert: a row with no split is refused at the preview; an envelope changed after the preview is refused at the confirm, nothing reverted", async () => {
  const { paths } = deployment();
  const { rm, state } = allocationRm({ log: [{ at: "2026-10-15T00:00:00Z", outcome: "applied", planId: "p1", weights: { web: 2 } }, { at: "2026-10-14T00:00:00Z", outcome: "refused", weights: null }] });
  const c = await start({ paths, a: { rm } });
  const none = await c.act("allocation-revert", { index: 1 });
  assert.equal(none.status, 400);
  // Issue #737: the row by the index the form asks for ("History row # (newest is 0)"), until PR 7a.
  assert.equal(none.json().error, "row 2 carries no split to go back to");
  assert.equal((await c.act("allocation-revert", { index: 5 })).json().error, "no allocation row 6 (have 2)");
  const p = (await c.act("allocation-revert", { index: 0 })).json();
  assert.match(p.summary[0], /^Revert the allocation to row 1 \(writer operator-revert\)$/);
  assert.deepEqual([p.undo, p.confirmLabel], [UNDO_SENTENCES.allocation, "Confirm"]);
  state.digest = "d2";
  const stale = await c.confirm("allocation-revert", p.ticket);
  assert.equal(stale.status, 409);
  assert.match(stale.json().error, /allocation envelope changed since the preview; nothing was reverted/);
  assert.equal(state.reverted.length, 0);
  // A revert previewed and confirmed for real, so the banner's index is the one the preview's ticket carries
  // (never "index ?", which a ticket without it would say).
  const back = await c.both("allocation-revert", { index: 0 });
  assert.equal(back.confirm.status, 200, back.confirm.text);
  assert.deepEqual(state.reverted.map((r) => r.target), [{ at: "2026-10-15T00:00:00Z", outcome: "applied", planId: "p1", weights: { web: 2 } }]);
  const { change } = back.confirm.json();
  assert.equal(change.summary, "Reverted the allocation to row 1");
  assert.ok(String(doneBannerHtml(change)).includes('<p class="banner__t">Reverted the allocation to row 1</p>'), "the banner names the row");
});

test("secret-profile-add and -remove: a settings file changed after the preview is refused 409 and keeps the other writer's bytes", async () => {
  for (const [name, body, start0] of [["secret-profile-add", { name: "prod", path: "/opt/r" }, {}], ["secret-profile-remove", { name: "prod" }, { secretProfiles: { prod: "/opt/r" } }]]) {
    const { paths } = deployment();
    writeFileSync(paths.settingsFile, `${JSON.stringify(start0, null, 2)}\n`);
    const c = await start({ paths });
    const p = (await c.act(name, body)).json();
    assert.equal(typeof p.ticket, "string", JSON.stringify(p));
    const theirs = `${JSON.stringify({ ...start0, maxTurns: 77 }, null, 2)}\n`;
    writeFileSync(paths.settingsFile, theirs);
    const res = await c.confirm(name, p.ticket);
    assert.equal(res.status, 409, `${name}: ${res.text}`);
    assert.equal(read(paths.settingsFile), theirs, `${name}: the other writer's bytes stay`);
  }
});

test("small refusals: a body nested too deep (400), cancel-held of a job not held, and the fleet-pause preview names a Valkey disagreement", async () => {
  const { paths } = deployment();
  const fleet = { snapshot: async () => ({ held: { rows: [{ jobId: "gh-2", label: "jira" }] } }), cancelActive: async () => ({ ack: "" }) };
  const c = await start({ paths, a: { fleet, killSwitchPlanFn: () => ({ urls: ["redis://h/0", "redis://h/1"], disagreement: "VALKEY_URL and the deployment pointer name two Valkeys" }) } });
  let deep = "leaf";
  for (let i = 0; i < 10; i += 1) deep = { d: deep };
  const nested = await c.act("cancel-active", { jobId: "gh-1", deep });
  assert.equal(nested.status, 400);
  assert.match(nested.json().error, /nested too deep or holds too much/);
  const notHeld = await c.act("cancel-held", { jobId: "gh-9" });
  assert.equal(notHeld.status, 400);
  assert.equal(notHeld.json().error, "job gh-9 is not among the held jobs as read now; nothing to cancel");
  const pause = (await c.act("fleet-pause", {})).json();
  assert.ok(pause.summary.includes("VALKEY_URL and the deployment pointer name two Valkeys: a pause reaches both"), JSON.stringify(pause.summary));
});

test("fleet-resume and queue-resume are paid: the preview counts the jobs waiting to start and says each reserves its own cap; the ticket and the row carry the count, no reserve", async () => {
  const { paths } = deployment();
  const queueCounts = [{ queue: "pi-jobs", paused: true, counts: { waiting: 0, paused: 2, delayed: 1, active: 4, failed: 9 } }, { queue: "pi-jobs@mini", paused: false, counts: { waiting: 5 } }];
  const fleet = {
    snapshot: async () => ({ queueCounts }),
    resume: async () => ({ results: [{ shown: "redis://h/0", res: { ok: true, queues: ["pi-jobs"] } }] }),
    pauseQueue: async () => ({ ok: true }),
  };
  const c = await start({ paths, a: { fleet, killSwitchPlanFn: () => ({ urls: ["redis://h/0"], disagreement: null }) } });
  const p = (await c.act("fleet-resume", {})).json();
  assert.equal(p.count, 3, "waiting, paused and delayed in the paused queues; active, failed and the running queue are not counted");
  assert.match(p.html, /3 jobs wait to start in the paused queues \(pi-jobs\): each reserves up to its own per-job dollar cap, and one job slot, when a worker picks it up/);
  assert.equal(p.reserve, null, "no single reserve figure applies");
  assert.equal((await c.confirm("fleet-resume", p.ticket)).status, 200);
  const row = lastWrite(c);
  assert.deepEqual([row.kind, row.count, row.reserve], ["fleet-resume", 3, undefined]);
  const q = (await c.act("queue-resume", { queue: "pi-jobs" })).json();
  assert.equal(q.count, 3);
  assert.match(q.html, /3 jobs wait to start in it \(pi-jobs\)/);
  assert.equal((await c.confirm("queue-resume", q.ticket)).status, 200);
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).count], ["queue-resume", 3]);
  // A pause lets nothing start, so it counts nothing.
  queueCounts[0].paused = false;
  const qp = (await c.act("queue-pause", { queue: "pi-jobs" })).json();
  assert.equal(qp.count, undefined);
});

test("a refused ticket says ONE instruction: the ticket store's sentence, as it is", async () => {
  const { paths } = deployment();
  const c = await start({ paths });
  const p = (await c.act("pause-window-delete", { index: 0 })).json();
  assert.equal((await c.confirm("pause-window-delete", p.ticket)).status, 200);
  const again = await c.confirm("pause-window-delete", p.ticket);
  assert.equal(again.status, 409);
  assert.equal(again.json().error, `this confirmation is not valid: it was already used, has expired, or was never issued. ${PREVIEW_AGAIN}`);
  const none = await c.post("/api/act/pause-window-delete/confirm", {}, { cookie: c.op });
  assert.equal(none.json().error, `no ticket was sent. ${PREVIEW_AGAIN}`);
});

test("every reserve estimate gets the worker's zero-rated inputs: a job that can only call a declared free local model previews $0, the full cap when the snapshot does not declare it", async () => {
  const { paths } = deployment();
  const job = { kind: "github", provider: "ollama", model: "qwen3", maxCostUsd: "1.5" };
  const local = { endpoints: [{ id: "ollama", host: "host.docker.internal", port: 11434, slots: 2, keyless: false }], models: { providers: { ollama: { baseUrl: "http://host.docker.internal:11434/v1", api: "openai-completions", models: [{ id: "qwen3" }] } } } };
  let snapshot = local;
  const seenArgs = [];
  const rm = {
    ...RM,
    planFailedBulk: async () => ({ jobs: [{ jobId: "gh-z", queue: "pi-jobs", attemptsMade: 1, finishedOn: 1 }], more: 0 }),
    planRerun: async (args) => (seenArgs.push(["rerun", args]), { refusal: "stop here" }),
    planParkedAnswer: async (args) => (seenArgs.push(["parked", args]), { refusal: "stop here" }),
  };
  const env = { PI_ALLOWED_MODELS: "ollama/qwen3" };
  const c = await start({ paths, a: { rm, env, modelEndpoints: () => snapshot, readJobsData: async ({ jobs }) => new Map(jobs.map((j) => [j.jobId, job])) } });
  const free = (await c.act("retry-failed", { jobId: "gh-z" })).json();
  assert.deepEqual(free.reserve, { slots: 1, dollarsMicros: 0, capMicros: 1_500_000, zeroRated: true });
  assert.match(free.html, /<p class="confirm__note">It holds 1 job slot and \$0\.00: every model it may call is zero-rated\.<\/p>/);
  snapshot = { endpoints: [], models: null };
  assert.equal((await c.act("retry-failed", { jobId: "gh-z" })).json().reserve.dollarsMicros, 1_500_000, "not declared local: the full cap");
  snapshot = local;
  await c.act("rerun", { jobId: "gh-z" });
  await c.act("parked-answer", { jobId: "gh-z", text: "x" });
  for (const [which, args] of seenArgs) {
    assert.deepEqual(args.modelEndpoints, local, `${which} gets the endpoint snapshot`);
    assert.deepEqual(args.env, env, `${which} gets the deployment env`);
    assert.deepEqual(args.overlay, { maxTurns: 30, maxCostUsd: "2" }, `${which} gets the overlay`);
  }
  assert.equal(seenArgs.length, 2);
});

test("issue #1008: a reserve estimate reads the hosts' published subscription status, so a job on a subscription alone previews no dollar reserve", async () => {
  const { paths } = deployment();
  const job = { kind: "github", provider: "anthropic", model: "claude-opus-5-5", models: ["anthropic/claude-opus-5-5"], maxCostUsd: "1.5" };
  const bound = (extraUsageCreditMicros = null) => ({ state: "ready", partial: false, connections: [{ id: "claude-main", provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.11", ownerHost: "mini2", active: true, state: "connected", compatibility: "verified", extraUsageCreditMicros }] });
  let status = async () => bound();
  const seenArgs = [];
  const rm = {
    ...RM,
    planFailedBulk: async () => ({ jobs: [{ jobId: "gh-s", queue: "pi-jobs", attemptsMade: 1, finishedOn: 1 }], more: 0 }),
    planRerun: async (args) => (seenArgs.push(["rerun", args]), { refusal: "stop here" }),
    planParkedAnswer: async (args) => (seenArgs.push(["parked", args]), { refusal: "stop here" }),
  };
  const c = await start({ paths, a: { rm, env: {}, readSubscriptionStatus: () => status(), readJobsData: async ({ jobs }) => new Map(jobs.map((j) => [j.jobId, job])) } });
  const sub = (await c.act("retry-failed", { jobId: "gh-s" })).json();
  assert.deepEqual(sub.reserve, { slots: 1, dollarsMicros: 0, capMicros: 1_500_000, zeroRated: false, unreserved: true });
  assert.match(sub.html, /It holds 1 job slot and \$0\.00 in the dollar windows: every model it may call runs on a subscription with no paid extra usage, which bills nothing/);
  assert.match(sub.html, /Retry, no dollar reserve \(subscription\)/);
  await c.act("rerun", { jobId: "gh-s" });
  await c.act("parked-answer", { jobId: "gh-s", text: "x" });
  for (const [which, args] of seenArgs) assert.deepEqual([...args.notional], ["anthropic"], `${which} gets the notional providers`);
  // Paid overage, a status that cannot be read, or none: the cap, never a smaller figure.
  for (const next of [async () => bound(5_000_000), async () => { throw new Error("down"); }, async () => null]) {
    status = next;
    assert.equal((await c.act("retry-failed", { jobId: "gh-s" })).json().reserve.dollarsMicros, 1_500_000);
  }
});

test("issue #1008: every preview that shows a reserve reads the same live status, a re-run's confirm too, the bulk line says it, and a status that never answers is waited for only so long", { timeout: 20_000 }, async () => {
  const { paths } = deployment();
  const bound = { state: "ready", partial: false, connections: [{ id: "claude-main", provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.11", ownerHost: "mini2", active: true, state: "connected", compatibility: "verified", extraUsageCreditMicros: null }] };
  const job = { kind: "github", provider: "anthropic", model: "claude-opus-5-5", models: ["anthropic/claude-opus-5-5"], maxCostUsd: "1.5" };
  const reserveFor = (notional) => (notional?.has("anthropic") ? { slots: 1, dollarsMicros: 0, capMicros: 1_500_000, zeroRated: false, unreserved: true } : { slots: 1, dollarsMicros: 1_500_000, capMicros: 1_500_000, zeroRated: false });
  const asked = [];
  let enqueued = 0;
  const rm = {
    ...RM,
    planFailedBulk: async () => ({ jobs: [{ jobId: "gh-s", queue: "pi-jobs", attemptsMade: 1, finishedOn: 1 }, { jobId: "gh-t", queue: "pi-jobs", attemptsMade: 1, finishedOn: 2 }], more: 0, examinedAll: true }),
    planTriggerFire: async (args) => (asked.push(["fire", args.notional]), { plan: { index: args.index, schedulerId: "daily", queue: "pi-jobs", fileDigest: "a".repeat(64), schedule: { data: {} }, reserve: reserveFor(args.notional) } }),
    planRerun: async (args) => (asked.push(["rerun", args.notional]), { plan: { kind: "cron", jobId: "cron:t0:1", queue: "pi-jobs", schedule: {}, job: {}, runFields: null, reserve: reserveFor(args.notional) } }),
    enqueueRerun: async () => (enqueued++, { ok: true, jobId: "cron:t0:2", queue: "pi-jobs" }),
  };
  const u = updatesDeps(updatesRow({ canary: null }));
  let status = async () => bound;
  const c = await start({ paths, a: { rm, env: {}, updates: u.updates, subscriptionStatusMs: 50, readSubscriptionStatus: () => status(), readJobsData: async ({ jobs }) => new Map(jobs.map((j) => [j.jobId, job])) } });
  assert.equal((await c.act("trigger-fire", { index: 0 })).json().confirmLabel, "Fire now, no dollar reserve (subscription)");
  assert.equal((await c.act("package-canary", { index: 2, name: "pi-lint", version: "1.4.3" })).json().confirmLabel, "Run the canary, no dollar reserve (subscription)");
  assert.deepEqual(asked.map(([which, notional]) => [which, [...(notional ?? [])]]), [["fire", ["anthropic"]], ["fire", ["anthropic"]]]);
  const bulk = (await c.act("retry-all-failed", {})).json();
  assert.ok(bulk.summary.some((line) => line.endsWith(", reserve $0.00 (subscription)")), JSON.stringify(bulk.summary));
  // A re-run's confirm plans again with the same live read, so the reserve its digest holds is the one the person saw.
  const rerun = (await c.act("rerun", { jobId: "cron:t0:1" })).json();
  assert.equal((await c.confirm("rerun", rerun.ticket)).status, 200);
  assert.equal(enqueued, 1);
  assert.deepEqual(asked.filter(([which]) => which === "rerun").map(([, notional]) => [...(notional ?? [])]), [["anthropic"], ["anthropic"]]);
  // A status that never answers is waited for 50 ms here, and then names nothing: the cap.
  status = () => new Promise(() => {});
  const started = Date.now();
  assert.equal((await c.act("trigger-fire", { index: 0 })).json().confirmLabel, "Fire now for up to $1.50");
  assert.ok(Date.now() - started < 5_000, "answered within the bound");
});

test("issue #917: question-answer previews the asking trigger's cap and the answer's digest, question-withdraw names the item, and both apply through the job actions", async () => {
  const { paths } = deployment();
  const qid = "c".repeat(64);
  const calls = [];
  const answerPlan = { kind: "question-answer", id: qid, generation: 2, forge: "github", queue: "pi-jobs", cue: "owner-decision", options: "approve-decline", target: "acme/web#1360", askedRunId: "gh-ask", job: { questionAnswer: { id: qid, generation: 2 }, trigger: { comment: { body: "/decline answer-canary" } } }, reserve: { slots: 1, dollarsMicros: 1_500_000, capMicros: 1_500_000, zeroRated: false } };
  const rm = {
    ...RM,
    planQuestionAnswer: async (opts) => (calls.push(["plan-answer", opts.id, opts.generation, opts.decision, opts.text, opts.by]), { plan: answerPlan }),
    enqueueQuestionAnswer: async (plan) => (calls.push(["enqueue-answer", plan.id]), { ok: true, jobIds: ["gh-console-0123456789abcdef"], queue: "pi-jobs" }),
    planQuestionWithdraw: async (opts) => (calls.push(["plan-withdraw", opts.id, opts.generation]), { plan: { kind: "question-withdraw", id: qid, generation: 2, forge: "gitlab", target: "acme/web#1360", askedRunId: "gh-ask", cue: "owner-decision" } }),
    withdrawQuestion: async (plan, opts) => (calls.push(["withdraw", plan.id, opts.by]), { ok: true }),
  };
  const c = await start({ paths, a: { rm } });
  const answered = (await c.act("question-answer", { questionId: qid, generation: 2, decision: "decline", text: "answer-canary" })).json();
  assert.ok(answered.html.includes("Decline web#1360") && answered.html.includes("<li>That is acme/web#1360 on GitHub.</li>"), answered.html);
  assert.ok(answered.html.includes("$1.50"), "the asking trigger's cap is the preview's reserve");
  assert.deepEqual(calls[0], ["plan-answer", qid, 2, "decline", "answer-canary", "alice"]);
  assert.equal((await c.confirm("question-answer", answered.ticket)).status, 200);
  assert.deepEqual(calls.at(-1), ["enqueue-answer", qid]);
  const withdraw = (await c.act("question-withdraw", { questionId: qid, generation: 2 })).json();
  assert.ok(withdraw.html.includes("Withdraw the question on web#1360 (gh-ask)</p>") && withdraw.html.includes("<li>That is acme/web#1360 on GitLab.</li>"), withdraw.html);
  assert.equal((await c.confirm("question-withdraw", withdraw.ticket)).status, 200);
  assert.deepEqual(calls.at(-1), ["withdraw", qid, "alice"], "the record keeps who withdrew it, from the session, never the body");
  assert.equal((await c.act("question-answer", { questionId: qid, generation: 2, decision: "maybe" })).json().error, "a decision is approve, decline or choice; nothing was queued");
});

// Issue #1166: question-answer stays a paid action (the pin above), and a preview may say `free` only because it opts in:
// a skill's question still previews its asking trigger's cap in a paid confirm; a resident's queues nothing and spends
// nothing, so its confirm is plain and its button says what it does.
test("issue #1166: question-answer's two previews: a skill's question is a paid confirm with its reserve, a resident's is free, never drawn as paid; only an action that opts in may say free", async () => {
  const { paths } = deployment();
  const fid = "c".repeat(64);
  const rid = "e".repeat(64);
  const calls = [];
  const paidPlan = { kind: "question-answer", id: fid, generation: 2, forge: "github", queue: "pi-jobs", cue: "owner-decision", options: "approve-decline", target: "acme/web#1360", askedRunId: "gh-ask", job: { questionAnswer: { id: fid, generation: 2 }, trigger: { comment: { body: "/approve" } } }, reserve: { slots: 1, dollarsMicros: 1_500_000, capMicros: 1_500_000, zeroRated: false } };
  const freePlan = { kind: "question-answer", resident: "triage", id: rid, generation: 3, decisionId: "console-0202020202020202", cue: "owner-decision", options: "approve-decline", decision: "declined", text: "not <now>", by: "alice", target: null, free: true };
  const rm = {
    ...RM,
    planQuestionAnswer: async (opts) => (calls.push(["plan", opts.id]), { plan: opts.id === rid ? freePlan : paidPlan }),
    enqueueQuestionAnswer: async (plan) => (calls.push(["apply", plan.id, plan.resident ?? null]), plan.resident ? { ok: true, jobIds: [] } : { ok: true, jobIds: ["gh-console-0123456789abcdef"], queue: "pi-jobs" }),
  };
  const c = await start({ paths, a: { rm } });
  const paid = (await c.act("question-answer", { questionId: fid, generation: 2, decision: "approve" })).json();
  assert.deepEqual([paid.paid, paid.confirmLabel], [true, "Answer for up to $1.50"]);
  assert.match(paid.html, /<div class="confirm confirm--paid">/);
  assert.match(paid.html, /<button class="btn btn--confirm-paid" type="button" data-confirm>Answer for up to \$1\.50<\/button>/);
  const free = (await c.act("question-answer", { questionId: rid, generation: 3, decision: "decline", text: "not <now>" })).json();
  assert.deepEqual([free.paid, free.reserve, free.confirmLabel, free.danger], [false, null, "Send the answer", false]);
  assert.match(free.html, /<div class="confirm"><p class="confirm__h"><svg class="ic" aria-hidden="true"><use href="#i-done"><\/use><\/svg>/, "a plain confirm, no paid ring");
  assert.match(free.html, /<button class="btn btn--confirm" type="button" data-confirm>Send the answer<\/button>/);
  assert.ok(!free.html.includes("confirm--paid") && !free.html.includes("btn--confirm-paid") && !free.html.includes("$"), free.html);
  assert.ok(free.html.includes("Decline the question resident triage asked on its page, as alice"), free.html);
  assert.ok(free.html.includes("It starts no run and spends nothing."));
  assert.ok(free.html.includes("not &lt;now&gt;"), "its words escaped, in the preview alone");
  assert.equal(free.afterDigest, sha256("/decline not <now>"));
  // The Undo sentence of each: a skill's answer is queued for the worker to post; a resident's queues nothing.
  const undoOf = (preview) => /<p class="confirm__undo"><svg[^>]*><use href="#i-rerun"><\/use><\/svg><span>([^]*?)<\/span><\/p>/.exec(preview.html)?.[1] ?? "";
  assert.deepEqual([undoOf(paid), undoOf(free)], ["Undo: <b>Withdraw, until its run starts again: your answer is taken back, and the request waits for you again</b>", `No undo: ${esc(UNDO_SENTENCES.residentAnswer)}`]);
  const sent = await c.confirm("question-answer", free.ticket);
  assert.equal(sent.status, 200);
  assert.deepEqual(calls.at(-1), ["apply", rid, "triage"]);
  const { change } = sent.json();
  assert.equal(change.undo, UNDO_SENTENCES.residentAnswer, "the banner after it says the same");
  assert.ok(String(doneBannerHtml(change)).includes(` No undo: ${esc(UNDO_SENTENCES.residentAnswer)}</p>`));
  assert.equal(ACTIONS.find((a) => a.name === "question-answer").paid, true, "the action itself stays paid");
  // Issue #1266: and a message to a resident, free for a writer or a side with no model.
  assert.deepEqual(ACTIONS.filter((a) => a.mayBeFree === true).map((a) => a.name), ["question-answer", "resident-message", "project-edit", "project-follow-ups", "project-delete", "trigger-environment-edit", "trigger-run-set", "trigger-follow-up", "follow-up-resume"], "the actions that opt in");
});

// Issue #1175: an answer or a withdrawal this console wrote drops the fleet reader's question reads before the redraw it
// asks for, so Overview, Needs you, Needs a look and Parked count the question as its record now stands; a refused write
// drops nothing, and no other action touches the question store.
// Issue #1357: the one way on from an approval its trigger left behind. A person's alone, free, audited under their name, and
// judged again at the confirm: never an answer, and never offered where the request can still be decided.
test("issue #1357: End this request previews what it does, asks nothing of the queue, is audited with the person's name and says in its banner what ended; no other role, tool or read-only console has it", async () => {
  const { paths } = deployment();
  const requestId = "7b".repeat(32);
  const calls = [];
  const plan = { kind: "approval-end", requestId, jobId: "gh-7b21", forge: "github", target: "acme/web#415", action: "budget-raise" };
  let planned = { plan };
  let ended = { ok: true };
  const rm = { ...RM, planApprovalEnd: async (opts) => (calls.push(["plan", opts.requestId, opts.triggersPath]), planned), endApproval: async (p, opts) => (calls.push(["end", p.requestId, opts.by, opts.triggersPath]), ended) };
  const seen = [];
  const fleet = { snapshot: async () => ({}), forgetQuestions: () => seen.push("questions"), forgetLanes: () => seen.push("lanes") };
  const c = await start({ paths, a: { rm, fleet } });
  const preview = (await c.act("approval-end", { requestId })).json();
  assert.deepEqual([preview.paid, preview.reserve, preview.confirmLabel, preview.danger], [false, null, "End this request", false]);
  for (const said of ["End the request of web#415 (gh-7b21), as alice</p>", "<li>That is acme/web#415 on GitHub.</li>", "<li>This ends the request. Nothing is approved and nothing starts. The task can run again.</li>", "Its automation changed or moved since pi asked; putting it back lets you decide instead.", `<li>${esc("Nothing is written on the forge: the request's comment and its waiting label stay on the issue.")}</li>`, `No undo: ${esc(UNDO_SENTENCES.approvalEnded)}`]) assert.ok(preview.html.includes(said), `${said} in ${preview.html}`);
  assert.deepEqual(calls.splice(0), [["plan", requestId, paths.triggersPath]], "a preview ends nothing");
  planned = { plan: { ...plan, lost: true } };
  const lostJob = (await c.act("approval-end", { requestId })).json();
  for (const said of ["<li>This ends the request. Nothing starts. The task can run again.</li>", "The job that took its answer is gone, so pi does not go on with it."]) assert.ok(lostJob.html.includes(said), lostJob.html);
  for (const never of ["Nothing is approved", "automation changed"]) assert.ok(!lostJob.html.includes(never), `its answer may have been an approval: ${never}`);
  planned = { plan };
  calls.length = 0;
  const done = await c.confirm("approval-end", preview.ticket);
  assert.equal(done.status, 200, done.text);
  assert.deepEqual(calls.splice(0), [["end", requestId, "alice", paths.triggersPath]], "judged again on the live file, by the session's person");
  assert.ok(done.text.includes("Ended the request of web#415 (gh-7b21)"), done.text);
  assert.deepEqual(seen.sort(), ["lanes", "questions"], "what is kept of the task goes");
  const row = lastWrite(c);
  assert.deepEqual([row.kind, row.target, row.actor?.name ?? row.actor], ["approval-end", "gh-7b21", row.actor?.name ? "alice" : row.actor]);
  assert.ok(JSON.stringify(row).includes("alice"), "its audit row names who");
  // Put back, decided or ended since the preview: the write's own sentence, and nothing is changed.
  const again = (await c.act("approval-end", { requestId })).json();
  ended = { invalid: "this request still follows its trigger, so it is approved or declined, never ended; nothing was changed" };
  const late = await c.confirm("approval-end", again.ticket);
  assert.deepEqual([late.status, late.json().error], [409, ended.invalid]);
  const lost = (await c.act("approval-end", { requestId })).json();
  ended = { unreachable: "the approval store did not answer" };
  assert.equal((await c.confirm("approval-end", lost.ticket)).status, 503);
  planned = { refusal: "this request still follows its trigger, so it is approved or declined, never ended; nothing was changed" };
  assert.deepEqual([(await c.act("approval-end", { requestId })).status, (await c.act("approval-end", { requestId })).json().error], [400, planned.refusal]);
  calls.length = 0;
  for (const token of [AGENT_TOKEN, VIEW_TOKEN]) assert.equal((await c.act("approval-end", { requestId }, await c.cookieFor(token))).status, 403, "a person's alone");
  const ro = await start({ paths, a: { rm }, readOnly: true });
  assert.equal((await ro.act("approval-end", { requestId })).status, 403);
  assert.deepEqual(calls, [], "refused before anything is read");
  assert.deepEqual([actionAgentPolicy("approval-end").mode, [...actionAgentPolicy("approval-end").tools]], ["person", []], "no tool, and no card of the fleet chat's");
});

test("issue #1175: a confirmed answer or withdrawal drops the question reads and the hub's kept loads, then redraws; one not known to have landed drops them too; a refused one does not", async () => {
  const { paths } = deployment();
  const rid = "e".repeat(64);
  const seen = [];
  const plan = { kind: "question-answer", resident: "triage", id: rid, generation: 3, decisionId: "console-0303030303030303", cue: "owner-decision", options: "approve-decline", decision: "approved", text: "", by: "alice", target: null, free: true };
  let refuse = false;
  let unknown = false;
  const rm = {
    ...RM,
    planQuestionAnswer: async () => ({ plan }),
    enqueueQuestionAnswer: async () => (refuse ? { invalid: "the question was asked again; preview it again" } : unknown ? { unreachable: "whether the answer was taken is not known" } : { ok: true, jobIds: [] }),
    planQuestionWithdraw: async () => ({ plan: { kind: "question-withdraw", id: rid, generation: 3, target: "acme/web#1360", cue: "owner-decision" } }),
    withdrawQuestion: async () => ({ ok: true }),
  };
  const fleet = { snapshot: async () => ({}), forgetQuestions: () => seen.push("forget") };
  const c = await start({ paths, a: { rm, fleet }, hub: { tick: () => seen.push("tick"), forget: () => seen.push("hub-forget"), endSession() {} } });
  const answer = (await c.act("question-answer", { questionId: rid, generation: 3, decision: "approve" })).json();
  assert.equal((await c.confirm("question-answer", answer.ticket)).status, 200);
  assert.deepEqual(seen, ["forget", "hub-forget", "tick"], "both dropped before the redraw");
  const withdraw = (await c.act("question-withdraw", { questionId: rid, generation: 3 })).json();
  assert.equal((await c.confirm("question-withdraw", withdraw.ticket)).status, 200);
  assert.deepEqual(seen.splice(0), ["forget", "hub-forget", "tick", "forget", "hub-forget", "tick"]);
  unknown = true;
  const maybe = (await c.act("question-answer", { questionId: rid, generation: 3, decision: "approve" })).json();
  assert.equal((await c.confirm("question-answer", maybe.ticket)).status, 503);
  assert.deepEqual(seen.splice(0), ["forget", "hub-forget"], "an answer that may have landed drops them too");
  unknown = false;
  refuse = true;
  const again = (await c.act("question-answer", { questionId: rid, generation: 3, decision: "approve" })).json();
  assert.equal((await c.confirm("question-answer", again.ticket)).status, 409);
  assert.deepEqual(seen, [], "a refused write drops nothing");
  assert.deepEqual(ACTIONS.filter((a) => a.forgetsQuestions === true).map((a) => a.name), ["cancel-held", "cancel-all-held", "cancel-queued", "parked-answer", "question-answer", "question-withdraw", "approval-end", "answer-withdraw"], "the actions that answer or end what a run asked, or take an answer back; a cancel ends the question or the approval its run carried");
});

// Issue #1357 (REQ-ANSWER-WITHDRAW): the words a person reads before and after an answer, and the way back.
const answerPlan = (over = {}) => ({ kind: "parked-answer", jobId: "gh-7b21", forge: "github", target: "acme/web#415", queue: "pi-jobs", deliveryId: "console-1", job: { parkedReply: true, console: { by: "alice" }, trigger: { comment: { body: "/approve" } } }, runFields: { flow: "fix", model: "anthropic/m", maxCostUsd: "5.00" }, reserve: { slots: 1, dollarsMicros: 8_000_000, capMicros: 8_000_000, zeroRated: false }, ...over });

test("issue #1357: each answer's preview says what it does in its own words: posted or not, the limit the run gets, and nothing approved but by an approval", async () => {
  const { paths } = deployment();
  let plan = null;
  const c = await start({ paths, a: { rm: { ...RM, planParkedAnswer: async () => ({ plan }) } } });
  const summary = async (p, body = { jobId: "gh-7b21", text: "x" }) => { plan = p; return (await c.act("parked-answer", body)).json(); };
  const usual = { slots: 1, dollarsMicros: 5_000_000, capMicros: 5_000_000, zeroRated: false };
  const gate = (over) => ({ requestId: "7".repeat(64), action: "budget-raise", cap: "8", decision: "approved", ...over });
  const approved = await summary(answerPlan({ approval: gate() }));
  assert.deepEqual([approved.summary[0], approved.confirmLabel], ["Approve web#415's raise to $8.00", "Approve and resume for up to $8.00"]);
  assert.ok(approved.summary.includes("gh-7b21 goes on in a new container, with a limit of $8.00 for this one run.") && approved.summary.includes("What it spent before stays spent."), approved.summary.join("\n"));
  assert.ok(approved.summary.includes("Posts your answer on web#415 as a reply, with your name, alice, once the run passes its checks.") && approved.summary.at(-1).includes("per-job cap $8"), approved.summary.join("\n"));
  // The limit said is the one the run gets: a raise past the deployment's own cap is held to it.
  assert.equal((await summary(answerPlan({ approval: gate({ cap: "20" }) }))).summary[0], "Approve web#415's raise to $8.00");
  const declined = await summary(answerPlan({ approval: gate({ decision: "declined" }), reserve: usual }));
  assert.deepEqual([declined.summary[0], declined.confirmLabel, declined.summary.includes("Nothing is approved.")], ["Decline web#415's raise", "Decline and resume for up to $5.00", true]);
  const back = await summary(answerPlan({ approval: gate({ decision: "question" }), reserve: usual }));
  assert.deepEqual([back.summary[0], back.confirmLabel, back.summary.includes("Nothing is approved: pi can ask for it again.")], ["Ask a question back on web#415", "Ask and resume for up to $5.00", true]);
  const choice = await summary(answerPlan({ approval: gate({ decision: "question", choice: { key: "ship", label: "Ship <what> works" } }), reserve: usual }));
  assert.equal(choice.summary[0], "Choose Ship <what> works on web#415");
  assert.ok(choice.html.includes("Ship &lt;what&gt; works") && !choice.html.includes("<what>"), "a label is the agent's text");
  const advisory = await summary(answerPlan({ approval: gate({ action: "deploy:staging", cap: null }), reserve: usual }));
  assert.ok(advisory.summary.some((l) => l.startsWith("This gate is advisory")) && !advisory.summary.some((l) => /raise/.test(l)), advisory.summary.join("\n"));
  // A pull request's approval posts no comment (the worker comments for a parked reply alone), so none is promised.
  const onPull = await summary(answerPlan({ approval: gate(), job: { parkedReply: false, console: { by: "alice" }, trigger: { comment: { body: "/approve" } } } }));
  assert.ok(onPull.summary.some((l) => l.startsWith("Nothing is posted on web#415")) && !onPull.summary.some((l) => l.startsWith("Posts your answer")), onPull.summary.join("\n"));
  const words = await summary(answerPlan({ job: { parkedReply: true, console: { by: "alice", draftRunId: "gh-a41c", draftDigest: "a".repeat(64), draftSourceRunId: "gh-7b21" }, trigger: { comment: { body: "Run npm test" } } }, reserve: usual }));
  assert.deepEqual([words.summary[0], words.confirmLabel], ["Answer web#415", "Post and resume for up to $5.00"]);
  assert.ok(words.summary.includes("It names the draft it came from, gh-a41c."));
});

test("issue #1357: after Confirm the banner offers Withdraw of the job it queued; Withdraw previews, says what it undoes, and takes the draft's count back with it", async () => {
  const { paths } = deployment();
  const calls = [];
  const source = { draftRunId: "gh-a41c", draftDigest: "a".repeat(64), draftSourceRunId: "gh-7b21" };
  let back = { kind: "answer-withdraw", jobId: "gh-console-1", queue: "pi-jobs", attemptsMade: 0, stalledCounter: 0, what: "approval", said: { decision: "approved", label: null, words: null, action: "budget-raise", raiseUsd: 8 }, target: "acme/web#415", by: "alice", waits: true, drafted: source };
  let outcome = { ok: true, jobId: "gh-console-1" };
  const rm = {
    ...RM,
    planParkedAnswer: async () => ({ plan: answerPlan({ approval: { requestId: "7".repeat(64), action: "budget-raise", cap: "8", decision: "approved" } }) }),
    enqueueParkedAnswer: async () => ({ ok: true, jobIds: ["gh-console-1"], queue: "pi-jobs" }),
    planAnswerWithdraw: async (o) => (calls.push(["plan", o.jobId, o.queue]), back.refusal ? back : { plan: back }),
    withdrawAnswer: async (plan) => (calls.push(["withdraw", plan.jobId]), outcome),
  };
  let tracked = true;
  const c = await start({ paths, a: { rm, answerer: { takenBack: async (o) => (calls.push(["draft", o]), tracked) } } });
  const asked = (await c.act("parked-answer", { jobId: "gh-7b21", decision: "approve" })).json();
  assert.ok(asked.html.includes("Undo: <b>Withdraw, until gh-7b21 starts again: your answer is taken back, and the request waits for you again</b>"), asked.html);
  const { change } = (await c.confirm("parked-answer", asked.ticket)).json();
  assert.deepEqual(change.inverse, { action: "answer-withdraw", body: { jobId: "gh-console-1", queue: "pi-jobs" } });
  assert.match(String(doneBannerHtml(change)), /data-action="answer-withdraw"[^]*>Withdraw<\/button>/, "the button says the act");
  const p = (await c.act("answer-withdraw", change.inverse.body)).json();
  assert.deepEqual([p.summary[0], p.paid, p.confirmLabel], ["Take back your approval on web#415", false, "Take it back"]);
  assert.ok(p.summary.includes("Its run has not started, so nothing was posted, decided or spent: gh-console-1 leaves the line."));
  assert.ok(p.summary.includes("The request waits for a person again, with its choices and the day it expires as they were."));
  assert.equal((await c.confirm("answer-withdraw", p.ticket)).status, 200);
  assert.deepEqual(calls, [["plan", "gh-console-1", "pi-jobs"], ["withdraw", "gh-console-1"], ["draft", { runId: "gh-7b21", draftRunId: "gh-a41c", digest: "a".repeat(64) }]]);
  // Another person's answer, on a question that closed since, whose draft's count could not be put back: each is said.
  back = { ...back, by: "sam", said: { decision: null, label: "Per API key", words: null }, what: "answer", waits: false };
  tracked = false;
  const other = (await c.act("answer-withdraw", { jobId: "gh-console-1", queue: "pi-jobs" })).json();
  assert.deepEqual(other.summary.slice(0, 2), ["Take back sam's choice on web#415", "It says: Per API key"]);
  assert.ok(other.summary.some((l) => l.startsWith("No open question of it is on record")));
  // What the banner says is true of either: a question that may not ask again, and a request nobody could read.
  const said = (await c.confirm("answer-withdraw", other.ticket)).json().change;
  assert.deepEqual([said.summary, said.undo], ["Took back the answer on web#415, but its draft still counts as sent", "If its request still asks, it is in Needs you, where you can answer it again."]);
  tracked = true;
  outcome = { ok: true, jobId: "gh-console-1", approval: "unread" };
  const unread = (await c.act("answer-withdraw", { jobId: "gh-console-1", queue: "pi-jobs" })).json();
  assert.equal((await c.confirm("answer-withdraw", unread.ticket)).json().change.summary, "Took back the answer on web#415, but whether its request still asks could not be read");
  // The worker took it between the two: refused, in its own words, and the page is read again.
  const late = (await c.act("answer-withdraw", { jobId: "gh-console-1", queue: "pi-jobs" })).json();
  outcome = { invalid: "the worker has taken this answer" };
  const refused = await c.confirm("answer-withdraw", late.ticket);
  assert.deepEqual([refused.status, refused.json().error], [409, "the worker has taken this answer"]);
  back = { refusal: "the worker has taken this answer", status: 409 };
  assert.deepEqual([(await c.act("answer-withdraw", { jobId: "gh-console-1", queue: "pi-jobs" })).status], [409]);
});

test("issue #1357: a cancel and Start now drop the fleet reader's kept lanes and the hub's kept loads before the redraw, also one nobody answered in time", async () => {
  const { paths } = deployment();
  const seen = [];
  let ack = { ack: "build3" };
  const fleet = { snapshot: async () => ({}), cancelActive: async () => ack, forgetLanes: () => seen.push("forget"), forgetQuestions: () => seen.push("questions") };
  let removed = { ok: true, jobId: "gh-q1", queue: "pi-jobs@build3", held: false, question: "ended" };
  const rm = { ...RM, planCancelQueued: async () => queuedPlan("gh-q1"), cancelQueuedJob: async () => removed, planStartNow: async () => startPlan("gh-s1"), startNowJob: async () => ({ ok: true, jobId: "gh-s1", queue: "pi-jobs@build3", skip: "check" }), planFailedBulk: async () => ({ jobs: [{ jobId: "gh-f1", queue: "pi-jobs", attemptsMade: 1, finishedOn: 5 }], more: 0, examinedAll: true }), retryFailedJob: async () => ({ ok: true, queue: "pi-jobs" }), retryFailedJobs: async () => ({ results: [{ jobId: "gh-f1", ok: true }] }) };
  const c = await start({ paths, a: { rm, fleet, readJobsData: async () => new Map() }, hub: { tick: () => seen.push("tick"), forget: () => seen.push("hub-forget"), endSession() {} } });
  const both = async (name, body) => { const p = (await c.act(name, body)).json(); return (await c.confirm(name, p.ticket)).status; };
  assert.equal(await both("cancel-active", { jobId: "gh-a1" }), 200);
  assert.deepEqual(seen.splice(0), ["forget", "hub-forget", "tick"]);
  assert.equal(await both("start-now", { jobId: "gh-s1" }), 200);
  assert.deepEqual(seen.splice(0), ["forget", "hub-forget", "tick"]);
  ack = { timeout: true };
  assert.equal(await both("cancel-active", { jobId: "gh-a1" }), 409);
  assert.deepEqual(seen.splice(0), ["forget", "hub-forget"], "the cancel may still land");
  // A queued run's cancel ends what the run carried an answer to, so what is kept of those goes with it (issue #1357).
  assert.equal(await both("cancel-queued", { jobId: "gh-q1" }), 200);
  assert.deepEqual(seen.splice(0), ["forget", "hub-forget", "questions", "hub-forget", "tick"]);
  removed = { invalid: "its question ended; whether the job went is not known", partial: true };
  assert.equal(await both("cancel-queued", { jobId: "gh-q1" }), 409);
  assert.deepEqual(seen.splice(0), ["forget", "hub-forget", "questions", "hub-forget"], "the cancel may have landed in part");
  removed = { invalid: "gh-q1 started since the preview; nothing was changed" };
  assert.equal(await both("cancel-queued", { jobId: "gh-q1" }), 409);
  assert.deepEqual(seen.splice(0), ["forget", "hub-forget"], "refused before anything was written: no question ended");
  // A retried job is no failure any more: kept, its task would say it failed for a while after the retry.
  for (const [name, body] of [["retry-failed", { jobId: "gh-f1" }], ["retry-all-failed", {}]]) {
    assert.equal(await both(name, body), 200, name);
    assert.deepEqual(seen.splice(0), ["forget", "hub-forget", "tick"], name);
  }
  assert.deepEqual(ACTIONS.filter((a) => a.movesTask === true).map((a) => a.name).sort(), ["cancel-active", "cancel-held", "cancel-all-held", "cancel-queued", "start-now", "retry-failed", "remove-failed", "retry-all-failed", "remove-all-failed", "approval-end", "answer-withdraw", "follow-up-again", "follow-up-stop", "follow-up-resume"].sort(), "every action that cancels, starts, retries or removes a job of a task, takes an answer's out of the line, or ends what it waits for");
});

test("issue #1166: a preview that says free on an action that does not opt in changes nothing: its confirm stays paid", () => {
  assert.equal(previewPaid({ paid: true }, { free: true }), true, "no opt-in: still paid");
  assert.equal(previewPaid({ paid: true, mayBeFree: true }, { free: true }), false);
  assert.equal(previewPaid({ paid: true, mayBeFree: true }, { free: "yes" }), true, "free is true or nothing");
  assert.equal(previewPaid({ paid: true, mayBeFree: true }, {}), true, "a skill's question stays paid");
  assert.equal(previewPaid({ paid: false }, { free: true }), false);
  for (const a of ACTIONS) assert.equal(previewPaid(a, { free: true }), a.paid && a.mayBeFree !== true, a.name);
});

// Issue #1165: a choice question's answer is a key: the preview names the choice by its label, escaped, and the queued
// answer's comment body is the forge's own `/choose <key>`; a decision of choice without a key, or a key beside text, is refused.
test("issue #1165: question-answer takes decision choice with a key, previews the choice by its label, and queues /choose", async () => {
  const { paths } = deployment();
  const qid = "d".repeat(64);
  const calls = [];
  const choicePlan = { kind: "question-answer", id: qid, generation: 3, forge: "github", queue: "pi-jobs", cue: "decision", options: "choice", choice: { key: "fix", label: "Fix <it> now" }, target: "acme/web#1360", askedRunId: "gh-ask", job: { questionAnswer: { id: qid, generation: 3 }, trigger: { comment: { body: "/choose fix" } } }, reserve: { slots: 1, dollarsMicros: 1_500_000, capMicros: 1_500_000, zeroRated: false } };
  const real = RM.planQuestionAnswer;
  const rm = {
    ...RM,
    planQuestionAnswer: async (opts) => (calls.push(["plan-answer", opts.decision, opts.choice ?? null, opts.text]), { plan: choicePlan }),
    enqueueQuestionAnswer: async (plan) => (calls.push(["enqueue-answer", plan.id, plan.job.trigger.comment.body]), { ok: true, jobIds: ["gh-console-0123456789abcdef"], queue: "pi-jobs" }),
  };
  const c = await start({ paths, a: { rm } });
  const previewed = (await c.act("question-answer", { questionId: qid, generation: 3, decision: "choice", choice: "fix" })).json();
  assert.ok(previewed.html.includes("Answer web#1360: Fix &lt;it&gt; now"), previewed.html);
  assert.deepEqual(calls[0], ["plan-answer", "choice", "fix", ""]);
  assert.equal(previewed.afterDigest, sha256("/choose fix"));
  assert.equal((await c.confirm("question-answer", previewed.ticket)).status, 200);
  assert.deepEqual(calls.at(-1), ["enqueue-answer", qid, "/choose fix"]);
  // The planner's own refusals, said before anything is queued.
  const record = { version: 2, id: qid, state: "open", mode: "fresh", kind: "github", repo: "acme/web", target: { type: "pull_request", number: 1360 }, flow: "review", key: "triage", cue: "decision", options: "choice", choices: [{ key: "fix", label: "Fix it now" }, { key: "skip", label: "Leave it" }], generation: 3, askCount: 1, askedRunId: "gh-ask", askedAt: T0, expiresAt: T0 + 1, runs: ["gh-ask"], continueJobJson: "{}" };
  const plan = (over) => real({ url: "redis://unused", id: qid, generation: 3, by: "ops", redisFn: () => ({ on() {}, disconnect() {}, async get() { return JSON.stringify(record); } }), now: () => T0, ...over });
  assert.equal((await plan({ decision: "choice", choice: "fix" })).plan.job.trigger.comment.body, "/choose fix");
  assert.match((await plan({ decision: "choice", choice: "later" })).refusal, /does not offer that choice/);
  assert.match((await plan({ decision: "approve" })).refusal, /takes one of its choices/);
  assert.match((await plan({ text: "fix it" })).refusal, /takes one of its choices/);
  assert.match((await plan({ decision: "choice" })).refusal, /one of the question's keys, with the decision choice/);
  assert.match((await plan({ decision: "choice", choice: "fix", text: "and more" })).refusal, /answered alone, with no text/);
  assert.match((await plan({ decision: "choice", choice: "Fix" })).refusal, /one of the question's keys/);
});

test("rerun and parked-answer previews show the forge run fields the plan takes from the trigger now, escaped, the secret profile by name only", async () => {
  const { paths } = deployment();
  const runFields = { flow: "fix", model: "anthropic/claude-x", models: ["a/b", "c/d"], fallbackModels: ["anthropic/first", "openai/second<"], maxCostUsd: "1.25", secretsProfile: "prod<b>", image: "ghcr.io/acme/img:1", backend: "docker" };
  const plan = (kind) => ({ plan: { kind, forge: "github", jobId: "gh-r", queue: "pi-jobs", replicas: 1, job: { flow: "fix", secrets: { T: "op://vault/secret-ref-canary" }, trigger: { comment: { body: "hi" } } }, runFields, reserve: { slots: 1, dollarsMicros: 1_250_000, capMicros: 1_250_000, zeroRated: false } } });
  const rm = { ...RM, planRerun: async () => plan("forge"), planParkedAnswer: async () => plan("parked-answer") };
  const c = await start({ paths, a: { rm } });
  const fields = "flow fix; model anthropic/claude-x; allowed models a/b, c/d; fallbacks anthropic/first, openai/second&lt;; per-job cap $1.25; secret profile prod&lt;b&gt;; image ghcr.io/acme/img:1; backend docker";
  const re = (await c.act("rerun", { jobId: "gh-r" })).json();
  assert.ok(re.html.includes(`<li>It runs as its trigger says now: ${fields}</li>`), re.html);
  const pa = (await c.act("parked-answer", { jobId: "gh-r", text: "hi" })).json();
  assert.ok(pa.html.includes(`<li>It runs as the comment trigger says now: ${fields}</li>`), pa.html);
  for (const out of [re, pa]) assert.ok(!JSON.stringify(out).includes("op://"), "never a secret reference");
  // A model and cap the job leaves to the deployment say so.
  runFields.model = null;
  runFields.maxCostUsd = null;
  assert.match((await c.act("rerun", { jobId: "gh-r" })).json().html, /model the deployment&#39;s default; allowed models a\/b, c\/d; fallbacks anthropic\/first, openai\/second&lt;; per-job cap the deployment&#39;s;/);
});

// Issue #1357: the bars the Tasks board opens for its story's own question and approval, as the console draws them over plans
// of the planner's shape, kept as a fixture so the board's browser check (`.github/scripts/console-tasks-browser.mjs`)
// measures the real words, never a shorter stand-in. UPDATE_CONSOLE_FIXTURES=1 writes it again.
test("the Tasks board's browser check opens the real previews of a choice and of an approval", async () => {
  const { paths } = deployment();
  const runFields = { flow: "fix", model: "anthropic/claude-sonnet-5-5", models: ["anthropic/claude-sonnet-5-5", "anthropic/claude-haiku-5-5"], maxCostUsd: "1.00", secretsProfile: "api-prod", image: "ghcr.io/acme/job:2026-10-01", backend: "docker" };
  const plan = (jobId, body, { ask, ...over }) => ({ ask, plan: { kind: "parked-answer", forge: "github", jobId, target: jobId === "gh-2f6a" ? "acme/api#131" : "acme/web#415", deliveryId: "console-0123456789abcdef", queue: "pi-jobs@mini2", job: { flow: "fix", parkedReply: true, console: { by: "ops" }, trigger: { comment: { body } } }, runFields, reserve: { slots: 1, dollarsMicros: 1_000_000, capMicros: 1_000_000, zeroRated: false }, ...over } });
  const plans = {
    "gh-2f6a": plan("gh-2f6a", "Chosen: per-key (Per API key)", { ask: "Per API key, or per account? The issue mentions both.", said: { decision: null, label: "Per API key", words: null } }),
    "gh-7b21": plan("gh-7b21", "/approve", { ask: "Raise this task's limit from $5.00 to $8.00 to finish 14 flaky tests?", said: { decision: "approved", label: null, words: null, action: "budget-raise", raiseUsd: 8 }, runFields: { ...runFields, secretsProfile: "web-prod", maxCostUsd: "5.00" }, approval: { requestId: "7b".repeat(32), action: "budget-raise", decision: "approved", cap: 8 }, reserve: { slots: 1, dollarsMicros: 8_000_000, capMicros: 8_000_000, zeroRated: false } }),
  };
  const c = await start({ paths, a: { rm: { ...RM, planParkedAnswer: async ({ jobId }) => plans[jobId] } } });
  // Signed in as the goldens' own operator, so the page and the bar on it name one person.
  const token = `pdc_${"p".repeat(43)}`;
  c.tokenFile.tokens.push({ name: "ops", role: "operator", sha256: sha256(token), createdAt: "2026-10-01T00:00:00.000Z" });
  const ops = await c.cookieFor(token);
  const drawn = { choice: (await c.act("parked-answer", { jobId: "gh-2f6a", choice: "per-key" }, ops)).json().html, approval: (await c.act("parked-answer", { jobId: "gh-7b21", decision: "approve" }, ops)).json().html };
  assert.ok(drawn.choice.includes("Chosen: per-key (Per API key)") && drawn.choice.includes("Answer api#131: Per API key") && drawn.approval.includes("Approve web#415&#39;s raise to $8.00"), JSON.stringify(drawn));
  assert.ok(drawn.choice.includes("pi asked on acme/api#131 (GitHub): “Per API key, or per account? The issue mentions both.”") && drawn.approval.includes("pi asked on acme/web#415 (GitHub): “Raise this task&#39;s limit"), "which question it answers, in pi's own words");
  const file = new URL("./fixtures/console/answer-previews.json", import.meta.url);
  if (process.env.UPDATE_CONSOLE_FIXTURES === "1") writeFileSync(file, `${JSON.stringify(drawn, null, 2)}\n`);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), drawn, "run with UPDATE_CONSOLE_FIXTURES=1, then the browser check");
});

// ---- the large diff ------------------------------------------------------------------------------------------------

test("a one-line change in a 3000-line file previews small and shows the change; a diff past the cap is cut with a count", () => {
  const before = Array.from({ length: 3000 }, (_, i) => `line ${i}`).join("\n");
  // Near the start (only the suffix is common), the middle, and near the end (only the prefix is common).
  for (const at of [5, 1500, 2990]) {
    const after = before.replace(`line ${at}\n`, `line ${at} changed\n`);
    const out = String(diffHtmlOf(before, after));
    assert.ok(out.length < 1000, `${at}: small, ${out.length} bytes`);
    assert.ok(out.includes(`<span class="d-del">line ${at}</span><span class="d-add">line ${at} changed</span>`), `${at}: the change`);
    assert.ok(out.includes(`<span class="d-ctx">line ${at - 2}</span>`), `${at}: with a little context`);
    assert.ok(!out.includes(`line ${at - 100}<`) && !out.includes(`line ${(at + 100) % 3000}<`), `${at}: and not the rest`);
  }
  const everyLine = Array.from({ length: 3000 }, (_, i) => `other ${i}`).join("\n");
  const big = String(diffHtmlOf(before, everyLine));
  assert.equal((big.match(/<span class="d-/g) ?? []).length, DIFF_LINES_MAX + 1, "the cap, then one line saying how many more");
  assert.match(big, /<span class="d-gap">\u2026 and 4000 more diff lines, not shown<\/span><\/div><\/div>$/);
  const one = String(diffHtmlOf(Array.from({ length: 2000 }, (_, i) => `a${i}`).join("\n"), ""));
  assert.match(one, /\u2026 and 1 more diff line, not shown<\/span>/, "a real plural");
});

// ---- the browser script ----------------------------------------------------------------------------------------------

test("the script writes markup in exactly four places: the confirm slot, the panel swap behind data-panel, the checker result, and the transcript append into [data-transcript]", () => {
  // Issue #737: the preview's bar goes into the page's ONE confirm slot (the answer's `html`, and the skeleton it
  // restores), never into the form or its section; a panel swap stays behind data-panel; the transcript append as before.
  const writes = CONSOLE_SCRIPT.match(/[\w.]+\.(?:innerHTML|outerHTML)\s*=|[\w.]*insertAdjacentHTML|document\.write/g) ?? [];
  assert.deepEqual([...new Set(writes.map((w) => w.replace(/\s+/g, "")))].sort(), ["checkResult.innerHTML=", "el.innerHTML=", "slot.innerHTML=", "tbox.insertAdjacentHTML"]);
  // Issue #643: `tbox` is bound once, to the page's [data-transcript] element, and the append writes the entry's
  // server-rendered html (a string, checked) at its end and nowhere else.
  assert.deepEqual(CONSOLE_SCRIPT.match(/\btbox\s*=(?!=)/g), ["tbox ="]);
  assert.match(CONSOLE_SCRIPT, /var checkResult = document\.querySelector\("\[data-trigger-check-result\]"\);/);
  assert.deepEqual(CONSOLE_SCRIPT.match(/\bcheckResult\s*=(?!=)/g), ["checkResult ="], "the checker sink is bound once to its server-marked region");
  assert.match(CONSOLE_SCRIPT, /if \(\(r\.status === 200 \|\| r\.status === 400\) && r\.body && typeof r\.body\.html === "string"\) \{\n\s+checkResult\.innerHTML = r\.body\.html;/);
  assert.match(CONSOLE_SCRIPT, /var tbox = document\.querySelector\("\[data-transcript\]"\);/);
  assert.match(CONSOLE_SCRIPT, /if \(!msg \|\| typeof msg\.html !== "string"\) return;\n[^]*?tbox\.insertAdjacentHTML\("beforeend", msg\.html\);/);
  assert.equal((CONSOLE_SCRIPT.match(/new EventSource\(/g) ?? []).length, 1, "the transcript uses the page's only connection");
  assert.doesNotMatch(CONSOLE_SCRIPT, /new EventSource\("\/api\/transcript/, "terminal-only endpoint is not opened by the browser");
  assert.match(CONSOLE_SCRIPT, /es\.addEventListener\("tdone"/, "transcript completion leaves the page stream open");
  assert.ok(!/form\.innerHTML|area\.innerHTML|diffHtml/.test(CONSOLE_SCRIPT), "never the form, never a per-form preview area, never the old answer field");
  // `slot` is bound once, to the element the server drew with the slot's id (embedded as JSON from confirm-view.mjs).
  assert.deepEqual(CONSOLE_SCRIPT.match(/\bslot\s*=(?!=)/g), ["slot ="]);
  assert.ok(CONSOLE_SCRIPT.includes(JSON.stringify(CONFIRM_SLOT_ID)), "the slot's id comes from confirm-view.mjs");
  assert.match(CONSOLE_SCRIPT, /var slot = document\.getElementById\(/);
  assert.match(CONSOLE_SCRIPT, /var form = ev\.target;\n\s+if \(!form \|\| !form\.matches \|\| !form\.matches\("form\[data-action\]"\)\) return;/);
  // The panel swap: only an element the server marked data-panel.
  assert.match(CONSOLE_SCRIPT, /if \(!el \|\| !el\.hasAttribute\("data-panel"\)\) return;/);
});

// ---- a resident's pause and resume (issue #1136) ------------------------------------------------------------------------

/** Database 0, the suite's shared never-flushed database: every resident name here is unique and its field removed after. */
let residentRedis = null;
const residentNames = [];
function residentWorld({ side = "model" } = {}) {
  if (residentRedis === null) {
    const u = new URL(BASE);
    u.pathname = "/0";
    residentRedis = makeRedisClient(u.toString());
    residentRedis.on("error", () => {});
  }
  const name = `r${createHash("sha256").update(`${Date.now()}:${Math.random()}`).digest("hex").slice(0, 12)}`;
  residentNames.push(name);
  const { paths } = deployment();
  const image = `ghcr.io/acme/r@sha256:${"d".repeat(64)}`;
  const entry = side === "model" ? { purpose: "Triage", image, command: "/triage", folder: `/srv/${name}`, worker: "build3", venue: "local", models: ["openrouter/nace-ai/drex-max"], secrets: { OPENROUTER_API_KEY: "op://vault/k" }, dayHoldUsd: "4.00" } : { purpose: "Label", image, command: "/labeler", folder: `/srv/${name}`, worker: "build3", venue: "local", forge: { profile: "acme-labeler-app", host: "github.com" } };
  writeFileSync(paths.triggersPath, `${JSON.stringify({ version: 14, triggers: [], residents: { [name]: entry } }, null, 2)}\n`);
  return { name, paths, redis: residentRedis };
}
/** The fleet's queues as the console's snapshot reads them, none paused: the kill switch holds no resident. */
const residentQueues = () => ({ snapshot: async () => ({ queue: {}, queueCounts: [{ queue: "pi-jobs", paused: false }, { queue: "pi-jobs@build3", paused: false }] }) });
after(async () => {
  if (residentRedis === null) return;
  for (const name of residentNames) {
    await residentRedis.hdel("resident:paused", name);
    await residentRedis.del(`resident:restart:${name}`);
  }
  // Issue #1266: each message resident's status, thread, counter, lease and every record on its thread.
  for (const name of messageKeys) {
    const ids = await residentRedis.zrange(`resident:msgs:order:${name}`, 0, -1);
    await residentRedis.del(`resident:status:${name}`, `resident:msgs:order:${name}`, `resident:msgs:v:${name}`, `resident:lease:${name}`, ...ids.map((id) => `resident:msg:${id}`));
  }
  await residentRedis.quit();
});

test("resident-pause over its route: unattended, a person row stored through its audit row, `by` the operator; an audit that fails stores nothing (#1136)", live, async () => {
  const { makeResidentsService } = await import("../src/residents-view.mjs");
  const { readResidentPauses } = await import("@edgehero/pi-dispatch/resident-view");
  const w = residentWorld();
  const c = await start({ paths: w.paths, a: { residents: makeResidentsService({ triggersPath: w.paths.triggersPath, redis: w.redis, now: () => T0 }) } });
  const { preview, confirm } = await c.both("resident-pause", { name: w.name });
  assert.equal(preview.agent.mode, "unattended");
  assert.equal(preview.danger, true);
  assert.match(preview.summary[0], new RegExp(`^Pause resident ${w.name}: its worker stops it on its next tick, withdrawing any forge credential first`));
  assert.equal(confirm.status, 200, confirm.text);
  const row = (await readResidentPauses(w.redis)).pauses[w.name];
  assert.deepEqual({ by: row.by, kind: row.kind }, { by: "alice", kind: "person" });
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).target, lastWrite(c).outcome], ["resident-pause", w.name, "ok"]);
  // Already paused: nothing to do, and said so.
  const again = await c.act("resident-pause", { name: w.name });
  assert.equal(again.json().unchanged, true);
  // An audit row that cannot be written: the pause does not happen.
  const v = residentWorld();
  const d = await start({ paths: v.paths, a: { residents: makeResidentsService({ triggersPath: v.paths.triggersPath, redis: v.redis, now: () => T0 }) } });
  const p = await d.act("resident-pause", { name: v.name });
  d.audit.failNext = 1;
  const refused = await d.confirm("resident-pause", p.json().ticket);
  assert.equal(refused.status, 500, refused.text);
  assert.match(refused.json().error, /the audit log could not be written, so nothing was changed/);
  assert.equal((await readResidentPauses(v.redis)).pauses[v.name], undefined, "nothing stored");
  // A name the block does not hold, and one that is no resident's name, are refused; the second before any read.
  assert.equal((await c.act("resident-pause", { name: "nobody" })).status, 404);
  let read = 0;
  const e = await start({ paths: w.paths, a: { residents: { block: () => (read++, { entries: {} }), stored: async () => (read++, { row: null }) } } });
  const bad = await e.act("resident-pause", { name: "pi-x" });
  assert.equal(bad.status, 400);
  assert.match(bad.json().error, /name must be a resident's name/);
  assert.equal(read, 0, "refused before any read");
});

test("resident-resume over its route: confirm, its preview names the kind and what is left of today's hold, and it clears only the row it showed (#1136)", live, async () => {
  const { makeResidentsService } = await import("../src/residents-view.mjs");
  const { readResidentPauses, setResidentPaused } = await import("@edgehero/pi-dispatch/resident-view");
  const w = residentWorld();
  const real = makeResidentsService({ triggersPath: w.paths.triggersPath, redis: w.redis, now: () => T0 });
  let spend = { day: "2026-10-15", settledMicros: 1_200_000, heldMicros: 800_000, spent: false };
  const residents = { ...real, read: async (names, opts) => (opts?.spendFor?.length ? { residents: [{ name: names[0], spend }], unreadable: null } : real.read(names, opts)) };
  const c = await start({ paths: w.paths, a: { residents, fleet: residentQueues() } });
  await setResidentPaused(w.redis, w.name, { by: "build3", kind: "crash-loop", now: () => T0 });
  const p = await c.act("resident-resume", { name: w.name });
  assert.equal(p.status, 200, p.text);
  const pj = p.json();
  assert.equal(pj.agent.mode, "confirm");
  assert.equal(pj.paid, true);
  assert.equal(pj.confirmLabel, `Resume ${w.name}`);
  assert.equal(pj.summary[0], `Resume resident ${w.name}, from its entry as the triggers file reads now`);
  assert.match(pj.summary[1], /^It is stopped by a stored pause: a crash loop: it failed more often than its restart window allows, by build3 at 2026-10-15 12:00 UTC$/);
  assert.match(pj.summary[2], /as the file reads now \(entry [0-9a-f]{12}\), so an entry narrowed while it was stopped comes back narrow/);
  assert.equal(pj.summary[3], "It can spend up to $2.00 left today (UTC 2026-10-15) of its $4.00 day hold (settled $1.20, held $0.80)");
  // The pause changed between the preview and the confirm (its worker stopped it again): refused, nothing cleared.
  await setResidentPaused(w.redis, w.name, { by: "build3", kind: "exit-2", now: () => T0 + 60_000 });
  const refused = await c.confirm("resident-resume", pj.ticket);
  assert.equal(refused.status, 409, refused.text);
  assert.match(refused.json().error, /pause changed since the preview .* so nothing was cleared/);
  assert.equal((await readResidentPauses(w.redis)).pauses[w.name].kind, "exit-2", "the new row stands");
  // Previewed again over the row as it is now: cleared.
  const second = await c.act("resident-resume", { name: w.name });
  assert.match(second.json().summary[1], /it exited 2, a refusal a restart would not change/);
  const ok = await c.confirm("resident-resume", second.json().ticket);
  assert.equal(ok.status, 200, ok.text);
  assert.equal((await readResidentPauses(w.redis)).pauses[w.name], undefined);
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).outcome], ["resident-resume", "ok"]);
  // Today's hold spent, by the ledger's mark and with money left over: it starts again without its key, whatever the sums.
  await setResidentPaused(w.redis, w.name, { by: "alice", kind: "person", now: () => T0 });
  spend = { day: "2026-10-15", settledMicros: 3_890_000, heldMicros: 0, spent: true };
  assert.equal((await c.act("resident-resume", { name: w.name })).json().summary[3], "Today's (UTC 2026-10-15) $4.00 day hold is spent, so it starts again without its model key until 00:00 UTC, when a new $4.00 hold opens");
  // Settled plus held at the whole hold, not marked spent (a segment that still held its key): it may spend what is left, $0.00.
  spend = { day: "2026-10-15", settledMicros: 2_040_000, heldMicros: 1_960_000, spent: false };
  assert.match((await c.act("resident-resume", { name: w.name })).json().summary[3], /^It can spend up to \$0\.00 left today/);
  spend = { day: "2026-10-15", unreadable: "ETIMEDOUT" };
  assert.match((await c.act("resident-resume", { name: w.name })).json().summary[3], /what is left of it could not be read \(ETIMEDOUT\), so it may spend up to \$4\.00 before 00:00 UTC$/);
  // An agent's session previews no resume (confirm), and may pause (unattended).
  const agent = await c.cookieFor(AGENT_TOKEN);
  assert.equal((await c.act("resident-resume", { name: w.name }, agent)).status, 403);
  assert.equal((await c.act("resident-pause", { name: w.name }, agent)).json().unchanged, true, "paused already: an agent's pause previews");
});

// ---- a person's message to a resident (issue #1266) ---------------------------------------------------------------------

/** The text the message tests send: it reaches the store and its preview, and never an audit row or a log line. */
const MESSAGE_TEXT = "skip api-docs until monday, message-canary-5e1d";
/**
 * A resident whose entry takes messages from people (`messages.people`, with `pages`, a version 18 file), on database 0
 * as `residentWorld`'s, its status written by the worker's own row builder: by default a running worker of this release,
 * which says `messages` on it. `side` a model side (paid) or a writer (free); `people` false declares no `messages`.
 */
async function messageWorld({ side = "model", people = true, status = { state: "running", messages: { people: true } } } = {}) {
  const { residentStatusKey, residentStatusRow } = await import("../../worker/src/resident-state.mjs");
  const w = residentWorld({ side });
  const file = JSON.parse(readFileSync(w.paths.triggersPath, "utf8"));
  file.version = 18;
  file.residents[w.name] = { ...file.residents[w.name], pages: {}, ...(people ? { messages: { people: true } } : {}) };
  writeFileSync(w.paths.triggersPath, `${JSON.stringify(file, null, 2)}\n`);
  const write = async (over) => (over === null ? w.redis.del(residentStatusKey(w.name)) : w.redis.set(residentStatusKey(w.name), JSON.stringify(residentStatusRow({ state: "running", host: "build3", at: new Date(T0).toISOString(), ...over })), "PX", 60_000));
  await write(status);
  messageKeys.push(w.name);
  return { ...w, status: write };
}
/** The residents `messageWorld` made: their status, thread, counter, lease and records go in the hook that quits the client. */
const messageKeys = [];

test("resident-message over its route: a person's alone, refused in words before anything is written, and a confirm writes through the store's push with the text's sha256 in its audit row, never the text (#1266)", live, async () => {
  const { makeResidentsService } = await import("../src/residents-view.mjs");
  const { makeResidentMessages } = await import("../../worker/src/resident-messages.mjs");
  const w = await messageWorld();
  const store = makeResidentMessages({ redis: w.redis, now: () => T0 });
  const freshId = () => createHash("sha256").update(`${Date.now()}:${Math.random()}`).digest("hex").slice(0, 32);
  // The id the store takes is the one its preview named: the first two previews' ids are known here, the rest fresh.
  const id = freshId();
  const ids = [id, id];
  const c = await start({ paths: w.paths, a: { residents: makeResidentsService({ triggersPath: w.paths.triggersPath, redis: w.redis, now: () => T0 }), residentMessageId: () => (ids.length > 0 ? ids.shift() : freshId()) } });
  const refused = async (body, pattern, status = 400) => {
    const p = await c.act("resident-message", { name: w.name, ...body });
    assert.equal(p.status, status, p.text);
    assert.match(p.json().error, pattern);
  };
  // The text first, as the store measures it: scrubbed as a steer message is, then 8 KiB at most, refused and never cut.
  await refused({ text: " \u0007\u200b " }, /^the message is empty once its control characters are taken out; nothing was sent$/);
  await refused({ text: "a".repeat(8193) }, /^the message is over 8 KiB \(8192 bytes\) once its control characters are taken out; nothing was sent, and nothing is cut: shorten it$/);
  await refused({ text: "\ud800" }, /holds a broken character/);
  const scrubbed = await c.act("resident-message", { name: w.name, text: `${"a".repeat(8190)}${"\u0007".repeat(40)}` });
  assert.equal(scrubbed.status, 200, "measured after the scrub: 8,190 bytes are sent");
  assert.match(scrubbed.json().summary[0], new RegExp(`\\(message ${id}, 8,?190 bytes\\)$`));
  // Its worker says nothing of messages on its status: an earlier release, which delivers none.
  await w.status({ state: "running" });
  await refused({ text: MESSAGE_TEXT }, new RegExp(`^${w.name}'s worker on build3 is of an earlier release, which delivers no messages: message it once that worker is upgraded; nothing was sent$`));
  await w.status(null);
  await refused({ text: MESSAGE_TEXT }, new RegExp(`^build3's worker has said nothing of ${w.name} in the last day, so whether it delivers messages is not known; nothing was sent$`));
  await w.status({ state: "paused", reason: "paused", messages: { people: true } });
  // Sixteen open from people already: refused before the store's own cap says messages-full at the confirm.
  for (let i = 0; i < 16; i++) assert.equal((await store.push({ to: w.name, by: "rob", text: `open ${i}` })).ok, true);
  await refused({ text: MESSAGE_TEXT }, new RegExp(`^${w.name} already has 16 messages from people waiting, queued or delivered and not answered: withdraw one, or wait for its answer; nothing was sent$`));
  for (const m of (await store.openFromPeople(w.name)).records.slice(0, 2)) assert.equal((await store.withdraw({ id: m.id })).ok, true);
  // A paused model side: it gets it at its next start, its answer spends from its own day hold, and the audit keeps a digest.
  const p = await c.act("resident-message", { name: w.name, text: MESSAGE_TEXT });
  assert.equal(p.status, 200, p.text);
  const pj = p.json();
  assert.deepEqual([pj.agent.mode, pj.paid, pj.reserve, pj.danger, pj.confirmLabel], ["person", true, null, false, `Send to ${w.name}`]);
  assert.equal(pj.afterDigest, sha256(MESSAGE_TEXT));
  assert.deepEqual(pj.summary, [
    `Send a message to resident ${w.name}, as alice (message ${id}, ${Buffer.byteLength(MESSAGE_TEXT)} bytes)`,
    `It goes to ${w.name}'s read-only /inbox through its worker on build3, as data, never an instruction: ${w.name} is paused now, so it gets it at its next start.`,
    `Its answer spends from ${w.name}'s own day hold ($4.00): no new reserve is taken.`,
    `It gets one answer. Withdraw takes it back while it is queued or delivered; once delivered, ${w.name} may have read it.`,
    "The audit log keeps the message's sha256, never its text.",
    "Audited as resident-message",
  ]);
  assert.ok(pj.html.includes(MESSAGE_TEXT), "the text is in its preview, for the person who typed it");
  // A second preview, then the cap filled between it and its confirm: the store's own refusal, in words.
  const second = await c.act("resident-message", { name: w.name, text: "a second" });
  const ok = await c.confirm("resident-message", pj.ticket);
  assert.equal(ok.status, 200, ok.text);
  const record = (await store.read(id)).record;
  assert.deepEqual([record.state, record.from, record.text, record.digest], ["queued", { kind: "person", by: "alice" }, MESSAGE_TEXT, sha256(MESSAGE_TEXT)]);
  const row = lastWrite(c);
  assert.deepEqual([row.kind, row.target, row.outcome, row.afterDigest], ["resident-message", `${w.name}:${id}`, "ok", sha256(MESSAGE_TEXT)]);
  assert.ok(!JSON.stringify(row).includes("message-canary"), "the audit row holds the digest, never the words");
  assert.equal((await store.push({ to: w.name, by: "rob", text: "the sixteenth" })).ok, true);
  const full = await c.confirm("resident-message", second.json().ticket);
  assert.equal(full.status, 409, full.text);
  assert.match(full.json().error, new RegExp(`^${w.name} already has 16 messages from people waiting`));
  // A writer's answer spends nothing: free, so its confirm is no paid act.
  const writer = await messageWorld({ side: "writer" });
  const cw = await start({ paths: writer.paths, a: { residents: makeResidentsService({ triggersPath: writer.paths.triggersPath, redis: writer.redis, now: () => T0 }) } });
  const free = (await cw.act("resident-message", { name: writer.name, text: MESSAGE_TEXT })).json();
  assert.equal(free.paid, false);
  assert.equal(free.summary[1].endsWith("within seconds while it runs. A paused or stopped resident gets it at its next start."), true, free.summary[1]);
  assert.equal(free.summary[2], `${writer.name} calls no model, so its answer spends nothing.`);
  // An entry that takes no messages from people, and a person-only action for an agent's or a viewer's session.
  const none = await messageWorld({ people: false });
  const cn = await start({ paths: none.paths, a: { residents: makeResidentsService({ triggersPath: none.paths.triggersPath, redis: none.redis, now: () => T0 }) } });
  const off = await cn.act("resident-message", { name: none.name, text: MESSAGE_TEXT });
  assert.match(off.json().error, new RegExp(`^${none.name} takes no messages from people: its entry's messages do not say people; nothing was sent$`));
  const agent = await c.cookieFor(AGENT_TOKEN);
  const byAgent = await c.act("resident-message", { name: w.name, text: MESSAGE_TEXT }, agent);
  assert.equal(byAgent.status, 403, byAgent.text);
  assert.match(byAgent.json().error, /resident-message is person: A message into a running agent must come from a person\./);
  assert.equal((await c.act("resident-message", { name: w.name, text: MESSAGE_TEXT }, await c.cookieFor(VIEW_TOKEN))).status, 403);
});

test("resident-message's preview counts the open messages from people as the push does, and says at least where its thread holds more ids than the store reads, so the confirm decides (#1266)", live, async () => {
  const { makeResidentsService } = await import("../src/residents-view.mjs");
  const { makeResidentMessages } = await import("../../worker/src/resident-messages.mjs");
  const w = await messageWorld({ side: "writer" });
  const store = makeResidentMessages({ redis: w.redis, now: () => T0 });
  const residents = makeResidentsService({ triggersPath: w.paths.triggersPath, redis: w.redis, now: () => T0 });
  const c = await start({ paths: w.paths, a: { residents } });
  for (let i = 0; i < 16; i++) assert.equal((await store.push({ to: w.name, by: "rob", text: `open ${i}` })).ok, true);
  const whole = await residents.openFromPeople(w.name);
  assert.deepEqual([whole.records.length, whole.complete], [16, true], "a thread the store reads whole: the push's own count");
  assert.match((await c.act("resident-message", { name: w.name, text: MESSAGE_TEXT })).json().error, /already has 16 messages from people waiting/);
  // 199 ids older than all sixteen, whose records are gone (as a thread holds while its owed ones stay): the store reads
  // the oldest 200, one of the sixteen among them, while the push counts every id the thread holds.
  const filler = Array.from({ length: 199 }, (_, i) => [T0 - 60_000 - i, createHash("sha256").update(`${w.name}:${i}`).digest("hex").slice(0, 32)]);
  await w.redis.zadd(`resident:msgs:order:${w.name}`, ...filler.flat());
  const partial = await residents.openFromPeople(w.name);
  assert.deepEqual([partial.records.length, partial.complete], [1, false]);
  const p = await c.act("resident-message", { name: w.name, text: MESSAGE_TEXT });
  assert.equal(p.status, 200, p.text);
  assert.ok(p.json().summary.includes(`${w.name}'s thread holds more than 200 messages and this preview read its oldest 200, so at least 1 message from people waits of the 16 that may wait at once: Send counts them all, and sends nothing if 16 already wait.`), String(p.json().summary));
  const full = await c.confirm("resident-message", p.json().ticket);
  assert.equal(full.status, 409, full.text);
  assert.match(full.json().error, new RegExp(`^${w.name} already has 16 messages from people waiting`), "the confirm counts them all");
});

test("resident-message-withdraw over its route: a queued message never reaches it; a delivered one it may have read; one withdrawn already changes nothing; a resident's or another's is refused (#1266)", live, async () => {
  const { makeResidentsService } = await import("../src/residents-view.mjs");
  const { makeResidentMessages } = await import("../../worker/src/resident-messages.mjs");
  const w = await messageWorld();
  const store = makeResidentMessages({ redis: w.redis, now: () => T0 });
  const c = await start({ paths: w.paths, a: { residents: makeResidentsService({ triggersPath: w.paths.triggersPath, redis: w.redis, now: () => T0 }) } });
  const queued = (await store.push({ to: w.name, by: "rob", text: MESSAGE_TEXT })).record;
  const q = await c.act("resident-message-withdraw", { name: w.name, id: queued.id });
  assert.equal(q.status, 200, q.text);
  assert.deepEqual(q.json().summary, [`Withdraw message ${queued.id} to resident ${w.name}, sent by rob at 2026-10-15 12:00 UTC`, `It is queued: its worker has not delivered it, so ${w.name} never sees it.`, "Audited as resident-message-withdraw"]);
  assert.equal(q.json().agent.mode, "person");
  const done = await c.confirm("resident-message-withdraw", q.json().ticket);
  assert.equal(done.status, 200, done.text);
  assert.equal(done.json().change.summary, `Withdrew message ${queued.id} from resident ${w.name}`);
  assert.equal((await store.read(queued.id)).record.state, "withdrawn");
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).target, lastWrite(c).outcome], ["resident-message-withdraw", `${w.name}:${queued.id}`, "ok"]);
  assert.equal((await c.act("resident-message-withdraw", { name: w.name, id: queued.id })).json().unchanged, true);
  // Delivered by its worker, behind its lease: the preview and the banner say it may have read it.
  await w.redis.set(`resident:lease:${w.name}`, "lease-1", "PX", 60_000);
  const delivered = (await store.push({ to: w.name, by: "rob", text: "delivered one" })).record;
  assert.equal((await store.deliver({ name: w.name, id: delivered.id, seq: 1, host: "build3", declared: true, fence: { key: `resident:lease:${w.name}`, value: "lease-1" } })).ok, true);
  const d = (await c.act("resident-message-withdraw", { name: w.name, id: delivered.id })).json();
  assert.equal(d.summary[1], `It was delivered at 2026-10-15 12:00 UTC, so its worker removes its file from ${w.name}'s /inbox on its next pass, but ${w.name} may have read it already.`);
  const dd = await c.confirm("resident-message-withdraw", d.ticket);
  assert.equal(dd.json().change.summary, `Withdrew message ${delivered.id} from resident ${w.name}, which it may have read`);
  // A resident's message to it is not a person's to withdraw: its partner, behind its own lease, sent it.
  const partner = `q${w.name.slice(1)}`;
  messageKeys.push(partner);
  await w.redis.set(`resident:lease:${partner}`, "lease-2", "PX", 60_000);
  const fromPartner = (await store.send({ from: partner, to: w.name, text: "y", declared: true, host: "build3", fence: { key: `resident:lease:${partner}`, value: "lease-2" } })).record;
  assert.equal(fromPartner.state, "queued");
  const notPerson = await c.act("resident-message-withdraw", { name: w.name, id: fromPartner.id });
  assert.equal(notPerson.status, 400, notPerson.text);
  assert.equal(notPerson.json().error, "that message is a resident's, not a person's, so it is not a person's to withdraw; nothing was changed");
  // A person's message past its 7 days, still queued in its record (nothing settled it yet): expired at the preview's clock.
  const old = (await makeResidentMessages({ redis: w.redis, now: () => T0 - 8 * 24 * 3600_000 }).push({ to: w.name, by: "rob", text: "an old one" })).record;
  assert.equal((await store.read(old.id)).record.state, "queued", "its record still says queued");
  assert.equal((await c.act("resident-message-withdraw", { name: w.name, id: old.id })).json().error, "that message expired: it was not answered within 7 days, so it no longer waits; nothing was changed");
  // One it sent to another resident, or none, is not this one's.
  const sent = (await store.send({ from: w.name, to: "other", text: "x", declared: true, host: "build3", fence: { key: `resident:lease:${w.name}`, value: "lease-1" } })).record;
  assert.match((await c.act("resident-message-withdraw", { name: w.name, id: sent.id })).json().error, /^that message is not to /);
  assert.equal((await c.act("resident-message-withdraw", { name: w.name, id: "e".repeat(32) })).status, 404);
  assert.match((await c.act("resident-message-withdraw", { name: w.name, id: "nope" })).json().error, /^id must be a message's id/);
  assert.equal((await c.act("resident-message-withdraw", { name: w.name, id: delivered.id }, await c.cookieFor(AGENT_TOKEN))).status, 403);
});

test("a pause the fleet chat made on its own is called the fleet chat's in the resume preview, for whom it acted, and resumes like any (#1234)", live, async () => {
  const { makeResidentsService } = await import("../src/residents-view.mjs");
  const { readResidentPauses, setResidentPaused } = await import("@edgehero/pi-dispatch/resident-view");
  const w = residentWorld();
  const real = makeResidentsService({ triggersPath: w.paths.triggersPath, redis: w.redis, now: () => T0 });
  const residents = { ...real, read: async (names, opts) => (opts?.spendFor?.length ? { residents: [{ name: names[0], spend: { day: "2026-10-15", settledMicros: 0, heldMicros: 0, spent: false } }], unreadable: null } : real.read(names, opts)) };
  const c = await start({ paths: w.paths, a: { residents, fleet: residentQueues() } });
  // As the console's own pause action stores it when the fleet chat asks (`by` its actor name, `for` its audit row's).
  assert.deepEqual((await real.pause({ name: w.name, by: "fleet-chat", for: "rob" })).row, { by: "fleet-chat", at: new Date(T0).toISOString(), kind: "person", for: "rob" });
  const p = await c.act("resident-resume", { name: w.name });
  assert.equal(p.status, 200, p.text);
  assert.equal(p.json().summary[1], "It is stopped by a stored pause: the fleet chat's pause, for rob at 2026-10-15 12:00 UTC");
  assert.doesNotMatch(String(p.json().summary), /a person's pause/);
  const ok = await c.confirm("resident-resume", p.json().ticket);
  assert.equal(ok.status, 200, ok.text);
  assert.equal((await readResidentPauses(w.redis)).pauses[w.name], undefined, "the row with its for compares and clears as any");
  // A row an older console wrote (no for) still reads as the fleet chat's; a person's names the person.
  await setResidentPaused(w.redis, w.name, { by: "fleet-chat", kind: "person", now: () => T0 });
  assert.equal((await c.act("resident-resume", { name: w.name })).json().summary[1], "It is stopped by a stored pause: the fleet chat's pause at 2026-10-15 12:00 UTC");
  assert.match(String((await c.act("resident-pause", { name: w.name })).json().summary), /is already paused: the fleet chat's pause at 2026-10-15 12:00 UTC; nothing was changed/);
});

test("resident-resume while the kill switch holds it, read from the queues' flags: refused naming Fleet with or without a pause of its own, both queues paused at once; unread, refused (#1136)", live, async () => {
  const { makeResidentsService } = await import("../src/residents-view.mjs");
  const { readResidentPauses, setResidentPaused } = await import("@edgehero/pi-dispatch/resident-view");
  const w = residentWorld({ side: "writer" });
  const real = makeResidentsService({ triggersPath: w.paths.triggersPath, redis: w.redis, now: () => T0 });
  let queues = { "pi-jobs": true, "pi-jobs@build3": true };
  let fails = false;
  // The status row says running: a quiet worker's last word. The queues' flags are what is judged.
  const c = await start({ paths: w.paths, a: { residents: { ...real, read: async (names) => ({ residents: [{ name: names[0], status: { state: "running", reason: null } }], unreadable: null }) }, fleet: { snapshot: async () => (fails ? Promise.reject(new Error("down")) : { queue: {}, queueCounts: Object.entries(queues).map(([queue, paused]) => ({ queue, paused })) }) } } });
  // No pause of its own, both queues paused: refused, naming both and Fleet.
  const bare = await c.act("resident-resume", { name: w.name });
  assert.equal(bare.status, 400, bare.text);
  assert.equal(bare.json().error, `${w.name} is held by the fleet's kill switch (pi-jobs and pi-jobs@build3 are paused), not by a pause of its own: resuming it here would start nothing. Resume those queues from Fleet; nothing was changed`);
  // A person's pause stored as well: still refused, and the stored row stands.
  await setResidentPaused(w.redis, w.name, { by: "alice", kind: "person", now: () => T0 });
  const both = await c.act("resident-resume", { name: w.name });
  assert.equal(both.status, 400, both.text);
  assert.match(both.json().error, /is held by the fleet's kill switch \(pi-jobs and pi-jobs@build3 are paused\), beside a pause of its own \(a person's pause\): resuming it here would start nothing\. Resume those queues from Fleet, then resume it here; nothing was changed$/);
  // Its host's queue alone.
  queues = { "pi-jobs": false, "pi-jobs@build3": true };
  assert.match((await c.act("resident-resume", { name: w.name })).json().error, /\(pi-jobs@build3 is paused\).*Resume that queue from Fleet/);
  // The queues not read: whether the switch holds it is not known, so nothing is previewed.
  fails = true;
  const unread = await c.act("resident-resume", { name: w.name });
  assert.equal(unread.status, 503);
  assert.match(unread.json().error, /did not answer the read of the fleet's queues, so whether the kill switch holds this resident is not known; nothing was changed/);
  assert.equal((await readResidentPauses(w.redis)).pauses[w.name].kind, "person", "nothing cleared");
  // The switch released: the stored pause previews; without one there is nothing to clear.
  fails = false;
  queues = { "pi-jobs": false, "pi-jobs@build3": false };
  assert.equal((await c.act("resident-resume", { name: w.name })).status, 200);
  const other = residentWorld({ side: "writer" });
  const d = await start({ paths: other.paths, a: { residents: makeResidentsService({ triggersPath: other.paths.triggersPath, redis: other.redis, now: () => T0 }), fleet: residentQueues() } });
  assert.equal((await d.act("resident-resume", { name: other.name })).json().unchanged, true);
});

test("resident-restart over its route: confirm and paid, its preview says what it starts and spends, and it asks the worker once for 2 minutes (#1191)", live, async () => {
  const { makeResidentsService } = await import("../src/residents-view.mjs");
  const { readResidentRestart, setResidentPaused } = await import("@edgehero/pi-dispatch/resident-view");
  const w = residentWorld();
  const real = makeResidentsService({ triggersPath: w.paths.triggersPath, redis: w.redis, now: () => T0 });
  let status = { state: "running", reason: null, at: new Date(T0 - 5_000).toISOString() };
  // A running segment holds the rest of the day's hold: $4.00 less the $1.20 settled.
  let spend = { day: "2026-10-15", settledMicros: 1_200_000, heldMicros: 2_800_000, spent: false };
  const residents = { ...real, read: async (names) => ({ residents: [{ name: names[0], status, spend }], unreadable: null }) };
  const c = await start({ paths: w.paths, a: { residents, fleet: residentQueues() } });
  const p = await c.act("resident-restart", { name: w.name });
  assert.equal(p.status, 200, p.text);
  const pj = p.json();
  assert.equal(pj.agent.mode, "confirm");
  assert.equal(pj.paid, true);
  assert.equal(pj.danger, false);
  assert.equal(pj.confirmLabel, `Restart ${w.name}`);
  assert.equal(pj.summary[0], `Restart resident ${w.name}: its worker stops it on its next tick, withdrawing any forge credential first (a model key leaves with its container), and starts it again at once`);
  assert.match(pj.summary[1], /^Starts it from its entry as the file reads now \(entry [0-9a-f]{12}\), in a new segment; it counts no restart toward a crash loop and starts no backoff$/);
  assert.equal(pj.summary[2], "It can spend up to $2.80 today (UTC 2026-10-15) of its $4.00 day hold, less what its running segment used: that segment's hold of $2.80 settles at its use when it stops (settled so far $1.20)", "never the resume's $0.00: the running hold is released by the stop");
  assert.equal(pj.summary[3], "Asked once, for 2 minutes: an ask its worker (build3) has not taken by then lapses, and restarts nothing");
  const ok = await c.confirm("resident-restart", pj.ticket);
  assert.equal(ok.status, 200, ok.text);
  assert.deepEqual((await readResidentRestart(w.redis, w.name)).row, { by: "alice", at: new Date(T0).toISOString() });
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).target, lastWrite(c).outcome], ["resident-restart", w.name, "ok"]);
  // One ask at a time: a second preview says one waits.
  const again = await c.act("resident-restart", { name: w.name });
  assert.equal(again.json().unchanged, true);
  await w.redis.del(`resident:restart:${w.name}`);
  // Asked by someone else between the preview and the confirm: nothing more is asked.
  const raced = await c.act("resident-restart", { name: w.name });
  await real.restart({ name: w.name, by: "bob" });
  const lost = await c.confirm("resident-restart", raced.json().ticket);
  assert.equal(lost.status, 409, lost.text);
  assert.match(lost.json().error, /was asked since the preview: its worker takes that one on its next tick; nothing more was asked/);
  assert.equal((await readResidentRestart(w.redis, w.name)).row.by, "bob");
  await w.redis.del(`resident:restart:${w.name}`);
  // What its worker last said decides: no status, a status over a minute old, or a state no restart acts on.
  status = null;
  assert.match((await c.act("resident-restart", { name: w.name })).json().error, /worker \(build3\) has not said it runs it, so a restart would reach nothing/);
  status = { state: "running", reason: null, at: new Date(T0 - 61_000).toISOString() };
  assert.match((await c.act("resident-restart", { name: w.name })).json().error, /last said its state at .*, over a minute ago, so nothing is running it now to restart/);
  status = { state: "refused", reason: "credentials-not-built", at: new Date(T0).toISOString() };
  assert.match((await c.act("resident-restart", { name: w.name })).json().error, /is refused \(credentials-not-built\): a restart starts only a resident its worker runs or is starting/);
  status = { state: "restarting", reason: "restart", at: new Date(T0).toISOString() };
  assert.equal((await c.act("resident-restart", { name: w.name })).status, 200, "one waiting out a crash's backoff is restarted now");
  // A stored pause: Resume starts it, so a restart is refused and says so.
  await setResidentPaused(w.redis, w.name, { by: "alice", kind: "person", now: () => T0 });
  assert.match((await c.act("resident-restart", { name: w.name })).json().error, /is stopped by a stored pause \(a person's pause, by alice at .*\), so a restart would start nothing: Resume starts it/);
  await w.redis.hdel("resident:paused", w.name);
  // The kill switch, read from the queues' flags.
  const k = await start({ paths: w.paths, a: { residents, fleet: { snapshot: async () => ({ queue: {}, queueCounts: [{ queue: "pi-jobs", paused: true }, { queue: "pi-jobs@build3", paused: false }] }) } } });
  assert.match((await k.act("resident-restart", { name: w.name })).json().error, /held by the fleet's kill switch \(pi-jobs is paused\), so a restart would start nothing: resume that queue from Fleet/);
  // A spent day: it starts again keyless. An unread day: up to the whole hold.
  status = { state: "running", reason: "hold-spent", at: new Date(T0).toISOString() };
  spend = { day: "2026-10-15", settledMicros: 3_900_000, heldMicros: 0, spent: true };
  assert.match((await c.act("resident-restart", { name: w.name })).json().summary[2], /^Today's \(UTC 2026-10-15\) \$4\.00 day hold is spent, so it starts again without its model key until 00:00 UTC/);
  spend = { day: "2026-10-15", unreadable: "ETIMEDOUT" };
  assert.match((await c.act("resident-restart", { name: w.name })).json().summary[2], /could not be read \(ETIMEDOUT\), so it may spend up to \$4\.00 before 00:00 UTC$/);
  // An agent's session previews no restart (confirm).
  const agent = await c.cookieFor(AGENT_TOKEN);
  assert.equal((await c.act("resident-restart", { name: w.name }, agent)).status, 403);
});

test("resident-pause is set-if-absent: a crash loop's row written between the preview and the confirm is never written over, and the refusal names its kind (#1136)", live, async () => {
  const { makeResidentsService } = await import("../src/residents-view.mjs");
  const { readResidentPauses, setResidentPaused } = await import("@edgehero/pi-dispatch/resident-view");
  const w = residentWorld();
  const c = await start({ paths: w.paths, a: { residents: makeResidentsService({ triggersPath: w.paths.triggersPath, redis: w.redis, now: () => T0 }) } });
  const p = await c.act("resident-pause", { name: w.name });
  assert.equal(p.status, 200, p.text);
  await setResidentPaused(w.redis, w.name, { by: "build3", kind: "crash-loop", now: () => T0 + 1_000 });
  const refused = await c.confirm("resident-pause", p.json().ticket);
  assert.notEqual(refused.status, 200, refused.text);
  assert.match(refused.json().error, new RegExp(`^${w.name} is already paused: a crash loop: it failed more often than its restart window allows, stored since the preview; nothing was changed`));
  const row = (await readResidentPauses(w.redis)).pauses[w.name];
  assert.deepEqual({ by: row.by, kind: row.kind }, { by: "build3", kind: "crash-loop" }, "the crash loop's row stands");
  const again = (await c.act("resident-pause", { name: w.name })).json();
  assert.equal(again.unchanged, true);
  assert.match(String(again.summary), /is already paused: a crash loop: it failed more often than its restart window allows, by build3 at/);
});

// ---- the route guards over every action ------------------------------------------------------------------------------

test("every action route refuses a viewer 403, a read-only console 403, and a cross-site or form-encoded write 403, writing nothing", async () => {
  const { paths } = deployment();
  const before = Object.fromEntries(Object.entries(paths).filter(([, p]) => typeof p === "string" && existsSync(p) && !p.endsWith("logs")).map(([k, p]) => [k, read(p)]));
  const c = await start({ paths });
  const viewer = await c.cookieFor(VIEW_TOKEN);
  const ro = await start({ paths, readOnly: true });
  for (const a of ACTIONS) {
    for (const step of ["preview", "confirm"]) {
      const path = `/api/act/${a.name}/${step}`;
      const v = await c.post(path, { ticket: "x", index: 0 }, { cookie: viewer });
      assert.equal(v.status, 403, `${path} viewer`);
      assert.match(c.audit.rows.at(-1).reason, /^role: /);
      const r = await ro.post(path, { index: 0 }, { cookie: ro.op });
      assert.equal(r.status, 403, `${path} read-only`);
      const x = await c.post(path, { index: 0 }, { cookie: c.op, "sec-fetch-site": "cross-site" });
      assert.equal(x.status, 403, `${path} cross-site`);
      const f = await c.send({ path, headers: c.writeHeaders({ cookie: c.op, "content-type": "application/x-www-form-urlencoded" }), body: "index=0" });
      assert.equal(f.status, 403, `${path} form-encoded`);
    }
  }
  for (const [k, text] of Object.entries(before)) assert.equal(read(paths[k]), text, `${k} untouched`);
});

// ---- the pages' controls ----------------------------------------------------------------------------------------------

test("the controls: drawn for an operator, never for a viewer or on a read-only console; the sandbox command escaped or absent", () => {
  const snapshot = {
    queue: { pausedState: false },
    queueCounts: [{ queue: "pi-jobs", paused: false, counts: {} }],
    active: [{ jobId: "gh-1", queue: "pi-jobs", startedAt: 1 }],
    held: { rows: [{ jobId: "gh-2", target: "o/r#1", label: "jira", waitedMs: 5 }] },
    failed: { rows: [{ jobId: "gh-3", queue: "pi-jobs", attemptsMade: 1, endedAt: 1 }] },
    parked: [{ jobId: "gh-4", kind: "github", target: "o/r#2", parkedAt: 1, ageMs: 1, pendingScan: { jobId: null } }],
    triggers: { triggers: [] },
  };
  const panels = [fleetQueues, fleetActive, fleetHeld, fleetFailed, (v) => openRequest(snapshot.parked, { role: v.role, readOnly: v.readOnly, now: 10, data: { parkedChecks: v.data.parkedChecks } })];
  // The open request's answer form follows the planner's check the page read for the row (issue #737), as the page hands it.
  const view = (role, readOnly = false) => ({ data: { snapshot, now: 10, parkedChecks: { "gh-4": { ok: true } } }, role, readOnly, env: {}, now: 10, query: {} });
  assert.match(String(configTriggers(view("operator"))), /href="\/automation\/triggers\/new"/, "an empty trigger list offers its editor");
  for (const role of ["viewer", "operator"]) assert.doesNotMatch(String(configTriggers(view(role, true))), /href="\/automation\/triggers\/new"/, "read-only hides the add action");
  for (const render of panels) {
    assert.match(String(render(view("operator"))), /data-action="/, `${render.name || "panel"} has controls for an operator`);
    assert.ok(!String(render(view("viewer"))).includes("data-action"), "none for a viewer");
    assert.ok(!String(render(view("operator", true))).includes("data-action"), "none on a read-only console");
  }
  const context = (jobId, role = "operator", readOnly = false) => ({ data: { run: { record: { jobId, startedAt: null } } }, role, readOnly, env: {}, now: 0, query: {} });
  const run = (jobId, role = "operator", readOnly = false) => [runActionsPanel(context(jobId, role, readOnly)), runWorkspace(context(jobId, role, readOnly))].map(String).join("").replace(/<\/?span[^>]*>/g, "");
  assert.match(String(runWorkspace(context("gh-1"))).replace(/<\/?span[^>]*>/g, ""), /<code>pi-dispatch sandbox gh-1<\/code>/, "the selectable command lives in Workspace");
  assert.doesNotMatch(String(runActionsPanel(context("gh-1"))), /pi-dispatch sandbox/, "Actions does not duplicate the workspace handoff");
  assert.match(run("repeat:nightly:1760500000000"), /<code>pi-dispatch sandbox repeat:nightly:1760500000000<\/code>/);
  assert.match(run("gh-1"), /data-action="rerun"/);
  const hostile = run(`gh-<script>"x`);
  assert.ok(!hostile.includes("pi-dispatch sandbox") && !hostile.includes("data-action"), "an id outside the charset gets neither");
  assert.ok(!hostile.includes("<script>"));
  assert.ok(!run("gh-1", "viewer").includes("sandbox"), "a viewer sees no sandbox command");
  const ro = run("gh-1", "operator", true);
  assert.ok(ro.includes("pi-dispatch sandbox gh-1") && !ro.includes("data-action"), "read-only: the command to copy, no re-run control");
});

test("the run's Actions say a cron run is fired again from its trigger for a scheduler's run only, never a hand-fired one", () => {
  const context = (jobId) => ({ data: { run: { record: { jobId, startedAt: null } } }, role: "operator", readOnly: false, env: {}, now: 0, query: {} });
  const says = (jobId) => /A cron run is fired again with Fire now on its trigger's page/.test(String(runActionsPanel(context(jobId))));
  assert.equal(says("repeat:nightly:1760500000000"), true);
  for (const jobId of ["manual:nightly:1760500000000", "manual:nightly:1760500000001", "gh-1"]) assert.equal(says(jobId), false, jobId);
});

test("Run after (issue #1126) on a re-run: a forge run's reads the item again, a cron run's (scheduled or by hand) the trigger, a folder run has none", () => {
  const actions = (jobId, kind) => String(runActionsPanel({ data: { run: { record: { jobId, kind, startedAt: null } } }, role: "operator", readOnly: false, env: {}, now: 0, query: {} }));
  for (const jobId of ["repeat:nightly:1760500000000", "manual:nightly:1760500000000"]) {
    const html = actions(jobId, "local");
    assert.match(html, /id="rerun-after"/, jobId);
    assert.match(html, /reads the trigger again at that moment/, jobId);
  }
  assert.match(actions("gh-1", "github"), /reads the item again at that moment/);
  assert.doesNotMatch(actions("local-abc", "local"), /rerun-after/, "a folder run's re-run reads nothing again, so it has no date");
});

// ---- BullMQ-backed actions on database 13 ------------------------------------------------------------------------------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await fn()) return;
    if (Date.now() > deadline) throw new Error(`timed out after ${timeoutMs}ms`);
    await sleep(25);
  }
}
async function freshValkey() {
  const redis = makeRedisClient(URL13);
  await redis.flushdb();
  const opened = [];
  const q = async (name) => {
    const queue = makeQueue(parseConnection(URL13, { failFast: true }), { name });
    opened.push(queue);
    await until(async () => (await redis.exists(`bull:${name}:meta`)) === 1);
    return queue;
  };
  return {
    redis,
    q,
    async done() {
      for (const queue of opened) await queue.close().catch(() => {});
      await redis.flushdb().catch(() => {});
      redis.disconnect();
    },
  };
}
async function makeFailed(v, name, jobs) {
  const { Worker } = await import("bullmq");
  const queue = await v.q(name);
  for (const j of jobs) await queue.add(j.data.kind ?? "x", j.data, { jobId: j.id, attempts: 1 });
  const worker = new Worker(name, async () => {
    throw new Error("boom");
  }, { connection: parseConnection(URL13) });
  await until(async () => (await queue.getJobCounts("failed")).failed === jobs.length);
  await worker.close();
  return queue;
}
function writeRecord(logsDir, record) {
  writeFileSync(join(logsDir, `${sanitizeJobId(record.jobId)}.json`), JSON.stringify(record));
}

test("retry-failed on Valkey: the preview shows the worker's reserve from the job's data; the confirm retries it and the row holds the reserve", live, async () => {
  const v = await freshValkey();
  try {
    const shared = await makeFailed(v, "pi-jobs", [{ id: "gh-f1", data: { kind: "github", repo: "o/r", maxCostUsd: "1.5", target: { type: "issue", number: 1 } } }]);
    const { paths } = deployment(URL13);
    const c = await start({ paths });
    const p = (await c.act("retry-failed", { jobId: "gh-f1", queue: "pi-jobs" })).json();
    assert.deepEqual(p.reserve, RM.estimateReserve({ kind: "github", repo: "o/r", maxCostUsd: "1.5", target: { type: "issue", number: 1 } }, { overlay: { maxTurns: 30, maxCostUsd: "2" }, env: {} }));
    assert.equal(p.reserve.dollarsMicros, 1_500_000);
    assert.match(p.html, /\$1\.50 \(the per-job cap\)/);
    const res = await c.confirm("retry-failed", p.ticket);
    assert.equal(res.status, 200, res.text);
    assert.equal(await (await shared.getJob("gh-f1")).getState(), "waiting");
    const row = lastWrite(c);
    assert.deepEqual([row.kind, row.target, row.reserve], ["failed-retry", "gh-f1", 1_500_000]);
  } finally {
    await v.done();
  }
});

test("remove-all-failed on Valkey: a job that changed between preview and confirm is reported and audited per job; the rest go", live, async () => {
  const v = await freshValkey();
  try {
    const shared = await makeFailed(v, "pi-jobs", [{ id: "gh-a", data: { kind: "github", repo: "o/a" } }, { id: "gh-b", data: { kind: "github", repo: "o/b" } }]);
    const { paths } = deployment(URL13);
    const c = await start({ paths });
    const p = (await c.act("remove-all-failed", {})).json();
    assert.deepEqual(p.targets.map((t) => t.jobId).sort(), ["gh-a", "gh-b"]);
    await (await shared.getJob("gh-b")).retry("failed");
    const res = await c.confirm("remove-all-failed", p.ticket);
    assert.equal(res.status, 200, res.text);
    const byId = Object.fromEntries(res.json().results.map((r) => [r.jobId, r]));
    assert.equal(byId["gh-a"].ok, true);
    assert.equal(byId["gh-b"].ok, false);
    assert.match(byId["gh-b"].reason, /changed since the preview/);
    assert.equal(await shared.getJob("gh-a"), undefined);
    assert.equal(await (await shared.getJob("gh-b")).getState(), "waiting", "the changed one is left as the other hand made it");
    const rows = c.audit.rows.filter((r) => r.kind === "failed-remove-all");
    assert.deepEqual(rows.map((r) => [r.target, r.action, r.outcome, r.count]).sort(), [["gh-a", "write", "ok", 2], ["gh-a", "write-applied", "ok", 2], ["gh-b", "write", "failed", 2], ["gh-b", "write", "ok", 2]]);
  } finally {
    await v.done();
  }
});

test("queue-pause, cancel-held and cancel-all-held on Valkey, through the real fleet reader", live, async () => {
  const v = await freshValkey();
  const { paths } = deployment(URL13);
  const fleet = RM.createFleetReader(paths, { readOnly: true, activeLimit: 50 });
  try {
    const shared = await v.q("pi-jobs");
    for (const id of ["gh-h1", "gh-h2"]) {
      await shared.add("github", { kind: "github" }, { jobId: id, delay: 3_600_000 });
      await v.redis.hset(`wait:job:${id}`, { since: String(Date.now()), target: "o/r#1", label: "jira" });
      await v.redis.sadd("wait:held", id);
    }
    const c = await start({ paths, a: { fleet } });
    const pause = await c.both("queue-pause", { queue: "pi-jobs" });
    assert.equal(pause.confirm.status, 200, pause.confirm.text);
    assert.equal(await shared.isPaused(), true);
    assert.match((await c.act("queue-pause", { queue: "pi-jobs" })).json().summary[0], /already paused/);
    assert.match((await c.act("queue-resume", { queue: "pi-jobs@ghost" })).json().error, /not a queue this deployment drains/);
    const one = await c.both("cancel-held", { jobId: "gh-h1" });
    assert.equal(one.confirm.status, 200, one.confirm.text);
    assert.equal(await shared.getJob("gh-h1"), undefined);
    const all = (await c.act("cancel-all-held", {})).json();
    assert.deepEqual(all.targets.map((t) => t.jobId), ["gh-h2"]);
    const res = await c.confirm("cancel-all-held", all.ticket);
    assert.equal(res.json().done, 1);
    assert.equal(await shared.getJob("gh-h2"), undefined);
  } finally {
    await fleet.dispose();
    await v.done();
  }
});

test("fleet-resume on Valkey, through the real fleet reader: a paused queue whose host left the registry is named, counted, resumed and paused again by the Undo", live, async () => {
  const v = await freshValkey();
  const { paths } = deployment(URL13);
  // The registry names beta alone; zeta's host is gone, its queue and its jobs are not.
  const fleet = RM.createFleetReader(paths, { readOnly: true, readLiveHostsFn: async () => ({ hosts: [{ name: "beta", routes: "true" }] }) });
  try {
    await v.q("pi-jobs");
    const beta = await v.q("pi-jobs@beta");
    const zeta = await v.q("pi-jobs@zeta");
    for (const id of ["gh-z1", "gh-z2"]) await zeta.add("github", { kind: "github" }, { jobId: id });
    await beta.pause();
    await zeta.pause();
    const c = await start({ paths, a: { fleet } });
    const both = await c.both("fleet-resume", {});
    assert.equal(both.preview.count, 2, both.preview.html);
    assert.match(both.preview.html, /2 jobs wait to start in the paused queues \(pi-jobs@beta, pi-jobs@zeta\)/);
    assert.equal(both.confirm.status, 200, both.confirm.text);
    assert.deepEqual([await beta.isPaused(), await zeta.isPaused()], [false, false], "the resume reached zeta");
    assert.deepEqual([both.confirm.json().change.inverse, both.confirm.json().change.undo], [null, "Pause queues pi-jobs@beta, pi-jobs@zeta again, each with its own Pause: no single write pauses only those."]);
    await zeta.pause();
    const one = await c.both("fleet-resume", {});
    const change = one.confirm.json().change;
    assert.deepEqual(change.inverse, { action: "queue-pause", body: { queue: "pi-jobs@zeta" } });
    const undo = await c.both(change.inverse.action, change.inverse.body);
    assert.equal(undo.confirm.status, 200, undo.confirm.text);
    assert.deepEqual([await beta.isPaused(), await zeta.isPaused()], [false, true], "the Undo paused zeta again, and beta stays running");
  } finally {
    await fleet.dispose();
    await v.done();
  }
});

// Issue #842: a Valkey that is connected and stops answering, as `kill -STOP` leaves it, through a proxy that holds the
// bytes both ways and passes them on a thaw. The queues' command bound is shortened here (the console's is 5 s) and so
// is a step's, which stays above it; everything else is the real reader, BullMQ and ioredis.
const FROZEN_BOUND_MS = 500;
const FROZEN_STEP_MS = 1_500;
const boundedHere = (url, options = {}) => parseConnection(url, { ...options, ...(options.commandTimeoutMs ? { commandTimeoutMs: FROZEN_BOUND_MS } : {}) });
/** A confirm's answer and how long it took. */
const clocked = async (promise) => {
  const t0 = Date.now();
  const res = await promise;
  return { res, ms: Date.now() - t0 };
};

test("the kill switch on a Valkey that stops answering: fleet-pause, fleet-resume and queue-pause answer within their bound, name what is not known, and what was sent lands at wake (#842)", live, async () => {
  const v = await freshValkey();
  const proxy = await freezingProxy(URL13);
  const { paths } = deployment(proxy.url);
  const fleet = RM.createFleetReader(paths, { readOnly: true, parseConnectionFn: boundedHere, switchStepTimeoutMs: FROZEN_STEP_MS, readLiveHostsFn: async () => ({ hosts: [{ name: "beta", routes: "true" }] }) });
  try {
    const shared = await v.q("pi-jobs");
    const beta = await v.q("pi-jobs@beta");
    const c = await start({ paths, a: { fleet, killSwitchPlanFn: () => ({ urls: [paths.valkeyUrl], disagreement: null, context: null }) } });
    // On a Valkey that answers, the switch is what it was (and BullMQ's pause script is in Valkey's cache after it).
    assert.equal((await c.both("fleet-pause", {})).confirm.status, 200);
    assert.deepEqual([await shared.isPaused(), await beta.isPaused()], [true, true]);
    assert.equal((await c.both("fleet-resume", {})).confirm.status, 200);
    assert.deepEqual([await shared.isPaused(), await beta.isPaused()], [false, false]);

    // PAUSE: sent to both queues at once and never answered.
    let ticket = (await c.act("fleet-pause", {})).json().ticket;
    proxy.freeze();
    const paused = await clocked(c.confirm("fleet-pause", ticket));
    assert.equal(paused.res.status, 409, paused.res.text);
    assert.ok(paused.ms < FROZEN_STEP_MS + 2_000, `${paused.ms} ms: at the bound, not at wake`);
    assert.equal(paused.res.json().error, `the list of queues may be short: not confirmed for pi-jobs, pi-jobs@beta (the pause may or may not have been made); paused: none on ${paths.valkeyUrl}. The kill switch did not reach every queue: a pause was sent that may or may not have been made. Other queues may exist and were not paused: pause the fleet again once Valkey answers`);
    assert.ok(paused.res.json().html.includes("The change did not finish") && !/nothing was changed/i.test(paused.res.json().html), paused.res.json().html);
    assert.deepEqual([await shared.isPaused(), await beta.isPaused()], [false, false], "nothing has reached Valkey yet");
    proxy.thaw();
    await until(async () => (await shared.isPaused()) && (await beta.isPaused()));

    // RESUME: one queue at a time, stopped at the first lost answer; the other is never sent.
    await until(async () => (await c.act("fleet-resume", {})).status === 200);
    ticket = (await c.act("fleet-resume", {})).json().ticket;
    proxy.freeze();
    const resumed = await clocked(c.confirm("fleet-resume", ticket));
    assert.equal(resumed.res.status, 409, resumed.res.text);
    assert.ok(resumed.ms < 2 * FROZEN_STEP_MS + 2_000, `${resumed.ms} ms`);
    assert.equal(resumed.res.json().error, `the list of queues may be short: not confirmed for pi-jobs (the resume may or may not have been made); not tried: pi-jobs@beta; resumed: none on ${paths.valkeyUrl}. The kill switch did not reach every queue: a resume was sent that may or may not have been made. Other queues may exist and were not resumed: resume the fleet again once Valkey answers`);
    assert.ok(!/nothing was changed/i.test(resumed.res.json().html));
    proxy.thaw();
    await until(async () => !(await shared.isPaused()));
    await sleep(300);
    assert.equal(await beta.isPaused(), true, "the queue that was not tried is still paused: no resume landed unobserved");

    // ONE QUEUE, through the reader's held queue.
    await until(async () => (await c.act("queue-pause", { queue: "pi-jobs" })).status === 200);
    ticket = (await c.act("queue-pause", { queue: "pi-jobs" })).json().ticket;
    proxy.freeze();
    const one = await clocked(c.confirm("queue-pause", ticket));
    assert.equal(one.res.status, 409, one.res.text);
    assert.ok(one.ms < FROZEN_STEP_MS - 300, `${one.ms} ms: at the queue client's own bound, before the step's`);
    assert.equal(one.res.json().error, RM.queueSwitchUnconfirmed("pi-jobs", true));
    assert.ok(!/nothing was changed/i.test(one.res.json().html));
    proxy.thaw();
    await until(async () => await shared.isPaused());
    assert.deepEqual(c.audit.rows.filter((r) => r.outcome === "failed").map((r) => r.kind), ["fleet-pause", "fleet-resume", "queue-pause"], "each is audited as a change that did not finish");
  } finally {
    proxy.thaw();
    await Promise.race([fleet.dispose(), sleep(3_000)]);
    proxy.close();
    await v.done();
  }
});

// Issue #964: the console reported a flat "Paused the fleet" for a switch that reached every queue it knew over a set of
// queues the registry or the keyspace scan had not read whole, and a console started during a freeze paused `pi-jobs`
// alone, saying so in a parenthesis at the end.
test("a fleet pause or resume that switched every queue it knew over a set that may be short says so in its banner and in a second ok row: a person's sentence, an agent's word (#964)", live, async () => {
  const v = await freshValkey();
  const { paths } = deployment(URL13);
  // The real reader, with a host registry that does not answer: it switches every queue the keyspace names and cannot
  // say that no other queue exists.
  let registry = { unreachable: "registry down" };
  const fleet = RM.createFleetReader(paths, { readOnly: true, readLiveHostsFn: async () => registry });
  try {
    const shared = await v.q("pi-jobs");
    const c = await start({ paths, a: { fleet, killSwitchPlanFn: () => ({ urls: [paths.valkeyUrl], disagreement: null, context: null }) } });
    const rowsOf = async (act) => {
      const before = c.audit.rows.length;
      const res = await act();
      const rows = c.audit.rows.slice(before).filter((r) => r.action !== "refused" && r.kind?.startsWith("fleet-"));
      assert.equal(new Set(rows.map((r) => r.ticket)).size, 1, "one ticket");
      return { res, rows: rows.map((r) => [r.action, r.outcome, r.reason ?? null]) };
    };
    const paused = await rowsOf(() => c.both("fleet-pause", {}));
    assert.equal(paused.res.confirm.status, 200, paused.res.confirm.text);
    assert.equal(paused.res.confirm.json().change.summary, "Paused the fleet, but the list of queues may be short: the host registry or the look for queues could not be read whole, so other queues may exist and were not paused. Pause the fleet again once Valkey answers");
    assert.deepEqual(paused.rows, [["write", "ok", null], ["write", "ok", switchShortNote(true)], ["write-applied", "ok", null]]);
    assert.equal(await shared.isPaused(), true);
    const resumed = await rowsOf(() => c.both("fleet-resume", {}));
    assert.equal(resumed.res.confirm.json().change.summary, "Resumed the fleet, but the list of queues may be short: the host registry or the look for queues could not be read whole, so other queues may exist and were not resumed. Resume the fleet again once Valkey answers");
    assert.deepEqual(resumed.rows, [["write", "ok", null], ["write", "ok", switchShortNote(false)], ["write-applied", "ok", null]]);
    // An agent session's row carries the closed word, and its answer the machine fact.
    const agent = await c.cookieFor(AGENT_TOKEN);
    const byAgent = await rowsOf(async () => c.confirm("fleet-pause", (await c.act("fleet-pause", {}, agent)).json().ticket, agent));
    assert.equal(byAgent.res.status, 200, byAgent.res.text);
    assert.equal(byAgent.res.json().queuesMayBeShort, true);
    assert.deepEqual(byAgent.rows, [["write", "ok", null], ["write", "ok", AGENT_QUEUES_SHORT], ["write-applied", "ok", null]]);
    // A whole read is the flat success it always was, with its one row.
    registry = { hosts: [] };
    const whole = await rowsOf(() => c.both("fleet-pause", {}));
    assert.equal(whole.res.confirm.json().change.summary, "Paused the fleet");
    assert.deepEqual(whole.rows, [["write", "ok", null], ["write-applied", "ok", null]]);
  } finally {
    await fleet.dispose();
    await v.done();
  }
});

test("a console started on a Valkey that does not answer: its pause says first that the list of queues may be short and also reaches this host's own queue, and once Valkey answers a second pause reaches every queue (#964)", live, async () => {
  const v = await freshValkey();
  // Three queues exist and no registry row names them, so only the keyspace scan can (rows that expired, a stopped fleet).
  const queues = [await v.q("pi-jobs"), await v.q("pi-jobs@hosta"), await v.q("pi-jobs@hostb")];
  const proxy = await freezingProxy(URL13);
  const { paths } = deployment(proxy.url);
  proxy.freeze();
  // Built WHILE frozen, as `serve` builds it when it starts during the freeze, with this host's own queue (the deployment
  // `.env`'s PI_WORKER_NAME, which `serve` reads through `deploymentOwnQueues`).
  const fleet = RM.createFleetReader(paths, { readOnly: true, parseConnectionFn: boundedHere, switchStepTimeoutMs: FROZEN_STEP_MS, ownQueueNamesFn: () => ["pi-jobs@hosta"] });
  try {
    const c = await start({ paths, a: { fleet, pauseSnapshotTimeoutMs: 300, killSwitchPlanFn: () => ({ urls: [paths.valkeyUrl], disagreement: null, context: null }) } });
    const preview = await c.act("fleet-pause", {});
    assert.equal(preview.status, 200, preview.text);
    const paused = await clocked(c.confirm("fleet-pause", preview.json().ticket));
    assert.equal(paused.res.status, 409, paused.res.text);
    assert.ok(paused.ms < FROZEN_STEP_MS + 2_000, `${paused.ms} ms: at the bound, not at wake`);
    assert.equal(paused.res.json().error, `the list of queues may be short: not confirmed for pi-jobs, pi-jobs@hosta (the pause may or may not have been made); paused: none on ${paths.valkeyUrl}. The kill switch did not reach every queue: a pause was sent that may or may not have been made. Other queues may exist and were not paused: pause the fleet again once Valkey answers`);
    assert.ok(!paused.res.json().error.includes("hostb"), "a queue nothing could name is not named");
    proxy.thaw();
    // Once Valkey answers, the next press: the scan names all three, and the answer is the flat success. Whether the first
    // pause landed at the thaw is not asserted: it was sent and not confirmed, and may or may not have been made.
    const again = (await c.both("fleet-pause", {})).confirm;
    assert.equal(again.status, 200, again.text);
    assert.equal(again.json().change.summary, "Paused the fleet");
    // Read through a client of the test's own, never `fleet.snapshot()`: a reader whose first read ran during a freeze
    // can stay unable to read a queue's schedulers after it (issue #986), while its kill switch works.
    assert.deepEqual(await Promise.all(queues.map((q) => q.isPaused())), [true, true, true]);
  } finally {
    proxy.thaw();
    await Promise.race([fleet.dispose(), sleep(3_000)]);
    proxy.close();
    await v.done();
  }
});

// Issue #1072, on a real Valkey: one that answers every reply 150 ms late, as a healthy and slow deployment does, then
// the same one stopped. #1035's two seconds gave up the queue list on the first (a preview on a reader that had read
// nothing: 2.0 s with no list, measured), and on the second were waited in full before the confirm's own bound, on
// every press. Here the slow one lists every queue, and the stopped one costs a preview its registry read once, then
// nothing; the tool, whose reader is new on each call, pays the registry read and the confirm's bound.
test("a fleet switch's preview on a slow Valkey lists every queue, and on a stopped one waits only for its own registry read, once, before the confirm's bound (#1072)", live, async () => {
  const v = await freshValkey();
  const hosts = ["hosta", "hostb", "hostc", "hostd"];
  const names = ["pi-jobs", ...hosts.map((h) => `pi-jobs@${h}`)];
  for (const name of names) await v.q(name);
  for (const h of hosts) {
    await v.redis.hset(`host:h:${h}`, "name", h, "routes", "true", "beatAt", String(Date.now()));
    await v.redis.sadd("host:live", h);
  }
  const proxy = await trippingProxy(URL13);
  const { paths } = deployment(proxy.url);
  const plan = () => ({ urls: [paths.valkeyUrl], disagreement: null, context: null });
  const ctxOf = (fleet) => ({ a: { fleet, paths, killSwitchPlanFn: plan, urlShown: (u) => u } });
  const queuesLine = `Queues: ${names.join(", ")}`;
  const readers = [];
  const reader = (seams = {}) => {
    const fleet = RM.createFleetReader(paths, { readOnly: true, ...seams });
    readers.push(fleet);
    return fleet;
  };
  try {
    proxy.slow(150);
    // A reader that has read nothing, as a console just started and every tool call have: the slowest preview there is.
    const slow = reader();
    const pause = await clocked(actionNamed("fleet-pause").preview({}, ctxOf(slow)));
    assert.ok(pause.res.summary.includes(queuesLine), `${pause.ms} ms: ${JSON.stringify(pause.res.summary)}`);
    assert.ok(pause.ms < PAUSE_SNAPSHOT_TIMEOUT_MS, `${pause.ms} ms`);
    assert.ok(!pause.res.summary.includes(SWITCH_SILENT_LINE));
    const resume = await actionNamed("fleet-resume").preview({}, ctxOf(slow));
    assert.equal(resume.count, 0, JSON.stringify(resume.summary));
    // Through the tool, whose reader is new on each call: its dialog names every queue too.
    const dialogs = [];
    const tool = { paths, env: {}, grantsEnv: {}, granted: true, audit: { append() {} }, actor: { name: "ops", role: "operator", session: null }, readModel: { ...RM, killSwitchPlan: plan } };
    const person = { hasUI: true, ui: { confirm: async (_title, message) => (dialogs.push(message), true) } };
    assert.equal((await executeToolAction("dispatch_pause", {}, person, tool)).applied, true);
    assert.ok(dialogs[0].includes(queuesLine), dialogs[0]);
    assert.deepEqual(await Promise.all(names.map(async (n) => (await v.redis.hget(`bull:${n}:meta`, "paused")) === "1")), names.map(() => true), "the tool paused every queue");
    // Stopped. The registry read's own bound (two seconds) is all a preview pays, and only until the reader knows.
    proxy.slow(0);
    const fleet = reader({ parseConnectionFn: boundedHere, switchStepTimeoutMs: FROZEN_STEP_MS });
    assert.ok(Array.isArray((await fleet.snapshot({ switchQueues: true })).queueCounts), "it read the fleet while Valkey answered");
    proxy.freeze();
    const first = await clocked(actionNamed("fleet-pause").preview({}, ctxOf(fleet)));
    assert.ok(first.res.summary.includes(SWITCH_SILENT_LINE), JSON.stringify(first.res.summary));
    assert.ok(first.ms >= 1_900 && first.ms < 3_000, `the registry read's bound, not the preview's: ${first.ms} ms`);
    assert.equal(fleet.knownSilent(), true);
    const known = await clocked(actionNamed("fleet-pause").preview({}, ctxOf(fleet)));
    assert.ok(known.res.summary.includes(SWITCH_SILENT_LINE) && known.ms < 200, `${known.ms} ms`);
    const knownResume = await clocked(actionNamed("fleet-resume").preview({}, ctxOf(fleet)));
    assert.ok(knownResume.res.summary.includes(SWITCH_SILENT_LINE) && knownResume.ms < 200, `the resume's ten seconds are not waited either: ${knownResume.ms} ms`);
    const confirmed = await clocked(actionNamed("fleet-pause").apply({ payload: {} }, ctxOf(fleet)));
    assert.ok(confirmed.ms < FROZEN_STEP_MS + 1_000, `the confirm's one bound: ${confirmed.ms} ms`);
    // The tool's reader is new, so it never already knows: its registry read and the confirm's bound, as before.
    const viaTool = { ...tool, readModel: { ...RM, killSwitchPlan: plan, createFleetReader: (p, o) => RM.createFleetReader(p, { ...o, parseConnectionFn: boundedHere, switchStepTimeoutMs: FROZEN_STEP_MS }) } };
    const headless = await clocked(executeToolAction("dispatch_pause", {}, { hasUI: false }, viaTool).catch((err) => err));
    assert.ok(headless.ms >= 1_900 && headless.ms < 2_000 + FROZEN_STEP_MS + 1_500, `${headless.ms} ms`);
  } finally {
    proxy.thaw();
    for (const fleet of readers) await Promise.race([fleet.dispose(), sleep(3_000)]);
    proxy.close();
    await v.done();
  }
});

test("a part-way fleet pause over a set that may be short keeps both leading clauses in its audit row, which the log cuts at 200 code points, with a realistic or a long Valkey address (#964)", async () => {
  for (const url of ["redis://127.0.0.1:6483/8", `redis://${"valkey-".repeat(12)}primary.example.internal:6379/0`]) {
    const { paths } = deployment(url);
    // The real reader over fakes that dial nothing: the registry's SMEMBERS rejects, a registry-named host queue and this
    // host's own make three, and a pause is sent and never answered.
    const make = quietQueue();
    const fleet = RM.createFleetReader(paths, {
      makeQueueFn: (conn, opts) => ({ ...make(conn, opts), pause: () => new Promise(() => {}), resume: () => new Promise(() => {}) }),
      parseConnectionFn: () => ({}),
      redisFn: () => keyedRedis({}, { registryDown: () => true }),
      discoverHostQueuesFn: async () => ["pi-jobs@hostb"],
      ownQueueNamesFn: () => ["pi-jobs@hosta"],
      readOnly: true,
      switchStepTimeoutMs: 80,
      closeTimeoutMs: 30,
    });
    try {
      const c = await start({ paths, a: { fleet, pauseSnapshotTimeoutMs: 300, killSwitchPlanFn: () => ({ urls: [paths.valkeyUrl], disagreement: null, context: null }) } });
      const res = (await c.both("fleet-pause", {})).confirm;
      assert.equal(res.status, 409, res.text);
      const said = res.json().error;
      assert.equal(said, `the list of queues may be short: not confirmed for pi-jobs, pi-jobs@hosta, pi-jobs@hostb (the pause may or may not have been made); paused: none on ${url}. The kill switch did not reach every queue: a pause was sent that may or may not have been made. Other queues may exist and were not paused: pause the fleet again once Valkey answers`);
      assert.ok([...said].length > 200, "the sentence is longer than the row keeps");
      const row = c.audit.rows.at(-1);
      assert.deepEqual([row.outcome, row.reason], ["failed", [...said].slice(0, 200).join("")]);
      assert.ok(row.reason.includes("may or may not") && row.reason.includes("may be short"), row.reason);
    } finally {
      await fleet.dispose();
    }
  }
});

// Issues #964 and #1014 together: a part-way pause over a set that may be short where Valkey also answered a queue's pause
// with an error after its script paused it. Each fact leads, so the row keeps them all whatever the Valkey's address.
test("a part-way fleet pause over a set that may be short with a queue Valkey answered with an error keeps every leading clause in its audit row and on its bar, with a realistic or a long Valkey address (#964, #1014)", async () => {
  const inScript = () => Object.assign(new Error("WRONGTYPE Operation against a key holding the wrong kind of value script: b4514f4b39660691beec2ab3023b9b46b093b439, on @user_script:57."), { name: "ReplyError" });
  for (const url of ["redis://127.0.0.1:6483/8", `redis://${"valkey-".repeat(12)}primary.example.internal:6379/0`]) {
    const { paths } = deployment(url);
    // The real reader over fakes that dial nothing: the registry's SMEMBERS rejects; the shared queue's pause is sent and
    // never answered, this host's own is answered with an error after its script paused it (it reads paused), and the
    // queue the scan names takes its pause.
    const make = quietQueue();
    const fleet = RM.createFleetReader(paths, {
      makeQueueFn: (conn, opts) => {
        const q = make(conn, opts);
        if (opts?.name === "pi-jobs@hosta") return { ...q, pause: async () => { throw inScript(); }, isPaused: async () => true };
        if (opts?.name === "pi-jobs@hostb") return { ...q, pause: async () => {} };
        return { ...q, pause: () => new Promise(() => {}), resume: () => new Promise(() => {}) };
      },
      parseConnectionFn: () => ({}),
      redisFn: () => keyedRedis({}, { registryDown: () => true }),
      discoverHostQueuesFn: async () => ["pi-jobs@hostb"],
      ownQueueNamesFn: () => ["pi-jobs@hosta"],
      readOnly: true,
      switchStepTimeoutMs: 80,
      closeTimeoutMs: 30,
    });
    try {
      const c = await start({ paths, a: { fleet, pauseSnapshotTimeoutMs: 300, killSwitchPlanFn: () => ({ urls: [paths.valkeyUrl], disagreement: null, context: null }) } });
      const res = (await c.both("fleet-pause", {})).confirm;
      assert.equal(res.status, 409, res.text);
      const said = res.json().error;
      assert.equal(said, `the list of queues may be short: not confirmed for pi-jobs (the pause may or may not have been made); answered with an error for pi-jobs@hosta (reads paused now); confirmed paused: pi-jobs@hostb on ${url}. The kill switch did not reach every queue: a pause was sent that may or may not have been made, and Valkey answered a pause with an error. Other queues may exist and were not paused: pause the fleet again once Valkey answers. Valkey answers the pause of pi-jobs@hosta with WRONGTYPE: a key of that queue holds another kind of value. Trying again does not change that: remove or repair that key, then pause that queue`);
      // The bar shows the whole sentence, and offers Look again over a switch that may have changed part of the fleet.
      assert.ok(res.json().html.includes("Valkey answered a pause with an error") && res.json().html.includes("may be short"), res.json().html);
      assert.ok([...said].length > 200, "the sentence is longer than the row keeps");
      const row = c.audit.rows.at(-1);
      assert.deepEqual([row.outcome, row.reason], ["failed", [...said].slice(0, 200).join("")]);
      // Issue #1064: the row keeps the lists themselves, each queue with what is known of it, after the one clause no
      // list can say (the list may be short); the Valkey's address comes after them, however long it is.
      assert.ok(row.reason.startsWith("the list of queues may be short: not confirmed for pi-jobs (the pause may or may not have been made); answered with an error for pi-jobs@hosta (reads paused now); confirmed paused: pi-jobs@hostb on "), row.reason);
    } finally {
      await fleet.dispose();
    }
  }
});

// Issue #1014, a list that is not short: the error clause leads the sentence, before the Valkey's address, so a long one
// does not push it out of the row the log cuts at 200 code points.
test("a part-way fleet pause with a queue Valkey answered with an error, over a whole list, says so first, so its audit row keeps it with a realistic or a long Valkey address (#1014)", async () => {
  const inScript = () => Object.assign(new Error("WRONGTYPE Operation against a key holding the wrong kind of value script: b4514f4b39660691beec2ab3023b9b46b093b439, on @user_script:57."), { name: "ReplyError" });
  for (const url of ["redis://127.0.0.1:6483/8", `redis://${"valkey-".repeat(12)}primary.example.internal:6379/0`]) {
    const { paths } = deployment(url);
    // The real reader over fakes that dial nothing, the registry and the scan read whole: the shared queue takes its
    // pause, and the host queue the scan names is answered with an error after its script paused it.
    const make = quietQueue();
    const fleet = RM.createFleetReader(paths, {
      makeQueueFn: (conn, opts) => {
        const q = make(conn, opts);
        return opts?.name === "pi-jobs@hostb" ? { ...q, pause: async () => { throw inScript(); }, isPaused: async () => true } : { ...q, pause: async () => {} };
      },
      parseConnectionFn: () => ({}),
      redisFn: () => keyedRedis({}),
      discoverHostQueuesFn: async () => ["pi-jobs@hostb"],
      readOnly: true,
      switchStepTimeoutMs: 80,
      closeTimeoutMs: 30,
    });
    try {
      const c = await start({ paths, a: { fleet, pauseSnapshotTimeoutMs: 300, killSwitchPlanFn: () => ({ urls: [paths.valkeyUrl], disagreement: null, context: null }) } });
      const res = (await c.both("fleet-pause", {})).confirm;
      assert.equal(res.status, 409, res.text);
      const said = res.json().error;
      assert.equal(said, `answered with an error for pi-jobs@hostb (reads paused now); confirmed paused: pi-jobs on ${url}. The kill switch did not reach every queue: Valkey answered a pause with an error. Valkey answers the pause of pi-jobs@hostb with WRONGTYPE: a key of that queue holds another kind of value. Trying again does not change that: remove or repair that key, then pause that queue`);
      // Issue #1064: what to do is the reply's code's class's. "Look at the fleet and try again" stood here, over a key
      // of another type, which answers the same on every press.
      assert.ok(!said.includes("try again"), said);
      const row = c.audit.rows.at(-1);
      assert.deepEqual([row.outcome, row.reason], ["failed", [...said].slice(0, 200).join("")]);
      // Issue #1064: the row leads with the queues, whatever the Valkey's address: which was answered with an error and
      // what it reads, and which are confirmed paused. A long address took both out of the row.
      assert.ok(row.reason.startsWith("answered with an error for pi-jobs@hostb (reads paused now); confirmed paused: pi-jobs on "), row.reason);
      if (url.length > 100) assert.ok([...said].length > 200, "the sentence is longer than the row keeps");
    } finally {
      await fleet.dispose();
    }
  }
});

// Issue #1041: a queue whose pause Valkey answered with an error, and whose read back it answered with an error too (its
// meta key of another type), was said only "not confirmed", without the error clause. It is said as answered with an
// error and possibly partly applied, the clause leading, so the row keeps it whatever the Valkey's address.
test("a part-way fleet pause whose read back Valkey answered with an error too says it was answered with an error and may have partly applied, never only not confirmed, with a realistic or a long Valkey address (#1041)", async () => {
  const reply = (message) => Object.assign(new Error(message), { name: "ReplyError" });
  const wrongType = "WRONGTYPE Operation against a key holding the wrong kind of value";
  for (const url of ["redis://127.0.0.1:6483/8", `redis://${"valkey-".repeat(12)}primary.example.internal:6379/0`]) {
    const { paths } = deployment(url);
    const make = quietQueue();
    const fleet = RM.createFleetReader(paths, {
      makeQueueFn: (conn, opts) => {
        const q = make(conn, opts);
        return opts?.name === "pi-jobs@hostb" ? { ...q, pause: async () => { throw reply(`${wrongType} script: b4514f4b39660691beec2ab3023b9b46b093b439, on @user_script:30.`); }, isPaused: async () => { throw reply(wrongType); } } : { ...q, pause: async () => {} };
      },
      parseConnectionFn: () => ({}),
      redisFn: () => keyedRedis({}),
      discoverHostQueuesFn: async () => ["pi-jobs@hostb"],
      readOnly: true,
      switchStepTimeoutMs: 80,
      closeTimeoutMs: 30,
    });
    try {
      const c = await start({ paths, a: { fleet, pauseSnapshotTimeoutMs: 300, killSwitchPlanFn: () => ({ urls: [paths.valkeyUrl], disagreement: null, context: null }) } });
      const res = (await c.both("fleet-pause", {})).confirm;
      assert.equal(res.status, 409, res.text);
      const said = res.json().error;
      assert.equal(said, `answered with an error for pi-jobs@hostb (its state could not be read, so it may have partly applied); confirmed paused: pi-jobs on ${url}. The kill switch did not reach every queue: Valkey answered a pause with an error. Valkey answers the pause of pi-jobs@hostb with WRONGTYPE: a key of that queue holds another kind of value. Trying again does not change that: remove or repair that key, then pause that queue`);
      assert.ok(!said.includes("not confirmed"), "a read back Valkey answered is not a lost answer");
      assert.ok(res.json().html.includes("may have been done"), res.json().html);
      const row = c.audit.rows.at(-1);
      assert.deepEqual([row.outcome, row.reason], ["failed", [...said].slice(0, 200).join("")]);
      assert.ok(row.reason.startsWith("answered with an error for pi-jobs@hostb (its state could not be read, so it may have partly applied); confirmed paused: pi-jobs on "), row.reason);
    } finally {
      await fleet.dispose();
    }
  }
});

test("this host's own queue that does not exist yet: a fleet preview and a resume write nothing for it, one queue's preview says so, and the fleet pause reaches it (#964)", live, async () => {
  const v = await freshValkey();
  const { paths } = deployment(URL13);
  const fleet = RM.createFleetReader(paths, { readOnly: true, ownQueueNamesFn: () => ["pi-jobs@hostq"] });
  try {
    await v.q("pi-jobs");
    const c = await start({ paths, a: { fleet, killSwitchPlanFn: () => ({ urls: [paths.valkeyUrl], disagreement: null, context: null }) } });
    // A resume: a queue that does not exist has nothing to resume, and one built to resume it writes its meta key.
    assert.equal((await c.both("fleet-resume", {})).confirm.status, 200);
    assert.equal(await v.redis.exists("bull:pi-jobs@hostq:meta"), 0, "the resume wrote nothing for it");
    // One queue's preview: this host's worker drains it once it starts, so it is not "not a queue this deployment drains".
    assert.equal((await c.act("queue-pause", { queue: "pi-jobs@hostq" })).json().error, "pi-jobs@hostq does not exist yet (this host's worker creates it when it starts); pause the fleet to reach it, and nothing was changed");
    assert.equal((await c.act("queue-resume", { queue: "pi-jobs@hostq" })).json().error, "pi-jobs@hostq does not exist yet (this host's worker creates it when it starts); there is nothing to resume, and nothing was changed");
    assert.match((await c.act("queue-pause", { queue: "pi-jobs@ghost" })).json().error, /^"pi-jobs@ghost" is not a queue this deployment drains/);
    const preview = await c.act("fleet-pause", {});
    assert.equal(preview.status, 200, preview.text);
    assert.ok(preview.json().summary.includes("Queues: pi-jobs, pi-jobs@hostq"), preview.text);
    assert.ok(preview.json().summary.includes("Not read, so not in these counts: pi-jobs@hostq, this host's own queue, which the look for queues did not find"), preview.text);
    // A BullMQ queue built to read it would have written its meta key, which every later scan lists as a queue.
    assert.equal(await v.redis.exists("bull:pi-jobs@hostq:meta"), 0, "the preview wrote nothing");
    assert.equal((await c.confirm("fleet-pause", preview.json().ticket)).status, 200);
    assert.equal(await v.redis.hget("bull:pi-jobs@hostq:meta", "paused"), "1", "the switch itself reaches it");
  } finally {
    await fleet.dispose();
    await v.done();
  }
});

test("a fleet switch preview says when this host's queue is left out, as the CLI does: an unreadable .env (#964)", async () => {
  const { dir, paths } = deployment();
  writeFileSync(join(dir, ".env"), "PI_WORKER_NAME=hosta\n");
  chmodSync(join(dir, ".env"), 0o000);
  try {
    const fleet = { snapshot: async () => ({ queueCounts: [{ queue: "pi-jobs", paused: true, counts: {} }], held: { rows: [] } }) };
    const c = await start({ paths, a: { fleet, killSwitchPlanFn: () => ({ urls: ["redis://h/0"], disagreement: null }), ownQueueProblemFn: () => RM.deploymentOwnQueue({ dir }).problem } });
    const line = "This host's queue is not added: the deployment's .env could not be read (EACCES), so PI_WORKER_NAME cannot be told";
    for (const name of ["fleet-pause", "fleet-resume"]) assert.ok((await c.act(name, {})).json().summary.includes(line), name);
    chmodSync(join(dir, ".env"), 0o600);
    assert.ok(!(await c.act("fleet-pause", {})).json().summary.some((l) => l.startsWith("This host's queue")), "none where its name was read");
  } finally {
    chmodSync(join(dir, ".env"), 0o600);
  }
});

test("previews and a steer confirm on a Valkey that stops answering: a failed-job preview and a steer preview answer within their bound, and a message that was sent says may or may not and arrives at wake (#842)", live, async () => {
  const v = await freshValkey();
  const proxy = await freezingProxy(URL13);
  const { Worker } = await import("bullmq");
  let release;
  const held = new Promise((r) => (release = r));
  let worker = null;
  const clients = [];
  try {
    const { paths } = deployment(proxy.url);
    const shared = await makeFailed(v, "pi-jobs", [{ id: "gh-f1", data: { kind: "github", repo: "o/r" } }]);
    await shared.add("github", { kind: "github", repo: "o/r", steer: true, target: { type: "issue", number: 4 } }, { jobId: "gh-st1" });
    worker = new Worker("pi-jobs", () => held, { connection: parseConnection(URL13) });
    await until(async () => (await (await shared.getJob("gh-st1"))?.getState()) === "active");
    await registerLive({ redis: v.redis, runId: "gh-st1", host: "h1" });
    // The confirm's client, connected before Valkey stops answering, as a console's is on a Valkey that then freezes.
    const connected = async (url, options) => {
      const client = makeRedisClient(url, { ...options, commandTimeoutMs: FROZEN_BOUND_MS });
      client.on("error", () => {});
      clients.push(client);
      await client.ping();
      return client;
    };
    let steerClient = null;
    const rm = {
      ...RM,
      planFailedBulk: (args) => RM.planFailedBulk({ ...args, planTimeoutMs: FROZEN_STEP_MS }),
      planSteer: (args) => RM.planSteer({ ...args, planTimeoutMs: FROZEN_STEP_MS }),
      // Its socket is left open until the thaw: a stopped Valkey still holds what was written to a socket its client
      // then closed, and reads it when it wakes, while this proxy drops what it held for one.
      enqueueSteer: (plan, opts) => RM.enqueueSteer(plan, { ...opts, redisFn: () => ({ on() {}, eval: (...args) => steerClient.eval(...args), disconnect() {} }) }),
    };
    const c = await start({ paths, a: { rm } });
    // On a Valkey that answers, both previews are what they were.
    assert.equal((await c.act("retry-failed", { jobId: "gh-f1", queue: "pi-jobs" })).status, 200);
    const steer = await c.act("steer", { jobId: "gh-st1", text: STEER_TEXT });
    assert.equal(steer.status, 200, steer.text);
    steerClient = await connected(paths.valkeyUrl, { disconnectTimeoutMs: 0 });

    proxy.freeze();
    const failed = await clocked(c.act("retry-failed", { jobId: "gh-f1", queue: "pi-jobs" }));
    assert.deepEqual([failed.res.status, failed.res.json().error], [503, "the failed jobs could not be read (is Valkey reachable?); nothing was changed"]);
    const preview = await clocked(c.act("steer", { jobId: "gh-st1", text: STEER_TEXT }));
    // Valkey's refusal, as the failed job's preview answers the same condition (issue #965): 503, with Try again.
    assert.deepEqual([preview.res.status, preview.res.json().error], [503, `Nothing was sent: the job or its inbox did not answer within ${FROZEN_STEP_MS / 1000} seconds`]);
    assert.match(preview.res.json().html, /data-again>Try again</);
    for (const { ms } of [failed, preview]) assert.ok(ms < FROZEN_STEP_MS + 2_000, `${ms} ms: at the bound, not at wake`);
    // The confirm of the preview made before the freeze: its push reaches the socket and is not answered.
    const sent = await clocked(c.confirm("steer", steer.json().ticket));
    assert.equal(sent.res.status, 409, sent.res.text);
    assert.ok(sent.ms < FROZEN_BOUND_MS + 2_000, `${sent.ms} ms`);
    const id = steer.json().summary[0].match(/message ([0-9a-f]{32})/)[1];
    assert.equal(sent.res.json().error, `message ${id} may or may not have been sent: Valkey took it and did not answer within the bound; the run's inbox shows it once Valkey answers (job gh-st1)`);
    assert.ok(sent.res.json().html.includes("The change did not finish") && !/nothing was changed/i.test(sent.res.json().html));
    assert.deepEqual((await readInbox({ redis: v.redis, runId: "gh-st1" })).entries, [], "nothing has reached Valkey yet");
    proxy.thaw();
    await until(async () => (await readInbox({ redis: v.redis, runId: "gh-st1" })).entries.length === 1);
    assert.equal((await readInbox({ redis: v.redis, runId: "gh-st1" })).entries[0].id, id, "the message the console gave up on arrived: may or may not, never 'nothing was sent'");
    assert.ok(!seen.audit.some((row) => row.includes("steer-canary")), "and its text is in no audit row");
  } finally {
    proxy.thaw();
    release();
    await worker?.close().catch(() => {});
    for (const client of clients) client.disconnect();
    proxy.close();
    await v.done();
  }
});

test("a stop during a bulk retry on a Valkey that answers cuts nothing: every job is retried and audited before the stop goes on (#842)", live, async () => {
  const v = await freshValkey();
  try {
    const ids = Array.from({ length: 60 }, (_, i) => `gh-r${String(i).padStart(2, "0")}`);
    const shared = await makeFailed(v, "pi-jobs", ids.map((id) => ({ id, data: { kind: "github", repo: "o/r" } })));
    const { paths } = deployment(URL13);
    const writes = makeWritesInFlight();
    const c = await start({ paths, writes, a: { fleet: { supersededOf: async () => new Map() } } });
    const p = (await c.act("retry-all-failed", {})).json();
    assert.equal(p.targets.length, 60);
    const pending = c.confirm("retry-all-failed", p.ticket);
    // The stop arrives while the confirm is on its way through the list, and waits for it as `serve`'s stop does.
    await until(async () => writes.size() === 1);
    await writes.idle();
    assert.equal(writes.abandon(), 0, "nothing was left to cut");
    assert.deepEqual(await shared.getJobCounts("failed", "waiting"), { failed: 0, waiting: 60, paused: 0 }, "every job was retried by the time the stop went on");
    const rows = c.audit.rows.filter((r) => r.kind === "failed-retry-all");
    assert.deepEqual([rows.filter((r) => r.action === "write").length, rows.filter((r) => r.action === "write-applied").length, rows.filter((r) => r.outcome !== "ok").length], [60, 60, 0], "an ok row and a receipt per job, and no other");
    const res = await pending;
    assert.deepEqual([res.status, res.json().done], [200, 60]);
  } finally {
    await v.done();
  }
});

test("rerun on Valkey: the preview shows the reserve; the confirm queues the rebuilt job; the semantic window answers 409", live, async () => {
  const v = await freshValkey();
  try {
    const { paths } = deployment(URL13);
    // A forge re-run takes WHAT RUNS from the trigger as the file says now (job-actions' planRerun), so the trigger that
    // matched must still be there and still run this flow; its cap is the re-run's.
    writeFileSync(paths.triggersPath, JSON.stringify({ triggers: [{ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix", maxCostUsd: "1.25" } }] }));
    const shared = await v.q("pi-jobs");
    const original = { repo: "org/repo", target: { type: "issue", number: 7, title: "T", body: "B" }, flow: "fix", maxCostUsd: "9", trigger: { event: "issues", action: "labeled", deliveryId: "orig-1", sender: { id: 9 }, matched: { index: 0, type: "label", label: "pi" } } };
    const { jobId } = await enqueueForgeJob(shared, "github", original);
    writeRecord(paths.logsDir, { jobId, kind: "github", target: "org/repo#7", outcome: "failed", reason: "exit-1" });
    const c = await start({ paths });
    const p = (await c.act("rerun", { jobId })).json();
    assert.equal(p.reserve.dollarsMicros, 1_250_000);
    assert.match(p.html, /<p class="confirm__note">It holds 1 job slot and \$1\.25 \(the per-job cap\)/);
    assert.match(p.html, /It runs as its trigger says now: flow fix; model the deployment&#39;s default; per-job cap \$1\.25/, "the run fields the plan took from the trigger, not the retained job's $9");
    const swallowed = await c.confirm("rerun", p.ticket);
    assert.equal(swallowed.status, 409);
    assert.match(swallowed.json().error, /semantic window/);
    await shared.removeDeduplicationKey("org/repo#7:fix");
    const p2 = (await c.act("rerun", { jobId })).json();
    const ok = await c.confirm("rerun", p2.ticket);
    assert.equal(ok.status, 200, ok.text);
    const queued = await shared.getJob(ok.json().jobId);
    assert.equal(queued.data.flow, "fix");
    assert.match(queued.data.trigger.deliveryId, /^console-[0-9a-f]{16}$/);
    // Issue #1309 part 4: the worker drops a waiting job whose item closed after it was asked for, a re-run like any other:
    // its queue time is the person's confirm, never the first run's.
    const { itemClosedExempt } = await import("../../worker/src/item-closed.mjs");
    assert.equal(itemClosedExempt(queued.data), null);
    assert.ok(queued.timestamp >= (await shared.getJob(jobId)).timestamp);
    const row = lastWrite(c);
    assert.deepEqual([row.kind, row.target, row.reserve, row.outcome], ["run-rerun", jobId, 1_250_000, "ok"]);
  } finally {
    await v.done();
  }
});

test("parked-answer on Valkey: the queued job is the plan's, by the session's token name; the row holds the answer's sha256, never its text", live, async () => {
  const v = await freshValkey();
  try {
    const { paths } = deployment(URL13);
    writeFileSync(paths.triggersPath, JSON.stringify({ triggers: [{ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix", resume: true, awaitInput: true } }, { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix", resume: true, awaitInput: true, maxCostUsd: "1.25" } }] }));
    const shared = await v.q("pi-jobs");
    const parked = { repo: "org/repo", target: { type: "issue", number: 7, title: "Flaky", body: "B" }, flow: "fix", resume: true, awaitInput: true, trigger: { event: "issues", action: "labeled", deliveryId: "p-1", sender: { id: 5 }, matched: { index: 0, type: "label", label: "pi" } } };
    const { jobId } = await enqueueForgeJob(shared, "github", parked);
    await shared.removeDeduplicationKey("org/repo#7:fix");
    writeRecord(paths.logsDir, { jobId, kind: "github", target: "org/repo#7", outcome: "completed", reason: "awaiting-input", endedAt: new Date(T0 - 3_600_000).toISOString() });
    const c = await start({ paths });
    // A body naming its own author is refused by name (issue #737): `by` is the session's, never the body's.
    const claimed = await c.act("parked-answer", { jobId, text: `${ANSWER}\n<b>bold</b>`, by: "mallory" });
    assert.equal(claimed.status, 400);
    assert.equal(claimed.json().error, "parked-answer takes jobId, text, decision, choice, draftRunId, draftDigest only; by is not one of them, so nothing was changed");
    const p = await c.act("parked-answer", { jobId, text: `${ANSWER}\n<b>bold</b>` });
    assert.equal(p.status, 200, p.text);
    const pj = p.json();
    assert.equal(pj.reserve.dollarsMicros, 1_250_000, "a paid action shows its reserve");
    assert.ok(pj.html.includes("<span class=\"d-ctx\">&lt;b&gt;bold&lt;/b&gt;</span>"), "the answer is shown escaped, one line per line");
    assert.equal(pj.afterDigest, sha256(`${ANSWER}\n<b>bold</b>`));
    // A plan built the same way BEFORE the answer is queued (once it is, the planner refuses: issue #647, being answered).
    const again = await RM.planParkedAnswer({ url: URL13, logsDir: paths.logsDir, jobId, text: `${ANSWER}\n<b>bold</b>`, by: "alice", triggersPath: paths.triggersPath, runsFn: async () => [] });
    const res = await c.confirm("parked-answer", pj.ticket);
    assert.equal(res.status, 200, res.text);
    const [queuedId] = res.json().jobIds;
    assert.equal(queuedId, forgeDeliveryJobId("github", (await shared.getJob(queuedId)).data.trigger.deliveryId));
    const job = (await shared.getJob(queuedId)).data;
    assert.deepEqual(job.console, { by: "alice" }, "by is the session's token name, whatever the body said");
    assert.equal(job.trigger.comment.body, `${ANSWER}\n<b>bold</b>`);
    // The queued job is the plan's: a plan built the same way differs only in its fresh delivery id.
    // `kind` is the producer's (enqueueForgeJob stamps it on the queued data), not the plan's.
    const strip = ({ kind: _k, ...d }) => ({ ...d, trigger: { ...d.trigger, deliveryId: null } });
    assert.deepEqual(strip(job), strip(again.plan.job));
    // And now that the answer is queued, a second one is refused by name, before any job is built (issue #647).
    const third = await RM.planParkedAnswer({ url: URL13, logsDir: paths.logsDir, jobId, text: "again", by: "alice", triggersPath: paths.triggersPath, runsFn: async () => [] });
    assert.equal(third.refusal, `${jobId} is being answered: ${queuedId} is queued or running on org/repo#7`);
    const row = lastWrite(c);
    assert.deepEqual([row.kind, row.target, row.afterDigest, row.reserve], ["parked-answer", jobId, sha256(`${ANSWER}\n<b>bold</b>`), 1_250_000]);
  } finally {
    await v.done();
  }
});

// Issue #1165: a resume-mode choice question is answered through its parked run with one of the keys its record lists
// now; the reply the resumed conversation reads is the key and its label. Text, or a key it does not list, is refused.
test("issue #1165: parked-answer on a resume-mode choice question queues `Chosen: <key> (<label>)`, or the person's own words as they are, and refuses an unlisted key", live, async () => {
  const v = await freshValkey();
  try {
    const { paths } = deployment(URL13);
    writeFileSync(paths.triggersPath, JSON.stringify({ triggers: [{ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix", resume: true, awaitInput: true } }, { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix", resume: true, awaitInput: true, maxCostUsd: "1.25" } }] }));
    const shared = await v.q("pi-jobs");
    const parked = { repo: "org/repo", target: { type: "issue", number: 7, title: "Flaky", body: "B" }, flow: "fix", resume: true, awaitInput: true, trigger: { event: "issues", action: "labeled", deliveryId: "p-1", sender: { id: 5 }, matched: { index: 0, type: "label", label: "pi" } } };
    const { jobId } = await enqueueForgeJob(shared, "github", parked);
    await shared.removeDeduplicationKey("org/repo#7:fix");
    const { makeQuestionStore } = await import("@edgehero/pi-dispatch/question-record");
    const published = await makeQuestionStore({ redis: v.redis, now: () => T0 - 3_600_000 }).publish({ kind: "github", repo: "org/repo", target: { type: "issue", number: 7 }, flow: "fix", key: "triage", cue: "decision", options: "choice", choices: [{ key: "fix", label: "Fix <it> now" }, { key: "skip", label: "Leave it" }], mode: "resume", runId: jobId, at: T0 - 3_600_000, sessionKey: "s-1", host: "build3" });
    assert.equal(published.ok, true, JSON.stringify(published));
    writeRecord(paths.logsDir, { jobId, kind: "github", target: "org/repo#7", outcome: "completed", reason: "awaiting-input", endedAt: new Date(T0 - 3_600_000).toISOString(), question: { id: published.record.id, generation: 1, role: "ask", mode: "resume", cue: "decision" } });
    const c = await start({ paths });
    // Issue #1357: Something else, the task page's own: a reply on the issue that names no choice resumes the run just so.
    const own = (await c.act("parked-answer", { jobId, text: "fix it, <and> test it" })).json();
    assert.deepEqual([own.summary[0], own.html.includes("fix it, &lt;and&gt; test it"), own.afterDigest], ["Answer repo#7", true, sha256("fix it, <and> test it")]);
    assert.match((await c.act("parked-answer", { jobId, text: " " })).json().error, /the answer is empty/);
    assert.match((await c.act("parked-answer", { jobId, choice: "later" })).json().error, /question does not offer that choice/);
    assert.match((await c.act("parked-answer", { jobId, choice: "fix", text: "and more" })).json().error, /a choice is answered alone/);
    const p = await c.act("parked-answer", { jobId, choice: "fix" });
    assert.equal(p.status, 200, p.text);
    const pj = p.json();
    assert.ok(pj.html.includes("Chosen: fix (Fix &lt;it&gt; now)"), "the reply is shown escaped");
    assert.equal(pj.afterDigest, sha256("Chosen: fix (Fix <it> now)"));
    const res = await c.confirm("parked-answer", pj.ticket);
    assert.equal(res.status, 200, res.text);
    const [queuedId] = res.json().jobIds;
    const job = (await shared.getJob(queuedId)).data;
    assert.equal(job.trigger.comment.body, "Chosen: fix (Fix <it> now)");
    assert.equal(job.parkedReply, true, "it resumes the parked transcript as a forge reply would");
  } finally {
    await v.done();
  }
});

test("steer and steer-withdraw refuse by the planner's own words before any ticket: a bad mode, an empty or oversize message, a bad message id; a viewer is refused 403", async () => {
  const { paths } = deployment();
  const c = await start({ paths });
  const bad = await c.act("steer", { jobId: "gh-1", text: "x", mode: "later" });
  assert.equal(bad.status, 400);
  assert.match(bad.json().error, /mode must be steer or followUp; nothing was changed/);
  const empty = await c.act("steer", { jobId: "gh-1", text: " \u0007 " });
  assert.equal(empty.status, 400);
  assert.match(empty.json().error, /the message is empty/);
  const big = await c.act("steer", { jobId: "gh-1", text: "x".repeat(8193) });
  assert.match(big.json().error, /above the 8192-byte limit; shorten it\. Nothing was sent/);
  assert.match((await c.act("steer-withdraw", { jobId: "gh-1", id: "nope" })).json().error, /id must be a message id/);
  for (const id of ["A".repeat(32), "a".repeat(31), "a".repeat(33), `x${"a".repeat(32)}`, `${"a".repeat(32)}\n`]) assert.equal((await c.act("steer-withdraw", { jobId: "gh-1", id })).status, 400, `the message id rule is exact: ${JSON.stringify(id)}`);
  const viewer = await c.cookieFor(VIEW_TOKEN);
  for (const name of ["steer", "steer-withdraw"]) {
    const v = await c.post(`/api/act/${name}/preview`, { jobId: "gh-1", text: STEER_TEXT, id: "a".repeat(32) }, { cookie: viewer });
    assert.equal(v.status, 403, `${name}: a viewer is refused`);
  }
  assert.equal(c.audit.rows.filter((r) => r.action === "write" && r.outcome === "ok").length, 0, "nothing was written");
});

test("a steer's and a withdrawal's preview that could not read Valkey answer 503 with Try again, as a failed job's does; the run's own refusals stay 400 (#965)", async () => {
  const { paths } = deployment();
  const boom = () => { throw new Error("connect ECONNREFUSED 127.0.0.1:1"); };
  const unread = { redisFn: boom, queueFn: boom, parseConnectionFn: () => ({}) };
  // The real planners over a registry with no hosts and one queue holding `job`; `inbox` answers each inbox read.
  const over = (job, inbox) => ({
    redisFn: () => ({ ...keyedRedis({}), exists: inbox, hget: inbox }),
    queueFn: (_c, { name }) => ({ name, getJob: async (id) => (job && id === job.id ? job : undefined), close: async () => {} }),
    parseConnectionFn: () => ({}),
  });
  const armed = { id: "gh-s", data: { steer: true }, getState: async () => "active" };
  // A queue entry with no id of its own names no run, so the inbox refuses the read before it is sent.
  const idless = { ...over(null, async () => assert.fail("no inbox read is sent")), queueFn: (_c, { name }) => ({ name, getJob: async () => ({ data: { steer: true }, getState: async () => "active" }), close: async () => {} }) };
  const timedOut = async () => { throw Object.assign(new Error("Command timed out"), { code: "ETIMEDOUT" }); };
  const id = "a".repeat(32);
  const cases = [
    ["steer", unread, 503, /^Nothing was sent: could not read the job or its inbox \(connect ECONNREFUSED/],
    ["steer", over(armed, timedOut), 503, /^Nothing was sent: the run's inbox could not be read \(Valkey said ETIMEDOUT\)$/],
    ["steer-withdraw", unread, 503, /^could not read the job or its inbox \(connect ECONNREFUSED/],
    ["steer-withdraw", over(armed, timedOut), 503, /^the run's inbox could not be read \(Valkey said ETIMEDOUT\); nothing was changed$/],
    ["steer", over({ ...armed, data: {} }, async () => 1), 400, /^Nothing was sent: it is not steer-armed/],
    ["steer", over(armed, async () => 0), 400, /^Nothing was sent: the run is not accepting messages/],
    ["steer", over(null, async () => 1), 400, /^Nothing was sent: no job in 1 queue; job gh-s$/],
    ["steer-withdraw", over(armed, async () => null), 400, /^no message a{32} in the inbox of gh-s$/],
    ["steer-withdraw", over(armed, async () => "delivered"), 400, /cannot be withdrawn/],
    // A state no release writes was read, not missed: trying again reads the same.
    ["steer-withdraw", over(armed, async () => "bogus"), 400, /^the run's inbox could not be read \(Valkey said bad-reply\)/],
    // A read the inbox refused before it was sent says its own reason, never Valkey's.
    ["steer", idless, 400, /^Nothing was sent: no run id$/],
    ["steer-withdraw", idless, 400, /^Nothing was changed: no run id$/],
  ];
  for (const [name, seams, status, error] of cases) {
    const rm = { ...RM, planSteer: (args) => RM.planSteer({ ...args, ...seams }), planSteerWithdraw: (args) => RM.planSteerWithdraw({ ...args, ...seams }) };
    const c = await start({ paths, a: { rm } });
    const out = await c.act(name, name === "steer" ? { jobId: "gh-s", text: "x" } : { jobId: "gh-s", id });
    assert.equal(out.status, status, `${name}: ${out.text}`);
    assert.match(out.json().error, error);
    assert.match(out.json().html, status === 503 ? /data-again>Try again</ : /data-close>Close</);
    assert.equal(out.json().ticket, undefined);
  }
});

test("steer on Valkey: the preview shows the text escaped, no new reserve and the sha256; the confirm pushes it as the session's message; only the digest is audited; withdraw says guaranteed or best effort", live, async () => {
  const v = await freshValkey();
  const { Worker } = await import("bullmq");
  let release;
  const held = new Promise((r) => (release = r));
  let worker = null;
  try {
    const { paths } = deployment(URL13);
    const shared = await v.q("pi-jobs");
    await shared.add("github", { kind: "github", repo: "o/r", steer: true, target: { type: "issue", number: 4 } }, { jobId: "gh-st1" });
    worker = new Worker("pi-jobs", () => held, { connection: parseConnection(URL13) });
    await until(async () => (await (await shared.getJob("gh-st1"))?.getState()) === "active");
    const c = await start({ paths });
    // Active and armed, but the relay has not opened the run: refused at the preview with the CLI's sentence.
    const shut = await c.act("steer", { jobId: "gh-st1", text: STEER_TEXT });
    assert.equal(shut.status, 400);
    assert.match(shut.json().error, /the run is not accepting messages/);
    await registerLive({ redis: v.redis, runId: "gh-st1", host: "h1" });
    const typed = `${STEER_TEXT}\n<b>bold</b>`;
    const claimed = await c.act("steer", { jobId: "gh-st1", text: typed, mode: "followUp", by: "mallory" });
    assert.equal(claimed.json().error, "steer takes jobId, mode, text only; by is not one of them, so nothing was changed", "the author is the session's, never the body's");
    const p = await c.act("steer", { jobId: "gh-st1", text: typed, mode: "followUp" });
    assert.equal(p.status, 200, p.text);
    const pj = p.json();
    assert.equal(pj.paid, true);
    assert.equal(pj.reserve, null, "no new reserve");
    assert.equal(pj.afterDigest, sha256(typed));
    assert.ok(pj.html.includes("&lt;b&gt;bold&lt;/b&gt;") && !pj.html.includes("<b>bold"), "the text is shown escaped");
    assert.match(pj.html, /spends from this run&#39;s existing reservation: no new reserve is taken/);
    assert.match(pj.html, /<p class="confirm__h"><svg class="ic" aria-hidden="true"><use href="#i-spend"><\/use><\/svg>Send a follow-up to running job gh-st1, as alice/, "the summary's first line is the bar's title, with the paid icon");
    assert.match(pj.html, /<li>The agent reads it once it would otherwise stop, and the run goes on from it\.<\/li>/);
    assert.match(pj.html, /<li>The audit log keeps the message&#39;s sha256, never its text\.<\/li>/);
    assert.match(pj.html, /<div class="diff diff--text"><div class="diff__b"><span class="d-ctx">stop and run the migrations first, steer-canary-2d9a<\/span><span class="d-ctx">&lt;b&gt;bold&lt;\/b&gt;<\/span><\/div><\/div>/, "the text, one line per element, escaped");
    const res = await c.confirm("steer", pj.ticket);
    assert.equal(res.status, 200, res.text);
    const rj = res.json();
    const change = { summary: "Sent a follow-up to running job gh-st1", by: "alice", auditSeq: lastWrite(c).seq, auditLast: null, count: 1, done: 1, undo: `Withdraw message ${rj.id} before the agent reads it`, inverse: { action: "steer-withdraw", body: { jobId: "gh-st1", id: rj.id } }, kind: "steer", at: T0 };
    assert.deepEqual(rj, { ok: true, jobId: "gh-st1", id: rj.id, mode: "followUp", state: "queued", action: "steer", kind: "steer", beforeDigest: null, afterDigest: sha256(typed), change }, "the answer's whole shape: ids and states, never the text");
    assert.match(rj.id, /^[0-9a-f]{32}$/);
    assert.deepEqual([pj.confirmLabel, pj.danger, pj.undo], ["Send follow-up", false, change.undo]);
    assert.ok(!JSON.stringify(c.sessions.flashes).includes("steer-canary"), "the banner names the message by its id, never its text");
    const stored = (await readInbox({ redis: v.redis, runId: "gh-st1" })).entries;
    assert.equal(stored.length, 1);
    assert.deepEqual([stored[0].id, stored[0].source, stored[0].author, stored[0].text, stored[0].mode], [rj.id, "console", { kind: "operator", by: "alice" }, typed, "followUp"], "by is the session's token name, whatever the body said");
    const row = lastWrite(c);
    assert.deepEqual([row.kind, row.target, row.afterDigest, row.reserve ?? null], ["steer", `gh-st1#${rj.id}`, sha256(typed), null], "the row names the job and the message id, never the text, and no reserve");
    assert.ok(!JSON.stringify(c.audit.rows).includes("steer-canary"), "the audit rows carry the digest, never the text");
    // Withdraw: queued is guaranteed.
    const w1 = await c.act("steer-withdraw", { jobId: "gh-st1", id: rj.id });
    assert.equal(w1.status, 200, w1.text);
    assert.match(w1.json().html, /It is queued: the worker has not written it into the run yet, so withdrawing it is guaranteed/);
    const done1 = await c.confirm("steer-withdraw", w1.json().ticket);
    assert.equal(done1.status, 200, done1.text);
    assert.deepEqual([done1.json().prior, done1.json().guaranteed], ["queued", true]);
    assert.match(done1.json().said, /\(guaranteed\)/);
    assert.deepEqual([lastWrite(c).kind, lastWrite(c).target, lastWrite(c).outcome], ["steer-withdraw", `gh-st1#${rj.id}`, "ok"]);
    // The default mode is steer, and its summary says when the agent reads it.
    const dflt = (await c.act("steer", { jobId: "gh-st1", text: "default mode" })).json();
    assert.match(dflt.html, /Send a steer to running job gh-st1, as alice \(message [0-9a-f]{32}, 12 bytes\)<\/p><ul class="confirm__list"><li>The agent reads it after its current tool calls, before its next model call\.<\/li>/);
    const dj = (await c.confirm("steer", dflt.ticket)).json();
    assert.equal(dj.mode, "steer");
    assert.equal((await readInbox({ redis: v.redis, runId: "gh-st1" })).entries.at(-1).mode, "steer");
    // A withdraw previewed queued whose message the relay writes before the confirm: the answer is the script's state.
    const wm = await c.act("steer-withdraw", { jobId: "gh-st1", id: dj.id });
    assert.match(wm.json().html, /It is queued/);
    await markState({ redis: v.redis, runId: "gh-st1", id: dj.id, from: ["queued"], to: "written" });
    const moved = (await c.confirm("steer-withdraw", wm.json().ticket)).json();
    assert.deepEqual([moved.prior, moved.guaranteed], ["written", false], "the prior named is the one the withdraw met, not the preview's");
    // Withdraw: written is best effort, in the preview and the answer.
    const p2 = (await c.both("steer", { jobId: "gh-st1", text: "second" })).confirm.json();
    await markState({ redis: v.redis, runId: "gh-st1", id: p2.id, from: ["queued"], to: "written" });
    const w2 = await c.act("steer-withdraw", { jobId: "gh-st1", id: p2.id });
    assert.match(w2.json().html, /already written into the run&#39;s inbox, so withdrawing it is best effort/);
    const done2 = (await c.confirm("steer-withdraw", w2.json().ticket)).json();
    assert.deepEqual([done2.prior, done2.guaranteed], ["written", false]);
    assert.match(done2.said, /best effort/);
    // A message delivered between the preview and the confirm: 409, nothing changed, a failed row.
    const p3 = (await c.both("steer", { jobId: "gh-st1", text: "third" })).confirm.json();
    const w3 = await c.act("steer-withdraw", { jobId: "gh-st1", id: p3.id });
    await markState({ redis: v.redis, runId: "gh-st1", id: p3.id, from: ["queued"], to: "delivered" });
    const late = await c.confirm("steer-withdraw", w3.json().ticket);
    assert.equal(late.status, 409);
    assert.match(late.json().error, /already delivered/);
    assert.equal(c.audit.rows.at(-1).outcome, "failed");
    // The run closes after a preview: the confirm is refused, never accepted and silently unseen.
    const p4 = await c.act("steer", { jobId: "gh-st1", text: "fourth" });
    await closeInbox({ redis: v.redis, runId: "gh-st1" });
    const closed = await c.confirm("steer", p4.json().ticket);
    assert.equal(closed.status, 409);
    assert.match(closed.json().error, /the run has finished and its inbox is closed/);
  } finally {
    release();
    await worker?.close();
    await v.done();
  }
});

test("envelope-set: the preview lists each field it changes, through the worker's parser, and writes nothing", async () => {
  const { dir, paths } = deployment();
  paths.envelopeFile = join(dir, "envelope.json");
  const envelope = `${JSON.stringify({ version: 1, window: "week", totalUsd: "100", floorsUsd: { web: "10", _other: "0" }, defaultWeights: { web: 1, _other: 0 }, delegation: { enabled: true, writers: ["operator-session"], maxStepPct: 25, minIntervalHours: 24, maxPlanDays: 14 } }, null, 2)}\n`;
  writeFileSync(paths.envelopeFile, envelope);
  const c = await start({ paths });
  const p = (await c.act("envelope-set", { envelope: { minIntervalHours: 0 } })).json();
  assert.equal(p.summary[0], "Change the allocation envelope");
  assert.ok(p.summary.some((l) => l.startsWith("minIntervalHours: 24")), JSON.stringify(p.summary));
  assert.deepEqual([p.undo, p.confirmLabel, typeof p.ticket], [UNDO_SENTENCES.envelope, "Confirm", "string"]);
  assert.equal(read(paths.envelopeFile), envelope, "the preview wrote nothing");
});

// ---- Updates (issue #796): third-party code, so a person, a preview, a gate on what a canary showed, and a way back.

const updatesRow = (fields = {}) => ({ name: "pi-lint", version: "1.4.2", newest: "1.4.3", adapter: false, canary: { state: "completed", jobId: "gh-c0a7" }, desired: null, standings: [], ...fields });
function updatesDeps(row = updatesRow()) {
  const asked = [];
  let facts = { packages: row ? [row] : [] };
  return { asked, set: (next) => { facts = { packages: [next] }; }, updates: { read: async () => facts, setDesired: async (desired) => { asked.push(desired); } } };
}

test("a canary is a paid single-use Fire now that carries one exact version, and asks nothing of the trigger's own schedule", async () => {
  const { paths } = deployment();
  const enqueued = [];
  const rm = { ...RM,
    planTriggerFire: async ({ index }) => ({ plan: { index, schedulerId: "daily", queue: "pi-jobs", fileDigest: "a".repeat(64), schedule: { data: {} }, reserve: { slots: 1, dollarsMicros: 2_000_000, capMicros: 2_000_000, zeroRated: false } } }),
    enqueueTriggerFire: async (plan, options) => { enqueued.push(options.packageCanary); return { ok: true, jobId: "manual:daily:1:canary", queue: "pi-jobs" }; },
  };
  const u = updatesDeps(updatesRow({ canary: null }));
  const c = await start({ paths, a: { rm, updates: u.updates } });
  const input = { index: 2, name: "pi-lint", version: "1.4.3" };
  const viewer = await c.cookieFor(VIEW_TOKEN);
  assert.equal((await c.act("package-canary", input, viewer)).status, 403, "operator only");
  const p = await c.act("package-canary", input);
  assert.equal(p.status, 200, p.text);
  assert.equal(p.json().paid, true);
  assert.equal(p.json().confirmLabel, "Run the canary for up to $2.00");
  assert.match(p.json().html, /A job that completed does not prove the extension is good/);
  assert.deepEqual(enqueued, [], "a preview queues nothing");
  assert.equal((await c.confirm("package-canary", p.json().ticket)).status, 200);
  assert.deepEqual(enqueued, [{ name: "pi-lint", version: "1.4.3" }]);
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).target], ["package-canary", "pi-lint@1.4.3"]);
  assert.equal((await c.confirm("package-canary", p.json().ticket)).status, 409, "single use");
  const blocked = await c.act("package-canary", input);
  c.audit.failNext = 1;
  assert.equal((await c.confirm("package-canary", blocked.json().ticket)).status, 500);
  assert.equal(enqueued.length, 1, "audit failure queues nothing");
  const ro = await start({ paths, a: { rm, updates: u.updates }, readOnly: true });
  assert.equal((await ro.act("package-canary", input)).status, 403);
});

test("a canary's preview refuses what could prove nothing, for free", async () => {
  const { paths } = deployment();
  const planned = { plan: { index: 0, schedulerId: "daily", queue: "pi-jobs", fileDigest: "a".repeat(64), schedule: { data: { packages: false } }, reserve: { slots: 1, dollarsMicros: 0, capMicros: 0, zeroRated: true } } };
  const rm = { ...RM, planTriggerFire: async () => planned };
  const preview = async (row, input = { index: 0, name: "pi-lint", version: "1.4.3" }) => (await (await start({ paths, a: { rm, updates: updatesDeps(row).updates } })).act("package-canary", input));
  assert.match((await preview(null)).text, /not staged on this host/);
  assert.match((await preview(updatesRow({ adapter: true }))).text, /reviewed subscription adapter/);
  assert.match((await preview(updatesRow({ version: "1.4.3" }))).text, /already staged/);
  assert.match((await preview(updatesRow())).text, /run\.packages to false/);
  const resuming = await (await start({ paths, a: { rm: { ...RM, planTriggerFire: async () => ({ plan: { ...planned.plan, schedule: { data: { resume: true } } } }) }, updates: updatesDeps(updatesRow()).updates } })).act("package-canary", { index: 0, name: "pi-lint", version: "1.4.3" });
  assert.match(resuming.text, /resumes its transcript/, "its effects would outlive the one job");
  const excluding = (names) => async () => (await start({ paths, a: { rm: { ...RM, planTriggerFire: async () => ({ plan: { ...planned.plan, schedule: { data: { excludeExtensions: names } } } }) }, updates: updatesDeps(updatesRow()).updates } })).act("package-canary", { index: 0, name: "pi-lint", version: "1.4.3" });
  assert.match((await excluding(["pi-lint"])()).text, /leaves pi-lint out in run\.excludeExtensions/, "a candidate in a job its trigger keeps the package out of says nothing");
  assert.doesNotMatch((await excluding(["other"])()).text, /run\.excludeExtensions/, "another name is not this package");
  for (const version of ["^1.4.3", "latest", "1.x"]) assert.equal((await preview(updatesRow(), { index: 0, name: "pi-lint", version })).status, 400, version);
  assert.equal((await preview(updatesRow(), { index: 0, name: "../x", version: "1.4.3" })).status, 400);
});

test("Adopt needs a canary that completed, is asked again at the confirm, writes one desired row, and offers Undo", async () => {
  const { paths } = deployment();
  const u = updatesDeps();
  const c = await start({ paths, a: { updates: u.updates } });
  const input = { name: "pi-lint", version: "1.4.3" };
  const viewer = await c.cookieFor(VIEW_TOKEN);
  assert.equal((await c.act("package-adopt", input, viewer)).status, 403);
  const p = await c.act("package-adopt", input);
  assert.equal(p.status, 200, p.text);
  assert.equal(p.json().paid, false, "spends nothing itself");
  assert.match(p.json().html, /exactly 1\.4\.3/);
  assert.match(p.json().html, /running jobs keep 1\.4\.2/);
  assert.match(p.json().html, /offline adopts it when it returns/);
  assert.match(p.json().html, /can differ from the one the canary ran/, "the limit is said before the person agrees to it");
  assert.deepEqual(u.asked, []);
  const done = await c.confirm("package-adopt", p.json().ticket);
  assert.equal(done.status, 200, done.text);
  assert.equal(u.asked.length, 1);
  const { at, by, ...row } = u.asked[0];
  assert.deepEqual(row, { name: "pi-lint", version: "1.4.3", op: "adopt", from: "1.4.2", expectGeneration: 0 }, "and it says what it was shown, so a racing write stops it");
  assert.equal(typeof by, "string");
  assert.equal(typeof at, "number");
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).target], ["package-adopt", "pi-lint@1.4.3"]);
  // The gate, at the preview and again at the confirm: the run record is what says so, not the page a person opened an hour ago.
  for (const [row2, why] of [[updatesRow({ canary: null }), /Run a canary/], [updatesRow({ canary: { state: "failed" } }), /Run a canary/], [updatesRow({ newest: "1.4.4" }), /Run a canary/], [updatesRow({ version: "1.4.3" }), /already staged/], [updatesRow({ adapter: true }), /subscription adapter/], [updatesRow({ desired: { op: "adopt", version: "1.4.3" } }), /already adopted/]]) {
    const gated = await (await start({ paths, a: { updates: updatesDeps(row2).updates } })).act("package-adopt", input);
    assert.match(gated.text, why);
  }
  // Another person's write between the gate and this one: the compare in the write stops it.
  const raced = updatesDeps();
  raced.updates.setDesired = async () => 0;
  const r = await start({ paths, a: { updates: raced.updates } });
  assert.notEqual((await r.confirm("package-adopt", (await r.act("package-adopt", input)).json().ticket)).status, 200);
  // Valkey refusing the write is a refusal, never a success.
  const refused = updatesDeps();
  refused.updates.setDesired = async () => { throw new Error("READONLY"); };
  const f = await start({ paths, a: { updates: refused.updates } });
  assert.notEqual((await f.confirm("package-adopt", (await f.act("package-adopt", input)).json().ticket)).status, 200);
  const stale = updatesDeps();
  const s = await start({ paths, a: { updates: stale.updates } });
  const later = await s.act("package-adopt", input);
  stale.set(updatesRow({ canary: null }));
  assert.notEqual((await s.confirm("package-adopt", later.json().ticket)).status, 200, "a gate that stopped holding since the preview stops the confirm");
  assert.deepEqual(stale.asked, []);
});

test("Undo takes back the adoption it was shown, and only that one", async () => {
  const { paths } = deployment();
  const adopted = updatesRow({ version: "1.4.3", desired: { op: "adopt", generation: 5, version: "1.4.3", from: "1.4.2" } });
  const u = updatesDeps(adopted);
  const c = await start({ paths, a: { updates: u.updates } });
  const viewer = await c.cookieFor(VIEW_TOKEN);
  assert.equal((await c.act("package-undo", { name: "pi-lint" }, viewer)).status, 403);
  const p = await c.act("package-undo", { name: "pi-lint" });
  assert.equal(p.status, 200, p.text);
  assert.match(p.json().html, /A host that never took the adoption changes nothing/);
  assert.equal((await c.confirm("package-undo", p.json().ticket)).status, 200);
  const { at, by, ...row } = u.asked[0];
  assert.deepEqual(row, { name: "pi-lint", version: "1.4.2", op: "undo", undoOf: 5, from: "1.4.3", expectGeneration: 5 });
  const moved = updatesDeps(adopted);
  const m = await start({ paths, a: { updates: moved.updates } });
  const q = await m.act("package-undo", { name: "pi-lint" });
  moved.set({ ...adopted, desired: { ...adopted.desired, generation: 6 } });
  assert.notEqual((await m.confirm("package-undo", q.json().ticket)).status, 200, "someone else moved it since the preview");
  assert.deepEqual(moved.asked, []);
  assert.match((await (await start({ paths, a: { updates: updatesDeps(updatesRow()).updates } })).act("package-undo", { name: "pi-lint" })).text, /no adoption/);
});

// Issue #843: what Adopt and Undo answer when Valkey fails, by what is known of the write.
const lostWrite = () => Object.assign(new Error("Command timed out"), { code: "ETIMEDOUT", valkeyMayStillRun: true });
const adoptedRow = () => updatesRow({ version: "1.4.3", desired: { op: "adopt", generation: 5, version: "1.4.3", from: "1.4.2", name: "pi-lint" } });
const PACKAGE_WRITES = [["package-adopt", { name: "pi-lint", version: "1.4.3" }, () => updatesRow()], ["package-undo", { name: "pi-lint" }, adoptedRow]];
const lastTwo = (c) => c.audit.rows.slice(-2).map((r) => [r.action, r.outcome, r.reason ?? null]);

test("Adopt and Undo say a write that reached a Valkey which stopped answering may or may not have been made, in the confirm and the audit row", async () => {
  const { paths } = deployment();
  for (const [name, input, row] of PACKAGE_WRITES) {
    // ioredis' timeout, and its error for a connection that died under the command: the mark decides, not the words.
    for (const [error, code] of [[lostWrite(), "ETIMEDOUT"], [Object.assign(new Error("Reached the max retries per request limit (which is 1). Refer to \"maxRetriesPerRequest\" option for details."), { name: "MaxRetriesPerRequestError", valkeyMayStillRun: true }), "error"]]) {
      const u = updatesDeps(row());
      u.updates.setDesired = async () => { throw error; };
      const c = await start({ paths, a: { updates: u.updates } });
      const out = await c.both(name, input);
      assert.equal(out.confirm.status, 500, out.confirm.text);
      assert.equal(out.confirm.json().error, `Valkey did not confirm the ${name} change, so it may or may not have been made. Look again once Valkey answers; the console's log has the reason`);
      assert.doesNotMatch(out.confirm.json().html, /nothing was changed/i);
      assert.match(out.confirm.json().html, /data-reload>Look again</);
      assert.deepEqual(lastTwo(c), [["write", "ok", null], ["write", "failed", `the write threw (${code}); Valkey did not confirm it, so it may or may not have been made`]]);
    }
  }
});

test("Adopt and Undo say nothing was changed only of a write Valkey refused or never got, and that someone changed the package only when the write's compare said so", async () => {
  const { paths } = deployment();
  for (const [name, input, row] of PACKAGE_WRITES) {
    for (const [setDesired, sentence] of [
      [async () => { throw Object.assign(new Error("READONLY You can't write against a read only replica."), { name: "ReplyError" }); }, PACKAGE_NOT_TAKEN_SENTENCE],
      [async () => { throw new Error("Stream isn't writeable and enableOfflineQueue options is false"); }, PACKAGE_NOT_TAKEN_SENTENCE],
      [async () => { throw Object.assign(new Error("Command timed out"), { code: "ETIMEDOUT" }); }, PACKAGE_NOT_TAKEN_SENTENCE],
      [async () => 0, PACKAGE_MOVED_SENTENCE],
    ]) {
      const u = updatesDeps(row());
      u.updates.setDesired = setDesired;
      const c = await start({ paths, a: { updates: u.updates } });
      const out = await c.both(name, input);
      assert.equal(out.confirm.status, 409, out.confirm.text);
      assert.equal(out.confirm.json().error, sentence);
      assert.deepEqual(lastTwo(c), [["write", "ok", null], ["write", "failed", sentence]]);
    }
  }
  assert.equal(PACKAGE_NOT_TAKEN_SENTENCE, "Valkey did not take the request. Nothing was changed; preview it again.");
  assert.equal(PACKAGE_MOVED_SENTENCE, "Someone changed this package since the preview. Preview it again.");
});

test("a confirm of Adopt or Undo that cannot read what Valkey holds says Valkey could not be reached, never that someone changed the package", async () => {
  const { paths } = deployment();
  // What the facts look like when Valkey does not answer: every package row drawn without its desired row or its newest version.
  const blind = (row, mark) => ({ packages: [{ ...row, desired: null, newest: null, canary: null }], ...mark });
  for (const [name, input, row] of PACKAGE_WRITES) {
    for (const mark of [{ desiredUnreadable: true }, { state: "unknown" }]) {
      const u = updatesDeps(row());
      const c = await start({ paths, a: { updates: u.updates } });
      const p = await c.act(name, input);
      assert.equal(p.status, 200, p.text);
      u.updates.read = async () => blind(row(), mark);
      const out = await c.confirm(name, p.json().ticket);
      assert.equal(out.status, 503, `${name} ${JSON.stringify(mark)}: ${out.text}`);
      assert.equal(out.json().error, VALKEY_UNREACHABLE);
      assert.deepEqual(u.asked, [], "nothing is written on a guess");
      assert.deepEqual(lastTwo(c), [["write", "ok", null], ["write", "failed", "Valkey could not be reached"]]);
    }
    // The console's own wiring: the desired rows alone are asked first, and an unread answer ends the confirm there.
    const u = updatesDeps(row());
    const c = await start({ paths, a: { updates: u.updates } });
    const p = await c.act(name, input);
    let facts = 0;
    u.updates.read = async () => { facts += 1; return blind(row(), { desiredUnreadable: true }); };
    u.updates.readDesired = async () => null;
    const out = await c.confirm(name, p.json().ticket);
    assert.equal(out.status, 503, out.text);
    assert.equal(out.json().error, VALKEY_UNREACHABLE);
    assert.equal(facts, 0, "one read under one bound, not every read the page makes");
    assert.deepEqual(u.asked, []);
  }
});

test("Undo's confirm reads the desired rows alone where they are wired, and says someone changed the package only of another generation it read", async () => {
  const { paths } = deployment();
  const held = (generation) => [{ v: 1, generation, name: "pi-lint", version: "1.4.3", op: "adopt", from: "1.4.2", by: "ops", at: 1 }];
  const run = async (rows) => {
    const u = updatesDeps(adoptedRow());
    const c = await start({ paths, a: { updates: u.updates } });
    const p = await c.act("package-undo", { name: "pi-lint" });
    u.updates.read = async () => { throw new Error("the confirm reads the desired rows, not the page's facts"); };
    u.updates.readDesired = async () => rows;
    return { out: await c.confirm("package-undo", p.json().ticket), asked: u.asked };
  };
  const same = await run(held(5));
  assert.equal(same.out.status, 200, same.out.text);
  assert.equal(same.asked[0].expectGeneration, 5);
  for (const rows of [held(6), []]) {
    const moved = await run(rows);
    assert.equal(moved.out.status, 409);
    assert.equal(moved.out.json().error, PACKAGE_MOVED_SENTENCE);
    assert.deepEqual(moved.asked, []);
  }
});

test("the previews of Adopt and Undo say what Valkey holds could not be read, not that there is no adoption or no canary", async () => {
  const { paths } = deployment();
  for (const [name, input, row] of PACKAGE_WRITES) {
    for (const mark of [{ desiredUnreadable: true }, { state: "unknown" }]) {
      const u = updatesDeps(row());
      u.updates.read = async () => ({ packages: [{ ...row(), desired: null, newest: null, canary: null }], ...mark });
      const c = await start({ paths, a: { updates: u.updates } });
      const p = await c.act(name, input);
      assert.equal(p.status, 503, `${name} ${JSON.stringify(mark)}: ${p.text}`);
      assert.equal(p.json().error, UPDATES_UNREAD_SENTENCE);
      assert.doesNotMatch(p.text, /no adoption|Run a canary/);
      assert.equal(p.json().ticket, undefined);
    }
  }
});

test("sandbox End says nothing was changed only of a request that was not written", async () => {
  const { dir, paths } = deployment(); paths.projectsPath = paths.projectsFile;
  const inv = sandboxFixture(T0), shell = inv.sessions[0];
  const input = { host: shell.host, id: shell.id, nonce: shell.nonce, containerId: shell.containerId };
  const ending = async (sandboxEnd) => {
    const fleet = { sandboxInventory: async () => ({ hosts: inv.hosts }), sandboxSessions: async () => ({ sessions: inv.sessions }), sandboxEnd };
    const c = await start({ paths, a: { sandboxes: makeSandboxService({ paths, deploymentDir: dir, fleet, now: () => T0 }) } });
    const out = await c.both("sandbox-end", input);
    return { status: out.confirm.status, said: out.confirm.json().error, bar: out.confirm.json().html, rows: lastTwo(c) };
  };
  // The request reached a Valkey that then stopped answering.
  const lost = await ending(async () => { throw lostWrite(); });
  assert.equal(lost.status, 500);
  assert.equal(lost.said, "Valkey did not confirm the sandbox-end change, so it may or may not have been made. Look again once Valkey answers; the console's log has the reason");
  assert.doesNotMatch(lost.bar, /nothing was changed/i);
  assert.deepEqual(lost.rows, [["write", "ok", null], ["write", "failed", "the write threw (ETIMEDOUT); Valkey did not confirm it, so it may or may not have been made"]]);
  // The read of the session, before anything was written, through the real End over a client whose read fails (its
  // error marked as a read that reached a socket): Valkey's refusal with Try again, and nothing was changed (#965).
  const timedOut = (mark = {}) => Object.assign(new Error("Command timed out"), { code: "ETIMEDOUT" }, mark);
  const readFails = { get: async () => { throw timedOut({ valkeyMayStillRun: true }); }, set: async () => assert.fail("nothing is written after a read that failed") };
  const unread = await ending((request) => requestSandboxEnd({ redis: readFails, ...request, timeoutMs: null }));
  assert.equal(unread.status, 503);
  assert.equal(unread.said, VALKEY_UNREACHABLE);
  assert.match(unread.bar, /data-again>Try again</);
  assert.deepEqual(unread.rows, [["write", "ok", null], ["write", "failed", "the write threw (ETIMEDOUT); Valkey could not be reached, so nothing was changed"]]);
  // Valkey answered the read with an error of its own: it was reached, so the sentence names no cause, as before.
  const readRefused = { get: async () => { throw Object.assign(new Error("NOPERM this user has no permissions to run the 'get' command"), { name: "ReplyError" }); }, set: async () => assert.fail("nothing is written after a read that failed") };
  const answered = await ending((request) => requestSandboxEnd({ redis: readRefused, ...request, timeoutMs: null }));
  assert.equal(answered.status, 500);
  assert.equal(answered.said, "the sandbox-end change could not be made; nothing was changed, and the console's log has the reason");
  assert.deepEqual(answered.rows, [["write", "ok", null], ["write", "failed", "the write threw (error)"]]);
  // A request that was never sent (its SET rejected with no mark): nothing was changed, said as before, naming no cause.
  const setFails = { get: async () => JSON.stringify({ v: 1, ...shell }), set: async () => { throw timedOut(); } };
  const unsent = await ending((request) => requestSandboxEnd({ redis: setFails, ...request, timeoutMs: null }));
  assert.equal(unsent.status, 500);
  assert.equal(unsent.said, "the sandbox-end change could not be made; nothing was changed, and the console's log has the reason");
  assert.deepEqual(unsent.rows, [["write", "ok", null], ["write", "failed", "the write threw (ETIMEDOUT)"]]);
  // Written, and then the terminal's answer could not be read, or did not come.
  for (const [answer, sentence] of [[{ unconfirmed: true }, SANDBOX_END_UNCONFIRMED], [{ timeout: true }, SANDBOX_END_TIMEOUT]]) {
    const partial = await ending(async () => answer);
    assert.equal(partial.status, 409);
    assert.equal(partial.said, sentence);
    assert.match(sentence, /the request may still take effect/);
    assert.doesNotMatch(partial.bar, /nothing was changed/i);
    assert.match(partial.bar, /data-reload>Look again</);
    assert.deepEqual(partial.rows, [["write", "ok", null], ["write", "failed", sentence]]);
  }
});

test("an agent can do none of this, whatever grant it holds", async () => {
  const { ACTION_AGENT_POLICIES } = await import("../src/action-policy.mjs");
  for (const name of ["package-canary", "package-adopt", "package-undo"]) {
    assert.equal(ACTION_AGENT_POLICIES[name].mode, "person", name);
    assert.deepEqual(ACTION_AGENT_POLICIES[name].tools, [], `${name} has no tool`);
  }
});

test("board adoption is previewed, confirmed once, audited without proposal text, and refused when audit fails", async () => {
  const PRIVATE = "private-board-proposal-canary";
  const b = { version: 2, frozen: false, blocks: [], versions: [{ version: 1, blocks: [] }], proposals: [{ id: "p1", blocks: [{ type: "note", text: PRIVATE }] }] };
  const calls = [];
  const watch = { readBoard: async () => b, async mutateBoard(rule, change, expected) { calls.push([rule, change, expected]); return { ok: true }; } };
  const c = await start({ paths: deployment().paths, a: { watch } });
  const invalid = await c.act("board-clear", { rule: "bad:rule", expectedVersion: 2 });
  assert.equal(invalid.status, 400, invalid.text);
  assert.deepEqual(calls, []);
  for (const name of ["board-freeze", "board-unfreeze", "board-clear", "board-revert"]) {
    const preview = await c.act(name, { rule: "shop", expectedVersion: 2, ...(name === "board-revert" ? { version: 1 } : {}) });
    assert.equal(preview.status, 200, preview.text);
  }
  const p = await c.act("board-adopt", { rule: "shop", expectedVersion: 2, proposalId: "p1" });
  assert.equal(p.status, 200, p.text);
  assert.ok(p.json().html.includes(PRIVATE), "the safe preview shows the proposed contents");
  assert.deepEqual(calls, [], "preview writes nothing");
  const done = await c.confirm("board-adopt", p.json().ticket);
  assert.equal(done.status, 200, done.text);
  assert.deepEqual(calls, [["shop", { action: "adopt", proposalId: "p1" }, 2]]);
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).outcome], ["board-adopt", "ok"]);
  assert.ok(!JSON.stringify(c.audit.rows).includes(PRIVATE));
  const replay = await c.confirm("board-adopt", p.json().ticket);
  assert.equal(replay.status, 409);
  const p2 = await c.act("board-clear", { rule: "shop", expectedVersion: 2 });
  c.audit.failNext = 1;
  const failed = await c.confirm("board-clear", p2.json().ticket);
  assert.equal(failed.status, 500, failed.text);
  assert.equal(failed.json().error, AUDIT_FAILED);
  assert.equal(calls.length, 1, "an unwritable audit prevents the board mutation");
});

test("Zero touch real actions bind private-source references, exact instructions and refusal context to confirmed writes", live, async () => {
  const f = await freshValkey();
  try {
    const { paths } = deployment(URL13);
    const document = JSON.parse(read(paths.triggersPath));
    document.zeroTouch = { capture: true, model: "classifier/small", maxCostUsd: "0.01", names: {} };
    writeFileSync(paths.triggersPath, `${JSON.stringify(document, null, 2)}\n`);
    const now = () => T0;
    const scope = "a".repeat(64);
    const questions = makeQuestionGroupStore({ redis: f.redis, now });
    for (const runId of ["gh-question", "gh-unassigned"]) {
      const captured = await questions.capture({ runId, scopeId: scope, project: "web", repo: "acme/web", at: T0 - 1000, text: "PRIVATE-QUESTION-CONTENT", redact: (text) => text, triggerIndex: 0 });
      assert.equal(captured.ok, true);
    }
    const source = await questions.privateInput("gh-question");
    const assigned = await questions.assign({ runId: "gh-question", digest: source.meta.digest, revision: source.revision });
    const writer = makeRecordWriter({ logsDir: paths.logsDir });
    for (const [runId, outcome, reason] of [["gh-question", "completed", "awaiting-input"], ["gh-refusal", "policy", "secret-unresolved"]]) {
      const record = buildRecord({ job: { id: runId, data: { kind: "github", repo: "acme/web", target: { type: "issue", number: 42 }, trigger: { matched: { index: 0, type: "label" } } } }, result: { outcome, reason }, startedAt: new Date(T0 - 2000).toISOString(), endedAt: new Date(T0 - 1000).toISOString(), project: "web", host: "test", touchTracking: true });
      record.touchScopeId = scope;
      writer(record);
    }
    const service = makeZeroTouchService({ paths, now });
    const c = await start({ paths, a: { zeroTouch: service } });
    const grouping = await c.act("zero-touch-group", { runId: "gh-unassigned" });
    assert.equal(grouping.status, 200, grouping.text);
    assert.doesNotMatch(grouping.text, /PRIVATE-QUESTION-CONTENT/);
    const queued = await c.confirm("zero-touch-group", grouping.json().ticket);
    assert.equal(queued.status, 200, queued.text);
    const queue = await f.q("pi-jobs");
    await queue.add("github", { kind: "github", repo: "acme/web", flow: "triage", target: { type: "issue", number: 42 }, trigger: { matched: { index: 0, type: "label", label: "pi" } } }, { jobId: "gh-question" });
    const job = await queue.getJob(queued.json().jobId);
    assert.deepEqual(Object.keys(job.data).sort(), ["kind", "questionGrouping"]);
    assert.doesNotMatch(JSON.stringify(job.data), /PRIVATE-QUESTION-CONTENT/);
    const named = await c.act("zero-touch-name", { groupId: assigned.groupId, name: "Package manager" });
    assert.equal(named.status, 200, named.text);
    assert.equal((await c.confirm("zero-touch-name", named.json().ticket)).status, 200);
    assert.equal(JSON.parse(read(paths.triggersPath)).zeroTouch.names[assigned.groupId], "Package manager");
    const instruction = await c.act("zero-touch-instruction", { runId: "gh-question", groupId: assigned.groupId, index: 0, sentence: "Use pnpm for all test commands." });
    assert.equal(instruction.status, 200, instruction.text);
    assert.equal(JSON.parse(read(paths.triggersPath)).triggers[0].run.instructions, undefined, "preview does not write");
    const changed = await c.confirm("zero-touch-instruction", instruction.json().ticket);
    assert.equal(changed.status, 200, changed.text);
    assert.equal(JSON.parse(read(paths.triggersPath)).triggers[0].run.instructions, "Use pnpm for all test commands.");
    assert.equal((await c.confirm("zero-touch-instruction", instruction.json().ticket)).status, 409, "single use");
    const undo = await c.act("zero-touch-undo", { fixId: changed.json().fixId });
    assert.equal(undo.status, 200, undo.text);
    assert.equal((await c.confirm("zero-touch-undo", undo.json().ticket)).status, 200);
    assert.equal(JSON.parse(read(paths.triggersPath)).triggers[0].run.instructions, undefined);
    const linked = await c.act("setting-set", { key: "maxTurns", value: "35", becauseRun: "gh-refusal" });
    assert.equal(linked.status, 200, linked.text);
    assert.match(linked.text, /gh-refusal/);
    assert.equal((await c.confirm("setting-set", linked.json().ticket)).status, 200);
    const facts = await makeTouchStore({ redis: f.redis, now }).read();
    assert.equal(facts.events.filter((e) => e.cause === "config-fix").length, 2);
    assert.ok(facts.events.some((e) => e.runId === "gh-refusal"));
    assert.doesNotMatch(JSON.stringify(c.audit.rows), /PRIVATE-QUESTION-CONTENT|Use pnpm/);
    const stale = await c.act("zero-touch-instruction", { runId: "gh-question", groupId: assigned.groupId, index: 0, sentence: "Keep this exact sentence." });
    const newer = JSON.parse(read(paths.triggersPath)); newer.triggers[0].run.instructions = "A later operator edit."; writeFileSync(paths.triggersPath, JSON.stringify(newer));
    assert.equal((await c.confirm("zero-touch-instruction", stale.json().ticket)).status, 409);
    assert.equal(JSON.parse(read(paths.triggersPath)).triggers[0].run.instructions, "A later operator edit.");
  } finally { await f.done(); }
});

test("a fix's accounting that the store asked for and Valkey did not answer is never said as nothing changed: a stage says may or may not, and an Undo whose file is written says what landed and what did not (#987)", live, async () => {
  const f = await freshValkey();
  try {
    const { paths } = deployment(URL13);
    const now = () => T0;
    const scope = "a".repeat(64);
    const record = buildRecord({ job: { id: "gh-refusal", data: { kind: "github", repo: "acme/web", target: { type: "issue", number: 42 }, trigger: { matched: { index: 0, type: "label" } } } }, result: { outcome: "policy", reason: "secret-unresolved" }, startedAt: new Date(T0 - 2000).toISOString(), endedAt: new Date(T0 - 1000).toISOString() });
    record.touchScopeId = scope;
    makeRecordWriter({ logsDir: paths.logsDir })(record);
    // The real stores over a real Valkey, through a client that loses one answer: the command named in `lose`, at its
    // nth call on the confirm's own client. `landed` sends it first (Valkey ran it, the answer is what was lost).
    let lose = null;
    const lostAnswer = () => Object.assign(new Error("Command timed out"), { code: "ETIMEDOUT", valkeyMayStillRun: true });
    const redisFn = (url, options) => {
      const real = makeRedisClient(url, options);
      const plan = lose;
      const seen = new Map();
      const failing = (name, call) => {
        const n = (seen.get(name) ?? 0) + 1;
        seen.set(name, n);
        if (!plan || plan.command !== name || plan.nth !== n) return call();
        if (plan.reply) return Promise.reject(plan.reply);
        return plan.landed ? Promise.resolve(call()).then(() => Promise.reject(lostAnswer())) : Promise.reject(lostAnswer());
      };
      return new Proxy(real, {
        get(target, name) {
          const value = Reflect.get(target, name);
          if (typeof value !== "function") return value;
          // A transaction's answer is its EXEC's.
          if (name === "multi") return (...args) => { const tx = value.apply(target, args); const exec = tx.exec.bind(tx); tx.exec = () => failing("exec", exec); return tx; };
          return ["get", "set"].includes(name) ? (...args) => failing(name, () => value.apply(target, args)) : value.bind(target);
        },
      });
    };
    const service = makeZeroTouchService({ paths, now, redisFn, triggerBindingFn: async ({ jobId, index }) => ({ ok: true, runId: jobId, index, triggerDigest: sha256(JSON.stringify(JSON.parse(read(paths.triggersPath)).triggers[index])) }) });
    const c = await start({ paths, a: { zeroTouch: service } });
    const fixes = makeZeroTouchFixStore({ redis: f.redis, now });
    const held = async () => {
      const ids = await f.redis.zrange("zero-touch:fixes:index", 0, -1);
      return Promise.all(ids.map(async (id) => JSON.parse(await f.redis.get(`zero-touch:fixes:meta:${id}`)).state));
    };
    const confirmed = async (name, body, plan) => {
      const p = await c.act(name, body);
      assert.equal(p.status, 200, p.text);
      lose = plan;
      try { return await c.confirm(name, p.json().ticket); } finally { lose = null; }
    };
    const instructions = () => JSON.parse(read(paths.triggersPath)).triggers[0].run.instructions;
    const sentence = { runId: "gh-refusal", index: 0, sentence: "Use pnpm for all test commands." };

    // A stage whose answer was lost after Valkey ran it: the file is not written, and the row that landed stays pending.
    const staged = await confirmed("zero-touch-instruction", sentence, { command: "exec", nth: 1, landed: true });
    assert.equal(staged.status, 409, staged.text);
    assert.equal(staged.json().error, FIX_STAGE_UNCONFIRMED);
    assert.equal(FIX_STAGE_UNCONFIRMED, "The fix's accounting row may or may not have been staged: it was asked for and Valkey did not answer. The configuration was not changed; preview the change again once Valkey answers.");
    assert.ok([...FIX_STAGE_UNCONFIRMED].length <= 200, "an audit row keeps the whole sentence");
    assert.ok(staged.json().html.includes("The change did not finish") && !/nothing was changed/i.test(staged.json().html), staged.json().html);
    assert.deepEqual(lastTwo(c), [["write", "ok", null], ["write", "failed", FIX_STAGE_UNCONFIRMED]]);
    assert.equal(instructions(), undefined, "the file was not written");
    // It said "Fix accounting could not be prepared. Nothing was changed", of this row.
    assert.deepEqual(await held(), ["pending"]);
    assert.equal((await fixes.publicSnapshot()).partial, true, "which the page reads as fixes that are partial");
    // The touch intent begun before the stage was taken back: no file is left for the page's read to begin again, and
    // the touch store holds nothing unresolved.
    const intents = async () => [existsSync(join(paths.logsDir, "touch-outbox")) ? readdirSync(join(paths.logsDir, "touch-outbox")) : [], (await makeTouchStore({ redis: f.redis, now }).read()).coverage.reasons.includes("touch-actions-unresolved")];
    assert.deepEqual(await intents(), [[], false], "after an instruction's stage that failed");
    // The same for a configuration change made because of a refusal.
    const linked = await confirmed("setting-set", { key: "maxTurns", value: "35", becauseRun: "gh-refusal" }, { command: "exec", nth: 1, landed: false });
    assert.deepEqual([linked.status, linked.json().error], [409, FIX_STAGE_UNCONFIRMED]);
    assert.equal(JSON.parse(read(paths.settingsFile)).maxTurns, 30, "the settings file was not written");
    assert.deepEqual(await held(), ["pending"], "a stage that never reached Valkey leaves no row");
    assert.deepEqual(await intents(), [[], false], "after a configuration change's stage that failed");
    // Valkey's own answer to the stage is an answer: nothing was staged, and it says what it said.
    const replied = await confirmed("zero-touch-instruction", sentence, { command: "exec", nth: 1, reply: Object.assign(new Error("READONLY You can't write against a read only replica."), { name: "ReplyError" }) });
    assert.deepEqual([replied.status, replied.json().error], [409, "Fix accounting could not be prepared. Nothing was changed; try again when Valkey is available."]);
    assert.equal(instructions(), undefined);

    // An instruction that is saved, then its Undo. The Undo writes the file first and marks the fix after: whatever
    // the mark's read or write does, the instruction is put back in the file, and the answer says that and that the
    // mark was not written, in the bar and in the audit row. Nothing repairs the mark, so "accounting is pending
    // repair", which a warning made the banner say, was not so either.
    for (const [what, plan] of [["the mark's write, lost after it landed", { command: "set", nth: 1, landed: true }], ["the mark's write, never answered", { command: "set", nth: 1, landed: false }], ["the mark's read of the fix", { command: "get", nth: 3, landed: false }]]) {
      const saved = await confirmed("zero-touch-instruction", sentence, null);
      assert.equal(saved.status, 200, `${what}: ${saved.text}`);
      assert.equal(instructions(), sentence.sentence, what);
      const undone = await confirmed("zero-touch-undo", { fixId: saved.json().fixId }, plan);
      // It answered 500, "the zero-touch-undo change could not be made; nothing was changed, and the console's log has the reason".
      assert.deepEqual([undone.status, undone.json().error], [409, UNDO_UNMARKED], `${what}: ${undone.text}`);
      assert.ok(undone.json().html.includes("The change did not finish") && !/nothing was changed|succeeded/i.test(undone.json().html), `${what}: ${undone.json().html}`);
      assert.equal(instructions(), undefined, `${what}: the instruction is out of the file`);
      assert.deepEqual(lastTwo(c), [["write", "ok", null], ["write", "failed", UNDO_UNMARKED]], what);
      // A second Undo of it. Where the mark never landed the fix still reads as applied, and the instructions are
      // already what Undo would write: said so, where it said they had changed after the fix and sent the operator
      // to the trigger, for a change nobody made. Where the mark did land, the fix is undone.
      const again = await c.act("zero-touch-undo", { fixId: saved.json().fixId });
      assert.deepEqual([again.status, again.json().error], [400, plan.landed ? "This instruction fix has expired or cannot be undone here." : UNDO_ALREADY_WRITTEN], what);
    }
    // "may still show": a mark whose write was sent and not answered lands when Valkey wakes, and the page then reads
    // Reverted. It said "still shows", as certain, of what the first case of this loop shows is not.
    assert.equal(UNDO_UNMARKED, "The instruction was put back as it was before this fix, but the fix could not be marked undone: Zero touch may still show it as applied until its row expires. Do not undo it again.");
    assert.ok([...UNDO_UNMARKED].length <= 200, "an audit row keeps the whole sentence");
    assert.equal(UNDO_ALREADY_WRITTEN, "This trigger's instructions are already what Undo would write: the instruction of this fix is not in them. Nothing was changed.");
  } finally { await f.done(); }
});

test("what tracks a configuration fix never takes the place of the change's own answer: a refusal, a throw and a change that may have been made each go on as they are, and the touch intent is taken back (#987)", live, async () => {
  const f = await freshValkey();
  try {
    const { paths } = deployment(URL13);
    const now = () => T0;
    const record = buildRecord({ job: { id: "gh-refusal", data: { kind: "github", repo: "acme/web", target: { type: "issue", number: 42 }, trigger: { matched: { index: 0, type: "label" } } } }, result: { outcome: "policy", reason: "secret-unresolved" }, startedAt: new Date(T0 - 2000).toISOString(), endedAt: new Date(T0 - 1000).toISOString() });
    record.touchScopeId = "a".repeat(64);
    makeRecordWriter({ logsDir: paths.logsDir })(record);
    // The real stores over a real Valkey, on a client whose reads of a fix's row get no answer while `silent` is set: the
    // staged row's refusal reads the row first, and the fix store's own error for that names no Valkey.
    let silent = false;
    const logged = [];
    const redisFn = (url, options) => {
      const real = makeRedisClient(url, options);
      return new Proxy(real, { get(target, name) {
        const value = Reflect.get(target, name);
        if (typeof value !== "function") return value;
        return name === "get" ? (...args) => (silent && String(args[0]).startsWith("zero-touch:fixes:meta:") ? Promise.reject(new Error("fix-store-timeout")) : value.apply(target, args)) : value.bind(target);
      } });
    };
    const service = makeZeroTouchService({ paths, now, redisFn, log: (event, detail) => logged.push([event, detail]) });
    const c = await start({ paths, a: { zeroTouch: service } });
    const states = async () => {
      const ids = await f.redis.zrange("zero-touch:fixes:index", 0, -1);
      return Promise.all(ids.map(async (id) => JSON.parse(await f.redis.get(`zero-touch:fixes:meta:${id}`)).state));
    };
    const intents = async () => [existsSync(join(paths.logsDir, "touch-outbox")) ? readdirSync(join(paths.logsDir, "touch-outbox")) : [], (await makeTouchStore({ redis: f.redis, now }).read()).coverage.reasons.includes("touch-actions-unresolved")];
    // Through the console: the settings file changes between the preview and the confirm, so the change is refused, and
    // the refusal of its staged row then gets no answer. The answer is the change's own refusal. It was a 500, "the
    // setting-set change could not be made; nothing was changed, and the console's log has the reason", with the row
    // "the write threw (error)", and the touch intent's file was left for every later read of the page to begin again.
    const p = await c.act("setting-set", { key: "maxTurns", value: "35", becauseRun: "gh-refusal" });
    assert.equal(p.status, 200, p.text);
    writeFileSync(paths.settingsFile, `${JSON.stringify({ maxTurns: 31, maxCostUsd: "2" }, null, 2)}\n`);
    silent = true;
    const refused = await c.confirm("setting-set", p.json().ticket);
    silent = false;
    assert.equal(refused.status, 409, refused.text);
    assert.match(refused.json().error, /changed/, refused.text);
    assert.doesNotMatch(refused.text, /console&#39;s log|could not be made/);
    assert.deepEqual(lastTwo(c), [["write", "ok", null], ["write", "failed", refused.json().error]]);
    assert.equal(JSON.parse(read(paths.settingsFile)).maxTurns, 31, "the file is as the other writer left it");
    assert.deepEqual(await intents(), [[], false], "the touch intent was taken back though the row's refusal was not written");
    assert.deepEqual(await states(), ["pending"], "the staged row could not be refused: it stays pending");
    // Logged with its cause, never answered: the operator is told nothing else of a row that stays pending, and the
    // line said "{}" of an outage and of a fault of the code alike.
    assert.deepEqual(logged, [["zero_touch_fix_reject_pending", { cause: "Error: fix-store-timeout" }]]);
    // At the service, with the row's refusal answered or not: what the change answered or threw is what comes back.
    let ticket = 0;
    const tracked = (apply) => service.trackConfiguration({ ticketDigest: createHash("sha256").update(`t${(ticket += 1)}`).digest("hex"), afterDigest: "c".repeat(64), target: paths.settingsFile, payload: { touchContext: { runId: "gh-refusal", scopeId: "a".repeat(64), project: "web", reason: "secret-unresolved", groupId: null, triggerIndex: 0 } } }, apply).then((value) => ({ value }), (error) => ({ error }));
    const denied = Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
    const lost = lostWrite();
    const partly = { invalid: "the change may or may not have been made", partial: true };
    for (const cut of [true, false]) {
      silent = cut;
      assert.deepEqual(await tracked(async () => ({ invalid: "the file changed since the preview" })), { value: { invalid: "the file changed since the preview" } }, `a refusal, the row's refusal ${cut ? "not answered" : "answered"}`);
      assert.equal((await tracked(async () => { throw denied; })).error, denied, "a throw is the change's own");
      assert.equal((await tracked(async () => { throw lost; })).error, lost, "and keeps its mark");
      assert.deepEqual(await tracked(async () => partly), { value: partly }, "a change that may have been made keeps its partial");
      assert.deepEqual(await intents(), [[], false], "the touch intent is taken back every time");
    }
    silent = false;
    // What became of the staged rows: refused where the change was not made and the refusal was answered, pending
    // where it was not answered, and pending where the change may have been made (never refused: the file decides).
    assert.deepEqual((await states()).sort(), ["pending", "pending", "pending", "pending", "pending", "pending", "pending", "refused", "refused"]);
  } finally { await f.done(); }
});

test("what the tracking of a fix could not take back is logged with its cause, a row still open is reported only by a proof that ran to its end, and the instruction path takes its accounting back (#987, #1076)", live, async () => {
  const f = await freshValkey();
  try {
    const { paths } = deployment(URL13);
    let t = T0;
    const now = () => t;
    const record = buildRecord({ job: { id: "gh-refusal", data: { kind: "github", repo: "acme/web", target: { type: "issue", number: 42 }, trigger: { matched: { index: 0, type: "label" } } } }, result: { outcome: "policy", reason: "secret-unresolved" }, startedAt: new Date(T0 - 2000).toISOString(), endedAt: new Date(T0 - 1000).toISOString() });
    record.touchScopeId = "a".repeat(64);
    makeRecordWriter({ logsDir: paths.logsDir })(record);
    // The real stores over a real Valkey, with four seams on the client: a fix row's read that rejects with `failing`,
    // its proof's read that rejects while `noProof` is set, the touch intent's HDEL that rejects while `noAbort` is set,
    // and `atStage`, called when a stage's transaction opens.
    let failing = null;
    let noProof = false;
    let noAbort = false;
    let atStage = null;
    const logged = [];
    const redisFn = (url, options) => {
      const real = makeRedisClient(url, options);
      return new Proxy(real, { get(target, name) {
        const value = Reflect.get(target, name);
        if (typeof value !== "function") return value;
        if (name === "get") return (...args) => (failing !== null && String(args[0]).startsWith("zero-touch:fixes:meta:") ? Promise.reject(failing) : noProof && String(args[0]).startsWith("zero-touch:fixes:private:") ? Promise.reject(new Error("fix-store-timeout")) : value.apply(target, args));
        if (name === "hdel") return (...args) => (noAbort ? Promise.reject(new Error("Command timed out")) : value.apply(target, args));
        if (name === "multi") return (...args) => { atStage?.(); return value.apply(target, args); };
        return value.bind(target);
      } });
    };
    const service = makeZeroTouchService({ paths, now, redisFn, triggerBindingFn: async ({ jobId, index }) => ({ ok: true, runId: jobId, index, triggerDigest: sha256(JSON.stringify(JSON.parse(read(paths.triggersPath)).triggers[index])) }), log: (event, detail) => logged.push([event, detail]) });
    const c = await start({ paths, a: { zeroTouch: service } });
    const states = async () => {
      const ids = await f.redis.zrange("zero-touch:fixes:index", 0, -1);
      return (await Promise.all(ids.map(async (id) => JSON.parse(await f.redis.get(`zero-touch:fixes:meta:${id}`)).state))).sort();
    };
    const intents = async () => [existsSync(join(paths.logsDir, "touch-outbox")) ? readdirSync(join(paths.logsDir, "touch-outbox")) : [], (await makeTouchStore({ redis: f.redis, now }).read()).coverage.reasons.includes("touch-actions-unresolved")];
    const settings = (maxTurns) => writeFileSync(paths.settingsFile, `${JSON.stringify({ maxTurns, maxCostUsd: "2" }, null, 2)}\n`);
    const change = { key: "maxTurns", value: "35", becauseRun: "gh-refusal" };

    // The first attempt: the file changes between the preview and the confirm, the change is refused, and the refusal
    // of its staged row gets no answer. The row stays pending.
    const p = await c.act("setting-set", change);
    assert.equal(p.status, 200, p.text);
    settings(31);
    failing = new Error("fix-store-timeout");
    const refused = await c.confirm("setting-set", p.json().ticket);
    failing = null;
    assert.equal(refused.status, 409, refused.text);
    assert.deepEqual(await states(), ["pending"]);
    // Issue #1072: the console knew the change was not made, and recorded so on its disk before the refusal it could not
    // write. The page says a settle closes it; nothing is open.
    const outcomes = join(paths.logsDir, "zero-touch-outcomes");
    let page = await service.read({ days: 30 });
    assert.deepEqual([page.fixesPartial, page.fixesOpen, page.fixes.length, page.waiting.fixes, page.waiting.refused], [true, 0, 0, 0, 1]);
    assert.deepEqual(logged.splice(0), [["zero_touch_fix_reject_pending", { cause: "Error: fix-store-timeout" }]]);
    // A row with no outcome recorded (staged before that release, or by a console that stopped before it knew) is said as
    // what is so of it: its file does not show it, so no settle records it. It said "Reload to retry".
    const [recorded] = readdirSync(outcomes);
    assert.deepEqual(JSON.parse(read(join(outcomes, recorded))), { v: 1, outcome: "refused", at: T0 });
    rmSync(join(outcomes, recorded));
    page = await service.read({ days: 30 });
    assert.deepEqual([page.fixesPartial, page.fixesOpen, page.fixesOpenDays, page.fixes.length, page.waiting.fixes, page.waiting.refused], [true, 1, 30, 0, 0, 0]);
    // Only a proof that ran to its end says so (issue #1076: the page proves and never commits). One that failed has
    // looked at nothing, a reload does retry it, and the page keeps "Reload to retry": the same row was reported as one
    // no reload settles.
    noProof = true;
    page = await service.read({ days: 30 });
    noProof = false;
    assert.deepEqual([page.fixesPartial, page.fixesOpen], [true, 0]);
    assert.deepEqual(logged.splice(0), [["zero_touch_fix_inspect_failed", { cause: "Error: fix-store-timeout" }]]);

    // What the tracking cannot take back is logged with WHY. A fault of the code on a Valkey that answers is told from
    // an outage by its name, and its message, which is nobody's fixed sentence, stays out of the log; the line said the
    // same of both and of nothing.
    t += 60_000;
    const q = await c.act("setting-set", { ...change, value: "36" });
    settings(32);
    failing = new TypeError("fix.undo is not iterable");
    assert.equal((await c.confirm("setting-set", q.json().ticket)).status, 409);
    failing = null;
    assert.deepEqual(logged.splice(0), [["zero_touch_fix_reject_pending", { cause: "TypeError" }]]);
    // The touch intent's abort that Valkey does not take: the touch store ANSWERS an error and never throws, so
    // nothing was logged at all. The change's answer is its own all the same, and the row was refused.
    t += 60_000;
    const r = await c.act("setting-set", { ...change, value: "37" });
    settings(33);
    noAbort = true;
    const unaborted = await c.confirm("setting-set", r.json().ticket);
    noAbort = false;
    assert.equal(unaborted.status, 409, unaborted.text);
    assert.match(unaborted.json().error, /changed/);
    assert.deepEqual(logged.splice(0), [["zero_touch_touch_abort_pending", { cause: "touch-index-unavailable" }]]);
    // The intent's file is gone whatever the store answered; its entry in Valkey is what could not be taken back, and
    // the touch coverage reads unresolved for it, which is what the log line is for.
    assert.deepEqual(await intents(), [[], true]);
    assert.equal(await f.redis.hlen("touch:pending"), 1);
    assert.deepEqual(await states(), ["pending", "pending", "refused"]);

    // The INSTRUCTION path takes its accounting back too when its file refuses the change after the stage. Refused:
    // another write holds the triggers file's lock when this one comes to it.
    const sentence = { runId: "gh-refusal", index: 0, sentence: "Use pnpm for all test commands." };
    let before = await states();
    const i = await c.act("zero-touch-instruction", sentence);
    assert.equal(i.status, 200, i.text);
    atStage = () => {
      atStage = null;
      // Stamped through the clock the lock reads (the default Date.now), so it is a live writer's lock at any wall clock.
      writeFileSync(`${paths.triggersPath}.lock`, "");
      utimesSync(`${paths.triggersPath}.lock`, Date.now() / 1000, Date.now() / 1000);
    };
    const locked = await c.confirm("zero-touch-instruction", i.json().ticket);
    rmSync(`${paths.triggersPath}.lock`, { force: true });
    assert.equal(atStage, null, "the stage was reached");
    assert.equal(locked.status, 409, locked.text);
    assert.match(locked.json().error, /locked/);
    assert.equal(JSON.parse(read(paths.triggersPath)).triggers[0].run.instructions, undefined, "the file was not written");
    // Its row is refused and its touch intent gone: left as they were, the row read pending and the intent's file was
    // begun again by every read of the page.
    assert.deepEqual(await states(), [...before, "refused"].sort());
    assert.deepEqual([(await intents())[0], await f.redis.hlen("touch:pending")], [[], 1], "no intent of this confirm is left");
    // Thrown: the trigger is edited by someone else between the confirm's own look at it and its write. The write
    // throws, the confirm says the change could not be made, which is so, and both are taken back all the same. This
    // one left the row pending and the intent behind.
    before = await states();
    const j = await c.act("zero-touch-instruction", sentence);
    assert.equal(j.status, 200, j.text);
    atStage = () => {
      atStage = null;
      const doc = JSON.parse(read(paths.triggersPath));
      doc.triggers[0].run = { ...doc.triggers[0].run, instructions: "Somebody else's sentence." };
      writeFileSync(paths.triggersPath, `${JSON.stringify(doc, null, 2)}\n`);
    };
    const edited = await c.confirm("zero-touch-instruction", j.json().ticket);
    assert.equal(atStage, null, "the stage was reached");
    assert.equal(edited.status, 500, edited.text);
    assert.match(edited.json().error, /could not be made; nothing was changed/);
    assert.equal(JSON.parse(read(paths.triggersPath)).triggers[0].run.instructions, "Somebody else's sentence.", "the other edit stands");
    assert.deepEqual(await states(), [...before, "refused"].sort());
    assert.deepEqual([(await intents())[0], await f.redis.hlen("touch:pending")], [[], 1], "no intent of this confirm is left");
    assert.deepEqual(logged, []);
  } finally { await f.done(); }
});

test("a change made three times whose third completion was lost reads as three fixes: 35, 40 and 35 again, with why the completion was lost in the log (#987)", live, async () => {
  const f = await freshValkey();
  try {
    const { paths } = deployment(URL13);
    let t = T0;
    const now = () => t;
    const record = buildRecord({ job: { id: "gh-refusal", data: { kind: "github", repo: "acme/web", target: { type: "issue", number: 42 }, trigger: { matched: { index: 0, type: "label" } } } }, result: { outcome: "policy", reason: "secret-unresolved" }, startedAt: new Date(T0 - 2000).toISOString(), endedAt: new Date(T0 - 1000).toISOString() });
    record.touchScopeId = "a".repeat(64);
    makeRecordWriter({ logsDir: paths.logsDir })(record);
    // The real stores over a real Valkey, on a client whose reads of a fix's row get no answer while `silent` is set:
    // that is where a completion begins.
    let silent = false;
    const logged = [];
    const redisFn = (url, options) => {
      const real = makeRedisClient(url, options);
      return new Proxy(real, { get(target, name) {
        const value = Reflect.get(target, name);
        if (typeof value !== "function") return value;
        return name === "get" ? (...args) => (silent && String(args[0]).startsWith("zero-touch:fixes:meta:") ? Promise.reject(new Error("fix-store-timeout")) : value.apply(target, args)) : value.bind(target);
      } });
    };
    const service = makeZeroTouchService({ paths, now, redisFn, log: (event, detail) => logged.push([event, detail]) });
    const c = await start({ paths, a: { zeroTouch: service } });
    const states = async () => {
      const ids = await f.redis.zrange("zero-touch:fixes:index", 0, -1);
      return Promise.all(ids.map(async (id) => JSON.parse(await f.redis.get(`zero-touch:fixes:meta:${id}`)).state));
    };
    const set = (value) => c.both("setting-set", { key: "maxTurns", value, becauseRun: "gh-refusal" });
    assert.equal((await set("35")).confirm.status, 200);
    t += 60_000;
    assert.equal((await set("40")).confirm.status, 200);
    t += 60_000;
    // Back to 35, with Valkey silent where the completion begins: the change is made and says its accounting is pending.
    const p = await c.act("setting-set", { key: "maxTurns", value: "35", becauseRun: "gh-refusal" });
    assert.equal(p.status, 200, p.text);
    silent = true;
    const third = await c.confirm("setting-set", p.json().ticket);
    silent = false;
    assert.deepEqual([third.status, third.json().warning], [200, "tracking-incomplete"], third.text);
    assert.equal(JSON.parse(read(paths.settingsFile)).maxTurns, 35);
    assert.deepEqual(await states(), ["applied", "applied", "pending"]);
    // Why it is pending is in the log: this line carried no cause.
    assert.deepEqual(logged.splice(0), [["zero_touch_fix_pending", { cause: "Error: fix-store-timeout" }]]);
    // Issue #1076: the page's read finds the file showing the change and says a settle would complete it, writing
    // nothing: a page view is a read. It completed it on every view, a write by whoever opened the page.
    t += 60_000;
    let page = await service.read({ days: 30 });
    assert.deepEqual(await states(), ["applied", "applied", "pending"]);
    assert.deepEqual([page.fixes.length, page.fixesPartial, page.fixesOpen, page.waiting.fixes], [2, true, 0, 1]);
    // The settle completes it: three fixes. An earlier fix with the same bytes held this one pending for good, a made
    // change the history never listed, while the change could not be made again either ("the file already says this").
    // Its preview says what it records and writes nothing either.
    const settle = await c.act("zero-touch-settle", {});
    assert.equal(settle.status, 200, settle.text);
    assert.ok(settle.json().summary.some((line) => line.startsWith("1 fix whose change landed")), settle.text);
    assert.deepEqual(await states(), ["applied", "applied", "pending"]);
    const settled = await c.confirm("zero-touch-settle", settle.json().ticket);
    assert.equal(settled.status, 200, settled.text);
    assert.deepEqual(await states(), ["applied", "applied", "applied"]);
    page = await service.read({ days: 30 });
    assert.deepEqual([page.fixes.length, page.fixesPartial, page.fixesOpen, page.waiting.fixes], [3, false, 0, 0]);
    // Nothing left: a second settle is refused before it writes, as one a settle elsewhere overtook is.
    const again = await c.act("zero-touch-settle", {});
    assert.equal(again.status, 400, again.text);
    assert.equal(again.json().error, SETTLE_NOTHING);
    assert.deepEqual(logged, []);
  } finally { await f.done(); }
});

test("a settle records what an earlier write left pending, and only an operator's confirmed settle does: the page and the preview read, a settle the fix store cut short says so, one Valkey did not take says what is left (#1076)", live, async () => {
  const f = await freshValkey();
  try {
    const { paths } = deployment(URL13);
    let t = T0;
    const now = () => t;
    // A job action whose touch publication did not finish: its intent saved as applied, and its entry left in the
    // pending set, as `trackTouchAction` leaves one whose write Valkey did not take.
    const dir = join(paths.logsDir, "touch-outbox");
    const touches = makeTouchStore({ redis: f.redis, now });
    await touches.initialize();
    const lost = makeTouchOutbox({ dir, store: { ...touches, write: async () => ({ error: "touch-index-unavailable" }) } });
    const intent = await lost.begin({ runId: "gh-rerun", cause: "rerun", at: T0 - 1000, nonce: "one" });
    assert.equal((await lost.applied(intent)).error, "touch-index-unavailable");
    assert.deepEqual([readdirSync(dir).length, await f.redis.hlen("touch:pending")], [1, 1]);
    // And a configuration fix whose change landed and whose completion did not: its file shows it.
    writeFileSync(paths.settingsFile, `${JSON.stringify({ maxTurns: 35 }, null, 2)}\n`);
    const fixes = makeZeroTouchFixStore({ redis: f.redis, now });
    await fixes.stage({ kind: "config", runId: "gh-refusal", scopeId: "a".repeat(64), reason: "secret-unresolved", project: null, groupId: null, triggerIndex: 0 }, { privateUndo: { file: paths.settingsFile, afterDigest: sha256(read(paths.settingsFile)) }, identity: "one" });
    let failSet = false;
    let failEval = false;
    const logged = [];
    const redisFn = (url, options) => {
      const real = makeRedisClient(url, options);
      return new Proxy(real, { get(target, name) {
        const value = Reflect.get(target, name);
        if (typeof value !== "function") return value;
        if (name === "set") return (...args) => (failSet ? Promise.reject(new Error("fix-store-timeout")) : value.apply(target, args));
        if (name === "eval") return (...args) => (failEval ? Promise.reject(new Error("Command timed out")) : value.apply(target, args));
        return value.bind(target);
      } });
    };
    const service = makeZeroTouchService({ paths, now, redisFn, log: (event, detail) => logged.push([event, detail]) });
    const c = await start({ paths, a: { zeroTouch: service } });
    const census = async () => [readdirSync(dir).length, await f.redis.hlen("touch:pending"), JSON.parse(await f.redis.get(`zero-touch:fixes:meta:${(await f.redis.zrange("zero-touch:fixes:index", 0, -1))[0]}`)).state];
    const page = await service.read({ days: 30 });
    assert.deepEqual(page.waiting, { touches: 1, unknown: 0, fixes: 1, refused: 0 });
    // The window collapsed on the unresolved action alone (the runs were read, with no mirror beside them): the page
    // says it waits for a settle, where it said "could not be read".
    assert.deepEqual([page.state, page.unresolvedOnly, zeroTouchView(page, { role: "operator", nowMs: T0 }).state], ["unavailable", true, "waiting"]);
    assert.deepEqual(await census(), [1, 1, "pending"], "a page view settles nothing");
    const p = await c.act("zero-touch-settle", {});
    assert.equal(p.status, 200, p.text);
    assert.deepEqual(p.json().summary, ["Settle pending Zero touch accounting", "1 action that ran and whose touch was not recorded: each is recorded once, and none runs again.", "1 fix whose change landed and whose accounting did not finish: each is listed under Fixes that worked."]);
    assert.deepEqual(await census(), [1, 1, "pending"], "nor does its preview");
    // The fix store cuts the settle short after the touches were recorded: said as a settle that may have landed in part.
    failSet = true;
    const cut = await c.confirm("zero-touch-settle", p.json().ticket);
    failSet = false;
    assert.equal(cut.status, 409, cut.text);
    assert.equal(cut.json().error, SETTLE_IN_PART);
    assert.deepEqual(await census(), [0, 0, "pending"]);
    assert.deepEqual(logged.splice(0), [["zero_touch_fix_settle_pending", { cause: "Error: fix-store-timeout" }]]);
    // Settled again: the touch is recorded once, whatever ran twice, and the fix completes.
    const again = await c.both("zero-touch-settle", {});
    assert.equal(again.confirm.status, 200, again.confirm.text);
    assert.deepEqual(await census(), [0, 0, "applied"]);
    assert.equal((await touches.read()).events.length, 1);
    const settledPage = await service.read({ days: 30 });
    assert.deepEqual([settledPage.unresolvedOnly, settledPage.waiting, settledPage.fixes.length, settledPage.fixesPartial], [undefined, { touches: 0, unknown: 0, fixes: 0, refused: 0 }, 1, false]);
    // A touch Valkey does not take at the settle stays for the next one, and the banner says what is left.
    const later = await lost.begin({ runId: "gh-rerun", cause: "rerun", at: T0 - 500, nonce: "two" });
    await lost.applied(later);
    const q = await c.act("zero-touch-settle", {});
    failEval = true;
    const left = await c.confirm("zero-touch-settle", q.json().ticket);
    failEval = false;
    assert.equal(left.status, 200, left.text);
    assert.match(left.json().change.summary, /^Settled the pending Zero touch accounting, but 1 touch could not be recorded: Valkey did not take it\. Settle again once Valkey answers/);
    assert.equal(readdirSync(dir).length, 1);
    assert.deepEqual(logged, []);
  } finally { await f.done(); }
});

test("a fix's outcome the console knew settles its row whatever its file reads later: a lost commit is committed after the file moved on, a lost refusal is refused when the same bytes are written later (#1072)", live, async () => {
  const f = await freshValkey();
  try {
    const { paths } = deployment(URL13);
    let t = T0;
    const now = () => t;
    const record = buildRecord({ job: { id: "gh-refusal", data: { kind: "github", repo: "acme/web", target: { type: "issue", number: 42 }, trigger: { matched: { index: 0, type: "label" } } } }, result: { outcome: "policy", reason: "secret-unresolved" }, startedAt: new Date(T0 - 2000).toISOString(), endedAt: new Date(T0 - 1000).toISOString() });
    record.touchScopeId = "a".repeat(64);
    makeRecordWriter({ logsDir: paths.logsDir })(record);
    // The real stores over a real Valkey, on a client whose writes of a fix's mark get no answer while `silent` is set:
    // the commit or the refusal that follows a change. Its stage is a transaction and is not touched.
    let silent = false;
    const logged = [];
    const redisFn = (url, options) => {
      const real = makeRedisClient(url, options);
      return new Proxy(real, { get(target, name) {
        const value = Reflect.get(target, name);
        if (typeof value !== "function") return value;
        return name === "set" ? (...args) => (silent && String(args[0]).startsWith("zero-touch:fixes:meta:") ? Promise.reject(new Error("fix-store-timeout")) : value.apply(target, args)) : value.bind(target);
      } });
    };
    const service = makeZeroTouchService({ paths, now, redisFn, log: (event, detail) => logged.push([event, detail]) });
    const c = await start({ paths, a: { zeroTouch: service } });
    const outcomes = join(paths.logsDir, "zero-touch-outcomes");
    const files = () => (existsSync(outcomes) ? readdirSync(outcomes) : []).map((name) => JSON.parse(read(join(outcomes, name))).outcome).sort();
    const rows = async () => {
      const ids = await f.redis.zrevrange("zero-touch:fixes:index", 0, -1);
      return Promise.all(ids.reverse().map(async (id) => ({ id, ...JSON.parse(await f.redis.get(`zero-touch:fixes:meta:${id}`)), proof: JSON.parse(await f.redis.get(`zero-touch:fixes:private:${id}`)) })));
    };
    const base = read(paths.settingsFile);
    const change = (value) => ({ key: "maxTurns", value, becauseRun: "gh-refusal" });

    // A change that landed and whose commit Valkey did not answer: its outcome is on the console's disk.
    silent = true;
    const made = await c.both("setting-set", change("35"));
    silent = false;
    assert.deepEqual([made.confirm.status, made.confirm.json().warning], [200, "tracking-incomplete"], made.confirm.text);
    assert.deepEqual(files(), ["applied"]);
    assert.deepEqual(logged.splice(0), [["zero_touch_fix_pending", { cause: "Error: fix-store-timeout" }]]);
    // Someone changes the file again by hand: its bytes no longer show the change, and the byte rule alone left it open.
    writeFileSync(paths.settingsFile, base);
    t += 60_000;

    // A change refused (the file moved between its preview and its confirm) whose refusal Valkey did not answer.
    const p = await c.act("setting-set", change("36"));
    assert.equal(p.status, 200, p.text);
    writeFileSync(paths.settingsFile, `${JSON.stringify({ maxTurns: 31, maxCostUsd: "2" }, null, 2)}\n`);
    silent = true;
    const refused = await c.confirm("setting-set", p.json().ticket);
    silent = false;
    assert.equal(refused.status, 409, refused.text);
    assert.deepEqual(files(), ["applied", "refused"]);
    assert.deepEqual(logged.splice(0), [["zero_touch_fix_reject_pending", { cause: "Error: fix-store-timeout" }]]);
    // And later the same change is made again, from the same file: the refused row's bytes are now the file's.
    writeFileSync(paths.settingsFile, base);
    t += 60_000;
    const again = await c.both("setting-set", change("36"));
    assert.equal(again.confirm.status, 200, again.confirm.text);
    const [lost, cut, remade] = await rows();
    assert.deepEqual([lost.state, cut.state, remade.state], ["pending", "pending", "applied"]);
    assert.equal(cut.proof.afterDigest, sha256(read(paths.settingsFile)), "the refused change's bytes are in the file: the byte rule would commit it as a second fix");
    assert.notEqual(lost.proof.afterDigest, sha256(read(paths.settingsFile)), "the lost commit's bytes are not: the byte rule would leave it open");
    assert.deepEqual(files(), ["applied", "refused"], "the change made again wrote its outcome and removed it once its commit was answered");

    // The page says what a settle does with each: one fix waits, one change that was not made waits, nothing is open.
    const page = await service.read({ days: 30 });
    assert.deepEqual([page.waiting.fixes, page.waiting.refused, page.fixesOpen, page.fixes.length], [1, 1, 0, 1]);
    const settle = await c.act("zero-touch-settle", {});
    assert.equal(settle.status, 200, settle.text);
    assert.deepEqual(settle.json().summary.slice(1), ["1 fix whose change landed and whose accounting did not finish: each is listed under Fixes that worked.", "1 change that was not made and whose accounting did not finish: each is closed, and none is listed as a fix."]);
    const settled = await c.confirm("zero-touch-settle", settle.json().ticket);
    assert.equal(settled.status, 200, settled.text);
    assert.deepEqual((await rows()).map((row) => row.state), ["applied", "refused", "applied"]);
    assert.deepEqual(files(), [], "a settle removes the outcome of every row it settled");
    const after = await service.read({ days: 30 });
    assert.deepEqual([after.waiting.fixes, after.waiting.refused, after.fixesOpen, after.fixes.length, after.fixesPartial], [0, 0, 0, 2, false], "two fixes, never three");
    assert.deepEqual(logged, []);
  } finally { await f.done(); }
});

test("a zero touch log line carries its event and its cause in names, never a value: an error's message only when it is one of this project's own fixed sentences (#987)", () => {
  // The cause: an error's name and its code always, and the mark this project set on it.
  assert.equal(causeOf(Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:1"), { code: "ECONNREFUSED" })), "Error ECONNREFUSED");
  assert.equal(causeOf(new TypeError("fix.undo is not iterable")), "TypeError");
  assert.equal(causeOf(Object.assign(new Error("Command timed out"), { code: "ETIMEDOUT", valkeyMayStillRun: true })), "Error ETIMEDOUT (may still run)");
  assert.equal(causeOf(Object.assign(new Error("Valkey did not connect within 6 seconds"), { valkeyNotSent: true })), "Error (not sent)");
  // Its message only when it is one of this project's own fixed sentences: the stores' timer words, and the fix
  // store's word for a transaction Valkey answered with an error.
  for (const sentence of ["fix-store-timeout", "question-store-timeout", "answer-store-timeout", "fix metadata unavailable"]) assert.equal(causeOf(new Error(sentence)), `Error: ${sentence}`);
  // Any other message can quote what was stored, so it is left out whole: it reached the console's line as it was.
  assert.equal(causeOf(new Error('{"token":"ghp_0123456789abcdef"}')), "Error");
  assert.equal(causeOf(Object.assign(new Error("ERR value 'a private sentence' is not an integer or out of range"), { name: "ReplyError" })), "ReplyError");
  assert.equal(causeOf(new Error("fix-store-timeout while reading a private sentence")), "Error");
  let unparsed;
  try { JSON.parse('{"instructions":"a private sentence"'); } catch (err) { unparsed = err; }
  assert.equal(causeOf(unparsed), "SyntaxError");
  // What is no error at all, and a name or a code that is not one.
  assert.deepEqual([causeOf("nope"), causeOf(null), causeOf(undefined), causeOf(Object.assign(new Error("fix-store-timeout"), { name: "not a name!", code: "lower" }))], ["Error", "Error", "Error", "Error: fix-store-timeout"]);
  // The console's line: the event, and its cause where one was given. It read "Zero touch accounting needs repair" for
  // every event and nothing else.
  const lines = [];
  const log = zeroTouchLog((line) => lines.push(line));
  log("zero_touch_fix_reject_pending", { cause: "TypeError" });
  log("touch_record_pending", {});
  log("not an event name!", { cause: "x\ny" });
  log("zero_touch_fix_pending", { cause: 7 });
  assert.deepEqual(lines, [
    "console: Zero touch accounting needs repair (zero_touch_fix_reject_pending: TypeError)",
    "console: Zero touch accounting needs repair (touch_record_pending)",
    "console: Zero touch accounting needs repair (event: x y)",
    "console: Zero touch accounting needs repair (zero_touch_fix_pending)",
  ]);
});

test("a fix's stage that Valkey answered with one command's error says its row may be there in part, never that nothing was changed (#987)", live, async () => {
  const f = await freshValkey();
  try {
    const { paths } = deployment(URL13);
    const now = () => T0;
    const record = buildRecord({ job: { id: "gh-refusal", data: { kind: "github", repo: "acme/web", target: { type: "issue", number: 42 }, trigger: { matched: { index: 0, type: "label" } } } }, result: { outcome: "policy", reason: "secret-unresolved" }, startedAt: new Date(T0 - 2000).toISOString(), endedAt: new Date(T0 - 1000).toISOString() });
    record.touchScopeId = "a".repeat(64);
    makeRecordWriter({ logsDir: paths.logsDir })(record);
    const c = await start({ paths, a: { zeroTouch: makeZeroTouchService({ paths, now }) } });
    // The list of fixes is a key of the wrong kind: the transaction's commands on it answer with an error, and its
    // other commands are made, since a transaction is not rolled back.
    await f.redis.set("zero-touch:fixes:index", "not a sorted set");
    const linked = await c.both("setting-set", { key: "maxTurns", value: "35", becauseRun: "gh-refusal" });
    // It said "Fix accounting could not be prepared. Nothing was changed; try again when Valkey is available."
    assert.deepEqual([linked.confirm.status, linked.confirm.json().error], [409, FIX_STAGE_IN_PART]);
    assert.equal(FIX_STAGE_IN_PART, "The fix's accounting row may have been staged in part: Valkey answered its staging with an error. The configuration was not changed; preview the change again once Valkey is well.");
    assert.ok([...FIX_STAGE_IN_PART].length <= 200, "an audit row keeps the whole sentence");
    assert.ok(linked.confirm.json().html.includes("The change did not finish") && !/nothing was changed/i.test(linked.confirm.json().html), linked.confirm.json().html);
    assert.deepEqual(lastTwo(c), [["write", "ok", null], ["write", "failed", FIX_STAGE_IN_PART]]);
    assert.equal(JSON.parse(read(paths.settingsFile)).maxTurns, 30, "the settings file was not written");
    const rows = await f.redis.keys("zero-touch:fixes:meta:*");
    assert.equal(rows.length, 1, "the row was written all the same");
    assert.equal(JSON.parse(await f.redis.get(rows[0])).state, "pending");
    // Issue #1072: the change was not made, which the console knows, so it recorded that under the row's own id: a
    // settle that finds the row refuses it, whatever its file reads by then.
    const id = rows[0].slice("zero-touch:fixes:meta:".length);
    assert.deepEqual(readdirSync(join(paths.logsDir, "zero-touch-outcomes")), [`${id}.json`]);
    assert.equal(JSON.parse(read(join(paths.logsDir, "zero-touch-outcomes", `${id}.json`))).outcome, "refused");
  } finally { await f.done(); }
});

test("the configuration actions that write Valkey take no becauseRun: the split's plan, its revert and the envelope refuse the field by name, and every file action still takes it (#987)", async () => {
  const { dir, paths } = deployment();
  paths.envelopeFile = join(dir, "envelope.json");
  writeFileSync(paths.envelopeFile, `${JSON.stringify({ version: 1, window: "week", totalUsd: "100", floorsUsd: { web: "10", _other: "0" }, defaultWeights: { web: 1, _other: 0 }, delegation: { enabled: true, writers: ["operator-session"], maxStepPct: 25, minIntervalHours: 24, maxPlanDays: 14 } }, null, 2)}\n`);
  let asked = 0;
  const zeroTouch = { configurationContext: async () => ((asked += 1), { runId: "gh-refusal", scopeId: "a".repeat(64), project: "web", reason: "secret-unresolved", groupId: null, triggerIndex: 0 }), trackConfiguration: async () => assert.fail("no fix is tracked for a write to Valkey") };
  const c = await start({ paths, a: { zeroTouch } });
  const bodies = { "envelope-set": { envelope: { totalUsd: "120" } }, "priorities-set": { projects: [{ id: "web", weight: 2 }] }, "allocation-revert": { index: 0 } };
  for (const [name, body] of Object.entries(bodies)) {
    const res = await c.act(name, { ...body, becauseRun: "gh-refusal" });
    assert.equal(res.status, 400, `${name}: ${res.text}`);
    assert.match(res.json().error, new RegExp(`^${name} takes .* only; becauseRun is not one of them, so nothing was changed$`), name);
    assert.equal(ACTIONS.find((a) => a.name === name).fields.includes("becauseRun"), false, name);
    assert.equal(CONFIG_FIX_ACTIONS.includes(name), false, `${name}: the page script sends it for none of them`);
  }
  assert.equal(asked, 0, "refused before the refusal's record is read");
  // Every other configuration action changes a file alone, and takes it.
  assert.equal(CONFIG_FIX_ACTIONS.length, 21);
  for (const name of CONFIG_FIX_ACTIONS) assert.ok(ACTIONS.find((a) => a.name === name).fields.includes("becauseRun"), name);
  const linked = await c.act("setting-set", { key: "maxTurns", value: "35", becauseRun: "gh-refusal" });
  assert.equal(linked.status, 200, linked.text);
  assert.equal(asked, 1);
});

test("remembered browsers (issue #849): Remove and Sign everyone out go through the preview, ticket and audit pipeline, held to the copy rules", async () => {
  const { paths } = deployment();
  const listed = [{ id: "3f9a1c0b7d2e", hash: "e".repeat(64), name: "alice", role: "operator", label: "Chrome on macOS", createdAt: "2026-10-01T09:00:00.000Z", lastUsedAt: "2026-10-20T09:00:00.000Z" }];
  const ended = [];
  const devices = { cookieName: "pdc_device_0000000000", unavailable: () => null, hashOf: () => "f".repeat(64), read: () => ({ absent: true }), list: () => ({ devices: listed.filter((d) => !ended.some(([h]) => h === d.hash)), unreadable: 0, unreadableIds: [] }), end: (hash, reason) => (ended.push([hash, reason]), { ok: true }) };
  const c = await start({ paths, realSessions: true, devices, a: { loginCodes: { clear: () => ({ removed: 0, left: 0 }) } } });
  const remove = await c.both("device-remove", { id: "3f9a1c0b7d2e" });
  assert.deepEqual(remove.preview.summary.slice(0, 1), ["Stop remembering Chrome on macOS for alice"]);
  assert.equal(remove.confirm.status, 200, remove.confirm.text);
  assert.deepEqual(ended, [["e".repeat(64), "removed"]]);
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).target, lastWrite(c).outcome], ["device-remove", "3f9a1c0b7d2e", "ok"]);
  const all = await c.both("sessions-end-all", {});
  assert.equal(all.confirm.status, 200, all.confirm.text);
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).target], ["sessions-end-all", "everyone"]);
  assert.equal((await c.act("sessions-end-all", {})).status, 401, "the operator who did it is signed out too");
});

test("sandbox controls use the HTTP preview/ticket/audit pipeline; audit failure and viewer/read-only cannot dispatch", async () => {
  const { dir, paths } = deployment(); paths.projectsPath = paths.projectsFile;
  const now = () => T0;
  const inv = sandboxFixture(T0), queued = [], ended = [];
  const fleet = { sandboxInventory: async () => ({ hosts: inv.hosts }), sandboxSessions: async () => ({ sessions: inv.sessions }), sandboxPrepare: async (r) => { queued.push(r); return { id: r.id ?? `sb-${"f".repeat(32)}`, state: "pending" }; }, sandboxEnd: async (r) => { ended.push(r); return { ended: true }; } };
  const service = makeSandboxService({ paths, deploymentDir: dir, fleet, now });
  const c = await start({ paths, a: { sandboxes: service } });
  const input = { host: "mini1", repo: "acme/web", index: 0, ref: "HEAD", pin: false };
  const p = await c.act("sandbox-prepare", input);
  assert.equal(p.status, 200, p.text); assert.equal(queued.length, 0);
  assert.equal((await c.confirm("sandbox-prepare", p.json().ticket)).status, 200);
  assert.equal(queued.length, 1); assert.equal(lastWrite(c).kind, "sandbox-prepare");
  assert.equal((await c.confirm("sandbox-prepare", p.json().ticket)).status, 409); assert.equal(queued.length, 1);
  const pin = await c.both("sandbox-pin", { host: "mini1", id: "gh-9575" });
  assert.equal(pin.confirm.status, 200, pin.confirm.text); assert.equal(queued[1].op, "pin"); assert.equal(queued[1].expect.generation, "a".repeat(64));
  const shell = inv.sessions[0], end = await c.both("sandbox-end", { host: shell.host, id: shell.id, nonce: shell.nonce, containerId: shell.containerId });
  assert.equal(end.confirm.status, 200, end.confirm.text); assert.equal(end.preview.danger, true); assert.equal(ended.length, 1);
  const mapping = await c.both("sandbox-host-set", { host: "mini1", target: "ops@mini1", deployment: "/srv/pi", nodePath: "/usr/bin/node", cliPath: "/srv/pi/cli.mjs", shell: "posix" });
  assert.equal(mapping.confirm.status, 200, mapping.confirm.text); assert.equal(service.hosts().config.hosts.mini1.target, "ops@mini1");
  const blocked = await c.act("sandbox-prepare", input); c.audit.failNext = 1;
  assert.equal((await c.confirm("sandbox-prepare", blocked.json().ticket)).status, 500); assert.equal(queued.length, 2);
  const viewer = await c.cookieFor(VIEW_TOKEN);
  assert.equal((await c.act("sandbox-prepare", input, viewer)).status, 403); assert.equal(queued.length, 2);
  const ro = await start({ paths, readOnly: true, a: { sandboxes: service } });
  assert.equal((await ro.act("sandbox-prepare", input)).status, 403); assert.equal(queued.length, 2);
});

// Issue #737: the copy rules `heldToCopyRules` holds each preview to reached every action's preview at
// least once, so "no bar says an arrow or draws an empty item" covers the whole table, not the actions a test happened to
// name. Several actions are previewed only against Valkey, so the claim is made where those tests run.
test("agent HTTP sessions narrow explicit caps and cannot use the resulting Undo to raise them", async () => {
  const { paths } = deployment();
  const c = await start({ paths });
  const agent = await c.cookieFor(AGENT_TOKEN);
  const p = await c.act("setting-set", { key: "maxTurns", value: "20" }, agent);
  assert.equal(p.status, 200, p.text);
  assert.equal(p.json().agent.mode, "unattended");
  assert.doesNotMatch(p.text, /op:\/\/vault|secret-ref-canary/);
  const applied = await c.confirm("setting-set", p.json().ticket, agent);
  assert.equal(applied.status, 200, applied.text);
  assert.equal(JSON.parse(read(paths.settingsFile)).maxTurns, 20);
  assert.deepEqual(c.audit.rows.filter(r => r.kind === "setting-set").map(r => [r.action, r.actor.role, r.actor.name, r.outcome]), [["write", "agent", "automation", "ok"], ["write-applied", "agent", "automation", "ok"]]);
  const inverse = applied.json().change.inverse;
  assert.deepEqual(inverse, { action: "setting-set", body: { key: "maxTurns", value: "30" } });
  assert.equal((await c.act(inverse.action, inverse.body, agent)).status, 403, "Undo has the same authority check as the original action");
  assert.equal((await c.confirm("setting-set", p.json().ticket, agent)).status, 409, "single use, even for a permitted change");
  const before = read(paths.settingsFile);
  for (const [name, body] of [["setting-set", { key: "maxTurns", value: "21" }], ["setting-set", { key: "maxTokens", value: "100" }], ["setting-unset", { key: "maxTurns" }], ["trigger-add", {}], ["fleet-resume", {}], ["retry-failed", { jobId: "gh-old" }], ["parked-answer", { jobId: "gh-old", text: ANSWER }], ["standing-answer-add", { title: "x", text: ANSWER, projects: ["web"], repo: "github:acme/web" }]]) {
    const res = await c.act(name, body, agent);
    assert.equal(res.status, 403, `${name}: ${res.text}`);
    // Issue #1292: an answer is `chat-card` (the owner's decision, 2026-12-07), still refused to an agent's session.
    assert.match(res.json().error, new RegExp(`^${name} is (?:confirm|person|chat-card):`));
    assert.equal(res.json().ticket, undefined);
  }
  assert.equal(read(paths.settingsFile), before);
});

test("agent HTTP cap tickets bind the session and current file; revoked roles, read-only and cross-origin writes do nothing", async () => {
  const { paths } = deployment();
  const c = await start({ paths, realSessions: true });
  const agent = await c.cookieFor(AGENT_TOKEN);
  const other = await c.cookieFor(AGENT_TOKEN);
  const p = await c.act("setting-set", { key: "maxTurns", value: "20" }, agent);
  assert.equal(p.status, 200, p.text);
  assert.equal((await c.confirm("setting-set", p.json().ticket, other)).status, 409);
  writeFileSync(paths.settingsFile, '{"maxTurns":15,"maxCostUsd":"2"}\n');
  const stale = await c.confirm("setting-set", p.json().ticket, agent);
  assert.equal(stale.status, 409, stale.text);
  assert.equal(JSON.parse(read(paths.settingsFile)).maxTurns, 15);
  const fresh = await c.act("setting-set", { key: "maxTurns", value: "10" }, agent);
  assert.equal(fresh.status, 200, fresh.text);
  c.tokenFile.tokens.find(t => t.role === "agent").role = "viewer";
  const changed = await c.confirm("setting-set", fresh.json().ticket, agent);
  assert.equal(changed.status, 401, changed.text);
  assert.equal(JSON.parse(read(paths.settingsFile)).maxTurns, 15);
  const ro = await start({ paths, readOnly: true });
  const readOnlyAgent = await ro.cookieFor(AGENT_TOKEN);
  assert.equal((await ro.act("setting-set", { key: "maxTurns", value: "10" }, readOnlyAgent)).status, 403);
  const deniedOrigin = await c.post("/api/act/setting-set/preview", { key: "maxTurns", value: "10" }, { cookie: other, origin: "https://example.invalid" });
  assert.equal(deniedOrigin.status, 403);
  assert.equal(JSON.parse(read(paths.settingsFile)).maxTurns, 15);
});

test("agent mutation previews, refusals and receipts do not disclose job labels or private planner diagnostics", async () => {
  const { paths } = deployment();
  const secret = "PRIVATE_JOB_PROSE_SENTINEL_766";
  const origins = [];
  let failed = false;
  const c = await start({ paths, a: { rm: { ...RM,
    planCancelQueued: async () => failed ? { refusal: secret } : queuedPlan("gh-q1", null, { target: secret }),
    cancelQueuedJob: async args => { origins.push(args.interventionOrigin); return { ok: true, jobId: "gh-q1", queue: "pi-jobs", target: secret, diagnostic: secret }; },
  } } });
  const agent = await c.cookieFor(AGENT_TOKEN);
  const preview = await c.act("cancel-queued", { jobId: "gh-q1" }, agent);
  assert.equal(preview.status, 200, preview.text);
  assert.ok(!preview.text.includes(secret));
  const done = await c.confirm("cancel-queued", preview.json().ticket, agent);
  assert.equal(done.status, 200, done.text);
  // A target is normally a fixed identifier, but a planner-supplied job label grants no read authority.
  assert.ok(!done.text.includes(secret));
  assert.deepEqual(origins, ["agent"]);
  failed = true;
  const refused = await c.act("cancel-queued", { jobId: "gh-q1" }, agent);
  assert.equal(refused.status, 400, refused.text);
  assert.ok(!refused.text.includes(secret));
  assert.match(refused.json().error, /^cancel-queued preview refused/);
});

test("agent HTTP limit and trigger transitions enforce narrowing and reject mixed or deferred widening", async () => {
  const { paths } = deployment();
  writeFileSync(paths.scopedLimitsPath, JSON.stringify({ version: 3, limits: [{ scope: "acme/web", day: 10, week: 30 }, { scope: "project:web", concurrent: 3, hostShare: 70 }] }));
  writeFileSync(paths.projectsFile, JSON.stringify({ version: 1, projects: [{ id: "web", members: ["github:acme/web"] }, { id: "spare", members: ["github:acme/spare"] }, { id: "sized", members: ["github:acme/sized"] }] }));
  const triggers = JSON.parse(read(paths.triggersPath));
  triggers.triggers[0].run.progress = true;
  writeFileSync(paths.triggersPath, JSON.stringify(triggers));
  const c = await start({ paths }); const agent = await c.cookieFor(AGENT_TOKEN);
  const apply = async (action, body) => {
    const p = await c.act(action, body, agent);
    assert.equal(p.status, 200, p.text);
    const done = await c.confirm(action, p.json().ticket, agent);
    assert.equal(done.status, 200, done.text);
  };
  await apply("limit-edit", { index: 0, limit: { day: 8 } });
  await apply("limit-edit", { index: 1, limit: { hostShare: 60 } });
  await apply("limit-add", { limit: { scope: "acme/api", day: 4 } });
  await apply("trigger-edit", { index: 0, progress: false });
  const limitsBefore = read(paths.scopedLimitsPath), triggersBefore = read(paths.triggersPath);
  for (const [action, body] of [
    ["limit-edit", { index: 0, limit: { day: 7, week: 31 } }],
    ["limit-edit", { index: 0, limit: { scope: "acme/elsewhere", day: 7 } }],
    ["limit-add", { limit: { scope: "project:spare", concurrent: 2, memory: "1g", minJobs: 1 } }],
    ["limit-add", { limit: { scope: "project:sized", memory: "1g" } }],
    ["trigger-edit", { index: 0, maxTurns: 5 }],
    ["trigger-edit", { index: 0, progress: true }],
    ["pause-window-edit", { index: 0, scope: "*", from: "01:00", to: "03:00" }],
  ]) {
    const personPreview = await c.act(action, body);
    assert.equal(personPreview.status, 200, `${action} is a valid person-confirmed transition: ${personPreview.text}`);
    const denied = await c.act(action, body, agent);
    assert.equal(denied.status, 403, `${action}: ${denied.text}`);
    assert.equal(denied.json().ticket, undefined);
  }
  assert.equal(read(paths.scopedLimitsPath), limitsBefore);
  assert.equal(read(paths.triggersPath), triggersBefore);
  const rows = JSON.parse(limitsBefore).limits;
  assert.deepEqual([rows[0].day, rows[0].week, rows[1].hostShare, rows[2].day], [8, 30, 60, 4]);
  assert.equal(JSON.parse(triggersBefore).triggers[0].run.progress, false);
  assert.equal(c.audit.rows.filter(row => row.action === "write-applied" && row.actor.role === "agent").length, 4);
});

test("agent HTTP bulk receipts count only applied targets and a lost receipt never repeats the mutation", async () => {
  const { paths } = deployment();
  const secret = "PRIVATE_FAILURE_SENTINEL_766";
  const jobs = [{ jobId: "gh-a", queue: "pi-jobs", attemptsMade: 1, finishedOn: 2 }, { jobId: "gh-b", queue: "pi-jobs", attemptsMade: 1, finishedOn: 3 }];
  let writes = 0;
  const c = await start({ paths, a: { rm: { ...RM,
    planFailedBulk: async () => ({ jobs, more: 0 }),
    removeFailedJobs: async () => { writes++; return { results: [{ jobId: "gh-a", ok: true }, { jobId: "gh-b", invalid: secret }] }; },
  } } });
  const agent = await c.cookieFor(AGENT_TOKEN);
  const first = await c.act("remove-all-failed", {}, agent);
  assert.equal(first.status, 200, first.text);
  const done = await c.confirm("remove-all-failed", first.json().ticket, agent);
  assert.equal(done.status, 200, done.text); assert.equal(done.json().done, 1);
  assert.ok(!done.text.includes(secret));
  const rows = c.audit.rows.filter(row => row.kind === "failed-remove-all");
  assert.deepEqual(rows.map(row => [row.action, row.target, row.outcome]), [["write", "gh-a", "ok"], ["write", "gh-b", "ok"], ["write", "gh-b", "failed"], ["write-applied", "gh-a", "ok"]]);
  assert.ok(rows.every(row => row.actor.role === "agent"));
  assert.ok(!JSON.stringify(rows).includes(secret));
  const second = await c.act("remove-all-failed", {}, agent);
  // Two intents and the compensating failure land, then the applied receipt loses its disk write.
  c.audit.failAfter = 3;
  const partialAccounting = await c.confirm("remove-all-failed", second.json().ticket, agent);
  assert.equal(partialAccounting.status, 200, partialAccounting.text);
  assert.equal(partialAccounting.json().warning, "tracking-incomplete");
  assert.equal(partialAccounting.json().done, 1); assert.equal(writes, 2);
  assert.equal((await c.confirm("remove-all-failed", second.json().ticket, agent)).status, 409);
  assert.equal(writes, 2);
});

test("agent HTTP re-run revalidates the current cron execution fields before spending its hourly allowance", async () => {
  const { paths } = deployment();
  let source = { folder: "/srv/repos/example", flow: "nightly", model: "old-model", task: "old task", maxCostUsd: "2" };
  let enqueues = 0;
  const admission = [];
  const c = await start({ paths, a: {
    grantsEnv: { PI_DISPATCH_RUN_ROOTS: "/srv/repos", PI_DISPATCH_RUN_PER_HOUR: "3" },
    rm: { ...RM,
      planRerun: async () => ({ plan: { kind: "cron", jobId: "cron:nightly:123", queue: "pi-jobs", job: structuredClone(source), schedule: { schedulerId: "nightly", data: structuredClone(source) }, reserve: { slots: 1, dollarsMicros: 2000000 } } }),
      checkDispatchRun: async args => { admission.push(args.consumeRate); return {}; },
      enqueueRerun: async () => { enqueues++; return { ok: true, jobId: "cron:nightly:new", queue: "pi-jobs" }; },
    },
  } });
  const agent = await c.cookieFor(AGENT_TOKEN);
  for (const change of [{ flow: "different" }, { model: "new-model" }, { task: "changed task" }, { maxCostUsd: "1" }]) {
    const p = await c.act("rerun", { jobId: "cron:nightly:123" }, agent);
    assert.equal(p.status, 200, p.text);
    source = { ...source, ...change };
    const refused = await c.confirm("rerun", p.json().ticket, agent);
    assert.equal(refused.status, 409, refused.text);
    assert.equal(enqueues, 0);
  }
  assert.ok(admission.every(consume => consume === false), "a changed source never consumes a paid-start allowance");
  const fresh = await c.act("rerun", { jobId: "cron:nightly:123" }, agent);
  assert.equal(fresh.status, 200, fresh.text);
  const applied = await c.confirm("rerun", fresh.json().ticket, agent);
  assert.equal(applied.status, 200, applied.text);
  assert.equal(enqueues, 1); assert.equal(admission.filter(Boolean).length, 1);
});

test("an agent's limit Undo contains only changed caps, never the private scope or unrelated file fields", async () => {
  const { paths } = deployment();
  const scope = "/private/operator-only/project";
  writeFileSync(paths.scopedLimitsPath, JSON.stringify({ version: 1, limits: [{ scope, day: 10, week: 30 }] }));
  const c = await start({ paths }); const agent = await c.cookieFor(AGENT_TOKEN);
  const p = await c.act("limit-edit", { index: 0, limit: { day: 5 } }, agent);
  assert.equal(p.status, 200, p.text); assert.ok(!p.text.includes(scope));
  const done = await c.confirm("limit-edit", p.json().ticket, agent);
  assert.equal(done.status, 200, done.text); assert.ok(!done.text.includes(scope));
  assert.deepEqual(done.json().change.inverse, { action: "limit-edit", body: { index: 0, limit: { day: 10 } } });
  const row = JSON.parse(read(paths.scopedLimitsPath)).limits[0];
  assert.deepEqual([row.scope, row.day, row.week], [scope, 5, 30]);
  const inverse = done.json().change.inverse;
  assert.equal((await c.act(inverse.action, inverse.body, agent)).status, 403, "a private-safe Undo still cannot raise the bound without a person");
});

test("the local start and person-owned answer actions use the same HTTP ticket funnel", async () => {
  const { paths } = deployment();
  let enqueues = 0, adopted = 0, dropped = 0;
  const c = await start({ paths, a: {
    grantsEnv: { PI_DISPATCH_RUN_ROOTS: "/srv/repos", PI_DISPATCH_RUN_PER_HOUR: "3" },
    rm: { ...RM, checkDispatchRun: async () => ({}), enqueueDispatchRun: async () => { enqueues++; return { ok: true, jobId: "local-123" }; } },
    answerer: {
      preview: async (name, params) => ({ plan: { target: params.runId ?? "standing", summary: [name === "standing-answer-add" ? "Adopt reviewed answer" : "Drop draft"], expect: { digest: "a".repeat(64) } } }),
      apply: async name => { if (name === "standing-answer-add") adopted++; else dropped++; return { ok: true }; },
    },
  } });
  const agent = await c.cookieFor(AGENT_TOKEN);
  const p = await c.act("run-enqueue", { folder: "/srv/repos/example", flow: "triage", task: "review tests" }, agent);
  assert.equal(p.status, 200, p.text); assert.equal(enqueues, 0);
  const queued = await c.confirm("run-enqueue", p.json().ticket, agent);
  assert.equal(queued.status, 200, queued.text); assert.equal(enqueues, 1);
  assert.deepEqual(queued.json().change.inverse, { action: "cancel-queued", body: { jobId: "local-123", queue: "pi-jobs" } });
  for (const [name, body] of [["standing-answer-add", { title: "reviewed", text: ANSWER, projects: ["web"], repo: "github:acme/web" }], ["answer-draft-drop", { runId: "gh-source", draftRunId: "gh-draft", digest: "b".repeat(64) }]]) {
    const preview = await c.act(name, body);
    assert.equal(preview.status, 200, preview.text);
    const sent = await c.confirm(name, preview.json().ticket);
    assert.equal(sent.status, 200, sent.text);
    assert.equal((await c.confirm(name, preview.json().ticket)).status, 409);
    assert.equal((await c.act(name, body, agent)).status, 403);
  }
  assert.deepEqual([adopted, dropped], [1, 1]);
});

// Issue #1252: a role's model this host's ChatGPT sign-in does not offer is refused there; a candidate is passed over.
test("a role edit says a model this host's ChatGPT sign-in does not offer, and a candidate it passes over (#1252)", async () => {
  const { paths } = deployment();
  writeFileSync(paths.triggersPath, `${JSON.stringify({ modelRoles: { default: { editor: "anthropic/claude-sonnet-5-5" } }, triggers: [] }, null, 2)}\n`);
  const c = await start({ paths, a: { modelRoles: createModelRoleActions({ paths, env: {}, now: () => T0 }), catalogHeld: () => [{ provider: "openai", kind: "subscription" }] } });
  const single = await c.act("model-role-edit", { scope: "default", role: "editor", model: "openai/gpt-5.4-mini" });
  assert.equal(single.status, 200, single.text);
  assert.match(single.json().summary.join("\n"), /openai\/gpt-5\.4-mini is not offered .*: there, every job in this role's scope is refused \(auth-model-not-offered\), since a role's model joins each job's allowed list/);
  const listed = await c.act("model-role-edit", { scope: "default", role: "editor", model: "openai/gpt-5.4-mini", candidates: ["openai/gpt-6-luna"] });
  assert.equal(listed.status, 200, listed.text);
  const said = listed.json().summary.join("\n");
  assert.match(said, /openai\/gpt-5\.4-mini is not offered .*: there, a role passes it over for its next candidate/);
  assert.doesNotMatch(said, /gpt-6-luna is not offered|refused \(auth-model-not-offered\)/);
});

test("a role edit uses the actual ticket/audit/CAS pipeline, exact Undo and person-only HTTP authority", async () => {
  const { paths } = deployment();
  const original = { modelRoles: { default: { editor: { model: "anthropic/claude-sonnet-5-5" } } }, triggers: [{ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "triage", model: "role:editor" } }] };
  writeFileSync(paths.triggersPath, `${JSON.stringify(original, null, 2)}\n`);
  let previews = 0;
  const real = createModelRoleActions({ paths, env: {}, now: () => T0 });
  const modelRoles = { preview: (...args) => { previews++; return real.preview(...args); }, apply: (...args) => real.apply(...args) };
  const c = await start({ paths, a: { modelRoles } });
  const params = { scope: "default", role: "editor", model: "openai/gpt-5.5" };
  for (const token of [VIEW_TOKEN, AGENT_TOKEN]) {
    const before = previews;
    assert.equal((await c.act("model-role-edit", params, await c.cookieFor(token))).status, 403);
    assert.equal(previews, before, "authority is refused before a private planner read");
  }
  const p = await c.act("model-role-edit", params);
  assert.equal(p.status, 200, p.text);
  assert.deepEqual(JSON.parse(read(paths.triggersPath)), original);
  assert.match(p.json().html, /Person only/);
  assert.match(p.json().summary.join(" "), /Trigger row 1.*next delivery.*Nothing runs now.*Recovery keeps/);
  c.audit.failNext = 1;
  assert.equal((await c.confirm("model-role-edit", p.json().ticket)).status, 500);
  assert.deepEqual(JSON.parse(read(paths.triggersPath)), original);
  const changed = await c.both("model-role-edit", params);
  assert.equal(changed.confirm.status, 200, changed.confirm.text);
  assert.equal(lastWrite(c).kind, "model-role-edit");
  assert.equal((await c.confirm("model-role-edit", changed.preview.ticket)).status, 409);
  assert.equal(JSON.parse(read(paths.triggersPath)).modelRoles.default.editor, params.model);
  const inverse = changed.confirm.json().change.inverse;
  const restored = await c.both(inverse.action, inverse.body);
  assert.equal(restored.confirm.status, 200, restored.confirm.text);
  assert.deepEqual(JSON.parse(read(paths.triggersPath)), original);
  const stale = await c.act("model-role-edit", params);
  writeFileSync(paths.settingsFile, '{"maxTurns":29}');
  assert.equal((await c.confirm("model-role-edit", stale.json().ticket)).status, 409);
  assert.deepEqual(JSON.parse(read(paths.triggersPath)), original);
  const readOnly = await start({ paths, readOnly: true, a: { modelRoles } });
  const before = previews;
  assert.equal((await readOnly.act("model-role-edit", params)).status, 403);
  assert.equal(previews, before);
});

// Only a missing file may start from nothing. One read fails, at the Confirm, and every read after it succeeds: the re-check
// against the preview then passes, which is how a file went from every row to none on a green banner.
for (const [name, body, field] of [
  ["trigger-add", { trigger: { kind: "comment", phrase: "@pi", flow: "fix" } }, "triggersPath"],
  ["trigger-edit", { index: 0, flow: "review" }, "triggersPath"],
  ["trigger-delete", { index: 0 }, "triggersPath"],
  ["pause-window-add", { scope: "acme/web", from: "22:00", to: "23:00" }, "pauseWindowsPath"],
  ["pause-window-delete", { index: 0 }, "pauseWindowsPath"],
]) {
  test(`${name}: a read failing at the Confirm refuses in words that say so, with every row still in the file`, async () => {
    const { paths } = deployment();
    const target = paths[field];
    const before = read(target);
    let armed = false;
    const fs = { ...nodeFs, readFileSync: (path, ...rest) => {
      if (armed && path === target) {
        armed = false;
        throw Object.assign(new Error("EIO"), { code: "EIO" });
      }
      return nodeFs.readFileSync(path, ...rest);
    } };
    const c = await start({ paths, fs });
    const p = await c.act(name, body);
    assert.equal(p.status, 200, p.text);
    armed = true;
    const done = await c.confirm(name, p.json().ticket);
    assert.equal(done.status, 409, done.text);
    assert.match(done.json().error, /could not be read \(EIO\), so its (triggers|windows) cannot be kept; nothing was written/);
    assert.equal(read(target), before);
  });
}

/** A roadmap service over plain state (roadmap-view.mjs's shape): the store's compare and set, and its proposal edit. */
function roadmapFake(state) {
  const by = [];
  return {
    by,
    read: async () => (state.down ? { unreadable: "error" } : structuredClone({ current: state.current, proposal: state.proposal, pins: state.pins, last: null, log: state.log, facts: state.facts, drive: state.drive ?? { journal: [], compared: [], real: null, stopped: null }, asks: state.asks ?? [] })),
    // Issue #1294: a person's ask of the host that keeps the roadmap, as roadmap-asks.mjs keeps one (at most 10).
    ask: async (_p, fields) => {
      if (state.down) return { unreadable: "error" };
      state.asks ??= [];
      if (state.asks.length >= 10) return { outcome: "full" };
      const ask = { v: 1, id: String(state.asks.length + 1).padStart(16, "0"), ...fields, at: "2026-12-08T10:00:00.000Z", state: "pending" };
      state.asks.push(ask);
      return { outcome: "added", ask };
    },
    driveSwitch: async (change, { project, by: who, role = "person" }) => {
      if (state.down) return { unreadable: "error" };
      state.drive ??= { journal: [], compared: [], real: null, stopped: null };
      if (change === "on") state.drive.real = { on: true, by: who, at: "t" };
      if (change === "off") state.drive.real = null;
      if (change === "stop") state.drive.stopped = { by: who, role, at: "t" };
      if (change === "resume") state.drive.stopped = null;
      by.push(`${change}:${project ?? "*"}:${who}:${role}`);
      return { ok: true };
    },
    write: async (_p, { roadmap, expectedId, by: who, row }) => {
      if (state.down) return { unreadable: "error" };
      if ((state.current?.id ?? null) !== expectedId) return { outcome: "stale" };
      state.current = { id: roadmapId(roadmap), roadmap };
      state.log.unshift({ ...row, writer: { kind: "person", by: who } });
      by.push(who);
      return { outcome: "applied", id: state.current.id };
    },
    pin: async (_p, ref, lane) => (state.down ? { unreadable: "error" } : ((state.pins[ref] = lane), { ok: true })),
    unpin: async (_p, ref) => (state.down ? { unreadable: "error" } : (delete state.pins[ref], { ok: true })),
    editProposal: async (_p, change) => {
      if (state.down) return { unreadable: "error" };
      const next = change(state.proposal);
      if (next === state.proposal) return { outcome: "unchanged" };
      state.proposal = next ?? null;
      return { outcome: "applied" };
    },
  };
}

/** Central lists' service over plain state (list-view.mjs's shape): declarations compared by their text, a list's write by its id. */
function listsFake(state) {
  const text = (id) => (state.lists[id] ? JSON.stringify(state.lists[id]) : null);
  return {
    ids: async () => (state.down ? { unreadable: "error" } : { ids: Object.keys(state.lists) }),
    // The list as the worker's reader answers it (known fields alone), beside the stored text an edit compares against.
    declaration: async (id) => (state.down ? { unreadable: "error" } : { list: state.lists[id] ? storedListOf(text(id)) : null, text: text(id) }),
    read: async (id) => {
      if (state.down) return { unreadable: "error" };
      if (!state.lists[id]) return { list: null };
      return structuredClone({ list: storedListOf(text(id)), text: text(id), current: state.records[id] ?? { id: null, roadmap: emptyListRoadmap(id), placed: null }, pins: state.pins[id] ?? {}, facts: state.facts, log: [] });
    },
    add: async (list, by, role) => (state.lists[list.id] ? { outcome: "taken" } : ((state.lists[list.id] = list), state.by.push(`add:${by}:${role}`), { outcome: "added" })),
    edit: async (id, list, expected, by) => (text(id) !== expected ? { outcome: "stale" } : ((state.lists[id] = list), state.by.push(`edit:${by}`), { outcome: "changed" })),
    remove: async (id, expected, by) => (text(id) !== expected ? { outcome: "stale" } : (delete state.lists[id], state.by.push(`delete:${by}`), { outcome: "deleted" })),
    write: async (id, { roadmap, expectedId, by, role }) => {
      if ((state.records[id]?.id ?? null) !== expectedId) return { outcome: "stale" };
      state.records[id] = { id: roadmapId(roadmap), roadmap };
      state.by.push(`write:${by}:${role}`);
      return { outcome: "applied", id: state.records[id].id };
    },
    pin: async (id, ref, lane) => (((state.pins[id] ??= {})[ref] = lane), { ok: true }),
    unpin: async (id, ref) => (delete (state.pins[id] ?? {})[ref], { ok: true }),
  };
}

test("central lists: a person declares, changes and deletes a list; a person or an operator's agent moves and pins its items, judged against its projects' open items", async () => {
  const { paths } = deployment();
  writeFileSync(paths.projectsFile, JSON.stringify({ version: 1, projects: [{ id: "web", members: ["github:acme/web"] }, { id: "api", members: ["github:acme/api"] }, { id: "billing", members: ["github:acme/billing"] }] }));
  const W = (n) => `github:acme/web#${n}`;
  const P = (n) => `github:acme/api#${n}`;
  const state = { lists: {}, records: {}, pins: {}, by: [], down: false, facts: { cut: false, repos: [], items: [W(1), W(2), P(1), P(2)].map((ref) => ({ ref, kind: "issue", project: ref.includes("web") ? "web" : "api" })) } };
  const c = await start({ paths, a: { roadmap: { ...roadmapFake({ current: null, proposal: null, pins: {}, log: [], facts: null }), lists: listsFake(state) } } });
  const agent = await c.cookieFor(AGENT_TOKEN);
  const agentBoth = async (name, body) => {
    const p = await c.act(name, body, agent);
    assert.equal(p.status, 200, `${name} preview: ${p.text}`);
    return { preview: p.json(), confirm: await c.confirm(name, p.json().ticket, agent) };
  };
  const add = { id: "launch", name: "Launch", projects: ["web", "api"], nowLimit: "1" };
  assert.equal((await c.act("list-add", add, await c.cookieFor(VIEW_TOKEN))).status, 403, "a viewer declares nothing");
  assert.equal((await c.act("list-add", add, await c.cookieFor(AGENT_TOKEN))).status, 403, "a declaration is a person's");
  assert.match((await c.act("list-add", { ...add, projects: "web, shop" })).json().error, /projects.json names no project shop; nothing was added/);
  assert.match((await c.act("list-add", { ...add, projects: Array.from({ length: 11 }, (_, i) => `p${i}`) })).json().error, /at most 10 projects/);
  const p = await c.act("list-add", add);
  assert.equal(p.status, 200, p.text);
  assert.equal(p.json().summary[0], "Declare the list Launch (launch)");
  assert.deepEqual(state.lists, {}, "the preview writes nothing");
  const added = await c.confirm("list-add", p.json().ticket);
  assert.equal(added.status, 200, added.text);
  assert.equal(lastWrite(c).kind, "list-add");
  assert.deepEqual(state.lists.launch, { id: "launch", name: "Launch", projects: ["web", "api"], nowLimit: 1 });
  assert.match((await c.act("list-add", add)).json().error, /a list launch is declared already/);
  // A change, its Undo the list as it was; one that changes nothing says so.
  assert.match((await c.act("list-edit", { id: "launch", name: "Launch" })).text, /already says that/);
  const edited = await c.both("list-edit", { id: "launch", projects: ["web", "api", "billing"], nowLimit: "" });
  assert.equal(edited.confirm.status, 200, edited.confirm.text);
  assert.deepEqual(state.lists.launch.projects, ["web", "api", "billing"]);
  assert.equal(state.lists.launch.nowLimit, undefined, "an empty Now limit takes it off");
  assert.deepEqual(edited.confirm.json().change.inverse, { action: "list-edit", body: { id: "launch", name: "Launch", projects: ["web", "api"], goals: "", nowLimit: 1, projectEdits: true } });
  state.lists.launch = { id: "launch", name: "Launch", projects: ["web", "api"], nowLimit: 1 };
  // Moves: an agent too, open items of its projects only, the list's Now limit said, a move that moved since refused.
  const agentMove = await agentBoth("list-move", { list: "launch", ref: W(1), lane: "now" });
  assert.equal(agentMove.confirm.status, 200, agentMove.confirm.text);
  assert.deepEqual(state.records.launch.roadmap.lanes.now, [W(1)]);
  assert.equal(state.records.launch.roadmap.list, "launch");
  assert.match(state.by.at(-1), /^write:.*:agent$/, "recorded as the agent's");
  assert.equal((await c.act("list-move", { list: "launch", places: [{ ref: W(1), lane: null }] }, await c.cookieFor(AGENT_TOKEN))).status, 400, "putting items back is a person's Undo");
  assert.match((await c.act("list-move", { list: "launch", ref: "github:acme/billing#1", lane: "next" })).json().error, /not an open item of list launch as last read/);
  const over = await c.act("list-move", { list: "launch", ref: P(1), lane: "now", position: 1 });
  assert.equal(over.status, 200, over.text);
  assert.ok(over.json().summary.includes("Now then holds 2 items, over the list's limit of 1"));
  const moved = await c.both("list-move", { list: "launch", refs: [P(1), P(2)], lane: "next" });
  assert.equal(moved.confirm.status, 200, moved.confirm.text);
  assert.equal(lastWrite(c).kind, "list-move");
  assert.deepEqual(moved.confirm.json().change.inverse, { action: "list-move", body: { list: "launch", places: [{ ref: P(1), lane: null }, { ref: P(2), lane: null }] } });
  const before = await c.act("list-move", { list: "launch", ref: W(2), lane: "later" });
  state.records.launch = { ...state.records.launch, id: "0".repeat(16) };
  assert.match((await c.confirm("list-move", before.json().ticket)).json().error, /the list changed since this preview/);
  state.records.launch = { ...state.records.launch, id: roadmapId(state.records.launch.roadmap) };
  // Pins: set where the item is, its Undo an unpin.
  const pinned = await c.both("list-pin", { list: "launch", ref: W(1) });
  assert.equal(pinned.confirm.status, 200, pinned.confirm.text);
  assert.deepEqual(state.pins.launch, { [W(1)]: "now" });
  assert.match((await c.act("list-pin", { list: "launch", ref: W(2) })).json().error, /on no lane of list launch/);
  assert.equal((await agentBoth("list-unpin", { list: "launch", ref: W(1) })).confirm.status, 200);
  assert.deepEqual(state.pins.launch, {});
  assert.match((await c.act("list-move", { list: "nope", ref: W(1), lane: "now" })).json().error, /there is no list nope/);
  // A delete is a person's and destructive; its Undo declares the list again.
  assert.equal((await c.act("list-delete", { id: "launch" }, await c.cookieFor(AGENT_TOKEN))).status, 403);
  const del = await c.act("list-delete", { id: "launch" });
  assert.equal(del.json().danger, true);
  const deleted = await c.confirm("list-delete", del.json().ticket);
  assert.equal(deleted.status, 200, deleted.text);
  assert.equal(state.lists.launch, undefined);
  assert.deepEqual(deleted.json().change.inverse, { action: "list-add", body: { id: "launch", name: "Launch", projects: ["web", "api"], nowLimit: 1 } });
  state.down = true;
  assert.equal((await c.act("list-move", { list: "launch", ref: W(1), lane: "now" })).status, 503, "an unanswered read is never no list");
});

test("issue #1346: a list's projectEdits switch is a person's, set by list-add and list-edit, named in the preview and the audit; a person's and an agent's moves still apply on a list whose switch is off", async () => {
  const { paths } = deployment();
  writeFileSync(paths.projectsFile, JSON.stringify({ version: 1, projects: [{ id: "web", members: ["github:acme/web"] }, { id: "api", members: ["github:acme/api"] }] }));
  const W = (n) => `github:acme/web#${n}`;
  const state = { lists: {}, records: {}, pins: {}, by: [], down: false, facts: { cut: false, repos: [], items: [W(1), W(2)].map((ref) => ({ ref, kind: "issue", project: "web" })) } };
  const c = await start({ paths, a: { roadmap: { ...roadmapFake({ current: null, proposal: null, pins: {}, log: [], facts: null }), lists: listsFake(state) } } });
  // Declared off: stored as false, named in the preview, and the console's audit row holds the declaration with it.
  const add = await c.both("list-add", { id: "launch", name: "Launch", projects: ["web", "api"], projectEdits: false });
  assert.equal(add.confirm.status, 200, add.confirm.text);
  assert.ok(add.preview.summary.includes(LIST_PROJECT_EDITS_OFF), add.preview.summary.join(" | "));
  assert.deepEqual(state.lists.launch, { id: "launch", name: "Launch", projects: ["web", "api"], projectEdits: false });
  assert.equal(lastWrite(c).kind, "list-add");
  assert.deepEqual(add.confirm.json().change.inverse, { action: "list-delete", body: { id: "launch" } });
  // Declared on (true as a form sends it, or left out): nothing stored, nothing said.
  const on = await c.both("list-add", { id: "q1", name: "Q1", projects: ["web"], projectEdits: true });
  assert.deepEqual(state.lists.q1, { id: "q1", name: "Q1", projects: ["web"] });
  assert.ok(!on.preview.summary.some((l) => /jobs and residents/.test(l)));
  assert.match((await c.act("list-add", { id: "q2", name: "Q2", projects: ["web"], projectEdits: "no" })).json().error, /projectEdits, when given, is true or false: [^;]*; nothing was added/);
  // A change that leaves the switch out keeps it, off stays off; one that names it says so in one line.
  const renamed = await c.both("list-edit", { id: "launch", name: "Launch week" });
  assert.equal(renamed.confirm.status, 200, renamed.confirm.text);
  assert.equal(state.lists.launch.projectEdits, false, "left out, the switch stays off");
  assert.ok(!renamed.preview.summary.some((l) => /jobs and residents/.test(l)));
  assert.match((await c.act("list-edit", { id: "launch", name: "Launch week", projectEdits: false })).text, /already says that/);
  const turnedOn = await c.both("list-edit", { id: "launch", projectEdits: true });
  assert.ok(turnedOn.preview.summary.includes(LIST_PROJECT_EDITS_GO_ON), turnedOn.preview.summary.join(" | "));
  assert.deepEqual(state.lists.launch, { id: "launch", name: "Launch week", projects: ["web", "api"] }, "on is stored as nothing");
  assert.deepEqual(turnedOn.confirm.json().change.inverse, { action: "list-edit", body: { id: "launch", name: "Launch week", projects: ["web", "api"], goals: "", nowLimit: "", projectEdits: false } }, "its Undo turns it off again");
  const turnedOff = await c.both("list-edit", { id: "launch", projectEdits: false });
  assert.ok(turnedOff.preview.summary.includes(LIST_PROJECT_EDITS_GO_OFF));
  assert.equal(lastWrite(c).kind, "list-edit");
  assert.equal(state.lists.launch.projectEdits, false);
  // People and operators' agents still move and pin the items of a list whose switch is off: it holds jobs and residents alone.
  const moved = await c.both("list-move", { list: "launch", ref: W(1), lane: "now" });
  assert.equal(moved.confirm.status, 200, moved.confirm.text);
  const agent = await c.cookieFor(AGENT_TOKEN);
  const agentMove = await c.act("list-move", { list: "launch", ref: W(2), lane: "next" }, agent);
  assert.equal(agentMove.status, 200, agentMove.text);
  assert.equal((await c.confirm("list-move", agentMove.json().ticket, agent)).status, 200);
  assert.deepEqual([state.records.launch.roadmap.lanes.now, state.records.launch.roadmap.lanes.next], [[W(1)], [W(2)]]);
  const pinned = await c.both("list-pin", { list: "launch", ref: W(1) });
  assert.equal(pinned.confirm.status, 200, pinned.confirm.text);
  assert.deepEqual(state.pins.launch, { [W(1)]: "now" });
});

test("issue #1346: list-edit writes back every field of the stored declaration this console does not know, and the switch with it", async () => {
  const { paths } = deployment();
  writeFileSync(paths.projectsFile, JSON.stringify({ version: 1, projects: [{ id: "web", members: ["github:acme/web"] }, { id: "api", members: ["github:acme/api"] }] }));
  // A later release's console declared it with a field this one does not know.
  const state = { lists: { launch: { id: "launch", name: "Launch", projects: ["web"], projectEdits: false, owner: { team: "ops" }, dropped: [{ project: "docs", at: "2026-12-08T10:00:00.000Z" }] } }, records: {}, pins: {}, by: [], down: false, facts: { cut: false, repos: [], items: [] } };
  const c = await start({ paths, a: { roadmap: { ...roadmapFake({ current: null, proposal: null, pins: {}, log: [], facts: null }), lists: listsFake(state) } } });
  const edited = await c.both("list-edit", { id: "launch", projects: ["web", "api"] });
  assert.equal(edited.confirm.status, 200, edited.confirm.text);
  assert.deepEqual(state.lists.launch, { id: "launch", name: "Launch", projects: ["web", "api"], projectEdits: false, owner: { team: "ops" } }, "the unknown field kept, the switch kept, the notes cleared");
  assert.ok(!edited.preview.summary.some((l) => /owner/.test(l)), "never said: it is not this console's to read");
  // The Undo is a change too, and keeps the field again.
  const back = edited.confirm.json().change.inverse;
  assert.deepEqual(back, { action: "list-edit", body: { id: "launch", name: "Launch", projects: ["web"], goals: "", nowLimit: "", projectEdits: false } });
  assert.equal((await c.both("list-edit", back.body)).confirm.status, 200);
  assert.deepEqual(state.lists.launch.owner, { team: "ops" });
});

test("issue #1254: a person, or an operator's agent, moves, pins, applies and keeps as is through the real pipeline, each judged against the roadmap as it is", async () => {
  const { paths } = deployment();
  const ref = (n) => `github:acme/web#${n}`;
  const roadmap = { version: 1, project: "web", lanes: { now: [ref(1)], next: [ref(2), ref(3)], later: [], notPlanned: [] }, why: {}, forecast: {}, dependsOn: {} };
  const state = {
    current: { id: roadmapId(roadmap), roadmap },
    proposal: { basis: roadmapId(roadmap), roadmap: null, requests: [{ kind: "into-now", ref: ref(3), from: "next", to: "now", why: "it unblocks the release" }], changes: [], at: "2026-12-06T09:00:00.000Z" },
    pins: {},
    log: [],
    facts: { at: "2026-12-06T09:00:00.000Z", cut: false, repos: [{ member: "github:acme/web", state: "read", count: 3 }], items: [1, 2, 3].map((n) => ({ ref: ref(n), kind: "issue", blockedBy: [], blocks: [], parent: null, children: [], closes: [] })) },
    down: false,
  };
  const fake = roadmapFake(state);
  const c = await start({ paths, a: { roadmap: fake } });
  const move = { project: "web", ref: ref(2), lane: "now" };
  assert.equal((await c.act("roadmap-move", move, await c.cookieFor(VIEW_TOKEN))).status, 403, "a viewer cannot move");
  // An operator's agent moves as a person does (the owner's decision, 8 Dec), recorded as the agent's.
  const agentMove = await c.act("roadmap-move", move, await c.cookieFor(AGENT_TOKEN));
  assert.equal(agentMove.status, 200, agentMove.text);
  const p = await c.act("roadmap-move", move);
  assert.equal(p.status, 200, p.text);
  assert.equal(state.current.roadmap.lanes.now.length, 1, "the preview writes nothing");
  assert.equal(p.json().summary[0], "Move github:acme/web#2 from Next to Now on web's roadmap");
  assert.doesNotMatch(p.json().html, /->|\u2192/);
  const moved = await c.both("roadmap-move", move);
  assert.equal(moved.confirm.status, 200, moved.confirm.text);
  assert.equal(lastWrite(c).kind, "roadmap-move");
  assert.deepEqual(state.current.roadmap.lanes.now, [ref(1), ref(2)]);
  // Issue #1294: its Undo puts it back in its lane at its place.
  assert.deepEqual(moved.confirm.json().change.inverse, { action: "roadmap-move", body: { project: "web", ref: ref(2), lane: "next", position: 1 } });
  assert.equal(fake.by.at(-1), "alice", "the person as the session names them");
  // A roadmap that moved between the preview and the confirm is never written over.
  const before = await c.act("roadmap-move", { project: "web", ref: ref(1), lane: "later" });
  state.current = { id: "0".repeat(16), roadmap: state.current.roadmap };
  const stale = await c.confirm("roadmap-move", before.json().ticket);
  assert.equal(stale.status, 409, stale.text);
  assert.match(stale.json().error, /the roadmap changed since this preview/);
  state.current = { id: roadmapId(state.current.roadmap), roadmap: state.current.roadmap };
  assert.match((await c.act("roadmap-move", { project: "web", ref: "github:acme/web#99", lane: "now" })).json().error, /not an open item of web as last read/);
  // A pin, and a request about the pinned item refused until it comes off.
  assert.equal((await c.both("roadmap-pin", { project: "web", ref: ref(3) })).confirm.status, 200);
  assert.equal(state.pins[ref(3)], "next");
  assert.match((await c.act("roadmap-apply", { project: "web", request: 1 })).json().error, /is pinned to Next; take its pin off first/);
  assert.equal((await c.both("roadmap-unpin", { project: "web", ref: ref(3) })).confirm.status, 200);
  assert.equal(state.pins[ref(3)], undefined);
  // The request applies, and is then settled.
  const applied = await c.both("roadmap-apply", { project: "web", request: 1 });
  assert.equal(applied.confirm.status, 200, applied.confirm.text);
  assert.equal(lastWrite(c).kind, "roadmap-apply");
  assert.ok(state.current.roadmap.lanes.now.includes(ref(3)));
  assert.equal(state.proposal, null, "its one request settled, nothing is left of it");
  // An advise-mode proposal made on another roadmap is refused; one made on this one is kept as is with Keep as is.
  state.proposal = { basis: "f".repeat(16), roadmap: { ...roadmap }, changes: [], at: "2026-12-06T10:00:00.000Z" };
  assert.match((await c.act("roadmap-apply", { project: "web" })).json().error, /the roadmap changed since this proposal was made/);
  const kept = await c.both("roadmap-dismiss", { project: "web" });
  assert.equal(kept.confirm.status, 200, kept.confirm.text);
  assert.equal(lastWrite(c).kind, "roadmap-dismiss");
  assert.equal(state.proposal, null);
  assert.equal((await c.act("roadmap-dismiss", { project: "web" })).json().unchanged, true, "nothing waits: nothing to confirm");
  // The settings are projects.json's: drive is its shadow (it starts nothing), and keep with narrower changes alone is written.
  assert.match((await c.act("roadmap-settings", { project: "web", mode: "drive" })).json().summary.join(" "), /drive records what it would start \(its shadow\); it starts nothing/);
  const set = await c.both("roadmap-settings", { project: "web", mode: "keep", goals: "Ship the checkout", aloneSet: "1", "alone-reorder": true });
  assert.equal(set.confirm.status, 200, set.confirm.text);
  const file = JSON.parse(readFileSync(paths.projectsFile, "utf8"));
  assert.equal(file.version, 2, "a roadmap block needs version 2");
  assert.deepEqual(file.projects[0].roadmap, { mode: "keep", goals: "Ship the checkout", nowLimit: 2, movesPerUpdate: 3, alone: ["reorder"] });
  // Settled by what it is, never by its number: a dismiss previewed on #2 removes that request after another person
  // dismissed #1 in between, and an Apply of a request settled since is refused.
  const req = (n, to) => ({ kind: "next-later", ref: ref(n), from: "next", to });
  state.current = { id: roadmapId(roadmap), roadmap };
  state.proposal = { basis: state.current.id, roadmap: null, requests: [req(1, "later"), req(2, "later"), req(3, "later")], changes: [], at: "2026-12-06T11:00:00.000Z" };
  const second = await c.act("roadmap-dismiss", { project: "web", request: 2 });
  assert.equal((await c.both("roadmap-dismiss", { project: "web", request: 1 })).confirm.status, 200);
  assert.equal((await c.confirm("roadmap-dismiss", second.json().ticket)).status, 200);
  assert.deepEqual(state.proposal.requests.map((r) => r.ref), [ref(3)], "the second request went, the third stayed");
  const third = await c.act("roadmap-apply", { project: "web", request: 1 });
  state.proposal = { ...state.proposal, requests: [] };
  const gone = await c.confirm("roadmap-apply", third.json().ticket);
  assert.equal(gone.status, 409, gone.text);
  assert.match(gone.json().error, /settled or replaced since the preview/);
  // An advise proposal applied whole leaves its proposed goals for the person, as a goals request.
  state.current = { id: roadmapId(roadmap), roadmap };
  state.proposal = { basis: state.current.id, roadmap: { ...roadmap, lanes: { ...roadmap.lanes, now: [ref(2)], next: [ref(1), ref(3)] } }, goalsProposal: "Ship the checkout first", changes: [], at: "2026-12-06T12:00:00.000Z" };
  assert.equal((await c.both("roadmap-apply", { project: "web" })).confirm.status, 200);
  assert.deepEqual(state.proposal.requests, [{ kind: "goals", text: "Ship the checkout first" }]);
  // A project set to drive by hand keeps it, and its limits still change from the console.
  writeFileSync(paths.projectsFile, JSON.stringify({ version: 2, projects: [{ id: "web", members: ["github:acme/web"], roadmap: { mode: "drive", nowLimit: 2 } }] }));
  const limits = await c.act("roadmap-settings", { project: "web", mode: "drive", nowLimit: "3" });
  assert.equal(limits.status, 200, limits.text);
  // A Valkey that does not answer the preview's read changes nothing, and says so.
  state.down = true;
  const down = await c.act("roadmap-pin", { project: "web", ref: ref(1) });
  assert.equal(down.status, 503, down.text);
  assert.match(down.json().error, /did not answer the read of this roadmap/);
});

test("issue #1294: a move to a place, several at once, overNow beside the sentence, and an Undo that puts each back where it was", async () => {
  const { paths } = deployment();
  writeFileSync(paths.projectsFile, JSON.stringify({ version: 2, projects: [{ id: "web", members: ["github:acme/web"], roadmap: { mode: "keep", nowLimit: 2 } }] }));
  const ref = (n) => `github:acme/web#${n}`;
  const roadmap = { version: 1, project: "web", lanes: { now: [ref(1)], next: [ref(2), ref(3), ref(4)], later: [ref(5), ref(6)], notPlanned: [] }, why: {}, forecast: {}, dependsOn: {} };
  const state = { current: { id: roadmapId(roadmap), roadmap }, proposal: null, pins: { [ref(5)]: "later" }, log: [], facts: { at: "2026-12-08T09:00:00.000Z", cut: false, repos: [{ member: "github:acme/web", state: "read", count: 7 }], items: [1, 2, 3, 4, 5, 6, 7].map((n) => ({ ref: ref(n), kind: "issue", blockedBy: [], blocks: [], parent: null, children: [], closes: [] })) }, down: false };
  const fake = roadmapFake(state);
  const c = await start({ paths, a: { roadmap: fake } });
  const lanes = () => ({ ...state.current.roadmap.lanes });
  // Within a lane, above an item: the preview says where it stands, and overNow is false.
  const up = await c.act("roadmap-move", { project: "web", ref: ref(4), lane: "next", above: ref(2) });
  assert.equal(up.status, 200, up.text);
  assert.equal(up.json().overNow, false);
  assert.deepEqual(up.json().summary.slice(0, 2), [`Move ${ref(4)} within Next on web's roadmap`, "It then stands at 1 of 3 in Next"]);
  const done = await c.confirm("roadmap-move", up.json().ticket);
  assert.equal(done.status, 200, done.text);
  assert.deepEqual(lanes().next, [ref(4), ref(2), ref(3)]);
  assert.deepEqual(done.json().change.inverse, { action: "roadmap-move", body: { project: "web", ref: ref(4), lane: "next", position: 3 } });
  // Its Undo, as the board sends it (a position as text, as a form's hidden field holds it), puts it back.
  assert.equal((await c.both("roadmap-move", { ...done.json().change.inverse.body, position: "3" })).confirm.status, 200);
  assert.deepEqual(lanes().next, [ref(2), ref(3), ref(4)]);
  // Several from two lanes to the top of Next, a pin going with its item; the log row keeps each change.
  const many = await c.both("roadmap-move", { project: "web", refs: [ref(6), ref(5)], lane: "next", position: 1 });
  assert.equal(many.confirm.status, 200, many.confirm.text);
  assert.deepEqual(lanes().next, [ref(6), ref(5), ref(2), ref(3), ref(4)]);
  assert.deepEqual(lanes().later, []);
  assert.equal(state.pins[ref(5)], "next", "the pin goes with it");
  assert.deepEqual(state.log[0].changes.map((x) => [x.ref, x.from, x.to]), [[ref(6), "later", "next"], [ref(5), "later", "next"]]);
  assert.equal(many.confirm.json().change.summary, "Moved 2 items to Next");
  const inverse = many.confirm.json().change.inverse;
  assert.deepEqual(inverse, { action: "roadmap-move", body: { project: "web", places: [{ ref: ref(6), lane: "later", position: 2 }, { ref: ref(5), lane: "later", position: 1 }] } });
  // Judged against the roadmap as it is then: Next changed in between, and each still goes back to its place in Later.
  assert.equal((await c.both("roadmap-move", { project: "web", ref: ref(3), lane: "next", position: 1 })).confirm.status, 200);
  const back = await c.both("roadmap-move", inverse.body);
  assert.equal(back.confirm.status, 200, back.confirm.text);
  assert.deepEqual(lanes(), { now: [ref(1)], next: [ref(3), ref(2), ref(4)], later: [ref(5), ref(6)], notPlanned: [] });
  assert.equal(state.pins[ref(5)], "later", "and its pin with it");
  assert.equal(back.confirm.json().change.summary, "Put 2 items back where they were");
  // An item no lane held: its Undo takes it off the lanes again (lane null).
  const added = await c.both("roadmap-move", { project: "web", ref: ref(7), lane: "later", position: 1 });
  assert.deepEqual(added.confirm.json().change.inverse, { action: "roadmap-move", body: { project: "web", ref: ref(7), lane: null } });
  assert.equal((await c.both("roadmap-move", added.confirm.json().change.inverse.body)).confirm.status, 200);
  assert.deepEqual(lanes().later, [ref(5), ref(6)]);
  // Past the Now limit: overNow is true, and the sentence says so beside it.
  const over = await c.act("roadmap-move", { project: "web", refs: [ref(2), ref(4)], lane: "now" });
  assert.equal(over.json().overNow, true);
  assert.match(over.json().summary.join(" "), /Now then holds 3 items, over the project's limit of 2/);
  // Refused by name before anything is read: two places, ref beside refs, places beside a lane, a field it does not take.
  for (const [body, said] of [[{ project: "web", ref: ref(2), lane: "next", position: 1, below: ref(3) }, /say where in the lane once/], [{ project: "web", ref: ref(2), refs: [ref(3)], lane: "next" }, /not both/], [{ project: "web", places: [{ ref: ref(2), lane: "next" }], lane: "next" }, /places puts items back where they were, alone/], [{ project: "web", refs: [], lane: "next" }, /refs must list 1 to 20 items/], [{ project: "web", ref: ref(2), lane: "next", position: 0 }, /position must be a place in the lane, from 1/], [{ project: "web", places: [{ ref: ref(2), lane: null, position: 1 }] }, /a place off the lanes has no position/], [{ project: "web", ref: ref(2), lane: "next", after: ref(3) }, /after is not one of them/]]) {
    const r = await c.act("roadmap-move", body);
    assert.equal(r.status, 400, `${JSON.stringify(body)}: ${r.text}`);
    assert.match(r.json().error, said);
  }
  // The fleet chat's tool, and an agent's: a place in the lane as a person's; the Undo's places are the console's alone.
  const tool = { paths, env: {}, grantsEnv: {}, granted: true, audit: { append() {} }, actor: { name: "automation", role: "agent", session: null }, roadmap: fake, fleet: {} };
  assert.equal((await executeToolAction("dispatch_roadmap_move", { project: "web", ref: ref(4), lane: "next", above: ref(3) }, {}, tool)).applied, true);
  assert.deepEqual(lanes().next, [ref(4), ref(3), ref(2)]);
  await assert.rejects(executeToolAction("dispatch_roadmap_move", { project: "web", places: [{ ref: ref(4), lane: "next", position: 3 }] }, {}, tool), /putting items back is the Roadmap tab's Undo/);
  await assert.rejects(executeToolAction("dispatch_roadmap_move", { project: "web", ref: ref(4), lane: null }, {}, tool), /putting items back is the Roadmap tab's Undo/);
  assert.deepEqual(lanes().next, [ref(4), ref(3), ref(2)], "nothing moved");
  // An agent token on the console's own route: a move into a lane as a person's, never the Undo's places nor off the lanes.
  const agent = await c.cookieFor(AGENT_TOKEN);
  for (const body of [{ project: "web", places: [{ ref: ref(4), lane: "next", position: 3 }] }, { project: "web", ref: ref(4), lane: null }]) {
    const r = await c.act("roadmap-move", body, agent);
    assert.equal(r.status, 400, `${JSON.stringify(body)}: ${r.text}`);
    assert.match(r.json().error, /^roadmap-move preview refused/, "an agent reads the short word, as every refusal it gets");
  }
  assert.deepEqual(lanes().next, [ref(4), ref(3), ref(2)], "nothing moved");
});


test("issue #1294: an item added by its reference or address, at once where the last read holds it, else asked of the host that keeps the roadmap", async () => {
  const { paths } = deployment();
  writeFileSync(paths.projectsFile, JSON.stringify({ version: 2, projects: [{ id: "web", members: ["github:acme/web", "github:acme/api", "azure:Proj/repo"], roadmap: { mode: "keep", nowLimit: 1 } }, { id: "solo", members: ["github:acme/solo"], roadmap: { mode: "keep", nowLimit: 2 } }] }));
  writeFileSync(paths.triggersPath, JSON.stringify({ triggers: [{ on: { type: "cron", id: "roadmap-web", schedule: "0 6 * * *" }, run: { kind: "local", folder: "/srv/web", flow: "roadmap-keeper", roadmap: { project: "web" } } }] }));
  const ref = (n) => `github:acme/web#${n}`;
  const roadmap = { version: 1, project: "web", lanes: { now: [ref(1)], next: [ref(2)], later: [], notPlanned: [] }, why: {}, forecast: {}, dependsOn: {} };
  const state = { current: { id: roadmapId(roadmap), roadmap }, proposal: null, pins: {}, log: [], facts: { at: "2026-12-08T09:00:00.000Z", cut: false, repos: [{ member: "github:acme/web", state: "read", count: 3 }], items: [1, 2, 3].map((n) => ({ ref: ref(n), member: "github:acme/web", kind: "issue", blockedBy: [], blocks: [], parent: null, children: [], closes: [] })) }, asks: [], down: false };
  const fake = roadmapFake(state);
  const c = await start({ paths, a: { roadmap: fake } });
  assert.equal((await c.act("roadmap-add", { project: "web", item: "web#3", lane: "next" }, await c.cookieFor(VIEW_TOKEN))).status, 403, "a viewer adds nothing");
  // In the last read: placed at once, as a move onto the roadmap, its Undo off the lanes again.
  const now = await c.act("roadmap-add", { project: "web", item: "https://github.com/acme/web/issues/3", lane: "next", position: "1" });
  assert.equal(now.status, 200, now.text);
  assert.deepEqual(now.json().summary.slice(0, 2), [`Add ${ref(3)} to Next on web's roadmap`, "It then stands at 1 of 2 in Next"]);
  assert.equal(now.json().overNow, false);
  const placed = await c.confirm("roadmap-add", now.json().ticket);
  assert.equal(placed.status, 200, placed.text);
  assert.deepEqual(state.current.roadmap.lanes.next, [ref(3), ref(2)]);
  assert.deepEqual(state.log[0], { outcome: "applied", kind: "person-move", ref: ref(3), from: null, to: "next", ask: "add", writer: { kind: "person", by: "alice" } });
  assert.equal(lastWrite(c).kind, "roadmap-add");
  assert.deepEqual(placed.json().change.inverse, { action: "roadmap-move", body: { project: "web", ref: ref(3), lane: null } });
  assert.equal(placed.json().change.summary, `Added ${ref(3)} to Next`);
  assert.deepEqual(state.asks, [], "nothing asked of a host");
  // #n could be several repositories' item: the person says which; a repository named takes it.
  assert.match((await c.act("roadmap-add", { project: "web", item: "#40", lane: "later" })).json().error, /could be an item of github:acme\/web or github:acme\/api or azure:Proj\/repo: say which repository/);
  // Not in the last read: asked of the host that keeps the roadmap, which reads it, then places it.
  const ask = await c.act("roadmap-add", { project: "web", item: "#40", repository: "github:acme/api", lane: "now" });
  assert.equal(ask.status, 200, ask.text);
  assert.match(ask.json().summary.join(" "), /github:acme\/api#40 to Now on web's roadmap .*It is not in the last read of web's items \(one opened since, or one past the read's 200 items\), so the host that keeps the roadmap reads it on github:acme\/api, then puts it at the end of Now as your move/);
  assert.equal(ask.json().overNow, true, "Now holds 1 of 1 already: past its limit, so the board shows this preview first");
  assert.match(ask.json().summary.join(" "), /Now then holds 2 items, over the project's limit of 1/);
  const asked = await c.confirm("roadmap-add", ask.json().ticket);
  assert.equal(asked.status, 200, asked.text);
  assert.deepEqual(state.asks.map(({ kind, ref: r, member, lane, position, above, below, by, role }) => ({ kind, ref: r, member, lane, position, above, below, by, role })), [{ kind: "add", ref: "github:acme/api#40", member: "github:acme/api", lane: "now", position: null, above: null, below: null, by: "alice", role: "person" }]);
  assert.equal(asked.json().change.inverse ?? null, null, "no Undo until the host has placed it");
  assert.match(asked.json().change.summary, /Asked the host that keeps web's roadmap to read github:acme\/api#40 and add it to Now/);
  assert.equal(state.current.roadmap.lanes.now.length, 1, "the console places nothing it did not read");
  // An operator's agent adds as a person does (unattended), recorded as the agent's.
  const agent = await c.act("roadmap-add", { project: "web", item: "acme/web#9", lane: "later" }, await c.cookieFor(AGENT_TOKEN));
  assert.equal(agent.status, 200, agent.text);
  // No host keeps a roadmap with no cron trigger, so nothing outside the last read is asked of one; refusals by name.
  assert.match((await c.act("roadmap-add", { project: "solo", item: "#5", lane: "next" })).json().error, /github:acme\/solo#5 is not in the last read of solo's items, and no cron trigger keeps solo's roadmap/);
  for (const [body, said] of [[{ project: "web", item: "fix the export", lane: "next" }, /name the item as #1589/], [{ project: "web", item: "other#4", lane: "next" }, /names no repository of this project/], [{ project: "web", item: "#4", repository: "github:acme/nope", lane: "next" }, /is not one of the project's repositories/], [{ project: "web", item: "#4", lane: "sideways" }, /lane must be one of/], [{ project: "web", item: "web#3", lane: "next", position: 1, above: ref(2) }, /say where in the lane once/], [{ project: "web", item: "web#3", lane: "next", ref: ref(3) }, /ref is not one of them/]]) {
    const r = await c.act("roadmap-add", body);
    assert.ok(r.status === 400 || r.status === 409, `${JSON.stringify(body)}: ${r.text}`);
    assert.match(r.json().error, said, JSON.stringify(body));
  }
  // The fleet chat's tool, an agent's: added at once (an ask here, the item not in the last read).
  const tool = { paths, env: {}, grantsEnv: {}, granted: true, audit: { append() {} }, actor: { name: "automation", role: "agent", session: null }, roadmap: fake, fleet: {} };
  assert.equal((await executeToolAction("dispatch_roadmap_add", { project: "web", item: "web#41", lane: "later" }, {}, tool)).applied, true);
  assert.deepEqual([state.asks.at(-1).ref, state.asks.at(-1).role], [ref(41), "agent"]);
});

test("issue #1294: a new item is made only through a preview that shows what is written and where, refused on Azure DevOps and where no host keeps the roadmap", async () => {
  const { paths } = deployment();
  writeFileSync(paths.projectsFile, JSON.stringify({ version: 2, projects: [{ id: "web", members: ["github:acme/web", "gitlab:grp/ui", "azure:Proj/repo"], roadmap: { mode: "keep", nowLimit: 2 } }, { id: "off", members: ["github:acme/off"], roadmap: { mode: "off" } }] }));
  writeFileSync(paths.triggersPath, JSON.stringify({ triggers: [{ on: { type: "cron", id: "roadmap-web", schedule: "0 6 * * *" }, run: { kind: "local", folder: "/srv/web", flow: "roadmap-keeper", roadmap: { project: "web" } } }] }));
  const roadmap = { version: 1, project: "web", lanes: { now: [], next: [], later: [], notPlanned: [] }, why: {}, forecast: {}, dependsOn: {} };
  const state = { current: { id: roadmapId(roadmap), roadmap }, proposal: null, pins: {}, log: [], facts: null, asks: [], down: false };
  const fake = roadmapFake(state);
  const c = await start({ paths, a: { roadmap: fake } });
  const body = { project: "web", repository: "gitlab:grp/ui", title: "  Retry exports on 429 ", body: "Back off, then try again.\r\nAt most three times.", lane: "next", position: "1" };
  const p = await c.act("roadmap-make", body);
  assert.equal(p.status, 200, p.text);
  assert.deepEqual(p.json().summary.slice(0, 3), ["Make an issue on gitlab:grp/ui and put it in Next on web's roadmap", "Title: Retry exports on 429", "Description: as below, 46 bytes, as you wrote it"]);
  assert.match(p.json().summary.join(" "), /Opened on gitlab:grp\/ui with pi-dispatch's own identity \(the jobs' GitLab token\), and recorded as yours/);
  assert.match(p.json().summary.join(" "), /the issue stays open on the forge, since nothing is deleted on a forge/);
  assert.match(p.json().html, /Title: <b>Retry exports on 429<\/b>/);
  assert.match(p.json().html, /<span class="d-ctx">Back off, then try again\.<\/span><span class="d-ctx">At most three times\.<\/span>/, "the description exactly as it is written, line by line");
  assert.equal(p.json().agent.mode, "confirm");
  assert.match(p.json().html, /No undo: once it is made and placed, its line under the board offers Undo/);
  assert.deepEqual(state.asks, [], "a preview asks nothing");
  const made = await c.confirm("roadmap-make", p.json().ticket);
  assert.equal(made.status, 200, made.text);
  assert.equal(lastWrite(c).kind, "roadmap-make");
  assert.deepEqual(state.asks.map(({ kind, member, title, body: text, lane, position, by, role }) => ({ kind, member, title, body: text, lane, position, by, role })), [{ kind: "make", member: "gitlab:grp/ui", title: "Retry exports on 429", body: "Back off, then try again.\nAt most three times.", lane: "next", position: 1, by: "alice", role: "person" }]);
  // Making writes on the forge: an agent's token proposes, never makes (policy confirm).
  assert.equal((await c.act("roadmap-make", body, await c.cookieFor(AGENT_TOKEN))).status, 403);
  const tool = { paths, env: {}, grantsEnv: {}, granted: true, audit: { append() {} }, actor: { name: "automation", role: "agent", session: null }, roadmap: fake, fleet: {} };
  await assert.rejects(executeToolAction("dispatch_roadmap_make", { project: "web", repository: "github:acme/web", title: "T", lane: "next" }, {}, tool), /roadmap-make is confirm/);
  assert.equal(state.asks.length, 1, "nothing more was asked");
  for (const [b, said] of [
    [{ ...body, repository: "azure:Proj/repo" }, /Azure DevOps has no lab yet, so pi-dispatch makes no work item there/],
    [{ ...body, repository: undefined }, /web has several repositories: say which one to make the item on \(github:acme\/web, gitlab:grp\/ui, azure:Proj\/repo\)/],
    [{ ...body, repository: "github:acme/other" }, /github:acme\/other is not one of web's repositories/],
    [{ ...body, project: "off", repository: undefined }, /off's roadmap is off, so no host keeps it to make it/],
    [{ ...body, title: "two\nlines" }, /title must be the new item's title, one line of 1 to 256 characters/],
    [{ ...body, title: "x".repeat(257) }, /one line of 1 to 256 characters/],
    [{ ...body, body: "x".repeat(8193) }, /body must be at most 8 KiB/],
    [{ ...body, above: "github:acme/web#1" }, /above is not one of them/],
  ]) {
    const r = await c.act("roadmap-make", Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)));
    assert.ok(r.status === 400 || r.status === 409, `${JSON.stringify(b).slice(0, 80)}: ${r.text}`);
    assert.match(r.json().error, said, JSON.stringify(b).slice(0, 80));
  }
  // No trigger keeps the roadmap: no host would make it.
  writeFileSync(paths.triggersPath, JSON.stringify({ triggers: [] }));
  assert.match((await c.act("roadmap-make", body)).json().error, /no cron trigger keeps web's roadmap \(run.roadmap with this project\), so no host would make it/);
  assert.equal(state.asks.length, 1);
});

test("issue #1228: anyone stops all merging through the real pipeline, a person alone resumes it, each audited, and a Valkey that does not answer changes nothing", async () => {
  const { paths } = deployment();
  let stop = null;
  let down = false;
  const mergeGate = {
    stopOf: async () => (down ? { unreadable: "error" } : { row: stop }),
    setStop: async (by, at) => (down ? { unreadable: "error" } : ((stop = { by, at }), { ok: true })),
    clearStop: async () => (down ? { unreadable: "error" } : ((stop = null), { ok: true })),
  };
  const c = await start({ paths, a: { mergeGate } });
  assert.equal((await c.act("merge-gate-stop", {}, await c.cookieFor(VIEW_TOKEN))).status, 403, "a viewer cannot stop");
  const agentStop = await c.act("merge-gate-stop", {}, await c.cookieFor(AGENT_TOKEN));
  assert.equal(agentStop.status, 200, `an agent may stop: ${agentStop.text}`);
  const p = await c.act("merge-gate-stop", {});
  assert.equal(p.status, 200, p.text);
  assert.equal(stop, null, "the preview writes nothing");
  assert.match(p.json().summary[0], /on every worker, the merge gate merges nothing/);
  assert.doesNotMatch(p.json().html, /->|\u2192/);
  const done = await c.both("merge-gate-stop", {});
  assert.equal(done.confirm.status, 200, done.confirm.text);
  assert.equal(lastWrite(c).kind, "merge-gate-stop");
  assert.equal(stop.by, "alice", "who stopped it, as the session names them");
  assert.equal((await c.act("merge-gate-stop", {})).json().unchanged, true, "already stopped: nothing to confirm");
  assert.equal((await c.act("merge-gate-resume", {}, await c.cookieFor(AGENT_TOKEN))).status, 403, "only a person resumes");
  const back = await c.both("merge-gate-resume", {});
  assert.equal(back.confirm.status, 200, back.confirm.text);
  assert.equal(lastWrite(c).kind, "merge-gate-resume");
  assert.equal(stop, null);
  // A resume previewed before someone stops again clears nothing: it names the stop it read.
  await c.both("merge-gate-stop", {});
  const stale = await c.act("merge-gate-resume", {});
  stop = { by: "someone-else", at: Date.now() + 1000 };
  const late = await c.confirm("merge-gate-resume", stale.json().ticket);
  assert.notEqual(late.status, 200, late.text);
  assert.equal(stop.by, "someone-else", "the newer stop holds");
  down = true;
  const unread = await c.act("merge-gate-stop", {});
  assert.equal(unread.status, 503, "a stop that cannot be read is not previewed as not stopped");
});

test("issue #834: a person turns a merge grant's shadow off and back through the real pipeline, audited, with its Undo; nobody else can", async () => {
  const { paths } = deployment();
  const grant = { mode: "shadow", paths: ["docs/**"], maxFiles: 10, maxLines: 300 };
  writeFileSync(paths.triggersPath, `${JSON.stringify({ version: 17, triggers: [{ on: { type: "cron", id: "docs", pattern: "0 3 * * *" }, run: { kind: "github", repository: "acme/web", flow: "tidy-docs", task: "x", mergeGrant: grant } }] }, null, 2)}\n`);
  const bytes = read(paths.triggersPath);
  const mergeGrantMode = createMergeGrantModeActions({ paths, now: () => T0 });
  const c = await start({ paths, a: { mergeGrantMode } });
  const body = { index: 0, pageDigest: triggerEntryDigest(JSON.parse(bytes).triggers[0]) };
  for (const token of [VIEW_TOKEN, AGENT_TOKEN]) assert.equal((await c.act("merge-grant-on", body, await c.cookieFor(token))).status, 403);
  const readOnly = await start({ paths, readOnly: true, a: { mergeGrantMode } });
  assert.equal((await readOnly.act("merge-grant-on", body)).status, 403);
  const p = await c.act("merge-grant-on", body);
  assert.equal(p.status, 200, p.text);
  assert.equal(read(paths.triggersPath), bytes, "the preview writes nothing");
  const preview = p.json();
  assert.equal(preview.danger, true, "turning shadow off is the destructive one");
  assert.equal(preview.confirmLabel, "Turn shadow off for trigger row 1");
  assert.match(preview.html, /Person only/);
  assert.match(preview.html, /class="diff/, "the file before and after, in the bar");
  assert.match(preview.summary[0], /merges it with the merge identity/);
  assert.doesNotMatch(preview.html, /->|\u2192/);
  const done = await c.both("merge-grant-on", body);
  assert.equal(done.confirm.status, 200, done.confirm.text);
  assert.equal(lastWrite(c).kind, "merge-grant-on");
  assert.equal(lastWrite(c).outcome, "ok");
  assert.equal(JSON.parse(read(paths.triggersPath)).triggers[0].run.mergeGrant.mode, "merge");
  const change = done.confirm.json().change;
  assert.equal(change.inverse.action, "merge-grant-shadow");
  assert.equal(change.inverse.body.pageDigest, triggerEntryDigest(JSON.parse(read(paths.triggersPath)).triggers[0]), "the Undo names the entry as it is now");
  const back = await c.both(change.inverse.action, change.inverse.body);
  assert.equal(back.confirm.status, 200, back.confirm.text);
  assert.equal(back.preview.danger, false);
  assert.equal(lastWrite(c).kind, "merge-grant-shadow");
  assert.equal(JSON.parse(read(paths.triggersPath)).triggers[0].run.mergeGrant.mode, "shadow");
  const again = await c.act("merge-grant-shadow", { index: 0, pageDigest: triggerEntryDigest(JSON.parse(read(paths.triggersPath)).triggers[0]) });
  assert.equal(again.json().unchanged, true, "already in shadow: nothing to confirm");
});

test("issue #1309: a trigger's follow-ups and a project's opt-out are a person's, through the real pipeline: on is a paid confirm, off says it may apply at once, and each Undo is the other", async () => {
  const { paths } = deployment();
  const entry = { on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "fix", resume: true, maxCostUsd: "2.00", followUp: { mode: "shadow" } } };
  writeFileSync(paths.triggersPath, `${JSON.stringify({ triggers: [entry] }, null, 2)}\n`);
  writeFileSync(paths.projectsFile, `${JSON.stringify({ version: 1, projects: [{ id: "web", members: ["github:acme/web"] }] }, null, 2)}\n`);
  const a = { fileForms: createFileFormActions({ paths, now: () => T0 }) };
  const c = await start({ paths, a });
  const readOnly = await start({ paths, readOnly: true, a });
  const digest = () => triggerEntryDigest(JSON.parse(read(paths.triggersPath)).triggers[0]);
  const follow = { index: 0, pageDigest: digest(), mode: "on" };
  for (const [name, body] of [["trigger-follow-up", follow], ["project-follow-ups", { project: "web", on: false }]]) {
    for (const token of [VIEW_TOKEN, AGENT_TOKEN]) assert.equal((await c.act(name, body, await c.cookieFor(token))).status, 403, `${name}: an operator alone`);
    assert.equal((await readOnly.act(name, body)).status, 403, `${name}: not on a read-only console`);
  }
  const bytes = read(paths.triggersPath);
  const p = await c.act("trigger-follow-up", follow);
  assert.equal(p.status, 200, p.text);
  assert.equal(read(paths.triggersPath), bytes, "the preview writes nothing");
  assert.deepEqual([p.json().paid, p.json().danger, p.json().atOnce, p.json().confirmLabel], [true, false, false, "Turn on for up to $2.00 each"]);
  assert.match(p.json().html, /class="confirm confirm--paid"/);
  assert.match(p.json().html, /<p class="confirm__note">Each holds 1 job slot and up to \$2\.00 before its first token/);
  const on = await c.both("trigger-follow-up", follow);
  assert.equal(on.confirm.status, 200, on.confirm.text);
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).outcome], ["trigger-edit", "ok"]);
  assert.equal(JSON.parse(read(paths.triggersPath)).triggers[0].run.followUp.mode, "on");
  const off = await c.both("trigger-follow-up", { index: 0, pageDigest: digest(), mode: "off" });
  assert.deepEqual([off.preview.paid, off.preview.atOnce, off.confirm.status], [false, true, 200]);
  const back = off.confirm.json().change.inverse;
  assert.deepEqual([back.action, (await c.act(back.action, back.body)).json().paid], ["trigger-follow-up", true], "the Undo that starts paid runs again is previewed as paid");
  // The project's own switch.
  const out = await c.both("project-follow-ups", { project: "web", on: false });
  assert.deepEqual([out.preview.paid, out.preview.atOnce, out.confirm.status, lastWrite(c).kind], [false, true, 200, "project-edit"]);
  assert.equal(JSON.parse(read(paths.projectsFile)).projects[0].followUps, false);
  assert.deepEqual(out.confirm.json().change.inverse, { action: "project-follow-ups", body: { project: "web", on: true } });
  const again = await c.both("project-follow-ups", { project: "web", on: true });
  assert.deepEqual([again.preview.atOnce, again.confirm.status], [false, 200]);
  assert.equal(Object.hasOwn(JSON.parse(read(paths.projectsFile)).projects[0], "followUps"), false, "on is what no field says");
  assert.equal((await c.act("project-follow-ups", { project: "web", on: "yes" })).status, 400);
  // An opt-out ends another way: the project loses a member, or goes. Paid, in the real pipeline, and a person's alone.
  writeFileSync(paths.projectsFile, `${JSON.stringify({ version: 3, projects: [{ id: "web", members: ["github:acme/web", "github:acme/api"], followUps: false }] }, null, 2)}\n`);
  writeFileSync(paths.triggersPath, `${JSON.stringify({ triggers: [{ ...entry, run: { ...entry.run, followUp: { mode: "on" } } }] }, null, 2)}\n`);
  const kept = read(paths.projectsFile), told = [];
  const { ASKED_BY_HEADER } = await import("../src/console/page-ask.mjs");
  for (const [name, body, label] of [["project-edit", { id: "web", members: ["github:acme/api"] }, "Change it, follow-ups on for up to $2.00 each"], ["project-delete", { id: "web" }, "Delete it, follow-ups on for up to $2.00 each"]]) {
    const ends = await c.act(name, body);
    assert.deepEqual([ends.status, ends.json().paid, ends.json().danger, ends.json().confirmLabel], [200, true, false, label], ends.text);
    assert.match(ends.json().html, /class="confirm confirm--paid"/);
    const asked = await c.post(`/api/act/${name}/preview`, body, { cookie: c.op, [ASKED_BY_HEADER]: "id=gh-9575&name=report.html&host=mini1" });
    assert.equal(asked.status, 403, asked.text);
    await assert.rejects(executeToolAction(name === "project-edit" ? "dispatch_project_edit" : "dispatch_project_delete", body, { hasUI: true, ui: { confirm: async () => true } }, { paths, env: {}, audit: { append: (row) => { told.push(row.outcome); return { seq: told.length }; } } }), new RegExp(`${name} is person: It turns follow-ups on again`), "an approved dialog is no person at the console");
    assert.equal(read(paths.projectsFile), kept);
  }
  const gone = await c.both("project-edit", { id: "web", members: ["github:acme/api"] });
  assert.deepEqual([gone.confirm.status, JSON.parse(read(paths.projectsFile)).projects[0].members], [200, ["github:acme/api"]]);
});

test("issue #1309: Try once more, Stop following and Follow it again are a person's, through the real pipeline: one is paid with no Undo, a stop says it may apply at once, and each of the other two undoes the other", async () => {
  const { paths } = deployment();
  writeFileSync(paths.triggersPath, `${JSON.stringify({ triggers: [FOLLOW_ENTRY] }, null, 2)}\n`);
  writeFileSync(paths.projectsFile, `${JSON.stringify({ version: 1, projects: [{ id: "web", members: ["github:acme/web"] }] }, null, 2)}\n`);
  const { held, asks } = memoryAsks(stopped());
  const a = { fleet: { followUpAsks: asks } };
  const c = await start({ paths, a });
  const readOnly = await start({ paths, readOnly: true, a });
  const { ASKED_BY_HEADER } = await import("../src/console/page-ask.mjs");
  const before = held.record;
  for (const name of ["follow-up-again", "follow-up-stop", "follow-up-resume"]) {
    for (const token of [VIEW_TOKEN, AGENT_TOKEN]) assert.equal((await c.act(name, { item: ITEM }, await c.cookieFor(token))).status, 403, `${name}: an operator alone`);
    assert.equal((await readOnly.act(name, { item: ITEM })).status, 403, `${name}: not on a read-only console`);
    assert.equal((await c.post(`/api/act/${name}/preview`, { item: ITEM }, { cookie: c.op, [ASKED_BY_HEADER]: "id=gh-9575&name=report.html&host=mini1" })).status, 403, `${name}: no page a job wrote asks for it`);
    assert.equal((await c.act(name, { item: ITEM, head: "x" })).status, 400, `${name}: it takes the task and nothing else`);
  }
  assert.equal(held.record, before, "nothing was written");
  const again = await c.both("follow-up-again", { item: ITEM });
  assert.deepEqual([again.preview.paid, again.preview.atOnce ?? false, again.preview.confirmLabel, again.confirm.status], [true, false, "Try once more for up to $2.00", 200], again.confirm.text);
  assert.match(again.preview.html, /class="confirm confirm--paid"/);
  assert.match(again.preview.html, /<p class="confirm__note">It holds 1 job slot and up to \$2\.00 before its first token/);
  assert.match(again.preview.html, /No undo: Stop following drops it/);
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).target, lastWrite(c).outcome], ["follow-up-again", ITEM, "ok"]);
  assert.equal(held.record.followUps.again.head, HEAD);
  assert.equal(again.confirm.json().change.inverse, null);
  const stop = await c.both("follow-up-stop", { item: ITEM });
  assert.deepEqual([stop.preview.paid, stop.preview.atOnce, stop.confirm.status], [false, true, 200]);
  assert.deepEqual([lastWrite(c).kind, held.record.followUps.off !== null, held.record.followUps.again], ["follow-up-stop", true, null]);
  const back = stop.confirm.json().change.inverse;
  assert.deepEqual(back, { action: "follow-up-resume", body: { item: ITEM } });
  const resume = await c.both(back.action, back.body);
  assert.deepEqual([resume.preview.paid, resume.preview.atOnce ?? false, resume.confirm.status, lastWrite(c).kind], [false, false, 200, "follow-up-resume"], "its 3 tries are used, so taking the stop back starts nothing and is free");
  assert.equal(resume.preview.confirmLabel, "Follow it again");
  assert.match(resume.preview.summary.join(" "), /Nothing goes back by itself as it stands\. After 3 tries on one pull request/);
  assert.deepEqual(resume.confirm.json().change.inverse, { action: "follow-up-stop", body: { item: ITEM } });
  // With tries left one could start by itself, so the same act is paid and names its cost.
  const full = held.record;
  held.record = stopped({}, { sent: [sentOne(1)], stopped: null, state: null, off: { at: T0 } });
  const left = await c.both("follow-up-resume", { item: ITEM });
  assert.deepEqual([left.preview.paid, left.preview.confirmLabel, left.confirm.status], [true, "Follow it again for up to $2.00 each", 200], left.confirm.text);
  held.record = full;
  // A ticket is one change's: the same one sent twice asks for nothing more.
  const spent = await c.act("follow-up-stop", { item: ITEM });
  assert.equal((await c.confirm("follow-up-stop", spent.json().ticket)).status, 200);
  assert.equal((await c.confirm("follow-up-stop", spent.json().ticket)).status, 409);
  assert.match((await c.act("follow-up-stop", { item: ITEM })).json().summary[0], /stopped for web#538 already/);
});

test("a person's change that changes nothing reads as no change through the real pipeline, with nothing to confirm", async () => {
  const { paths } = deployment();
  const original = { triggers: [{ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix", models: ["anthropic/claude-haiku-4-5"] } }] };
  writeFileSync(paths.triggersPath, `${JSON.stringify(original, null, 2)}\n`);
  const bytes = read(paths.triggersPath);
  const triggerEnvironment = createTriggerEnvironmentActions({ paths, env: { PI_EGRESS: "0" }, now: () => T0 });
  const c = await start({ paths, a: { triggerEnvironment } });
  const pageDigest = triggerEntryDigest(original.triggers[0]);
  for (const body of [{ index: 0, pageDigest }, { index: 0, pageDigest, models: ["anthropic/claude-haiku-4-5"] }]) {
    const p = await c.act("trigger-environment-edit", body);
    assert.equal(p.status, 200, p.text);
    const said = p.json();
    assert.equal(said.unchanged, true);
    assert.deepEqual(said.summary, ["trigger row 1 already says this."]);
    assert.equal(said.ticket, undefined);
    assert.ok(!said.html.includes("Send at least one field"), said.html);
  }
  assert.equal(read(paths.triggersPath), bytes);
});

test("a person's change to what a trigger's jobs get: the real pipeline, audited as trigger-edit by that person, with its Undo", async () => {
  const { paths } = deployment();
  const original = { triggers: [{ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix", steer: true, packages: false, secrets: { LINEAR_API_KEY: "op://vault/linear" }, progress: true } }] };
  writeFileSync(paths.triggersPath, `${JSON.stringify(original, null, 2)}\n`);
  const bytes = read(paths.triggersPath);
  let previews = 0;
  // A real overlay: the worker's own pickup check judges the server this edit turns on.
  const globalPiDir = tempDir("console-actions-overlay-");
  writeFileSync(join(globalPiDir, "mcp.json"), JSON.stringify({ mcpServers: { linear: { url: "https://mcp.example.com/mcp", description: "Linear", headers: { Authorization: "Bearer ${LINEAR_API_KEY}" } } } }));
  const real = createTriggerEnvironmentActions({ paths: { ...paths, globalPiDir }, env: { PI_EGRESS: "0" }, now: () => T0 });
  const triggerEnvironment = { preview: (...args) => { previews++; return real.preview(...args); }, apply: (...args) => real.apply(...args) };
  const c = await start({ paths, a: { triggerEnvironment } });
  const seen = triggerEntryDigest(original.triggers[0]);
  const params = { index: 0, pageDigest: seen, packages: null, mcp: ["linear"] };
  // A viewer and an agent are stopped before any private read, a read-only console too.
  for (const token of [VIEW_TOKEN, AGENT_TOKEN]) {
    const before = previews;
    assert.equal((await c.act("trigger-environment-edit", params, await c.cookieFor(token))).status, 403);
    assert.equal(previews, before);
  }
  const readOnly = await start({ paths, readOnly: true, a: { triggerEnvironment } });
  const readBefore = previews;
  assert.equal((await readOnly.act("trigger-environment-edit", params)).status, 403);
  assert.equal(previews, readBefore);

  const p = await c.act("trigger-environment-edit", params);
  assert.equal(p.status, 200, p.text);
  assert.equal(read(paths.triggersPath), bytes, "the preview writes nothing");
  const preview = p.json();
  assert.equal(preview.kind, "trigger-edit");
  assert.equal(preview.action, "trigger-environment-edit");
  assert.equal(preview.paid, false);
  assert.equal(preview.danger, false);
  assert.equal(preview.confirmLabel, "Confirm: change trigger row 1");
  assert.equal(preview.undo, "Put trigger row 1 back as it was");
  assert.deepEqual(preview.summary.slice(0, 5), ["Change trigger row 1", "MCP: linear on.", "This widens what its jobs reach: a job that reaches its container connects to linear.", "Staged packages: on.", "This widens what its jobs load: every package staged on the host that runs them."]);
  assert.match(preview.html, /Person only/);
  assert.match(preview.html, /class="diff/, "the file before and after, in the bar");
  assert.match(preview.html, /&quot;mcp&quot;: \[|"mcp": \[/, "the diff shows the key it adds");
  assert.doesNotMatch(preview.html, /op:\/\/vault\/linear/, "a secret reference is no page's business, the diff's rule");
  assert.match(preview.summary.at(-1), /audited as trigger-edit, by /);
  assert.doesNotMatch(preview.html, /->|\u2192/, "a confirm uses words, never an arrow");

  // An audit log that cannot take the row writes nothing.
  c.audit.failNext = 1;
  assert.equal((await c.confirm("trigger-environment-edit", preview.ticket)).status, 500);
  assert.equal(read(paths.triggersPath), bytes);

  const done = await c.both("trigger-environment-edit", params);
  assert.equal(done.confirm.status, 200, done.confirm.text);
  assert.equal(lastWrite(c).kind, "trigger-edit");
  assert.equal(lastWrite(c).outcome, "ok");
  assert.equal(lastWrite(c).target, paths.triggersPath);
  assert.equal((await c.confirm("trigger-environment-edit", done.preview.ticket)).status, 409, "a ticket is single-use");
  assert.deepEqual(JSON.parse(read(paths.triggersPath)).triggers[0].run, { kind: "github", flow: "fix", steer: true, secrets: { LINEAR_API_KEY: "op://vault/linear" }, progress: true, mcp: ["linear"] });

  // The banner's Undo is a preview like any other, and puts the file back byte for byte.
  const change = done.confirm.json().change;
  assert.equal(change.inverse.action, "trigger-environment-edit");
  assert.deepEqual(change.inverse.body.keyOrder, ["kind", "flow", "steer", "packages", "secrets", "progress"]);
  assert.equal(change.inverse.body.mcp, null);
  const stale = await c.act("trigger-environment-edit", params);
  assert.equal(stale.status, 409, "the page's digest is the entry before the write, so the page is stale now");
  assert.match(stale.json().html, /Look again/);
  const back = await c.both(change.inverse.action, change.inverse.body);
  assert.equal(back.confirm.status, 200, back.confirm.text);
  assert.equal(read(paths.triggersPath), bytes);
});

test("the action refuses a key it does not take by name, and a console started without the planner says so", async () => {
  const { paths } = deployment();
  writeFileSync(paths.triggersPath, `${JSON.stringify({ triggers: [{ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix" } }] }, null, 2)}\n`);
  const c = await start({ paths, a: { triggerEnvironment: createTriggerEnvironmentActions({ paths, env: {}, now: () => T0 }) } });
  const extra = await c.act("trigger-environment-edit", { index: 0, pageDigest: "a".repeat(64), image: "evil:latest" });
  assert.equal(extra.status, 400);
  assert.match(extra.json().error, /image is not one of them/);
  const none = await start({ paths });
  const unwired = await none.act("trigger-environment-edit", { index: 0, pageDigest: "a".repeat(64), packages: false });
  assert.equal(unwired.status, 503);
  assert.match(unwired.json().error, /without what the trigger-environment-edit action needs \(triggerEnvironment\)/);
});

test("each setup registration uses the generated HTTP preview and confirmed apply with its own audit kind", async () => {
  const { paths } = deployment();
  const applied = [];
  const c = await start({ paths, a: { setup: {
    preview: async name => ({ target: "setup", payload: { opaque: name }, summary: ["Apply host setup", "A person confirms this deployment operation."] }),
    apply: async (name, entry) => { applied.push([name, entry.payload.opaque]); return { ok: true }; },
  } } });
  for (const name of SETUP_ACTION_NAMES) {
    const body = name.startsWith("setup-provider-key") ? { provider: "openai", value: "key" } : name === "setup-viewer-add" ? { name: "observer" } : name === "setup-viewer-revoke" ? { name: "observer", identity: "1".repeat(32) } : {};
    const before = applied.length;
    const p = await c.act(name, body);
    assert.equal(p.status, 200, p.text);
    assert.equal(applied.length, before, "preview has no effect");
    assert.equal((await c.confirm(name, p.json().ticket)).status, 200);
    assert.deepEqual(applied.at(-1), [name, name]);
    assert.equal(lastWrite(c).kind, name);
  }
});

// ---- issue #1192: pins ---------------------------------------------------------------------------------------------

/** The pins as the worker's module keeps them, in memory: the same answers, the same rules of eight and of a hold. */
function pinsFake({ now = () => T0 } = {}) {
  const pins = new Map();
  const removed = [];
  return {
    pins, removed,
    async read() { return { pins: [...pins.values()], unreadable: 0 }; },
    async add(pin) {
      const id = `${pin.kind}|${pin.host}|${pin.subject}|${pin.name}`;
      if (pins.has(id)) return "exists";
      if (pins.size >= 8) return "full";
      pins.set(id, { id, ...pin });
      return "added";
    },
    async remove(id, opts) { removed.push([id, opts?.holdUntilMs ?? null, now()]); return pins.delete(id) ? "removed" : "missing"; },
  };
}
const PIN_FLEET = {
  snapshot: async () => ({}),
  runById: async (id) => (id === "gh-9575" ? { record: { jobId: id, host: "mini1" } } : { missing: true }),
  artifacts: async () => ({ state: "kept", counts: { kept: 2 }, files: [{ name: "report.html", type: "text/plain", size: 9 }, { name: "after.png", type: "image/png", size: 9 }], dropped: {} }),
  residentPages: async () => ({ state: "kept", host: "mini2", files: [{ name: "decisions.html", type: "text/plain", size: 9, changedAt: null, leftAt: null, keepUntil: null }] }),
};
const PIN_RESIDENTS = { block: () => ({ entries: { triage: { worker: "mini2" } } }) };

test("model-pool-check over its route: a person's paid preview names each call, each candidate left out and the cap; confirm queues one reference per call; an agent is refused (#1108)", async () => {
  const { paths } = deployment();
  const pool = ["anthropic/claude-opus-5-5", "openrouter/deepseek/deepseek-chat", "google/not-in-catalog", "anthropic/claude-haiku-4-5"];
  writeFileSync(paths.triggersPath, `${JSON.stringify({ triggers: [{ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "deliver", models: pool, modelSelection: { strategy: "random", candidates: pool } } }, { on: { type: "label", any: ["x"] }, run: { kind: "github", flow: "x" } }] }, null, 2)}\n`);
  const queued = [];
  const rm = { ...RM, enqueueModelPoolChecks: async (payload, opts) => { queued.push({ payload, opts }); return { ok: true, jobIds: payload.candidates.map((_, n) => `model-pool-check-${"d".repeat(32)}-${n}`), queue: "pi-jobs" }; } };
  const spent = { provider: "openrouter", key: "OPENROUTER_API_KEY", state: "read", scope: "workspace", limitMicros: 50_000_000, spendMicros: 50_000_000, remainingMicros: 0, resetsAt: null };
  const fleet = { snapshot: async () => ({ doctor: { hosts: [{ name: "mini1", at: T0 - 60_000, ageMs: 60_000, every: 24, checks: [{ id: "models.key-read", level: "fail", keyRead: spent }] }] } }) };
  const rates = { anthropic: { "claude-opus-5-5": { api: "anthropic-messages", provider: "anthropic", cost: { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 }, maxTokens: 64000 }, "claude-haiku-4-5": { api: "anthropic-messages", provider: "anthropic", cost: { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 }, maxTokens: 64000 } } };
  const builtinModel = (provider, id) => rates[provider]?.[id] ?? null;
  const c = await start({ paths, a: { rm, fleet, builtinModel } });
  const { preview, confirm } = await c.both("model-pool-check", { index: 0 });
  assert.equal(preview.agent.mode, "person");
  const opus = Math.ceil((8192 + 2048) * 6.25 + 16 * 25);
  const haiku = Math.ceil((8192 + 2048) * 1.25 + 16 * 5);
  const dollars = (micros) => `$${formatMicros(micros)}`;
  assert.equal(preview.summary[0], `Check row 1's pool: 2 calls, one to each of anthropic/claude-opus-5-5 (at most ${dollars(opus)}), anthropic/claude-haiku-4-5 (at most ${dollars(haiku)})`);
  assert.ok(preview.summary.includes("openrouter/deepseek/deepseek-chat is left out: its free key read already says: Cannot run: the workspace budget is spent, $50.00 of $50.00"), preview.summary.join("\n"));
  assert.ok(preview.summary.includes("google/not-in-catalog is left out: its price or output limit is not known here, so no capped call can be bounded"));
  assert.ok(preview.summary.some((line) => line.startsWith("Each runs on whichever host picks it up, as a job of row 1 would be")));
  assert.ok(preview.summary.includes("Each holds $0.07 in each dollar window that applies until it settles; a one-word answer costs a fraction of a cent"), "a blank cap: the largest bound, to the cent");
  assert.equal(preview.summary.at(-1), "Audited as model-pool-check");
  assert.equal(confirm.status, 200, confirm.text);
  assert.deepEqual(queued[0].payload, { index: 0, rowDigest: queued[0].payload.rowDigest, capMicros: 70_000, candidates: ["anthropic/claude-opus-5-5", "anthropic/claude-haiku-4-5"] });
  assert.match(queued[0].opts.ticketDigest, /^[a-f0-9]{64}$/);
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).target, lastWrite(c).outcome], ["model-pool-check", "row 1 pool", "ok"]);
  // A cap the person names leaves out what it cannot admit, and above a dollar is refused.
  const capped = (await c.act("model-pool-check", { index: 0, capUsd: "0.02" })).json();
  assert.ok(capped.summary.includes(`anthropic/claude-opus-5-5 is left out: its one call needs up to ${dollars(opus)}, above this $0.02 cap`), capped.summary.join("\n"));
  assert.equal((await c.act("model-pool-check", { index: 0, capUsd: "2" })).status, 400);
  assert.equal((await c.act("model-pool-check", { index: 1 })).status, 404, "a row with no pool");
  // An agent token reads the lines and starts nothing.
  const agent = await c.cookieFor(AGENT_TOKEN);
  const byAgent = await c.act("model-pool-check", { index: 0 }, agent);
  assert.equal(byAgent.status, 403, byAgent.text);
  assert.equal(queued.length, 1);
});

test("dispatcher-pause and dispatcher-resume over their routes: a person's previews, the pause stored with who and cleared; an agent is refused (#1097)", async () => {
  const { paths } = deployment();
  let pause = null;
  const entries = { "infra-dispatch": { id: "infra-dispatch", inputs: [{ watchRule: "checkout-errors" }], limits: { decisionsPerDay: 200, maxUsdPerDay: "0.50" }, decide: { maxCostUsd: "0.001" } } };
  const dispatchers = {
    block: () => ({ entries }),
    pauseOf: async () => ({ row: pause }),
    setPause: async (_id, by) => { pause = { by, at: T0 }; return { ok: true }; },
    clearPause: async () => { const had = pause !== null; pause = null; return { ok: had }; },
  };
  const c = await start({ paths, a: { dispatchers } });
  const paused = await c.both("dispatcher-pause", { id: "infra-dispatch" });
  assert.equal(paused.preview.agent.mode, "person");
  assert.equal(paused.preview.summary[0], "Pause dispatcher infra-dispatch: a new event its watch rules admit is journaled as paused, and a decision already queued is refused before it holds anything");
  assert.ok(paused.preview.summary.includes("Its watch rules (checkout-errors) keep running as they do"));
  assert.equal(paused.preview.summary.at(-1), "Audited as dispatcher-pause");
  assert.equal(paused.confirm.status, 200, paused.confirm.text);
  assert.equal(typeof pause?.by, "string");
  assert.ok(pause.by.length > 0);
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).target, lastWrite(c).outcome], ["dispatcher-pause", "infra-dispatch", "ok"]);
  assert.match((await c.act("dispatcher-pause", { id: "infra-dispatch" })).json().summary[0], /is already paused/);
  const resumed = await c.both("dispatcher-resume", { id: "infra-dispatch" });
  assert.equal(resumed.preview.agent.mode, "person");
  assert.ok(resumed.preview.summary.includes("It decides again each event its watch rules admit, as the triggers file reads then: at most 200 decisions and $0.50 a day, each at most $0.001"));
  assert.equal(resumed.preview.summary.at(-1), "Audited as dispatcher-resume");
  assert.equal(resumed.confirm.status, 200, resumed.confirm.text);
  assert.equal(pause, null);
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).target, lastWrite(c).outcome], ["dispatcher-resume", "infra-dispatch", "ok"]);
  assert.match((await c.act("dispatcher-resume", { id: "infra-dispatch" })).json().summary[0], /has no stored pause/);
  assert.equal((await c.act("dispatcher-pause", { id: "billing" })).status, 404, "a dispatcher the file does not declare");
  assert.equal((await c.act("dispatcher-pause", { id: "Bad Id" })).status, 400, "an id the worker's rule refuses");
  // An agent token is refused both, and nothing is stored.
  const agent = await c.cookieFor(AGENT_TOKEN);
  assert.equal((await c.act("dispatcher-pause", { id: "infra-dispatch" }, agent)).status, 403);
  assert.equal((await c.act("dispatcher-resume", { id: "infra-dispatch" }, agent)).status, 403);
  assert.equal(pause, null);
});

// ---- host operations (issue #1293, INT-HOST-REQUESTS) ------------------------------------------------------------------

const HOST_DIGEST = "4f".repeat(32);
const HOST_PLANS = Object.freeze({
  doctor: { boundSec: 120, running: false, lastAt: T0 - 3_600_000, lastByWorker: true, everyHours: 24 },
  "worker-restart": (input) => ({ mode: input.mode, deadlineMin: input.mode === "drained" ? input.deadlineMin : null, managed: true, manager: "systemd", jobs: [{ id: "gh-1", ageSec: 90 }], jobsMore: 0, underWay: false, exitCode: 75 }),
  "receiver-restart": { installed: true, running: true, manager: "launchd" },
  "egress-start": { running: false, engine: "docker", effects: ["start-proxy"] },
});
/** A host request client as `host-requests-client.mjs` answers, the host's plans canned; `answer` overrides one phase. */
function hostRequestsFake({ answer = {}, digest = HOST_DIGEST } = {}) {
  const asked = [];
  const notes = [];
  return {
    asked, notes,
    note: (n) => notes.push(n),
    recent: () => [],
    async askHost(req) {
      asked.push(structuredClone(req));
      const own = answer[`${req.op}:${req.phase}`] ?? answer[req.phase];
      if (own) return typeof own === "function" ? own(req) : own;
      if (req.phase === "plan") {
        const plan = HOST_PLANS[req.op];
        return { version: 1, id: "a".repeat(32), op: req.op, phase: "plan", state: "planned", reason: "ready", digest, plan: typeof plan === "function" ? plan(req.input) : plan, transport: "queue" };
      }
      return req.expected === digest ? { version: 1, id: "b".repeat(32), op: req.op, phase: "apply", state: "applied", reason: "ready", effects: ["start-doctor"], transport: "queue" } : { state: "refused", reason: "plan-stale" };
    },
  };
}

test("host operations over their routes: the host's plan in words, the ticket binding its digest, the apply sending it, an audit row each (#1293)", async () => {
  const { paths } = deployment();
  const hostRequests = hostRequestsFake();
  const c = await start({ paths, a: { hostRequests } });
  const doctor = await c.both("host-doctor", { host: "mini1" });
  assert.equal(doctor.preview.agent.mode, "person");
  assert.equal(doctor.preview.danger, false);
  assert.equal(doctor.preview.summary[0], "Run doctor on mini1 now");
  assert.ok(doctor.preview.summary.includes("mini1's worker runs the full doctor there, as its own scheduled run does, and stops it at 120 seconds if it has not finished. Doctor changes nothing on the host; its result replaces the one this page shows."));
  assert.ok(doctor.preview.summary.includes("Its last result was published 1h 0m ago, by the worker."), doctor.preview.summary.join(" | "));
  assert.equal(doctor.preview.beforeDigest, HOST_DIGEST, "the ticket binds the host's plan digest");
  assert.equal(doctor.confirm.status, 200, doctor.confirm.text);
  assert.deepEqual(hostRequests.asked.map(({ op, phase, host, expected, by }) => [op, phase, host, expected ?? null, by]), [["doctor", "plan", "mini1", null, "alice"], ["doctor", "apply", "mini1", HOST_DIGEST, "alice"]]);
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).target, lastWrite(c).outcome, lastWrite(c).beforeDigest], ["host-doctor", "mini1", "ok", HOST_DIGEST]);

  const drained = await c.both("host-restart", { host: "mini1", mode: "drained", deadlineMin: "45" });
  assert.equal(drained.preview.danger, false, "a drained restart waits for the jobs it runs");
  assert.deepEqual(drained.preview.summary.slice(0, 2), ["Restart the worker on mini1 once its jobs finish", "It stops taking jobs now and waits up to 45 minutes for the 1 job it runs: gh-1 (1m). Past 45 minutes it restarts anyway, and what still runs is interrupted."]);
  assert.ok(drained.preview.summary.includes("Only this worker stops taking jobs: the shared queue is not paused, so other hosts go on taking them."));
  assert.ok(drained.preview.summary.includes("It then exits 75, and its systemd user service starts it again; this page sees it back when its start time changes."));
  assert.ok(drained.preview.summary.includes("A restart cannot be taken back, and money already spent stays spent."));
  assert.equal(drained.preview.confirmLabel, "Restart when its jobs finish");
  assert.match(drained.preview.html, /No undo: A restart cannot be taken back/);
  assert.equal(drained.confirm.status, 200, drained.confirm.text);
  assert.deepEqual(hostRequests.asked.at(-1).input, { mode: "drained", deadlineMin: 45 });
  assert.equal(lastWrite(c).kind, "host-restart");

  const now = await c.act("host-restart", { host: "mini1", mode: "now" });
  assert.equal(now.status, 200, now.text);
  assert.equal(now.json().danger, true, "a restart now interrupts what runs: a danger confirm");
  assert.equal(now.json().confirmLabel, "Restart now");
  assert.equal(now.json().summary[1], "It interrupts the 1 job it runs, as a stop does: gh-1 (1m). A durable run recovers on its own; any other ends, and may need a re-run.");

  const receiver = await c.both("receiver-restart", { host: "mini1" });
  assert.equal(receiver.preview.danger, true);
  assert.deepEqual(receiver.preview.summary.slice(0, 2), ["Restart the receiver on mini1", "Its LaunchAgent restarts it. It is running now; a webhook that arrives while it starts is answered 503 for a few seconds."]);
  assert.equal(receiver.confirm.status, 200, receiver.confirm.text);
  assert.equal(lastWrite(c).kind, "receiver-restart");

  const proxy = await c.both("egress-start", { host: "mini1" });
  assert.deepEqual(proxy.preview.summary, ["Start the egress proxy on mini1", "mini1's worker starts its stopped proxy (docker) after checking it is this deployment's and local to the host. Jobs behind the egress policy can reach their providers again."]);
  assert.equal(proxy.confirm.status, 200, proxy.confirm.text);
  assert.equal(lastWrite(c).kind, "egress-start");

  for (const bad of [{ host: "a:b" }, { host: "mini1", mode: "later" }, { host: "mini1", mode: "drained", deadlineMin: 241 }, { host: "mini1", mode: "drained", deadlineMin: "soon" }]) assert.equal((await c.act("host-restart", bad)).status, 400, JSON.stringify(bad));
  assert.equal((await c.act("host-doctor", { host: "mini1", command: "rm" })).status, 400, "a field the action does not take");
});

test("host operations refuse: a host that takes no requests, a stale plan at the confirm, a worker no manager runs, and nothing is applied (#1293)", async () => {
  const { paths } = deployment();
  const older = hostRequestsFake({ answer: { plan: { state: "refused", reason: "host-takes-no-requests", version: "5.6.1" } } });
  const c = await start({ paths, a: { hostRequests: older } });
  const refused = await c.act("host-doctor", { host: "mini2" });
  assert.equal(refused.status, 409);
  assert.equal(refused.json().error, "mini2's worker (version 5.6.1) takes no requests from the console: it is from before them, or its own settings turn them off. Nothing was asked.");
  assert.deepEqual(older.asked.map((r) => r.phase), ["plan"], "nothing applied");

  const unmanaged = hostRequestsFake({ answer: { "worker-restart:plan": { state: "refused", reason: "not-managed" } } });
  const u = await start({ paths, a: { hostRequests: unmanaged } });
  assert.match((await u.act("host-restart", { host: "mini1", mode: "now" })).json().error, /^No service manager runs mini1's worker, so nothing would start it again after it stops/);

  const silent = hostRequestsFake({ answer: { plan: { state: "refused", reason: "host-did-not-answer" } } });
  const q = await start({ paths, a: { hostRequests: silent } });
  const late = await q.act("egress-start", { host: "mini1" });
  assert.equal(late.status, 504);
  assert.match(late.json().error, /did not answer in time/);

  // The host's plan changed between the preview and the confirm: the host refuses plan-stale, and the row says failed.
  let digest = HOST_DIGEST;
  const moving = hostRequestsFake({ answer: { apply: (req) => (req.expected === digest ? { state: "applied", reason: "ready" } : { state: "refused", reason: "plan-stale" }) } });
  const m = await start({ paths, a: { hostRequests: moving } });
  const preview = await m.act("receiver-restart", { host: "mini1" });
  digest = "e".repeat(64);
  const confirm = await m.confirm("receiver-restart", preview.json().ticket);
  assert.equal(confirm.status, 409);
  assert.match(confirm.json().error, /^mini1 changed since the preview, so nothing was done\. Preview it again\./);
  assert.deepEqual([lastWrite(m).kind, lastWrite(m).outcome], ["receiver-restart", "failed"]);
  // An apply the host did not answer may still be taken: said so, never "nothing was changed".
  const quiet = hostRequestsFake({ answer: { apply: { state: "unknown", reason: "host-did-not-answer" } } });
  const z = await start({ paths, a: { hostRequests: quiet } });
  const zc = await z.both("host-doctor", { host: "mini1" });
  assert.equal(zc.confirm.status, 409);
  assert.match(zc.confirm.json().error, /whether it acted is not known/);
});

test("host operations are a person's: an agent token, a viewer and a read-only console are refused before any host is asked; a kept page cannot ask (#1293)", async () => {
  const { paths } = deployment();
  const hostRequests = hostRequestsFake();
  const c = await start({ paths, a: { hostRequests } });
  const agent = await c.cookieFor(AGENT_TOKEN);
  const viewer = await c.cookieFor(VIEW_TOKEN);
  for (const [name, body] of [["host-doctor", { host: "mini1" }], ["host-restart", { host: "mini1", mode: "now" }], ["receiver-restart", { host: "mini1" }], ["egress-start", { host: "mini1" }]]) {
    assert.equal((await c.act(name, body, agent)).status, 403, `${name}: an agent token`);
    assert.equal((await c.act(name, body, viewer)).status, 403, `${name}: a viewer`);
  }
  assert.deepEqual(hostRequests.asked, [], "no host was asked");
  const ro = await start({ paths, a: { hostRequests }, readOnly: true });
  assert.equal((await ro.act("host-doctor", { host: "mini1" })).status, 403, "a read-only console");
  assert.deepEqual(hostRequests.asked, []);
  for (const name of ["host-doctor", "host-restart", "receiver-restart", "egress-start"]) {
    assert.equal(actionNamed(name).agent.mode, "person");
    assert.deepEqual(actionNamed(name).agent.tools, [], `${name}: no tool reaches it`);
  }
  const { PAGE_ASKABLE_ACTIONS } = await import("../src/console/actions.mjs");
  for (const name of ["host-doctor", "host-restart", "receiver-restart", "egress-start"]) assert.ok(!PAGE_ASKABLE_ACTIONS.includes(name), `${name}: a page a job wrote never asks a host`);
});

// ---- host-upgrade (issue #1293, PR 8; issue #1339) -------------------------------------------------------------------

const UPGRADE_PLAN = Object.freeze({
  packages: [
    { name: "@edgehero/pi-dispatch", from: "5.6.0", to: "5.7.0" }, { name: "@edgehero/pi-dispatch-admin", from: "5.6.0", to: "5.7.0" },
    { name: "@edgehero/pi-dispatch-receiver", from: "5.6.0", to: "5.7.0" }, { name: "@earendil-works/pi-coding-agent", from: "1.7.0", to: "1.8.0" },
  ],
  pi: "1.8.0", undo: false, manager: "systemd", receiver: "restart", console: true, deadlineMin: 30, jobs: 1, latest: "5.7.1", last: null, loose: null,
});
const UNDO_PLAN = Object.freeze({ ...UPGRADE_PLAN, undo: true, packages: UPGRADE_PLAN.packages.map((p) => ({ name: p.name, from: p.to, to: p.from })), latest: null });
/** The host's plan for an upgrade: `undo` for a version older than 5.7.0's install, else the upgrade's. */
const upgradePlanOf = (req) => (req.input.version === "5.6.0" ? UNDO_PLAN : UPGRADE_PLAN);
const upgradeFake = (answer = {}) => hostRequestsFake({ answer: { "upgrade:plan": (req) => ({ version: 1, id: "a".repeat(32), op: "upgrade", phase: "plan", state: "planned", reason: "ready", digest: HOST_DIGEST, plan: upgradePlanOf(req), transport: "queue" }), ...answer } });
const upgradeFacts = async () => ({ consoleVersion: "5.7.0", hosts: [{ name: "mini1", version: "5.6.0" }, { name: "mini2", version: "5.6.0" }] });

test("host-upgrade over its routes: every package and version, the pi pin, what restarts, the mixed-version rules, a danger confirm, its audit row, and Undo back (#1293, #1339)", async () => {
  const { paths } = deployment();
  const hostRequests = upgradeFake();
  const c = await start({ paths, a: { hostRequests, upgradeFacts } });
  const up = await c.both("host-upgrade", { host: "mini1", version: "5.7.0" });
  assert.equal(up.preview.agent.mode, "person");
  assert.equal(up.preview.danger, true, "it changes the code a host runs");
  assert.equal(up.preview.confirmLabel, "Upgrade");
  assert.deepEqual(up.preview.summary.slice(0, 4), [
    "Upgrade mini1 to 5.7.0",
    "Packages: @edgehero/pi-dispatch 5.6.0 to 5.7.0, @edgehero/pi-dispatch-admin 5.6.0 to 5.7.0, @edgehero/pi-dispatch-receiver 5.6.0 to 5.7.0 and pi (@earendil-works/pi-coding-agent) 1.7.0 to 1.8.0. pi-dispatch 5.7.0 pins pi at exactly 1.8.0.",
    "mini1's worker installs exactly these with npm in its deployment folder (exact versions, no install scripts, its files closed to its group and to others), then checks that what its services run belongs to its account alone.",
    "Then it restarts the receiver, then itself: it stops taking jobs at once and restarts once the 1 job it runs finish, or after 30 minutes.",
  ]);
  for (const line of [
    "The console service on mini1 is not restarted by this, so it runs its old release until it is restarted on its own.",
    "Other hosts run other releases: mini2 (5.6.0). Until each moves, a worker older than 5.7.0 defers what only 5.7.0 writes, and doctor says the versions differ.",
    "Its receiver moves with it. A receiver elsewhere that stays older drops the run fields it does not know, and an upgraded worker refuses such a job before it spends (trigger-skew).",
    "The job image is not part of this: the release's image goes first, since a newer worker settles a capped job on an older image at the floor (an overcharge, never an undercharge).",
    "5.7.1 is the newest published release; preview that one from mini1's page to go there instead.",
    "Undo puts back exactly the versions this replaces (5.6.0). Money already spent stays spent.",
  ]) assert.ok(up.preview.summary.includes(line), `${line}\n${up.preview.summary.join("\n")}`);
  assert.equal(up.preview.beforeDigest, HOST_DIGEST, "the ticket binds the host's plan digest");
  assert.equal(up.confirm.status, 200, up.confirm.text);
  assert.deepEqual(hostRequests.asked.map(({ op, phase, host, input, expected }) => [op, phase, host, input, expected ?? null]), [["upgrade", "plan", "mini1", { version: "5.7.0" }, null], ["upgrade", "apply", "mini1", { version: "5.7.0" }, HOST_DIGEST]]);
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).target, lastWrite(c).outcome, lastWrite(c).beforeDigest], ["host-upgrade", "mini1", "ok", HOST_DIGEST]);
  const { change } = up.confirm.json();
  assert.deepEqual(change.inverse, { action: "host-upgrade", body: { host: "mini1", version: "5.6.0", undo: true } }, "Undo upgrades back to the versions it replaced");
  // Undo: previewed and confirmed like any write; the host's plan says it is the way back.
  const back = await c.both(change.inverse.action, change.inverse.body);
  assert.equal(back.preview.summary[0], "Put mini1 back to 5.6.0");
  assert.equal(back.preview.confirmLabel, "Put it back");
  assert.equal(back.confirm.status, 200, back.confirm.text);
  assert.equal(back.confirm.json().change.inverse, null, "the way back has no Undo of its own");
  assert.deepEqual(hostRequests.asked.at(-1).input, { version: "5.6.0" }, "the host is asked for the version alone, never undo");
  // A body is the action's fields and nothing else; the version is one exact release.
  for (const bad of [{ host: "mini1" }, { host: "mini1", version: "latest" }, { host: "mini1", version: "^5.7.0" }, { host: "mini1", version: "5.7.0", undo: "yes" }, { host: "a:b", version: "5.7.0" }]) assert.equal((await c.act("host-upgrade", bad)).status, 400, JSON.stringify(bad));
  assert.equal((await c.act("host-upgrade", { host: "mini1", version: "5.7.0", packages: ["evil@1"] })).status, 400, "a field the action does not take");
});

test("host-upgrade refuses: going back outside Undo, an Undo that is not a going back, a stale plan, the host's own refusals, a loose install said the #1354 way, and nothing applied (#1293)", async () => {
  const { paths } = deployment();
  const hostRequests = upgradeFake();
  const c = await start({ paths, a: { hostRequests, upgradeFacts } });
  const down = await c.act("host-upgrade", { host: "mini1", version: "5.6.0" });
  assert.equal(down.status, 409);
  assert.equal(down.json().error, "5.6.0 is older than what mini1 runs. Going back is only the Undo of the upgrade that replaced it, from its banner. Nothing was changed.");
  const notBack = await c.act("host-upgrade", { host: "mini1", version: "5.7.0", undo: true });
  assert.equal(notBack.status, 409);
  assert.equal(notBack.json().error, "There is no upgrade of mini1 to put back to 5.7.0. Nothing was changed.");
  assert.ok(hostRequests.asked.every((r) => r.phase === "plan"), "nothing applied");
  for (const [reason, words] of [
    ["not-newer", "mini1 already runs that release or a newer one. Going back is only Undo's, to the exact versions the last upgrade replaced. Nothing was changed."],
    ["not-published", "The registry has no such release of every package mini1 has, so nothing was changed. Check the version."],
    ["foreign-package", "The registry answered with another package or another version than the one asked, so nothing was installed. Check the registry mini1 reads."],
    ["not-npm-install", "mini1's worker does not run from an npm install in its deployment folder (a git checkout or a linked package), so the console cannot upgrade it: upgrade it the way it was installed. Nothing was changed."],
    ["npm-unavailable", "No npm of this account's alone sits beside the node that runs mini1's worker, so the console cannot upgrade it. Nothing was changed."],
    ["not-managed", "No service manager runs mini1's worker, so nothing would start it again after it stops. Install it as a service on that host first; nothing was changed."],
  ]) {
    const r = await (await start({ paths, a: { hostRequests: upgradeFake({ "upgrade:plan": { state: "refused", reason } }), upgradeFacts } })).act("host-upgrade", { host: "mini1", version: "5.7.0" });
    assert.deepEqual([r.status, r.json().error], [409, words], reason);
  }
  const loose = await (await start({ paths, a: { hostRequests: upgradeFake({ "upgrade:plan": { state: "refused", reason: "unsafe-entry", plan: { ...UPGRADE_PLAN, loose: { inside: true, rel: "node_modules/@edgehero", mode: 0o775 } } } }) } })).act("host-upgrade", { host: "mini1", version: "5.7.0" });
  assert.equal(loose.json().error, "In mini1's deployment folder, node_modules/@edgehero can be written by its group or others (mode 775), so another account could change what its services run. npm installs that way under a umask of 002, which Debian and Ubuntu give a user with a group of their own. On mini1, run chmod -R go-w on the deployment folder, and umask 022 before any later npm install there, then preview again. Nothing was installed.");
  const above = await (await start({ paths, a: { hostRequests: upgradeFake({ "upgrade:plan": { state: "refused", reason: "unsafe-entry", plan: { ...UPGRADE_PLAN, loose: { inside: false, rel: null, mode: 0o777 } } } }) } })).act("host-upgrade", { host: "mini1", version: "5.7.0" });
  assert.match(above.json().error, /^A folder above mini1's deployment folder can be written by its group or others \(mode 777\)/);
  const older = await (await start({ paths, a: { hostRequests: upgradeFake({ "upgrade:plan": { state: "refused", reason: "unsupported", version: "5.6.1" } }) } })).act("host-upgrade", { host: "mini1", version: "5.7.0" });
  assert.equal(older.json().error, "mini1's worker (version 5.6.1) cannot upgrade itself from the console: it is from before Upgrade, or runs on Windows. Nothing was changed.");
  const going = await (await start({ paths, a: { hostRequests: upgradeFake({ "upgrade:plan": { state: "unchanged", reason: "upgrading" } }) } })).act("host-upgrade", { host: "mini1", version: "5.7.0" });
  assert.match(going.json().summary[0], /An upgrade is already going on mini1/);
  // Security review of PR 8: a restart while an upgrade installs is refused by the host, in words of its own.
  const restartDuring = await (await start({ paths, a: { hostRequests: upgradeFake({ "worker-restart:plan": { state: "refused", reason: "upgrading" } }) } })).act("host-restart", { host: "mini1", mode: "now" });
  assert.deepEqual([restartDuring.status, restartDuring.json().error], [409, "An upgrade is going on mini1, and its worker restarts itself once the upgrade is installed, so no restart was asked now. Preview it again after that if it is still needed."]);
  // An upgrade and the import of the host's pi setup never run together, each refused in words of its own.
  const importDuring = await (await start({ paths, a: { hostRequests: upgradeFake({ "import-pi:plan": { state: "refused", reason: "upgrading" } }) } })).act("host-import-pi", { host: "mini1" });
  assert.equal(importDuring.json().error, "An upgrade is going on mini1, and the import runs the code it is replacing, so nothing was asked. Preview it again once the upgrade is done.");
  const upgradeDuring = await (await start({ paths, a: { hostRequests: upgradeFake({ "upgrade:plan": { state: "refused", reason: "running" } }) } })).act("host-upgrade", { host: "mini1", version: "5.7.0" });
  // Issue #1293 (PR 6c): an upgrade waits on an import, a pi update or a canary alike, and says all three.
  assert.equal(upgradeDuring.json().error, "An import of mini1's pi setup, an update of its pi or a model canary is running there, and an upgrade would replace the code it runs or end it with its restart, so nothing was asked. Preview it again once it is done.");
  const canaryDuring = await (await start({ paths, a: { hostRequests: upgradeFake({ "canary:plan": { state: "refused", reason: "upgrading" } }) } })).act("host-canary", { host: "mini1", role: "editor", model: "anthropic/claude-sonnet-4-5", flow: "edit", count: "1", capUsd: "1" });
  assert.equal(canaryDuring.json().error, "An upgrade is going on mini1: a canary runs the code it is replacing and its restart would end the canary, so nothing was asked. Preview it again once the upgrade is done.");
  const piDuring = await (await start({ paths, a: { hostRequests: upgradeFake({ "pi-update:plan": { state: "refused", reason: "upgrading" } }) } })).act("host-pi-update", { host: "mini1" });
  assert.equal(piDuring.json().error, "An upgrade is going on mini1 and holds its deployment's setup, so no pi update was started beside it. Preview it again once the upgrade is done.");
  const noLock = await (await start({ paths, a: { hostRequests: upgradeFake({ "upgrade:plan": { state: "refused", reason: "no-lockfile" } }) } })).act("host-upgrade", { host: "mini1", version: "5.7.0" });
  assert.equal(noLock.json().error, "mini1's deployment folder keeps no package-lock.json, or its npm is set to write none, so what npm would install cannot be checked against this preview before anything is installed. Nothing was changed.");
  // How the last one ended is said as what is in the folder now.
  for (const [last, words] of [
    [{ state: "refused", reason: "foreign-package" }, "Its last upgrade, to 5.7.0, was not installed: the registry resolved another tarball than this preview bound, so the folder was put back as it was."],
    [{ state: "partial", reason: "process-failed" }, "Its last upgrade, to 5.7.0, stopped part way: some packages are at the new release and some are not, and nothing was restarted; upgrading to the same release finishes it."],
    [{ state: "partial", reason: "manager-unavailable" }, "Its last upgrade, to 5.7.0, was installed and the worker asked to restart, but the receiver's service manager did not restart the receiver."],
  ]) {
    const withLast = upgradeFake({ "upgrade:plan": () => ({ version: 1, id: "a".repeat(32), op: "upgrade", phase: "plan", state: "planned", reason: "ready", digest: HOST_DIGEST, plan: { ...UPGRADE_PLAN, last: { to: "5.7.0", at: T0, ...last } }, transport: "queue" }) });
    const said = await (await start({ paths, a: { hostRequests: withLast, upgradeFacts } })).act("host-upgrade", { host: "mini1", version: "5.7.0" });
    assert.ok(said.json().summary.includes(words), `${JSON.stringify(last)}\n${said.json().summary.join("\n")}`);
  }
  // The host's plan moved between the preview and the confirm: the apply is refused plan-stale and the row says failed.
  let digest = HOST_DIGEST;
  const moving = upgradeFake({ apply: (req) => (req.expected === digest ? { state: "applied", reason: "ready", effects: ["start-upgrade"] } : { state: "refused", reason: "plan-stale" }) });
  const m = await start({ paths, a: { hostRequests: moving, upgradeFacts } });
  const preview = await m.act("host-upgrade", { host: "mini1", version: "5.7.0" });
  digest = "e".repeat(64);
  const stale = await m.confirm("host-upgrade", preview.json().ticket);
  assert.equal(stale.status, 409);
  assert.match(stale.json().error, /^mini1 changed since the preview, so nothing was done\. Preview it again\./);
  assert.deepEqual([lastWrite(m).kind, lastWrite(m).outcome], ["host-upgrade", "failed"]);
  // An older console says so in the mixed-version words.
  const behind = await (await start({ paths, a: { hostRequests: upgradeFake(), upgradeFacts: async () => ({ consoleVersion: "5.6.0", hosts: [] }) } })).act("host-upgrade", { host: "mini1", version: "5.7.0" });
  assert.ok(behind.json().summary.includes("This console runs 5.6.0, older than 5.7.0: upgrade it too before anyone uses what 5.7.0 adds, since an older console writes files the newer workers read."));
});

test("host-upgrade is a person's: an agent token, a viewer and a read-only console are refused before any host is asked; a kept page cannot ask (#1293)", async () => {
  const { paths } = deployment();
  const hostRequests = upgradeFake();
  const c = await start({ paths, a: { hostRequests, upgradeFacts } });
  assert.equal((await c.act("host-upgrade", { host: "mini1", version: "5.7.0" }, await c.cookieFor(AGENT_TOKEN))).status, 403, "an agent token");
  assert.equal((await c.act("host-upgrade", { host: "mini1", version: "5.7.0" }, await c.cookieFor(VIEW_TOKEN))).status, 403, "a viewer");
  const ro = await start({ paths, a: { hostRequests }, readOnly: true });
  assert.equal((await ro.act("host-upgrade", { host: "mini1", version: "5.7.0" })).status, 403, "a read-only console");
  assert.deepEqual(hostRequests.asked, [], "no host was asked");
  assert.deepEqual([actionNamed("host-upgrade").agent.mode, actionNamed("host-upgrade").agent.tools], ["person", []]);
  const { PAGE_ASKABLE_ACTIONS } = await import("../src/console/actions.mjs");
  assert.ok(!PAGE_ASKABLE_ACTIONS.includes("host-upgrade"), "a page a job wrote never asks a host");
});

test("on this console's own host, where its worker cannot answer, the setup child does it under its grant (#1293)", async () => {
  const { paths } = deployment();
  const hostRequests = hostRequestsFake({ answer: { plan: { transport: "child", operation: "setup-doctor" } } });
  const calls = [];
  const setup = {
    preview: async (action, body, { session }) => { calls.push(["preview", action, session.role]); return { target: "doctor", payload: { setupRef: "r".repeat(32) }, ttlMs: 60_000, expiresAt: T0 + 60_000, summary: ["Run non-live doctor and publish its sanitized checks", "On mini1, as account pi, through launchd."] }; },
    apply: async (action, entry) => { calls.push(["apply", action, entry.payload.setupRef]); return { ok: true, state: "applied", setup: { step: "doctor", stage: "complete", reason: "doctor-published" } }; },
    discard: () => {},
  };
  const c = await start({ paths, a: { hostRequests, setup } });
  const both = await c.both("host-doctor", { host: "mini1" });
  assert.deepEqual(both.preview.summary.slice(0, 2), ["Run non-live doctor and publish its sanitized checks", "mini1's worker cannot take a request now, so this console's setup child does it here, as Set up does."]);
  assert.equal(both.confirm.status, 200, both.confirm.text);
  assert.deepEqual(calls, [["preview", "setup-doctor", "operator"], ["apply", "setup-doctor", "r".repeat(32)]]);
  assert.deepEqual(hostRequests.notes, [{ host: "mini1", op: "doctor" }]);
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).target, lastWrite(c).outcome], ["host-doctor", "mini1", "ok"]);
  // Without the setup grant wired, a child route has nothing to go to.
  const bare = await start({ paths, a: { hostRequests } });
  assert.equal((await bare.act("host-doctor", { host: "mini1" })).status, 409);
});

// ---- leftovers, the import and the deployment's resume (issue #1293 PR 6) ---------------------------------------------------

const LEFTOVER_PLAN = Object.freeze({ scope: "all", leftovers: [{ name: "pi-job-gh-1", venue: "local" }, { name: "pi-job-sabc", venue: "openshell" }], more: 0, held: 1, unread: ["podman"] });
const IMPORT_PLAN = Object.freeze({ boundSec: 600, running: false, models: true, skills: 2, append: true, mcp: true, extensions: ["lint"], extensionsMore: 0, blocked: 1, disabled: 1, packages: ["pi-web"], packagesMore: 2 });
/** The host request client with PR 6's plans canned; `apply` answers a removal with each container's outcome. */
function pr6Fake({ answer = {}, plan = {} } = {}) {
  return hostRequestsFake({
    answer: {
      "leftover-remove:plan": (req) => ({ version: 1, id: "a".repeat(32), op: "leftover-remove", phase: "plan", state: "planned", reason: "ready", digest: HOST_DIGEST, plan: req.input.all ? (plan.leftover ?? LEFTOVER_PLAN) : { scope: "one", leftovers: [{ name: req.input.name, venue: "local" }], more: 0, held: 0, unread: [] }, transport: "queue" }),
      "leftover-remove:apply": (req) => (req.expected === HOST_DIGEST ? { version: 1, id: "b".repeat(32), op: "leftover-remove", phase: "apply", state: "applied", reason: "ready", effects: ["remove-leftover"], plan: { ...(plan.leftover ?? LEFTOVER_PLAN), leftovers: (plan.leftover ?? LEFTOVER_PLAN).leftovers.map((l) => ({ ...l, outcome: "removed" })) }, transport: "queue" } : { state: "refused", reason: "plan-stale" }),
      "import-pi:plan": { version: 1, id: "a".repeat(32), op: "import-pi", phase: "plan", state: "planned", reason: "ready", digest: HOST_DIGEST, plan: plan.import ?? IMPORT_PLAN, transport: "queue" },
      ...answer,
    },
  });
}

test("Remove a leftover and Remove all over their routes: the host's own list in words, a danger confirm, the apply bound to its digest, an audit row (#1293 PR 6)", async () => {
  const { paths } = deployment();
  const hostRequests = pr6Fake();
  const c = await start({ paths, a: { hostRequests } });
  const all = await c.both("host-leftover-remove", { host: "mini1", all: "1" });
  assert.equal(all.preview.agent.mode, "person");
  assert.equal(all.preview.danger, true, "a removed container cannot be brought back");
  assert.equal(all.preview.summary[0], "Remove 2 leftover job containers on mini1");
  assert.ok(all.preview.summary.includes("mini1's runtime lists them in this deployment's job namespace, and no job running there holds any of them: pi-job-gh-1 (Docker), pi-job-sabc (OpenShell)."), all.preview.summary.join(" | "));
  assert.ok(all.preview.summary.includes("1 container a running job holds is left alone."));
  assert.ok(all.preview.summary.includes("The runtime of Podman could not be listed, so a leftover there is not in this list."));
  assert.equal(all.preview.confirmLabel, "Remove them");
  assert.equal(all.preview.beforeDigest, HOST_DIGEST);
  assert.equal(all.confirm.status, 200, all.confirm.text);
  assert.deepEqual(hostRequests.asked.map(({ op, phase, input, expected }) => [op, phase, input, expected ?? null]), [["leftover-remove", "plan", { all: true }, null], ["leftover-remove", "apply", { all: true }, HOST_DIGEST]]);
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).target, lastWrite(c).outcome, lastWrite(c).beforeDigest], ["host-leftover-remove", "mini1", "ok", HOST_DIGEST]);
  const one = await c.both("host-leftover-remove", { host: "mini1", name: "pi-job-gh-1" });
  assert.equal(one.preview.summary[0], "Remove the leftover pi-job-gh-1 on mini1");
  assert.equal(one.preview.confirmLabel, "Remove it");
  assert.equal(one.confirm.status, 200, one.confirm.text);
  assert.deepEqual(hostRequests.asked.at(-1).input, { name: "pi-job-gh-1" });
  // The body is the closed vocabulary's: a name outside the job namespace, both or neither, refused before any host is asked.
  const before = hostRequests.asked.length;
  for (const bad of [{ host: "mini1" }, { host: "mini1", name: "pi-sandbox-x" }, { host: "mini1", name: "pi-job-x; rm -rf /" }, { host: "mini1", name: "pi-job-x", all: "1" }, { host: "mini1", all: "0" }, { host: "a:b", all: "1" }]) assert.equal((await c.act("host-leftover-remove", bad)).status, 400, JSON.stringify(bad));
  assert.equal(hostRequests.asked.length, before, "nothing was asked");
});

test("a leftover removal refuses: held by a running job, already gone, a stale plan at the confirm; and one that removed some says each (#1293 PR 6)", async () => {
  const { paths } = deployment();
  const held = pr6Fake({ answer: { "leftover-remove:plan": { state: "refused", reason: "leftover-held", plan: { scope: "one", leftovers: [], more: 0, held: 1, unread: [] } } } });
  const h = await start({ paths, a: { hostRequests: held } });
  const refused = await h.act("host-leftover-remove", { host: "mini1", name: "pi-job-live" });
  assert.equal(refused.status, 409);
  assert.equal(refused.json().error, "A job running on mini1 holds that container now, so it is not a leftover and was not removed.");
  assert.deepEqual(held.asked.map((r) => r.phase), ["plan"]);
  const gone = pr6Fake({ answer: { "leftover-remove:plan": { state: "unchanged", reason: "leftover-gone", plan: { scope: "one", leftovers: [], more: 0, held: 0, unread: [] } } } });
  const g = await start({ paths, a: { hostRequests: gone } });
  const nothing = await g.act("host-leftover-remove", { host: "mini1", name: "pi-job-old" });
  assert.equal(nothing.status, 200);
  assert.match(nothing.text, /lists no such leftover now, so there is nothing to remove/);
  assert.deepEqual(gone.asked.map((r) => r.phase), ["plan"]);
  let digest = HOST_DIGEST;
  const moving = pr6Fake({ answer: { "leftover-remove:apply": (req) => (req.expected === digest ? { state: "applied", reason: "ready" } : { state: "refused", reason: "plan-stale" }) } });
  const m = await start({ paths, a: { hostRequests: moving } });
  const preview = await m.act("host-leftover-remove", { host: "mini1", all: "1" });
  digest = "e".repeat(64);
  const stale = await m.confirm("host-leftover-remove", preview.json().ticket);
  assert.equal(stale.status, 409);
  assert.match(stale.json().error, /^mini1 changed since the preview, so nothing was done\. Preview it again\./);
  assert.deepEqual([lastWrite(m).kind, lastWrite(m).outcome], ["host-leftover-remove", "failed"]);
  const some = pr6Fake({ answer: { "leftover-remove:apply": { version: 1, id: "b".repeat(32), op: "leftover-remove", phase: "apply", state: "partial", reason: "leftover-held", effects: ["remove-leftover"], plan: { ...LEFTOVER_PLAN, leftovers: [{ name: "pi-job-gh-1", venue: "local", outcome: "removed" }, { name: "pi-job-sabc", venue: "openshell", outcome: "held" }] } } } });
  const p = await start({ paths, a: { hostRequests: some } });
  const partial = await p.both("host-leftover-remove", { host: "mini1", all: "1" });
  assert.equal(partial.confirm.status, 409);
  assert.equal(partial.confirm.json().error, "On mini1: pi-job-gh-1 removed; pi-job-sabc left alone: a job took it since the preview. Look again on its page.");
});

test("Import pi packages over its routes: what it stages by name and count, a danger confirm where it stages code, the child started, an audit row (#1293 PR 6)", async () => {
  const { paths } = deployment();
  const hostRequests = pr6Fake();
  const c = await start({ paths, a: { hostRequests } });
  const both = await c.both("host-import-pi", { host: "mini1" });
  assert.equal(both.preview.agent.mode, "person");
  assert.equal(both.preview.danger, true, "an extension and packages load in every job: a widening");
  assert.equal(both.preview.summary[0], "Import pi packages on mini1");
  assert.ok(both.preview.summary.includes("It copies models.json (definitions only), 2 skills, APPEND_SYSTEM.md, the MCP servers a job may connect."), both.preview.summary.join(" | "));
  assert.ok(both.preview.summary.includes("Extensions that load in every job from now on: lint. Their code runs against each job's input; vet each one."));
  assert.ok(both.preview.summary.includes("Packages staged at the version the host runs, loaded in every job but those whose trigger turns packages off: pi-web and 2 more."));
  assert.ok(both.preview.summary.includes("1 admin extension is never copied: it could start paid jobs from inside one."));
  assert.ok(both.preview.summary.includes("Its sign-ins, settings and sessions are never copied."));
  assert.equal(both.preview.confirmLabel, "Import");
  assert.equal(both.confirm.status, 200, both.confirm.text);
  assert.deepEqual(hostRequests.asked.map(({ op, phase, expected }) => [op, phase, expected ?? null]), [["import-pi", "plan", null], ["import-pi", "apply", HOST_DIGEST]]);
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).target, lastWrite(c).outcome], ["host-import-pi", "mini1", "ok"]);
  // Nothing but models and skills: no code is staged, so no danger confirm.
  const plain = pr6Fake({ plan: { import: { ...IMPORT_PLAN, extensions: [], packages: [], packagesMore: 0 } } });
  const q = await start({ paths, a: { hostRequests: plain } });
  assert.equal((await q.act("host-import-pi", { host: "mini1" })).json().danger, false);
  // The host's own refusals, in words, nothing asked beyond the plan.
  for (const [reason, words] of [["no-overlay-dir", /names no global pi overlay folder/], ["pi-literal-secret", /keeps a key written into its models\.json/], ["no-pi-setup", /has no pi setup of its own to import/]]) {
    const r = pr6Fake({ answer: { "import-pi:plan": { state: "refused", reason } } });
    const z = await start({ paths, a: { hostRequests: r } });
    const got = await z.act("host-import-pi", { host: "mini1" });
    assert.equal(got.status, 409, reason);
    assert.match(got.json().error, words);
    assert.deepEqual(r.asked.map((x) => x.phase), ["plan"]);
  }
  assert.equal((await c.act("host-import-pi", { host: "mini1", to: "/etc" })).status, 400, "a field the action does not take: never a folder the request chose");
});

test("a leftover's removal, the import and the deployment's resume are a person's: an agent token, a viewer and a read-only console are refused; a kept page cannot ask (#1293 PR 6)", async () => {
  const { paths } = deployment();
  const hostRequests = pr6Fake();
  const resumes = [];
  const fleet = { snapshot: async () => ({}), resumeDeployment: async () => (resumes.push(1), { results: [] }) };
  const killSwitchPlanFn = () => ({ refused: "two", disagreement: "VALKEY_URL differs", deploymentShown: "redis://env/0", otherShown: "redis://shell/0", resumeArgv: ["pi-dispatch", "resume", "--valkey-url", "redis://env/0"] });
  const c = await start({ paths, a: { hostRequests, fleet, killSwitchPlanFn } });
  const agent = await c.cookieFor(AGENT_TOKEN);
  const viewer = await c.cookieFor(VIEW_TOKEN);
  const bodies = [["host-leftover-remove", { host: "mini1", all: "1" }], ["host-import-pi", { host: "mini1" }], ["fleet-resume-deployment", {}]];
  for (const [name, body] of bodies) {
    assert.equal((await c.act(name, body, agent)).status, 403, `${name}: an agent token`);
    assert.equal((await c.act(name, body, viewer)).status, 403, `${name}: a viewer`);
  }
  const ro = await start({ paths, a: { hostRequests, fleet, killSwitchPlanFn }, readOnly: true });
  for (const [name, body] of bodies) assert.equal((await ro.act(name, body)).status, 403, `${name}: a read-only console`);
  assert.deepEqual(hostRequests.asked, [], "no host was asked");
  assert.deepEqual(resumes, [], "no Valkey was resumed");
  const { PAGE_ASKABLE_ACTIONS } = await import("../src/console/actions.mjs");
  for (const [name] of bodies) {
    assert.equal(actionNamed(name).agent.mode, "person");
    assert.deepEqual(actionNamed(name).agent.tools, [], `${name}: no tool reaches it`);
    assert.ok(!PAGE_ASKABLE_ACTIONS.includes(name), `${name}: a page a job wrote never asks it`);
  }
});

// ---- Update pi and Run canary (issue #1293 PR 6c) -----------------------------------------------------------------------------

const PI_UPDATE_PLAN = Object.freeze({ boundSec: 600, running: false, installed: "1.7.0", tested: "1.8.0", newest: "1.8.0", checks: "passing", lookAt: null, last: null });
const CANARY_PLAN = Object.freeze({ role: "editor", model: "anthropic/claude-sonnet-4-5", flow: "edit", count: 2, capMicros: 1_500_000, sources: 2, shareMicros: 750_000, boundMin: 70, running: false, last: null });
const CANARY_BODY = Object.freeze({ host: "mini1", role: "editor", model: "anthropic/claude-sonnet-4-5", flow: "edit", count: "2", capUsd: "1.50" });
function pr6cFake({ answer = {}, plan = {} } = {}) {
  return hostRequestsFake({
    answer: {
      "pi-update:plan": { version: 1, id: "a".repeat(32), op: "pi-update", phase: "plan", state: "planned", reason: "ready", digest: HOST_DIGEST, plan: plan.pi ?? PI_UPDATE_PLAN, transport: "queue" },
      "canary:plan": { version: 1, id: "a".repeat(32), op: "canary", phase: "plan", state: "planned", reason: "ready", digest: HOST_DIGEST, plan: plan.canary ?? CANARY_PLAN, transport: "queue" },
      ...answer,
    },
  });
}

test("Update pi over its routes: the host's pi and the look's newest with its checks, the staged packages' canaries, no job changed, the apply bound to its digest, an audit row (#1293 PR 6c)", async () => {
  const { paths } = deployment();
  const hostRequests = pr6cFake();
  const updates = { read: async () => ({ packages: [{ name: "pi-web", version: "1.0.0", newest: "1.1.0", state: "canary-completed" }, { name: "pi-lint", version: "2.0.0", newest: "2.1.0", state: "newer" }, { name: "pi-same", version: "1.0.0", newest: "1.0.0", state: "current" }] }) };
  const c = await start({ paths, a: { hostRequests, updates } });
  const both = await c.both("host-pi-update", { host: "mini1" });
  assert.equal(both.preview.agent.mode, "person");
  assert.equal(both.preview.paid, false);
  assert.equal(both.preview.danger, false);
  assert.equal(both.preview.summary[0], "Update pi on mini1");
  assert.ok(both.preview.summary.includes("mini1's worker runs pi update --all for the pi its account runs as its own, now 1.7.0: pi and every package it has installed, from the registry, as that account. It stops the update at 10 minutes if it has not finished."), both.preview.summary.join(" | "));
  assert.ok(both.preview.summary.includes("The newest pi its last look found is 1.8.0, and pi-dispatch's checks on it pass."));
  assert.ok(both.preview.summary.some((l) => l.startsWith("No job changes: every job runs the pi of its image, never this one, so a running job ends on the pi it started with.")), "running jobs keep their pi until they end");
  assert.ok(both.preview.summary.includes("Staged packages with a newer version, which the host's own pi may move to: pi-web 1.1.0 (its canary completed), pi-lint 2.1.0 (no canary of it has run)."), both.preview.summary.join(" | "));
  assert.equal(both.preview.summary.at(-1), "An update is not taken back from this page: pi keeps no copy of the version it replaced.");
  assert.equal(both.preview.confirmLabel, "Update pi");
  assert.equal(both.confirm.status, 200, both.confirm.text);
  assert.deepEqual(hostRequests.asked.map(({ op, phase, input, expected }) => [op, phase, input, expected ?? null]), [["pi-update", "plan", {}, null], ["pi-update", "apply", {}, HOST_DIGEST]]);
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).target, lastWrite(c).outcome, lastWrite(c).beforeDigest], ["host-pi-update", "mini1", "ok", HOST_DIGEST]);
  // The host's refusals in words, nothing asked beyond the plan; an update going says so and asks nothing more.
  for (const [reason, words] of [["no-own-pi", /has no pi of its own on its path/], ["setup-busy", /busy with an upgrade or a setup step/]]) {
    const r = pr6cFake({ answer: { "pi-update:plan": { state: "refused", reason } } });
    const got = await (await start({ paths, a: { hostRequests: r } })).act("host-pi-update", { host: "mini1" });
    assert.equal(got.status, 409, reason);
    assert.match(got.json().error, words);
    assert.deepEqual(r.asked.map((x) => x.phase), ["plan"]);
  }
  const going = pr6cFake({ answer: { "pi-update:plan": { state: "unchanged", reason: "running", plan: { ...PI_UPDATE_PLAN, running: true } } } });
  const busy = await (await start({ paths, a: { hostRequests: going } })).act("host-pi-update", { host: "mini1" });
  assert.match(busy.text, /An update of pi is already going on mini1/);
  // A plan that moved between the preview and the confirm: nothing started.
  let digest = HOST_DIGEST;
  const moving = pr6cFake({ answer: { "pi-update:apply": (req) => (req.expected === digest ? { state: "applied", reason: "ready" } : { state: "refused", reason: "plan-stale" }) } });
  const m = await start({ paths, a: { hostRequests: moving } });
  const preview = await m.act("host-pi-update", { host: "mini1" });
  digest = "e".repeat(64);
  const stale = await m.confirm("host-pi-update", preview.json().ticket);
  assert.equal(stale.status, 409);
  assert.match(stale.json().error, /^mini1 changed since the preview, so nothing was done\./);
  assert.equal((await c.act("host-pi-update", { host: "mini1", path: "/tmp/evil" })).status, 400, "a field the action does not take: never a pi the request chose");
});

test("Run canary over its routes: paid, its reserve the cap across its replays, every start on the fleet held while it runs, the apply bound to its digest and options, an audit row (#1293 PR 6c)", async () => {
  const { paths } = deployment();
  const hostRequests = pr6cFake();
  const c = await start({ paths, a: { hostRequests } });
  const both = await c.both("host-canary", { ...CANARY_BODY });
  assert.equal(both.preview.agent.mode, "person");
  assert.equal(both.preview.paid, true, "a canary is paid");
  assert.equal(both.preview.danger, false);
  assert.deepEqual(both.preview.reserve, { canary: true, dollarsMicros: 1_500_000, shareMicros: 750_000, runs: 2 });
  assert.equal(reserveText(both.preview.reserve), "It runs 2 replays, one at a time, each holding 1 job slot and at most $0.75 in each dollar window that applies; together at most $1.50.");
  assert.equal(both.preview.summary[0], "Run a canary of anthropic/claude-sonnet-4-5 for editor on mini1");
  assert.ok(both.preview.summary.includes("While it runs it holds every start on the whole fleet (the deployment's canary lease), and it refuses to start while any job runs. It stops at 70 minutes if it has not finished, as each replay stops at 30."), both.preview.summary.join(" | "));
  assert.ok(both.preview.summary.includes("If its worker stops or restarts, the canary stops its replay's container and gives the lease back before the worker goes."));
  assert.equal(both.preview.confirmLabel, "Run the canary for up to $1.50");
  assert.equal(both.confirm.status, 200, both.confirm.text);
  const input = { role: "editor", model: "anthropic/claude-sonnet-4-5", flow: "edit", count: 2, capUsd: "1.50" };
  assert.deepEqual(hostRequests.asked.map(({ op, phase, input: i, expected }) => [op, phase, i, expected ?? null]), [["canary", "plan", input, null], ["canary", "apply", input, HOST_DIGEST]]);
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).target, lastWrite(c).outcome, lastWrite(c).beforeDigest], ["host-canary", "mini1", "ok", HOST_DIGEST]);
  // The body is the canary's own options: anything else is refused before a host is asked.
  const before = hostRequests.asked.length;
  for (const bad of [{ role: "inherit" }, { role: "Editor" }, { model: "anthropic/a/b" }, { model: "no-slash" }, { flow: "../x" }, { count: "11" }, { count: "0" }, { capUsd: "abc" }, { capUsd: "0" }, { capUsd: "1.1234567" }, { host: "a b" }]) {
    assert.equal((await c.act("host-canary", { ...CANARY_BODY, ...bad })).status, 400, JSON.stringify(bad));
  }
  assert.equal((await c.act("host-canary", { ...CANARY_BODY, exec: "rm" })).status, 400, "a field the action does not take");
  assert.equal(hostRequests.asked.length, before, "nothing was asked");
  // What the host refuses first, in words; nothing asked beyond the plan.
  for (const [reason, words] of [["canary-busy", /Another canary holds the deployment's lease now/], ["canary-no-sources", /kept no completed run of this flow under this role/], ["canary-venue", /local Docker venue alone/], ["canary-model", /pinned first-party chat model/]]) {
    const r = pr6cFake({ answer: { "canary:plan": { state: "refused", reason } } });
    const got = await (await start({ paths, a: { hostRequests: r } })).act("host-canary", { ...CANARY_BODY });
    assert.equal(got.status, 409, reason);
    assert.match(got.json().error, words);
    assert.deepEqual(r.asked.map((x) => x.phase), ["plan"]);
  }
  // The last canary asked there, in closed words.
  const after = pr6cFake({ plan: { canary: { ...CANARY_PLAN, last: { at: Date.now() - 120_000, state: "refused", reason: "jobs-active", role: "editor", model: "anthropic/claude-sonnet-4-5", flow: "edit" } } } });
  const lastPreview = await (await start({ paths, a: { hostRequests: after } })).act("host-canary", { ...CANARY_BODY });
  assert.ok(lastPreview.json().summary.some((l) => /The last canary asked there \(anthropic\/claude-sonnet-4-5 for editor, flow edit\) .* ago refused before it paid: jobs were running\./.test(l)), lastPreview.json().summary.join(" | "));
  let digest = HOST_DIGEST;
  const moving = pr6cFake({ answer: { "canary:apply": (req) => (req.expected === digest ? { state: "applied", reason: "ready" } : { state: "refused", reason: "plan-stale" }) } });
  const m = await start({ paths, a: { hostRequests: moving } });
  const preview = await m.act("host-canary", { ...CANARY_BODY });
  digest = "e".repeat(64);
  const stale = await m.confirm("host-canary", preview.json().ticket);
  assert.equal(stale.status, 409);
  assert.match(stale.json().error, /^mini1 changed since the preview, so nothing was done\./);
  assert.deepEqual([lastWrite(m).kind, lastWrite(m).outcome], ["host-canary", "failed"]);
});

test("Update pi and Run canary are a person's: an agent token, a viewer and a read-only console are refused; no tool and no kept page reaches them (#1293 PR 6c)", async () => {
  const { paths } = deployment();
  const hostRequests = pr6cFake();
  const c = await start({ paths, a: { hostRequests } });
  const agent = await c.cookieFor(AGENT_TOKEN);
  const viewer = await c.cookieFor(VIEW_TOKEN);
  const bodies = [["host-pi-update", { host: "mini1" }], ["host-canary", { ...CANARY_BODY }]];
  for (const [name, body] of bodies) {
    assert.equal((await c.act(name, body, agent)).status, 403, `${name}: an agent token`);
    assert.equal((await c.act(name, body, viewer)).status, 403, `${name}: a viewer`);
  }
  const ro = await start({ paths, a: { hostRequests }, readOnly: true });
  for (const [name, body] of bodies) assert.equal((await ro.act(name, body)).status, 403, `${name}: a read-only console`);
  assert.deepEqual(hostRequests.asked, [], "no host was asked");
  const { PAGE_ASKABLE_ACTIONS } = await import("../src/console/actions.mjs");
  for (const [name] of bodies) {
    assert.equal(actionNamed(name).agent.mode, "person");
    assert.deepEqual(actionNamed(name).agent.tools, [], `${name}: no tool reaches it`);
    assert.ok(!PAGE_ASKABLE_ACTIONS.includes(name), `${name}: a page a job wrote never asks it`);
  }
});

// ---- Back up now and Restore (issue #1322, #1293 PR 11) -------------------------------------------------------------------

const BACKUP_PLAN = Object.freeze({ mode: "drain", sessions: false, scope: "full", valkey: "docker", writers: ["worker", "receiver", "console"], entries: 412, bytes: 3_250_000, secret: ["env", "host-seal-key", "console-tokens"], jobs: [{ id: "gh-1", ageSec: 90 }], jobsMore: 0, drainMin: 10, manager: "systemd", last: { op: "backup", backup: "2026-12-01T080000Z", state: "completed", reason: null, at: T0 - 86_400_000, endedAt: T0 - 86_390_000, stoppedSec: 42, entries: 400 }, backups: 3 });
const RESTORE_PLAN = Object.freeze({ backup: "2026-12-01T080000Z", at: Date.UTC(2026, 11, 1, 8), release: "5.6.1", from: "mini1", sameHost: true, scope: "full", entries: 400, bytes: 3_000_000, secret: 3, withSessions: false, volume: true, valkey: "docker", oneShots: [{ type: "issue", number: 40, flow: "deploy" }], oneShotsMore: 0, windows: [{ window: "month", shortMicros: 2_500_000 }], held: ["gh-held-1"], heldMore: 0, newer: 7, notes: [], revoked: [{ name: "alice", role: "operator" }, { name: "ci-bot", role: "agent" }], revokedMore: 1, writers: ["worker", "receiver"], jobs: [], jobsMore: 0, mode: "drain", drainMin: 10, manager: "launchd", last: null });
const BACKUP_BODY = Object.freeze({ host: "mini1", jobs: "drain", sessions: "0" });
const RESTORE_BODY = Object.freeze({ host: "mini1", backup: "2026-12-01T080000Z", jobs: "drain" });
function pr11Fake({ answer = {}, plan = {}, self = null } = {}) {
  const fake = hostRequestsFake({
    answer: {
      "backup:plan": (req) => ({ version: 1, id: "a".repeat(32), op: "backup", phase: "plan", state: "planned", reason: "ready", digest: HOST_DIGEST, plan: { ...(plan.backup ?? BACKUP_PLAN), mode: req.input.jobs, sessions: req.input.sessions }, transport: "queue" }),
      "restore:plan": (req) => ({ version: 1, id: "a".repeat(32), op: "restore", phase: "plan", state: "planned", reason: "ready", digest: HOST_DIGEST, plan: { ...(plan.restore ?? RESTORE_PLAN), backup: req.input.backup, mode: req.input.jobs }, transport: "queue" }),
      ...answer,
    },
  });
  fake.self = () => self;
  return fake;
}

test("Back up now over its routes: what stops, the jobs, the size and the secrets, this console's own line, the apply bound to its digest, an audit row (#1322)", async () => {
  const { paths } = deployment();
  const hostRequests = pr11Fake();
  const c = await start({ paths, a: { hostRequests } });
  const both = await c.both("host-backup", { ...BACKUP_BODY });
  assert.equal(both.preview.agent.mode, "person");
  assert.equal(both.preview.paid, false);
  assert.equal(both.preview.danger, false, "a wait for the jobs is no danger");
  const lines = both.preview.summary;
  assert.equal(lines[0], "Back up mini1 now");
  assert.ok(lines.includes("mini1's worker starts this deployment's own backup there as a transient systemd unit of its own, which keeps running while the worker is stopped."), lines.join(" | "));
  assert.ok(lines.includes("On mini1 it stops the worker, the receiver and the console, sees each one stopped, and starts them again in reverse once it is done."), lines.join(" | "));
  assert.ok(lines.includes("The console service on mini1 stops with them and starts again after."), "another host's console");
  assert.ok(lines.some((l) => /^mini1's worker runs 1 job now: gh-1 \(.*\)\. It waits up to 10 minutes for them first, with the shared queue paused, so no host starts a new job from it until everything has started again; past that it stops nothing and the run is refused\.$/.test(l)), lines.join(" | "));
  assert.ok(lines.includes("It copies 412 files (3.1 MiB) and the volume, each with its time kept and its checksum in the manifest, the sessions and checkpoints left out. The services stay stopped while it copies: the last backup kept them stopped for 42 seconds."), lines.join(" | "));
  assert.ok(lines.includes("Secret, to keep encrypted and never in a repository: the .env, the host's seal key and the console's sign-in tokens."), lines.join(" | "));
  assert.ok(lines.includes("It stops at its deadline, 5 hours 45 minutes after it starts, and starts everything again if it gets that far."), lines.join(" | "));
  assert.ok(lines.some((l) => l.startsWith("It writes a new folder, named for the time it starts, under the folder mini1's PI_BACKUP_DIR names, beside the 3 backups there.")), lines.join(" | "));
  assert.ok(lines.some((l) => l.startsWith("The last backup, 2026-12-01T080000Z, completed ") && l.includes("The services were stopped for 42 seconds. It holds 400 entries.")), lines.join(" | "));
  assert.equal(both.preview.confirmLabel, "Back up now");
  assert.equal(both.confirm.status, 200, both.confirm.text);
  assert.deepEqual(hostRequests.asked.map(({ op, phase, input, expected }) => [op, phase, input, expected ?? null]), [["backup", "plan", { jobs: "drain", sessions: false }, null], ["backup", "apply", { jobs: "drain", sessions: false }, HOST_DIGEST]]);
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).target, lastWrite(c).outcome, lastWrite(c).beforeDigest], ["host-backup", "mini1", "ok", HOST_DIGEST]);
  // This console's own host: the page says it goes down and comes back, before the Confirm.
  const own = await (await start({ paths, a: { hostRequests: pr11Fake({ self: "mini1" }) } })).act("host-backup", { ...BACKUP_BODY, sessions: "1" });
  assert.ok(own.json().summary.includes("This console runs on mini1, so it stops with them: this page loses its connection while the services are stopped, and comes back when the console starts again. Reload it then to read how it ended on the Backup card."), own.json().summary.join(" | "));
  assert.ok(own.json().summary.some((l) => l.includes("the sessions and checkpoints included")));
  // Interrupting the jobs is a danger confirm, and says what it interrupts.
  const cut = await (await start({ paths, a: { hostRequests: pr11Fake() } })).act("host-backup", { ...BACKUP_BODY, jobs: "interrupt" });
  assert.equal(cut.json().danger, true);
  assert.equal(cut.json().confirmLabel, "Back up now, interrupting the jobs");
  assert.ok(cut.json().summary.some((l) => l.startsWith("It interrupts the 1 job mini1's worker runs now, as a stop does: gh-1")), cut.json().summary.join(" | "));
  // The body is the jobs and the sessions: a folder, a path or any other field is refused before a host is asked.
  const before = hostRequests.asked.length;
  for (const bad of [{ jobs: "later" }, { sessions: "yes" }, { host: "a b" }]) assert.equal((await c.act("host-backup", { ...BACKUP_BODY, ...bad })).status, 400, JSON.stringify(bad));
  for (const extra of [{ folder: "/srv/backups" }, { path: "/tmp/x" }, { dir: "/" }]) assert.equal((await c.act("host-backup", { ...BACKUP_BODY, ...extra })).status, 400, `${JSON.stringify(extra)}: never a folder the request chose`);
  assert.equal(hostRequests.asked.length, before, "nothing was asked");
  // What the host refuses, in words, nothing asked beyond the plan; the command stays the fallback where no manager keeps a run.
  for (const [reason, words] of [["backup-dir-unsafe", /^mini1's backup folder is not this account's own/], ["no-backup-dir", /names no folder for its backups \(PI_BACKUP_DIR\)/], ["no-detached-run", /no service manager that can keep a backup running while its worker is stopped/], ["backup-running", /A backup or a restore is running on mini1 now/], ["not-managed", /No service manager runs mini1's worker/], ["upgrading", /An upgrade is going on mini1, so no backup was asked beside it/], ["running", /a backup stops the worker that runs it/], ["writer-system-unit", /runs as a system service, which a backup never stops/], ["process-timeout", /check of the backup did not finish in time/]]) {
    const r = pr11Fake({ answer: { "backup:plan": { state: "refused", reason } } });
    const got = await (await start({ paths, a: { hostRequests: r } })).act("host-backup", { ...BACKUP_BODY });
    assert.equal(got.status, 409, reason);
    assert.match(got.json().error, words, reason);
    assert.deepEqual(r.asked.map((x) => x.phase), ["plan"]);
  }
  // The PR 11 lab: a setup lock whose holder is gone is said as such, the file named and its removal folded below.
  const gone = await (await start({ paths, a: { hostRequests: pr11Fake({ answer: { "backup:plan": { state: "refused", reason: "setup-lock-stale" } } }) } })).act("host-backup", { ...BACKUP_BODY });
  assert.equal(gone.status, 409);
  assert.match(gone.json().error, /^mini1's deployment setup lock is held by a process that is gone, so nothing was started: no upgrade or setup step runs there now\. Remove the file \.pi-dispatch-setup\.lock from its deployment folder on mini1, then try again\./);
  assert.match(gone.json().html, /<details class="fallback">[^]*<code><span>rm<\/span> <span>\.pi-dispatch-setup\.lock<\/span><\/code>/);
  // An apply refused the same way (an upgrade's, a pi update's) names the file in its words.
  const piStale = await (await start({ paths, a: { hostRequests: pr6cFake({ answer: { "pi-update:plan": { state: "refused", reason: "setup-lock-stale" } } }) } })).act("host-pi-update", { host: "mini1" });
  assert.match(piStale.json().error, /Remove the file \.pi-dispatch-setup\.lock/);
  // A plan that moved between the preview and the confirm: nothing started.
  let digest = HOST_DIGEST;
  const moving = pr11Fake({ answer: { "backup:apply": (req) => (req.expected === digest ? { state: "applied", reason: "ready" } : { state: "refused", reason: "plan-stale" }) } });
  const m = await start({ paths, a: { hostRequests: moving } });
  const preview = await m.act("host-backup", { ...BACKUP_BODY });
  digest = "e".repeat(64);
  const stale = await m.confirm("host-backup", preview.json().ticket);
  assert.equal(stale.status, 409);
  assert.match(stale.json().error, /^mini1 changed since the preview, so nothing was done\./);
  assert.deepEqual([lastWrite(m).kind, lastWrite(m).outcome], ["host-backup", "failed"]);
});

test("Restore over its routes: a danger confirm, restore --check's list in words, only a backup id, refused as the check refuses (#1322)", async () => {
  const { paths } = deployment();
  const hostRequests = pr11Fake();
  const c = await start({ paths, a: { hostRequests } });
  const both = await c.both("host-restore", { ...RESTORE_BODY });
  assert.equal(both.preview.agent.mode, "person");
  assert.equal(both.preview.danger, true, "a restore is a danger confirm");
  const lines = both.preview.summary;
  assert.equal(lines[0], "Restore mini1 from 2026-12-01T080000Z");
  assert.ok(lines.includes("mini1's worker starts this deployment's own restore there as a launchd job of its own: the backup of 2026-12-01 08:00 UTC, written by pi-dispatch 5.6.1 on mini1, 400 entries (2.9 MiB), every checksum matching its manifest."), lines.join(" | "));
  assert.ok(lines.includes("It puts back the Valkey volume too: the queue, the spend counters and the wait list return to that time."));
  assert.ok(lines.includes("One-shots that fire again, spent now and not in the backup: issue trigger on #40 (flow deploy). Each fires on its next event: change or delete its trigger on Triggers after the restore unless a second run is wanted."), lines.join(" | "));
  assert.ok(lines.includes("Spend windows that under-count once its counters are back: the month's by at least $2.50. Until each window ends, its cap lets that much more through."), lines.join(" | "));
  assert.ok(lines.includes("Held jobs that come back, held in the backup and not now: gh-held-1."));
  assert.ok(lines.includes("7 run records newer than the backup stay as they are."));
  // Issue #1309: the automations whose follow-ups an older triggers.json or projects.json starts again, beside the one-shots; none, no line.
  assert.ok(!lines.some((line) => line.includes("Follow-ups")));
  const again = restoreLines("mini1", { ...RESTORE_PLAN, followUps: [{ row: 1, flow: "fix", forge: "github" }, { row: 4, flow: null, forge: "forgejo" }], followUpsMore: 2 });
  assert.equal(again[again.findIndex((line) => line.startsWith("One-shots that fire again")) + 1], "Follow-ups that start again by themselves, each a paid run, off here now and on in the backup: row 1, flow fix on GitHub and row 4 on Forgejo and 2 more. Turn them off again after the restore, on the automation's page or in the project's Settings.");
  // The security review of PR 11: the tokens that stay revoked, the manifest the run is bound to, and its deadline.
  assert.ok(lines.includes("Console sign-in tokens the backup holds and that were revoked since stay revoked: alice (operator), ci-bot (agent) and 1 more. Whoever held them does not get back in."), lines.join(" | "));
  assert.ok(lines.includes("The run is bound to this backup's manifest as previewed: if it changes before the restore writes anything, the restore is refused. It stops at its deadline, 5 hours 45 minutes after it starts, and starts everything again if it gets that far."), lines.join(" | "));
  assert.ok(lines.includes("mini1's worker runs no job now."));
  assert.equal(lines.at(-1), "A restore is not taken back from this page: Back up now first to keep what is there now.");
  assert.equal(both.preview.confirmLabel, "Restore");
  assert.equal(both.confirm.status, 200, both.confirm.text);
  assert.deepEqual(hostRequests.asked.map(({ op, phase, input, expected }) => [op, phase, input, expected ?? null]), [["restore", "plan", { backup: "2026-12-01T080000Z", jobs: "drain" }, null], ["restore", "apply", { backup: "2026-12-01T080000Z", jobs: "drain" }, HOST_DIGEST]]);
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).target, lastWrite(c).outcome], ["host-restore", "mini1", "ok"]);
  // Another host's backup keeps this host's seal key; no counters means the windows are not judged.
  const other = await (await start({ paths, a: { hostRequests: pr11Fake({ plan: { restore: { ...RESTORE_PLAN, from: "build3", sameHost: false, windows: [], notes: ["no-counters"] } } }) } })).act("host-restore", { ...RESTORE_BODY });
  assert.ok(other.json().summary.includes("It was taken on build3, so mini1 keeps its own seal key: what the console sealed to build3 stays sealed to it."), other.json().summary.join(" | "));
  assert.ok(other.json().summary.includes("The backup recorded no spend counters, so the windows are not judged."));
  // A backup by its id alone: a path in its place is refused before a host is asked.
  const before = hostRequests.asked.length;
  for (const bad of [{ backup: "../../etc" }, { backup: "/srv/backups/x" }, { backup: "a/b" }, { backup: "" }, { jobs: "now" }]) assert.equal((await c.act("host-restore", { ...RESTORE_BODY, ...bad })).status, 400, JSON.stringify(bad));
  assert.equal((await c.act("host-restore", { ...RESTORE_BODY, folder: "/srv" })).status, 400, "a field the action does not take");
  assert.equal(hostRequests.asked.length, before, "nothing was asked");
  for (const [reason, words] of [["backup-dir-unsafe", /^mini1's backup folder is not this account's own/], ["entry-unsafe", /is a link, not a plain file, or another account's/], ["key-path-refused", /where neither its \.env nor mini1's names a key path/], ["tokens-unreadable", /a revoked one must not come back/], ["manifest-changed", /manifest changed while it was being checked/], ["backup-unknown", /lists no backup of that id now/], ["backup-newer", /A newer pi-dispatch wrote that backup: upgrade mini1 to its release first/], ["checksum-mismatch", /no longer matches its manifest/], ["valkey-absent", /runs no Valkey of this deployment/], ["backup-running", /A backup or a restore is running on mini1 now/]]) {
    const r = pr11Fake({ answer: { "restore:plan": { state: "refused", reason } } });
    const got = await (await start({ paths, a: { hostRequests: r } })).act("host-restore", { ...RESTORE_BODY });
    assert.equal(got.status, 409, reason);
    assert.match(got.json().error, words, reason);
    assert.deepEqual(r.asked.map((x) => x.phase), ["plan"]);
  }
});

test("Back up now and Restore are a person's: an agent token, a viewer and a read-only console are refused; no tool and no kept page reaches them (#1322)", async () => {
  const { paths } = deployment();
  const hostRequests = pr11Fake();
  const c = await start({ paths, a: { hostRequests } });
  const agent = await c.cookieFor(AGENT_TOKEN);
  const viewer = await c.cookieFor(VIEW_TOKEN);
  const bodies = [["host-backup", { ...BACKUP_BODY }], ["host-restore", { ...RESTORE_BODY }]];
  for (const [name, body] of bodies) {
    assert.equal((await c.act(name, body, agent)).status, 403, `${name}: an agent token`);
    assert.equal((await c.act(name, body, viewer)).status, 403, `${name}: a viewer`);
  }
  const ro = await start({ paths, a: { hostRequests }, readOnly: true });
  for (const [name, body] of bodies) assert.equal((await ro.act(name, body)).status, 403, `${name}: a read-only console`);
  assert.deepEqual(hostRequests.asked, [], "no host was asked");
  const { PAGE_ASKABLE_ACTIONS, PAGE_UNASKABLE } = await import("../src/console/actions.mjs");
  for (const [name] of bodies) {
    assert.equal(actionNamed(name).agent.mode, "person");
    assert.deepEqual(actionNamed(name).agent.tools, [], `${name}: no tool reaches it`);
    assert.ok(PAGE_UNASKABLE.includes(name) && !PAGE_ASKABLE_ACTIONS.includes(name), `${name}: a page a job wrote never asks it`);
  }
});

test("Resume the deployment's Valkey: where the console and the .env name two, it resumes the .env's alone, names both, and refuses once they agree (#1293 PR 6)", async () => {
  const { paths } = deployment();
  const calls = [];
  const fleet = {
    snapshot: async () => ({}),
    resume: async () => (calls.push("resume"), { results: [] }),
    // The reader plans again at the switch, as `resumeDeployment` does: two that agree by then are refused, nothing resumed.
    resumeDeployment: async () => (agree ? { refused: "the two Valkeys agree now, so the fleet's own resume resumes the deployment's" } : (calls.push("resumeDeployment"), { results: [{ shown: "redis://env/0", res: { ok: true, queues: ["pi-jobs", "pi-jobs@mini1"] } }], disagreement: null })),
  };
  let agree = false;
  const two = { refused: "VALKEY_URL differs: it resumes neither", disagreement: "this shell's VALKEY_URL and the deployment .env's differ", deploymentShown: "redis://env/0", otherShown: "redis://shell/0", resumeArgv: ["pi-dispatch", "resume", "--valkey-url", "redis://env/0"] };
  const c = await start({ paths, a: { fleet, killSwitchPlanFn: ({ paused }) => (agree || paused ? { urls: ["redis://env/0"], disagreement: null } : two) } });
  const plain = await c.act("fleet-resume", {});
  assert.equal(plain.status, 400, "the fleet's own Resume still refuses");
  assert.match(plain.json().html ?? "", /Resume the deployment&#39;s Valkey|Resume the deployment's Valkey/);
  assert.match(plain.json().html ?? "", /<details class="fallback">/, "the command folded, never the way in");
  const both = await c.both("fleet-resume-deployment", {});
  assert.equal(both.preview.agent.mode, "person");
  assert.equal(both.preview.summary[0], "Resume every queue on redis://env/0, the Valkey the deployment's .env names: queued jobs start spending again");
  assert.match(both.preview.summary[1], /This console's own environment names redis:\/\/shell\/0 \(the shell it was started from\), which the service does not read; nothing is resumed there\./);
  assert.ok(!JSON.stringify(both.preview).includes("secret-pass"), "a Valkey password is never shown");
  assert.equal(both.confirm.status, 200, both.confirm.text);
  assert.deepEqual(calls, ["resumeDeployment"], "the deployment's alone, never the plain resume");
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).outcome], ["fleet-resume-deployment", "ok"]);
  // They agree now: the fleet's own Resume does it, and this one refuses before anything is resumed.
  agree = true;
  const refused = await c.act("fleet-resume-deployment", {});
  assert.equal(refused.status, 409);
  assert.match(refused.json().error, /name the same Valkey now/);
  // Agreeing between the preview and the confirm: the reader's own plan at the switch refuses, nothing resumed.
  agree = false;
  const preview = await c.act("fleet-resume-deployment", {});
  agree = true;
  const late = await c.confirm("fleet-resume-deployment", preview.json().ticket);
  assert.notEqual(late.status, 200);
  assert.deepEqual(calls, ["resumeDeployment"]);
});

// ---- a host's settings (issue #1293 PR 4, INT-ENV-REGISTRY) ------------------------------------------------------------------

const envPlan = (input, { before = { set: true, value: "3" }, widens = false, restart = { services: ["worker"], mode: input.restart ?? "drained", deadlineMin: (input.restart ?? "drained") === "drained" ? 30 : null, managed: true, manager: "systemd" }, jobs = [] } = {}) => ({ key: input.key, before, after: input.value === undefined ? { set: false, value: null } : { set: true, value: input.value }, widens, restart, jobs, jobsMore: 0 });
function settingsFake(planOf, { digest = HOST_DIGEST, effects = ["write-env", "restart-scheduled"] } = {}) {
  return hostRequestsFake({ digest, answer: {
    plan: (req) => ({ version: 1, id: "a".repeat(32), op: req.op, phase: "plan", state: "planned", reason: "ready", digest, plan: planOf(req), transport: "queue" }),
    apply: (req) => (req.expected === digest ? { version: 1, id: "b".repeat(32), op: req.op, phase: "apply", state: "applied", reason: "ready", effects, transport: "queue" } : { state: "refused", reason: "plan-stale" }),
  } });
}

test("a host's .env over its routes: the host's plan in words, the value now and after, the restart, the ticket binding its digest, an audit row (#1293 PR 4)", async () => {
  const { paths } = deployment();
  const hostRequests = settingsFake((req) => envPlan(req.input));
  const c = await start({ paths, a: { hostRequests } });
  const set = await c.both("host-env-set", { host: "mini1", key: "PI_CONCURRENCY", value: "5", restart: "drained" });
  assert.equal(set.preview.agent.mode, "person");
  assert.deepEqual(set.preview.summary, ["Set PI_CONCURRENCY on mini1", "How many jobs this host runs at once.", "Now: 3. After this: 5.", "The worker on mini1 stops taking jobs, waits up to 30 minutes for the jobs it runs, then restarts through its systemd user service; past that what still runs is interrupted. Other hosts go on taking jobs."]);
  assert.equal(set.preview.danger, false);
  assert.equal(set.preview.beforeDigest, HOST_DIGEST);
  assert.equal(set.confirm.status, 200, set.confirm.text);
  assert.deepEqual(hostRequests.asked.map(({ op, phase, input, expected }) => [op, phase, input, expected ?? null]), [["env-set", "plan", { key: "PI_CONCURRENCY", value: "5", restart: "drained" }, null], ["env-set", "apply", { key: "PI_CONCURRENCY", value: "5", restart: "drained" }, HOST_DIGEST]]);
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).target, lastWrite(c).outcome], ["host-env-set", "mini1", "ok"]);
  assert.match(set.confirm.text, /Set PI_CONCURRENCY on mini1; the worker restarts once its jobs finish/);
  // The Undo is the inverse write with the value the plan saw.
  assert.match(set.preview.html, /Set PI_CONCURRENCY back to 3 on mini1/);
  const unset = await c.both("host-env-unset", { host: "mini1", key: "PI_UPDATES_LOOK", restart: "later" });
  assert.equal(unset.preview.summary[0], "Unset PI_UPDATES_LOOK on mini1");
  assert.equal(unset.confirm.status, 200, unset.confirm.text);
  assert.deepEqual(hostRequests.asked.at(-1).input, { key: "PI_UPDATES_LOOK", restart: "later" });
});

test("a change that widens what jobs may do has its own line and a danger confirm; a restart now names what it interrupts (#1293 PR 4)", async () => {
  const { paths } = deployment();
  const hostRequests = settingsFake((req) => envPlan(req.input, { before: { set: false, value: null }, widens: req.input.key === "PI_EGRESS", jobs: req.input.restart === "now" ? [{ id: "gh-7", ageSec: 120 }] : [], restart: { services: ["worker"], mode: req.input.restart, deadlineMin: null, managed: true, manager: "launchd" } }));
  const c = await start({ paths, a: { hostRequests } });
  const off = await c.act("host-env-set", { host: "mini1", key: "PI_EGRESS", value: "0", restart: "later" });
  assert.equal(off.status, 200, off.text);
  assert.equal(off.json().danger, true);
  assert.ok(off.json().summary.includes("This widens what jobs may do: jobs reach any address, not only the allowlist."), off.json().summary.join(" | "));
  assert.equal(off.json().confirmLabel, "Confirm the wider setting");
  const now = await c.act("host-env-set", { host: "mini1", key: "PI_UPDATES_LOOK", value: "1", restart: "now" });
  assert.equal(now.json().danger, true, "a restart now that interrupts a job");
  assert.ok(now.json().summary.includes("The worker on mini1 restarts now and interrupts the 1 job it runs: gh-7 (2m). A durable run recovers on its own; any other ends."), now.json().summary.join(" | "));
});

test("a host's settings refuse before any host is asked: a never key, a secret, a value its reader refuses (never echoed), a bad restart (#1293 PR 4)", async () => {
  const { paths } = deployment();
  const hostRequests = settingsFake((req) => envPlan(req.input));
  const c = await start({ paths, a: { hostRequests } });
  const never = await c.act("host-env-set", { host: "mini1", key: "PI_CONSOLE_READ_ONLY", value: "0", restart: "later" });
  assert.equal(never.status, 409);
  assert.equal(never.json().error, "PI_CONSOLE_READ_ONLY is never changed from a browser: a safety switch a browser must not lift. Nothing was asked.");
  assert.equal((await c.act("host-env-unset", { host: "mini1", key: "VALKEY_URL", restart: "later" })).status, 409);
  const secret = await c.act("host-env-set", { host: "mini1", key: "WEBHOOK_SECRET", value: "hunter2hunter2", restart: "later" });
  assert.equal(secret.status, 409);
  assert.ok(!secret.text.includes("hunter2"), "a secret is never echoed");
  const bad = await c.act("host-env-set", { host: "mini1", key: "PI_CONCURRENCY", value: "lots-of-jobs", restart: "later" });
  assert.equal(bad.status, 400);
  assert.match(bad.json().error, /^That is not a value PI_CONCURRENCY takes: How many jobs this host runs at once\. The value is not shown back, and nothing was asked\.$/);
  assert.ok(!bad.text.includes("lots-of-jobs"));
  assert.equal((await c.act("host-env-set", { host: "mini1", key: "PI_CONCURRENCY", value: "4", restart: "soon" })).status, 400);
  assert.equal((await c.act("host-env-set", { host: "mini1", key: "NOT_A_KEY", value: "4", restart: "later" })).status, 400);
  assert.equal((await c.act("host-setting-set", { host: "mini1", key: "secretProfiles", value: "x" })).status, 400, "an operator-only overlay key");
  assert.deepEqual(hostRequests.asked, [], "no host was asked");
  // A key only the console's own host may change, asked of another: the client's own refusal, in words.
  const elsewhere = hostRequestsFake({ answer: { plan: { state: "refused", reason: "key-local" } } });
  const e = await start({ paths, a: { hostRequests: elsewhere } });
  const local = await e.act("host-env-set", { host: "mini2", key: "PI_SECRET_RESOLVER_ROOTS", value: "/srv/resolvers", restart: "later" });
  assert.equal(local.status, 409);
  assert.match(local.json().error, /^PI_SECRET_RESOLVER_ROOTS is changed only on this console's own host, through its setup child: the bound on which scripts the console may declare/);
  // A plan the host refuses as stale at the confirm: nothing applied, the row failed.
  let digest = HOST_DIGEST;
  const moving = hostRequestsFake({ answer: { plan: (req) => ({ version: 1, id: "a".repeat(32), op: req.op, phase: "plan", state: "planned", reason: "ready", digest: HOST_DIGEST, plan: envPlan(req.input), transport: "queue" }), apply: (req) => (req.expected === digest ? { state: "applied", reason: "ready" } : { state: "refused", reason: "plan-stale" }) } });
  const m = await start({ paths, a: { hostRequests: moving } });
  const preview = await m.act("host-env-set", { host: "mini1", key: "PI_CONCURRENCY", value: "4", restart: "later" });
  digest = "e".repeat(64);
  const stale = await m.confirm("host-env-set", preview.json().ticket);
  assert.equal(stale.status, 409);
  assert.match(stale.json().error, /^mini1 changed since the preview, so nothing was done/);
  assert.deepEqual([lastWrite(m).kind, lastWrite(m).outcome], ["host-env-set", "failed"]);
});

test("a host's settings and the console's restart are a person's: an agent token, a viewer and a read-only console are refused, a kept page cannot ask (#1293 PR 4)", async () => {
  const { paths } = deployment();
  const hostRequests = settingsFake((req) => envPlan(req.input));
  const consoleRestart = { managed: () => true, schedule: () => true };
  const c = await start({ paths, a: { hostRequests, consoleRestart } });
  const agent = await c.cookieFor(AGENT_TOKEN);
  const viewer = await c.cookieFor(VIEW_TOKEN);
  const bodies = [["host-env-set", { host: "mini1", key: "PI_CONCURRENCY", value: "4", restart: "later" }], ["host-env-unset", { host: "mini1", key: "PI_CONCURRENCY", restart: "later" }], ["host-setting-set", { host: "mini1", key: "concurrency", value: "4" }], ["host-setting-unset", { host: "mini1", key: "concurrency" }], ["console-restart", {}]];
  for (const [name, body] of bodies) {
    assert.equal((await c.act(name, body, agent)).status, 403, `${name}: an agent token`);
    assert.equal((await c.act(name, body, viewer)).status, 403, `${name}: a viewer`);
    assert.equal(actionNamed(name).agent.mode, "person");
    assert.deepEqual(actionNamed(name).agent.tools, [], `${name}: no tool reaches it`);
  }
  assert.deepEqual(hostRequests.asked, []);
  const ro = await start({ paths, a: { hostRequests, consoleRestart }, readOnly: true });
  for (const [name, body] of bodies) assert.equal((await ro.act(name, body)).status, 403, `${name}: a read-only console`);
  const { PAGE_ASKABLE_ACTIONS } = await import("../src/console/actions.mjs");
  for (const [name] of bodies) assert.ok(!PAGE_ASKABLE_ACTIONS.includes(name), `${name}: a page a job wrote never asks it`);
});

// ---- a host's secrets and a project's bundle (issue #1293 PR 5, INT-HOST-SEAL-KEY) ---------------------------------------

const SEAL_KEY_ID = "0123456789abcdef";
const SECRET_CANARY = "s3cret-canary-9f2c7e1d";
const secretPlan = (input, { set = false, appHook = false, services = ["receiver"] } = {}) => ({ key: input.key, before: { set, value: null }, after: { set: true, value: null }, widens: false, restart: { services, mode: input.restart, deadlineMin: input.restart === "drained" ? 30 : null, managed: true, manager: "systemd" }, jobs: [], jobsMore: 0, secret: true, mode: input.mode, appHook });
/**
 * A console whose host secrets run through the real private input store and service, over a host request client that
 * answers as `host-requests-client.mjs` does: it records what each request carried (the sealed value's plaintext only as
 * the client would hold it before sealing, to check it is the one typed) and zeroes the buffer as the real client does.
 */
/** The live receivers' status as `readReceiverStatus` answers it: by default a whole read where mini2 alone serves GitHub. */
const RECEIVERS = () => ({ hosts: [{ name: "mini2", forges: ["github"] }, { name: "build3", forges: ["gitlab"] }], complete: true });
async function secretsConsole({ paths, plan = (req) => secretPlan(req.input), apply = null, readOnly = false, keyId = () => SEAL_KEY_ID, readReceivers = async () => RECEIVERS(), pins = undefined }) {
  const clock = { t: T0 };
  const store = makePrivateInputs({ now: () => clock.t, interval: () => ({ unref() {} }), clearIntervalFn() {} });
  const asked = [];
  const hostRequests = {
    asked, recent: () => [], note() {},
    async askHost(req) {
      asked.push({ host: req.host, op: req.op, phase: req.phase, input: structuredClone(req.input), expected: req.expected ?? null, secret: req.secret ? { keyId: req.secret.keyId, value: Buffer.from(req.secret.value).toString("utf8") } : null });
      req.secret?.value?.fill(0);
      if (req.phase === "plan") {
        const got = plan(req);
        return got?.state ? got : { version: 1, id: "a".repeat(32), op: req.op, phase: "plan", state: "planned", reason: "ready", digest: HOST_DIGEST, plan: got, transport: "queue", sealKeyId: keyId() };
      }
      if (apply) return apply(req);
      return req.expected === HOST_DIGEST && req.secret && req.secret.keyId === keyId() ? { version: 1, id: "b".repeat(32), op: req.op, phase: "apply", state: "applied", reason: "ready", effects: ["write-env", "restart-receiver"], transport: "queue" } : { state: "refused", reason: "plan-stale" };
    },
  };
  let c = null;
  const hostSecrets = makeHostSecrets({ hostRequests, privateInputs: store, now: () => clock.t, readOnly: () => readOnly, readReceivers, isAuthorized: (session) => c?.sessions.peek(session.id)?.role === "operator", ...(pins ? { pins } : {}) });
  c = await start({ paths, a: { hostRequests, privateInputs: store, hostSecrets }, readOnly });
  return { c, store, asked, clock, hostSecrets };
}
/** Every place a value could leak to from a confirm: the responses, the audit rows, the console's log lines and the flash. */
const leaksOf = (c, value) => ({ bodies: seen.bodies.filter((b) => b.includes(value)).length, audit: seen.audit.filter((r) => r.includes(value)).length, logs: seen.logs.filter((l) => String(l).includes(value)).length, flash: c.sessions.flashes.filter((f) => JSON.stringify(f).includes(value)).length });

test("a host's secret over its routes: written once and sealed at the confirm, never in a preview, a ticket, a response, the audit, a log or the flash (#1293 PR 5)", async () => {
  const { paths } = deployment();
  const { c, store, asked } = await secretsConsole({ paths });
  const before = { bodies: seen.bodies.length, audit: seen.audit.length, logs: seen.logs.length };
  const preview = await c.act("host-secret-add", { host: "mini2", key: "WEBHOOK_SECRET", value: SECRET_CANARY, restart: "now" });
  assert.equal(preview.status, 200, preview.text);
  const p = preview.json();
  assert.equal(p.agent.mode, "person");
  assert.equal(p.danger, false);
  assert.equal(p.confirmLabel, "Add the secret");
  assert.deepEqual(p.summary, [
    "Add WEBHOOK_SECRET on mini2",
    "The secret that proves a GitHub delivery came from GitHub.",
    "Now: not set. After this: set; the value is never shown here.",
    `The value is sealed to mini2's key ${SEAL_KEY_ID} when you confirm; Valkey holds only the sealed form, and the request is removed once mini2 answers.`,
    "The receiver on mini2 restarts at once; a webhook that arrives while it starts is answered 503 for a few seconds.",
  ]);
  assert.ok(p.expiresAt - T0 <= 60_000, "the private input lives at most 60 seconds, and the ticket with it");
  assert.equal(store.size(), 1, "held in the one private store");
  assert.deepEqual(asked, [{ host: "mini2", op: "env-set", phase: "plan", input: { key: "WEBHOOK_SECRET", mode: "add", restart: "now" }, expected: null, secret: null }], "the plan never carries the value");
  const confirm = await c.confirm("host-secret-add", p.ticket);
  assert.equal(confirm.status, 200, confirm.text);
  assert.deepEqual(asked[1], { host: "mini2", op: "env-set", phase: "apply", input: { key: "WEBHOOK_SECRET", mode: "add", restart: "now" }, expected: HOST_DIGEST, secret: { keyId: SEAL_KEY_ID, value: SECRET_CANARY } }, "the apply hands the client the value to seal, with the key id the preview showed");
  assert.equal(store.size(), 0, "redeemed: nothing is held after the confirm");
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).target, lastWrite(c).outcome], ["host-secret-add", "mini2", "ok"]);
  assert.match(confirm.text, /Added WEBHOOK_SECRET on mini2; the receiver restarts/);
  // Nowhere a person or a reader of the console's files could see it.
  assert.ok(!seen.bodies.slice(before.bodies).some((b) => b.includes(SECRET_CANARY)), "no response carries it");
  assert.ok(!seen.audit.slice(before.audit).some((r) => r.includes(SECRET_CANARY)), "no audit row carries it");
  assert.ok(!seen.logs.slice(before.logs).some((l) => String(l).includes(SECRET_CANARY)), "no log line carries it");
  assert.ok(!c.sessions.flashes.some((f) => JSON.stringify(f).includes(SECRET_CANARY)), "the flash does not carry it");
  // A Replace is its own action behind a danger confirm, and a refused mode is the host's.
  const replace = await c.act("host-secret-replace", { host: "mini2", key: "GITLAB_TOKEN", value: "glpat-canary", restart: "drained" });
  assert.equal(replace.status, 200, replace.text);
  assert.equal(replace.json().danger, true);
  assert.equal(replace.json().confirmLabel, "Replace the secret");
  assert.ok(replace.json().summary.includes("The value there now is overwritten and is not kept for Undo."));
  assert.deepEqual(asked.at(-1).input, { key: "GITLAB_TOKEN", mode: "replace", restart: "drained" });
});

test("a secret's private input: one per session, at most 60 seconds, gone on cancel, expiry and sign-out, and a refused preview holds nothing (#1293 PR 5)", async () => {
  const { paths } = deployment();
  const { c, store, clock } = await secretsConsole({ paths });
  const first = await c.act("host-secret-add", { host: "mini2", key: "WEBHOOK_SECRET", value: "first-value", restart: "now" });
  assert.equal(first.status, 200, first.text);
  const second = await c.act("host-secret-add", { host: "mini2", key: "GITLAB_TOKEN", value: "second-value", restart: "now" });
  assert.equal(second.status, 409);
  assert.equal(second.json().error, "A private key preview is already pending. Cancel it before entering another key.");
  // Cancel releases it, and only its own author may.
  const cancelled = await c.post("/api/act/host-secret-add/cancel", { ticket: first.json().ticket }, { cookie: c.op });
  assert.equal(cancelled.status, 200, cancelled.text);
  assert.equal(store.size(), 0);
  // Expiry: 60 seconds from receipt, without new traffic; the confirm then sends nothing.
  const late = await c.act("host-secret-add", { host: "mini2", key: "WEBHOOK_SECRET", value: "late-value", restart: "now" });
  assert.equal(store.size(), 1);
  clock.t += 60_001;
  store.sweep();
  assert.equal(store.size(), 0, "expired with no new traffic");
  const expired = await c.confirm("host-secret-add", late.json().ticket);
  assert.equal(expired.status, 409);
  assert.match(expired.json().error, /^The value expired or was cancelled\. Enter it and preview again; nothing was sent\./);
  // A sign-in that ends discards it at the next sweep, with no request of its own (the server's sign-out also calls
  // the store's endSession, held by the private-inputs test).
  await c.act("host-secret-add", { host: "mini2", key: "WEBHOOK_SECRET", value: "signed-out-value", restart: "now" });
  assert.equal(store.size(), 1);
  c.sessions.destroy(c.op.split("=")[1]);
  store.sweep();
  assert.equal(store.size(), 0, "an ended sign-in discards it");
  // A value refused here holds nothing and is never echoed; a key that is no secret goes to the settings form.
  const c2 = (await secretsConsole({ paths })).c;
  for (const [body, status] of [[{ host: "mini2", key: "WEBHOOK_SECRET", value: "it's-quoted", restart: "now" }, 400], [{ host: "mini2", key: "WEBHOOK_SECRET", value: " padded", restart: "now" }, 400], [{ host: "mini2", key: "PI_CONCURRENCY", value: "4", restart: "now" }, 409], [{ host: "mini2", key: "VALKEY_PASSWORD", value: "x", restart: "now" }, 409], [{ host: "mini2", key: "NOT_A_KEY", value: "x", restart: "now" }, 400], [{ host: "a:b", key: "WEBHOOK_SECRET", value: "x", restart: "now" }, 400]]) {
    const got = await c2.act("host-secret-add", body);
    assert.equal(got.status, status, `${JSON.stringify(body)}: ${got.text}`);
    assert.ok(!got.text.includes("it's-quoted") && !got.text.includes(" padded"), "never echoed");
  }
});

test("a secret's preview takes the value off the body it was posted in before anything else reads it (#1293 PR 5)", async () => {
  for (const name of ["host-secret-add", "host-secret-replace"]) {
    const body = { host: "mini2", key: "WEBHOOK_SECRET", value: "posted-value", restart: "now" };
    let handed = null;
    await actionNamed(name).preview(body, { a: { hostSecrets: { preview: async (_n, params) => { handed = { ...params }; return { refusal: "x" }; } } }, session: { id: "s", role: "operator" } });
    assert.equal(body.value, undefined, `${name}: the posted body no longer holds it`);
    assert.equal(handed.value, "posted-value", `${name}: the service gets it once`);
  }
});

test("a host's secret is a person's: an agent token, a viewer and a read-only console are refused before any host is asked; no kept page asks (#1293 PR 5)", async () => {
  const { paths } = deployment();
  const { c, store, asked } = await secretsConsole({ paths });
  const agent = await c.cookieFor(AGENT_TOKEN);
  const viewer = await c.cookieFor(VIEW_TOKEN);
  const bodies = [["host-secret-add", { host: "mini2", key: "WEBHOOK_SECRET", value: "x-value", restart: "now" }], ["host-secret-replace", { host: "mini2", key: "WEBHOOK_SECRET", value: "x-value", restart: "now" }], ["host-webhook-secret", { host: "mini2", key: "WEBHOOK_SECRET", mode: "add" }], ["project-bundle-set", { project: "web", profile: "web-env", ref: "web" }], ["project-bundle-unset", { project: "web" }]];
  for (const [name, body] of bodies) {
    assert.equal((await c.act(name, body, agent)).status, 403, `${name}: an agent token`);
    assert.equal((await c.act(name, body, viewer)).status, 403, `${name}: a viewer`);
    assert.equal(actionNamed(name).agent.mode, "person");
    assert.deepEqual(actionNamed(name).agent.tools, [], `${name}: no tool reaches it`);
  }
  assert.deepEqual(asked, []);
  assert.equal(store.size(), 0);
  const ro = await secretsConsole({ paths, readOnly: true });
  for (const [name, body] of bodies) assert.equal((await ro.c.act(name, body)).status, 403, `${name}: a read-only console`);
  assert.deepEqual(ro.asked, []);
  const { PAGE_ASKABLE_ACTIONS } = await import("../src/console/actions.mjs");
  for (const [name] of bodies) assert.ok(!PAGE_ASKABLE_ACTIONS.includes(name), `${name}: a page a job wrote never asks it`);
});

test("a host's seal key is pinned: one that changed says so on its own line behind a danger confirm, and a value is sealed only to the key its preview showed (#1293 PR 5)", async () => {
  const { paths } = deployment();
  let id = SEAL_KEY_ID;
  const { c } = await secretsConsole({ paths, keyId: () => id });
  const first = await c.act("host-secret-add", { host: "mini2", key: "WEBHOOK_SECRET", value: "pin-value", restart: "now" });
  assert.equal(first.json().danger, false);
  await c.post("/api/act/host-secret-add/cancel", { ticket: first.json().ticket }, { cookie: c.op });
  id = "fedcba9876543210";
  const moved = await c.act("host-secret-add", { host: "mini2", key: "WEBHOOK_SECRET", value: "pin-value", restart: "now" });
  assert.equal(moved.json().danger, true);
  assert.ok(moved.json().summary.some((l) => l.startsWith(`mini2's seal key is not the one this console saw`) && l.includes(`(${SEAL_KEY_ID}, now fedcba9876543210)`) && l.includes("someone who can write Valkey may have published their own key")), moved.json().summary.join(" | "));
  // The key changes again before the confirm: the client is handed the preview's key id, which no longer matches.
  id = "1111111111111111";
  const confirm = await c.confirm("host-secret-add", moved.json().ticket);
  assert.equal(confirm.status, 409, confirm.text);
});

test("a secret's seal key pin survives a console restart, and the person's confirm of a write sealed to a changed key re-pins it in the audit row (security review of #1293 PR 6b)", { skip: process.platform === "win32" }, async () => {
  const { makeSealPins } = await import("../src/seal-pins.mjs");
  const path = join(nodeFs.realpathSync(tempDir("secret-pins-")), "console-seal-pins.json");
  const first = await secretsConsole({ paths: deployment().paths, pins: makeSealPins({ path }) });
  const seen = await first.c.act("host-secret-add", { host: "mini2", key: "WEBHOOK_SECRET", value: "pin-value", restart: "now" });
  assert.equal(seen.json().danger, false, "the first contact ever");
  await first.c.post("/api/act/host-secret-add/cancel", { ticket: seen.json().ticket }, { cookie: first.c.op });
  // The restart, and a key that changed meanwhile.
  const second = await secretsConsole({ paths: deployment().paths, keyId: () => "fedcba9876543210", pins: makeSealPins({ path }) });
  const moved = await second.c.act("host-secret-add", { host: "mini2", key: "WEBHOOK_SECRET", value: "pin-value", restart: "now" });
  assert.equal(moved.json().danger, true);
  assert.ok(moved.json().summary.some((l) => l.startsWith("mini2's seal key is not the one this console saw") && l.includes(`(${SEAL_KEY_ID}, now fedcba9876543210)`)), moved.json().summary.join(" | "));
  const confirmed = await second.c.confirm("host-secret-add", moved.json().ticket);
  assert.equal(confirmed.status, 200, confirmed.text);
  assert.equal(JSON.parse(readFileSync(path, "utf8")).pins.mini2.keyId, "fedcba9876543210");
  assert.ok(second.c.audit.rows.some((r) => r.kind === "host-secret-add" && r.reason === `the seal key pinned for mini2 changed from ${SEAL_KEY_ID} to fedcba9876543210, confirmed by this write`));
});

test("Generate secret for a receiver: made at the confirm, shown once in its answer where the host holds no App, never in the audit, a log or the flash; set in the App where it does (#1293 PR 5)", async () => {
  const { paths } = deployment();
  let appHook = false;
  const { c, asked } = await secretsConsole({ paths, plan: (req) => secretPlan(req.input, { appHook: appHook && req.input.key === "WEBHOOK_SECRET" }) });
  const preview = await c.act("host-webhook-secret", { host: "mini2", key: "WEBHOOK_SECRET", mode: "add" });
  assert.equal(preview.status, 200, preview.text);
  assert.ok(preview.json().summary.includes("The console makes 32 random bytes for it when you confirm and shows them once, with Copy: paste them into GitHub's webhook form for this receiver. They are never shown again."), preview.json().summary.join(" | "));
  const confirm = await c.confirm("host-webhook-secret", preview.json().ticket);
  assert.equal(confirm.status, 200, confirm.text);
  const shown = confirm.json().secretShown;
  assert.match(shown.value, /^[0-9a-f]{64}$/);
  assert.deepEqual({ host: shown.host, key: shown.key, forge: shown.forge }, { host: "mini2", key: "WEBHOOK_SECRET", forge: "GitHub" });
  assert.equal(asked.at(-1).secret.value, shown.value, "the value sealed is the value shown");
  assert.deepEqual(asked.at(-1).input, { key: "WEBHOOK_SECRET", mode: "add", restart: "now" });
  assert.deepEqual(leaksOf(c, shown.value), { bodies: 1, audit: 0, logs: 0, flash: 0 }, "once, in the confirm's own answer");
  // With the App held on the host, the host sets it there too and nothing is shown.
  appHook = true;
  const app = await c.act("host-webhook-secret", { host: "mini2", key: "WEBHOOK_SECRET", mode: "replace" });
  assert.equal(app.json().danger, true, "a new secret replaces the old");
  assert.ok(app.json().summary.includes("mini2 holds this deployment's GitHub App and no other receiver serves GitHub's deliveries, so it also sets the App's webhook secret to the same value, and GitHub signs with it from then on. The value is never shown unless GitHub does not take it."), app.json().summary.join(" | "));
  const set = await c.confirm("host-webhook-secret", app.json().ticket);
  assert.equal(set.status, 200, set.text);
  assert.equal(set.json().secretShown, undefined);
  assert.deepEqual(asked.at(-1).input, { key: "WEBHOOK_SECRET", mode: "replace", restart: "now", appHook: true });
  assert.deepEqual(leaksOf(c, asked.at(-1).secret.value), { bodies: 0, audit: 0, logs: 0, flash: 0 });
  // Another forge's secret is shown for its own form; a key that is no receiver's is refused.
  const gitlab = await c.act("host-webhook-secret", { host: "mini2", key: "GITLAB_WEBHOOK_SECRET", mode: "add" });
  assert.ok(gitlab.json().summary.some((l) => l.includes("paste them into GitLab's webhook form")));
  assert.equal((await c.act("host-webhook-secret", { host: "mini2", key: "GITLAB_TOKEN", mode: "add" })).status, 400);
});

test("Generate secret whose write may have landed: shown once on a partial or unknown answer, with what is known, never on a refusal, never in the audit or the flash (#1293 PR 5 review)", async () => {
  const { paths } = deployment();
  let answer = null;
  let appHook = false;
  const { c, asked } = await secretsConsole({ paths, plan: (req) => secretPlan(req.input, { appHook: appHook && req.input.key === "WEBHOOK_SECRET" }), apply: (req) => (req.expected === HOST_DIGEST ? answer : { state: "refused", reason: "plan-stale" }) });
  const cases = [
    [{ state: "partial", reason: "process-failed", effects: ["write-env"] }, "yes", /^mini2 wrote FORGEJO_WEBHOOK_SECRET, but its receiver's restart did not finish \(process-failed\), so whether the receiver verifies with it yet is not known: restart the receiver from mini2's page\. The value is below, once: it goes into Forgejo's webhook form for this receiver\.$/],
    [{ state: "partial", reason: "readback-unavailable", effects: ["write-env"] }, "yes", /restart did not finish \(readback-unavailable\)/],
    [{ state: "unknown", reason: "host-did-not-answer" }, "maybe", /^Whether mini2 wrote FORGEJO_WEBHOOK_SECRET is not known: mini2's worker did not answer in time; the request expires two minutes after it was asked\. If it did, its receiver verifies with it from its restart; mini2's page says whether the receiver restarted\. The value is below, once/],
    [{ state: "unknown", reason: "process-failed" }, "maybe", /^Whether mini2 wrote FORGEJO_WEBHOOK_SECRET is not known: mini2's answer could not be read \(process-failed\)/],
  ];
  for (const [got, written, words] of cases) {
    answer = got;
    const preview = await c.act("host-webhook-secret", { host: "mini2", key: "FORGEJO_WEBHOOK_SECRET", mode: "replace" });
    const confirm = await c.confirm("host-webhook-secret", preview.json().ticket);
    assert.equal(confirm.status, 409, confirm.text);
    const b = confirm.json();
    assert.match(b.error, words, JSON.stringify(got));
    assert.match(b.secretShown?.value ?? "", /^[0-9a-f]{64}$/, `${got.state}/${got.reason}: the value goes back once`);
    assert.equal(b.secretShown.written, written);
    assert.equal(b.secretShown.value, asked.at(-1).secret.value, "the value the host was sent");
    assert.deepEqual(leaksOf(c, b.secretShown.value), { bodies: 1, audit: 0, logs: 0, flash: 0 }, "once, in this answer alone");
    assert.deepEqual([lastWrite(c).kind, lastWrite(c).outcome], ["host-webhook-secret", "failed"], "the audit row says it did not finish, in words without the value");
  }
  // GitHub's App would not take it: the .env holds it and the receiver was not restarted; shown once for the App.
  appHook = true;
  answer = { state: "partial", reason: "app-hook-failed", effects: ["write-env"] };
  const app = await c.act("host-webhook-secret", { host: "mini2", key: "WEBHOOK_SECRET", mode: "replace" });
  const appConfirm = await c.confirm("host-webhook-secret", app.json().ticket);
  assert.equal(appConfirm.status, 409, appConfirm.text);
  assert.match(appConfirm.json().error, /^mini2 wrote WEBHOOK_SECRET, but GitHub did not take it as the App's webhook secret, so mini2's receiver was not restarted and goes on verifying with the secret GitHub still signs with\. Set the App's webhook secret to the value below/);
  assert.equal(appConfirm.json().secretShown.forge, "GitHub");
  // A refusal wrote nothing: no value goes back.
  appHook = false;
  answer = { state: "refused", reason: "seal-invalid" };
  const refused = await c.act("host-webhook-secret", { host: "mini2", key: "FORGEJO_WEBHOOK_SECRET", mode: "replace" });
  const refusedConfirm = await c.confirm("host-webhook-secret", refused.json().ticket);
  assert.equal(refusedConfirm.status, 409);
  assert.equal(refusedConfirm.json().secretShown, undefined);
  // A typed value's partial answer carries the words alone: the person has the value.
  answer = { state: "partial", reason: "process-failed", effects: ["write-env"] };
  const typed = await c.act("host-secret-replace", { host: "mini2", key: "FORGEJO_WEBHOOK_SECRET", value: "typed-forgejo-secret", restart: "now" });
  const typedConfirm = await c.confirm("host-secret-replace", typed.json().ticket);
  assert.equal(typedConfirm.status, 409);
  assert.equal(typedConfirm.json().secretShown, undefined);
  assert.ok(!typedConfirm.text.includes("typed-forgejo-secret"));
});

test("WEBHOOK_SECRET and the GitHub App: a typed one sets the App's too, and neither is asked where another receiver serves GitHub or which do is not known (#1293 PR 5 review)", async () => {
  const { paths } = deployment();
  let receivers = RECEIVERS();
  const { c, asked } = await secretsConsole({ paths, plan: (req) => secretPlan(req.input, { appHook: req.input.key === "WEBHOOK_SECRET" }), readReceivers: async () => receivers });
  const typed = await c.act("host-secret-replace", { host: "mini2", key: "WEBHOOK_SECRET", value: "typed-webhook-secret", restart: "now" });
  assert.equal(typed.status, 200, typed.text);
  assert.ok(typed.json().summary.includes("mini2 holds this deployment's GitHub App and no other receiver serves GitHub's deliveries, so it also sets the App's webhook secret to this value, and GitHub signs with it from then on."), typed.json().summary.join(" | "));
  assert.equal((await c.confirm("host-secret-replace", typed.json().ticket)).status, 200);
  assert.deepEqual(asked.at(-1).input, { key: "WEBHOOK_SECRET", mode: "replace", restart: "now", appHook: true }, "the typed value goes to the App too");
  const count = asked.length;
  receivers = { hosts: [{ name: "mini2", forges: ["github"] }, { name: "build3", forges: ["github", "gitlab"] }, { name: "pi4", forges: ["github"] }], complete: true };
  for (const [name, body] of [["host-webhook-secret", { host: "mini2", key: "WEBHOOK_SECRET", mode: "replace" }], ["host-secret-replace", { host: "mini2", key: "WEBHOOK_SECRET", value: "typed-webhook-secret", restart: "now" }]]) {
    const refused = await c.act(name, body);
    assert.equal(refused.status, 409, name);
    assert.equal(refused.json().error, "The GitHub App has one webhook secret, and build3 and pi4's receivers serve GitHub's deliveries too, so a new one set from mini2 would leave them refusing every delivery. Nothing was asked: this form changes one host and the App together.");
  }
  receivers = { hosts: [{ name: "mini2", forges: ["github"] }, { name: "build3", unreadable: true }], complete: false };
  const unknown = await c.act("host-webhook-secret", { host: "mini2", key: "WEBHOOK_SECRET", mode: "replace" });
  assert.equal(unknown.status, 409);
  assert.match(unknown.json().error, /^Which receivers serve GitHub's deliveries could not be read just now/);
  assert.equal(asked.slice(count).filter((a) => a.phase === "apply").length, 0, "no apply was asked");
  // A key that is not GitHub's, on the same host, never asks the receivers: the App holds no other forge's secret.
  const gitlab = await c.act("host-webhook-secret", { host: "mini2", key: "GITLAB_WEBHOOK_SECRET", mode: "add" });
  assert.equal(gitlab.status, 200, gitlab.text);
});

test("a project's secret bundle bound on its page: the triggers file's diff with the reference never shown, a widening line, Undo by unbinding (#1293 PR 5)", async () => {
  const { paths } = deployment();
  const c = await start({ paths, a: { env: { PI_SECRET_BUNDLES: "web-env:/srv/resolvers/web.sh:dotenv" } } });
  const REF = "op://vault/web-bundle-canary";
  const bind = await c.both("project-bundle-set", { project: "web", profile: "web-env", ref: REF, forkReviews: true });
  assert.equal(bind.preview.agent.mode, "person");
  assert.equal(bind.preview.danger, true);
  assert.ok(bind.preview.summary.includes("This widens what jobs may do: it hands web's jobs the secrets of a bundle."));
  assert.ok(/&quot;ref&quot;: &quot;\([^)]*not shown\)&quot;/.test(bind.preview.html) && !bind.preview.html.includes(REF), "the diff shows the reference as not shown");
  assert.match(bind.preview.html, /Unbind web&#39;s bundle|Unbind web's bundle/);
  assert.equal(bind.confirm.status, 200, bind.confirm.text);
  const doc = JSON.parse(read(paths.triggersPath));
  assert.deepEqual(doc.secretBundles, { web: { profile: "web-env", ref: REF, project: "web", forkReviews: true } });
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).outcome], ["project-bundle-set", "ok"]);
  assert.ok(!seen.audit.some((r) => r.includes(REF)) && !c.sessions.flashes.some((f) => JSON.stringify(f).includes(REF)), "never in the audit or the flash");
  assert.ok(!seen.bodies.some((b) => b.includes(REF)), "never in a response");
  // A resolver this host does not declare, and a reference with a leading dash, are refused before anything is written.
  assert.equal((await c.act("project-bundle-set", { project: "web", profile: "other", ref: "x" })).status, 409);
  assert.equal((await c.act("project-bundle-set", { project: "web", profile: "web-env", ref: "-x" })).status, 400);
  assert.equal((await c.act("project-bundle-set", { project: "nope", profile: "web-env", ref: "x" })).status, 404);
  const unbind = await c.both("project-bundle-unset", { project: "web" });
  assert.equal(unbind.confirm.status, 200, unbind.confirm.text);
  assert.equal(JSON.parse(read(paths.triggersPath)).secretBundles, undefined);
  const again = await c.act("project-bundle-unset", { project: "web" });
  assert.equal(again.json().unchanged, true);
});

/** Every key of a Valkey database with what it holds, read by type: the whole keyspace as text, for a value to be looked for. */
async function keyspaceDump(redis) {
  const out = [];
  let cursor = "0";
  do {
    const [next, keys] = await redis.scan(cursor, "COUNT", 500);
    cursor = next;
    for (const key of keys) {
      const type = await redis.type(key);
      const value = type === "string" ? await redis.get(key) : type === "hash" ? await redis.hgetall(key) : type === "list" ? await redis.lrange(key, 0, -1) : type === "set" ? await redis.smembers(key) : type === "zset" ? await redis.zrange(key, 0, -1, "WITHSCORES") : type === "stream" ? await redis.xrange(key, "-", "+") : null;
      out.push(`${key} ${type} ${JSON.stringify(value)}`);
    }
  } while (cursor !== "0");
  return out.join("\n");
}

test("a secret end to end through a real Valkey and a real host worker: the plaintext is written to the host's .env and nowhere else, not in Valkey, the worker's log, the audit or any answer (#1293 PR 5)", live, async (t) => {
  const { paths } = deployment(URL13);
  const connection = parseConnection(URL13);
  const redis = makeRedisClient(URL13);
  await redis.flushdb();
  const host = `seal-e2e-${randomBytes(4).toString("hex")}`;
  const { loadHostSealKey, hostSealOpener } = await import("@edgehero/pi-dispatch/host-seal");
  const { makeHostOperations } = await import("@edgehero/pi-dispatch/host-operations");
  const { startHostRequestsWorker } = await import("@edgehero/pi-dispatch/host-requests");
  const { makeHostRegistry, readLiveHosts } = await import("@edgehero/pi-dispatch/host-registry");
  const { makeHostRequestsClient, makeHostRequestsQueue, rowOfRead } = await import("../src/host-requests-client.mjs");
  // The host: its own deployment folder and .env, its seal key, its row in the registry, its consumer.
  const hostDir = nodeFs.realpathSync(tempDir("seal-e2e-host-"));
  writeFileSync(join(hostDir, ".env"), "WEBHOOK_SECRET=\nPI_CONCURRENCY=3\n", { mode: 0o600 });
  const key = loadHostSealKey({ dir: hostDir }).key;
  const workerLog = [];
  const operations = makeHostOperations({ host, managed: true, platform: "linux", restart: { underWay: () => false, schedule: () => true }, runningJobs: () => [], envFile: { dir: hostDir, fs: nodeFs, uid: process.getuid(), platform: "linux", processEnv: {}, bootCheck: () => {} }, seal: hostSealOpener(key) });
  const consumer = startHostRequestsWorker({ connection, host, operations, log: (event, fields) => workerLog.push(JSON.stringify({ event, ...fields })) });
  const registry = makeHostRegistry({ redis, name: host });
  await registry.start({ hostRequests: 1, sealKey: key.sealKey, sealKeyId: key.keyId });
  const queues = new Map();
  const queueFor = (h) => { if (!queues.has(h)) queues.set(h, makeHostRequestsQueue(connection, { host: h })); return queues.get(h); };
  t.after(async () => {
    await consumer.close(true).catch(() => {});
    await registry.close().catch(() => {});
    for (const q of queues.values()) await q.close().catch(() => {});
    await redis.flushdb().catch(() => {});
    redis.disconnect();
  });
  // The console: its real host request client over the same Valkey, the real private store and secrets service.
  const hostRequests = makeHostRequestsClient({ queueFor, readRow: async (h) => rowOfRead(await readLiveHosts(redis), h), pollMs: 50 });
  const store = makePrivateInputs({});
  t.after(() => store.close());
  let c = null;
  const hostSecrets = makeHostSecrets({ hostRequests, privateInputs: store, isAuthorized: (session) => c?.sessions.peek(session.id)?.role === "operator" });
  c = await start({ paths, a: { hostRequests, privateInputs: store, hostSecrets } });
  const PLAINTEXT = "whsec-e2e-canary-5d1f0c2a9b";
  const from = { bodies: seen.bodies.length, audit: seen.audit.length, logs: seen.logs.length };
  const both = await c.both("host-secret-add", { host, key: "WEBHOOK_SECRET", value: PLAINTEXT, restart: "later" });
  assert.equal(both.confirm.status, 200, both.confirm.text);
  // The positive control: the value reached the host's file, so the search below would find it wherever it was kept.
  assert.equal(readFileSync(join(hostDir, ".env"), "utf8"), `WEBHOOK_SECRET=${PLAINTEXT}\nPI_CONCURRENCY=3\n`);
  const dump = await keyspaceDump(redis);
  assert.ok(dump.includes(`host:h:${host}`) && dump.includes(key.sealKey), "the dump read the keyspace (the host's row and its public key are there)");
  assert.ok(dump.includes(`host:req:result:${host}:`), "the sealed request's answer is kept apart, its job gone");
  assert.ok(!dump.includes(PLAINTEXT), "Valkey holds no plaintext: not a job's data, a result, the registry or any key");
  assert.ok(!dump.includes(Buffer.from(PLAINTEXT).toString("base64")) && !dump.includes(Buffer.from(PLAINTEXT).toString("base64url")), "nor its base64");
  const jobs = await queueFor(host).getJobs(["waiting", "active", "completed", "failed", "delayed"]);
  assert.ok(jobs.every((j) => j.data?.input?.sealed === undefined), "no job that carried a sealed value is kept");
  assert.equal(jobs.filter((j) => j.data?.phase === "apply").length, 0, "the apply's job was removed as it completed");
  assert.ok(!workerLog.join("\n").includes(PLAINTEXT), "the worker's log lines name no value");
  assert.ok(workerLog.some((l) => l.includes('"op":"env-set"') && l.includes('"phase":"apply"') && l.includes('"state":"applied"')), "the worker logged the request");
  assert.ok(!seen.audit.slice(from.audit).some((r) => r.includes(PLAINTEXT)), "no audit row");
  const auditFile = readdirSync(paths.logsDir, { recursive: true }).map((f) => join(paths.logsDir, String(f))).filter((f) => nodeFs.statSync(f).isFile()).map((f) => readFileSync(f, "utf8")).join("\n");
  assert.ok(auditFile.length > 0 && !auditFile.includes(PLAINTEXT), "nor the audit log on disk");
  assert.ok(!seen.bodies.slice(from.bodies).some((b) => b.includes(PLAINTEXT)), "no answer the console sent");
  assert.ok(!seen.logs.slice(from.logs).some((l) => String(l).includes(PLAINTEXT)), "no console log line");
  assert.ok(!c.sessions.flashes.some((f) => JSON.stringify(f).includes(PLAINTEXT)), "nor the flash");
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).target, lastWrite(c).outcome], ["host-secret-add", host, "ok"]);
  assert.equal(store.size(), 0);
});

// ---- issue #1265: the GitHub App made from the browser (closes OQ-054) ---------------------------------------------------

const GH_FLOW = "c".repeat(32);
const GH_DOOR_TOKEN = "D".repeat(43);
const GH_DOOR = `http://127.0.0.1:41234/start/${GH_DOOR_TOKEN}`;
const GH_DIGEST = "9a".repeat(32);
const GH_PLAN = { pemFile: "github-app-pi-dispatch-mini1.pem", lines: [{ key: "GITHUB_AUTH_SOURCE", before: { set: true, value: "gh" }, after: { set: true, value: "app" } }, { key: "GITHUB_APP_ID", before: { set: false, value: null }, after: { set: true, value: "4242" } }, { key: "GITHUB_APP_PRIVATE_KEY_PATH", before: { set: false, value: null }, after: { set: true, value: "/srv/deploy/github-app-pi-dispatch-mini1.pem" } }], ingest: null, webhookSecret: "write" };
const GH_CODE = "onetime-c0de-77e1";

/** A relay as `setup-github-app.mjs` makes one, scripted as a child answers: what it was asked, and its answers. */
function fakeGithubApps({ installations = [{ id: 987654, account: "edgehero" }], writeAnswer = null } = {}) {
  const asked = [];
  let flow = null;
  let digest = GH_DIGEST;
  const apps = {
    asked,
    staleNext() { digest = "9b".repeat(32); },
    available: () => true,
    busy: () => flow?.running === true,
    holder: () => (flow?.running ? flow.person : null),
    owns: (o, id) => flow?.running === true && flow.id === id && o?.sessionId === flow.sessionId && o?.person === flow.person,
    view: () => (flow ? { ...flow, refusals: [...flow.refusals] } : null),
    async start({ sessionId, person, input }) {
      asked.push({ start: input, person });
      flow = { id: GH_FLOW, sessionId, person, running: true, step: "waiting", shape: input.shape, name: input.name, org: input.org ?? null, app: null, port: 41234, refusals: [], ended: null, startedAt: T0, endedAt: null };
      return { id: GH_FLOW, open: { url: GH_DOOR, port: 41234, expiresAt: T0 + 600_000 } };
    },
    async command(owner, id, msg) {
      asked.push(structuredClone(msg));
      if (!apps.owns(owner, id)) return { state: "refused", reason: flow && !flow.running ? "session-ended" : "invalid-request" };
      if (msg.callback !== undefined) {
        if (new URL(msg.callback).searchParams.get("state") !== "good-state") return { state: "refused", reason: "state-mismatch" };
        if (flow.app) return { state: "refused", reason: "code-used" };
        flow.app = { id: 4242, slug: "pi-dispatch-mini1", owner: "edgehero", htmlUrl: "https://github.com/apps/pi-dispatch-mini1" };
        flow.step = "created";
        return { state: "applied", reason: "ready", app: flow.app };
      }
      if (msg.plan === "write") return flow.app ? { state: "planned", reason: "ready", plan: GH_PLAN, digest } : { state: "refused", reason: "not-created" };
      if (msg.write) {
        if (msg.write.expected !== digest) return { state: "refused", reason: "plan-stale" };
        if (writeAnswer) return writeAnswer;
        flow.step = "written";
        return { state: "applied", reason: "ready" };
      }
      if (msg.plan === "installation") return { state: "planned", reason: "ready", plan: { installations, more: 0, current: { set: false, value: null } }, digest };
      if (msg.installation) {
        if (msg.installation.expected !== digest) return { state: "refused", reason: "plan-stale" };
        flow.step = "installed";
        return { state: "applied", reason: "ready" };
      }
      if (msg.seal) return { state: "applied", reason: "ready", sealed: { v: 1, keyId: msg.seal.sealKeyId, epk: "E".repeat(43), nonce: "N".repeat(16), ct: "C".repeat(40) } };
      return { state: "refused", reason: "invalid-request" };
    },
    end(owner, id) {
      if (!apps.owns(owner, id)) return { state: "refused", reason: "session-ended" };
      Object.assign(flow, { running: false, step: "ended", ended: "cancelled" });
      return { state: "applied", reason: "ready" };
    },
  };
  return apps;
}

async function githubConsole({ paths, readOnly = false, hostRequests = null, apps = fakeGithubApps(), pins = new Map() } = {}) {
  const store = makePrivateInputs({ now: () => T0, interval: () => ({ unref() {} }), clearIntervalFn() {} });
  let c = null;
  const githubApp = makeGithubAppActions({ apps, hostRequests, privateInputs: store, readOnly: () => readOnly, selfHost: () => "mini1", hostName: () => "mini1", now: () => T0, pins, isAuthorized: (session) => c?.sessions.peek(session.id)?.role === "operator" });
  c = await start({ paths, a: { githubApp, privateInputs: store, ...(hostRequests ? { hostRequests } : {}) }, readOnly });
  return { c, apps, store };
}

/** Each place a token could leak to from the GitHub App's actions: the responses, the audit rows, the log lines and the flash. */
const ghLeaks = (c, values, from) => values.filter((v) => seen.bodies.slice(from.bodies).some((b) => b.includes(v)) || seen.audit.slice(from.audit).some((r) => r.includes(v)) || seen.logs.slice(from.logs).some((l) => String(l).includes(v)) || c.sessions.flashes.some((f) => JSON.stringify(f).includes(v)));
const ghMark = () => ({ bodies: seen.bodies.length, audit: seen.audit.length, logs: seen.logs.length });

test("Create on GitHub: a preview that writes nothing, a confirm that starts the setup and answers the form's address to itself alone, audited (#1265)", async () => {
  const { paths } = deployment();
  const { c, apps } = await githubConsole({ paths });
  const from = ghMark();
  const preview = await c.act("github-app-create", { shape: "webhook", webhookUrl: "https://hooks.example.test/github", org: "acme-co" });
  assert.equal(preview.status, 200, preview.text);
  const p = preview.json();
  assert.equal(p.agent.mode, "person");
  assert.equal(p.danger, false);
  assert.equal(p.confirmLabel, "Create on GitHub");
  assert.deepEqual(p.summary, [
    "Create the GitHub App pi-dispatch-mini1 on GitHub",
    "For the organization acme-co.",
    "It asks for contents write, pull requests write, issues write, metadata read, checks read, statuses read.",
    "Its events (issues, comments, pull requests and reviews) go to https://hooks.example.test/github.",
    "This writes nothing on mini1. It opens GitHub's form in a new tab, from mini1's own address; GitHub creates the App only when you press its button there, then sends the browser back to mini1.",
    "If this browser is not on mini1, GitHub's way back cannot reach mini1: paste the address that tab ends on into this page, and it is handed to mini1.",
    "The key is written on mini1 only after a second Confirm, Write the key on mini1.",
  ]);
  assert.deepEqual(apps.asked, [], "a preview starts nothing");
  const confirm = await c.confirm("github-app-create", p.ticket);
  assert.equal(confirm.status, 200, confirm.text);
  assert.deepEqual(confirm.json().githubApp, { id: GH_FLOW, open: GH_DOOR, expiresAt: T0 + 600_000 });
  assert.deepEqual(apps.asked, [{ start: { shape: "webhook", webhookUrl: "https://hooks.example.test/github", org: "acme-co", name: "pi-dispatch-mini1" }, person: "alice" }]);
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).target, lastWrite(c).outcome], ["github-app-create", "mini1", "ok"]);
  assert.ok(!seen.audit.slice(from.audit).some((r) => r.includes(GH_DOOR_TOKEN)) && !c.sessions.flashes.some((f) => JSON.stringify(f).includes(GH_DOOR_TOKEN)), "the form's door is in the confirm's own answer alone");
  // One setup at a time, the holder named; a preview made before another setup started is refused at its confirm.
  assert.equal(apps.asked.length, 1);
  const busy = await c.act("github-app-create", { shape: "no-webhook" });
  assert.equal(busy.status, 409);
  assert.equal(busy.json().error, "A GitHub App setup alice started is under way on mini1: one runs at a time. Wait for it, or ask alice to stop it.");
});

test("Create on GitHub: a preview made before another setup started is stale at its confirm, and starts nothing (#1265)", async () => {
  const { paths } = deployment();
  const { c, apps } = await githubConsole({ paths });
  const first = await c.act("github-app-create", { shape: "no-webhook" });
  const second = await c.act("github-app-create", { shape: "merge-identity" });
  assert.equal((await c.confirm("github-app-create", first.json().ticket)).status, 200);
  const stale = await c.confirm("github-app-create", second.json().ticket);
  assert.equal(stale.status, 409);
  assert.equal(stale.json().error, "A GitHub App setup alice started is under way on mini1: one runs at a time. Wait for it, or ask alice to stop it.");
  assert.equal(apps.asked.filter((m) => m.start).length, 1, "one setup started");
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).outcome], ["github-app-create", "failed"]);
});

test("Create on GitHub refuses a shape it cannot take before anything starts, and names the merge identity's App for what it is (#1265)", async () => {
  const { paths } = deployment();
  const { c, apps } = await githubConsole({ paths });
  for (const [body, status] of [[{ shape: "webhook" }, 400], [{ shape: "webhook", webhookUrl: "ftp://x/" }, 400], [{ shape: "no-webhook", webhookUrl: "https://x.test/" }, 400], [{ shape: "app" }, 400], [{ shape: "no-webhook", org: "-bad" }, 400], [{ shape: "no-webhook", name: "x".repeat(65) }, 400]]) {
    const got = await c.act("github-app-create", body);
    assert.equal(got.status, status, `${JSON.stringify(body)}: ${got.text}`);
  }
  const merge = await c.act("github-app-create", { shape: "merge-identity", name: "Merge Box!" });
  assert.equal(merge.status, 200, merge.text);
  assert.equal(merge.json().summary[0], "Create the merge identity's App merge-box on GitHub");
  assert.ok(merge.json().summary.includes("It asks for contents write, pull requests write, administration read, metadata read."));
  assert.ok(merge.json().summary.includes("No events and no webhook: it only approves and merges what a merge grant's gate decided, held by the worker alone."));
  assert.deepEqual(apps.asked, []);
});

test("the pasted address: judged by its shape before it is held, held privately, handed to the setup once, and never in a response, an audit row, a log or the flash (#1265)", async () => {
  const { paths } = deployment();
  const { c, apps, store } = await githubConsole({ paths });
  await c.confirm("github-app-create", (await c.act("github-app-create", { shape: "no-webhook" })).json().ticket);
  const from = ghMark();
  const good = `http://127.0.0.1:41234/callback?code=${GH_CODE}&state=good-state`;
  // Not the listener's: another host, port, path or scheme. Refused by its shape, never held, never echoed.
  for (const address of [`http://evil.example/callback?code=${GH_CODE}&state=good-state`, `http://127.0.0.1:41235/callback?code=${GH_CODE}&state=good-state`, `http://127.0.0.1:41234/start?code=${GH_CODE}&state=good-state`, `https://127.0.0.1:41234/callback?code=${GH_CODE}&state=good-state`]) {
    const got = await c.act("github-app-callback", { id: GH_FLOW, address });
    assert.equal(got.status, 400, address);
    assert.match(got.json().error, /^That is not the address of this setup's listener on mini1/);
  }
  assert.equal((await c.act("github-app-callback", { id: GH_FLOW, address: "http://127.0.0.1:41234/callback?state=good-state" })).json().error, "The address carries no code from GitHub. Copy the whole address from the tab GitHub sent back, then preview again.");
  assert.equal(store.size(), 0, "nothing refused is held");
  // Another setup's state passes the shape, and the setup refuses it at the confirm.
  const other = await c.act("github-app-callback", { id: GH_FLOW, address: `http://127.0.0.1:41234/callback?code=${GH_CODE}&state=bad-state` });
  assert.equal(other.status, 200, other.text);
  assert.equal(store.size(), 1, "held in the one private store");
  const refused = await c.confirm("github-app-callback", other.json().ticket);
  assert.equal(refused.status, 409);
  assert.equal(refused.json().error, "The address belongs to another setup, or to none: its state is not this setup's, so it was refused before GitHub was asked.");
  assert.equal(store.size(), 0, "redeemed whatever the setup said");
  const preview = await c.act("github-app-callback", { id: GH_FLOW, address: good });
  assert.deepEqual(preview.json().summary, ["Hand GitHub's answer to the setup on mini1", "The address you pasted carries GitHub's one-time code. mini1 checks that it is this setup's, then turns the code into the App's credentials, once; they stay in the setup on mini1 until you write them.", "The address is not shown, logged or kept here."]);
  assert.ok(preview.json().expiresAt - T0 <= 60_000);
  const confirm = await c.confirm("github-app-callback", preview.json().ticket);
  assert.equal(confirm.status, 200, confirm.text);
  assert.deepEqual(confirm.json().app, { id: 4242, slug: "pi-dispatch-mini1", owner: "edgehero" });
  assert.deepEqual(apps.asked.filter((m) => m.callback !== undefined).map((m) => m.callback), [`http://127.0.0.1:41234/callback?code=${GH_CODE}&state=bad-state`, good], "handed to the setup, once each");
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).outcome], ["github-app-callback", "ok"]);
  assert.deepEqual(ghLeaks(c, [GH_CODE, "good-state", "bad-state"], from), [], "the code and the state are nowhere the console keeps or answers");
  // A replay: GitHub came back already, so the next paste is refused before it is held.
  const replay = await c.act("github-app-callback", { id: GH_FLOW, address: good });
  assert.equal(replay.status, 409);
  assert.equal(replay.json().error, "GitHub's code for this setup was already taken, and a code is converted once only. Nothing was done.");
});

test("a pasted address leaves the body it was posted in before anything else reads it (#1265)", async () => {
  const body = { id: GH_FLOW, address: "http://127.0.0.1:1/callback?code=x&state=y" };
  let handed = null;
  await actionNamed("github-app-callback").preview(body, { a: { githubApp: { preview: async (_n, params) => { handed = { ...params }; return { refusal: "x" }; } } }, session: { id: "s", role: "operator" } });
  assert.equal(body.address, undefined);
  assert.equal(handed.address, "http://127.0.0.1:1/callback?code=x&state=y");
});

test("Write the key, the installation and Stop: each bound to its plan, a stale plan refused, each audited (#1265)", async () => {
  const { paths } = deployment();
  const { c, apps } = await githubConsole({ paths });
  await c.confirm("github-app-create", (await c.act("github-app-create", { shape: "webhook", webhookUrl: "https://hooks.example.test/github" })).json().ticket);
  assert.equal((await c.act("github-app-write", { id: GH_FLOW })).json().error, "GitHub has not created the App yet: finish its form in the tab it opened, or paste the address it sent you back to.");
  await c.confirm("github-app-callback", (await c.act("github-app-callback", { id: GH_FLOW, address: `http://127.0.0.1:41234/callback?code=${GH_CODE}&state=good-state` })).json().ticket);
  const write = await c.act("github-app-write", { id: GH_FLOW });
  assert.equal(write.status, 200, write.text);
  const w = write.json();
  assert.equal(w.confirmLabel, "Write the key on mini1");
  assert.equal(w.danger, true, "it replaces the GitHub source the host has now");
  assert.deepEqual(w.summary, [
    "Write the key of pi-dispatch-mini1 on mini1",
    "The App's private key goes to github-app-pi-dispatch-mini1.pem in the deployment folder on mini1, readable by its account alone (mode 0600), never over a file there.",
    "GITHUB_AUTH_SOURCE (the GitHub source): app, now gh.",
    "GITHUB_APP_ID (the App's id): 4242, not set now.",
    "GITHUB_APP_PRIVATE_KEY_PATH (the App's key file): /srv/deploy/github-app-pi-dispatch-mini1.pem, not set now.",
    "WEBHOOK_SECRET: the webhook secret GitHub made for the App, never shown, since none is set now.",
    "This replaces what GITHUB_AUTH_SOURCE says now, which is not kept for Undo.",
    "The worker and the receiver on mini1 read these when they start: restart them from mini1's page once the App is installed.",
  ]);
  apps.staleNext();
  const stale = await c.confirm("github-app-write", w.ticket);
  assert.equal(stale.status, 409);
  assert.equal(stale.json().error, "The deployment's settings on mini1 changed since the preview, so nothing was written. Preview it again.");
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).outcome], ["github-app-write", "failed"]);
  const again = await c.both("github-app-write", { id: GH_FLOW });
  assert.equal(again.confirm.status, 200, again.confirm.text);
  assert.deepEqual(apps.asked.filter((m) => m.write).map((m) => m.write.expected), [GH_DIGEST, "9b".repeat(32)], "each write bound to its own preview's digest");
  const inst = await c.both("github-app-installation", { id: GH_FLOW });
  assert.deepEqual(inst.preview.summary.slice(0, 2), ["Write the installation id 987654 on mini1", "GitHub lists it for edgehero; it becomes GITHUB_APP_INSTALLATION_ID, which the worker mints each job's token for."]);
  assert.equal(inst.confirm.status, 200, inst.confirm.text);
  assert.deepEqual(apps.asked.at(-1), { installation: { id: 987654, expected: "9b".repeat(32) } });
  const stop = await c.both("github-app-end", { id: GH_FLOW });
  assert.equal(stop.confirm.status, 200, stop.confirm.text);
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).target, lastWrite(c).outcome], ["github-app-end", "mini1", "ok"]);
  const late = await c.act("github-app-write", { id: GH_FLOW });
  assert.equal(late.status, 409);
  assert.equal(late.json().error, "This GitHub App setup has ended, so nothing was done. Start it again from Create on GitHub.");
});

test("Create on GitHub from a console reached over its local network says, on its own line behind a danger confirm, what crosses the network (#1265)", async () => {
  const session = { id: "s1", name: "alice", role: "operator" };
  const service = makeGithubAppActions({ apps: fakeGithubApps(), isAuthorized: () => true, selfHost: () => "mini1", hostName: () => "mini1" });
  const lan = await service.preview("github-app-create", { shape: "no-webhook" }, { session, lan: true });
  assert.equal(lan.danger, true);
  assert.equal(lan.summary.at(-1), LAN_LINE("mini1"));
  assert.match(LAN_LINE("mini1"), /cross it unencrypted: anyone who can alter that traffic could change where GitHub sends its one-time code and take the App's key and secrets with it/);
  assert.match(LAN_LINE("mini1"), /The safer way is a browser on mini1, or an ssh tunnel that forwards both this console's port and the setup's port/);
  const local = await service.preview("github-app-create", { shape: "no-webhook" }, { session });
  assert.equal(local.danger, undefined);
  assert.ok(!local.summary.includes(LAN_LINE("mini1")));
  // The action hands the service where the request came in.
  let handed = null;
  await actionNamed("github-app-create").preview({ shape: "no-webhook" }, { a: { githubApp: { preview: async (_n, _p, opts) => { handed = opts.lan; return { refusal: "x" }; } } }, session, lan: true });
  assert.equal(handed, true);
});

test("a key written whose settings were written in part says which lines landed and which did not, by name, and what to do (#1265)", async () => {
  const { paths } = deployment();
  const apps = fakeGithubApps({ writeAnswer: { state: "partial", reason: "env-unsafe", written: ["GITHUB_AUTH_SOURCE", "GITHUB_APP_ID", "GITHUB_APP_PRIVATE_KEY_PATH"] } });
  const { c } = await githubConsole({ paths, apps });
  await c.confirm("github-app-create", (await c.act("github-app-create", { shape: "webhook", webhookUrl: "https://hooks.example.test/github" })).json().ticket);
  await c.confirm("github-app-callback", (await c.act("github-app-callback", { id: GH_FLOW, address: `http://127.0.0.1:41234/callback?code=${GH_CODE}&state=good-state` })).json().ticket);
  const got = await c.both("github-app-write", { id: GH_FLOW });
  assert.equal(got.confirm.status, 409);
  assert.equal(got.confirm.json().error, "The key was written to github-app-pi-dispatch-mini1.pem on mini1, but the deployment's settings file refused part of the write: GITHUB_AUTH_SOURCE, GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY_PATH were written, and WEBHOOK_SECRET was not. Run doctor on mini1 to see why, then set the one not written from mini1's page (WEBHOOK_SECRET with its write-only form on Connections); the key file stays.");
  const none = fakeGithubApps({ writeAnswer: { state: "partial", reason: "env-unsafe", written: [] } });
  const c2 = (await githubConsole({ paths, apps: none })).c;
  await c2.confirm("github-app-create", (await c2.act("github-app-create", { shape: "no-webhook" })).json().ticket);
  await c2.confirm("github-app-callback", (await c2.act("github-app-callback", { id: GH_FLOW, address: `http://127.0.0.1:41234/callback?code=${GH_CODE}&state=good-state` })).json().ticket);
  const two = await c2.both("github-app-write", { id: GH_FLOW });
  assert.match(two.confirm.json().error, /: none of its settings were written, and GITHUB_AUTH_SOURCE, GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY_PATH and WEBHOOK_SECRET were not\. Run doctor on mini1 to see why, then set the ones not written from mini1's page \(WEBHOOK_SECRET with its write-only form on Connections\); the key file stays\.$/);
});

test("an installation among several is named by the person, and one GitHub does not list is refused (#1265)", async () => {
  const { paths } = deployment();
  const apps = fakeGithubApps({ installations: [{ id: 111, account: "edgehero" }, { id: 222, account: "acme-co" }] });
  const { c } = await githubConsole({ paths, apps });
  await c.confirm("github-app-create", (await c.act("github-app-create", { shape: "no-webhook" })).json().ticket);
  await c.confirm("github-app-callback", (await c.act("github-app-callback", { id: GH_FLOW, address: `http://127.0.0.1:41234/callback?code=${GH_CODE}&state=good-state` })).json().ticket);
  await c.both("github-app-write", { id: GH_FLOW });
  const unnamed = await c.act("github-app-installation", { id: GH_FLOW });
  assert.equal(unnamed.status, 400);
  assert.match(unnamed.json().error, /^GitHub lists the App on more than one account: 111 \(edgehero\), 222 \(acme-co\)\./);
  assert.equal((await c.act("github-app-installation", { id: GH_FLOW, installation: "333" })).json().error, "GitHub does not list that installation for the App. Nothing was written.");
  const named = await c.act("github-app-installation", { id: GH_FLOW, installation: "222" });
  assert.equal(named.status, 200, named.text);
  assert.equal(named.json().summary[0], "Write the installation id 222 on mini1");
});

test("a setup is its own sign-in's: another session of the same person is refused its next step (#1265)", async () => {
  const { paths } = deployment();
  const { c } = await githubConsole({ paths });
  await c.confirm("github-app-create", (await c.act("github-app-create", { shape: "no-webhook" })).json().ticket);
  const second = await c.cookieFor(OP_TOKEN);
  for (const [name, body] of [["github-app-callback", { id: GH_FLOW, address: `http://127.0.0.1:41234/callback?code=${GH_CODE}&state=good-state` }], ["github-app-write", { id: GH_FLOW }], ["github-app-end", { id: GH_FLOW }]]) {
    const got = await c.act(name, body, second);
    assert.equal(got.status, 403, `${name}: ${got.text}`);
    assert.equal(got.json().error, "This GitHub App setup was started by alice in another sign-in, and only that sign-in takes its next step. Nothing was changed.");
  }
});

test("the GitHub App is a person's: an agent token, a viewer and a read-only console are refused before the setup is asked; no kept page asks it (#1265)", async () => {
  const { paths } = deployment();
  const { c, apps } = await githubConsole({ paths });
  const agent = await c.cookieFor(AGENT_TOKEN);
  const viewer = await c.cookieFor(VIEW_TOKEN);
  const bodies = [["github-app-create", { shape: "no-webhook" }], ["github-app-callback", { id: GH_FLOW, address: "http://127.0.0.1:41234/callback?code=c&state=s" }], ["github-app-write", { id: GH_FLOW }], ["github-app-installation", { id: GH_FLOW }], ["github-app-share", { id: GH_FLOW, host: "mini2" }], ["github-app-end", { id: GH_FLOW }]];
  for (const [name, body] of bodies) {
    assert.equal((await c.act(name, body, agent)).status, 403, `${name}: an agent token`);
    assert.equal((await c.act(name, body, viewer)).status, 403, `${name}: a viewer`);
    assert.equal(actionNamed(name).agent.mode, "person");
    assert.deepEqual(actionNamed(name).agent.tools, [], `${name}: no tool reaches it`);
  }
  assert.deepEqual(apps.asked, []);
  const ro = await githubConsole({ paths, readOnly: true });
  for (const [name, body] of bodies) assert.equal((await ro.c.act(name, body)).status, 403, `${name}: a read-only console`);
  assert.deepEqual(ro.apps.asked, []);
  const { PAGE_ASKABLE_ACTIONS } = await import("../src/console/actions.mjs");
  for (const [name] of bodies) assert.ok(!PAGE_ASKABLE_ACTIONS.includes(name), `${name}: a page a job wrote never asks it`);
  // A console without the host setup grant says so, for every step.
  const none = await start({ paths, a: { githubApp: makeGithubAppActions({ apps: null, isAuthorized: () => true, selfHost: () => "mini1" }) } });
  assert.equal((await none.act("github-app-create", { shape: "no-webhook" })).json().error, "This console has no host setup grant, so it cannot run the GitHub App's setup on its host.");
});

test("Copy the key to another host: sealed by the setup that holds it, to the key the host's plan named; this console holds and seals nothing (#1265)", async () => {
  const { paths } = deployment();
  const hostAsked = [];
  let slot = false;
  let sealKeyId = SEAL_KEY_ID;
  const hostRequests = {
    async askHost(req) {
      hostAsked.push({ host: req.host, op: req.op, phase: req.phase, input: structuredClone(req.input), expected: req.expected ?? null, secret: req.secret ? { keyId: req.secret.keyId, value: req.secret.value ?? null, seal: typeof req.secret.seal } : null });
      if (req.host === "old1") return { state: "refused", reason: "no-seal-key" };
      if (req.phase === "plan") {
        if (req.input.mode === "add" && slot) return { state: "refused", reason: "key-present" };
        return { state: "planned", reason: "ready", digest: HOST_DIGEST, sealKeyId, plan: { key: req.input.key, secret: true, mode: req.input.mode, appHook: false, before: { set: slot, value: null }, after: { set: true, value: null }, widens: false, restart: { services: ["worker"], mode: "later", deadlineMin: null, managed: true, manager: "systemd" }, jobs: [], jobsMore: 0 } };
      }
      const sealed = await req.secret.seal({ sealKey: "K".repeat(43), sealKeyId: SEAL_KEY_ID, binding: { id: "e".repeat(32), host: req.host, key: req.input.key, op: req.op, requestedAt: T0 } });
      hostAsked.at(-1).sealed = sealed;
      return req.expected === HOST_DIGEST ? { state: "applied", reason: "ready", effects: ["write-env"] } : { state: "refused", reason: "plan-stale" };
    },
  };
  const { c, apps } = await githubConsole({ paths, hostRequests });
  await c.confirm("github-app-create", (await c.act("github-app-create", { shape: "no-webhook" })).json().ticket);
  assert.equal((await c.act("github-app-share", { id: GH_FLOW, host: "mini2" })).json().error, "The App's key is not written on mini1 yet: write it first.");
  await c.confirm("github-app-callback", (await c.act("github-app-callback", { id: GH_FLOW, address: `http://127.0.0.1:41234/callback?code=${GH_CODE}&state=good-state` })).json().ticket);
  await c.both("github-app-write", { id: GH_FLOW });
  assert.equal((await c.act("github-app-share", { id: GH_FLOW, host: "mini1" })).json().error, "The App's key is written on mini1 already, by this setup.");
  const share = await c.both("github-app-share", { id: GH_FLOW, host: "mini2" });
  assert.equal(share.preview.danger, false);
  assert.deepEqual(share.preview.summary.slice(0, 3), [
    "Copy the App's key to mini2",
    `The setup on mini1, which holds the key, seals it to mini2's key ${SEAL_KEY_ID} when you confirm: this console never holds it, and Valkey holds only the sealed form, removed once mini2 answers.`,
    "mini2 writes it as GITHUB_APP_PRIVATE_KEY and reads it when its worker starts; nothing restarts now.",
  ]);
  assert.equal(share.confirm.status, 200, share.confirm.text);
  assert.deepEqual(hostAsked.map((a) => [a.host, a.phase, a.input.key, a.input.mode, a.input.restart, a.secret?.value ?? null, a.secret?.seal ?? null]), [["mini2", "plan", "GITHUB_APP_PRIVATE_KEY", "add", "later", null, null], ["mini2", "apply", "GITHUB_APP_PRIVATE_KEY", "add", "later", null, "function"]], "the apply hands a sealer, never a value");
  assert.deepEqual(apps.asked.at(-1), { seal: { sealKey: "K".repeat(43), sealKeyId: SEAL_KEY_ID, binding: { id: "e".repeat(32), host: "mini2", key: "GITHUB_APP_PRIVATE_KEY", op: "env-set", requestedAt: T0 } } }, "the setup seals for the request the client made");
  assert.equal(hostAsked.at(-1).sealed.keyId, SEAL_KEY_ID);
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).target, lastWrite(c).outcome], ["github-app-share", "mini2", "ok"]);
  // A host that holds a key already: Replace, behind a danger confirm. One with no seal key: its reason, nothing asked further.
  slot = true;
  const replace = await c.act("github-app-share", { id: GH_FLOW, host: "mini2" });
  assert.equal(replace.json().danger, true);
  assert.equal(replace.json().confirmLabel, "Replace the key on mini2");
  assert.ok(replace.json().summary.includes("It replaces the App key mini2 holds now, which is not kept."));
  const old = await c.act("github-app-share", { id: GH_FLOW, host: "old1" });
  assert.equal(old.status, 409);
  assert.match(old.json().error, /^old1's worker publishes no seal key/);
  // The host's seal key is pinned as for any secret: one that changed says so, behind a danger confirm.
  sealKeyId = "fedcba9876543210";
  slot = false;
  const moved = await c.act("github-app-share", { id: GH_FLOW, host: "mini2" });
  assert.equal(moved.json().danger, true);
  assert.ok(moved.json().summary.some((l) => l.startsWith("mini2's seal key is not the one this console saw") && l.includes(`(${SEAL_KEY_ID}, now fedcba9876543210)`)), moved.json().summary.join(" | "));
});

test("Copy the key goes through the seal pins on disk, the secrets' own: a key that changed since a restart says so, the person's confirm re-pins it in the audit row, and an untrusted record pins nothing (#1265)", { skip: process.platform === "win32" }, async () => {
  const { makeSealPins } = await import("../src/seal-pins.mjs");
  const path = join(nodeFs.realpathSync(tempDir("gh-pins-")), "console-seal-pins.json");
  let sealKeyId = SEAL_KEY_ID;
  const hostRequests = {
    async askHost(req) {
      if (req.phase === "plan") return { state: "planned", reason: "ready", digest: HOST_DIGEST, sealKeyId, plan: { key: req.input.key, secret: true, mode: req.input.mode, appHook: false, before: { set: false, value: null }, after: { set: true, value: null }, widens: false, restart: { services: ["worker"], mode: "later", deadlineMin: null, managed: true, manager: "systemd" }, jobs: [], jobsMore: 0 } };
      await req.secret.seal({ sealKey: "K".repeat(43), sealKeyId: req.secret.keyId, binding: { id: "e".repeat(32), host: req.host, key: req.input.key, op: req.op, requestedAt: T0 } });
      return { state: "applied", reason: "ready", effects: ["write-env"] };
    },
  };
  const written = async (pins) => {
    const got = await githubConsole({ paths: deployment().paths, hostRequests, pins });
    await got.c.confirm("github-app-create", (await got.c.act("github-app-create", { shape: "no-webhook" })).json().ticket);
    await got.c.confirm("github-app-callback", (await got.c.act("github-app-callback", { id: GH_FLOW, address: `http://127.0.0.1:41234/callback?code=${GH_CODE}&state=good-state` })).json().ticket);
    await got.c.both("github-app-write", { id: GH_FLOW });
    return got;
  };
  const first = await written(makeSealPins({ path }));
  const seen = await first.c.act("github-app-share", { id: GH_FLOW, host: "mini2" });
  assert.equal(seen.json().danger, false, "the first contact ever");
  assert.equal(JSON.parse(readFileSync(path, "utf8")).pins.mini2.keyId, SEAL_KEY_ID, "pinned on disk");
  // The restart, and a key that changed meanwhile.
  sealKeyId = "fedcba9876543210";
  const second = await written(makeSealPins({ path }));
  const moved = await second.c.act("github-app-share", { id: GH_FLOW, host: "mini2" });
  assert.equal(moved.json().danger, true);
  assert.ok(moved.json().summary.some((l) => l.startsWith("mini2's seal key is not the one this console saw") && l.includes(`(${SEAL_KEY_ID}, now fedcba9876543210)`)), moved.json().summary.join(" | "));
  const confirmed = await second.c.confirm("github-app-share", moved.json().ticket);
  assert.equal(confirmed.status, 200, confirmed.text);
  assert.equal(JSON.parse(readFileSync(path, "utf8")).pins.mini2.keyId, "fedcba9876543210", "the confirm moved the pin");
  assert.ok(second.c.audit.rows.some((r) => r.kind === "github-app-share" && r.reason === `the seal key pinned for mini2 changed from ${SEAL_KEY_ID} to fedcba9876543210, confirmed by this write`));
  // A record of pins that cannot be trusted: every share preview says so behind a danger confirm, and nothing is pinned.
  nodeFs.writeFileSync(path, "not this console's", { mode: 0o600 });
  const third = await written(makeSealPins({ path }));
  const unsure = await third.c.act("github-app-share", { id: GH_FLOW, host: "mini3" });
  assert.equal(unsure.json().danger, true);
  assert.ok(unsure.json().summary.some((l) => l.includes("so whether mini3's seal key") && l.includes("is the one it saw before is not known")), unsure.json().summary.join(" | "));
  assert.equal(readFileSync(path, "utf8"), "not this console's", "never written over");
});

test("the GitHub App end to end through a real setup child, a loopback GitHub, a real Valkey and a real host worker: the key and the webhook secret are written on their hosts and nowhere else (#1265)", live, async (t) => {
  const { paths } = deployment(URL13);
  const connection = parseConnection(URL13);
  const redis = makeRedisClient(URL13);
  await redis.flushdb();
  const { createServer } = await import("node:http");
  const { generateKeyPairSync } = await import("node:crypto");
  const { privateKey: PEM } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs1", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
  const HOOK = "whsec-gh-e2e-31c7a0d2b9";
  const CLIENT = "client-secret-e2e-8812ff";
  const CODE = "gh-e2e-code-5a90";
  // GitHub, on loopback: the manifest conversion, once.
  let conversions = 0;
  const github = createServer((req, res) => {
    if (req.method === "POST" && req.url === `/app-manifests/${CODE}/conversions` && conversions === 0) {
      conversions += 1;
      res.writeHead(201, { "content-type": "application/json" });
      return res.end(JSON.stringify({ id: 5150, slug: "pi-dispatch-e2e", owner: { login: "edgehero" }, html_url: "https://github.com/apps/pi-dispatch-e2e", pem: PEM, webhook_secret: HOOK, client_secret: CLIENT }));
    }
    res.writeHead(422, { "content-type": "application/json" });
    res.end("{}");
  });
  await new Promise((r) => github.listen(0, "127.0.0.1", r));
  // This console's own deployment, where the key is written.
  const consoleDir = nodeFs.realpathSync(tempDir("gh-e2e-console-"));
  chmodSync(consoleDir, 0o700);
  writeFileSync(join(consoleDir, ".env"), "GITHUB_AUTH_SOURCE=gh\nWEBHOOK_SECRET=\n", { mode: 0o600 });
  // The other host: its own folder and .env, its seal key, its registry row and its consumer.
  const host = `gh-e2e-${randomBytes(4).toString("hex")}`;
  const { loadHostSealKey, hostSealOpener } = await import("@edgehero/pi-dispatch/host-seal");
  const { makeHostOperations } = await import("@edgehero/pi-dispatch/host-operations");
  const { startHostRequestsWorker } = await import("@edgehero/pi-dispatch/host-requests");
  const { makeHostRegistry, readLiveHosts } = await import("@edgehero/pi-dispatch/host-registry");
  const { makeHostRequestsClient, makeHostRequestsQueue, rowOfRead } = await import("../src/host-requests-client.mjs");
  const { makeSetupGithubApps } = await import("../src/setup-github-app.mjs");
  const hostDir = nodeFs.realpathSync(tempDir("gh-e2e-host-"));
  writeFileSync(join(hostDir, ".env"), "PI_CONCURRENCY=3\n", { mode: 0o600 });
  const key = loadHostSealKey({ dir: hostDir }).key;
  const workerLog = [];
  const operations = makeHostOperations({ host, managed: true, platform: "linux", restart: { underWay: () => false, schedule: () => true }, runningJobs: () => [], envFile: { dir: hostDir, fs: nodeFs, uid: process.getuid(), platform: "linux", processEnv: {}, bootCheck: () => {} }, seal: hostSealOpener(key) });
  const consumer = startHostRequestsWorker({ connection, host, operations, log: (event, fields) => workerLog.push(JSON.stringify({ event, ...fields })) });
  const registry = makeHostRegistry({ redis, name: host });
  await registry.start({ hostRequests: 1, sealKey: key.sealKey, sealKeyId: key.keyId });
  const queues = new Map();
  const queueFor = (h) => { if (!queues.has(h)) queues.set(h, makeHostRequestsQueue(connection, { host: h })); return queues.get(h); };
  const hostRequests = makeHostRequestsClient({ queueFor, readRow: async (h) => rowOfRead(await readLiveHosts(redis), h), pollMs: 50 });
  // The real relay, spawning the real frames runner (`helpers/github-app-child.mjs`) with GitHub on loopback.
  const store = makePrivateInputs({});
  let c = null;
  const apps = makeSetupGithubApps({ cliPath: fileURLToPath(new URL("./helpers/github-app-child.mjs", import.meta.url)), deployment: consoleDir, env: { ...process.env, PI_TEST_GITHUB_ROOT: `http://127.0.0.1:${github.address().port}` }, isAuthorized: (s) => c?.sessions.peek(s.id)?.role === "operator" });
  t.after(async () => {
    apps.close();
    store.close();
    github.close();
    await consumer.close(true).catch(() => {});
    await registry.close().catch(() => {});
    for (const q of queues.values()) await q.close().catch(() => {});
    await redis.flushdb().catch(() => {});
    redis.disconnect();
  });
  const githubApp = makeGithubAppActions({ apps, hostRequests, privateInputs: store, selfHost: () => "console-host", isAuthorized: (s) => c?.sessions.peek(s.id)?.role === "operator" });
  c = await start({ paths, a: { githubApp, hostRequests, privateInputs: store } });
  const from = ghMark();
  const created = await c.both("github-app-create", { shape: "webhook", webhookUrl: "https://hooks.example.test/github", name: "pi-dispatch-e2e" });
  assert.equal(created.confirm.status, 200, created.confirm.text);
  const { id, open } = created.confirm.json().githubApp;
  const form = await (await fetch(open)).text();
  const state = /\?state=([A-Za-z0-9_-]{43})"/.exec(form)?.[1];
  assert.ok(state, "the form posts this setup's state to GitHub");
  const port = new URL(open).port;
  // A wrong state first: refused, GitHub not asked. Then GitHub's way back.
  assert.equal((await fetch(`http://127.0.0.1:${port}/callback?code=${CODE}&state=${"x".repeat(43)}`)).status, 400);
  assert.equal((await fetch(`http://127.0.0.1:${port}/callback?code=${CODE}&state=${state}`)).status, 200);
  for (let i = 0; i < 100 && apps.view()?.step !== "created"; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(apps.view().step, "created");
  assert.deepEqual(apps.view().refusals, [], "a wrong state is counted by the child, never said: any page on the host can send one");
  assert.equal((await fetch(`http://127.0.0.1:${port}/callback?code=${CODE}&state=${state}`)).status, 409, "a replay is refused");
  assert.equal(conversions, 1, "converted once");
  const write = await c.both("github-app-write", { id });
  assert.equal(write.confirm.status, 200, write.confirm.text);
  const pemPath = join(consoleDir, "github-app-pi-dispatch-e2e.pem");
  assert.equal(readFileSync(pemPath, "utf8"), PEM);
  assert.equal(nodeFs.statSync(pemPath).mode & 0o777, 0o600);
  const consoleEnv = readFileSync(join(consoleDir, ".env"), "utf8");
  assert.match(consoleEnv, /^GITHUB_APP_ID=5150$/m);
  assert.match(consoleEnv, new RegExp(`^WEBHOOK_SECRET=${HOOK}$`, "m"));
  const share = await c.both("github-app-share", { id, host });
  assert.equal(share.confirm.status, 200, share.confirm.text);
  const flat = PEM.trim().replace(/\n/g, "\\n");
  // The positive control: the key reached the other host's file, so the search below would find it wherever it was kept.
  assert.equal(readFileSync(join(hostDir, ".env"), "utf8"), `PI_CONCURRENCY=3\nGITHUB_APP_PRIVATE_KEY='${flat}'\n`);
  const stop = await c.both("github-app-end", { id });
  assert.equal(stop.confirm.status, 200, stop.confirm.text);
  const pemLine = PEM.split("\n")[3];
  const dump = await keyspaceDump(redis);
  assert.ok(dump.includes(`host:h:${host}`) && dump.includes(key.sealKey), "the dump read the keyspace");
  for (const secret of [pemLine, flat.slice(100, 180), HOOK, CLIENT, CODE, state]) {
    assert.ok(!dump.includes(secret), "Valkey holds none of it in plaintext");
    assert.ok(!dump.includes(Buffer.from(secret).toString("base64")), "nor its base64");
  }
  assert.ok(!workerLog.join("\n").includes(pemLine) && !workerLog.join("\n").includes(flat.slice(100, 180)), "the host's worker logs no key");
  assert.deepEqual(ghLeaks(c, [pemLine, flat.slice(100, 180), HOOK, CLIENT, CODE, state], from), [], "no answer, audit row, console log line or flash");
  const auditFile = readdirSync(paths.logsDir, { recursive: true }).map((f) => join(paths.logsDir, String(f))).filter((f) => nodeFs.statSync(f).isFile()).map((f) => readFileSync(f, "utf8")).join("\n");
  assert.ok(auditFile.includes("github-app-share") && ![pemLine, HOOK, CODE, state].some((s) => auditFile.includes(s)), "nor the audit log on disk");
  assert.deepEqual(c.audit.rows.filter((r) => r.action === "write").map((r) => [r.kind, r.outcome]), [["github-app-create", "ok"], ["github-app-write", "ok"], ["github-app-share", "ok"], ["github-app-end", "ok"]]);
});

test("settings.json on a host: set and unset through its worker, no restart, Undo the inverse (#1293 PR 4)", async () => {
  const { paths } = deployment();
  const hostRequests = settingsFake((req) => ({ key: req.input.key, before: { set: true, value: "6" }, after: req.input.value === undefined ? { set: false, value: null } : { set: true, value: req.input.value } }), { effects: ["write-settings"] });
  const c = await start({ paths, a: { hostRequests } });
  const lower = await c.both("host-setting-set", { host: "mini1", key: "concurrency", value: "4" });
  assert.deepEqual(lower.preview.summary, ["Set concurrency on mini1", "Now: 6. After this: 4.", "mini1's worker applies it at the next job's start; nothing restarts."]);
  assert.equal(lower.preview.danger, false);
  assert.equal(lower.confirm.status, 200, lower.confirm.text);
  assert.deepEqual(hostRequests.asked.at(-1), { host: "mini1", op: "overlay-set", phase: "apply", input: { key: "concurrency", value: "4" }, expected: HOST_DIGEST, by: "alice" });
  const raise = await c.act("host-setting-set", { host: "mini1", key: "concurrency", value: "9" });
  assert.equal(raise.json().danger, true, "a raised cap widens");
  assert.ok(raise.json().summary.includes("This widens what jobs may do: a higher cap lets jobs spend more."));
});

test("a local key on this console's own host goes to the setup child, and a console key restarts the console where a manager runs it (#1293 PR 4)", async () => {
  const { paths } = deployment();
  const hostRequests = hostRequestsFake({ answer: { plan: { transport: "child", operation: "setup-env-set" } } });
  const calls = [];
  const scheduled = [];
  const setup = {
    preview: async (action, body, { session }) => { calls.push(["preview", action, body, session.role]); return { target: "env", payload: { setupRef: "r".repeat(32) }, ttlMs: 60_000, expiresAt: T0 + 60_000, summary: ["Write the key in the deployment's .env"], envPlan: { component: "env", key: body.key, before: { set: false, value: null }, after: { set: true, value: body.value }, widens: body.key === "PI_ARTIFACTS_SCRIPTS" } }; },
    apply: async (action, entry) => { calls.push(["apply", action, entry.payload.setupRef]); return { ok: true, state: "applied", setup: { step: "env", stage: "complete", reason: "ready" } }; },
    discard: () => {},
  };
  const consoleRestart = { managed: () => true, schedule: () => { scheduled.push("restart"); return true; } };
  const consoleEnvCheck = (key, value) => (key === "PI_ARTIFACTS_SCRIPTS" && value === "1" && calls.some((c) => c[0] === "refuse") ? "x" : null);
  const c = await start({ paths, a: { hostRequests, setup, consoleRestart, consoleEnvCheck } });
  const scripts = await c.both("host-env-set", { host: "mini1", key: "PI_ARTIFACTS_SCRIPTS", value: "1", restart: "now" });
  assert.equal(scripts.preview.danger, true, "a kept page's scripts widen what jobs may do");
  assert.deepEqual(scripts.preview.summary, ["Set PI_ARTIFACTS_SCRIPTS on mini1", "Whether a kept page's own scripts run inside the console's sealed frame.", "Now: not set. After this: 1.", "The console restarts itself once this is written, so open pages reconnect after a few seconds.", "This widens what jobs may do: a page a job wrote runs its own scripts in a person's browser."]);
  assert.equal(scripts.confirm.status, 200, scripts.confirm.text);
  assert.deepEqual(calls, [["preview", "setup-env-set", { key: "PI_ARTIFACTS_SCRIPTS", value: "1" }, "operator"], ["apply", "setup-env-set", "r".repeat(32)]]);
  assert.deepEqual(scheduled, ["restart"], "the console restarts itself after the write");
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).target, lastWrite(c).outcome], ["host-env-set", "mini1", "ok"]);
  // Later restarts nothing; an unmanaged console says to restart it on its host.
  await c.both("host-env-set", { host: "mini1", key: "PI_ARTIFACTS_RENDER_HTML", value: "1", restart: "later" });
  assert.deepEqual(scheduled, ["restart"]);
  const u = await start({ paths, a: { hostRequests, setup, consoleRestart: { managed: () => false, schedule: () => assert.fail("never") } } });
  const unmanaged = await u.act("host-env-set", { host: "mini1", key: "PI_ARTIFACTS_RENDER_HTML", value: "1", restart: "now" });
  assert.ok(unmanaged.json().summary.includes("The console reads it only when it starts, and no service manager runs it here, so restart it on its host to use it."));
  // A console key that would keep the console from starting is refused before the child is asked.
  const refusing = await start({ paths, a: { hostRequests, setup, consoleRestart, consoleEnvCheck: () => "with this console's other settings it would not start" } });
  const before = calls.length;
  const blocked = await refusing.act("host-env-set", { host: "mini1", key: "PI_ARTIFACTS_SCRIPTS", value: "1", restart: "now" });
  assert.equal(blocked.status, 400);
  assert.match(blocked.json().error, /would not start/);
  assert.equal(calls.length, before, "the child was not asked");
});

test("console-restart: a managed console answers, then restarts; one no manager runs refuses (#1293 PR 4)", async () => {
  const { paths } = deployment();
  const scheduled = [];
  const c = await start({ paths, a: { consoleRestart: { managed: () => true, schedule: () => { scheduled.push(1); return true; } } } });
  const both = await c.both("console-restart", {});
  assert.equal(both.preview.summary[0], "Restart this console");
  assert.equal(both.confirm.status, 200, both.confirm.text);
  assert.deepEqual(scheduled, [1]);
  assert.equal(lastWrite(c).kind, "console-restart");
  const u = await start({ paths, a: { consoleRestart: { managed: () => false, schedule: () => assert.fail("never") } } });
  const refused = await u.act("console-restart", {});
  assert.equal(refused.status, 409);
  assert.match(refused.json().error, /^No service manager runs this console/);
});

test("workflow-pause, workflow-resume and workflow-cancel over their routes: a person's, each one compare-and-set; a changed step refuses a resume, a raised bound does not; an agent is refused (#789)", async () => {
  const { workflowConfigDigest } = await import("@edgehero/pi-dispatch/dispatcher-workflow-runtime");
  const { paths } = deployment();
  const wf = "b".repeat(32);
  const workflow = { step: { model: "openrouter/typesafe/jev-1.13", maxCostUsd: "0.10", capMicros: 100_000, maxTurns: 6, maxMinutes: 10, task: "t" }, wake: { minMinutes: 5, maxMinutes: 60, events: ["checkout-errors"] }, checkpoint: { maxBytes: 1024 }, limits: { maxActive: 2, maxSteps: 4, maxAgeHours: 24, maxWakesPerHour: 6, maxUsdPerWorkflow: "0.25", maxUsdPerWorkflowMicros: 250_000 } };
  const entries = { "release-watch": { id: "release-watch", mode: "workflow", inputs: [{ watchRule: "deploys" }, { watchRule: "checkout-errors" }], workflow }, "infra-dispatch": { id: "infra-dispatch", mode: "shadow", inputs: [{ watchRule: "checkout-errors" }], limits: { decisionsPerDay: 200, maxUsdPerDay: "0.50" }, decide: { maxCostUsd: "0.001" } } };
  let record = { wfId: wf, phase: "waiting", step: 1, spentMicros: 30_000, configDigest: workflowConfigDigest(entries["release-watch"]) };
  const calls = [];
  const dispatchers = {
    block: () => ({ entries }),
    workflowOf: async (_id, w) => ({ row: w === wf ? record : null }),
    controlWorkflow: async (declaration, w, action) => {
      calls.push([declaration.id, w, action]);
      const phase = { pause: "paused", resume: "waiting", cancel: "cancelled" }[action];
      record = { ...record, phase };
      return { ok: true, phase };
    },
  };
  const c = await start({ paths, a: { dispatchers } });
  const paused = await c.both("workflow-pause", { id: "release-watch", wf });
  assert.equal(paused.preview.agent.mode, "person");
  assert.equal(paused.preview.summary[0], "Pause workflow bbbbbbbb of dispatcher release-watch, now waiting, after step 1");
  assert.equal(paused.preview.summary.at(-1), "Audited as workflow-pause");
  assert.equal(paused.confirm.status, 200, paused.confirm.text);
  assert.deepEqual(calls.at(-1), ["release-watch", wf, "pause"]);
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).target, lastWrite(c).outcome], ["workflow-pause", "release-watch/bbbbbbbb", "ok"]);
  assert.match((await c.act("workflow-pause", { id: "release-watch", wf })).json().summary[0], /is already paused/);
  // A changed step refuses the resume; a raised bound is no change.
  entries["release-watch"] = { ...entries["release-watch"], workflow: { ...workflow, step: { ...workflow.step, maxCostUsd: "0.20", capMicros: 200_000 } } };
  const changed = await c.act("workflow-resume", { id: "release-watch", wf });
  assert.equal(changed.status, 409, changed.text);
  entries["release-watch"] = { ...entries["release-watch"], workflow: { ...workflow, limits: { ...workflow.limits, maxUsdPerWorkflow: "0.50", maxUsdPerWorkflowMicros: 500_000 } } };
  const resumed = await c.both("workflow-resume", { id: "release-watch", wf });
  assert.ok(resumed.preview.summary.includes("It wakes at once and runs step 2, at most $0.10, in a fresh container"), resumed.preview.summary.join("\n"));
  assert.ok(resumed.preview.summary.some((line) => line.startsWith("Its bounds as the triggers file reads now: $0.03 of $0.50 spent, step 1 of 4")), resumed.preview.summary.join("\n"));
  assert.equal(resumed.confirm.status, 200, resumed.confirm.text);
  assert.deepEqual(calls.at(-1), ["release-watch", wf, "resume"]);
  const cancelled = await c.both("workflow-cancel", { id: "release-watch", wf });
  assert.ok(cancelled.preview.summary.includes("Its checkpoint is deleted and no later step runs; a cancel cannot be taken back"));
  assert.equal(cancelled.confirm.status, 200, cancelled.confirm.text);
  assert.match((await c.act("workflow-cancel", { id: "release-watch", wf })).json().summary[0], /cancelled already/);
  assert.equal((await c.act("workflow-pause", { id: "release-watch", wf: "c".repeat(32) })).status, 404, "a workflow it does not keep");
  assert.equal((await c.act("workflow-pause", { id: "release-watch", wf: "NOT-HEX" })).status, 400);
  assert.equal((await c.act("workflow-pause", { id: "infra-dispatch", wf })).status, 409, "a shadow dispatcher has no workflows");
  const agent = await c.cookieFor(AGENT_TOKEN);
  for (const action of ["workflow-pause", "workflow-resume", "workflow-cancel"]) assert.equal((await c.act(action, { id: "release-watch", wf }, agent)).status, 403, action);
  assert.equal(calls.length, 3);
});

test("artifact-pin over its route: the file found where its page would find it, the pin written with who pinned it; already pinned is no change; a ninth, a name not kept and a run not known are refused (#1192)", async () => {
  const { paths } = deployment();
  const pins = pinsFake();
  const c = await start({ paths, a: { pins, fleet: PIN_FLEET, residents: PIN_RESIDENTS } });
  const { preview, confirm } = await c.both("artifact-pin", { id: "gh-9575", name: "report.html" });
  assert.equal(preview.agent.mode, "unattended");
  assert.deepEqual(preview.summary, ["Pin report.html, gh-9575's file on mini1, to Overview", "Every console shows it, to every operator and viewer, until someone unpins it", "It is that one file; once mini1's retention removes it, the pin says it is no longer kept", "A page or text is drawn in the sealed frame, 150 pixels high", "1 of 8 pins, shared by people, agents and residents", "Audited as artifact-pin"]);
  assert.equal(confirm.status, 200, confirm.text);
  const pin = pins.pins.get("run|mini1|gh-9575|report.html");
  assert.deepEqual([pin.type, pin.by, typeof pin.at], ["text/plain", { role: "operator", who: "alice" }, "number"]);
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).target, lastWrite(c).outcome], ["artifact-pin", "run|mini1|gh-9575|report.html", "ok"]);
  assert.equal((await c.act("artifact-pin", { id: "gh-9575", name: "report.html" })).json().unchanged, true);
  // A resident's page: its host is its entry's, and the pin follows its latest copy.
  const page = (await c.act("artifact-pin", { resident: "triage", name: "decisions.html" })).json();
  assert.equal(page.summary[2], "It follows triage's latest copy of decisions.html");
  for (let i = 0; pins.pins.size < 8; i++) pins.pins.set(`run|mini1|gh-${i}|a.txt`, { id: `run|mini1|gh-${i}|a.txt`, kind: "run", host: "mini1", subject: `gh-${i}`, name: "a.txt", type: "text/plain", by: { role: "agent", who: "bot" }, at: T0 });
  const ninth = await c.act("artifact-pin", { id: "gh-9575", name: "after.png" });
  assert.deepEqual([ninth.status, ninth.json().error], [409, "Overview holds 8 pins, shared by people, agents and residents: unpin one first; nothing was changed"]);
  assert.equal((await c.act("artifact-pin", { id: "gh-9575", name: "gone.html" })).status, 404);
  assert.equal((await c.act("artifact-pin", { id: "gh-1", name: "a.txt" })).status, 404);
  assert.equal((await c.act("artifact-pin", { id: "gh-9575", resident: "triage", name: "a.txt" })).status, 400);
  // An agent token pins too: the owner's decision.
  pins.pins.clear();
  const agent = await c.cookieFor(AGENT_TOKEN);
  const byAgent = await c.act("artifact-pin", { id: "gh-9575", name: "after.png" }, agent);
  assert.equal(byAgent.status, 200, byAgent.text);
  assert.equal((await c.confirm("artifact-pin", byAgent.json().ticket, agent)).status, 200);
  assert.deepEqual(pins.pins.get("run|mini1|gh-9575|after.png").by, { role: "agent", who: "automation" });
});

test("artifact-unpin over its route: the pin goes and the file stays; a person's unpin of a resident's own pin holds its page for 7 days, an agent's holds nothing (#1192)", async () => {
  const { paths } = deployment();
  const pins = pinsFake();
  const c = await start({ paths, a: { pins, fleet: PIN_FLEET, residents: PIN_RESIDENTS } });
  const id = "resident|mini2|triage|decisions.html";
  pins.pins.set(id, { id, kind: "resident", host: "mini2", subject: "triage", name: "decisions.html", type: "text/plain", by: { role: "resident", who: "triage" }, at: T0 });
  const { preview, confirm } = await c.both("artifact-unpin", { pin: id });
  assert.deepEqual(preview.summary, ["Unpin decisions.html, triage's page on mini2", "It leaves Overview on every console; the file itself is not touched", "triage pinned it: it may not pin it again for 7 days", "Audited as artifact-unpin"]);
  assert.equal(confirm.status, 200, confirm.text);
  assert.equal(pins.pins.has(id), false);
  const [[, holdUntil, at]] = pins.removed;
  assert.equal(holdUntil - at, 7 * 24 * 60 * 60 * 1000);
  assert.equal((await c.act("artifact-unpin", { pin: id })).json().unchanged, true);
  assert.equal((await c.act("artifact-unpin", { pin: "not|a|pin" })).status, 400);
  // An agent's unpin of the same holds nothing.
  pins.pins.set(id, { id, kind: "resident", host: "mini2", subject: "triage", name: "decisions.html", type: "text/plain", by: { role: "resident", who: "triage" }, at: T0 });
  const agent = await c.cookieFor(AGENT_TOKEN);
  const byAgent = await c.act("artifact-unpin", { pin: id }, agent);
  assert.equal((await c.confirm("artifact-unpin", byAgent.json().ticket, agent)).status, 200);
  assert.equal(pins.removed.at(-1)[1], null);
});

test("a resident's entry and the fleet chat's switch through the ticket, audit and CAS pipeline: defaults filled, exact Undo, a refused clash, person-only for the switch (issue #1193)", async (t) => {
  const { dir, paths } = deployment();
  t.after(() => rmSync(`${dir}.residents`, { recursive: true, force: true }));
  const original = { version: 16, triggers: [], residents: {} };
  writeFileSync(paths.triggersPath, `${JSON.stringify(original, null, 2)}\n`);
  const digest = `ghcr.io/edgehero/pi-job@sha256:${"e".repeat(64)}`;
  const residentEntries = createResidentEntryActions({ paths, now: () => T0, readHosts: async () => ({ hosts: [{ name: "mini1", imageRepoDigests: [digest] }] }), workerName: "mini1" });
  const c = await start({ paths, a: { residentEntries } });
  const add = { name: "triage-desk", purpose: "sorts new issues", command: "/triage --since 1h", models: ["anthropic/claude-haiku-5-5"], dayHoldUsd: "0.30", heartbeat: false };
  const p = await c.act("resident-add", add);
  assert.equal(p.status, 200, p.text);
  assert.deepEqual(JSON.parse(read(paths.triggersPath)), original, "a preview writes nothing");
  assert.match(p.json().summary.join(" "), /Add resident triage-desk.*mini1, starts it on its next tick, holding up to \$0\.30/);
  const added = await c.both("resident-add", add);
  assert.equal(added.confirm.status, 200, added.confirm.text);
  const entry = JSON.parse(read(paths.triggersPath)).residents["triage-desk"];
  assert.equal(entry.image, digest, "the console host's published job image by digest");
  assert.equal(entry.worker, "mini1");
  assert.equal(entry.venue, "local");
  assert.deepEqual(entry.egress, ["api.anthropic.com"], "the model's provider host");
  assert.ok(entry.folder.endsWith(".residents/triage-desk") && !entry.folder.startsWith(dirname(paths.triggersPath) + "/"), "beside the deployment folder, never inside it");
  assert.equal(nodeFs.statSync(entry.folder).mode & 0o777, 0o700, "made at the confirm");
  assert.equal((await c.act("resident-add", add)).status, 409, "a name taken is refused");
  const edit = await c.both("resident-edit", { name: "triage-desk", dayHoldUsd: "0.50", expectedDigest: residentEntryDigestOf(entry) });
  assert.equal(edit.confirm.status, 200, edit.confirm.text);
  assert.equal(JSON.parse(read(paths.triggersPath)).residents["triage-desk"].dayHoldUsd, "0.50");
  assert.equal((await c.act("resident-edit", { name: "triage-desk", dayHoldUsd: "0.60", expectedDigest: "0".repeat(64) })).status, 409, "an entry changed since is refused");
  const undo = edit.confirm.json().change.inverse;
  assert.equal((await c.both(undo.action, undo.body)).confirm.status, 200);
  assert.equal(JSON.parse(read(paths.triggersPath)).residents["triage-desk"].dayHoldUsd, "0.30");
  // #1226's read: an edit that adds a field (a credential grant here) is undone whole: its Undo removes what it added.
  const before = JSON.parse(read(paths.triggersPath)).residents["triage-desk"];
  const grant = await c.both("resident-edit", { name: "triage-desk", secrets: { ANTHROPIC_API_KEY: "op://ops/anthropic/key" }, expectedDigest: residentEntryDigestOf(before) });
  assert.equal(grant.confirm.status, 200, grant.confirm.text);
  const ungrant = grant.confirm.json().change.inverse;
  assert.deepEqual(ungrant.body.unset, ["secrets"]);
  assert.equal((await c.both(ungrant.action, ungrant.body)).confirm.status, 200);
  assert.deepEqual(JSON.parse(read(paths.triggersPath)).residents["triage-desk"], before, "the entry as it was before the edit");
  assert.equal((await c.act("resident-edit", { name: "triage-desk", purpose: "x", unset: ["purpose"] })).status, 400, "a field set and unset at once");
  const removed = await c.both("resident-delete", { name: "triage-desk" });
  assert.equal(removed.confirm.status, 200, removed.confirm.text);
  assert.deepEqual(JSON.parse(read(paths.triggersPath)).residents, {});
  const back = removed.confirm.json().change.inverse;
  assert.equal(back.action, "resident-add");
  assert.equal((await c.both(back.action, back.body)).confirm.status, 200);
  assert.equal(JSON.parse(read(paths.triggersPath)).residents["triage-desk"].image, digest);
  const declared = await c.both("fleet-chat-declare", { models: ["anthropic/claude-sonnet-5-5"] });
  assert.equal(declared.confirm.status, 200, declared.confirm.text);
  const chat = JSON.parse(read(paths.triggersPath)).residents["fleet-chat"];
  assert.deepEqual([chat.console, chat.command, chat.dayHoldUsd], [true, "/fleet-chat", "2"]);
  assert.equal(JSON.parse(read(paths.triggersPath)).version, 16);
  assert.match((await c.act("fleet-chat-declare", { models: ["anthropic/claude-sonnet-5-5"] })).text, /declared already/);
  assert.equal((await c.act("fleet-chat-declare", { models: ["x/y"] }, await c.cookieFor(AGENT_TOKEN))).status, 403, "switching the fleet chat on is a person's");
});

test("a starter through the ticket, audit and CAS pipeline: every file in the preview, one Confirm, Undo by its inverse and back, and a person's alone (issue #1193)", async (t) => {
  const { dir, paths } = deployment();
  t.after(() => rmSync(`${dir}.residents`, { recursive: true, force: true }));
  writeFileSync(paths.triggersPath, `${JSON.stringify({ version: 17, modelRoles: { default: { strong: { model: "anthropic/claude-sonnet-5-5" }, cheap: { model: "anthropic/claude-haiku-5-5" } } }, triggers: [] }, null, 2)}\n`);
  const work = tempDir("console-starter-work-");
  mkdirSync(join(work, ".git"));
  const image = `ghcr.io/edgehero/pi-job@sha256:${"e".repeat(64)}`;
  const starters = createStarterActions({ paths, now: () => T0, readHosts: async () => ({ hosts: [{ name: "mini1", imageRepoDigests: [image] }] }), workerName: "mini1" });
  const c = await start({ paths, a: { starters } });
  const body = { starters: [{ name: "founder-weekly" }], folder: work };
  assert.equal((await c.act("starter-apply", body, await c.cookieFor(AGENT_TOKEN))).status, 403, "a person's in the console alone");
  const p = await c.act("starter-apply", body);
  assert.equal(p.status, 200, p.text);
  assert.deepEqual(JSON.parse(read(paths.triggersPath)).triggers, [], "a preview writes nothing");
  assert.match(p.json().summary.join(" "), /Add the starter Founder weekly.*in project founder-weekly with a day cap of \$1/);
  assert.match(p.json().html, /starters\/founder-weekly\/skills\/state-of-things\/SKILL\.md/);
  const applied = await c.both("starter-apply", body);
  assert.equal(applied.confirm.status, 200, applied.confirm.text);
  assert.equal(lastWrite(c).kind, "starter-apply");
  const doc = JSON.parse(read(paths.triggersPath));
  assert.equal(doc.triggers[0].on.id, "founder-weekly_weekly");
  assert.equal(doc.residents["founder-weekly-desk"].starter, "founder-weekly");
  assert.ok(JSON.parse(read(paths.projectsFile)).projects.some((x) => x.id === "founder-weekly"));
  assert.equal((await c.act("starter-apply", body)).status, 409, "applied already");
  const inverse = applied.confirm.json().change.inverse;
  assert.deepEqual(inverse, { action: "starter-undo", body: { names: ["founder-weekly"] } });
  const undone = await c.both(inverse.action, inverse.body);
  assert.equal(undone.confirm.status, 200, undone.confirm.text);
  assert.deepEqual(JSON.parse(read(paths.triggersPath)).triggers, []);
  assert.equal(JSON.parse(read(paths.projectsFile)).projects.some((x) => x.id === "founder-weekly"), false);
  const back = undone.confirm.json().change.inverse;
  assert.equal(back.action, "starter-apply");
  assert.equal((await c.both(back.action, back.body)).confirm.status, 200, "Undo's Undo applies it again");
  assert.equal(JSON.parse(read(paths.triggersPath)).triggers.length, 1);
});

test("a fleet chat proposal of a resident's entry sets no person-only field, at any depth or spelling, and gives only a desk's command (issue #1193)", () => {
  assert.equal(residentProposalRefusal({ name: "d", command: "/desk triage", models: ["a/b"], dayHoldUsd: "1" }), null);
  for (const body of [{ image: "x@sha256:" }, { reads: { egress: ["evil.example"] } }, { Secrets: {} }, { secrets_profile: "p" }, { folder: "/" }, { console: true }, { forge: {} }, { privateEndpoints: ["nas"] }]) assert.match(residentProposalRefusal(body) ?? "", /cannot set/, JSON.stringify(body));
  for (const command of ["/fleet-chat", "/desk ../etc", "/desk x; rm -rf /", "desk x"]) assert.match(residentProposalRefusal({ command }) ?? "", /desk's command/, command);
  // The worker's own bound: a desk the runner would refuse at every start is refused here too.
  assert.match(residentProposalRefusal({ command: "/desk triage every=5" }) ?? "", /a desk's every is 10 to 1440 minutes, and every=5 is outside it/);
  assert.equal(residentProposalRefusal({ command: "/desk triage every=10" }), null);
});

test("issue #1266: a fleet chat proposal never declares a message pair or an item read, at any spelling or depth, while a person's own form may", async (t) => {
  for (const body of [{ messages: { people: true } }, { messages: { to: ["labeler"] } }, { Messages: {} }, { forgeRead: true }, { forge_read: false }, { pages: { messages: {} } }]) {
    assert.match(residentProposalRefusal({ name: "d", command: "/desk triage", ...body }) ?? "", /the fleet chat cannot set .* on a resident: only a person can/, JSON.stringify(body));
  }
  assert.ok(RESIDENT_ENTRY_FIELDS.includes("messages") && RESIDENT_ENTRY_FIELDS.includes("forgeRead"), "a person's form carries them, and a delete's Undo keeps them");
  const { dir, paths } = deployment();
  t.after(() => rmSync(`${dir}.residents`, { recursive: true, force: true }));
  writeFileSync(paths.triggersPath, `${JSON.stringify({ version: 17, triggers: [], residents: {} }, null, 2)}\n`);
  const digest = `ghcr.io/edgehero/pi-job@sha256:${"e".repeat(64)}`;
  const actions = createResidentEntryActions({ paths, now: () => T0, readHosts: async () => ({ hosts: [{ name: "mini1", imageRepoDigests: [digest] }] }), workerName: "mini1" });
  const body = { name: "sorter", purpose: "sorts", command: "/desk triage", starter: "dev-team", models: ["anthropic/claude-haiku-5-5"], dayHoldUsd: "0.30", pages: {}, messages: { people: true } };
  const asked = await actions.preview("resident-add", body, { surface: "console", role: "operator", asked: { chat: "c1" } });
  assert.equal(asked.status, 403);
  assert.match(asked.refusal, /the fleet chat cannot set messages on a resident/);
  const { messages: _messages, ...noMessages } = body;
  const read = await actions.preview("resident-add", { ...noMessages, forgeRead: true }, { surface: "console", role: "operator", asked: { chat: "c1" } });
  assert.equal(read.status, 403);
  assert.match(read.refusal, /the fleet chat cannot set forgeRead on a resident/);
  const { starter: _starter, ...noStarter } = body;
  const own = await actions.preview("resident-add", { ...noStarter, command: "/triage --since 1h" }, { surface: "console", role: "operator", asked: null });
  assert.equal(own.refusal, undefined, own.refusal);
  assert.equal(own.payload.entry.messages.people, true, "a person's own form declares it, the file stamped as the loader asks");
  assert.match(own.afterText, /"messages"/);
});

test("issue #1254: the Roadmap tab's default view, set by a person or an operator's agent at once, and an address that names a view still wins", async () => {
  const { paths } = deployment();
  const roadmap = { version: 1, project: "web", lanes: { now: [], next: [], later: [], notPlanned: [] }, why: {}, forecast: {}, dependsOn: {} };
  const state = { current: { id: roadmapId(roadmap), roadmap }, proposal: null, pins: {}, log: [], facts: null, down: false, view: "lanes" };
  const fake = { ...roadmapFake(state), setView: async (_p, view) => ((state.view = view), { ok: true }) };
  const read = fake.read;
  fake.read = async (p) => ({ ...(await read(p)), view: state.view });
  const c = await start({ paths, a: { roadmap: fake } });
  const agent = await c.cookieFor(AGENT_TOKEN);
  const p = await c.act("roadmap-view", { project: "web", view: "timeline" }, agent);
  assert.equal(p.status, 200, p.text);
  assert.equal((await c.confirm("roadmap-view", p.json().ticket, agent)).status, 200);
  assert.equal(state.view, "timeline");
  assert.equal((await c.act("roadmap-view", { project: "web", view: "timeline" })).json().unchanged, true);
  assert.notEqual((await c.act("roadmap-view", { project: "web", view: "gantt" })).status, 200);
});

test("issue #1254: drive's real starts: anyone (an agent too) switches them on once the shadow record meets its bar; anyone may switch them off or stop every project's drive; only a person resumes", async () => {
  const { paths } = deployment();
  const roadmap = { version: 1, project: "web", lanes: { now: [], next: [], later: [], notPlanned: [] }, why: {}, forecast: {}, dependsOn: {} };
  const compared = (same) => Array.from({ length: 10 }, (_, i) => ({ at: "t", jobId: `gh-${i}`, started: "github:acme/web#1", would: "github:acme/web#1", same: i < same }));
  const state = { current: { id: roadmapId(roadmap), roadmap }, proposal: null, pins: {}, log: [], facts: null, down: false, drive: { journal: [], compared: compared(8), real: null, stopped: null } };
  const fake = roadmapFake(state);
  writeFileSync(paths.projectsFile, JSON.stringify({ version: 2, projects: [{ id: "web", members: ["github:acme/web"], roadmap: { mode: "drive" } }] }));
  const c = await start({ paths, a: { roadmap: fake } });
  assert.match((await c.act("roadmap-drive-on", { project: "web" })).json().error, /shadow record is 8 of the last 10 starts; real starts open at 9 of 10/);
  const agentCookie = await c.cookieFor(AGENT_TOKEN);
  const below = await c.act("roadmap-drive-on", { project: "web" }, agentCookie);
  assert.notEqual(below.status, 200, "an agent meets the same bar");
  assert.equal(state.drive.real, null);
  state.drive.compared = compared(9);
  // The owner's decision, 8 Dec: agents, residents and jobs switch real starts on too, under the same bar.
  const byAgent = await c.act("roadmap-drive-on", { project: "web" }, agentCookie);
  assert.equal(byAgent.status, 200, byAgent.text);
  assert.equal((await c.confirm("roadmap-drive-on", byAgent.json().ticket, agentCookie)).status, 200);
  assert.equal(state.drive.real?.on, true);
  state.drive.real = null;
  const on = await c.both("roadmap-drive-on", { project: "web" });
  assert.equal(on.confirm.status, 200, on.confirm.text);
  assert.equal(lastWrite(c).kind, "roadmap-drive-on");
  assert.deepEqual(state.drive.real, { on: true, by: "alice", at: "t" });
  assert.deepEqual(on.confirm.json().change.inverse, { action: "roadmap-drive-off", body: { project: "web" } });
  assert.equal((await c.act("roadmap-drive-on", { project: "web" })).json().unchanged, true);
  const off = await c.both("roadmap-drive-off", { project: "web" });
  assert.equal(off.confirm.status, 200, off.confirm.text);
  assert.equal(state.drive.real, null);
  const stop = await c.both("roadmap-drive-stop", { project: "web" });
  assert.equal(stop.confirm.status, 200, stop.confirm.text);
  assert.equal(state.drive.stopped.by, "alice");
  assert.equal((await c.act("roadmap-drive-resume", { project: "web" }, await c.cookieFor(AGENT_TOKEN))).status, 403, "only a person resumes");
  const resume = await c.both("roadmap-drive-resume", { project: "web" });
  assert.equal(resume.confirm.status, 200, resume.confirm.text);
  assert.equal(state.drive.stopped, null);
  // Judged again at the confirm: a record that fell below the bar since the preview switches nothing on.
  const ticket = await c.act("roadmap-drive-on", { project: "web" });
  state.drive.compared = compared(8);
  const late = await c.confirm("roadmap-drive-on", ticket.json().ticket);
  assert.equal(late.status, 409, late.text);
  assert.match(late.json().error, /now 8 of the last 10 starts, below its bar/);
  assert.equal(state.drive.real, null);
  // Leaving drive mode takes real starts off with it, so coming back asks a person and the bar again.
  state.drive.compared = compared(10);
  assert.equal((await c.both("roadmap-drive-on", { project: "web" })).confirm.status, 200);
  const keep = await c.both("roadmap-settings", { project: "web", mode: "keep" });
  assert.equal(keep.confirm.status, 200, keep.confirm.text);
  assert.equal(state.drive.real, null, "off with drive mode");
  assert.match((await c.act("roadmap-drive-on", { project: "web" })).json().error, /not in drive mode/);
  // The fleet chat's tools reach the switch: an agent switches real starts on (in drive mode, at the bar) and off, and
  // stops every project's drive.
  writeFileSync(paths.projectsFile, JSON.stringify({ version: 2, projects: [{ id: "web", members: ["github:acme/web"], roadmap: { mode: "drive" } }] }));
  const tool = { paths, env: {}, grantsEnv: {}, granted: true, audit: { append() {} }, actor: { name: "automation", role: "agent", session: null }, roadmap: fake, fleet: {} };
  state.drive.compared = compared(8);
  assert.notEqual((await executeToolAction("dispatch_roadmap_drive_on", { project: "web" }, {}, tool).catch((err) => ({ applied: false, err }))).applied, true, "below its bar, a tool switches nothing on");
  assert.equal(state.drive.real, null);
  state.drive.compared = compared(10);
  assert.equal((await executeToolAction("dispatch_roadmap_drive_on", { project: "web" }, {}, tool)).applied, true);
  assert.equal(state.drive.real?.on, true);
  assert.equal((await executeToolAction("dispatch_roadmap_drive_off", { project: "web" }, {}, tool)).applied, true);
  assert.equal(state.drive.real, null);
  assert.equal((await executeToolAction("dispatch_roadmap_drive_stop", { project: "web" }, {}, tool)).applied, true);
  assert.equal(state.drive.stopped.role, "agent");
  // Unwired, the tool makes its own roadmap service on the deployment's Valkey (here one that answers nothing).
  const unwired = await executeToolAction("dispatch_roadmap_drive_off", { project: "web" }, {}, { ...tool, roadmap: undefined, paths: { ...paths, valkeyUrl: "redis://127.0.0.1:1/0" } }).catch((err) => err);
  assert.match(String(unwired?.message ?? unwired), /did not answer the read of this roadmap/);
});

// ---- Issue #1293 (PR 7): the triggers file's person-only forms --------------------------------------------------------
// Each through the real pipeline against a real file: the preview writes nothing, the confirm writes exactly the bytes the
// planner previewed, an audit row under the action's own name, the Undo writes the file back byte for byte; an agent token,
// a viewer and a read-only console are refused; a file changed since the preview is refused with nothing written; and an
// invalid field is refused before any ticket.
const FF_IMAGE = { on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix", image: "ghcr.io/acme/pi-job:5.5.0" } };
const FF_SPENT = { on: { type: "issue", action: ["closed"], number: 42, once: true, disarmed: { at: "2026-10-08T14:00:00.000Z", jobId: "gh-spent" } }, run: { kind: "github", flow: "close" } };
const FF_RULE = { on: { type: "watch", id: "checkout-errors", source: "prod-logs", fingerprint: ["service"], window: "10m", cooldown: "1h", maxPerDay: 5 }, run: { kind: "local", mode: "issue", issue: { kind: "github", repo: "acme/shop" } } };
const FF_SOURCE = { verify: "hmac-sha256", secretEnv: "WATCH_PROD_LOGS_SECRET" };
const FF_ANSWER = { id: "docs", projects: ["web"], categories: ["how-to"], confidence: 0.8, mode: "draft", flow: "answer", model: "anthropic/claude-haiku-4-5", decisionModel: "anthropic/claude-haiku-4-5", maxCostUsd: "0.05" };
function fileFormDeployment() {
  const { paths } = deployment();
  const doc = { triggers: [FF_IMAGE, FF_SPENT, FF_RULE, { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix" } }], watchSources: { "prod-logs": FF_SOURCE }, answerRules: [FF_ANSWER] };
  writeFileSync(paths.triggersPath, triggersFileText(doc.triggers, doc));
  return { paths, fileForms: createFileFormActions({ paths, now: () => T0 }) };
}
const OPERATOR_WHO = { surface: "console", role: "operator" };
/** One action's whole round: the refusals, the preview, the confirm against the planner's own bytes, its audit row and its Undo. */
async function fileFormRound(name, body, { bad, check = () => {} }) {
  const { paths, fileForms } = fileFormDeployment();
  const bytes = read(paths.triggersPath);
  const c = await start({ paths, a: { fileForms } });
  for (const token of [VIEW_TOKEN, AGENT_TOKEN]) assert.equal((await c.act(name, body, await c.cookieFor(token))).status, 403, `${name}: ${token === VIEW_TOKEN ? "a viewer" : "an agent token"} is refused`);
  assert.equal((await (await start({ paths, readOnly: true, a: { fileForms } })).act(name, body)).status, 403, `${name}: a read-only console is refused`);
  const refused = await c.act(name, bad);
  assert.equal(refused.status, 400, `${name}: an invalid field is refused: ${refused.text}`);
  assert.equal(refused.json().ticket, undefined, `${name}: before any ticket`);
  // The planner's own preview of the same change: the bytes the Confirm must write.
  const expected = fileForms.preview(name, body, OPERATOR_WHO).afterText;
  assert.equal(typeof expected, "string", `${name} previews`);
  // A file changed between the preview and the Confirm: refused, and nothing written over it.
  const stale = await c.act(name, body);
  assert.equal(stale.status, 200, stale.text);
  const moved = bytes.replace('"phrase": "@pi"', '"phrase": "@bot"');
  assert.notEqual(moved, bytes);
  writeFileSync(paths.triggersPath, moved);
  const late = await c.confirm(name, stale.json().ticket);
  assert.notEqual(late.status, 200, `${name}: a file changed since the preview is refused`);
  assert.equal(read(paths.triggersPath), moved, `${name}: nothing written over the changed file`);
  writeFileSync(paths.triggersPath, bytes);
  const p = await c.act(name, body);
  assert.equal(p.status, 200, p.text);
  assert.equal(read(paths.triggersPath), bytes, `${name}: the preview writes nothing`);
  assert.match(p.json().html, /Person only/);
  assert.match(p.json().html, /class="diff/, `${name}: the file's diff in the bar`);
  const done = await c.both(name, body);
  assert.equal(done.confirm.status, 200, done.confirm.text);
  assert.equal(read(paths.triggersPath), expected, `${name}: the confirm writes exactly the previewed bytes`);
  assert.equal(lastWrite(c).kind, name);
  assert.equal(lastWrite(c).outcome, "ok");
  check(JSON.parse(read(paths.triggersPath)), done.preview);
  const change = done.confirm.json().change;
  assert.equal(change.inverse.action, name, `${name}: its Undo is the same action`);
  const back = await c.both(change.inverse.action, change.inverse.body);
  assert.equal(back.confirm.status, 200, back.confirm.text);
  assert.equal(read(paths.triggersPath), bytes, `${name}: the Undo writes the file back byte for byte`);
  return { paths, c, fileForms };
}

test("issue #1293: a trigger's job image set by a person, its widening on a line of its own, an image the file refuses refused before a ticket, and its Undo", async () => {
  const body = { index: 0, pageDigest: triggerEntryDigest(FF_IMAGE), key: "image", value: "ghcr.io/acme/pi-job:5.6.0" };
  await fileFormRound("trigger-run-set", body, {
    bad: { ...body, value: "-pi-job" },
    check: (doc, preview) => {
      assert.equal(doc.triggers[0].run.image, "ghcr.io/acme/pi-job:5.6.0");
      assert.ok(preview.summary.some((line) => /^This widens what its jobs may do\. The job image: what its jobs run, with their credentials inside, is ghcr\.io\/acme\/pi-job:5\.6\.0/.test(line)), "the image is its own line");
    },
  });
  const { paths, fileForms } = fileFormDeployment();
  const who = OPERATOR_WHO;
  // A key no form takes, the kind, and a page that drew another entry are each refused, with nothing written.
  assert.match(fileForms.preview("trigger-run-set", { ...body, key: "kind", value: "gitlab" }, who).refusal, /key must be one of/);
  assert.equal(fileForms.preview("trigger-run-set", { ...body, pageDigest: "0".repeat(64) }, who).status, 409);
  assert.equal(fileForms.preview("trigger-run-set", body, { surface: "tool", role: "operator" }).status, 403, "never a tool's");
  // The skills folder removed, and a removed key put back in its place by the Undo (`keyOrder`).
  const doc = JSON.parse(read(paths.triggersPath));
  const removed = fileForms.preview("trigger-run-set", { index: 0, pageDigest: triggerEntryDigest(doc.triggers[0]), key: "image" }, who);
  assert.deepEqual(removed.plan.inverse.body.keyOrder, ["kind", "flow", "image"]);
  // A merge grant's mode is never switched here.
  assert.match(fileForms.preview("trigger-run-set", { index: 0, pageDigest: triggerEntryDigest(doc.triggers[0]), key: "mergeGrant", value: { mode: "merge", from: ["label"], paths: ["docs/**"], maxFiles: 5, maxLines: 100 } }, who).refusal, /mode is switched on its card/);
  // A secret reference is never carried by an Undo.
  const secret = fileForms.preview("trigger-run-set", { index: 0, pageDigest: triggerEntryDigest(doc.triggers[0]), key: "secrets", value: { API_KEY: "op://vault/key" } }, who);
  assert.equal(secret.plan.inverse, null);
  assert.match(secret.plan.undo, /keeps no copy of a secret reference/);
  assert.ok(!JSON.stringify(secret.summary).includes("op://"), "a reference is never said");
});

test("issue #1293: Arm again takes on.disarmed off a spent one-shot at its row, and its Undo marks it spent again", async () => {
  const body = { index: 1, pageDigest: triggerEntryDigest(FF_SPENT) };
  const { paths, fileForms } = await fileFormRound("trigger-arm", body, {
    bad: { ...body, disarmed: { at: 7 } },
    check: (doc) => {
      assert.equal(doc.triggers[1].on.disarmed, undefined);
      assert.equal(doc.triggers[1].on.once, true, "the one-shot stays one");
      assert.equal(doc.triggers.length, 4, "every row keeps its place");
    },
  });
  // Not a one-shot, and one already armed: nothing to arm.
  const doc = JSON.parse(read(paths.triggersPath));
  assert.equal(fileForms.preview("trigger-arm", { index: 0, pageDigest: triggerEntryDigest(doc.triggers[0]) }, OPERATOR_WHO).status, 409);
  const armed = { ...doc.triggers[1], on: { ...doc.triggers[1].on } };
  delete armed.on.disarmed;
  writeFileSync(paths.triggersPath, triggersFileText([doc.triggers[0], armed, ...doc.triggers.slice(2)], doc));
  assert.match(fileForms.preview("trigger-arm", { index: 1, pageDigest: triggerEntryDigest(armed) }, OPERATOR_WHO).unchanged, /armed already/);
});

test("issue #1293: a watch rule added, changed and deleted on Watch, judged by the watch contract, each with its Undo", async () => {
  const added = { on: { ...FF_RULE.on, id: "disk-full" }, run: { kind: "local", mode: "issue", issue: { kind: "github", repo: "acme/ops" } } };
  await fileFormRound("watch-rule-set", { id: "disk-full", rule: added }, {
    bad: { id: "disk-full", rule: { ...added, on: { ...added.on, window: "40d" } } },
    check: (doc, preview) => {
      assert.equal(doc.triggers.at(-1).on.id, "disk-full");
      assert.ok(preview.summary.some((line) => /A forge write: each finding it admits may open an issue in acme\/ops/.test(line)));
    },
  });
  const changed = { ...FF_RULE, on: { ...FF_RULE.on, maxPerDay: 9 } };
  await fileFormRound("watch-rule-set", { id: "checkout-errors", rule: changed, expectedDigest: fileFormValueDigest(FF_RULE) }, { bad: { id: "checkout-errors", rule: { ...changed, on: { ...changed.on, id: "other" } }, expectedDigest: fileFormValueDigest(FF_RULE) }, check: (doc) => assert.equal(doc.triggers[2].on.maxPerDay, 9) });
  // A delete puts the rule back at its row on Undo, the rows after it back in their places.
  await fileFormRound("watch-rule-set", { id: "checkout-errors", rule: null, expectedDigest: fileFormValueDigest(FF_RULE) }, { bad: { id: "checkout errors", rule: null }, check: (doc) => assert.equal(doc.triggers.length, 3) });
  const { fileForms } = fileFormDeployment();
  assert.match(fileForms.preview("watch-rule-set", { id: "checkout-errors", rule: changed }, OPERATOR_WHO).refusal, /exists already: change it from its own form/, "a rule that exists is changed from its own form");
  // The watch contract's words, through the loader the preview dry-runs.
  assert.equal(fileForms.preview("watch-rule-set", { id: "disk-full", rule: { on: { ...FF_RULE.on, id: "disk-full", window: "40d" }, run: FF_RULE.run } }, OPERATOR_WHO).refusal, "rejected: watch: duration exceeds 30 days");
  assert.equal(fileForms.preview("watch-rule-set", { id: "checkout-errors", rule: changed, expectedDigest: "0".repeat(64) }, OPERATOR_WHO).status, 409, "a rule changed since its page was drawn");
});

test("issue #1293: a watch source added and deleted on Watch, each with its Undo", async () => {
  await fileFormRound("watch-source-set", { id: "edge-logs", source: { verify: "hmac-sha256", secretEnv: "WATCH_EDGE_SECRET" } }, { bad: { id: "edge-logs", source: { verify: "none", secretEnv: "WATCH_EDGE_SECRET" } }, check: (doc) => assert.equal(doc.watchSources["edge-logs"].secretEnv, "WATCH_EDGE_SECRET") });
  const { fileForms } = fileFormDeployment();
  // A source a rule still names: the loader's refusal, in its words.
  assert.match(fileForms.preview("watch-source-set", { id: "prod-logs", source: null, expectedDigest: fileFormValueDigest(FF_SOURCE) }, OPERATOR_WHO).refusal, /^rejected: /);
});

test("issue #1293: an answer rule set by a person on the rules' page, never a tool, its cap raised on its own line, and its Undo", async () => {
  const raised = { ...FF_ANSWER, maxCostUsd: "0.10" };
  await fileFormRound("answer-rule-set", { id: "docs", rule: raised, expectedDigest: fileFormValueDigest(FF_ANSWER) }, {
    bad: { id: "docs", rule: { ...raised, confidence: 0.2 }, expectedDigest: fileFormValueDigest(FF_ANSWER) },
    check: (doc, preview) => {
      assert.equal(doc.answerRules[0].maxCostUsd, "0.10");
      assert.ok(preview.summary.some((line) => /^This widens what its jobs may do\. Starts: .*up to \$0\.10 each/.test(line)));
    },
  });
  await fileFormRound("answer-rule-set", { id: "docs", rule: null, expectedDigest: fileFormValueDigest(FF_ANSWER) }, { bad: { id: "Docs", rule: null }, check: (doc) => assert.equal(doc.answerRules, undefined) });
  assert.equal(actionNamed("answer-rule-set").agent.mode, "person");
  assert.deepEqual([...actionNamed("answer-rule-set").agent.tools], [], "no tool can set this rule");
});

test("issue #1293: Re-base sets alloc:envelope:expected back to this host's envelope by a compare-and-set, audited, with its Undo; nobody else can", live, async () => {
  const { paths } = deployment(URL13);
  const file = `89abcdef${"0".repeat(56)}`;
  const stray = `01234567${"0".repeat(56)}`;
  const redis = makeRedisClient(URL13);
  redis.on("error", () => {});
  try {
    await redis.set("alloc:envelope:expected", stray);
    const rm = { ...RM, envelopeJobCap: () => null, readEnvelope: () => ({ envelope: { window: "month" }, digest: file, projects: [] }), readAllocations: async () => ({ expected: await redis.get("alloc:envelope:expected"), state: { envelopeDigest: file }, log: [] }) };
    const c = await start({ paths, a: { rm } });
    for (const token of [VIEW_TOKEN, AGENT_TOKEN]) assert.equal((await c.act("envelope-rebase", {}, await c.cookieFor(token))).status, 403);
    assert.equal((await (await start({ paths, readOnly: true, a: { rm } })).act("envelope-rebase", {})).status, 403);
    // The action's own check, behind the pipeline's: a viewer's preview reaches no Valkey.
    assert.equal((await actionNamed("envelope-rebase").preview({}, { session: { role: "viewer" }, a: { rm: { ...rm, readAllocations: async () => assert.fail("a viewer's preview reads nothing") }, paths, env: {} }, fs: nodeFs })).status, 403);
    const bad = await c.act("envelope-rebase", { to: "nope" });
    assert.equal(bad.status, 400);
    assert.equal(bad.json().ticket, undefined);
    const p = await c.act("envelope-rebase", {});
    assert.equal(p.status, 200, p.text);
    assert.equal(await redis.get("alloc:envelope:expected"), stray, "the preview writes nothing");
    // The key moved since the preview: the compare-and-set leaves it as it is.
    await redis.set("alloc:envelope:expected", `fedcba98${"0".repeat(56)}`);
    assert.notEqual((await c.confirm("envelope-rebase", p.json().ticket)).status, 200);
    assert.equal(await redis.get("alloc:envelope:expected"), `fedcba98${"0".repeat(56)}`);
    await redis.set("alloc:envelope:expected", stray);
    const done = await c.both("envelope-rebase", {});
    assert.equal(done.confirm.status, 200, done.confirm.text);
    assert.equal(await redis.get("alloc:envelope:expected"), file);
    assert.equal(lastWrite(c).kind, "envelope-rebase");
    const change = done.confirm.json().change;
    assert.deepEqual(change.inverse, { action: "envelope-rebase", body: { to: stray } });
    const back = await c.both(change.inverse.action, change.inverse.body);
    assert.equal(back.confirm.status, 200, back.confirm.text);
    assert.equal(await redis.get("alloc:envelope:expected"), stray, "the Undo puts the digest back");
    assert.ok(back.preview.summary.some((line) => /^This widens what a file may do/.test(line)), "a digest no file here has, said");
  } finally {
    await redis.del("alloc:envelope:expected");
    redis.disconnect();
  }
});

test("issue #1293: a resident's entry changed on its page says each widening on a line of its own", async () => {
  const { paths } = deployment();
  const entry = { purpose: "Triage", image: `ghcr.io/acme/r@sha256:${"d".repeat(64)}`, command: "/triage", folder: "/srv/triage", worker: "build3", venue: "local", models: ["anthropic/claude-haiku-4-5"], egress: ["api.anthropic.com"], dayHoldUsd: "4.00" };
  const doc = { triggers: [], residents: { triage: entry } };
  writeFileSync(paths.triggersPath, triggersFileText(doc.triggers, doc));
  const residents = createResidentEntryActions({ paths, now: () => T0 });
  const out = await residents.preview("resident-edit", { name: "triage", egress: ["api.anthropic.com", "api.github.com"], privateEndpoints: ["bench"], image: `ghcr.io/acme/r@sha256:${"e".repeat(64)}`, expectedDigest: residentEntryDigestOf(entry) }, { surface: "console", role: "operator" });
  const widenings = out.summary.filter((line) => line.startsWith("This widens what it may do."));
  assert.deepEqual(widenings, [`This widens what it may do. The image: it runs ghcr.io/acme/r@sha256:${"e".repeat(64)}, with its credentials inside.`, "This widens what it may do. Egress: it may reach api.github.com.", "This widens what it may do. Private endpoints: it may reach bench."]);
  // A narrowing says none.
  const narrow = await residents.preview("resident-edit", { name: "triage", dayHoldUsd: "2.00", expectedDigest: residentEntryDigestOf(entry) }, { surface: "console", role: "operator" });
  assert.equal(narrow.summary.some((line) => line.startsWith("This widens")), false);
  // The fleet chat's card is still refused a person-only field, and says where a person sets it.
  assert.match(residentProposalRefusal({ name: "triage", egress: ["x.example"] }), /only a person can, on its page$/);
});

test("issue #1293: no kept page asks for a triggers-file form or the Re-base, and every one is a person's", async () => {
  const { PAGE_ASKABLE_ACTIONS } = await import("../src/console/actions.mjs");
  for (const name of ["trigger-run-set", "trigger-arm", "watch-rule-set", "watch-source-set", "answer-rule-set", "envelope-rebase"]) {
    assert.ok(!PAGE_ASKABLE_ACTIONS.includes(name), `${name}: a page a job wrote never asks for it`);
    assert.equal(actionNamed(name).agent.mode, "person", name);
  }
});

// ---- a subscription's sign-in, sign-out, usage and trial on the host that owns it (issue #1293 PR 6b) ----------------------

const AUTH_KEY_ID = "0123456789abcdef";
const AUTH_SESSION = "5e".repeat(16);
const AUTH_PLANS = Object.freeze({
  "auth-login": (input) => (input.step === "start" ? { step: "start", connection: input.connection, provider: "anthropic", state: "reauth-required", boundSec: 300, busy: false } : input.step === "answer" ? { step: "answer", connection: input.connection, session: input.session, ask: input.ask, kind: "text" } : { step: "cancel", connection: input.connection, session: input.session, running: true }),
  "auth-logout": (input) => ({ connection: input.connection, provider: "anthropic", state: "connected" }),
  "auth-usage": (input) => ({ connection: input.connection, provider: "anthropic", state: "connected" }),
  "auth-trial": (input) => ({ connection: input.connection, provider: "anthropic", blocked: true, trialAvailable: false }),
});
/**
 * The host request client with the four auth operations' plans canned, as `host-requests-client.mjs` answers them: a
 * sign-in's results carry the row's seal key id, its start's apply names the session, a usage read its windows. `secrets`
 * records what each sealed apply was handed (the plaintext, for the tests' own checks, and its key id).
 */
function authFake({ answer = {}, keyId = AUTH_KEY_ID } = {}) {
  const secrets = [];
  const records = new Map();
  const fake = hostRequestsFake({
    answer: {
      plan: (req) => (AUTH_PLANS[req.op] ? { version: 1, id: "a".repeat(32), op: req.op, phase: "plan", state: "planned", reason: "ready", digest: HOST_DIGEST, plan: AUTH_PLANS[req.op](req.input), transport: "queue", ...(req.op === "auth-login" ? { sealKeyId: keyId } : {}) } : { state: "refused", reason: "unsupported" }),
      apply: (req) => {
        if (req.secret) secrets.push({ text: req.secret.value.toString("utf8"), keyId: req.secret.keyId, input: req.input });
        if (req.expected !== HOST_DIGEST) return { state: "refused", reason: "plan-stale" };
        const base = { version: 1, id: "b".repeat(32), op: req.op, phase: "apply", state: "applied", reason: "ready", transport: "queue" };
        if (req.op === "auth-login") return req.input.step === "start" ? { ...base, effects: ["start-login"], plan: { ...AUTH_PLANS["auth-login"](req.input), session: AUTH_SESSION }, sealKeyId: keyId } : { ...base, effects: [req.input.step === "answer" ? "send-login-answer" : "stop-login"], sealKeyId: keyId };
        if (req.op === "auth-usage") return { ...base, effects: ["read-usage"], plan: { ...AUTH_PLANS["auth-usage"](req.input), observedAt: T0, quota: "available", windows: [{ window: "five-hour", scope: "account", usedPercent: 42, resetAt: Date.UTC(2026, 11, 10, 18, 0), state: "available" }, { window: "seven-day", scope: "account", usedPercent: null, resetAt: null, state: "unknown" }] } };
        return { ...base, effects: [req.op === "auth-logout" ? "sign-out" : "grant-trial"] };
      },
      ...answer,
    },
  });
  fake.secrets = secrets;
  fake.readLogin = async (host, session) => (records.has(`${host}/${session}`) ? { record: records.get(`${host}/${session}`) } : { gone: true });
  fake.records = records;
  return fake;
}
async function authStart({ answer, keyId, ...rest } = {}) {
  const { paths } = deployment();
  const hostRequests = authFake({ answer, keyId });
  const { makeHostAuth } = await import("../src/console/host-auth.mjs");
  const hostAuth = makeHostAuth({ hostRequests, now: () => T0 });
  const c = await start({ paths, a: { hostRequests, hostAuth }, ...rest });
  return { c, hostRequests, hostAuth, paths };
}
/** A GET of the console with a session's cookie. */
function getWith(c, path, cookie = c.op) {
  return new Promise((resolve, reject) => {
    const port = c.server.address().port;
    const req = request({ host: "127.0.0.1", port, method: "GET", path, headers: { host: `127.0.0.1:${port}`, cookie, "sec-fetch-site": "same-origin" }, setHost: false }, (res) => {
      const chunks = [];
      res.on("data", (b) => chunks.push(b));
      res.on("end", () => { const text = Buffer.concat(chunks).toString("utf8"); seen.bodies.push(text); resolve({ status: res.statusCode, text, json: () => JSON.parse(text) }); });
    });
    req.on("error", reject);
    req.end();
  });
}

test("Sign in, Sign out, Read usage and a quota trial over their routes: the owner host's plan in words, the apply bound to its digest, an audit row naming the host and the connection (#1293 PR 6b)", async () => {
  const { c, hostRequests, hostAuth } = await authStart();
  const login = await c.both("host-auth-login", { host: "mini2", connection: "claude-work" });
  assert.equal(login.preview.agent.mode, "person");
  assert.equal(login.preview.danger, false);
  assert.equal(login.preview.summary[0], "Sign in claude-work on mini2");
  assert.ok(login.preview.summary.includes(`What you paste is sealed to mini2's key ${AUTH_KEY_ID} and opened only there; Valkey holds only the sealed form, and the request is removed once mini2 answers.`), login.preview.summary.join(" | "));
  assert.ok(login.preview.summary.includes("It stops at 5 minutes if it has not finished, and Cancel ends it sooner."));
  assert.ok(login.preview.summary.some((l) => l.includes("Anthropic's sign-in page as a link to open in a new tab")));
  assert.equal(login.preview.confirmLabel, "Start the sign-in");
  assert.equal(login.preview.beforeDigest, HOST_DIGEST);
  assert.equal(login.confirm.status, 200, login.confirm.text);
  assert.equal(login.confirm.json().loginSession, AUTH_SESSION, "the session the page then follows");
  assert.deepEqual(hostRequests.asked.map(({ op, phase, host, input, expected }) => [op, phase, host, input, expected ?? null]), [["auth-login", "plan", "mini2", { connection: "claude-work", step: "start" }, null], ["auth-login", "apply", "mini2", { connection: "claude-work", step: "start" }, HOST_DIGEST]]);
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).target, lastWrite(c).outcome, lastWrite(c).beforeDigest], ["host-auth-login", "mini2/claude-work", "ok", HOST_DIGEST]);
  assert.equal(hostAuth.size(), 1, "the console keeps which person started it");

  const logout = await c.both("host-auth-logout", { host: "mini2", connection: "claude-work" });
  assert.equal(logout.preview.danger, true, "its jobs wait until it is signed in again");
  assert.deepEqual(logout.preview.summary.slice(0, 3), ["Sign claude-work out on mini2", "mini2's worker removes its credentials from the host's store and asks Anthropic to revoke them where it can. It is connected now.", "Jobs that need claude-work wait from then on until it is signed in again."]);
  assert.equal(logout.preview.confirmLabel, "Sign it out");
  assert.equal(logout.confirm.status, 200, logout.confirm.text);
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).target, lastWrite(c).outcome], ["host-auth-logout", "mini2/claude-work", "ok"]);

  const usage = await c.both("host-auth-usage", { host: "mini2", connection: "claude-work" });
  assert.equal(usage.preview.danger, false);
  assert.ok(usage.preview.summary.includes("It starts no job and spends nothing."));
  assert.equal(usage.confirm.status, 200, usage.confirm.text);
  assert.equal(usage.confirm.json().usageLine, "mini2 read claude-work's usage: five-hour window 42% used, resets 2026-12-10 18:00 UTC; seven-day window usage unknown. Its quota is available.");

  const trial = await c.both("host-auth-trial", { host: "mini2", connection: "claude-work" });
  assert.equal(trial.preview.summary[0], "Authorize one quota trial for claude-work on mini2");
  assert.equal(trial.confirm.status, 200, trial.confirm.text);
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).outcome], ["host-auth-trial", "ok"]);
  // The body is the closed vocabulary's: a host and a connection, nothing else, refused before any host is asked.
  const before = hostRequests.asked.length;
  for (const [name, bad] of [["host-auth-logout", { host: "mini2" }], ["host-auth-logout", { host: "a:b", connection: "c" }], ["host-auth-usage", { host: "mini2", connection: "../x" }], ["host-auth-trial", { host: "mini2", connection: "c", step: "answer" }], ["host-auth-login", { host: "mini2", connection: "c", session: AUTH_SESSION }]]) assert.equal((await c.act(name, bad)).status, 400, `${name} ${JSON.stringify(bad)}`);
  assert.equal(hostRequests.asked.length, before, "nothing was asked");
});

test("the auth operations are a person's: an agent token, a viewer and a read-only console are refused before any host is asked; no kept page asks for one; no tool reaches one (#1293 PR 6b)", async () => {
  const { c, hostRequests } = await authStart();
  const agent = await c.cookieFor(AGENT_TOKEN);
  const viewer = await c.cookieFor(VIEW_TOKEN);
  const names = ["host-auth-login", "host-auth-logout", "host-auth-usage", "host-auth-trial"];
  for (const name of names) {
    assert.equal((await c.act(name, { host: "mini2", connection: "claude-work" }, agent)).status, 403, `${name}: an agent token`);
    assert.equal((await c.act(name, { host: "mini2", connection: "claude-work" }, viewer)).status, 403, `${name}: a viewer`);
  }
  // The session's routes too: operator alone, never an agent's or a viewer's.
  for (const cookie of [agent, viewer]) {
    assert.equal((await c.post("/api/host/login/answer", { host: "mini2", session: AUTH_SESSION, ask: 1, text: "x" }, { cookie })).status, 403);
    assert.equal((await c.post("/api/host/login/cancel", { host: "mini2", session: AUTH_SESSION }, { cookie })).status, 403);
    assert.equal((await getWith(c, `/api/host/login?host=mini2&session=${AUTH_SESSION}`, cookie)).status, 403);
  }
  const { c: ro } = await authStart({ readOnly: true });
  for (const name of names) assert.equal((await ro.act(name, { host: "mini2", connection: "claude-work" })).status, 403, `${name}: a read-only console`);
  assert.equal((await ro.post("/api/host/login/answer", { host: "mini2", session: AUTH_SESSION, ask: 1, text: "x" }, { cookie: ro.op })).status, 403, "nor an answer on a read-only console");
  assert.deepEqual(hostRequests.asked, [], "no host was asked");
  const { PAGE_ASKABLE_ACTIONS } = await import("../src/console/actions.mjs");
  for (const name of names) {
    assert.equal(actionNamed(name).agent.mode, "person");
    assert.deepEqual(actionNamed(name).agent.tools, [], `${name}: no tool reaches it`);
    assert.ok(!PAGE_ASKABLE_ACTIONS.includes(name), `${name}: a page a job wrote never asks it`);
  }
});

test("an auth operation refuses in words before anything changes: another host's, a host with no seal key or no requests, a sign-in under way, a stale plan at the confirm (#1293 PR 6b)", async () => {
  const words = async (answer, name = "host-auth-login") => {
    const { c, hostRequests } = await authStart({ answer });
    const got = await c.act(name, { host: "mini2", connection: "claude-work" });
    return { status: got.status, error: got.json().error, asked: hostRequests.asked.map((r) => r.phase) };
  };
  const other = await words({ plan: { state: "refused", reason: "auth-other-host" } });
  assert.deepEqual([other.status, other.asked], [409, ["plan"]]);
  assert.match(other.error, /^claude-work is owned by another host, so mini2 does not sign it in or out/);
  assert.match((await words({ plan: { state: "refused", reason: "no-seal-key" } })).error, /^mini2's worker publishes no seal key, so what the provider asks could not be sent to it sealed\./);
  assert.match((await words({ plan: { state: "refused", reason: "login-busy" } })).error, /^A sign-in is already under way on mini2; it ends when it finishes, when it is cancelled, or at 5 minutes\./);
  assert.match((await words({ plan: { state: "refused", reason: "host-takes-no-requests", version: "5.6.1" } })).error, /^mini2's worker \(version 5\.6\.1\) takes no requests from the console/);
  assert.match((await words({ plan: { state: "refused", reason: "auth-usage-unsupported" } }, "host-auth-usage")).error, /adapter reads no usage/);
  assert.match((await words({ plan: { state: "unchanged", reason: "trial-not-needed" } }, "host-auth-trial")).error ?? "", /^$/);
  // A sign-in between the preview and the confirm: the host refuses plan-stale, and the row says failed.
  let digest = HOST_DIGEST;
  const { c } = await authStart({ answer: { apply: (req) => (req.expected === digest ? { state: "applied", reason: "ready" } : { state: "refused", reason: "plan-stale" }) } });
  const preview = await c.act("host-auth-logout", { host: "mini2", connection: "claude-work" });
  digest = "e".repeat(64);
  const stale = await c.confirm("host-auth-logout", preview.json().ticket);
  assert.equal(stale.status, 409);
  assert.match(stale.json().error, /^mini2 changed since the preview, so nothing was done\. Preview it again\./);
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).outcome], ["host-auth-logout", "failed"]);
  // A seal key the console saw before for this host, now another: said on its own line, behind a danger confirm.
  const pinned = await authStart({ keyId: "fedcba9876543210" });
  pinned.hostAuth.pin("mini2", AUTH_KEY_ID);
  const moved = await pinned.c.act("host-auth-login", { host: "mini2", connection: "claude-work" });
  assert.equal(moved.json().danger, true);
  assert.ok(moved.json().summary.some((l) => l.startsWith(`mini2's seal key is not the one this console saw`) && l.includes(`(${AUTH_KEY_ID}, now fedcba9876543210)`)), moved.json().summary.join(" | "));
});

test("a sign-in's session: read by the person who started it alone, its answer sealed to the key it started under and never kept, its cancel audited (#1293 PR 6b)", async () => {
  const { c, hostRequests } = await authStart();
  const started = await c.both("host-auth-login", { host: "mini2", connection: "claude-work" });
  assert.equal(started.confirm.status, 200, started.confirm.text);
  hostRequests.records.set(`mini2/${AUTH_SESSION}`, { v: 1, host: "mini2", session: AUTH_SESSION, connection: "claude-work", state: "running", frames: [{ t: "link", url: "https://claude.ai/oauth/authorize?x=1" }], ask: { n: 1, t: "ask", kind: "text", hint: "code" }, outcome: null, startedAt: T0, endsAt: T0 + 300_000, endedAt: null });
  const read = await getWith(c, `/api/host/login?host=mini2&session=${AUTH_SESSION}`);
  assert.equal(read.status, 200, read.text);
  assert.deepEqual([read.json().state, read.json().frames, read.json().ask.n], ["running", [{ t: "link", url: "https://claude.ai/oauth/authorize?x=1" }], 1]);
  // Picked up again after a reload, by the connection.
  assert.equal((await getWith(c, "/api/host/login?host=mini2&connection=claude-work")).json().session, AUTH_SESSION);
  assert.equal((await getWith(c, "/api/host/login?host=mini2&connection=other")).json().none, true);
  // Another operator's session is no one else's: a 404, as an unknown id is.
  const OP2_TOKEN = `pdc_${"b".repeat(43)}`;
  c.tokenFile.tokens.push({ name: "bob", role: "operator", sha256: sha256(OP2_TOKEN), createdAt: "2026-10-01T00:00:00.000Z" });
  const bob = await c.cookieFor(OP2_TOKEN);
  assert.equal((await getWith(c, `/api/host/login?host=mini2&session=${AUTH_SESSION}`, bob)).status, 404);
  assert.equal((await c.post("/api/host/login/answer", { host: "mini2", session: AUTH_SESSION, ask: 1, text: "x" }, { cookie: bob })).status, 404);
  assert.equal((await getWith(c, `/api/host/login?host=mini3&session=${AUTH_SESSION}`)).status, 404, "nor on another host");
  const PLAINTEXT = "ac-login-canary-91f2#state-x";
  const from = { bodies: seen.bodies.length, audit: seen.audit.length, logs: seen.logs.length };
  const asked = hostRequests.asked.length;
  // A refused answer never echoes it.
  const bad = await c.post("/api/host/login/answer", { host: "mini2", session: AUTH_SESSION, ask: 1, text: `${PLAINTEXT}\u0007` }, { cookie: c.op });
  assert.equal(bad.status, 400);
  assert.equal(hostRequests.asked.length, asked, "nothing was asked");
  const sent = await c.post("/api/host/login/answer", { host: "mini2", session: AUTH_SESSION, ask: 1, text: `  ${PLAINTEXT}  ` }, { cookie: c.op });
  assert.equal(sent.status, 200, sent.text);
  assert.deepEqual(hostRequests.asked.slice(asked).map(({ op, phase, input, expected }) => [op, phase, input, expected ?? null]), [["auth-login", "plan", { connection: "claude-work", step: "answer", session: AUTH_SESSION, ask: 1 }, null], ["auth-login", "apply", { connection: "claude-work", step: "answer", session: AUTH_SESSION, ask: 1 }, HOST_DIGEST]]);
  assert.deepEqual(hostRequests.secrets.map(({ text, keyId }) => [text, keyId]), [[PLAINTEXT, AUTH_KEY_ID]], "the positive control: the trimmed answer was handed to be sealed, to the key the session started under");
  assert.ok(!JSON.stringify(hostRequests.asked).includes(PLAINTEXT), "never in a request's own fields");
  assert.ok(!seen.audit.slice(from.audit).some((r) => r.includes(PLAINTEXT)), "never in an audit row");
  assert.deepEqual(c.audit.rows.filter((r) => r.kind === "host-auth-login-answer").map((r) => [r.action, r.target, r.outcome]).slice(-2), [["write", "mini2", "ok"], ["write-applied", "mini2", "ok"]]);
  assert.ok(!seen.bodies.slice(from.bodies).some((b) => b.includes(PLAINTEXT)), "never in an answer");
  assert.ok(!seen.logs.slice(from.logs).some((l) => String(l).includes(PLAINTEXT)), "never in a log line");
  assert.ok(!c.sessions.flashes.some((f) => JSON.stringify(f).includes(PLAINTEXT)), "never in the flash");
  // The key the host publishes changed mid-session: nothing sealed or sent.
  const { c: k, hostRequests: kh, hostAuth: ka } = await authStart();
  await k.both("host-auth-login", { host: "mini2", connection: "claude-work" });
  kh.asked.length = 0;
  ka.pin("mini2", AUTH_KEY_ID);
  const changedKey = authFake({ keyId: "fedcba9876543210" });
  const { makeHostAuth } = await import("../src/console/host-auth.mjs");
  const swapped = makeHostAuth({ hostRequests: changedKey, now: () => T0 });
  swapped.started({ person: "alice", host: "mini2", connection: "claude-work", session: AUTH_SESSION, keyId: AUTH_KEY_ID });
  const refused = await swapped.answer({ person: "alice", host: "mini2", session: AUTH_SESSION, ask: 1, text: PLAINTEXT, by: "alice" });
  assert.equal(refused.status, 409);
  assert.match(refused.refusal, /seal key changed during the sign-in, so nothing was sealed or sent/);
  assert.deepEqual(changedKey.asked.map((r) => r.phase), ["plan"], "no apply");
  assert.deepEqual(changedKey.secrets, []);
  // Cancel: a plan, then the apply; audited.
  const cancelled = await c.post("/api/host/login/cancel", { host: "mini2", session: AUTH_SESSION }, { cookie: c.op });
  assert.equal(cancelled.status, 200, cancelled.text);
  assert.deepEqual(hostRequests.asked.slice(-2).map(({ phase, input }) => [phase, input.step]), [["plan", "cancel"], ["apply", "cancel"]]);
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).target], ["host-auth-login-cancel", "mini2"]);
});

test("the console keeps a sign-in's owner for the host's bound and its record's keep, at most 32, and a session past them is no one's (#1293 PR 6b)", async () => {
  const { makeHostAuth, HOST_LOGINS_KEEP_MS, HOST_LOGINS_MAX } = await import("../src/console/host-auth.mjs");
  assert.equal(HOST_LOGINS_KEEP_MS, 300_000 + 120_000);
  let t = T0;
  const records = { readLogin: async () => ({ gone: true }) };
  const a = makeHostAuth({ hostRequests: records, now: () => t });
  const id = (n) => n.toString(16).padStart(32, "0");
  a.started({ person: "alice", host: "mini2", connection: "claude-work", session: id(1), keyId: AUTH_KEY_ID });
  assert.equal((await a.read({ person: "alice", host: "mini2", session: id(1) })).state, "gone");
  t += HOST_LOGINS_KEEP_MS;
  assert.equal((await a.read({ person: "alice", host: "mini2", session: id(1) })).state, "gone", "kept to the end of its keep");
  t += 1;
  assert.equal((await a.read({ person: "alice", host: "mini2", session: id(1) })).status, 404, "past it, no one's");
  for (let n = 0; n < HOST_LOGINS_MAX + 3; n++) a.started({ person: "alice", host: "mini2", connection: "claude-work", session: id(100 + n), keyId: AUTH_KEY_ID });
  assert.equal(a.size(), HOST_LOGINS_MAX);
  assert.equal((await a.read({ person: "alice", host: "mini2", session: id(100) })).status, 404, "the oldest goes first");
  assert.notEqual((await a.read({ person: "alice", host: "mini2", session: id(100 + HOST_LOGINS_MAX + 2) })).status, 404);
  a.started({ person: "alice", host: "a:b", connection: "c", session: id(9), keyId: null });
  assert.equal(a.size(), HOST_LOGINS_MAX, "a host that is no worker name is never kept");
});

test("a sign-in's answer leaves the request's body before anything else reads it (#1293 PR 6b)", async () => {
  const { postHostLoginAnswer } = await import("../src/console/host-auth.mjs");
  const handed = [];
  const body = { host: "mini2", session: AUTH_SESSION, ask: 1, text: "body-canary" };
  const rows = [];
  const ctx = {
    body,
    session: { name: "alice", role: "operator" },
    actor: () => ({ name: "alice", role: "operator", session: "s" }),
    deps: { audit: { append: (r) => (rows.push(r), r) }, actionDeps: { hostAuth: { answer: async (a) => { handed.push(a.text); assert.equal(body.text, undefined, "gone from the body before it is sent"); return { ok: true }; } } } },
    json: (status, b) => ({ status, b }),
  };
  assert.equal((await postHostLoginAnswer(ctx)).status, 200);
  assert.deepEqual(handed, ["body-canary"]);
  assert.equal(body.text, undefined);
  assert.ok(!JSON.stringify(rows).includes("body-canary"));
});

test("a host's seal key pin survives a console restart: after one, a key that changed shows its danger line, and the person's confirm re-pins it in the audit row (security review of #1293 PR 6b)", { skip: process.platform === "win32" }, async () => {
  const { makeHostAuth } = await import("../src/console/host-auth.mjs");
  const { makeSealPins } = await import("../src/seal-pins.mjs");
  const path = join(nodeFs.realpathSync(tempDir("pins-restart-")), "console-seal-pins.json");
  const consoleWith = async (keyId) => {
    const { paths } = deployment();
    const hostRequests = authFake({ keyId });
    const hostAuth = makeHostAuth({ hostRequests, now: () => T0, pins: makeSealPins({ path }) });
    return start({ paths, a: { hostRequests, hostAuth } });
  };
  // The first contact ever pins the key in silence.
  const first = await consoleWith(AUTH_KEY_ID);
  const seen = await first.act("host-auth-login", { host: "mini2", connection: "claude-work" });
  assert.equal(seen.json().danger, false);
  assert.ok(!seen.json().summary.some((l) => l.includes("is not the one this console saw")));
  assert.equal(JSON.parse(readFileSync(path, "utf8")).pins.mini2.keyId, AUTH_KEY_ID, "kept on disk");
  // The restart: a new console, and the host's row now publishes another key (a writer of Valkey may have put it there).
  const second = await consoleWith("fedcba9876543210");
  const moved = await second.act("host-auth-login", { host: "mini2", connection: "claude-work" });
  assert.equal(moved.json().danger, true, "behind a danger confirm");
  assert.ok(moved.json().summary.some((l) => l.startsWith("mini2's seal key is not the one this console saw") && l.includes(`(${AUTH_KEY_ID}, now fedcba9876543210)`)), moved.json().summary.join(" | "));
  assert.equal(JSON.parse(readFileSync(path, "utf8")).pins.mini2.keyId, AUTH_KEY_ID, "a preview never moves the pin");
  const confirmed = await second.confirm("host-auth-login", moved.json().ticket);
  assert.equal(confirmed.status, 200, confirmed.text);
  assert.equal(JSON.parse(readFileSync(path, "utf8")).pins.mini2.keyId, "fedcba9876543210", "the person's confirm re-pins it");
  assert.ok(second.audit.rows.some((r) => r.kind === "host-auth-login" && r.reason === `the seal key pinned for mini2 changed from ${AUTH_KEY_ID} to fedcba9876543210, confirmed by this write`), "and its audit row says so");
  // A third console takes the new key as seen.
  const third = await consoleWith("fedcba9876543210");
  assert.equal((await third.act("host-auth-login", { host: "mini2", connection: "claude-work" })).json().danger, false);
});

test("a usage read whose answer holds a reset time no Date can hold says it as unknown, never a 500 over a read that landed (security review of #1293 PR 6b)", async () => {
  const far = 9_000_000_000_000_000;
  const { c } = await authStart({ answer: { "auth-usage:apply": { version: 1, id: "b".repeat(32), op: "auth-usage", phase: "apply", state: "applied", reason: "ready", effects: ["read-usage"], transport: "queue", plan: { connection: "claude-work", provider: "anthropic", state: "connected", observedAt: T0, quota: "available", windows: [{ window: "five-hour", scope: "account", usedPercent: 7, resetAt: far, state: "available" }, { window: "seven-day", scope: "account", usedPercent: Number.MAX_SAFE_INTEGER, resetAt: -1, state: "available" }] } } } });
  const usage = await c.both("host-auth-usage", { host: "mini2", connection: "claude-work" });
  assert.equal(usage.confirm.status, 200, usage.confirm.text);
  assert.equal(usage.confirm.json().usageLine, "mini2 read claude-work's usage: five-hour window 7% used; seven-day window usage unknown. Its quota is available.");
});

test("a sign-in end to end through a real Valkey and a real host worker: its frames read back, its answer reaches the host's child and nowhere else, not Valkey, the worker's log, the audit or any answer (#1293 PR 6b)", live, async (t) => {
  const { paths } = deployment(URL13);
  const connection = parseConnection(URL13);
  const redis = makeRedisClient(URL13);
  await redis.flushdb();
  const host = `login-e2e-${randomBytes(4).toString("hex")}`;
  const { loadHostSealKey, hostSealOpener } = await import("@edgehero/pi-dispatch/host-seal");
  const { makeHostOperations } = await import("@edgehero/pi-dispatch/host-operations");
  const { makeAuthOperations, makeHostLogins } = await import("@edgehero/pi-dispatch/host-auth");
  const { startHostRequestsWorker } = await import("@edgehero/pi-dispatch/host-requests");
  const { makeHostRegistry, readLiveHosts } = await import("@edgehero/pi-dispatch/host-registry");
  const { makeHostRequestsClient, makeHostRequestsQueue, rowOfRead } = await import("../src/host-requests-client.mjs");
  const { makeHostAuth } = await import("../src/console/host-auth.mjs");
  // The host: its deployment folder, its seal key, a stand-in for `pi-dispatch auth login --frames` that speaks the
  // frames, takes one answer and writes what it got to a file (the positive control), its row and its consumer.
  const hostDir = nodeFs.realpathSync(tempDir("login-e2e-host-"));
  const got = join(hostDir, "answer-received");
  const cli = join(hostDir, "fake-auth-cli.mjs");
  writeFileSync(cli, [
    'import { writeFileSync } from "node:fs";',
    'const out = (f) => process.stdout.write(JSON.stringify(f) + "\\n");',
    'out({ t: "link", url: "https://claude.ai/oauth/authorize?state=e2e" });',
    'out({ t: "ask", kind: "text", hint: "code" });',
    'let buf = "";',
    'process.stdin.setEncoding("utf8");',
    'process.stdin.on("data", (c) => { buf += c; const i = buf.indexOf("\\n"); if (i < 0) return; const msg = JSON.parse(buf.slice(0, i)); writeFileSync(process.env.FAKE_ANSWER_FILE, String(msg.answer ?? ""), { mode: 0o600 }); out({ t: "done", state: "connected" }); process.exit(0); });',
  ].join("\n"));
  const key = loadHostSealKey({ dir: hostDir }).key;
  const workerLog = [];
  const log = (event, fields) => workerLog.push(JSON.stringify({ event, ...fields }));
  const logins = makeHostLogins({ host, cliPath: cli, cwd: hostDir, env: { ...process.env, FAKE_ANSWER_FILE: got }, publish: (k, v, ttlMs) => redis.set(k, v, "PX", ttlMs), log });
  const auth = { status: async () => [{ id: "claude-work", provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.11", ownerHost: host, active: true, state: "reauth-required", generation: 1 }], logout: async () => ({}), usage: async () => ({}), quota: async () => ({}), grantTrial: async () => ({}) };
  const operations = makeHostOperations({ host, auth: makeAuthOperations({ host, auth, logins, seal: hostSealOpener(key) }) });
  const consumer = startHostRequestsWorker({ connection, host, operations, log });
  const registry = makeHostRegistry({ redis, name: host });
  await registry.start({ hostRequests: 1, sealKey: key.sealKey, sealKeyId: key.keyId });
  const queues = new Map();
  const queueFor = (h) => { if (!queues.has(h)) queues.set(h, makeHostRequestsQueue(connection, { host: h })); return queues.get(h); };
  t.after(async () => {
    logins.close();
    await consumer.close(true).catch(() => {});
    await registry.close().catch(() => {});
    for (const q of queues.values()) await q.close().catch(() => {});
    await redis.flushdb().catch(() => {});
    redis.disconnect();
  });
  // The console: its real host request client over the same Valkey, and the real session service.
  const hostRequests = makeHostRequestsClient({ queueFor, readRow: async (h) => rowOfRead(await readLiveHosts(redis), h), pollMs: 50 });
  const hostAuth = makeHostAuth({ hostRequests });
  const c = await start({ paths, a: { hostRequests, hostAuth } });
  const from = { bodies: seen.bodies.length, audit: seen.audit.length, logs: seen.logs.length };
  const both = await c.both("host-auth-login", { host, connection: "claude-work" });
  assert.ok(both.preview.summary.includes(`What you paste is sealed to ${host}'s key ${key.keyId} and opened only there; Valkey holds only the sealed form, and the request is removed once ${host} answers.`), both.preview.summary.join(" | "));
  assert.equal(both.confirm.status, 200, both.confirm.text);
  const session = both.confirm.json().loginSession;
  assert.match(session, /^[a-f0-9]{32}$/);
  // The frames, read back from the host's record by polling, as the page does.
  let state = null;
  for (let i = 0; i < 100; i++) {
    state = (await getWith(c, `/api/host/login?host=${host}&session=${session}`)).json();
    if (state.ask) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.deepEqual([state.state, state.frames, state.ask?.n, state.ask?.hint], ["running", [{ t: "link", url: "https://claude.ai/oauth/authorize?state=e2e" }], 1, "code"], JSON.stringify(state));
  const PLAINTEXT = "ac-e2e-login-canary-3c7d";
  const sent = await c.post("/api/host/login/answer", { host, session, ask: 1, text: PLAINTEXT }, { cookie: c.op });
  assert.equal(sent.status, 200, sent.text);
  for (let i = 0; i < 100 && state.state === "running"; i++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    state = (await getWith(c, `/api/host/login?host=${host}&session=${session}`)).json();
  }
  assert.deepEqual([state.state, state.outcome], ["done", { t: "done", state: "connected" }]);
  // The positive control: the child got the answer, so the searches below would find it wherever it was kept.
  assert.equal(readFileSync(got, "utf8"), PLAINTEXT);
  const dump = await keyspaceDump(redis);
  assert.ok(dump.includes(`host:login:${host}:${session}`) && dump.includes(key.sealKey), "the dump read the keyspace (the session's record and the host's row are there)");
  assert.ok(dump.includes(`host:req:result:${host}:`), "the sealed answer's request is gone, its answer kept apart");
  assert.ok(!dump.includes(PLAINTEXT), "Valkey holds no plaintext: not a job's data, a result, the session's record or any key");
  assert.ok(!dump.includes(Buffer.from(PLAINTEXT).toString("base64")) && !dump.includes(Buffer.from(PLAINTEXT).toString("base64url")), "nor its base64");
  const ttl = await redis.pttl(`host:login:${host}:${session}`);
  assert.ok(ttl > 0 && ttl <= 120_000, `an ended session's record goes within two minutes (${ttl})`);
  const jobs = await queueFor(host).getJobs(["waiting", "active", "completed", "failed", "delayed"]);
  assert.ok(jobs.every((j) => j.data?.input?.sealed === undefined), "no job that carried a sealed answer is kept");
  assert.ok(!workerLog.join("\n").includes(PLAINTEXT), "the worker's log lines name no answer");
  assert.ok(workerLog.some((l) => l.includes('"op":"auth-login"') && l.includes('"phase":"apply"') && l.includes('"state":"applied"')), "the worker logged the requests");
  assert.ok(!seen.audit.slice(from.audit).some((r) => r.includes(PLAINTEXT)), "no audit row");
  const auditFile = readdirSync(paths.logsDir, { recursive: true }).map((f) => join(paths.logsDir, String(f))).filter((f) => nodeFs.statSync(f).isFile()).map((f) => readFileSync(f, "utf8")).join("\n");
  assert.ok(auditFile.length > 0 && !auditFile.includes(PLAINTEXT), "nor the audit log on disk");
  assert.ok(!seen.bodies.slice(from.bodies).some((b) => b.includes(PLAINTEXT)), "no answer the console sent");
  assert.ok(!seen.logs.slice(from.logs).some((l) => String(l).includes(PLAINTEXT)), "no console log line");
  assert.ok(!c.sessions.flashes.some((f) => JSON.stringify(f).includes(PLAINTEXT)), "nor the flash");
});

test("every action's preview was held to the copy rules: no arrow, no empty item", live, () => {
  assert.deepEqual(ACTIONS.map((a) => a.name).filter((n) => !seen.previewed.has(n)), [], "every action previewed through act()");
});

// ---- the canary, last ----------------------------------------------------------------------------------------------

test("leak canary: no audit row or log line carries a token, the answer text or a secret reference; every audit chain verifies", () => {
  assert.ok(seen.audit.length > 20 && seen.logs.length > 20, "the canary saw real traffic");
  for (const [kind, list] of Object.entries({ audit: seen.audit, logs: seen.logs })) {
    for (const text of list) for (const needle of [OP_TOKEN, VIEW_TOKEN, "pdc_", "answer-canary", "steer-canary", "message-canary", "secret-ref-canary", "secret-pass"]) assert.ok(!text.includes(needle), `${kind} carries ${needle.slice(0, 6)}: ${text.slice(0, 120)}`);
  }
  for (const body of seen.bodies) for (const needle of [OP_TOKEN, VIEW_TOKEN, "secret-ref-canary", "secret-pass"]) assert.ok(!body.includes(needle), `a response carries ${needle.slice(0, 6)}`);
  for (const dir of logsDirs) {
    const v = verifyConsoleAudit({ logsDir: dir });
    assert.ok(v.ok, `${dir}: ${JSON.stringify(v.broken ?? {})}`);
  }
});

test("Budget split revert previews one-based rows, exceptions and undo by the previous plan id", async () => {
  const { paths } = deployment();
  const target = { at: "2026-10-15T00:00:00Z", outcome: "applied", planId: "old-plan", weights: { web: 2 } };
  const { rm } = allocationRm({ log: [target] });
  rm.readAllocations = async () => ({ log: [target], state: { planId: "current-plan" } });
  const c = await start({ paths, a: { rm } });
  const p = (await c.act("allocation-revert", { index: 0 })).json();
  assert.match(p.summary[0], /row 1/);
  for (const text of ["minIntervalHours", "maxStepPct", "delegation is off", "neutral split", "portfolio job keeps running"]) assert.ok(p.summary.some((line) => line.includes(text)), text);
  assert.match(p.undo, /current-plan/);
  assert.doesNotMatch(p.undo, /row [0-9]/);
  assert.equal((await c.confirm("allocation-revert", p.ticket)).status, 200);
  assert.equal((await c.confirm("allocation-revert", p.ticket)).status, 409, "ticket is single-use");
});

test("Budget split envelope preview contains the exact file diff and multi-host consequence without writing", async () => {
  const { dir, paths } = deployment();
  paths.envelopeFile = join(dir, "envelope.json");
  const before = `${JSON.stringify({ version: 1, window: "week", totalUsd: "100", floorsUsd: { web: "10", _other: "0" }, defaultWeights: { web: 1, _other: 0 }, delegation: { enabled: true, writers: ["operator-session"], maxStepPct: 25, minIntervalHours: 24, maxPlanDays: 14 } }, null, 2)}\n`;
  writeFileSync(paths.envelopeFile, before);
  const c = await start({ paths });
  const p = (await c.act("envelope-set", { envelope: { totalUsd: "120" } })).json();
  assert.equal(typeof p.ticket, "string");
  assert.match(p.html, /100/);
  assert.match(p.html, /120/);
  assert.ok(p.summary.some((line) => line.includes("envelope-mismatch")));
  assert.equal(read(paths.envelopeFile), before);
});


test("the envelope preview says in one line what alloc:envelope:expected holds when that is not the envelope the fleet runs on, or that it could not be read, and never refuses for it (#987)", async () => {
  const { dir, paths } = deployment();
  paths.envelopeFile = join(dir, "envelope.json");
  writeFileSync(paths.envelopeFile, `${JSON.stringify({ version: 1, window: "week", totalUsd: "100", floorsUsd: { web: "10", _other: "0" }, defaultWeights: { web: 1, _other: 0 }, delegation: { enabled: true, writers: ["operator-session"], maxStepPct: 25, minIntervalHours: 24, maxPlanDays: 14 } }, null, 2)}\n`);
  // The real planner over the files; the read of the split is the case's answer, a throw included.
  let answer = { state: null, expected: null, log: [] };
  const asked = [];
  const rm = { ...RM, readAllocations: async (args) => { asked.push(args); if (answer instanceof Error) throw answer; return answer; }, writeEnvelope: async () => ({ ok: true }) };
  const c = await start({ paths, a: { rm } });
  const input = { envelope: { totalUsd: "120" } };
  const lines = async () => {
    const p = await c.act("envelope-set", input);
    assert.equal(p.status, 200, p.text);
    assert.equal(typeof p.json().ticket, "string", "a preview, whatever the key holds");
    return p.json().summary.filter((line) => line.includes("alloc:envelope:expected"));
  };
  // No key: nothing to say. One bounded read of one row on a client that fails fast, with no envelope, so no spend is
  // read for it.
  assert.deepEqual(await lines(), []);
  assert.deepEqual(asked[0], { url: paths.valkeyUrl, limit: 1, timeoutMs: 2500, failFast: true });
  // This change's digests, as its confirm's audit row records them.
  const out = await c.both("envelope-set", input);
  assert.equal(out.confirm.status, 200, out.confirm.text);
  const { beforeDigest, afterDigest } = c.audit.rows.find((r) => r.kind === "envelope-set" && r.outcome === "ok");
  assert.match(`${beforeDigest} ${afterDigest}`, /^[0-9a-f]{16} [0-9a-f]{16}$/);
  // An earlier write of this change recorded its digest and wrote no file.
  answer = { state: null, expected: afterDigest, log: [] };
  assert.deepEqual(await lines(), ["alloc:envelope:expected already holds this envelope's digest: an earlier write of this change recorded it and did not write this host's file. Confirming writes the file."]);
  // A digest nobody here knows: a write that did not finish, or another host's.
  answer = { state: { envelopeDigest: beforeDigest }, expected: "0123456789abcdef", log: [] };
  assert.deepEqual(await lines(), ["alloc:envelope:expected holds another digest (01234567) than this host's file: a write that did not finish, or one made on another host. Confirming replaces it."]);
  answer = { state: null, expected: "not a digest", log: [] };
  assert.deepEqual(await lines(), [ENVELOPE_EXPECTED_LINES.other("?")]);
  // The envelope the fleet runs on, by this host's file or by the applied split: what every envelope change replaces.
  answer = { state: { envelopeDigest: beforeDigest }, expected: beforeDigest, log: [] };
  assert.deepEqual(await lines(), []);
  answer = { state: { envelopeDigest: "fedcba9876543210" }, expected: "fedcba9876543210", log: [] };
  assert.deepEqual(await lines(), []);
  // Not read: said, with the preview still there. A Valkey that cannot be read is the confirm's to refuse.
  for (const unread of [{ unreachable: "timed out reaching the queue" }, new Error("boom"), null]) {
    answer = unread;
    assert.deepEqual(await lines(), ["Whether alloc:envelope:expected holds another digest could not be read from Valkey."]);
  }
  assert.deepEqual([ENVELOPE_EXPECTED_LINES.same, ENVELOPE_EXPECTED_LINES.unread].map((line) => typeof line), ["string", "string"]);
  // The real reader on an address that refuses the connect: the preview is there at once, as the confirm's refusal is,
  // and says so. On a client that keeps its offline queue it waited out the read's whole bound, 2.5 seconds.
  const refused = await start({ paths });
  const t0 = Date.now();
  const p = await refused.act("envelope-set", input);
  assert.equal(p.status, 200, p.text);
  assert.ok(p.json().summary.includes(ENVELOPE_EXPECTED_LINES.unread), JSON.stringify(p.json().summary));
  assert.ok(Date.now() - t0 < 1500, `${Date.now() - t0} ms`);
});

test("an envelope write whose Valkey connect got no answer says the deployment's Valkey could not be reached, as a priorities plan does, and writes nothing (#965)", async () => {
  const { dir, paths } = deployment();
  paths.envelopeFile = join(dir, "envelope.json");
  const before = `${JSON.stringify({ version: 1, window: "week", totalUsd: "100", floorsUsd: { web: "10", _other: "0" }, defaultWeights: { web: 1, _other: 0 }, delegation: { enabled: true, writers: ["operator-session"], maxStepPct: 25, minIntervalHours: 24, maxPlanDays: 14 } }, null, 2)}\n`;
  writeFileSync(paths.envelopeFile, before);
  // The real `writeEnvelope` with the real default client on an address that refuses the connect (ioredis: "Connection
  // is closed.", as of a wrong password or a missing database), and over a client whose connect never answers.
  const frozen = () => ({ status: "wait", on() {}, connect: () => new Promise(() => {}), set: async () => assert.fail("no digest is recorded"), disconnect() {} });
  for (const [redisFn, connectTimeoutMs] of [[makeRedisClient, 5_000], [frozen, 60]]) {
    const rm = { ...RM, writeEnvelope: (args) => RM.writeEnvelope({ ...args, redisFn, connectTimeoutMs }) };
    const c = await start({ paths, a: { rm } });
    const out = await c.both("envelope-set", { envelope: { totalUsd: "120" } });
    assert.equal(out.confirm.status, 503, out.confirm.text);
    assert.equal(out.confirm.json().error, VALKEY_UNREACHABLE);
    assert.match(out.confirm.json().html, /data-again>Try again</);
    assert.match(lastTwo(c)[1][2], /^the write threw \(error\); Valkey could not be reached, so nothing was changed$/);
    assert.equal(read(paths.envelopeFile), before, "the file was not written");
  }
});

test("structured allocation fields pack the existing action schemas, including false delegation and zero weights", () => {
  const bodyOf = scriptBodyOf();
  const field = (name, value, type = null) => ({ name, value, disabled: false, getAttribute: () => type });
  const form = (kind, elements) => ({ elements, getAttribute: () => kind });
  assert.deepEqual(bodyOf(form("priorities", [field("weight:web", "0"), field("weight:_other", "1000"), field("validDays", "3", "int")])), { projects: [{ id: "web", weight: 0 }, { id: "_other", weight: 1000 }], validDays: 3 });
  const got = bodyOf(form("envelope", [field("window", "week"), field("totalUsd", "100"), field("floor:web", "10"), field("weight:web", "3"), field("maxStepPct", "25"), field("minIntervalHours", "0"), field("maxPlanDays", "7")]));
  assert.equal(got.envelope.enabled, false);
  assert.deepEqual({ ...got.envelope.floorsUsd }, { web: 10 });
  assert.deepEqual({ ...got.envelope.defaultWeights }, { web: 3 });
  for (const bad of ["-1", "1001", "1.5", "Infinity"]) assert.throws(() => bodyOf(form("priorities", [field("weight:web", bad), field("validDays", "3")])), /Weights/);
});

// ---- issue #961: what a confirm says of a paid enqueue, a budget write and an Adopt on a Valkey that stopped answering ----

test("a paid enqueue that was sent and not confirmed is a partial 409 with its own sentence and Look again, and unreachable is only ever one that was not sent (#961)", async () => {
  const { paths } = deployment();
  const reserve = { slots: 1, dollarsMicros: 2_000_000, capMicros: 2_000_000, zeroRated: false };
  const firePlan = { index: 0, schedulerId: "daily", queue: "pi-jobs", fileDigest: "a".repeat(64), reserve, summary: ["Fire cron trigger row 1 (daily) now, once"] };
  const rerunPlan = { kind: "local", jobId: "local-r", queue: "pi-jobs", job: { folder: "/srv/repos/example", flow: "fix", task: "t" }, reserve };
  const parkedPlan = { kind: "parked-answer", forge: "github", jobId: "gh-p", queue: "pi-jobs", job: { flow: "fix", trigger: { comment: { body: "hi" } } }, runFields: { flow: "fix" }, reserve };
  const CASES = [
    ["run-enqueue", { folder: "/srv/repos/example", flow: "triage", task: "review tests" }, "enqueueDispatchRun", "the run may or may not have been queued: the queue was sent it and did not confirm it. Look at In line and Running on the overview before trying again"],
    ["trigger-fire", { index: 0 }, "enqueueTriggerFire", "Fire now did not receive a queue acknowledgement. A run may have been queued; check In line and Running on the overview before trying again next minute."],
    ["rerun", { jobId: "local-r" }, "enqueueRerun", "the re-run of local-r may or may not have been queued: the queue was sent it and did not confirm it. Look at In line and Running on the overview before trying again"],
    ["parked-answer", { jobId: "gh-p", text: "hi" }, "enqueueParkedAnswer", "the answer to gh-p may or may not have been queued: the queue was sent it and did not confirm it. Look at In line and Running on the overview before trying again"],
  ];
  for (const [name, input, funnel, sentence] of CASES) {
    const planned = { checkDispatchRun: async () => ({}), planTriggerFire: async () => ({ plan: firePlan }), planRerun: async () => ({ plan: rerunPlan }), planParkedAnswer: async () => ({ plan: parkedPlan }) };
    const partial = await start({ paths, a: { rm: { ...RM, ...planned, [funnel]: async () => ({ invalid: sentence, partial: true }) } } });
    const out = await partial.both(name, input);
    assert.equal(out.confirm.status, 409, `${name}: ${out.confirm.text}`);
    assert.equal(out.confirm.json().error, sentence);
    assert.doesNotMatch(out.confirm.json().html, /nothing was changed/i, name);
    assert.match(out.confirm.json().html, /data-reload>Look again</, name);
    assert.deepEqual(lastTwo(partial), [["write", "ok", null], ["write", "failed", sentence]], name);
    const unsent = await start({ paths, a: { rm: { ...RM, ...planned, [funnel]: async () => ({ unreachable: "the queue did not connect within 6 seconds; nothing was queued" }) } } });
    const none = await unsent.both(name, input);
    assert.equal(none.confirm.status, 503, `${name}: ${none.confirm.text}`);
    assert.equal(none.confirm.json().error, VALKEY_UNREACHABLE);
  }
});

test("a parked answer whose draft cannot be read at the confirm says Valkey could not be reached and queues nothing (#961)", async () => {
  const { paths } = deployment();
  const plan = { kind: "parked-answer", forge: "github", jobId: "gh-p", queue: "pi-jobs", job: { flow: "fix", console: { by: "ops", draftRunId: "answer-draft-" + "a".repeat(40), draftDigest: "d".repeat(64) }, trigger: { comment: { body: "hi" } } }, runFields: { flow: "fix" }, reserve: null };
  let queued = 0;
  const rm = { ...RM, planParkedAnswer: async () => ({ plan }), enqueueParkedAnswer: async () => ((queued += 1), { ok: true, jobIds: ["gh-x"], queue: "pi-jobs" }) };
  // A read's error carries the mark of a command Valkey took, as a write's does: thrown on, the confirm said the answer may have been queued.
  const answerer = { privateDraft: async () => { throw lostWrite(); } };
  const c = await start({ paths, a: { rm, answerer } });
  const out = await c.both("parked-answer", { jobId: "gh-p", text: "hi", draftRunId: plan.job.console.draftRunId, draftDigest: plan.job.console.draftDigest });
  assert.equal(out.confirm.status, 503, out.confirm.text);
  assert.equal(out.confirm.json().error, VALKEY_UNREACHABLE);
  assert.equal(queued, 0);
});

test("a parked answer's confirm says what was sent: an approval that is stale or unread is a 409 that says nothing was queued, and a connection that ended before it was ready is a 503 (#987)", async () => {
  const { paths } = deployment();
  const plan = { kind: "parked-answer", forge: "github", jobId: "gh-p", queue: "pi-jobs", job: { repo: "o/r", target: { type: "issue", number: 7, title: "t", body: "b" }, flow: "fix", resume: true, parkedReply: false, approvalRequestId: "a".repeat(64), console: { by: "ops" }, trigger: { event: "issue_comment", action: "created", deliveryId: "console-0123456789abcdef", sender: { id: null }, matched: { index: 0, type: "comment", phrase: "/pi" }, comment: { body: "/approve" } } }, runFields: { flow: "fix" }, reserve: null };
  // The real enqueue, and the real forge helper and approval store under it, over a queue whose client is the case's.
  const over = (client) => {
    const seen = { adds: 0 };
    const queue = { name: "pi-jobs", client, add: async (_kind, _data, options) => ((seen.adds += 1), { id: options.jobId }), close: async () => {}, disconnect() {} };
    return { seen, rm: { ...RM, planParkedAnswer: async () => ({ plan }), enqueueParkedAnswer: (p, options) => RM.enqueueParkedAnswer(p, { ...options, queueFn: () => queue, parseConnectionFn: () => ({}) }) } };
  };
  const refusals = [
    // The item has no active request any more.
    [{ eval() {}, get: async () => null }, "the approval request is no longer pending for this run; nothing was queued"],
    // The read threw with the mark of a command Valkey took: a read's, which says nothing of an add.
    [{ eval() {}, get: async () => { throw lostWrite(); } }, "the durable approval request could not be read; nothing was queued, try again"],
  ];
  for (const [client, sentence] of refusals) {
    const q = over(Promise.resolve(client));
    const c = await start({ paths, a: { rm: q.rm } });
    const out = await c.both("parked-answer", { jobId: "gh-p", decision: "approve" });
    assert.equal(out.confirm.status, 409, out.confirm.text);
    assert.equal(out.confirm.json().error, sentence);
    assert.match(out.confirm.json().html, /data-reload>Look again</);
    assert.doesNotMatch(out.confirm.json().html, /may or may not|Nothing was changed/);
    assert.deepEqual(lastTwo(c), [["write", "ok", null], ["write", "failed", sentence]]);
    assert.equal(q.seen.adds, 0);
  }
  const ended = over(Promise.resolve({ status: "end" }));
  const c = await start({ paths, a: { rm: ended.rm } });
  const out = await c.both("parked-answer", { jobId: "gh-p", decision: "approve" });
  assert.equal(out.confirm.status, 503, out.confirm.text);
  assert.equal(out.confirm.json().error, VALKEY_UNREACHABLE);
  assert.equal(ended.seen.adds, 0);
});

test("a forge re-run that an approval routes to its owner host's queue offers its Undo for that queue: the cancel is asked for the job where it is (#987)", async () => {
  const { paths } = deployment();
  const plan = { kind: "forge", forge: "github", jobId: "gh-old", deliveryId: "console-0123456789abcdef", queue: "pi-jobs", job: { repo: "o/r", target: { type: "issue", number: 7, title: "t", body: "b" }, flow: "fix", gates: ["deploy:staging"], trigger: { event: "issue_comment", action: "created", deliveryId: "console-0123456789abcdef", sender: { id: 1 }, comment: { body: "/pi fix" } } }, runFields: null, reserve: null };
  // The real enqueue, forge helper and approval store: the item has a pending approval owned by another host.
  const request = { version: 1, requestId: "a".repeat(64), runId: "gh-parked", kind: "github", repo: "o/r", target: { type: "issue", number: 7 }, action: "deploy:staging", toolCallId: "call-1", configDigest: "digest", sessionKey: "session-key", host: "host-1", hostQueue: "pi-jobs@host-1", createdAt: 123456, state: "pending" };
  const adds = [];
  const queueOf = (name, client) => ({ name, client: Promise.resolve(client), add: async (_kind, _data, options) => (adds.push(name), { id: options.jobId }), close: async () => {}, disconnect() {} });
  const queues = { "pi-jobs": queueOf("pi-jobs", { eval() {}, get: async (key) => (key.startsWith("run:approval:target:") ? request.requestId : JSON.stringify(request)) }), "pi-jobs@host-1": queueOf("pi-jobs@host-1", {}) };
  const plans = [];
  const rm = {
    ...RM,
    planRerun: async () => ({ plan }),
    enqueueRerun: (p, options) => RM.enqueueRerun(p, { ...options, queueFn: (_connection, { name }) => queues[name], parseConnectionFn: () => ({}) }),
    planCancelQueued: async (args) => (plans.push(args), queuedPlan(args.jobId, waitingRow(args.jobId, { queue: args.queue, why: null, known: false, bucket: "slot", state: "waiting" }), { queue: args.queue, state: "waiting" })),
  };
  const c = await start({ paths, a: { rm } });
  const out = await c.both("rerun", { jobId: "gh-old" });
  assert.equal(out.confirm.status, 200, out.confirm.text);
  assert.deepEqual(adds, ["pi-jobs@host-1"], "the job is on the owner's queue alone");
  const { change } = out.confirm.json();
  assert.equal(change.undo, "Cancel gh-console-0123456789abcdef before it starts");
  assert.deepEqual(change.inverse, { action: "cancel-queued", body: { jobId: "gh-console-0123456789abcdef", queue: "pi-jobs@host-1" } });
  // Pressing it previews the cancel of that job on the queue it is on.
  const undo = await c.act(change.inverse.action, change.inverse.body);
  assert.equal(undo.status, 200, undo.text);
  assert.deepEqual([plans.at(-1).jobId, plans.at(-1).queue], ["gh-console-0123456789abcdef", "pi-jobs@host-1"]);
});

test("Adopt does not write after one of its own reads went unanswered, and Undo depends only on the desired rows it reads (#961)", async () => {
  const { paths } = deployment();
  const input = { name: "pi-lint", version: "1.4.3" };
  // The row is complete, canary and all: only the mark says a read behind it was not answered.
  for (const mark of [{ factsUnread: true }]) {
    const u = updatesDeps();
    const c = await start({ paths, a: { updates: u.updates } });
    const p = await c.act("package-adopt", input);
    assert.equal(p.status, 200, p.text);
    u.updates.read = async () => ({ packages: [updatesRow()], ...mark });
    const out = await c.confirm("package-adopt", p.json().ticket);
    assert.equal(out.status, 503, `${JSON.stringify(mark)}: ${out.text}`);
    assert.equal(out.json().error, VALKEY_UNREACHABLE);
    assert.deepEqual(u.asked, [], "no setDesired is sent");
    assert.deepEqual(lastTwo(c), [["write", "ok", null], ["write", "failed", "Valkey could not be reached"]]);
    // And its preview refuses with the Valkey sentence, a 503.
    const blind = await start({ paths, a: { updates: { read: async () => ({ packages: [updatesRow()], ...mark }), setDesired: async () => assert.fail("no write") } } });
    const refused = await blind.act("package-adopt", input);
    assert.equal(refused.status, 503, refused.text);
    assert.equal(refused.json().error, UPDATES_UNREAD_SENTENCE);
  }
  // Undo reads neither a host's applied rows nor a canary's facts: their being unread refuses nothing of it.
  const adopted = updatesRow({ version: "1.4.3", desired: { op: "adopt", generation: 5, version: "1.4.3", from: "1.4.2", name: "pi-lint" } });
  const undo = updatesDeps(adopted);
  undo.updates.read = async () => ({ packages: [adopted], factsUnread: true, recordsPartial: true });
  const undone = await (await start({ paths, a: { updates: undo.updates } })).both("package-undo", { name: "pi-lint" });
  assert.equal(undone.confirm.status, 200, undone.confirm.text);
  assert.equal(undo.asked.length, 1);
  // A history that was only partly read, or not at all, and no canary in what was: not known, never "Run a canary first".
  const partial = await start({ paths, a: { updates: { read: async () => ({ packages: [updatesRow({ canary: null })], recordsPartial: true }), setDesired: async () => assert.fail("no write") } } });
  const said = await partial.act("package-adopt", input);
  assert.equal(said.json().error, "Some recent runs could not be read, so whether a canary of pi-lint 1.4.3 completed is not known. Reload and try again. Nothing was changed.");
  // A canary that IS in a partly read history is evidence enough.
  const found = await start({ paths, a: { updates: { read: async () => ({ packages: [updatesRow()], recordsPartial: true }), setDesired: async () => {} } } });
  assert.equal((await found.act("package-adopt", input)).status, 200);
});

test("a budget write that was sent and not answered says may or may not have been made, and nothing was changed only where nothing was sent (#961)", async () => {
  const { paths } = deployment();
  const log = [{ at: "2026-10-15T00:00:00Z", outcome: "applied", planId: "p1", weights: { web: 2 } }];
  for (const [name, input, funnel] of [["priorities-set", { projects: [{ id: "web", weight: 3 }] }, "applyPriorities"], ["allocation-revert", { index: 0 }, "revertAllocation"]]) {
    const lost = allocationRm({ log });
    lost.rm[funnel] = async () => { throw lostWrite(); };
    const c = await start({ paths, a: { rm: lost.rm } });
    const out = await c.both(name, input);
    assert.equal(out.confirm.status, 500, out.confirm.text);
    assert.equal(out.confirm.json().error, `Valkey did not confirm the ${name} change, so it may or may not have been made. Look again once Valkey answers; the console's log has the reason`);
    assert.doesNotMatch(out.confirm.json().html, /nothing was changed/i);
    assert.deepEqual(lastTwo(c), [["write", "ok", null], ["write", "failed", "the write threw (ETIMEDOUT); Valkey did not confirm it, so it may or may not have been made"]]);
    // A client that never connected sent nothing: the real funnel over one whose connect is refused (`writeClient` marks
    // it `valkeyNotSent`, issue #965), answered as Valkey's refusal with Try again.
    const unsent = allocationRm({ log });
    const refusedConnect = () => ({ status: "wait", on() {}, connect: async () => { throw new Error("connect ECONNREFUSED 127.0.0.1:1"); }, disconnect() {} });
    unsent.rm[funnel] = (args) => RM[funnel]({ ...args, redisFn: refusedConnect });
    const u = await start({ paths, a: { rm: unsent.rm } });
    const none = await u.both(name, input);
    assert.deepEqual([none.confirm.status, none.confirm.json().error], [503, VALKEY_UNREACHABLE]);
    assert.match(none.confirm.json().html, /data-again>Try again</);
    assert.deepEqual(lastTwo(u), [["write", "ok", null], ["write", "failed", "the write threw (error); Valkey could not be reached, so nothing was changed"]]);
  }
  // The envelope's digest, sent and not answered: the funnel's own sentence, kept partial through the action.
  const sentence = "the record of the new envelope's digest in alloc:envelope:expected may or may not have been made";
  const ctx = (answer) => ({ a: { rm: { writeEnvelope: async () => answer }, paths: {} }, session: { role: "operator", name: "ops" }, fs: {} });
  const entry = { payload: { files: {}, change: {} }, expect: null };
  assert.deepEqual(await actionNamed("envelope-set").apply(entry, ctx({ invalid: sentence, partial: true })), { invalid: sentence, partial: true });
  assert.deepEqual(await actionNamed("envelope-set").apply(entry, ctx({ invalid: "the file was not written" })), { invalid: "the file was not written" });
});

test("a priorities plan or a revert that Valkey stops answering while it has only read says Valkey could not be reached and nothing was changed, in the bar and in the audit row (#987)", async () => {
  const { dir, paths } = deployment();
  paths.envelopeFile = join(dir, "envelope.json");
  writeFileSync(paths.envelopeFile, `${JSON.stringify({ version: 1, window: "week", totalUsd: "100", floorsUsd: { web: "10", _other: "0" }, defaultWeights: { web: 1, _other: 0 }, delegation: { enabled: true, writers: ["operator-session"], maxStepPct: 25, minIntervalHours: 24, maxPlanDays: 14 } }, null, 2)}\n`);
  const log = [{ at: "2026-10-15T00:00:00Z", outcome: "applied", planId: "p1", weights: { web: 2, _other: 0 } }];
  // The real funnels and the worker's real allocation state, over a client that connects and whose first command, the
  // plan's GET, is sent and never answered. A read's error carries the mark of a command that may still run, as a
  // write's does: it said the change may or may not have been made.
  const atRead = () => ({ status: "wait", on() {}, connect: async () => {}, disconnect() {}, get: () => Promise.reject(lostWrite()), set: async () => assert.fail("no lock is taken"), eval: async () => assert.fail("no script is sent"), lpush: async () => assert.fail("no row is pushed") });
  for (const [name, input, funnel] of [["priorities-set", { projects: [{ id: "web", weight: 3 }] }, "applyPriorities"], ["allocation-revert", { index: 0 }, "revertAllocation"]]) {
    const rm = { ...RM, readAllocations: async () => ({ state: null, expected: null, log }), [funnel]: (args) => RM[funnel]({ ...args, redisFn: atRead }) };
    const c = await start({ paths, a: { rm } });
    const out = await c.both(name, input);
    assert.deepEqual([out.confirm.status, out.confirm.json().error], [503, VALKEY_UNREACHABLE], `${name}: ${out.confirm.text}`);
    assert.match(out.confirm.json().html, /data-again>Try again</, name);
    assert.deepEqual(lastTwo(c), [["write", "ok", null], ["write", "failed", "the write threw (ETIMEDOUT); Valkey could not be reached, so nothing was changed"]], name);
  }
});

test("the pause preview waits the page's deadline less its grace for its snapshot, the resume ten (#961, #1035, #1072)", async () => {
  assert.deepEqual([PAUSE_SNAPSHOT_TIMEOUT_MS, SNAPSHOT_TIMEOUT_MS], [5_000, 10_000]);
  assert.equal(PAUSE_SNAPSHOT_TIMEOUT_MS, PAGE_DEADLINE_MS - PAGE_VIEW_GRACE_MS, "a preview answers within the time a page load has");
  const { paths } = deployment();
  // A snapshot that never answers: the pause is previewed without it, at the bound this console was given.
  const fleet = { snapshot: () => new Promise(() => {}) };
  const c = await start({ paths, a: { fleet, pauseSnapshotTimeoutMs: 80 } });
  const t0 = Date.now();
  const p = await c.act("fleet-pause", {});
  assert.equal(p.status, 200, p.text);
  assert.ok(Date.now() - t0 < 3000, `${Date.now() - t0} ms`);
  assert.ok(p.json().summary.includes(SWITCH_UNREAD_LINES.pause), p.text);
  assert.ok(!p.json().summary.includes(SWITCH_SILENT_LINE), "a snapshot past its bound is not a Valkey known to be silent");
  assert.equal(SWITCH_UNREAD_LINES.pause, "The queues and running, delayed and held counts could not be read; a pause still reaches every queue the kill switch finds, and its answer says when the list of queues may be short");
});

/** Whether `promise` has settled after the microtasks a mocked clock's tick leaves to run. */
const settledYet = async (promise) => {
  let done = false;
  promise.then(() => { done = true; }, () => { done = true; });
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
  return done;
};

// Issue #1072: a preview and a confirm are two requests with a person between them, so the kill switch's "one bound" is
// that a preview does not wait on a Valkey the reader already knows is silent. #1035's two seconds were still waited in
// full on such a Valkey, and the confirm's bound after them.
test("a fleet switch's preview on a reader that already knows Valkey is silent asks it nothing and answers at once, with why it has no counts (#1072)", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let asked = 0;
  const ctx = (knownSilent) => ({ a: { fleet: { knownSilent: () => knownSilent, snapshot: () => (asked += 1, new Promise(() => {})) }, paths: { valkeyUrl: "redis://h/0" }, urlShown: (u) => u } });
  const pause = actionNamed("fleet-pause").preview({}, ctx(true));
  assert.equal(await settledYet(pause), true, "no bound is waited");
  assert.deepEqual((await pause).summary.slice(2), [SWITCH_SILENT_LINE, SWITCH_UNREAD_LINES.pause, "Audited as fleet-pause"]);
  const resume = actionNamed("fleet-resume").preview({}, ctx(true));
  assert.equal(await settledYet(resume), true);
  const out = await resume;
  assert.deepEqual([out.count, out.pausedBefore, out.summary.slice(2)], [null, null, [RESUME_WAITING_UNKNOWN.unread, SWITCH_SILENT_LINE, SWITCH_UNREAD_LINES.resume]]);
  assert.equal(asked, 0, "neither asked the fleet for a snapshot");
  // A reader that does not know is read, under the bounds: the pause's five seconds and the resume's ten.
  const unknown = actionNamed("fleet-pause").preview({}, ctx(false));
  t.mock.timers.tick(PAUSE_SNAPSHOT_TIMEOUT_MS - 1);
  assert.equal(await settledYet(unknown), false, "not before the bound");
  t.mock.timers.tick(1);
  assert.equal(await settledYet(unknown), true, "at the bound");
  assert.deepEqual((await unknown).summary.slice(2), [SWITCH_UNREAD_LINES.pause, "Audited as fleet-pause"], "a bound that fired says nothing of silence");
  const later = actionNamed("fleet-resume").preview({}, ctx(false));
  t.mock.timers.tick(SNAPSHOT_TIMEOUT_MS - 1);
  assert.equal(await settledYet(later), false);
  t.mock.timers.tick(1);
  assert.ok((await later).summary.includes(RESUME_WAITING_UNKNOWN.timeout));
  assert.equal(asked, 2);
  // A fleet with no `knownSilent` (an older reader, a test's) is read as before.
  const plain = actionNamed("fleet-pause").preview({}, { a: { fleet: { snapshot: async () => null }, paths: { valkeyUrl: "redis://h/0" }, urlShown: (u) => u } });
  assert.deepEqual((await plain).summary.slice(2), [SWITCH_UNREAD_LINES.pause, "Audited as fleet-pause"]);
});

test("a fleet switch's preview asks its snapshot to stop at a registry read that got no answer, and says so when it did, never for any other failure (#1072)", async () => {
  const opts = [];
  const ctx = (snapshot) => ({ a: { fleet: { knownSilent: () => false, snapshot: (o) => (opts.push(o), snapshot()) }, paths: { valkeyUrl: "redis://h/0" }, urlShown: (u) => u } });
  const silent = () => Promise.reject(RM.registryUnansweredError());
  for (const name of ["fleet-pause", "fleet-resume"]) {
    const out = await actionNamed(name).preview({}, ctx(silent));
    assert.ok(out.summary.includes(SWITCH_SILENT_LINE), `${name}: ${JSON.stringify(out.summary)}`);
    assert.equal(out.refusal, undefined, `${name}: previewed without its counts, never refused`);
    const failed = await actionNamed(name).preview({}, ctx(() => Promise.reject(new Error("Command timed out"))));
    assert.ok(!failed.summary.includes(SWITCH_SILENT_LINE), `${name}: a snapshot that failed otherwise is a read that failed`);
  }
  assert.deepEqual(opts.at(-1), { switchQueues: true, stopUnanswered: true });
  // One queue's switch refuses without its queue's state, so it reads on past the registry as it did.
  await actionNamed("queue-pause").preview({ queue: "pi-jobs" }, ctx(async () => ({ queueCounts: [{ queue: "pi-jobs", paused: false, counts: {} }], held: { rows: [] }, queue: {} })));
  assert.equal(opts.at(-1).stopUnanswered, undefined);
});

test("the fleet reader knows its Valkey is silent only from a registry read that got no answer, and only for SILENCE_KNOWN_MS; a switch snapshot asked to stop there reads no queue (#1072)", async () => {
  const { paths } = deployment();
  let how = {};
  let now = T0;
  const asked = [];
  const make = quietQueue();
  const makeQueueFn = (conn, opts) => {
    const q = make(conn, opts);
    return { ...q, isPaused: async () => (asked.push(q.name), false), client: Promise.resolve({ status: "ready", once() {} }), disconnect() {} };
  };
  const fleet = RM.createFleetReader({ valkeyUrl: "redis://unused", logsDir: paths.logsDir, triggersPath: paths.triggersPath }, { makeQueueFn, parseConnectionFn: () => ({}), redisFn: () => discoveryRedis(() => how, { beatAt: T0 }), nowFn: () => now, readOnly: true });
  try {
    assert.equal(fleet.knownSilent(), false, "a reader that has read nothing knows nothing");
    how = { index: noAnswer };
    await fleet.snapshot();
    assert.equal(fleet.knownSilent(), true, "the registry read got no answer");
    now += RM.SILENCE_KNOWN_MS - 1;
    assert.equal(fleet.knownSilent(), true);
    now += 1;
    assert.equal(fleet.knownSilent(), false, "a verdict that old is no longer known");
    now -= 60_000;
    assert.equal(fleet.knownSilent(), false, "a clock that went back is no proof the verdict is fresh");
    now = T0;
    // Valkey ANSWERED each of these, so none is silence: an error reply to the index, a row's, a read in part.
    for (const reads of [{ index: answeredWith("WRONGTYPE") }, { rows: { "host:h:hostw": answeredWith("WRONGTYPE") } }, { rows: { "host:h:hostw": noAnswer } }, {}]) {
      how = reads;
      await fleet.snapshot();
      assert.equal(fleet.knownSilent(), false, JSON.stringify(Object.keys(reads)));
    }
    // A switch snapshot asked to stop on silence: its own registry read decides, before the scan and every queue read.
    how = { index: noAnswer };
    asked.length = 0;
    await assert.rejects(fleet.snapshot({ switchQueues: true, stopUnanswered: true }), (err) => err.registryUnanswered === true && err.code === "REGISTRY_UNANSWERED");
    assert.deepEqual(asked, [], "no queue was read");
    // Without the ask it reads on, as the page's snapshot and a one-queue switch's do.
    const read = await fleet.snapshot({ switchQueues: true });
    assert.ok(Array.isArray(read.queueCounts) && asked.length > 0, "the queues it knows are read");
    how = {};
    assert.ok(Array.isArray((await fleet.snapshot({ switchQueues: true, stopUnanswered: true })).queueCounts), "a registry that answers reads on");
  } finally {
    await fleet.dispose();
  }
});

// Issue #1035: a preview without a snapshot said "Undo: Resume the fleet" twice, its own line and the confirm view's.
test("a pause previewed without a snapshot says its Undo once, as one previewed with it does (#1035)", async () => {
  const { paths } = deployment();
  const undoLines = (res) => [res.json().summary.filter((line) => /^Undo:/.test(line)).length, (res.json().html.match(/Undo: /g) ?? []).length];
  const unread = await start({ paths, a: { fleet: { snapshot: () => new Promise(() => {}) }, pauseSnapshotTimeoutMs: 40 } });
  const without = await unread.act("fleet-pause", {});
  assert.equal(without.status, 200, without.text);
  assert.ok(without.json().summary.includes(SWITCH_UNREAD_LINES.pause));
  assert.deepEqual(undoLines(without), [0, 1], "no line of its own: the confirm view says the action's Undo");
  assert.ok(without.json().html.includes("Undo: <b>Resume the fleet</b>"), without.json().html);
  const read = await start({ paths, a: { fleet: { snapshot: async () => ({ queueCounts: [{ queue: "pi-jobs", paused: false, counts: { active: 0, delayed: 0 } }], held: { rows: [] }, queue: {} }) } } });
  assert.deepEqual(undoLines(await read.act("fleet-pause", {})), [0, 1]);
});

/**
 * The real fleet reader over a Valkey client whose discovery reads answer as `how()` says now (issue #1035): `index`,
 * the registry's `host:live`; `rows`, a host's row by its key; `scan`, the look for queues. The registry holds `hosta`
 * and `hostw`; a queue's own reads answer, and `flip(name, verb)` answers its pause or resume.
 */
function shortFleet(paths, how, { flip = () => Promise.resolve(), ...seams } = {}) {
  const make = quietQueue();
  const makeQueueFn = (conn, opts) => {
    const q = make(conn, opts);
    return { ...q, client: Promise.resolve({ status: "ready", once() {} }), pause: () => flip(q.name, "pause"), resume: () => flip(q.name, "resume"), disconnect() {} };
  };
  return RM.createFleetReader({ valkeyUrl: "redis://unused", logsDir: paths.logsDir, triggersPath: paths.triggersPath }, { makeQueueFn, parseConnectionFn: () => ({}), redisFn: () => discoveryRedis(how, { beatAt: T0 }), nowFn: () => T0, readOnly: true, ...seams });
}

// Issue #1035: every one of these answers ended "pause the fleet again once Valkey answers", also where Valkey had
// answered, with an error that stays until the key or the ACL is put right.
test("a fleet pause or resume over a list that may be short says why in its banner, its audit rows and its preview: the key and the code of a read Valkey answered with an error and what the code's class supports, and to wait only for a read that got no answer (#1035)", async () => {
  const { paths } = deployment();
  let how = {};
  const fleet = shortFleet(paths, () => how);
  const c = await start({ paths, a: { fleet, killSwitchPlanFn: () => ({ urls: ["redis://unused"], disagreement: null, context: null }) } });
  const agent = await c.cookieFor(AGENT_TOKEN);
  const rowsOf = async (act) => {
    const before = c.audit.rows.length;
    const res = await act();
    return { res, rows: c.audit.rows.slice(before).filter((r) => r.action !== "refused" && r.kind?.startsWith("fleet-")).map((r) => [r.action, r.outcome, r.reason ?? null]) };
  };
  // An audit row keeps 200 code points of a reason.
  const kept = (text) => [...text].slice(0, 200).join("");
  const CASES = [
    // what, the reads, the note a pause says, the registry's preview line (null: the registry was read), the agent's word and the answer's class
    ["the index holds another kind of value", { index: answeredWith("WRONGTYPE") }, "the list of queues may be short: Valkey answers host:live with WRONGTYPE. Waiting does not change that: remove or repair that key, then pause again; other queues may exist and were not paused", "The host registry could not be read whole (Valkey answers host:live with WRONGTYPE), so a host's queue may be missing here and these counts are floors; the switch flips every queue it finds", "queues-may-be-short-key", "key"],
    ["this Valkey user may not read the index", { index: answeredWith("NOPERM") }, "the list of queues may be short: Valkey answers host:live with NOPERM. Waiting does not change that: fix this Valkey user's ACL, then pause again; other queues may exist and were not paused", "The host registry could not be read whole (Valkey answers host:live with NOPERM), so a host's queue may be missing here and these counts are floors; the switch flips every queue it finds", "queues-may-be-short-permission", "permission"],
    ["Valkey is busy for a moment", { index: answeredWith("BUSY") }, "the list of queues may be short: Valkey answers host:live with BUSY. A later read may succeed: pause the fleet again; other queues may exist and were not paused", "The host registry could not be read whole (Valkey answers host:live with BUSY), so a host's queue may be missing here and these counts are floors; the switch flips every queue it finds", "queues-may-be-short", undefined],
    ["a code of no class", { index: answeredWith("READONLY") }, "the list of queues may be short: Valkey answers host:live with READONLY. Pause the fleet again once the list can be read whole; other queues may exist and were not paused", "The host registry could not be read whole (Valkey answers host:live with READONLY), so a host's queue may be missing here and these counts are floors; the switch flips every queue it finds", "queues-may-be-short", undefined],
    // Issue #1072: a registry read that got no answer is a preview that reads nothing more, so it has no registry line,
    // and says why it has no counts (`SWITCH_SILENT_LINE`); the switch itself is what it was.
    ["the index got no answer", { index: noAnswer }, "the list of queues may be short: the host registry or the look for queues could not be read whole, so other queues may exist and were not paused. Pause the fleet again once Valkey answers", null, "queues-may-be-short", undefined],
    ["one host's row holds another kind of value", { rows: { "host:h:hostw": answeredWith("WRONGTYPE") } }, "the list of queues may be short: Valkey answers host:h:hostw with WRONGTYPE. Waiting does not change that: remove or repair that key, then pause again; other queues may exist and were not paused", "The host registry could not be read whole (Valkey answers host:h:hostw with WRONGTYPE), so a host's queue may be missing here and these counts are floors; the switch flips every queue it finds", "queues-may-be-short-key", "key"],
    ["this Valkey user may not look for queues", { scan: answeredWith("NOPERM") }, "the list of queues may be short: Valkey answers the look for queues with NOPERM. Waiting does not change that: fix this Valkey user's ACL, then pause again; other queues may exist and were not paused", null, "queues-may-be-short-permission", "permission"],
    ["the look for queues got no answer", { scan: noAnswer }, "the list of queues may be short: the host registry or the look for queues could not be read whole, so other queues may exist and were not paused. Pause the fleet again once Valkey answers", null, "queues-may-be-short", undefined],
    ["a row answered with an error and the look for queues unanswered", { rows: { "host:h:hostw": answeredWith("NOAUTH") }, scan: noAnswer }, "the list of queues may be short: Valkey answers host:h:hostw with NOAUTH. Waiting does not change that: fix the Valkey user and password. Another read got no answer: pause the fleet again once Valkey answers and that is put right; other queues may exist and were not paused", "The host registry could not be read whole (Valkey answers host:h:hostw with NOAUTH), so a host's queue may be missing here and these counts are floors; the switch flips every queue it finds", "queues-may-be-short-permission", "permission"],
  ];
  try {
    for (const [what, reads, note, registryLine, word, lasting] of CASES) {
      how = reads;
      const resumeNote = note.replace("Pause the fleet again", "Resume the fleet again").replace("pause the fleet again", "resume the fleet again").replace("then pause again", "then resume again").replace("were not paused", "were not resumed");
      // The page the switch is pressed on reads the fleet first (issue #1072): what the reader knows of its Valkey is
      // that read's, never the case before this one's.
      await fleet.snapshot();
      const silent = reads.index === noAnswer;
      // A person: the banner says it after "Paused the fleet", and the second row keeps the sentence.
      const paused = await rowsOf(() => c.both("fleet-pause", {}));
      assert.equal(paused.res.confirm.status, 200, `${what}: ${paused.res.confirm.text}`);
      assert.equal(paused.res.confirm.json().change.summary, `Paused the fleet, but ${note}`, what);
      assert.deepEqual(paused.rows, [["write", "ok", null], ["write", "ok", kept(note)], ["write-applied", "ok", null]], what);
      assert.deepEqual([paused.res.confirm.json().queuesMayBeShort, paused.res.confirm.json().queuesShortLasting], [true, lasting], what);
      // The preview's own line for the registry (the look for queues has had its line since issue #964).
      assert.equal(paused.res.preview.summary.find((line) => line.startsWith("The host registry")) ?? null, registryLine, `${what}: ${JSON.stringify(paused.res.preview.summary)}`);
      assert.equal(paused.res.preview.summary.includes(SWITCH_SILENT_LINE), silent, `${what}: ${JSON.stringify(paused.res.preview.summary)}`);
      await fleet.snapshot();
      const resumed = await rowsOf(() => c.both("fleet-resume", {}));
      assert.equal(resumed.res.confirm.json().change.summary, `Resumed the fleet, but ${resumeNote}`, what);
      assert.deepEqual(resumed.rows, [["write", "ok", null], ["write", "ok", kept(resumeNote)], ["write-applied", "ok", null]], what);
      // What to put right is inside what the row keeps, whatever follows it.
      if (lasting !== undefined) assert.match(kept(resumeNote), /Waiting does not change that: (?:remove or repair that key|fix this Valkey user's ACL|fix the Valkey user and password)[,.]/, what);
      assert.equal(resumed.res.preview.summary.find((line) => line.startsWith("The host registry")) ?? null, registryLine, what);
      assert.equal(resumed.res.preview.summary.includes(SWITCH_SILENT_LINE), silent, what);
      // An agent's session: a closed word in its row, by the class where the cause stays, and the class in its answer.
      const byAgent = await rowsOf(async () => c.confirm("fleet-pause", (await c.act("fleet-pause", {}, agent)).json().ticket, agent));
      assert.equal(byAgent.res.status, 200, `${what}: ${byAgent.res.text}`);
      assert.deepEqual(byAgent.rows, [["write", "ok", null], ["write", "ok", word], ["write-applied", "ok", null]], what);
      assert.deepEqual([byAgent.res.json().queuesMayBeShort, byAgent.res.json().queuesShortLasting, byAgent.res.json().note], [true, lasting, undefined], `${what}: the class as a closed word, never the sentence`);
      assert.doesNotMatch(`${note} ${registryLine ?? ""} ${word}`, /refus/i, what);
    }
    // A whole discovery is the flat success it always was, with one row and no line of the registry.
    how = {};
    await fleet.snapshot();
    const whole = await rowsOf(() => c.both("fleet-pause", {}));
    assert.equal(whole.res.confirm.json().change.summary, "Paused the fleet");
    assert.deepEqual([whole.rows, whole.res.preview.summary.some((line) => line.startsWith("The host registry")), whole.res.confirm.json().queuesShortLasting], [[["write", "ok", null], ["write-applied", "ok", null]], false, undefined]);
  } finally {
    await fleet.dispose();
  }
  assert.deepEqual(AGENT_QUEUES_SHORT_LASTING, { key: "queues-may-be-short-key", permission: "queues-may-be-short-permission" });
  assert.deepEqual([agentShortWord({ queuesShortLasting: "key" }), agentShortWord({ queuesShortLasting: "toString" }), agentShortWord({}), agentShortWord(null)], ["queues-may-be-short-key", AGENT_QUEUES_SHORT, AGENT_QUEUES_SHORT, AGENT_QUEUES_SHORT]);
});

test("a part-way fleet pause over a list that is short for a cause that stays says so in its lead, and closes with the key, the code and what to put right (#1035)", async () => {
  const { paths } = deployment();
  let how = {};
  const never = () => new Promise(() => {});
  // The shared queue's pause is sent and never answered; this host's queue pauses.
  const fleet = shortFleet(paths, () => how, { flip: (name) => (name === "pi-jobs" ? never() : Promise.resolve()), ownQueueNamesFn: () => ["pi-jobs@hosta"], switchStepTimeoutMs: 80, closeTimeoutMs: 30 });
  const c = await start({ paths, a: { fleet, killSwitchPlanFn: () => ({ urls: ["redis://unused"], disagreement: null, context: null }) } });
  const said = async (reads) => {
    how = reads;
    const res = await c.both("fleet-pause", {});
    assert.equal(res.confirm.status, 409, res.confirm.text);
    return res.confirm.json().error;
  };
  try {
    const lasting = await said({ index: answeredWith("WRONGTYPE") });
    assert.ok(lasting.startsWith("the list of queues may be short for a cause waiting does not end: not confirmed for "), lasting);
    assert.ok(lasting.endsWith(". Other queues may exist and were not paused: Valkey answers host:live with WRONGTYPE. Waiting does not change that: remove or repair that key, then pause again"), lasting);
    assert.doesNotMatch(lasting, /once Valkey answers|refus/i);
    assert.equal(c.audit.rows.at(-1).reason, [...lasting].slice(0, 200).join(""), "the row keeps the start of the sentence");
    assert.ok(c.audit.rows.at(-1).reason.includes("for a cause waiting does not end"));
    const passing = await said({ index: answeredWith("LOADING") });
    assert.ok(passing.startsWith("the list of queues may be short: not confirmed for "), passing);
    assert.ok(passing.endsWith(". Other queues may exist and were not paused: Valkey answers host:live with LOADING. A later read may succeed: pause the fleet again"), passing);
    const waits = await said({ index: noAnswer });
    assert.ok(waits.endsWith(". Other queues may exist and were not paused: pause the fleet again once Valkey answers"), waits);
    assert.equal(switchShortThen(true, switchShortCause({ blind: "x" })), "Other queues may exist and were not paused: pause the fleet again once Valkey answers");
  } finally {
    await fleet.dispose();
  }
});

test("a paid preview says in its own text that a run like it is already queued or running, or that it could not look, and nothing when none is (#961)", async () => {
  const { paths } = deployment();
  const reserve = { slots: 1, dollarsMicros: 2_000_000, capMicros: 2_000_000, zeroRated: false };
  const firePlan = { index: 0, schedulerId: "daily", queue: "pi-jobs", fileDigest: "a".repeat(64), reserve, schedule: { data: {} }, summary: ["Fire cron trigger row 1 (daily) now, once"] };
  const rerunPlan = { kind: "local", jobId: "local-r", queue: "pi-jobs", job: { folder: "/srv/repos/example", flow: "fix", task: "t" }, reserve };
  const QUEUED_AT = Date.UTC(2026, 9, 15, 10, 5);
  const at = `${String(new Date(QUEUED_AT).getHours()).padStart(2, "0")}:${String(new Date(QUEUED_AT).getMinutes()).padStart(2, "0")}`;
  const CASES = [
    ["run-enqueue", { folder: "/srv/repos/example", flow: "triage", task: "review tests" }, "A run of flow triage for this folder", "a run of flow triage for this folder", (already) => ({ checkDispatchRun: async () => ({}), dispatchRunAlready: async () => already })],
    ["rerun", { jobId: "local-r" }, "A run of flow fix for this folder", "a run of flow fix for this folder", (already) => ({ planRerun: async () => ({ plan: rerunPlan, already }) })],
    ["trigger-fire", { index: 0 }, "A hand-fired run of this cron trigger", "a hand-fired run of this cron trigger", (already) => ({ planTriggerFire: async () => ({ plan: firePlan, already }) })],
    ["package-canary", { index: 0, name: "pi-lint", version: "1.4.3" }, "A hand-fired run of this cron trigger", "a hand-fired run of this cron trigger", (already) => ({ planTriggerFire: async () => ({ plan: firePlan, already }) })],
  ];
  for (const [name, input, What, what, rm] of CASES) {
    const preview = async (already) => (await (await start({ paths, a: { rm: { ...RM, ...rm(already) }, updates: updatesDeps(updatesRow({ canary: null })).updates } })).act(name, input));
    const warned = await preview({ jobId: "local-9f", queuedAt: QUEUED_AT });
    assert.equal(warned.status, 200, `${name}: ${warned.text}`);
    // True inside the dedup window too, where a confirm is refused as a duplicate and still counts against the hour.
    const line = `${What} is already queued or running (local-9f, queued at ${at}). Confirming asks for another: the queue refuses it while it takes it as a duplicate, and queues a second run after that.${name === "rerun" ? "" : " A refused one still uses a start of this hour."}`;
    assert.equal(warned.json().summary.at(-1), line, name);
    assert.ok(warned.json().html.includes(line), `${name}: in the preview's own text`);
    assert.equal(typeof warned.json().ticket, "string", `${name}: a warning, never a refusal`);
    const unchecked = await preview({ unchecked: true });
    assert.equal(unchecked.json().summary.at(-1), `Whether ${what} is already queued or running could not be checked: its queue could not be read. Preview again before confirming.`, name);
    const cut = await preview({ unchecked: true, why: "cut" });
    assert.equal(cut.json().summary.at(-1), `Whether ${what} is already queued or running could not be checked: its queue holds more than 200 jobs of one state, and none of those read was one.`, name);
    const none = await preview(null);
    assert.equal(none.status, 200, none.text);
    assert.doesNotMatch(none.json().html, /already queued or running/, `${name}: nothing queued, nothing said`);
  }
});

test("a re-run confirm whose re-plan went unanswered says Valkey could not be reached, and changed only when a read showed a change (#961)", async () => {
  const { paths } = deployment();
  const plan = { kind: "local", jobId: "local-r", queue: "pi-jobs", job: { folder: "/srv/repos/example", flow: "fix", task: "t" }, reserve: null };
  const second = (answer) => {
    let calls = 0, queued = 0;
    const looks = [];
    const rm = { ...RM, planRerun: async (args) => (looks.push(args.lookAlready), (calls += 1) === 1 ? { plan } : answer), enqueueRerun: async () => ((queued += 1), { ok: true, jobId: "local-x", queue: "pi-jobs" }) };
    return { rm, queued: () => queued, looks };
  };
  const unread = second({ refusal: "could not read the run or its job (no answer within 6 seconds); nothing was queued", unread: true });
  const c = await start({ paths, a: { rm: unread.rm } });
  const out = await c.both("rerun", { jobId: "local-r" });
  assert.equal(out.confirm.status, 503, out.confirm.text);
  assert.equal(out.confirm.json().error, VALKEY_UNREACHABLE);
  assert.deepEqual(lastTwo(c), [["write", "ok", null], ["write", "failed", "Valkey could not be reached"]]);
  assert.equal(unread.queued(), 0);
  assert.deepEqual(unread.looks, [undefined, false], "the preview looks for a run like it; the confirm's re-plan does not");
  // A read that answered, with another plan or with a refusal of its own: that is a change.
  for (const answer of [{ plan: { ...plan, job: { ...plan.job, flow: "other" } } }, { refusal: "the queue no longer holds local-r's data" }]) {
    const moved = second(answer);
    const m = await (await start({ paths, a: { rm: moved.rm } })).both("rerun", { jobId: "local-r" });
    assert.equal(m.confirm.status, 409, m.confirm.text);
    assert.equal(m.confirm.json().error, "The re-run source or current trigger changed; preview the run again before enqueueing.");
    assert.equal(moved.queued(), 0);
  }
});

test("an agent's write that was sent and not confirmed is recorded and answered as action-unconfirmed, a refused one as action-refused (#961)", async () => {
  const { paths } = deployment();
  const grants = { grantsEnv: { PI_DISPATCH_RUN_ROOTS: "/srv/repos", PI_DISPATCH_RUN_PER_HOUR: "3" } };
  const input = { folder: "/srv/repos/example", flow: "triage", task: "review tests" };
  for (const [answer, reason] of [[{ invalid: "the run may or may not have been queued", partial: true }, "action-unconfirmed"], [{ refused: "uncommitted changes" }, "action-refused"]]) {
    const c = await start({ paths, a: { ...grants, rm: { ...RM, checkDispatchRun: async () => ({}), dispatchRunAlready: async () => null, enqueueDispatchRun: async () => answer } } });
    const agent = await c.cookieFor(AGENT_TOKEN);
    const p = await c.act("run-enqueue", input, agent);
    assert.equal(p.status, 200, p.text);
    const done = await c.confirm("run-enqueue", p.json().ticket, agent);
    assert.equal(done.status, 409, done.text);
    assert.deepEqual([c.audit.rows.at(-1).outcome, c.audit.rows.at(-1).reason], ["failed", reason]);
  }
  assert.deepEqual([AGENT_REFUSED, AGENT_UNCONFIRMED, agentFailure({ partial: true }), agentFailure({ invalid: "x" })], ["action-refused", "action-unconfirmed", "action-unconfirmed", "action-refused"]);
  // An agent's re-run whose count against the hour was lost keeps its partial mark through the confirm.
  const plan = { kind: "local", jobId: "local-r", queue: "pi-jobs", job: { folder: "/srv/repos/example", flow: "fix", task: "t" }, reserve: null };
  const rm = { ...RM, planRerun: async () => ({ plan }), checkDispatchRun: async ({ consumeRate }) => (consumeRate ? { unreachable: "Command timed out", allowanceMayBeUsed: true } : {}), enqueueRerun: async () => assert.fail("nothing is queued after a lost count") };
  const r = await start({ paths, a: { ...grants, rm } });
  const agent = await r.cookieFor(AGENT_TOKEN);
  const p = await r.act("rerun", { jobId: "local-r" }, agent);
  assert.equal(p.status, 200, p.text);
  const lost = await r.confirm("rerun", p.json().ticket, agent);
  assert.equal(lost.status, 409, lost.text);
  assert.deepEqual([r.audit.rows.at(-1).outcome, r.audit.rows.at(-1).reason], ["failed", "action-unconfirmed"]);
});

test("an agent's confirm whose write throws is recorded as one closed word, action-unconfirmed where Valkey may still run it, never a sentence (#965)", async () => {
  const { paths } = deployment();
  const grants = { grantsEnv: { PI_DISPATCH_RUN_ROOTS: "/srv/repos", PI_DISPATCH_RUN_PER_HOUR: "3" } };
  const input = { folder: "/srv/repos/example", flow: "triage", task: "review tests" };
  const cases = [
    [() => Object.assign(new Error("Command timed out"), { code: "ETIMEDOUT", valkeyMayStillRun: true }), 500, "action-unconfirmed"],
    [() => Object.assign(new Error("Valkey did not connect within 6 seconds"), { valkeyNotSent: true }), 503, "action-refused"],
    [() => Object.assign(new Error("boom"), { code: "EBOOM" }), 500, "action-refused"],
  ];
  for (const [error, status, reason] of cases) {
    const c = await start({ paths, a: { ...grants, rm: { ...RM, checkDispatchRun: async () => ({}), dispatchRunAlready: async () => null, enqueueDispatchRun: async () => { throw error(); } } } });
    const agent = await c.cookieFor(AGENT_TOKEN);
    const p = await c.act("run-enqueue", input, agent);
    assert.equal(p.status, 200, p.text);
    const done = await c.confirm("run-enqueue", p.json().ticket, agent);
    assert.equal(done.status, status, done.text);
    assert.deepEqual(c.audit.rows.slice(-2).map((r) => [r.actor.role, r.outcome, r.reason ?? null]), [["agent", "ok", null], ["agent", "failed", reason]]);
  }
});

test("a canary's preview asks its plan beside the package facts, not after them (#961)", async () => {
  const { paths } = deployment();
  const order = [];
  const u = updatesDeps(updatesRow({ canary: null }));
  const read = u.updates.read;
  u.updates.read = async () => {
    await new Promise((resolve) => setTimeout(resolve, 60));
    order.push("facts read");
    return read();
  };
  const rm = { ...RM, planTriggerFire: async ({ index }) => (order.push("plan asked"), { plan: { index, schedulerId: "daily", queue: "pi-jobs", fileDigest: "a".repeat(64), schedule: { data: {} }, reserve: null } }) };
  const c = await start({ paths, a: { rm, updates: u.updates } });
  assert.equal((await c.act("package-canary", { index: 0, name: "pi-lint", version: "1.4.3" })).status, 200);
  assert.deepEqual(order, ["plan asked", "facts read"], "one after the other, a Valkey that stopped answering held the preview for both bounds");
});

test("a dispatch run the queue took as a duplicate says the start it used, and an agent's bulk rows carry the closed word for each job (#961)", async () => {
  const { paths } = deployment();
  const c = await start({ paths, a: { rm: { ...RM, checkDispatchRun: async () => ({}), dispatchRunAlready: async () => null, enqueueDispatchRun: async () => ({ ok: true, jobId: "local-1", deduplicated: true, said: "an identical run was queued" }) } } });
  const dup = await c.both("run-enqueue", { folder: "/srv/repos/example", flow: "triage", task: "review tests" });
  assert.equal(dup.confirm.status, 409, dup.confirm.text);
  assert.equal(dup.confirm.json().error, "An equivalent run is already queued; nothing new was queued. One start of this hour's dispatch_run allowance was used.");
  assert.equal(START_USED, "One start of this hour's dispatch_run allowance was used.");
  // A bulk action by an agent: one job done, one sent and not confirmed, one refused.
  const jobs = ["gh-a", "gh-b", "gh-c"].map((jobId, i) => ({ jobId, queue: "pi-jobs", attemptsMade: 1, finishedOn: i + 1 }));
  const results = [{ jobId: "gh-a", ok: true }, { jobId: "gh-b", invalid: "the removal may or may not have been made", partial: true }, { jobId: "gh-c", invalid: "it changed since the preview" }];
  const b = await start({ paths, a: { rm: { ...RM, planFailedBulk: async () => ({ jobs, more: 0 }), removeFailedJobs: async () => ({ results }) } } });
  const agent = await b.cookieFor(AGENT_TOKEN);
  const p = await b.act("remove-all-failed", {}, agent);
  assert.equal(p.status, 200, p.text);
  const done = await b.confirm("remove-all-failed", p.json().ticket, agent);
  assert.equal(done.status, 200, done.text);
  assert.deepEqual(done.json().results.map((r) => [r.jobId, r.ok, r.reason ?? null]), [["gh-a", true, null], ["gh-b", false, "action-unconfirmed"], ["gh-c", false, "action-refused"]]);
  assert.deepEqual(b.audit.rows.filter((r) => r.outcome === "failed").map((r) => [r.target, r.reason]), [["gh-b", "action-unconfirmed"], ["gh-c", "action-refused"]]);
});

test("Run after (issue #1126): a person's preview hands the judged date to the planner; an agent's or a tool's is refused before any plan", async () => {
  const at = Date.UTC(2026, 10, 28, 12);
  for (const name of ["trigger-fire", "rerun"]) {
    const action = ACTIONS.find((a) => a.name === name);
    const asked = [];
    const rm = { planTriggerFire: async (o) => (asked.push(o), { refusal: "stop here" }), planRerun: async (o) => (asked.push(o), { refusal: "stop here" }) };
    const ctx = (session, surface = "console") => ({ session, surface, now: () => at, fs: {}, a: { rm, env: {}, grantsEnv: {}, paths: { triggersPath: "/t", valkeyUrl: "redis://x.invalid", logsDir: "/l" } }, deps: {}, config: {}, log: () => {} });
    const body = { index: 0, jobId: "gh-1", after: "2026-12-01" };
    const agent = await action.preview(body, ctx({ id: "a", name: "bot", role: "agent" }));
    assert.match(agent.refusal, /Run after is a person's field at the console/, name);
    const tool = await action.preview(body, ctx({ id: "p", name: "alice", role: "operator" }, "tool"));
    assert.match(tool.refusal, /Run after is a person's field/, name);
    assert.equal(asked.length, 0, `${name}: nothing was planned for either`);
    await action.preview(body, ctx({ id: "p", name: "alice", role: "operator" })).catch(() => null);
    assert.equal(asked[0].after, Date.UTC(2026, 11, 1), `${name}: the planner gets the judged instant`);
    for (const [raw, said] of [["nope", /takes a date/], ["2026-11-01", /already passed/], ["2027-06-01", /PI_DEFERRED_START_MAX_MS/]]) {
      assert.match((await action.preview({ ...body, after: raw }, ctx({ id: "p", name: "alice", role: "operator" }))).refusal, said, `${name} ${raw}`);
    }
    asked.length = 0;
    await action.preview({ index: 0, jobId: "gh-1" }, ctx({ id: "p", name: "alice", role: "operator" })).catch(() => null);
    assert.equal(asked[0].after, undefined, `${name}: no field, no date`);
  }
});

// ---- issue #1192: a kept page's ask --------------------------------------------------------------------------------

test("a kept page's ask: the preview names the page first and keeps it on the ticket, the confirm's audit row says it; malformed, an agent's and a setup action's are refused; without the header nothing changes (#1192)", async () => {
  const { ASKED_BY_HEADER, PAGE_ASK_AGENT_REFUSAL, PAGE_ASK_MALFORMED, PAGE_ASK_SETUP_REFUSAL } = await import("../src/console/page-ask.mjs");
  const { PAGE_ASKABLE_ACTIONS } = await import("../src/console/actions.mjs");
  const { paths } = deployment();
  const c = await start({ paths });
  const asked = "resident=triage&name=decisions.html&host=mini2";
  const p = await c.post("/api/act/setting-set/preview", { key: "maxTurns", value: "40" }, { cookie: c.op, [ASKED_BY_HEADER]: asked });
  assert.equal(p.status, 200, p.text);
  const bar = confirmHtml(p.json());
  assert.ok(bar.includes('<ul class="confirm__list"><li><span class="ap-ask">'), "the page is the bar's first line");
  assert.ok(bar.includes(`Asked by <b>decisions.html</b>, ${esc("triage's page on mini2")}. The page chose what this does: check it is what you mean.`), bar);
  const done = await c.confirm("setting-set", p.json().ticket);
  assert.equal(done.status, 200, done.text);
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).outcome, lastWrite(c).asked], ["setting-set", "ok", "decisions.html, triage's page on mini2"]);
  // The same preview without the header: no line, and no `asked` on its row.
  const plain = await c.both("setting-set", { key: "maxTurns", value: "41" });
  assert.ok(!plain.preview.html.includes("ap-ask"));
  assert.equal(plain.confirm.status, 200);
  assert.equal(lastWrite(c).asked, undefined);
  // Malformed: refused before the action's own preview, nothing issued.
  for (const bad of ["", "name=a.html", "id=gh-1&resident=triage&name=a.html", "id=gh 1&name=a", "id=gh-1&name=../a", "resident=pi-x&name=a", "id=gh-1&name=a&host=a b", "id=gh-1&name=a&x=1", `id=${"g".repeat(600)}&name=a`]) {
    const r = await c.post("/api/act/setting-set/preview", { key: "maxTurns", value: "42" }, { cookie: c.op, [ASKED_BY_HEADER]: bad });
    assert.equal(r.status, 400, JSON.stringify(bad));
    assert.match(r.json().error, new RegExp(PAGE_ASK_MALFORMED.slice(0, 40).replace(/[()]/g, "\\$&")));
  }
  // A setup action is never a page's to ask for, and is not on the browser's list either.
  const setup = await c.post("/api/act/setup-provider-key/preview", { provider: "anthropic", value: "x" }, { cookie: c.op, [ASKED_BY_HEADER]: asked });
  assert.equal(setup.status, 403, setup.text);
  assert.equal(setup.json().error, PAGE_ASK_SETUP_REFUSAL);
  assert.ok(PAGE_ASKABLE_ACTIONS.length > 40 && PAGE_ASKABLE_ACTIONS.every((n) => !n.startsWith("setup-")) && PAGE_ASKABLE_ACTIONS.includes("rerun") && PAGE_ASKABLE_ACTIONS.includes("question-answer"));
  // Issues #834 and #1228: a merge grant's mode and resuming merging are asked from the console's own pages alone,
  // refused here on the server whatever the browser list says.
  for (const [name, body] of [["merge-gate-resume", {}], ["merge-grant-on", { index: 0, pageDigest: "a".repeat(64) }], ["merge-grant-shadow", { index: 0, pageDigest: "a".repeat(64) }]]) {
    const r = await c.post(`/api/act/${name}/preview`, body, { cookie: c.op, [ASKED_BY_HEADER]: asked });
    assert.equal(r.status, 403, `${name}: ${r.text}`);
    assert.match(r.json().error, /a kept page cannot ask for this action/);
  }
  // An agent token opens no kept page, so no page of its can ask; refused before the action's own preview.
  const agent = await c.cookieFor(AGENT_TOKEN);
  const byAgent = await c.post("/api/act/setting-set/preview", { key: "maxTurns", value: "43" }, { cookie: agent, [ASKED_BY_HEADER]: asked });
  assert.equal(byAgent.status, 403, byAgent.text);
  assert.equal(byAgent.json().error, PAGE_ASK_AGENT_REFUSAL);
});

test("askedByOf: the page as /api/artifact's own query, held to its rules, and the words the bar and the audit say (#1192)", async () => {
  const { askedByOf, PAGE_ASK_MALFORMED } = await import("../src/console/page-ask.mjs");
  assert.equal(askedByOf(undefined), null);
  assert.deepEqual(askedByOf("id=gh-9575%3Ar2&name=report.html"), { id: "gh-9575:r2", name: "report.html", host: null, text: "report.html, gh-9575:r2's file" });
  assert.deepEqual(askedByOf("resident=triage&name=decisions.html&host=mini2"), { resident: "triage", name: "decisions.html", host: "mini2", text: "decisions.html, triage's page on mini2" });
  for (const bad of [42, "", "id=a&id=b&name=x", "id=a&name=x&name=y", "id=a&name=x&host=h&host=g", "id=a&name=.x"]) assert.deepEqual(askedByOf(bad), { refusal: PAGE_ASK_MALFORMED }, String(bad));
});

test("a bulk write a kept page asked for says so on every row, as a single write's rows do (#1192)", async () => {
  const { ASKED_BY_HEADER } = await import("../src/console/page-ask.mjs");
  const { paths } = deployment();
  const held = [{ jobId: "gh-h1", label: "jira" }, { jobId: "gh-h2", label: "jira" }];
  const rm = { ...RM, cancelHeldJob: async ({ jobId }) => ({ ok: true, jobId, attemptsMade: 0 }) };
  const c = await start({ paths, a: { fleet: { snapshot: async () => ({ held: { rows: held } }) }, rm } });
  const p = await c.post("/api/act/cancel-all-held/preview", {}, { cookie: c.op, [ASKED_BY_HEADER]: "id=gh-9575&name=report.html&host=mini1" });
  assert.equal(p.status, 200, p.text);
  const done = await c.confirm("cancel-all-held", p.json().ticket);
  assert.equal(done.status, 200, done.text);
  const rows = c.audit.rows.filter((r) => r.action === "write" && r.kind === "held-cancel-all");
  assert.ok(rows.length >= 2, JSON.stringify(c.audit.rows.map((r) => r.kind)));
  for (const row of rows) assert.equal(row.asked, "report.html, gh-9575's file on mini1", row.target);
});


test("issue #1219 (the lab): a model side on a local model gets no egress field by default, since the block refuses an empty one; one on a provider gets its hosts", () => {
  assert.deepEqual(defaultEgressOf(["ollama/qwen3:8b"]), {});
  assert.deepEqual(defaultEgressOf([]), {});
  assert.deepEqual(defaultEgressOf(["anthropic/claude-sonnet-5-5"]), { egress: ["api.anthropic.com"] });
});

test("issue #1193: the browser sign-in reaches its sessions through the real server, audited first; a console built without them says it needs host setup", async () => {
  const { paths } = deployment();
  const started = [];
  const setupLogins = { start: ({ person, connection }) => (started.push([person, connection]), { id: "l1", connection }), read: () => ({ state: "running", frames: [], ask: null }), answer: () => ({ ok: true }), cancel: () => ({ ok: true }) };
  const c = await start({ paths, setupLogins });
  const res = await c.post("/api/setup/login", { connection: "chatgpt-main" }, { cookie: c.op });
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(res.json(), { id: "l1", connection: "chatgpt-main" });
  assert.equal(started.length, 1, "its sessions were reached");
  assert.deepEqual([lastWrite(c).kind, lastWrite(c).target], ["subscription-login", "chatgpt-main"]);
  const none = await start({ paths });
  const refused = await none.post("/api/setup/login", { connection: "chatgpt-main" }, { cookie: none.op });
  assert.equal(refused.status, 409);
  assert.match(refused.json().error, /needs host setup/);
});

test("issue #1254: an agent never keeps new goals as they are for the person: it may not drop a goals request, and dropping a whole proposal keeps its goals", async () => {
  const { paths } = deployment();
  const roadmap = { version: 1, project: "web", lanes: { now: [], next: [], later: [], notPlanned: [] }, why: {}, forecast: {}, dependsOn: {} };
  const proposal = () => ({ basis: roadmapId(roadmap), roadmap: null, requests: [{ kind: "into-now", ref: "github:acme/web#2", from: "next", to: "now", why: "x" }, { kind: "goals", text: "Ship it" }], changes: [], at: "2026-12-08T09:00:00.000Z" });
  const state = { current: { id: roadmapId(roadmap), roadmap }, proposal: proposal(), pins: {}, log: [], facts: null, down: false };
  const c = await start({ paths, a: { roadmap: roadmapFake(state) } });
  const agent = await c.cookieFor(AGENT_TOKEN);
  const refused = await c.act("roadmap-dismiss", { project: "web", request: 2 }, agent);
  assert.notEqual(refused.status, 200, "an agent's drop of a goals request is refused (its words are the agent projection's)");
  assert.equal(state.proposal.requests.length, 2);
  assert.match((await c.act("roadmap-dismiss", { project: "web", request: 2 })).json().summary[0], /new goals/, "a person may");
  const preview = await c.act("roadmap-dismiss", { project: "web" }, agent);
  assert.equal(preview.status, 200, preview.text);
  const whole = await c.confirm("roadmap-dismiss", preview.json().ticket, agent);
  assert.equal(whole.status, 200, whole.text);
  assert.deepEqual(state.proposal?.requests, [{ kind: "goals", text: "Ship it" }], "the goals stay for the person");
  state.proposal = proposal();
  assert.equal((await c.both("roadmap-dismiss", { project: "web" })).confirm.status, 200);
  assert.equal(state.proposal, null, "a person drops it whole");
});

