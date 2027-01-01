/**
 * What a preview says before anything is opened (issue #1706, the WorkConfirmCalm card): a question, at most four short
 * lines under it, and a button that says the same thing with the most it may pay. Everything a preview said before
 * stands whole under Every detail (`confirm-view.mjs`), so nothing here may be the only place that says a thing.
 *
 * WHERE THE WORDS COME FROM. `PREVIEW_ASKS` (`preview-asks.mjs`) has one entry for each action, `ask(q, go, say, back)`:
 *   - `q`, the question without its mark: a string, a function of the preview, or null for the planner's own first line,
 *     cut to what a question needs (`plainTitle`);
 *   - `go`, the button's words, or null for the action's own (`confirmLabel`);
 *   - `say`, its lines `[icon, words, small]`, the most telling first, or a function that answers them (a null is left out);
 *   - `back`, the Undo line's `[words, small]`, or null for the action's own sentence where that is short enough. One that
 *     says "No Undo" is used only where there is none.
 *
 *   - `changed`, for an act that changes values: the composer says which, out of the planner's own lines (`changesIn`).
 *
 * WHAT NO ENTRY CAN FORGET. The composer adds these itself: what it may cost (out of the reserve, or out of the
 * button's own words), what it lets a job do more (`widens`), how many jobs in line it refuses, and, last and always, whether there is an Undo. They have
 * their places first; an entry's own lines fill what is left of the four (`room` where an entry's card draws more), and the rest of them stands under Every detail.
 * `console-preview-ask.test.mjs` goes over every action of the console and holds all of it.
 *
 * REJECTED: writing the words in each planner. A planner's lines are also what an agent's tool result, the Assistant's
 * card and the TUI's dialog say, which need the whole; and 41 files would each have their own idea of short.
 */
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { PREVIEW_ASKS } from "./preview-asks.mjs";

export const ASK_LIMITS = Object.freeze({ lines: 4, question: 96, button: 60, words: 64, small: 96 });

/** An item's key without its forge and owner: `github:acme/web#491` is `web#491`. A folder's task is `ops-1` everywhere. */
export const shortRef = (text) => String(text).replace(/\blocal:([\w.-]+)#(\d+)/g, "$1-$2").replace(/\b(?:github|gitlab|azure|forgejo|gitea|bitbucket):(?:[^\s/#]+\/)*([\w.-]+[#!]\d+)/g, "$1").replace(/(^|\s)(?:[\w.-]+\/)+([\w.-]+#\d+)/g, "$1$2");

/** A planner's first line as a question's words: no aside in brackets, nothing after a colon, a semicolon or its price. */
export function plainTitle(text) {
  return shortRef(String(text ?? "")).replace(/ \([^()]*\)/g, "").replace(/[;:] .*$/s, "").replace(/,? (?:for )?(?:up to|at most) \$[\d.]+.*$/s, "").replace(/, as [\w.-]+$/, "").trim();
}

const cut = (text, max) => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`);
const valueOf = (v, ask) => (typeof v === "function" ? v(ask) : v);

/** The button's money: what `paidLabel` and its kin say, with a comma where they say "for". */
const moneyIn = (label) => /(?:^|[\s,])((?:for )?(?:up to|at least) \$[\d.,]+(?: and \$[\d.,]+)?(?: (?:each|a day))?|\(reserve unknown\)|\(zero-rated\)|no dollar reserve \(subscription\)|1 job slot)/.exec(label);
export const buttonWords = (label) => String(label).replace(/ for (up to|at least) \$/, ", $1 $");
const plainGo = (label) => { const m = moneyIn(label); return (m === null ? String(label) : String(label).slice(0, m.index)).replace(/[\s,]+$/, ""); };

/** The line about money, or null where the act spends nothing and starts nothing that does. */
function costLine(label, reserve) {
  if (reserve?.invalid) return ["attention", "It will not start", "the setting for a job's dollars can't be read"];
  if (reserve?.onCredit) return ["spend", "It may use the plan's included credit", buttonWords(label).replace(/^[^,]*, /, "")];
  const said = moneyIn(label)?.[1] ?? null;
  if (said === null) return reserve && Number.isSafeInteger(reserve.dollarsMicros) && reserve.dollarsMicros > 0 ? ["spend", `It may pay $${formatMicros(reserve.dollarsMicros)}`, ""] : null;
  if (said === "(reserve unknown)") return ["spend", "What it may pay is not known", "its own data could not be read"];
  if (said === "(zero-rated)") return ["spend", "It pays nothing", "its model is free"];
  if (said === "1 job slot") return ["spend", "No limit in dollars holds it", "none is set for a job here"];
  if (said.startsWith("no dollar")) return ["spend", "It pays no dollars", "it runs on a plan"];
  return ["spend", `It may pay ${said.replace(/^for /, "").replace(/^up to /, "")}`, ""];
}

/** The Undo line: `back` where the entry has one, else the action's own sentence where it is short. */
function undoLine(back, undo, undoable) {
  // An entry's "No Undo" is for the preview that has none: a run in line can be cancelled again, one that began cannot. And its way
  // back is for the preview that has one: an answer in a resident's own inbox is not withdrawn, and a file that never was not put back.
  const stands = Array.isArray(back) && (/^No Undo/.test(back[0]) ? !undoable : undoable || !/^(?:Undo|Withdraw|You can take (?:it|each) back|There is an Undo)\b/.test(back[0]));
  const [words = null, small = null] = stands ? back : [null, null];
  const own = String(undo ?? "").replace(/^No undo: /, "").replace(/\.$/, "");
  return ["rerun", words ?? (undoable ? "There is an Undo" : "No Undo"), small ?? (own.length <= ASK_LIMITS.small ? shortRef(own) : "")];
}

/** What an act changes, as its planner says it a line each (`Turns: 30 to no limit.`): `[{ label, value }]`, without the lines that explain, which begin with other words or run on. */
export function changesIn(summary) {
  const out = [];
  for (const line of summary.slice(1)) {
    // A row's fields on one line (`trigger row 1 (label) flow: triage to review, memory: - to 6g`), each that changes.
    const fields = /^trigger row \d+ \([\w -]+\) (.+)$/.exec(line);
    if (fields !== null) {
      for (const f of fields[1].split(/, (?=[\w.]+: )/)) {
        const [, name, from, to] = /^([\w.]+): (.{1,80}?) to (.{1,80})$/.exec(f) ?? [];
        if (name !== undefined && from !== to) out.push({ label: name.replace(/([a-z])([A-Z])/g, (_, a, b) => `${a} ${b.toLowerCase()}`).replace(/^\w/, (c) => c.toUpperCase()), value: `${from === "-" ? "not set" : from} to ${to === "-" ? "not set" : to}` });
      }
      continue;
    }
    const m = /^((?:[A-Z][\w -]{0,28}|run\.\w+)): ([^\n]{1,160}?)\.?$/.exec(line);
    // The first of a name is what changes; a second one explains what that means (`Turns: no limit. A run goes on until ...`, after a row's `maxTurns: 30 to none`).
    if (m === null || /^(?:This |No longer$|Now$|Undo$|Agent|Person|Only |Stamps )/.test(m[1]) || out.some((c) => c.label === m[1] || c.label.toLowerCase().endsWith(` ${m[1].toLowerCase()}`))) continue;
    out.push({ label: m[1], value: m[2].replace(/\. .*$/s, "") });
  }
  return out;
}
/** Those as the preview shows them: the one value large, as `[from, to]`, or a line that names the first and what else changes. */
function changedOf(summary) {
  const all = changesIn(summary);
  if (all.length === 0) return { change: null, line: null };
  const [from, to] = all[0].value.split(/ to (?!the |a |an )/);
  if (all.length === 1 && to !== undefined && all[0].label.length + all[0].value.length <= 44) return { change: [`${all[0].label}: ${shortRef(from)}`, shortRef(to)], line: null };
  const first = `${all[0].label}: ${all[0].value}`;
  const rest = all.slice(1).map((c) => `${c.label}: ${c.value}`).join("; ");
  return { change: null, line: first.length <= ASK_LIMITS.words ? ["config", first, rest] : ["config", all[0].label + (all.length > 1 ? `, and ${all.slice(1).map((c) => c.label).join(", ")}` : ""), all[0].value] };
}
/** What it lets a job do more, in the planner's own words; the first where there are several, and how many more. */
function widerSmall(summary) {
  const all = summary.map((line) => /^This widens [^.:]*[.:] (?:[A-Z][^.:]{0,40}: )?(.+?)(?:\. [A-Z].*)?\.?$/s.exec(line)?.[1]).filter(Boolean);
  if (all.length === 0) return "";
  const more = all.length > 1 ? `, and ${all.length - 1} more` : "";
  return `${cut(shortRef(all[0]), ASK_LIMITS.small - more.length)}${more}`;
}
/** That the file it writes is one an older machine cannot read, as the planners say it, or null. */
const olderLine = (said) => (/(?:earlier release does not read that|from before this release refuses it whole)/.test(said) || (/^Stamps the file version \d/m.test(said) && !/ reads? what this (?:change|automation) needs/.test(said)) ? ["attention", "Upgrade every machine first", "an older one can't read this file"] : null);
/** The jobs in line it refuses, or null where it refuses none, or the entry says so itself. */
function refusedLine(said, own) {
  const n = Number(/refuses (\d+) (?:of this trigger's )?jobs? in line/.exec(said)?.[1] ?? 0);
  return n === 0 || own.some((l) => / in line would be refused/.test(l[1])) ? null : ["attention", `${n === 1 ? "1 job in line is" : `${n} jobs in line are`} refused by it`, "before it spends anything"];
}

/**
 * The words of one preview: `{ title, lines, go, change }`. `out` is the planner's answer, `label` the action's own
 * button, `subject` the task it is about, `{ ref, text }`: its short reference and, for an operator's page alone, its title
 * where the console keeps one. A short title takes the reference's place in the question, which then stands under it.
 */
export function askOf(name, { out = {}, body = {}, label = "Confirm", undo = null, undoable = false, widens = false, paid = false, subject = null } = {}) {
  const entry = PREVIEW_ASKS[name];
  if (entry === undefined) throw new Error(`preview-ask: ${name} has no words of its own`);
  const summary = (Array.isArray(out.summary) ? out.summary : []).map(String);
  const said = summary.join("\n");
  const plan = out.plan ?? out.payload?.plan ?? {};
  const more = widens || /^This widens /m.test(said);
  const ask = { out, body, plan, said, p: out.payload ?? {}, input: out.payload?.input ?? {}, t: plainTitle(summary[0] ?? name), label: plainGo(label), on: subject?.ref ?? null, undoable, n: Array.isArray(out.targets) ? out.targets.length : 0, has: (re) => re.test(said), pick: (re) => re.exec(said)?.[1] ?? null, host: String(body.host ?? out.payload?.host ?? out.target ?? "the machine") };
  const question = shortRef(valueOf(entry.q, ask) ?? ask.t);
  const go = valueOf(entry.go, ask) ?? ask.label;
  const money = moneyIn(label)?.[0].trim() ?? null;
  const cost = paid || money !== null || out.reserve ? costLine(label, out.reserve) : null;
  const says = (valueOf(entry.say, ask) ?? []).filter(Boolean);
  const changed = entry.changed === true ? changedOf(summary) : { change: null, line: null };
  const fixed = [olderLine(said), refusedLine(said, says), cost, more && entry.wide !== true ? ["shield", "It lets its jobs do more than now", widerSmall(summary)] : null].filter(Boolean);
  const own = [changed.line, ...says].filter(Boolean).slice(0, Math.max(0, (valueOf(entry.room ?? null, ask) ?? ASK_LIMITS.lines) - 1 - fixed.length));
  const lines = [...own, ...fixed, undoLine(valueOf(entry.back, ask), undo, undoable)].map(([icon, words, small]) => ({ icon, words: cut(String(words), ASK_LIMITS.words), small: cut(String(small ?? ""), ASK_LIMITS.small) }));
  const title = subject?.text ?? null;
  const titled = title !== null && title.length <= 60 && question.includes(subject.ref) ? question.replace(subject.ref, () => title) : question;
  return {
    title: `${cut(titled, ASK_LIMITS.question)}?`,
    about: titled !== question ? subject.ref : title,
    lines,
    go: `${go}${money === null || !/\$/.test(money) ? "" : `, ${money.replace(/^for /, "")}`}`,
    change: valueOf(entry.change, ask) ?? changed.change,
  };
}
