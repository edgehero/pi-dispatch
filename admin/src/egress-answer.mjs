/**
 * The hosts a question asks to reach (`egressHosts`, issue #1416, INT-REQUEST-FIELDS-CONTRACT), read for the one press that opens them
 * and answers: which question, which automation asked it now, and why it cannot be done where it cannot.
 *
 * NOTHING A PAGE SENDS NAMES A HOST. The body is the question and the generation the page drew; the names are the record's, so what a
 * person confirms is what the preview read, and a question asked again since with another host refuses.
 *
 * "ALLOWED" IS SAID ONLY WHERE IT WILL BE TRUE. A block of everyone's or of its project's wins over the list this writes, so a host on
 * one refuses. And a question is its automation's by that automation's whole `run` where another one looks the same (`askerEntryOf`),
 * so a changed list there would take the question away: judged over the file as it would be (`asksStill`), before anything is written.
 * All of it is asked at the preview and AGAIN AT THE CONFIRM, right before the list is written: a host opened for a question that was
 * withdrawn or answered No in between would be open for nobody's reason.
 */
import * as nodeFs from "node:fs";
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { listProjectsOf } from "@edgehero/pi-dispatch/egress-lists";
import { egressListed } from "@edgehero/pi-dispatch/egress-names";
import { makeCheckQuestionPolicy } from "@edgehero/pi-dispatch/pickup-file-gates";
import { makeQuestionStore, questionRequestOf } from "@edgehero/pi-dispatch/question-record";
import { parseTriggers } from "@edgehero/pi-dispatch/triggers";
import { everyoneListsOf } from "./egress-view.mjs";
import { listed } from "./egress-plans.mjs";
import { fileFormValueDigest } from "./file-form-fields.mjs";
import { boundedClient } from "./job-actions.mjs";

const NOTHING = "Nothing was changed.";
const READ_MS = 2500;
const refuse = (words, status = 409, trail = words) => ({ refusal: `${words} ${NOTHING}`, status, trail });

/**
 * What question `id` asks to reach: `{ record, hosts, index, digestOf, inside }`, or `{ refusal, status, trail }`: `index` its asker's place,
 * `digestOf(i)` an entry's as the file has it, `inside` the blocked names under a wider one it asks for, `{ whose, names }` each, and
 * `trail` the refusal's words without a host's name, which is all an audit row may hold. `projects` are the file's, null where it was not
 * read, and `dir` this console's deployment folder, for everyone's block list. `inLine(record)` is whether an answer to it waits already
 * (`questionAnswerInLine`): not known refuses too, since that answer may be a No.
 */
export async function hostsAsked({ url, id, generation, triggersPath, projects, dir, inLine, fs = nodeFs, redisFn = makeRedisClient, now = () => Date.now() }) {
  if (typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id) || !Number.isSafeInteger(generation) || generation < 1) return refuse("A question is named by its record's id and the generation the page showed.", 400);
  if (typeof triggersPath !== "string" || triggersPath === "") return refuse("The triggers file is not known here, so there is no list to put a host on.");
  let redis = null, got, timer;
  try {
    redis = boundedClient(redisFn, url);
    got = await Promise.race([makeQuestionStore({ redis, now }).read(id), new Promise((resolve) => { timer = setTimeout(() => resolve({ ok: false }), READ_MS); })]);
  } catch {
    got = { ok: false };
  } finally {
    clearTimeout(timer);
    try { redis?.disconnect?.(); } catch { /* It is gone either way. */ }
  }
  if (!got.ok || got.newer) return refuse("The question could not be read.", 503);
  const record = got.record;
  if (!record) return refuse("This question's record is gone.");
  if (record.state !== "open") return refuse(`This question is no longer open (${record.state}).`);
  if (record.generation !== generation) return refuse("This question was asked again since the page was drawn. Reload it and look at what it asks for now.");
  const first = await inLine(record).catch(() => ({ unreachable: true }));
  if (first.jobId) return refuse(`${first.by ?? "Somebody"} answered this question already: ${first.jobId} is in line with the answer. To send another one, withdraw that first.`);
  if (first.jobId !== null) return refuse("Whether an answer to this question is in line already could not be read, and it may be a No. Try again.", 503);
  const hosts = questionRequestOf(record)?.egressHosts;
  if (!Array.isArray(hosts) || hosts.length === 0 || record.mode === "page") return refuse("This question asks to reach no host.");
  const found = makeCheckQuestionPolicy({ triggersPath, parseTriggers, fs })(record);
  if (found.newer || found.unavailable) return refuse("The triggers file could not be read, so which automation asked is not known.", 503);
  if (!found.ok) return refuse("The automation that asked this changed or is gone, so there is no list of its own to put a host on.");
  if (projects === null) return refuse("The projects file could not be read, so whether its project blocks a host is not known.", 503);
  const everyone = everyoneListsOf({ dir, fs }).block;
  if (everyone === null) return refuse("Everyone's block list could not be read, so whether it blocks a host is not known.", 503);
  const inside = [];
  // Its projects by the worker's own reading, which takes a repository's name in any case.
  for (const [whose, list] of [["Everyone's block list", everyone], ...listProjectsOf({ kind: record.kind, repo: record.repo }, projects).map(({ project }) => [`${project.id}'s block list`, project.egress?.block ?? []])]) {
    const shut = hosts.filter((host) => egressListed(list, host) !== null);
    const words = (which) => `${whose} has ${which}, and a block wins over every allow, so pi could not reach ${shut.length === 1 ? "it" : "them"}. Take ${shut.length === 1 ? "it" : "them"} off that list first, or answer in your own words.`;
    if (shut.length > 0) return refuse(words(listed(shut)), 409, words(shut.length === hosts.length ? (shut.length === 1 ? "the host" : "the hosts") : `${shut.length} of the ${hosts.length} hosts`));
    const under = list.filter((name) => hosts.some((host) => host.startsWith(".") && egressListed([host], name.replace(/^\./, "")) !== null));
    if (under.length > 0) inside.push({ whose, names: under });
  }
  let raw;
  try { raw = JSON.parse(fs.readFileSync(triggersPath, "utf8")).triggers; } catch { return refuse("The triggers file could not be read, so which automation asked is not known.", 503); }
  return { record, hosts, inside, index: found.index, digestOf: (index) => (raw[index] === undefined ? null : fileFormValueDigest(raw[index])) };
}

/**
 * Whether `record` is still the automation's at `index` in `after`, the triggers file as the write leaves it. The written document and
 * not the old one with the change in it: a write also raises the file's `version`, without which a new field does not load.
 */
export function asksStill({ record, index, after, triggersPath }) {
  if (after === null || typeof after !== "object") return false;
  const found = makeCheckQuestionPolicy({ triggersPath, parseTriggers, fs: { readFileSync: () => JSON.stringify(after) } })(record);
  return found.ok === true && found.index === index;
}

/**
 * The answer pi reads. It starts with Allowed, as the runner's own words tell pi to expect (`REQUEST_EGRESS_WORDS`), AND NAMES NO HOST: the
 * worker quotes an answer in a comment on its issue, where a name a job brought is not to stand (REQ-CONSOLE-SECURITY). pi knows what it asked.
 */
export const allowedAnswer = (hosts) => `Allowed. A person opened the ${hosts.length === 1 ? "host" : `${hosts.length} hosts`} this question asks to reach. It can take 30 seconds to reach this job.`;
