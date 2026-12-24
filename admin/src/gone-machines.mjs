/**
 * A machine that is gone, retired by this console without it (issue #1361, `INT-HOST-REQUESTS`): the worker's own functions over
 * the console's own Valkey client. Nothing is asked of the machine, and nothing is done while it has a live row.
 */
import * as nodeFs from "node:fs";
import { makeFolderTasks } from "@edgehero/pi-dispatch/folder-tasks";
import { goneFacts, goneRefusal, retireGone } from "@edgehero/pi-dispatch/machine-retire";
import { automationsOn, nameKnown } from "@edgehero/pi-dispatch/machine-names";
import { makeQuestionStore, openQuestions } from "@edgehero/pi-dispatch/question-record";
import { consoleQueueConnection, makeQueue } from "@edgehero/pi-dispatch/queue";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";

export function makeGoneMachines({ redis, url, triggersPath = null, fs = nodeFs, now = Date.now, open = (name) => makeQueue(consoleQueueConnection(url), { name, metaWrite: false }) }) {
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
    /** What is left of it: `{ facts }`, `{ refused, facts }` where it may not be retired as asked, or `{ unknown }` where nothing goes by that name. */
    async facts(host, jobs) {
      if (!(await nameKnown(redis, host, { open }))) return { unknown: true };
      const facts = await goneFacts(redis, host, deps);
      const refused = goneRefusal(facts, jobs);
      return refused === null ? { facts } : { refused, facts };
    },
    retire: ({ host, jobs, by }) => retireGone({ redis, host, jobs, by, ...deps, now }),
  };
}
