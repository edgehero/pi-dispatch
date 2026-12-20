/**
 * Work on other machines (issue #1359 row 11, `REQ-OPERATOR-CONSOLE-ACTIONS`, `INT-HOST-REQUESTS`): what a person asks, from this
 * console, of the machine that holds it, each an entry of the one action table, a person's alone (`action-policy.mjs`: no agent
 * token, no tool, no fleet chat card, no kept page), previewed and confirmed through the one pipeline and audited under its name:
 *
 *   trigger-fire-elsewhere  Start now on a schedule another machine serves: this console's row of it (its reserve judged here
 *                           as Fire now's), then that machine's plan over its own file (`cron-fire`), whose digest the Confirm
 *                           sends back. That machine's worker queues the schedule's own job on its own queue; its run meets
 *                           every gate and cap there. Paid: its Confirm holds the reserve Fire now's would.
 *   triggers-copy           Copy this console's triggers file to a machine whose file differs (a danger confirm): that
 *                           machine's plan says its file as rows (never a value), this preview says the change in words, and
 *                           the Confirm sends the text, written there only while its file is the one the plan read.
 *   resident-log-read       The end of an always-on automation's log, read on the machine that runs it (operators only): the
 *                           plan lists its segment logs there, the Confirm reads the end of one, and its page shows the lines.
 *
 * Each apply is remembered by the host request client with its id (`elsewhere()`), so the page says where it is: sent and not
 * answered yet, taken, answered, refused with the machine's own reason, or not answered in its two minutes. A worker of a
 * release before these answers the plan `unsupported`: said in words, with the way to do it on that machine.
 */
import { createHash } from "node:crypto";
import { ELSEWHERE_LIMITS } from "@edgehero/pi-dispatch/setup-contract";
import { triggersFileFacts } from "@edgehero/pi-dispatch/triggers-file";
import { authoredCron } from "@edgehero/pi-dispatch/schedules";
import { cronFingerprint } from "@edgehero/pi-dispatch/fingerprint";
import { planTriggerFireElsewhere } from "../trigger-fire.mjs";
import { elsewhereReasonWords as wordsOf } from "./elsewhere-words.mjs";
import { hostReasonWords } from "./host-actions.mjs";
import { plural } from "./confirm-view.mjs";
import { shownPath } from "./panels/common.mjs";

/** What a refusal says in a preview or a Confirm: this work's own words, else the host operations' (`hostReasonWords`). */
export const elsewhereReasonWords = (reason, ctx = {}) => wordsOf(reason, ctx, (r, c) => hostReasonWords(r, c));
export const ELSEWHERE_ACTION_NAMES = Object.freeze(["trigger-fire-elsewhere", "triggers-copy", "resident-log-read"]);
const OP_OF = Object.freeze({ "trigger-fire-elsewhere": "cron-fire", "triggers-copy": "triggers-copy", "resident-log-read": "resident-log" });
const WORKER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const RESIDENT_NAME_RE = /^[a-z][a-z0-9-]{0,22}[a-z0-9]$/;
const sha = (v) => createHash("sha256").update(typeof v === "string" ? v : JSON.stringify(v)).digest("hex");
const listed = (items) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const kib = (bytes) => (bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MiB` : `${Math.max(1, Math.round(bytes / 1024))} KiB`);

/** A planner refusal or a host's refusal in a preview, its status a 409 (the host's state) or 504 (it did not answer). */
function refusedAt(got, { host, op, id, name }) {
  return { refusal: elsewhereReasonWords(got?.reason ?? "unavailable", { host, version: got?.version ?? null, op, id, name }), status: got?.reason === "host-did-not-answer" ? 504 : 409 };
}

function byOf(ctx) {
  const name = typeof ctx.session?.name === "string" ? ctx.session.name : "";
  return /^[a-z0-9][a-z0-9._-]{0,31}$/.test(name) ? name : "console";
}

/** What an apply that was not answered in time says: sent, where it may still be, and that the page will say how it ended. */
const notAnswered = (host, what) => `Sent, and not answered yet: ${host}'s worker did not answer in 30 seconds, so whether it ${what} is not known. It may still take it within two minutes of the request; this page says how it ended.`;

// ---- Start now on a schedule another machine serves ---------------------------------------------------------------------------

/** The preview's words: what runs where, what stays, and how the request goes. */
export function fireElsewhereLines(p, plan) {
  const named = p.name ? p.name : `cron trigger row ${p.index + 1} (${p.schedulerId})`;
  return [
    `Fire ${named} once, now`,
    `Runs the skill ${p.flow} in ${shownPath(p.folder)} on ${p.host}, the machine with the folder, asked of ${p.host}'s worker as a request`,
    `It runs as the triggers file says now, which ${p.host}'s file says as this console's does; ${p.host}'s worker queues it on ${plan.queue}, and at pickup it meets every limit a run of its schedule meets there`,
    "Its schedule stays unchanged: its next run still fires",
    ...(plan.already ? [`A hand-fired run of it is already queued or running on ${p.host}`] : []),
    `Audited as trigger-fire-elsewhere, with your name`,
  ];
}

function fireElsewhereAction({ reserveInputsLive }) {
  return {
    name: "trigger-fire-elsewhere", kind: "trigger-fire-elsewhere", paid: true, bulk: false, needs: ["hostRequests"],
    async preview(body, ctx) {
      const host = body.host;
      const row = typeof body.index === "string" && /^\d{1,6}$/.test(body.index) ? Number(body.index) : body.index;
      const pageDigest = body.pageDigest;
      if (typeof host !== "string" || !WORKER_NAME_RE.test(host)) return { refusal: "host must be a worker name. Nothing was queued.", status: 400 };
      if (!Number.isSafeInteger(row) || row < 0) return { refusal: "index must be a non-negative trigger index. Nothing was queued.", status: 400 };
      if (pageDigest !== undefined && (typeof pageDigest !== "string" || !/^[a-f0-9]{64}$/.test(pageDigest))) return { refusal: "pageDigest must be the page's 64-hex digest. Nothing was queued.", status: 400 };
      const local = planTriggerFireElsewhere({ index: row, host, triggersPath: ctx.a.paths?.triggersPath, ...(await reserveInputsLive(ctx)), fs: ctx.fs, ...(typeof pageDigest === "string" ? { pageDigest } : {}) });
      if (!local.plan) return { refusal: local.refusal, ...(Number.isInteger(local.status) ? { status: local.status } : {}) };
      const p = local.plan;
      const input = { id: p.schedulerId, entry: p.entry };
      const got = await ctx.a.hostRequests.askHost({ host, op: "cron-fire", phase: "plan", input, by: byOf(ctx) });
      if (got?.state !== "planned" || !got.plan || !got.digest) return refusedAt(got, { host, op: "cron-fire", id: p.schedulerId });
      return {
        target: `${p.schedulerId}@${host}`,
        payload: { host, op: "cron-fire", input, digest: got.digest, plan: { index: p.index, schedulerId: p.schedulerId, name: p.name ?? null, queue: got.plan.queue } },
        reserve: p.reserve,
        beforeDigest: got.digest,
        afterDigest: sha({ host, op: "cron-fire", input }),
        summary: fireElsewhereLines(p, got.plan),
      };
    },
    async apply(entry, ctx) {
      const p = entry.payload;
      const got = await ctx.a.hostRequests.askHost({ host: p.host, op: "cron-fire", phase: "apply", input: p.input, expected: p.digest, by: byOf(ctx) });
      if (got?.state === "applied" && typeof got.plan?.jobId === "string") return { ok: true, jobId: got.plan.jobId, queue: got.plan.queue, host: p.host, existing: got.plan.existing === true };
      if (got?.state === "unknown") return { invalid: got.reason === "host-did-not-answer" ? notAnswered(p.host, "queued it") : `${p.host}'s worker failed while it answered, so whether it queued the run is not known. Look on its page before you try again.`, partial: true };
      return { invalid: elsewhereReasonWords(got?.reason ?? "unavailable", { host: p.host, version: got?.version ?? null, op: "cron-fire", id: p.input.id }) };
    },
  };
}

// ---- Copy the triggers file to a machine that differs --------------------------------------------------------------------------

/** This console's triggers file, read once: `{ text, facts }` or `{ refusal }`. */
function ownFile(ctx) {
  const path = ctx.a.paths?.triggersPath;
  if (typeof path !== "string" || path === "") return { refusal: "This console names no triggers file (PI_TRIGGERS_FILE), so it has none to copy. Nothing was written." };
  let text;
  try {
    text = ctx.fs.readFileSync(path, "utf8");
  } catch (error) {
    return { refusal: error?.code === "ENOENT" ? "This console's triggers file is not there, so it has none to copy. Nothing was written." : "This console's triggers file could not be read here. Nothing was written." };
  }
  const bytes = Buffer.byteLength(text, "utf8");
  if (bytes > ELSEWHERE_LIMITS.triggersBytes) return { refusal: `This console's triggers file is larger than the ${ELSEWHERE_LIMITS.triggersBytes / 1024} KiB a copy takes. Copy it on the machine itself. Nothing was written.` };
  const facts = triggersFileFacts(text);
  if (facts === null) return { refusal: "This console's triggers file does not read as a triggers file, so it is not copied anywhere. Nothing was written." };
  return { text, bytes, facts };
}

/** A row in words: its name, else its cron id, else its type and number. */
const rowWords = (r) => (r.name ? r.name : r.id ? `cron trigger ${r.id}` : `${r.type === null ? "an automation" : `a ${r.type.replace("_", " ")} automation`} (row ${r.row})`);

/**
 * The change a copy makes to `host`'s file, in words: its schedules before and after, the rows that come, go or change, the rest
 * that stays, the other blocks that change; then whether its schedules agree with the other machines' after it, or the clock
 * that still keeps them apart, and what to set instead.
 */
export function copyLines({ host, from, theirs, mine, tz, fpAfter, others }) {
  const keysOf = (rows) => new Set(rows.map((r) => r.key));
  const theirKeys = keysOf(theirs?.rows ?? []);
  const myKeys = keysOf(mine.rows);
  const added = mine.rows.filter((r) => !theirKeys.has(r.key));
  const removed = (theirs?.rows ?? []).filter((r) => !myKeys.has(r.key));
  const changed = added.filter((r) => r.id !== null && removed.some((o) => o.id === r.id));
  const comes = added.filter((r) => !changed.includes(r));
  const goes = removed.filter((r) => !(r.id !== null && changed.some((c) => c.id === r.id)));
  const same = mine.rows.length - added.length;
  const schedules = theirs === null ? `${host} has no triggers file yet: this is its first, with ${plural(mine.cron, "schedule")}` : theirs.cron === mine.cron ? `${host} keeps ${plural(mine.cron, "schedule")}` : `${host} goes from ${plural(theirs.cron, "schedule")} to ${mine.cron}`;
  const parts = [comes.length > 0 ? `${listed(comes.slice(0, 4).map(rowWords))}${comes.length > 4 ? ` and ${comes.length - 4} more` : ""} ${comes.length === 1 ? "comes" : "come"} in` : null, changed.length > 0 ? `${listed(changed.slice(0, 4).map(rowWords))} ${changed.length === 1 ? "changes" : "change"}` : null, goes.length > 0 ? `${listed(goes.slice(0, 4).map(rowWords))}${goes.length > 4 ? ` and ${goes.length - 4} more` : ""} ${goes.length === 1 ? "goes" : "go"}` : null].filter(Boolean);
  const head = `${schedules}${parts.length > 0 ? `: ${parts.join("; ")}` : ""}.${theirs === null ? "" : ` Its ${plural(same, "other row")} ${same === 1 ? "is" : "are"} the same`}`;
  const theirBlocks = new Map((theirs?.blocks ?? []).map((b) => [b.name, b.key]));
  const blocks = mine.blocks.filter((b) => theirBlocks.get(b.name) !== b.key).map((b) => b.name);
  const gone = [...theirBlocks.keys()].filter((name) => !mine.blocks.some((b) => b.name === name));
  const lines = [`Replace ${host}'s triggers file with ${from}'s`, head];
  if (blocks.length + gone.length > 0) lines.push(`Its ${listed([...blocks, ...gone])} ${blocks.length + gone.length === 1 ? "block changes" : "blocks change"} too: the whole file is copied, not its schedules alone`);
  if (theirs?.rowsMore > 0 || mine.rowsMore > 0) lines.push(`Only the first ${ELSEWHERE_LIMITS.rowsListed} rows of each file were compared by name; the copy writes every row`);
  lines.push(`${host}'s worker does it as a request: it writes the file only while its own is the one this preview read, and only where its own loader takes the new one`);
  // What its schedules do after it: the fingerprint the copy gives that machine, on its own clock, against every other machine's.
  const clocks = [...new Set(others.map((h) => h.tz).filter((z) => typeof z === "string" && z !== ""))];
  const agree = fpAfter !== null && others.length > 0 && others.every((h) => h.fpCron === fpAfter);
  if (agree) lines.push(`Its worker reads the new file at once, and its schedules then agree with ${listed(others.map((h) => h.name))}'s, so schedules install again`);
  else if (clocks.length === 1 && typeof tz === "string" && tz !== clocks[0]) lines.push(`Its worker reads the new file at once, but its clock reads ${tz} where ${listed(others.map((h) => h.name))} ${others.length === 1 ? "reads" : "read"} ${clocks[0]}: a copy does not change a clock, so its schedules stay held until TZ=${clocks[0]} is set in its .env and its worker restarts`);
  else lines.push("Its worker reads the new file at once; schedules install again once every machine agrees");
  lines.push("Audited as triggers-copy, with your name");
  return lines;
}

function triggersCopyAction({ hostsRead }) {
  return {
    name: "triggers-copy", kind: "triggers-copy", paid: false, bulk: false, needs: ["hostRequests"],
    async preview(body, ctx) {
      const host = body.host;
      if (typeof host !== "string" || !WORKER_NAME_RE.test(host)) return { refusal: "host must be a worker name. Nothing was written.", status: 400 };
      const own = ownFile(ctx);
      if (own.refusal) return own;
      let self = null;
      try { self = ctx.a.hostRequests.self?.() ?? null; } catch { self = null; }
      if (host === self) return { refusal: `${host} is this console's own machine: its file is the one copied. Nothing was written.`, status: 409 };
      const input = { digest: own.facts.digest, bytes: own.bytes, version: own.facts.version };
      const got = await ctx.a.hostRequests.askHost({ host, op: "triggers-copy", phase: "plan", input, by: byOf(ctx) });
      if (got?.state === "unchanged") return { unchanged: `${host}'s triggers file is this one already, byte for byte. Nothing to copy: if its schedules are still held, its clock is what differs, and that is set on the machine.` };
      if (got?.state !== "planned" || !got.plan || !got.digest) return refusedAt(got, { host, op: "triggers-copy" });
      let hosts = [];
      try { hosts = (await hostsRead(ctx)) ?? []; } catch { hosts = []; }
      const others = (Array.isArray(hosts) ? hosts : []).filter((h) => typeof h?.name === "string" && h.name !== host && typeof h.fpCron === "string" && h.fpCron !== "");
      let fpAfter = null;
      try { fpAfter = cronFingerprint(authoredCron({ triggersFile: "copy" }, { readFileSync: () => own.text, existsSync: () => true }), { tz: got.plan.tz ?? "" }); } catch { fpAfter = null; }
      const from = typeof self === "string" && self !== "" ? self : "this console";
      return {
        target: host,
        payload: { host, op: "triggers-copy", input, digest: got.digest, from },
        beforeDigest: got.plan.file?.digest ?? null,
        afterDigest: own.facts.digest,
        summary: copyLines({ host, from, theirs: got.plan.file, mine: own.facts, tz: got.plan.tz, fpAfter, others }),
        danger: true,
      };
    },
    async apply(entry, ctx) {
      const p = entry.payload;
      // The file this console sends is the one the preview read, or nothing is sent.
      const own = ownFile(ctx);
      if (own.refusal) return { invalid: own.refusal };
      if (own.facts.digest !== p.input.digest) return { invalid: "This console's triggers file changed since the preview, so nothing was sent. Preview it again." };
      const got = await ctx.a.hostRequests.askHost({ host: p.host, op: "triggers-copy", phase: "apply", input: { ...p.input, text: own.text }, expected: p.digest, by: byOf(ctx) });
      if (got?.state === "applied") return { ok: true, host: p.host };
      if (got?.state === "unchanged") return { ok: true, host: p.host, says: `${p.host}'s file was this one already.` };
      if (got?.state === "unknown") return { invalid: got.reason === "host-did-not-answer" ? notAnswered(p.host, "wrote the file") : `${p.host}'s worker failed while it answered, so whether it wrote the file is not known. Preview the copy again to see its file.`, partial: true };
      return { invalid: elsewhereReasonWords(got?.reason ?? "unavailable", { host: p.host, version: got?.version ?? null, op: "triggers-copy" }) };
    },
  };
}

// ---- An always-on automation's log, read on its machine ------------------------------------------------------------------------

/** The read's preview words: what is read, where, what it never reads, and how long this page keeps it. */
export function logReadLines(host, plan, { name, segment }) {
  const want = segment ?? plan.current;
  const row = plan.segments.find((l) => l.segment === want) ?? null;
  return [
    `Read the end of ${name}'s ${segment === null ? "current " : ""}log on ${host}`,
    `${host}'s worker reads the last ${ELSEWHERE_LIMITS.logLines} lines of segment ${want}'s log${row === null ? "" : ` (${kib(row.size)}, its newest part)`} and sends them here, where its History tab shows them to operators for ten minutes`,
    `It reads ${name}'s own logs alone: a plain file, never a link or anything else where a log belongs, and a line cut at the start of what it reads is left out and said`,
    `${plural(plan.segments.length + plan.more, "segment log")} of it ${plan.segments.length + plan.more === 1 ? "is" : "are"} on ${host}`,
    "Audited as resident-log-read, with your name",
  ];
}

function residentLogAction() {
  return {
    name: "resident-log-read", kind: "resident-log-read", paid: false, bulk: false, needs: ["hostRequests"],
    async preview(body, ctx) {
      const host = body.host;
      const name = body.name;
      const raw = body.segment;
      if (typeof host !== "string" || !WORKER_NAME_RE.test(host)) return { refusal: "host must be a worker name. Nothing was done.", status: 400 };
      if (typeof name !== "string" || !RESIDENT_NAME_RE.test(name)) return { refusal: "name must be an always-on automation's name. Nothing was done.", status: 400 };
      const segment = raw === undefined || raw === null || raw === "" ? null : typeof raw === "number" ? raw : /^\d{1,9}$/.test(String(raw)) ? Number(raw) : NaN;
      if (segment !== null && (!Number.isSafeInteger(segment) || segment < 1)) return { refusal: "segment must be a segment's number. Nothing was done.", status: 400 };
      const input = { name, segment };
      const got = await ctx.a.hostRequests.askHost({ host, op: "resident-log", phase: "plan", input, by: byOf(ctx) });
      if (got?.state !== "planned" || !got.plan || !got.digest) return refusedAt(got, { host, op: "resident-log", name });
      return {
        target: `${name}@${host}`,
        payload: { host, op: "resident-log", input, digest: got.digest },
        beforeDigest: got.digest,
        afterDigest: sha({ host, op: "resident-log", input }),
        summary: logReadLines(host, got.plan, { name, segment }),
      };
    },
    async apply(entry, ctx) {
      const p = entry.payload;
      const got = await ctx.a.hostRequests.askHost({ host: p.host, op: "resident-log", phase: "apply", input: p.input, expected: p.digest, by: byOf(ctx) });
      if (got?.state === "applied" && got.plan?.shown) return { ok: true, host: p.host, name: p.input.name, segment: got.plan.shown.segment, lines: got.plan.shown.lines.length };
      if (got?.state === "unknown") return { invalid: got.reason === "host-did-not-answer" ? notAnswered(p.host, "read the log") : `${p.host}'s worker failed while it answered, so nothing was done.`, partial: got.reason === "host-did-not-answer" };
      return { invalid: elsewhereReasonWords(got?.reason ?? "unavailable", { host: p.host, version: got?.version ?? null, op: "resident-log", name: p.input.name }) };
    },
  };
}

/**
 * The three actions, made with what they share with the action table: the reserve a paid preview judges (`reserveInputsLive`)
 * and the machines' published facts (`hostsRead`, each `{ name, fpCron, tz }`), each from `actions.mjs`.
 */
export function makeElsewhereActions({ reserveInputsLive, hostsRead = async () => [] }) {
  return [fireElsewhereAction({ reserveInputsLive }), triggersCopyAction({ hostsRead }), residentLogAction()];
}

/** Their write rules: the Undo each has or why none, the Confirm's words, and what the banner says once it landed. */
export function elsewhereWriteRules({ paidLabel, rerunCancel, undoBefore }) {
  return {
    "trigger-fire-elsewhere": {
      fields: ["host", "index", "pageDigest"], danger: false, atConfirm: true,
      undo: (out, body, result) => (result === undefined ? undoBefore : rerunCancel(result) ? `Cancel ${result.jobId} on ${result.host ?? "its machine"} before it starts` : "Cancel the job on Jobs before it starts"),
      inverse: (out, body, result) => (rerunCancel(result) ? { action: "cancel-queued", body: { jobId: result.jobId, queue: result.queue } } : null),
      confirmLabel: (out) => paidLabel("Fire now", out.reserve),
      done: (out) => `Asked ${out.payload?.host ?? "its machine"}'s worker to fire ${out.payload?.plan?.name ?? `cron trigger ${out.payload?.plan?.schedulerId ?? ""}`} once; it queued it there`,
    },
    "triggers-copy": {
      fields: ["host"], danger: true,
      undo: (out) => `${out.payload?.host ?? "That machine"}'s own file is never sent to this console: its worker keeps it beside the new one as triggers.json.before-copy until the next copy, and it is put back on that machine`,
      inverse: () => null,
      confirmLabel: (out) => `Replace ${out.payload?.host ?? "its"}'s file`,
      done: (out) => `${out.payload?.host ?? "The machine"}'s worker wrote ${out.payload?.from ?? "this console"}'s triggers file there; schedules install again once every machine agrees`,
    },
    "resident-log-read": {
      fields: ["host", "name", "segment"], danger: false,
      undo: () => "A read changes nothing to take back.",
      inverse: () => null,
      confirmLabel: () => "Read the log",
      done: (out) => `Read the end of ${out.payload?.input?.name ?? "its"}'s log on ${out.payload?.host ?? "its machine"}; its History tab shows it for ten minutes`,
    },
  };
}
