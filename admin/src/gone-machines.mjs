/**
 * A machine that is gone, retired by this console without it (issue #1361, `INT-HOST-REQUESTS`): the worker's own functions over
 * the console's own Valkey client. Nothing is asked of the machine, and nothing is done while it has a live row. Beside it, for any
 * machine, the jobs that wait for it given to the others (issue #1715): they are in Valkey, and none has begun.
 */
import * as nodeFs from "node:fs";
import { makeFolderTasks } from "@edgehero/pi-dispatch/folder-tasks";
import { goneFacts, goneRefusal, retireGone } from "@edgehero/pi-dispatch/machine-retire";
import { automationsOn, awayFrom, fleetUpgrading, finishMoves, giveWaitingAway, hostChangingKey, nameKnown } from "@edgehero/pi-dispatch/machine-names";
import { makeQuestionStore, openQuestions } from "@edgehero/pi-dispatch/question-record";
import { consoleQueueConnection, makeQueue } from "@edgehero/pi-dispatch/queue";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";

/**
 * Whether `host` holds the Valkey this console reads, by where that is (`valkeyAtOf`): `"holds"`, `"not"`, or the address where that
 * cannot be told from here. A gone machine has no row, and no row says it either, so only a console on Valkey's own machine knows.
 */
export function valkeyHolder(at, host) {
  if (at.unread !== true && at.here === true && at.self !== null) return at.self === host ? "holds" : "not";
  return at.unread === true ? "an address this console could not read" : `${at.host}:${at.port}`;
}

/** `valkeyAt()` is `valkeyAtOf`'s answer (`console/fleet-changes-read.mjs`); `moved(host)` is told once jobs were given away. */
export function makeGoneMachines({ redis, url, triggersPath = null, fs = nodeFs, now = Date.now, valkeyAt = () => ({ unread: true }), open = (name) => makeQueue(consoleQueueConnection(url), { name, metaWrite: false }), moved = () => {} }) {
  // As this console's own triggers file has them: the gone machine's copy is on that machine.
  const automations = async (host) => {
    if (triggersPath === null) return [];
    let text;
    try { text = fs.readFileSync(triggersPath, "utf8"); } catch (error) { if (error?.code === "ENOENT") return []; throw error; }
    return automationsOn(parseTriggersDocument(text, triggersPath).triggers, host);
  };
  const deps = { open, questions: () => openQuestions(makeQuestionStore({ redis })), tasks: () => makeFolderTasks({ redis }).rows(), automations };
  return {
    /** What reads the queues, the open questions and the folder tasks, for a page that says what is bound to a machine that runs. */
    reads: { open: deps.open, questions: deps.questions, tasks: deps.tasks },
    /** The automations of this console's own triggers file that name `host`: a live machine that leaves cannot see that file. Throws where it does not read. */
    automations,
    /**
     * The jobs in line for `host`: `{ goes: [{ id, to }], stays }`, `{ unknown }` where nothing goes by that name, or `{ refused }` while it is
     * being renamed or retired, or the fleet is upgraded, which each settle its line themselves. Throws where a read fails.
     */
    async waiting(host) {
      if (!(await nameKnown(redis, host, { open }))) return { unknown: true };
      if (Number(await redis.exists(hostChangingKey(host))) !== 0) return { refused: "machine-changing" };
      if (await fleetUpgrading(redis)) return { refused: "fleet-upgrading" };
      // A move that was cut short is finished before anybody is asked about the next one (it was confirmed then).
      await finishMoves(redis, host, { open });
      return awayFrom(redis, host, { open });
    },
    /** Give the jobs `ids` of them to the others: `{ moved, stayed, taken }`. */
    async give(host, ids) {
      // Also where it threw: some may have gone.
      try { return await giveWaitingAway(redis, host, ids, { open }); } finally { moved(host); }
    },
    /**
     * What is left of it: `{ facts }`, `{ refused, facts }` where it may not be retired as asked, or `{ unknown }` where nothing goes by that
     * name. `valkeyMaybe` is Valkey's address where this console cannot tell whether that machine holds it.
     */
    async facts(host, jobs) {
      if (!(await nameKnown(redis, host, { open }))) return { unknown: true };
      const facts = await goneFacts(redis, host, deps);
      const holder = valkeyHolder(valkeyAt(), host);
      const refused = !facts.live && holder === "holds" ? "holds-valkey" : goneRefusal(facts, jobs);
      return { ...(refused === null ? {} : { refused }), facts, ...(["holds", "not"].includes(holder) ? {} : { valkeyMaybe: holder }) };
    },
    async retire({ host, jobs, by }) {
      if (valkeyHolder(valkeyAt(), host) === "holds") return { state: "refused", reason: "holds-valkey" };
      return retireGone({ redis, host, jobs, by, ...deps, now });
    },
  };
}
