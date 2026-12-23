/**
 * A machine that is gone, retired by this console without it (issue #1361, `INT-HOST-REQUESTS`): the worker's own functions over
 * the console's own Valkey client. Nothing is asked of the machine, and nothing is done while it has a live row.
 */
import { makeFolderTasks } from "@edgehero/pi-dispatch/folder-tasks";
import { goneFacts, goneRefusal, retireGone } from "@edgehero/pi-dispatch/machine-retire";
import { nameKnown } from "@edgehero/pi-dispatch/machine-names";
import { makeQuestionStore, openQuestions } from "@edgehero/pi-dispatch/question-record";
import { consoleQueueConnection, makeQueue } from "@edgehero/pi-dispatch/queue";

export function makeGoneMachines({ redis, url, now = Date.now, open = (name) => makeQueue(consoleQueueConnection(url), { name, metaWrite: false }) }) {
  const deps = { open, questions: () => openQuestions(makeQuestionStore({ redis })), tasks: () => makeFolderTasks({ redis }).rows() };
  return {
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
