/**
 * What a person does with a project's knowledge (issue #1317, `REQ-PROJECT-KNOWLEDGE`): adopt a note a run proposed, as it is or edited, and agree again
 * to an answer that a changed source or its age holds back, as it is or edited. An answer of a person's own is `planStandingAnswerAdd`.
 *
 * Every plan writes through the one funnel of the triggers file, and none of them is a model's tool under any spelling
 * (`action-policy.mjs`). `adopted` is built from the console's own session and clock. The one part of it a
 * page may send is the run that asked, where a person adds an answer on that run's own page; the preview names it.
 *
 * WHAT A PERSON AGREES TO is the answer and its files as they are now. A file that changed since the run read it is said so in the
 * preview, and its id of now is what is recorded: an id nobody looked at would hold the new answer back again tomorrow.
 */
import { answerConfigDigest } from "@edgehero/pi-dispatch/answerer";
import { HOST_LOOK_COUNTS_MS, KNOWLEDGE_LIMITS, isSourceRef, memberOf, outOfSightIn, ownsMember, sourceKey } from "@edgehero/pi-dispatch/knowledge";
import { noteFrom } from "@edgehero/pi-dispatch/knowledge-notes";
import { planStandingAnswerAdd, readStandingAnswers, standingAnswerId, standingAnswersPlan } from "./answerer-actions.mjs";
import { SOURCE_WHY_WORDS } from "./words.mjs";

/** What a page sends back of an answer it drew, so an answer that changed since is never agreed to unread. */
export const answerSeen = (answer) => answerConfigDigest(answer).slice(0, 24);

const quoted = (text) => { const chars = [...String(text).replace(/\s+/gu, " ").trim()]; return chars.length <= 120 ? chars.join("") : `${chars.slice(0, 119).join("")}…`; };
const ago = (ms) => (ms < 3_600_000 ? "within the last hour" : ms < 86_400_000 ? `${Math.floor(ms / 3_600_000)} h ago` : `${Math.floor(ms / 86_400_000)} d ago`);

/**
 * The sources a person named, as references: a path of the answer's own repository or folder, or a whole `{ repo | folder, path }`. A line of
 * the form is a path, or another member of the answer's projects, a space and a path (`github:acme/docs docs/guide.md`). `{ sources }`
 * or a refusal. A file of no project the answer is for is refused, since no worker would ever look at it.
 */
export function sourceRefs(value, { about, projects, owned }) {
  const list = typeof value === "string" ? value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean) : value ?? [];
  if (!Array.isArray(list)) return { refusal: "Name the source files as paths, one a line." };
  const members = (owned ?? []).filter((project) => projects.includes(project.id)).flatMap((project) => project.members ?? []);
  const refOf = (line) => {
    const other = members.find((member) => line.toLowerCase().startsWith(`${member.toLowerCase()} `));
    return other === undefined ? { ...about, path: line } : { ...(other.startsWith("/") ? { folder: other } : { repo: other }), path: line.slice(other.length + 1).trim() };
  };
  const refs = list.map((one) => (typeof one === "string" ? refOf(one.trim()) : one));
  if (refs.length > KNOWLEDGE_LIMITS.sources) return { refusal: `An answer rests on at most ${KNOWLEDGE_LIMITS.sources} files; name fewer.` };
  const unseen = outOfSightIn({ sources: refs });
  if (unseen !== null) return { refusal: `${unseen} Nothing was changed.` };
  const bad = refs.findIndex((ref) => !isSourceRef(ref) || ref.sha !== undefined);
  if (bad >= 0) return { refusal: `Source ${bad + 1} is no file's path inside a repository or a folder, such as docs/testing.md.` };
  if (new Set(refs.map(sourceKey)).size !== refs.length) return { refusal: "The same source file is named twice." };
  if (owned === null) return refs.length === 0 ? { sources: refs } : { refusal: "The projects file could not be read, so whose files these are is not known. Nothing was changed." };
  const stray = refs.find((ref) => !owned.some((project) => projects.includes(project.id) && ownsMember(project, memberOf(ref))));
  if (stray) return { refusal: `${stray.path} is in ${memberOf(stray)}, which none of the answer's projects has. No worker would look at it again.` };
  return { sources: refs };
}

/**
 * Source references with the ids their files have now: `{ sources, lines }` or a refusal. `rows` are the kept looks of each, by `sourceKey`, `ask`
 * the ask that was answered or not. `was(ref)` is `{ sha, at }`, what a note or a draft recorded and when, null for a file a person named. A file that is
 * gone, or that nobody could read, is refused by name; with `leave`, for the files a sent draft cited and no person named, it is left off and said.
 *
 * WHICH LOOK COUNTS. The one this preview asked for, where a host read the file for it: a host that tried and could not has answered the
 * ask as well, with what it read before, and that is no look of now. Else the newest kept look that is newer than what the run recorded,
 * so a change a worker knows of is said although no worker answers now. Else what the run recorded.
 */
export function sourcesNow(refs, { looks, ask, now, was = () => null, leave = false }) {
  const sources = [];
  const lines = [];
  for (const { sha: _sha, ...ref } of refs) {
    const rows = looks?.get(sourceKey(ref)) ?? [];
    const read = rows.filter((row) => Number.isSafeInteger(row.at)).sort((a, b) => b.at - a.at);
    const fresh = read.find((row) => row.ask === ask && ask !== null && row.why === null);
    const recorded = was(ref);
    const before = recorded?.sha ?? null;
    const row = fresh ?? read.find((one) => recorded === null || one.at > recorded.at) ?? null;
    if (leave && ((row !== null && row.sha === null) || (row === null && before === null))) {
      lines.push(`The draft cites ${ref.path}, which ${row === null ? `could not be read${whyWords(rows)}` : "is not there any more"}: the answer does not rest on it, so a change of it holds nothing back.`);
      continue;
    }
    if (row !== null && row.sha === null) return { refusal: `${ref.path} is not in ${memberOf(ref)} any more. Take it off the answer, or name the file that says it now.` };
    if (row === null) {
      if (before === null) return { refusal: `${ref.path} in ${memberOf(ref)} could not be read, so which file this is stays unknown${whyWords(rows)}. A worker that has access reads it; try again when one is running.` };
      sources.push({ ...ref, sha: before });
      lines.push(`Rests on ${ref.path} at ${before.slice(0, 7)}, as it was read then. It could not be read again just now.`);
      continue;
    }
    sources.push({ ...ref, sha: row.sha });
    const when = fresh ? "" : `, last read ${ago(now - row.at)}`;
    lines.push(before !== null && before !== row.sha
      ? `Rests on ${ref.path}, which CHANGED since it was read (${before.slice(0, 7)}, now ${row.sha.slice(0, 7)}${when}). Check that the answer still holds: confirming agrees to it with the file as it is now.`
      : `Rests on ${ref.path} at ${row.sha.slice(0, 7)}${when}.`);
    // Each host has its own copy of a folder, and one that differs holds the answer back again at its next look.
    const other = ref.folder === undefined ? undefined : read.find((one) => one.sha !== row.sha && one.host !== row.host && row.at - one.at <= HOST_LOOK_COUNTS_MS);
    if (other) lines.push(`${other.host} has another copy of ${ref.path}${other.sha === null ? ", without that file" : ` (${other.sha.slice(0, 7)})`}, and this is ${row.host}'s. The answer is held back again until the copies agree.`);
  }
  return { sources, lines };
}

const whyWords = (rows) => { const last = [...rows].filter((row) => row.why).sort((a, b) => b.triedAt - a.triedAt)[0]; return last ? ` (${SOURCE_WHY_WORDS[last.why] ?? "the read failed"})` : ""; };

/** `reviewAfterDays` as a form sends it: nothing for never, or a refusal. */
export function reviewDaysOf(value) {
  if (value === undefined || value === null || value === "") return { days: null };
  const days = typeof value === "string" && /^[0-9]{1,4}$/.test(value.trim()) ? Number(value) : value;
  if (!Number.isInteger(days) || days < KNOWLEDGE_LIMITS.reviewMin || days > KNOWLEDGE_LIMITS.reviewMax) return { refusal: `Look at it again after ${KNOWLEDGE_LIMITS.reviewMin} to ${KNOWLEDGE_LIMITS.reviewMax} days, or leave it empty for never.` };
  return { days };
}

/** What a first answer with one of these fields does to a file that was older. */
const versionLines = ({ beforeText, afterText }) => {
  const [before, after] = [beforeText, afterText].map((text) => JSON.parse(text).version ?? 1);
  return after > before ? [`The triggers file goes to version ${after}. A worker, receiver or poller of an earlier release does not read that: upgrade every machine first.`] : [];
};
const reviewLine = (days, sources) => (days === null ? (sources.length === 0 ? "No file and no review date: nothing asks for it again." : "No review date: only a changed file asks for it again.") : `You are asked again after ${days} days.`);
/** Who reads it once it is adopted: a person's own words, for what a Confirm opens. */
export const READERS_LINE = "Answer drafts and the project's council may cite these exact words, and jobs whose automation reads what the project knows get them in a file.";

/** Adopt an answer, a person's own or one that was given: `planStandingAnswerAdd` with this console's facts, and lines that say them. */
export function planAnswerAdopt({ params, sources, lines, adopted, days, paths, fs, now, versions = {}, kind = "standing-answer-add" }) {
  const facts = { ...(sources.length > 0 && { sources }), adopted, ...(days !== null && { reviewAfterDays: days }) };
  const got = planStandingAnswerAdd({ params, paths, fs, now, facts, versions });
  if (!got.plan) return got;
  const answer = got.plan.answer;
  return { plan: { ...got.plan, kind, title: "Adopt this answer?", summary: [`Adopt "${quoted(answer.title)}" for ${answer.projects.join(", ")}, about ${memberOf(answer)}`, ...lines, reviewLine(days, sources), READERS_LINE, ...versionLines(got.plan)] } };
}

/**
 * Agree again to an answer the triggers file holds, as it is or with its words, files or review age changed. `seen` is `answerSeen` of the
 * answer the page drew. `adoptedAt` of an older answer stays as it is, beside the new `adopted`, which is the one read.
 */
export function planAnswerReconfirm({ id, seen, change = {}, sources, lines, adopted, days, paths, fs, versions = {} }) {
  const read = readStandingAnswers({ paths, fs, versions });
  if (read.refusal) return read;
  const held = read.raw.standingAnswers ?? [];
  const at = held.findIndex((a) => a.id === id);
  if (at < 0) return { refusal: "This answer is not in the triggers file any more. Reload the page." };
  const before = held[at];
  if (answerSeen(before) !== seen) return { refusal: "This answer changed since the page was drawn. Reload it and read the answer again. Nothing was changed." };
  const title = change.title === undefined ? before.title : String(change.title).trim();
  const text = change.text === undefined ? before.text : String(change.text);
  const edited = title !== before.title || text !== before.text;
  const { sources: _s, reviewAfterDays: _r, ...kept } = before;
  const next = { ...kept, title, text, ...(sources.length > 0 && { sources }), adopted: { ...adopted, ...(before.adopted?.from !== undefined && { from: before.adopted.from }) }, ...(days !== null && { reviewAfterDays: days }) };
  // An answer whose words changed is another answer: its own id would otherwise stand in the way of adopting the older words again.
  if (edited && /^sa-[0-9a-f]{24}$/.test(before.id)) next.id = standingAnswerId(next);
  if (held.some((a, i) => i !== at && a.id === next.id)) return { unchanged: "An answer with these exact words is adopted for these projects already." };
  const plan = standingAnswersPlan({ kind: "knowledge-reconfirm", answer: next, text: read.text, raw: read.raw, standingAnswers: held.map((a, i) => (i === at ? next : a)), paths, versions });
  if (plan.refusal) return plan;
  return { plan: { ...plan, id, title: edited ? "Change this answer?" : "Agree to this answer again?", summary: [`${edited ? "Change" : "Agree again to"} "${quoted(before.title)}" for ${before.projects.join(", ")}`, ...lines, reviewLine(days, sources), ...(edited ? ["An answer draft that waits under a rule of these projects ends, since what it may cite changed."] : []), READERS_LINE, ...versionLines(plan)] } };
}

/** Drop a note: it is gone, and the same words about the same files are not proposed again for a while. */
export function planNoteDismiss(note) {
  return { plan: { kind: "knowledge-dismiss", target: `${note.project}:${note.id}`, note: { project: note.project, id: note.id }, title: "Dismiss this note?", summary: [`Dismiss "${quoted(note.title)}", which ${noteFrom(note.runId)} proposed for ${note.project}`, "No job reads it. The same note is not asked about again for 30 days."] } };
}
