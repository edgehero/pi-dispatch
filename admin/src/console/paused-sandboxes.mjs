/**
 * Every sandbox that waits for a person's answer, over all hosts (issue #1360, the WorkSandboxesCalm card's `p-wsbc-paused`; the wait itself
 * is `DES-QUESTION-PAUSE`, #1567): what the page's load reads, in closed words, ids and counts, and nothing of what was asked.
 *
 * TWO PLACES KNOW OF ONE, and neither knows all of them. The open questions name each that nobody answered; one whose answer was sent
 * and that has not gone on yet is in no list of questions, and there only its host's row holds it (a job marked `w`). So a host's row
 * is read first, its question's row beside it, and then the open questions no row names. THE WORKER'S WORD DECIDES: a wait is listed
 * where `questionPause` says it lives, of the question's own generation. WHAT WAS NOT READ IS SAID, and so is what a bound left out.
 */
import { askEnded } from "./pause-part.mjs";
import { recoveredFrom } from "./panels/run-parts.mjs";

/** How many waits a page of many asks the store for (issue #1567): the rest read as a run that ended, which is what most are. */
export const PAUSES_READ_MAX = 50;

const listOf = (v) => (Array.isArray(v) ? v : []);
const runOf = (jobId) => recoveredFrom(jobId) ?? jobId;

/** What the sandbox of `pause` keeps of its machine's memory: `{ mib }`, `{ asleep: true }` for none, or `{ unknown: true }`. */
const memoryOf = (pause, job) => (pause.state === "asleep" ? { asleep: true } : Number.isSafeInteger(job?.m) && job.m > 0 ? { mib: job.m } : { unknown: true });

/**
 * `{ rows, silent, cut, unread, questionsUnread, questionsMore, hostsUnread, hostsMore, held }`, or `{ unread: true }` alone where the deployment could
 * not be read. `ask(read, fallback)` is the load's own bound on one read. A row is `{ jobId, kind, target, project, host, pause, answered,
 * memory }`; `silent` the jobs a host says wait and no worker says a word of; `cut` how many were not asked; `unread` how many could not be.
 */
export async function readPausedSandboxes(fleet, ask) {
  const s = await ask(async () => fleet.snapshot().catch(() => null), null);
  if (s === null || typeof s !== "object") return { unread: true };
  const hosts = listOf(s.hostBudgets);
  const jobs = hosts.flatMap((h) => listOf(h?.jobs).filter((j) => j?.w === true && typeof j.id === "string").map((j) => ({ id: j.id, m: j.m, p: j.p ?? null, host: h.name })));
  const open = listOf(s.parked).filter((p) => p?.question?.mode === "fresh" && p.question.state === "open" && typeof p.question.id === "string" && typeof p.jobId === "string");
  const jobOf = (jobId, host) => jobs.find((j) => runOf(j.id) === runOf(jobId) && (host === null || j.host === host)) ?? null;
  const named = new Set(open.map((p) => runOf(p.jobId)));
  const wanted = [...open.filter((p) => jobOf(p.jobId, null) !== null).map((p) => ({ p })), ...jobs.filter((j) => !named.has(runOf(j.id))).map((job) => ({ job })), ...open.filter((p) => jobOf(p.jobId, null) === null).map((p) => ({ p }))];
  const failed = { unread: true };
  const got = await Promise.all(wanted.slice(0, PAUSES_READ_MAX).map(async ({ p, job }) => {
    const read = await ask(() => (p !== undefined ? fleet.questionPause.read(p.question.id) : fleet.questionPause.ofRun(runOf(job.id))), failed);
    if (read?.unread) return failed;
    const pause = read?.pause ?? null, at = p === undefined ? job : jobOf(p.jobId, null);
    // A host that says a job waits while no worker says so: its word ran out, or the job is only just waiting.
    if (pause === null) return at === null ? null : { silent: { jobId: at.id, host: at.host } };
    if (pause.live !== true) return null;
    let asked = p?.question ?? null;
    if (p === undefined && typeof pause.id === "string") asked = (await ask(() => fleet.question(pause.id), null))?.question ?? null;
    if (Number.isSafeInteger(asked?.generation) && asked.generation !== pause.generation) return null;
    const own = jobOf(p?.jobId ?? job.id, pause.host);
    return { row: { jobId: p?.jobId ?? job.id, kind: p?.kind ?? asked?.kind ?? null, target: p?.target ?? asked?.target ?? null, project: p?.project ?? job?.p ?? own?.p ?? null, host: pause.host ?? at?.host ?? null, pause: { ...pause, id: pause.id ?? p?.question.id }, several: (p?.request?.questions ?? 0) > 1, answered: p === undefined ? asked !== null && asked.state !== "open" && !askEnded(asked.state) : typeof p.answering === "string", ended: askEnded(asked?.state), memory: memoryOf(pause, own) } };
  }));
  const rows = got.flatMap((g) => (g?.row ? [g.row] : [])).sort((a, b) => (a.pause.until ?? Infinity) - (b.pause.until ?? Infinity) || (a.jobId < b.jobId ? -1 : 1));
  return {
    rows,
    silent: got.flatMap((g) => (g?.silent ? [g.silent] : [])),
    cut: Math.max(0, wanted.length - PAUSES_READ_MAX),
    unread: got.filter((g) => g === failed).length,
    questionsUnread: Boolean(s.parkedUnreachable),
    questionsMore: s.parkedQuestionsMore > 0,
    // A registry read in part, or not at all, is a list of hosts that may lack one; so is a row whose jobs did not parse.
    hostsUnread: Boolean(s.queue?.fleetDegraded) || Boolean(s.queue?.registryReadInPart) || hosts.some((h) => h?.jobsUnreadable === true),
    hostsMore: hosts.reduce((n, h) => n + (Number.isSafeInteger(h?.jobsMore) && h.jobsMore > 0 ? h.jobsMore : 0), 0),
    held: s.queue?.pausedState === true,
  };
}
