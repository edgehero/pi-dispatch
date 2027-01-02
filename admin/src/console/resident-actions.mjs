/**
 * A resident's pause and resume (issue #1136, `INT-CONSOLE-AUDIT-LOG` "Residents", `REQ-OPERATOR-CONSOLE-ACTIONS`): two
 * entries of the console's one action table, previewed and confirmed through its one pipeline (`actions.mjs`), each
 * confirm through `auditedWrite`, so a pause or resume that cannot be audited does not happen. Each audit row is a
 * `write` row whose `kind` names it.
 *
 *   resident-pause   unattended, as `fleet-pause` is: a pause stops a resident and spends nothing. It stores the worker's
 *                    own pause row (`setResidentPaused`, kind `person`, `by` the console's name for whoever confirmed it),
 *                    set-if-absent, which the resident's supervisor reads on its next tick: it withdraws a forge
 *                    credential first, then stops the container (a model key leaves with it). A resident already stopped
 *                    by a stored pause is left as it is, a crash loop's written between the read and the write included.
 *   resident-resume  confirm, as `fleet-resume` is: resuming starts a resident from its entry as the triggers file reads
 *                    then, and a model side spends again. It clears the stored pause, whatever its kind, only while the
 *                    field still holds the row the preview showed (`clearResidentPaused` with `expect`): a pause that
 *                    changed since the preview is refused, and nothing is cleared. It is refused whenever the fleet's
 *                    kill switch holds the resident (`pi-jobs`, or its host's `pi-jobs@<worker>`, paused, read from the
 *                    queues' paused flags, never from a status row), whether or not a pause of its own is stored:
 *                    clearing that pause would start nothing, and Fleet's resume is the one that does.
 *
 *   resident-restart confirm, as a resume is (issue #1191): restarting stops a resident and starts it again at once from
 *                    its entry as the triggers file reads then, in a new segment that may spend. It asks the worker
 *                    (`askResidentRestart`: `resident:restart:<name>`, set-if-absent, for 2 minutes), and the supervisor
 *                    that holds the lease takes the ask on its next tick, counting no restart toward a crash loop. It is
 *                    refused over a stored pause (Resume starts that one), while the kill switch holds the resident, and
 *                    for a resident its worker has not said it runs (no status, a status over a minute old, or a state
 *                    that is not running, starting or restarting): a restart there would start nothing.
 *
 *   resident-message   issue #1266 (`REQ-RESIDENT-MESSAGES`): a person's message to a resident whose entry says
 *                      `messages.people`, written through the worker's own store (`push`, `INT-RESIDENT-MESSAGES-KEY`),
 *                      `queued`, which its worker delivers into the resident's read-only `/inbox/messages` while it
 *                      runs, or at its next start. As `steer` is: the text in the preview alone, its sha256 the audit
 *                      row's `afterDigest`, never the text; its target `<name>:<id>`, the id the preview names and the
 *                      push takes. Refused in words before anything is written: an entry without `people`, a worker
 *                      whose status says nothing of messages (an earlier release), an empty text, one over 8 KiB after
 *                      the steer inbox's scrub (measured as the store measures it), and 16 already open from people;
 *                      the store's own refusal at the confirm is a sentence too. Paid as `steer` is for a model side
 *                      (its answer spends from the day hold its segment already holds, so no new reserve), free as a
 *                      resident's question's answer is for a writer or a side with no model (`mayBeFree`).
 *   resident-message-withdraw  a person's `queued` or `delivered` message withdrawn, by any person at the console, as
 *                      `steer-withdraw` is; the preview says it may have been read where it was delivered, since its
 *                      worker then removes a file the resident may already have read.
 *
 * All of them read through `ctx.a.residents` (`residents-view.mjs` `makeResidentsService`), which the console and a tool
 * wire; none writes the `residents` block, which only a person changes, in the triggers file. The two message actions are
 * a person's (`action-policy.mjs`): no agent token and no tool reaches them.
 */
import { createHash, randomBytes } from "node:crypto";
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { RESIDENT_MESSAGE_TEXT_MAX_BYTES, RESIDENT_MESSAGES_KEPT, RESIDENT_MESSAGES_PEOPLE_OPEN_MAX, residentMessageExpired, residentMessageText } from "@edgehero/pi-dispatch/resident-messages";
import { RESIDENT_DAY_CRASHED_TEXT, RESIDENT_STATUS_STALE_MS, residentDayCrashed, residentDayLimit, residentEntryDigest } from "@edgehero/pi-dispatch/resident-view";
import { TOKEN_NAME_RE } from "@edgehero/pi-dispatch/console-tokens";
import { killSwitchOver, residentDayLost, residentNameRefusal, residentPauseWords } from "../residents-view.mjs";
import { textHtml } from "./confirm-view.mjs";
import { utcText } from "./panels/common.mjs";

/** A preview whose read of the pause hash Valkey did not answer: nothing is written at a preview, so nothing was changed. */
export const RESIDENT_PAUSE_UNREAD = "the deployment's Valkey did not answer the read of the resident's pause, so this could not be previewed; nothing was changed; try again";

/** A resume whose read of the queues' paused flags did not answer: whether the kill switch holds it is not known. */
export const RESIDENT_KILL_SWITCH_UNREAD = "the deployment's Valkey did not answer the read of the fleet's queues, so whether the kill switch holds this resident is not known; nothing was changed; try again";
/** The bound on that read, the console's one snapshot bound. */
const KILL_SWITCH_READ_MS = 10_000;

/** A restart whose read of its waiting ask Valkey did not answer: nothing is written at a preview. */
export const RESIDENT_NEW_LIMIT_UNREAD = "the deployment's Valkey did not answer the read of what it spent today, so this could not be previewed; nothing was changed; try again";
export const RESIDENT_RESTART_UNREAD = "the deployment's Valkey did not answer the read of the resident's restart, so this could not be previewed; nothing was changed; try again";
/** The states a restart acts on: a resident its worker runs, or is starting, or waits to start again after a crash. */
const RESTARTABLE = new Set(["running", "starting", "restarting"]);

/** Issue #1266: a message preview whose reads of the resident's status or its open messages Valkey did not answer. */
export const RESIDENT_MESSAGES_UNREAD = "the deployment's Valkey did not answer the read of the resident's messages, so this could not be previewed; nothing was sent; try again";
/** A withdrawal preview whose read of the message Valkey did not answer. */
export const RESIDENT_MESSAGE_UNREAD = "the deployment's Valkey did not answer the read of the message, so this could not be previewed; nothing was changed; try again";
/** A message's id, the store's: 32 lower-case hex. */
const MESSAGE_ID_RE = /^[0-9a-f]{32}$/;
const sha256 = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Issue #1266: every word the message store answers a write with when it did not write (`RESIDENT_MESSAGE_REFUSALS`, a
 * test holds the two to one another), as the sentence a person reads, each ending in what was changed. The words a
 * person's push or withdraw cannot meet (a resident's own writes') are said too, so no word ever reaches a page raw.
 */
export const RESIDENT_MESSAGE_REFUSAL_WORDS = Object.freeze({
  invalid: (name) => `the message to ${name} could not be written (its id was taken, or a field was not one the store takes); nothing was sent: preview it again`,
  "text-empty": () => "the message is empty once its control characters are taken out; nothing was sent",
  "text-too-long": () => `the message is over 8 KiB (${RESIDENT_MESSAGE_TEXT_MAX_BYTES} bytes) once its control characters are taken out; nothing was sent, and nothing is cut: shorten it`,
  "text-invalid": () => "the message holds a broken character, so it is not text the store takes; nothing was sent",
  "messages-full": (name) => `${name} already has ${RESIDENT_MESSAGES_PEOPLE_OPEN_MAX} messages from people waiting, queued or delivered and not answered: withdraw one, or wait for its answer; nothing was sent`,
  unknown: (name) => `that message to ${name} is no longer kept; nothing was changed`,
  "not-person": () => "that message is a resident's, not a person's, so it is not a person's to withdraw; nothing was changed",
  "not-open": () => "that message is no longer queued or delivered: it was answered, withdrawn or refused since; nothing was changed",
  "not-queued": () => "that message is no longer queued; nothing was changed",
  expired: () => "that message expired: it was not answered within 7 days, so it no longer waits; nothing was changed",
  "not-addressed": (name) => `that message is not to ${name}; nothing was changed`,
  "already-answered": () => "that message already has its one answer; nothing was changed",
  "not-declared": (name) => `${name}'s entry no longer takes messages from people; nothing was sent`,
  rate: () => "the hour's sends are used: 30 a resident, 10 to one partner; nothing was sent",
  fenced: () => "only the resident's own worker writes that, behind its lease; nothing was changed",
  "state-invalid": () => "the message's stored record could not be read; nothing was changed",
  newer: () => "that message was written by a newer pi-dispatch, which this console does not change; nothing was changed",
  settled: () => "that outbox entry was settled already; nothing was changed",
});
/** Issue #1266: a resident's state as a message's preview says it, where it is not running. */
const NOT_RUNNING_WORDS = Object.freeze({ paused: "paused", "crash-loop": "stopped in a crash loop", stopped: "stopped", refused: "refused at its start" });
const refusalOf = (word, name) => (Object.hasOwn(RESIDENT_MESSAGE_REFUSAL_WORDS, word) ? RESIDENT_MESSAGE_REFUSAL_WORDS[word](name) : `the message store answered ${word}, no explanation yet; nothing was changed`);

const NEEDS = Object.freeze(["residents"]);
const RESUME_NEEDS = Object.freeze(["residents", "fleet"]);
const usd = (micros) => `$${formatMicros(micros)}`;
const codeOf = (e) => (typeof e === "string" && /^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(e) ? e : "error");

/** The name the body gives, or the refusal: the worker's name rule, before any read. */
function nameOf(body) {
  const name = body?.name;
  const why = residentNameRefusal(name);
  return why === null ? { name } : { refusal: `${why}; nothing was changed` };
}

/** The entry the triggers file holds for `name`, or the refusal saying why there is none to act on. */
function entryOf(ctx, name) {
  const block = ctx.a.residents.block();
  if (block.unreadable) return { refusal: `the triggers file could not be read (${block.unreadable}), so whether ${name} is a resident is not known; nothing was changed`, status: 503 };
  if (block.invalid) return { refusal: `the triggers file does not load${block.newer ? ": a newer pi-dispatch wrote it" : ""}, so its residents are not known here; nothing was changed`, status: 503 };
  if (!Object.hasOwn(block.entries, name)) return { refusal: `no resident is named ${name} in the triggers file; nothing was changed`, status: 404 };
  return { entry: block.entries[name], entries: block.entries };
}

/** Who the console says confirmed a write, as a pause row's `by` takes it: the session's name, or the console's word. */
function byOf(ctx) {
  const name = typeof ctx.session?.name === "string" ? ctx.session.name : "";
  return name !== "" && name.length <= 128 && !/[\u0000-\u001f\u007f-\u009f]/.test(name) ? name : "console";
}

/**
 * Issue #1234: how a sentence names a pause's people. The ones that named `by` before still do; whom the fleet chat acted
 * for is left out on the tool path, where the sentence reaches a model. The sentences that named only the kind (a write
 * refused for a pause stored since the preview, the kill switch's) keep naming no one.
 */
const wordsFor = (ctx) => ({ forName: ctx?.surface !== "tool" });

/** Issue #1234: whom the fleet chat acted for (the tool path's `forPerson`), as a pause row's `for` takes it, or null. */
function forOf(ctx) {
  const name = typeof ctx.forPerson === "string" ? ctx.forPerson : "";
  return name !== "" && name.length <= 128 && !/[\u0000-\u001f\u007f-\u009f]/.test(name) ? name : null;
}

/**
 * What a model side's resume spends today, in one line, from its day's ledger read (`readResidents` with `spendFor`).
 * Whether the day is spent is the ledger's own mark (`spent`), never the amounts: a spent day may have money left over,
 * and a day whose segment still holds its key has none left without being spent.
 */
function spendLine(entry, spend) {
  const hold = entry.dayHoldMicros;
  if (residentDayCrashed(spend, hold)) return `Today's (UTC ${spend.day}) ${usd(hold)} day hold was ${RESIDENT_DAY_CRASHED_TEXT}, so it starts again without its model key until a new ${usd(hold)} hold opens`;
  if (spend?.spent === true) return `Today's (UTC ${spend.day}) ${usd(hold)} day hold is spent, so it starts again without its model key until 00:00 UTC, when a new ${usd(hold)} hold opens`;
  if (!spend || spend.unreadable || spend.unknown || !Number.isSafeInteger(spend.settledMicros) || !Number.isSafeInteger(spend.heldMicros)) {
    return `It starts spending again against today's ${usd(hold)} day hold; what is left of it could not be read (${spend?.unreadable ? codeOf(spend.unreadable) : "unknown"}), so it may spend up to ${usd(hold)} before 00:00 UTC`;
  }
  const left = Math.max(0, residentDayLimit(spend, hold) - spend.settledMicros - spend.heldMicros);
  return `It can spend up to ${usd(left)} left today (UTC ${spend.day}) of its ${usd(hold)} day hold (settled ${usd(spend.settledMicros)}, held ${usd(spend.heldMicros)})`;
}

/**
 * What a model side's restart spends today, in one line (issue #1191). Unlike a resume, a restart meets a RUNNING
 * segment, whose hold is the rest of the day's hold (`reserveHold` with what was left); the stop settles that hold at
 * what it used and releases the rest, so what the new segment may spend is the hold less what has SETTLED, the running
 * segment's use among it once it settles. Measured against `held` too, as a resume is, it read $0.00 for every running
 * resident: a paid Confirm that understated the spend.
 */
function restartSpendLine(entry, spend) {
  const hold = entry.dayHoldMicros;
  if (residentDayCrashed(spend, hold)) return `Today's (UTC ${spend.day}) ${usd(hold)} day hold was ${RESIDENT_DAY_CRASHED_TEXT}, so it starts again without its model key until a new ${usd(hold)} hold opens`;
  if (spend?.spent === true) return `Today's (UTC ${spend.day}) ${usd(hold)} day hold is spent, so it starts again without its model key until 00:00 UTC, when a new ${usd(hold)} hold opens`;
  if (!spend || spend.unreadable || spend.unknown || !Number.isSafeInteger(spend.settledMicros) || !Number.isSafeInteger(spend.heldMicros)) {
    return `It starts a new segment against today's ${usd(hold)} day hold; what is left of it could not be read (${spend?.unreadable ? codeOf(spend.unreadable) : "unknown"}), so it may spend up to ${usd(hold)} before 00:00 UTC`;
  }
  const left = Math.max(0, residentDayLimit(spend, hold) - spend.settledMicros);
  return `It can spend up to ${usd(left)} today (UTC ${spend.day}) of its ${usd(hold)} day hold, less what its running segment used: that segment's hold of ${usd(spend.heldMicros)} settles at its use when it stops (settled so far ${usd(spend.settledMicros)})`;
}

/**
 * Whether the fleet's kill switch holds a resident on `worker` now (`killSwitchOver`), from the fleet's snapshot: the
 * queues' paused flags the console reads, under the console's snapshot bound. `{ held: [queue, ...] }` or `{ unknown }`.
 */
async function killSwitchRead(ctx, worker) {
  if (typeof ctx.a.fleet?.snapshot !== "function") return { unknown: true };
  let timer;
  try {
    const late = new Promise((resolve) => {
      timer = setTimeout(resolve, ctx.a.residentKillSwitchMs ?? KILL_SWITCH_READ_MS, null);
      timer.unref?.();
    });
    const snapshot = await Promise.race([Promise.resolve().then(() => ctx.a.fleet.snapshot({ switchQueues: true })), late]);
    return snapshot ? killSwitchOver(snapshot, worker) : { unknown: true };
  } catch {
    return { unknown: true };
  } finally {
    clearTimeout(timer);
  }
}

export const RESIDENT_ACTIONS = [
  {
    name: "resident-pause",
    kind: "resident-pause",
    paid: false,
    bulk: false,
    needs: NEEDS,
    async preview(body, ctx) {
      const named = nameOf(body);
      if (named.refusal) return named;
      const { name } = named;
      const found = entryOf(ctx, name);
      if (found.refusal) return found;
      const stored = await ctx.a.residents.stored(name);
      if (stored.unreadable) return { refusal: RESIDENT_PAUSE_UNREAD, status: 503, state: "valkey" };
      if (stored.row) return { unchanged: `${name} is already paused: ${residentPauseWords(stored.row, wordsFor(ctx))} at ${utcText(Date.parse(stored.row.at))}; nothing was changed` };
      return {
        target: name,
        payload: { name },
        summary: [
          `Pause resident ${name}: its worker stops it on its next tick, withdrawing any forge credential first (a model key leaves with its container), and it stays stopped until a person resumes it`,
          `It runs on ${found.entry.worker}; a pause spends nothing`,
          "Resume needs Confirm, and starts it again from its entry as the triggers file reads then",
          "Audited as resident-pause",
        ],
        // Issue #1359: a pause only stops it and spends nothing, so a press applies it at once, with
        // its Undo (Resume, which waits for a Confirm), as an automation's switch off does.
        extra: { atOnce: true },
      };
    },
    async apply(entry, ctx) {
      const { name } = entry.payload;
      // Set-if-absent: a pause stored since the preview (a crash loop, another person's), even one written after this
      // write's own read, is never written over with this one; the refusal names its kind.
      // Issue #1234: a pause the fleet chat makes on its own keeps whom it acted for, its audit row's `for`.
      const forWhom = forOf(ctx);
      const out = await ctx.a.residents.pause({ name, by: byOf(ctx), ...(forWhom !== null ? { for: forWhom } : {}) });
      if (out?.ok) return { ok: true };
      if (out?.exists) {
        const stored = await ctx.a.residents.stored(name);
        return { invalid: `${name} is already paused${stored.row ? `: ${residentPauseWords(stored.row, { names: false })}, stored since the preview` : ", by a pause stored since the preview"}; nothing was changed` };
      }
      // The pause was sent and not answered within its bound: it may or may not be stored.
      return { invalid: `Valkey did not answer the pause (${codeOf(out?.unreadable)}), so ${name} may or may not be paused: look at Always on before trying again`, partial: true };
    },
  },
  {
    name: "resident-resume",
    kind: "resident-resume",
    paid: true,
    bulk: false,
    needs: RESUME_NEEDS,
    async preview(body, ctx) {
      const named = nameOf(body);
      if (named.refusal) return named;
      const { name } = named;
      const found = entryOf(ctx, name);
      if (found.refusal) return found;
      const { entry } = found;
      const stored = await ctx.a.residents.stored(name);
      if (stored.unreadable) return { refusal: RESIDENT_PAUSE_UNREAD, status: 503, state: "valkey" };
      // The kill switch is never stored, and its worker reads it before any pause of the resident's own: while it holds,
      // clearing that pause would start nothing. Judged from the queues' paused flags, never the status row, which a
      // worker that has gone quiet left as it last wrote it.
      const kill = await killSwitchRead(ctx, entry.worker);
      if (kill.unknown) return { refusal: RESIDENT_KILL_SWITCH_UNREAD, status: 503, state: "valkey" };
      if (kill.held.length > 0) {
        const queues = kill.held.join(" and ");
        return { refusal: `${name} is held by the fleet's kill switch (${queues} ${kill.held.length === 1 ? "is" : "are"} paused)${stored.row ? `, beside a pause of its own (${residentPauseWords(stored.row, { names: false })})` : ", not by a pause of its own"}: resuming it here would start nothing. Resume ${kill.held.length === 1 ? "that queue" : "those queues"} from Fleet${stored.row ? ", then resume it here" : ""}; nothing was changed` };
      }
      if (!stored.row) return { unchanged: `${name} has no stored pause; nothing was changed` };
      const row = stored.row;
      let spend = null;
      if (entry.side === "model") {
        const read = await ctx.a.residents.read([name], { spendFor: [name] });
        spend = read?.residents?.[0]?.spend ?? { unreadable: read?.unreadable ?? "unknown" };
      }
      const how = entry.side === "model" ? spendLine(entry, spend) : entry.side === "writer" ? `It gets its forge token again (profile ${entry.forge.profile} on ${entry.forge.host}) and calls no model` : "It holds no credential and calls no model";
      return {
        target: name,
        payload: { name, expect: row.raw },
        summary: [
          `Resume resident ${name}, from its entry as the triggers file reads now`,
          // The pause's time as the console writes one (date, minute, the zone named), never the stored ISO.
          `It is stopped by a stored pause: ${residentPauseWords(row, wordsFor(ctx))} at ${utcText(Date.parse(row.at))}`,
          `Admits ${name} from its entry as the file reads now (entry ${residentEntryDigest(entry).slice(0, 12)}), so an entry narrowed while it was stopped comes back narrow; its restarts count from 0`,
          how,
          `Clears only ${name}'s pause, and only if it is still the one shown here; the fleet's queues and the other residents are unchanged`,
          "Audited as resident-resume",
        ],
      };
    },
    async apply(entry, ctx) {
      const { name, expect } = entry.payload;
      const out = await ctx.a.residents.resume({ name, expect });
      if (out?.ok) return { ok: true };
      if (out?.changed) return { invalid: `${name}'s pause changed since the preview (another person or its worker wrote it), so nothing was cleared: preview the resume again to see it` };
      return { invalid: `Valkey did not answer the resume (${codeOf(out?.unreadable)}), so ${name} may or may not be resumed: look at Always on before trying again`, partial: true };
    },
  },
  {
    name: "resident-restart",
    kind: "resident-restart",
    paid: true,
    bulk: false,
    needs: RESUME_NEEDS,
    async preview(body, ctx) {
      const named = nameOf(body);
      if (named.refusal) return named;
      const { name } = named;
      const found = entryOf(ctx, name);
      if (found.refusal) return found;
      const { entry } = found;
      const stored = await ctx.a.residents.stored(name);
      if (stored.unreadable) return { refusal: RESIDENT_PAUSE_UNREAD, status: 503, state: "valkey" };
      // A stored pause stops it until a person resumes it, and its worker drops a restart over one: Resume is what starts it.
      if (stored.row) return { refusal: `${name} is stopped by a stored pause (${residentPauseWords(stored.row, wordsFor(ctx))} at ${utcText(Date.parse(stored.row.at))}), so a restart would start nothing: Resume starts it; nothing was changed` };
      const kill = await killSwitchRead(ctx, entry.worker);
      if (kill.unknown) return { refusal: RESIDENT_KILL_SWITCH_UNREAD, status: 503, state: "valkey" };
      if (kill.held.length > 0) {
        const queues = kill.held.join(" and ");
        return { refusal: `${name} is held by the fleet's kill switch (${queues} ${kill.held.length === 1 ? "is" : "are"} paused), so a restart would start nothing: resume ${kill.held.length === 1 ? "that queue" : "those queues"} from Fleet; nothing was changed` };
      }
      const waiting = await ctx.a.residents.restartAsked(name);
      if (waiting.unreadable) return { refusal: RESIDENT_RESTART_UNREAD, status: 503, state: "valkey" };
      if (waiting.row) return { unchanged: `a restart of ${name} is already asked, by ${waiting.row.by} at ${utcText(Date.parse(waiting.row.at))}: its worker takes it on its next tick; nothing was changed` };
      const read = await ctx.a.residents.read([name], { spendFor: entry.side === "model" ? [name] : [] });
      const row = read?.residents?.[0] ?? null;
      const status = row?.status ?? null;
      // Only a worker that is running it, or about to, takes the ask; anything else would leave it to lapse unseen. Judged
      // from what its worker last said, and only while that is recent: a quiet worker's last word is not now.
      if (status === null) return { refusal: `${name}'s worker (${entry.worker}) has not said it runs it${read?.unreadable ? ` (Valkey did not answer: ${codeOf(read.unreadable)})` : ""}, so a restart would reach nothing: look at Always on; nothing was changed` };
      const age = (typeof ctx.now === "function" ? ctx.now() : Date.now()) - Date.parse(status.at);
      if (!(age <= RESIDENT_STATUS_STALE_MS)) return { refusal: `${name}'s worker last said its state at ${utcText(Date.parse(status.at))}, over a minute ago, so nothing is running it now to restart: look at Fleet; nothing was changed` };
      if (!RESTARTABLE.has(status.state)) return { refusal: `${name} is ${status.state}${status.reason ? ` (${status.reason})` : ""}: a restart starts only a resident its worker runs or is starting; nothing was changed` };
      const how = entry.side === "model" ? restartSpendLine(entry, row?.spend ?? { unreadable: read?.unreadable ?? "unknown" }) : entry.side === "writer" ? `It gets a fresh forge token (profile ${entry.forge.profile} on ${entry.forge.host}) and calls no model` : "It holds no credential and calls no model";
      return {
        target: name,
        payload: { name },
        summary: [
          `Restart resident ${name}: its worker stops it on its next tick, withdrawing any forge credential first (a model key leaves with its container), and starts it again at once`,
          `Starts it from its entry as the file reads now (entry ${residentEntryDigest(entry).slice(0, 12)}), in a new segment; it counts no restart toward a crash loop and starts no backoff`,
          how,
          `Asked once, for 2 minutes: an ask its worker (${entry.worker}) has not taken by then lapses, and restarts nothing`,
          "Audited as resident-restart",
        ],
      };
    },
    async apply(entry, ctx) {
      const { name } = entry.payload;
      // Set-if-absent: an ask written since the preview (another person's) is never asked again over.
      const out = await ctx.a.residents.restart({ name, by: byOf(ctx) });
      if (out?.ok) return { ok: true };
      if (out?.exists) return { invalid: `a restart of ${name} was asked since the preview: its worker takes that one on its next tick; nothing more was asked` };
      return { invalid: `Valkey did not answer the restart (${codeOf(out?.unreadable)}), so ${name} may or may not restart: look at Always on before trying again`, partial: true };
    },
  },
  {
    // Issue #1906: a day a crash took gets its limit again. Asked as a restart is: once, for 2 minutes, and its worker, which
    // holds the lease and the ledger, decides. Nothing here writes the ledger.
    name: "resident-new-limit",
    kind: "resident-new-limit",
    paid: true,
    bulk: false,
    needs: RESUME_NEEDS,
    async preview(body, ctx) {
      const named = nameOf(body);
      if (named.refusal) return named;
      const { name } = named;
      const found = entryOf(ctx, name);
      if (found.refusal) return found;
      const { entry } = found;
      if (entry.side !== "model") return { refusal: `${name} calls no model, so it has no limit for a day; nothing was changed` };
      const stored = await ctx.a.residents.stored(name);
      if (stored.unreadable) return { refusal: RESIDENT_PAUSE_UNREAD, status: 503, state: "valkey" };
      if (stored.row) return { refusal: `${name} is stopped by a stored pause, so a new limit would start nothing: Resume it first; nothing was changed` };
      const kill = await killSwitchRead(ctx, entry.worker);
      if (kill.unknown) return { refusal: RESIDENT_KILL_SWITCH_UNREAD, status: 503, state: "valkey" };
      if (kill.held.length > 0) return { refusal: `${name} is held by the fleet's kill switch (${kill.held.join(" and ")}), so a new limit would start nothing: resume it from Fleet first; nothing was changed` };
      const waiting = await ctx.a.residents.newLimitAsked(name);
      if (waiting.unreadable) return { refusal: RESIDENT_NEW_LIMIT_UNREAD, status: 503, state: "valkey" };
      if (waiting.row) return { unchanged: `a new limit for ${name} is already asked, by ${waiting.row.by} at ${utcText(Date.parse(waiting.row.at))}: its worker takes it on its next tick; nothing was changed` };
      const read = await ctx.a.residents.read([name], { spendFor: [name] });
      const row = read?.residents?.[0] ?? null;
      const spend = row?.spend ?? { unreadable: read?.unreadable ?? "unknown" };
      if (spend.unreadable || spend.unknown) return { refusal: RESIDENT_NEW_LIMIT_UNREAD, status: 503, state: "valkey" };
      if (!residentDayLost({ entry, status: row?.status ?? null, spend })) return { refusal: spend.spent === true ? `${name} used up its day (UTC ${spend.day}); only a day a crash took gets a new limit. Raise its day, which counts from 00:00 UTC; nothing was changed` : `No crash took ${name}'s day (UTC ${spend.day}), so it needs no new limit; nothing was changed` };
      const age = (typeof ctx.now === "function" ? ctx.now() : Date.now()) - Date.parse(row?.status?.at ?? "");
      if (!(age <= RESIDENT_STATUS_STALE_MS)) return { refusal: `${name}'s worker (${entry.worker}) has not said anything for over a minute, so nothing would take this: look at Fleet; nothing was changed` };
      const hold = usd(entry.dayHoldMicros);
      return {
        target: name,
        payload: { name, day: spend.day, micros: entry.dayHoldMicros, settled: spend.settledMicros },
        plan: { amount: hold },
        summary: [
          `Give ${name} a new limit of ${hold} for today (UTC ${spend.day})`,
          `After this it can spend at most ${hold} more before 00:00 UTC, whatever happens: another crash can take that and no more`,
          `What the crash took stays counted wherever it was: its day stands at ${usd(spend.settledMicros)} and can come to ${usd(spend.settledMicros + entry.dayHoldMicros)}`,
          "Its worker asks every dollar limit first. Where one has no room, nothing changes and its page says so",
          `Starts it again with its models, in a new segment. Asked once, for 2 minutes: an ask its worker (${entry.worker}) has not taken by then lapses`,
          "Audited as resident-new-limit",
        ],
      };
    },
    async apply(entry, ctx) {
      const { name, day, micros, settled } = entry.payload;
      const out = await ctx.a.residents.newLimit({ name, by: byOf(ctx), day, micros, settled });
      if (out?.ok) return { ok: true };
      if (out?.exists) return { invalid: `a new limit for ${name} was asked since the preview: its worker takes that one on its next tick; nothing more was asked` };
      return { invalid: `Valkey did not answer (${codeOf(out?.unreadable)}), so ${name} may or may not get its new limit: look at its page before trying again`, partial: true };
    },
  },
  {
    name: "resident-message",
    kind: "resident-message",
    // Issue #1266: paid for a model side, as `steer` is (its answer spends from the day hold its segment already holds,
    // so no reserve is taken: `reserve` null and the summary says where the money comes from); free for a writer or a
    // side with no model, as a resident's question's answer is (`mayBeFree`, the preview's `free`).
    paid: true,
    mayBeFree: true,
    bulk: false,
    needs: NEEDS,
    async preview(body, ctx) {
      // Both fields read before any refusal, so the action's fields are what its preview reads.
      const raw = typeof body?.text === "string" ? body.text : "";
      const named = nameOf(body);
      if (named.refusal) return named;
      const { name } = named;
      const found = entryOf(ctx, name);
      if (found.refusal) return found;
      const { entry } = found;
      if (entry.messages?.people !== true) return { refusal: `${name} takes no messages from people: its entry's messages do not say people; nothing was sent` };
      // `by` is the session's name, a token's, never anything the body says: the record names who sent it.
      const by = ctx.session?.name;
      if (typeof by !== "string" || !TOKEN_NAME_RE.test(by)) return { refusal: "a message is sent from a person's console session, whose name is a token's; this session's is not one; nothing was sent" };
      // The text as the store will keep it: scrubbed as a steer message is, measured after the scrub, refused and never cut.
      const judged = residentMessageText(raw);
      if (judged.refusal) return { refusal: refusalOf(judged.refusal, name) };
      const read = await ctx.a.residents.read([name]);
      const row = read?.residents?.find((r) => r?.name === name) ?? null;
      if (row === null || (row.status === null && read?.unreadable)) return { refusal: RESIDENT_MESSAGES_UNREAD, status: 503, state: "valkey" };
      const status = row.status;
      if (status === null) return { refusal: `${entry.worker}'s worker has said nothing of ${name} in the last day, so whether it delivers messages is not known; nothing was sent` };
      // A worker that delivers them says `messages` on its status while the entry declares them; an earlier one does not.
      if (!status.messages) return { refusal: `${name}'s worker on ${entry.worker} is of an earlier release, which delivers no messages: message it once that worker is upgraded; nothing was sent` };
      const open = await ctx.a.residents.openFromPeople(name);
      if (!open?.ok || !Array.isArray(open.records)) return { refusal: RESIDENT_MESSAGES_UNREAD, status: 503, state: "valkey" };
      if (open.records.length >= RESIDENT_MESSAGES_PEOPLE_OPEN_MAX) return { refusal: refusalOf("messages-full", name) };
      // A thread holding more ids than the store reads for this count: the count is at least what it read, and the
      // confirm's push, which counts them all, decides.
      const partial = open.complete === false
        ? [`${name}'s thread holds more than ${RESIDENT_MESSAGES_KEPT} messages and this preview read its oldest ${RESIDENT_MESSAGES_KEPT}, so at least ${plural(open.records.length, "message")} from people ${open.records.length === 1 ? "waits" : "wait"} of the ${RESIDENT_MESSAGES_PEOPLE_OPEN_MAX} that may wait at once: Send counts them all, and sends nothing if ${RESIDENT_MESSAGES_PEOPLE_OPEN_MAX} already wait.`]
        : [];
      const id = typeof ctx.a.residentMessageId === "function" ? ctx.a.residentMessageId() : randomBytes(16).toString("hex");
      const bytes = Buffer.byteLength(judged.text, "utf8");
      const at = typeof ctx.now === "function" ? ctx.now() : Date.now();
      const runs = RESTARTABLE.has(status.state) && at - Date.parse(status.at) <= RESIDENT_STATUS_STALE_MS;
      // When it gets it: a paused or stopped resident's own state says its next start, so that is said once.
      const when = runs
        ? "within seconds while it runs. A paused or stopped resident gets it at its next start"
        : Object.hasOwn(NOT_RUNNING_WORDS, status.state)
          ? `${name} is ${NOT_RUNNING_WORDS[status.state]} now, so it gets it at its next start`
          : `its worker last said its state at ${utcText(Date.parse(status.at))}, so it gets it once its worker runs it. A paused or stopped resident gets it at its next start`;
      const model = entry.side === "model";
      return {
        target: `${name}:${id}`,
        payload: { name, id, text: judged.text },
        reserve: null,
        ...(model ? {} : { free: true }),
        // The text's digest, never its text: the audit row's `afterDigest`, and the record's own `digest`.
        afterDigest: sha256(judged.text),
        summary: [
          `Send a message to resident ${name}, as ${by} (message ${id}, ${plural(bytes, "byte")})`,
          `It goes to ${name}'s read-only /inbox through its worker on ${entry.worker}, as data, never an instruction: ${when}.`,
          model ? `Its answer spends from ${name}'s own day hold (${usd(entry.dayHoldMicros)}): no new reserve is taken.` : `${name} calls no model, so its answer spends nothing.`,
          `It gets one answer. Withdraw takes it back while it is queued or delivered; once delivered, ${name} may have read it.`,
          ...partial,
          "The audit log keeps the message's sha256, never its text.",
          "Audited as resident-message",
        ],
        diff: textHtml(judged.text),
      };
    },
    async apply(entry, ctx) {
      const { name, id, text } = entry.payload;
      const out = await ctx.a.residents.pushMessage({ to: name, by: ctx.session.name, text, id });
      if (out?.ok) return { ok: true };
      if (typeof out?.refused === "string") return { invalid: refusalOf(out.refused, name) };
      // Sent and not answered within its bound: the message may or may not be written.
      return { invalid: `Valkey did not answer the message (${codeOf(out?.error)}), so it may or may not have been sent to ${name}: look at its Messages before sending it again`, partial: true };
    },
  },
  {
    name: "resident-message-withdraw",
    kind: "resident-message-withdraw",
    paid: false,
    bulk: false,
    needs: NEEDS,
    async preview(body, ctx) {
      const id = typeof body?.id === "string" ? body.id : "";
      const named = nameOf(body);
      if (named.refusal) return named;
      const { name } = named;
      if (!MESSAGE_ID_RE.test(id)) return { refusal: "id must be a message's id (32 lower-case hex characters, as its page names it); nothing was changed" };
      const found = entryOf(ctx, name);
      if (found.refusal) return found;
      const got = await ctx.a.residents.message(id);
      if (got?.error) return { refusal: RESIDENT_MESSAGE_UNREAD, status: 503, state: "valkey" };
      if (typeof got?.refused === "string") return { refusal: refusalOf(got.refused, name) };
      const record = got?.record ?? null;
      if (record === null || record.to !== name) return { refusal: refusalOf(record === null ? "unknown" : "not-addressed", name), status: 404 };
      if (record.from.kind !== "person") return { refusal: refusalOf("not-person", name) };
      if (record.state === "withdrawn") return { unchanged: `message ${id} to ${name} is already withdrawn; nothing was changed` };
      if (residentMessageExpired(record, typeof ctx.now === "function" ? ctx.now() : Date.now())) return { refusal: refusalOf("expired", name) };
      if (record.state !== "queued" && record.state !== "delivered") return { refusal: refusalOf("not-open", name) };
      const delivered = record.state === "delivered";
      return {
        target: `${name}:${id}`,
        payload: { name, id, delivered },
        summary: [
          `Withdraw message ${id} to resident ${name}, sent by ${record.from.by} at ${utcText(record.at)}`,
          delivered
            ? `It was delivered${Number.isSafeInteger(record.deliveredAt) ? ` at ${utcText(record.deliveredAt)}` : ""}, so its worker removes its file from ${name}'s /inbox on its next pass, but ${name} may have read it already.`
            : `It is queued: its worker has not delivered it, so ${name} never sees it.`,
          "Audited as resident-message-withdraw",
        ],
      };
    },
    async apply(entry, ctx) {
      const { name, id } = entry.payload;
      const out = await ctx.a.residents.withdrawMessage({ id });
      if (out?.ok) return { ok: true };
      if (typeof out?.refused === "string") return { invalid: refusalOf(out.refused, name) };
      return { invalid: `Valkey did not answer the withdrawal (${codeOf(out?.error)}), so message ${id} may or may not be withdrawn: look at ${name}'s Messages before trying again`, partial: true };
    },
  },
];

export const RESIDENT_WRITE_RULES = {
  "resident-pause": {
    fields: ["name"],
    // Issue #1359: applied at once by its press (`atOnce`), so never a red preview a person waits on.
    danger: false,
    undo: (out) => `Resume ${out.payload.name}, with Confirm`,
    inverse: (out) => ({ action: "resident-resume", body: { name: out.payload.name } }),
    confirmLabel: (out) => `Pause ${out.payload.name}`,
    done: (out) => `Paused resident ${out.payload.name}`,
  },
  "resident-resume": {
    fields: ["name"],
    danger: false,
    undo: (out) => `Pause ${out.payload.name} again`,
    inverse: (out) => ({ action: "resident-pause", body: { name: out.payload.name } }),
    confirmLabel: (out) => `Resume ${out.payload.name}`,
    done: (out) => `Resumed resident ${out.payload.name}`,
  },
  "resident-message": {
    fields: ["name", "text"],
    // Issue #1266: paid or free by its side (`mayBeFree`), never destructive.
    danger: false,
    undo: (out) => `Withdraw message ${out.payload.id} while it is queued or delivered; once delivered, ${out.payload.name} may have read it`,
    inverse: (out) => ({ action: "resident-message-withdraw", body: { name: out.payload.name, id: out.payload.id } }),
    confirmLabel: (out) => `Send to ${out.payload.name}`,
    done: (out) => `Sent a message to resident ${out.payload.name}`,
  },
  "resident-message-withdraw": {
    fields: ["name", "id"],
    danger: false,
    undo: () => "Send the message again if you still mean it.",
    inverse: () => null,
    confirmLabel: () => "Withdraw",
    done: (out) => `Withdrew message ${out.payload.id} from resident ${out.payload.name}${out.payload.delivered === true ? ", which it may have read" : ""}`,
  },
  "resident-new-limit": {
    fields: ["name"],
    danger: false,
    undo: () => "It cannot be taken back once its worker took it. Pause it to stop it from spending.",
    inverse: () => null,
    confirmLabel: () => "Give it a new limit",
    done: (out) => `Asked a new limit for today for resident ${out.payload.name}`,
  },
  "resident-restart": {
    fields: ["name"],
    // Paid, as a resume is: it starts a new segment that may spend. The console's rule makes an action paid or
    // destructive, never both, and the stop it makes first is the planned end of a segment, not a loss.
    danger: false,
    undo: () => "A restart cannot be taken back: the stopped container is gone. Pause it to keep it stopped.",
    inverse: () => null,
    confirmLabel: (out) => `Restart ${out.payload.name}`,
    done: (out) => `Asked resident ${out.payload.name} to restart`,
  },
};
