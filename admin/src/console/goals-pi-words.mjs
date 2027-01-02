/**
 * A change pi would make to the goals, in words (issue #1674, the WorkGoals card): as the page's rows have it and as a line of a preview. A goal's name and a task's title are a person's or a stranger's words, so
 * nothing here is markup: the page escapes a row, and a preview's line is escaped here.
 */
import { escapeInterpreted } from "../panel.mjs";
import { dayWords } from "./goal-part.mjs";

/** Words of a session in quotes that they can't end themselves, so that no name and no sentence of its reads as the console's own (issue #1912). */
export const quoted = (text) => `“${String(text).replace(/[“”„‟"]/g, "'")}”`;
/** A session's changes with each name it gave in quotes, for words about them and never for what is made. */
export const quotedChanges = (changes) => changes.map((c) => (c.k === "new" ? { ...c, name: quoted(c.name) } : c));

/**
 * `{ head, note, said? }` of a change: what it does, what was so before, and the sentence a session gave a goal, in quotes and apart from what the console says.
 * `name(id)` a goal's name as it will be, `was(id)` as it is, `goal(id)` its record as it is, `task(ref)` a task's words, `at(ref)` the goal a task is for now, null for none and
 * undefined where nobody asked, `helps` what a goal that is made helps.
 */
export function changeWords(c, { name, was = name, goal = () => undefined, task = (ref) => ref, at = () => undefined, today }, helps = []) {
  const listed = (words) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);
  if (c.k === "new") return { head: `New ${helps.length > 0 ? "subgoal" : "goal"}: ${c.name}`, note: [helps.length > 0 ? `Helps ${listed(helps.map(name))}.` : null, ...factsOfNew(c, { today, listed })].filter((w) => w !== null).join(" ") || null, ...(c.for !== undefined && { said: quoted(c.for) }) };
  if (c.k === "help") return { head: `${name(c.goal)} helps ${name(c.on)}`, note: null };
  if (c.k === "join") return { head: `${was(c.goal)} becomes part of ${name(c.on)}`, note: `${was(c.goal)} ends, and what is for it goes along.` };
  if (c.k === "name") return { head: `${was(c.goal)} is called ${c.name}`, note: null };
  if (c.k === "day") { const day = goal(c.goal)?.day; return { head: `${name(c.goal)} by ${dayWords(c.day, today)}${day === undefined || day === null ? "" : `, not ${dayWords(day, today)}`}`, note: day === undefined || day === null ? "It had no day." : null }; }
  const old = at(c.ref);
  return c.goal === null ? { head: `${task(c.ref)} stays without a goal`, note: null } : { head: `${task(c.ref)} belongs to ${name(c.goal)}`, note: old === undefined ? null : old === null ? "It had no goal." : `It was for ${was(old)}.` };
}

/** What a goal that is made has beside its name (issue #1912): a session may propose its day and what belongs to it. */
const factsOfNew = (c, { today, listed }) => [
  c.day === undefined ? null : `By ${dayWords(c.day, today)}.`, c.projects === undefined ? null : `For ${listed(c.projects)}.`, c.label === undefined ? null : `Every open task with the label ${c.label} is for it.`,
];

/** The same as one line of a preview, over goals' records: `goals` as they will be, `before` as they are. `back` of an Undo, which says what is taken back and not what is made. */
export function changeText(c, { goals, before, today }, { back = false } = {}) {
  const of = (map) => (id) => (map.get(id) ?? goals.get(id) ?? before.get(id))?.name ?? (c.goal === id && c.k === "new" ? c.name : "a goal that is gone");
  const { head, note, said } = changeWords(c, { name: of(goals), was: of(before), goal: (id) => (back ? undefined : before.get(id)), today });
  return escapeInterpreted(back || c.k === "day" ? head : [head, ...(note === null ? [] : [note.replace(/\.$/, "")]), ...(said === undefined ? [] : [`What it is for: ${said}`])].join(". "));
}
