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
 * All three read through `ctx.a.residents` (`residents-view.mjs` `makeResidentsService`), which the console and a tool
 * wire; none writes the `residents` block, which only a person changes, in the triggers file.
 */
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { RESIDENT_STATUS_STALE_MS, residentEntryDigest } from "@edgehero/pi-dispatch/resident-view";
import { killSwitchOver, residentNameRefusal, residentPauseWords } from "../residents-view.mjs";
import { utcText } from "./panels/common.mjs";

/** A preview whose read of the pause hash Valkey did not answer: nothing is written at a preview, so nothing was changed. */
export const RESIDENT_PAUSE_UNREAD = "the deployment's Valkey did not answer the read of the resident's pause, so this could not be previewed; nothing was changed; try again";

/** A resume whose read of the queues' paused flags did not answer: whether the kill switch holds it is not known. */
export const RESIDENT_KILL_SWITCH_UNREAD = "the deployment's Valkey did not answer the read of the fleet's queues, so whether the kill switch holds this resident is not known; nothing was changed; try again";
/** The bound on that read, the console's one snapshot bound. */
const KILL_SWITCH_READ_MS = 10_000;

/** A restart whose read of its waiting ask Valkey did not answer: nothing is written at a preview. */
export const RESIDENT_RESTART_UNREAD = "the deployment's Valkey did not answer the read of the resident's restart, so this could not be previewed; nothing was changed; try again";
/** The states a restart acts on: a resident its worker runs, or is starting, or waits to start again after a crash. */
const RESTARTABLE = new Set(["running", "starting", "restarting"]);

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
  if (spend?.spent === true) return `Today's (UTC ${spend.day}) ${usd(hold)} day hold is spent, so it starts again without its model key until 00:00 UTC, when a new ${usd(hold)} hold opens`;
  if (!spend || spend.unreadable || spend.unknown || !Number.isSafeInteger(spend.settledMicros) || !Number.isSafeInteger(spend.heldMicros)) {
    return `It starts spending again against today's ${usd(hold)} day hold; what is left of it could not be read (${spend?.unreadable ? codeOf(spend.unreadable) : "unknown"}), so it may spend up to ${usd(hold)} before 00:00 UTC`;
  }
  const left = Math.max(0, hold - spend.settledMicros - spend.heldMicros);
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
  if (spend?.spent === true) return `Today's (UTC ${spend.day}) ${usd(hold)} day hold is spent, so it starts again without its model key until 00:00 UTC, when a new ${usd(hold)} hold opens`;
  if (!spend || spend.unreadable || spend.unknown || !Number.isSafeInteger(spend.settledMicros) || !Number.isSafeInteger(spend.heldMicros)) {
    return `It starts a new segment against today's ${usd(hold)} day hold; what is left of it could not be read (${spend?.unreadable ? codeOf(spend.unreadable) : "unknown"}), so it may spend up to ${usd(hold)} before 00:00 UTC`;
  }
  const left = Math.max(0, hold - spend.settledMicros);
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
      return { invalid: `Valkey did not answer the pause (${codeOf(out?.unreadable)}), so ${name} may or may not be paused: look at Residents before trying again`, partial: true };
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
          `Admits ${name} from its entry in the triggers file as it reads now (entry ${residentEntryDigest(entry).slice(0, 12)}), so an entry narrowed while it was stopped comes back narrow; its restarts count from 0`,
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
      return { invalid: `Valkey did not answer the resume (${codeOf(out?.unreadable)}), so ${name} may or may not be resumed: look at Residents before trying again`, partial: true };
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
      if (status === null) return { refusal: `${name}'s worker (${entry.worker}) has not said it runs it${read?.unreadable ? ` (Valkey did not answer: ${codeOf(read.unreadable)})` : ""}, so a restart would reach nothing: look at Residents; nothing was changed` };
      const age = (typeof ctx.now === "function" ? ctx.now() : Date.now()) - Date.parse(status.at);
      if (!(age <= RESIDENT_STATUS_STALE_MS)) return { refusal: `${name}'s worker last said its state at ${utcText(Date.parse(status.at))}, over a minute ago, so nothing is running it now to restart: look at Fleet; nothing was changed` };
      if (!RESTARTABLE.has(status.state)) return { refusal: `${name} is ${status.state}${status.reason ? ` (${status.reason})` : ""}: a restart starts only a resident its worker runs or is starting; nothing was changed` };
      const how = entry.side === "model" ? restartSpendLine(entry, row?.spend ?? { unreadable: read?.unreadable ?? "unknown" }) : entry.side === "writer" ? `It gets a fresh forge token (profile ${entry.forge.profile} on ${entry.forge.host}) and calls no model` : "It holds no credential and calls no model";
      return {
        target: name,
        payload: { name },
        summary: [
          `Restart resident ${name}: its worker stops it on its next tick, withdrawing any forge credential first (a model key leaves with its container), and starts it again at once`,
          `Starts it from its entry in the triggers file as it reads now (entry ${residentEntryDigest(entry).slice(0, 12)}), in a new segment; it counts no restart toward a crash loop and starts no backoff`,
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
      return { invalid: `Valkey did not answer the restart (${codeOf(out?.unreadable)}), so ${name} may or may not restart: look at Residents before trying again`, partial: true };
    },
  }
];

export const RESIDENT_WRITE_RULES = {
  "resident-pause": {
    fields: ["name"],
    danger: true,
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
