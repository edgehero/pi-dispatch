/**
 * A project's council settings in the WorkProjectCouncilCalm card's words (issue #1242): what each kind of request is, what each
 * mode does, and what a change of any part of them does, a line each. The page, its preview and the fleet chat's card all say a
 * change through this one module, over what `councilChange` found (worker, council-change.mjs): the words never judge whether
 * something narrows, they say it.
 */
import { COUNCIL_MANDATE_GATES, councilOn, councilSettingsDigest } from "@edgehero/pi-dispatch/council-settings";
import { formatMicros, parseUsdMicros } from "@edgehero/pi-dispatch/money";
import { listed } from "./words.mjs";

/** What a council may be given to decide, in the card's order: each word of the mandate, its name, what it covers, and how a sentence names its requests. */
export const COUNCIL_KINDS = Object.freeze([
  ["convention", "Conventions", "how this repository does things: commands, names, layout", "convention"],
  ["how-to", "How-to", "what the docs or the code already show", "how-to"],
  ["decided", "Already decided", "what an earlier decision or a standing answer settles", "already decided"],
  ["scope", "Scope", "how much of an issue to do in one run", "scope"],
  ["budget-raise", "A raise within the cap", "more money, up to what the automation declares", "budget raise"],
  ["roadmap", "Roadmap", "a move into or out of Now, dropping an item, a change of goals", "roadmap"],
  ["product", "Product", "what customers get or pay for", "product"],
].map(([word, label, what, named]) => Object.freeze({ word, label, what, named, gate: COUNCIL_MANDATE_GATES.includes(word) })));
const kindOf = (word) => COUNCIL_KINDS.find((kind) => kind.word === word) ?? null;
/** A mandate's word as a sentence names its requests; one this release has no words for by itself. */
export const councilKindNamed = (word) => kindOf(word)?.named ?? String(word);

/** Each mode's name and what it does. `decide` has a press of its own (council-door.mjs): no change of the settings goes there. */
export const COUNCIL_MODE_WORDS = Object.freeze({
  off: ["Off", "every request comes straight to you"],
  advise: ["Advise", "its vote marks the recommended choice, and you decide"],
  shadow: ["Shadow", "it records what it would settle, and you decide"],
  decide: ["Decide", "it settles by itself what it may, and the rest comes to you"],
});
const modeName = (mode) => COUNCIL_MODE_WORDS[mode]?.[0].toLowerCase() ?? String(mode);

/** A stored amount as a page writes it. */
export const usdOf = (text) => { try { return `$${formatMicros(parseUsdMicros(text, "cap"))}`; } catch { return String(text); } };
export const minutesOf = (n) => `${n} minute${n === 1 ? "" : "s"}`;
const HOW = Object.freeze({ narrows: ": this narrows it", widens: ": this widens it" });
const plural = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** What became of the members, a line each: who comes, who goes, who is another model or looks for something else. */
function memberLines(from, to) {
  const [a, b] = [from ?? [], to ?? []];
  const of = (list, role) => list.find((m) => m.role === role) ?? null;
  if (a.length === 0 && b.length > 0) return [`${b.length} members vote, and all of them have to choose the same: ${listed(b.map((m) => `${m.role} on ${m.model}`))}`];
  const lines = [];
  for (const m of b) if (of(a, m.role) === null) lines.push(`${m.role} joins, on ${m.model}: one more has to agree, and each council costs more`);
  for (const m of a) if (of(b, m.role) === null) lines.push(`${m.role} leaves: one fewer has to agree`);
  for (const m of b) {
    const was = of(a, m.role);
    if (was === null) continue;
    if (was.model !== m.model) lines.push(`${m.role} votes on ${m.model}, where it was ${was.model}`);
    if ((was.looksFor ?? null) !== (m.looksFor ?? null)) lines.push((m.looksFor ?? null) === null ? `${m.role} no longer looks for anything of its own` : `${m.role} looks for something else: ${m.looksFor}`);
  }
  return lines.length > 0 ? lines : ["Its members are listed in another order"];
}

const went = (what, from, to, how) => [from === null ? `${what} is ${to}` : `${what} goes from ${from} to ${to}${HOW[how] ?? ""}`];
const LINES = Object.freeze({
  mode: ({ from, to, how }, { starts }) => {
    const does = COUNCIL_MODE_WORDS[to]?.[1];
    if (to === "off") return [`The council is off: ${does}`];
    return [from === "off" ? `${starts ? "It starts, in" : "In"} ${modeName(to)}: ${does}` : `From ${modeName(from)} to ${modeName(to)}${HOW[how] ?? ""}. ${String(does).replace(/^./, (c) => c.toUpperCase())}`];
  },
  members: ({ from, to }) => memberLines(from, to),
  rounds: ({ to }) => [to === 2 ? "It votes in 2 rounds: in the second each member has read the others' first votes" : "It votes in 1 round: no member reads the others' votes"],
  // Lower is no narrowing: each council takes less of the day, so near its end one more starts (council-change.mjs).
  maxCostUsd: ({ from, to, how }, { starts = true } = {}) => went("A council's cap", from === null ? null : usdOf(from), usdOf(to), how).map((line) => (from !== null && how === "asks" && starts ? `${line}: each stops sooner, and more of them fit in a day` : line)),
  dayUsd: ({ from, to, how }) => went("A day's cap", from === null ? null : usdOf(from), usdOf(to), how),
  maxMinutes: ({ from, to, how }) => went("A council's time", from === null ? null : minutesOf(from), minutesOf(to), how),
  "mandate.classes": ({ how, words }) => [how === "widens" ? `It may decide ${listed(words.map(councilKindNamed))} requests too: this widens its mandate` : `It no longer decides ${listed(words.map(councilKindNamed))} requests, they come to you: this narrows its mandate`],
  "mandate.gates": (change) => LINES["mandate.classes"](change),
  // Counted and never quoted: the diff shows an operator the words, and a line may be shown where they are not.
  notes: ({ from, to }) => [to === null ? "Your decision notes are taken out" : `Your decision notes ${from === null ? "are" : "change, to"} ${Array.from(to).length} characters. Each member's provider reads them`],
  decisionModel: ({ to }) => [to === null ? "It has no decision model any more" : `${to} says which kind each request is, and its provider reads them`],
});

/** Each part of a change, in words, in the settings' order: `councilChange`'s answer. A part this has no words for is named. */
export function councilChangeLines(change, { starts = true } = {}) {
  return change.changes.flatMap((c) => (Object.hasOwn(LINES, c.field) && (!c.field.startsWith("mandate") || Array.isArray(c.words)) ? LINES[c.field](c, { starts }) : [`Its ${c.field} changes`]));
}
/** The same for a banner, which is read in passing: the first of them, each cut to a line or two, and how many more there are. */
export function councilBannerLines(change) {
  const lines = [...councilChangeLines(change, { starts: typeof change.noStart !== "string" }), ...(typeof change.ended === "string" ? [change.ended] : [])].map((line) => (line.length > 240 ? `${line.slice(0, 239).trimEnd()}…` : line));
  return lines.length > 4 ? [...lines.slice(0, 3), `and ${lines.length - 3} more changes`] : lines;
}

/**
 * What a council of these settings can never do as they stand, in its page's words: an empty mandate, or one that nothing can be found
 * inside. Each sends every request to a person, which somebody who just turned it on would not expect. `classifies` is false where the
 * decision model it names is none here, null where nobody could look.
 */
export function councilIdleLines(c, { classifies = null, starts = true } = {}) {
  if (!councilOn(c)) return [];
  // Where no council starts there are no votes to have as advice either.
  if (c.mandate.classes.length + c.mandate.gates.length === 0) return [starts ? "It may decide nothing yet, so it sends every request to you, with its votes as advice" : "It may decide nothing yet: each switch under What it may decide is off"];
  if (c.decisionModel === null) return ["It has no decision model, so nothing says which kind a request is and every one still comes to you"];
  return classifies === false ? [`${c.decisionModel} is no decision model this console knows, so nothing says which kind a request is and every one still comes to you`] : [];
}

/**
 * Why no council starts on these settings, as one sentence, or null where one can: no notes of the person's, or a cap below what
 * one on these models needs to start (`cost`, `councilCostOf`). Said first wherever it is true, since nothing else about them matters until
 * it is not. How many earlier choices the members need is the record's to say, and the first few requests bring them by themselves.
 */
export function councilNoStart(c, cost = null, { person = "you" } = {}) {
  if (!councilOn(c)) return null;
  const why = [...(c.notes === null ? [`it has none of ${person === "you" ? "your" : "a person's"} decision notes`] : []), ...(cost?.holds === "none" ? [`${usd(cost.capMicros)} is too little to start one on these models, which takes ${upTo(cost.startMicros)}`] : [])];
  return why.length === 0 ? null : `No council starts yet: ${why.join(", and ")}. Until then every request comes to ${person}`;
}

/**
 * What else a change does to the council that is there: its record, and one that waits or votes now. `live` is `{ running, counted, agreed }`
 * (council-live.mjs), null where it could not be read; what is not there to lose is not said.
 */
export function councilEffectLines({ restarts, moved, undecides = false }, live) {
  if (!moved) return [];
  const stopped = undecides ? ["It stops deciding: it is another council then, in shadow until you let it decide again"] : [];
  const record = !restarts || live?.counted === 0 ? [] : [live === null ? "Its shadow record, where it has one, starts again" : `Its shadow record starts again: ${plural(live.counted, "request")} counted so far, ${live.agreed} agreed, and those were another council's`];
  const running = live?.running === 0 ? [] : [live === null ? "A council that waits or votes now ends, and its request comes to you" : live.running === 1 ? "The council that waits or votes now ends, and its request comes to you" : `The ${live.running} councils that wait or vote now end, and their requests come to you`];
  return [...stopped, ...record, ...running];
}

/** What turning a council off at once ended, for its banner: the ones that waited or voted then, or null where none did. */
export function councilEndedLine(live) {
  if (live === null) return "A council that waited or voted then has ended, and its request comes to you";
  if (live.running === 0) return null;
  return live.running === 1 ? "The council that waited or voted then has ended, and its request comes to you" : `The ${live.running} councils that waited or voted then have ended, and their requests come to you`;
}

const usd = (micros) => `$${formatMicros(micros)}`;
/** An amount in whole cents, up: what a person would type. */
const centsUp = (micros) => Math.ceil(micros / 10_000) * 10_000;
const upTo = (micros) => usd(centsUp(micros));
/** An amount a cap has to be to hold `micros`, as the form's field takes it. */
export const capFor = (micros) => formatMicros(centsUp(micros));

/**
 * What its votes may need of the cap (`councilCostOf`): the cap is the most one costs, and whether it is enough. `set` is the same for five questions a run
 * asks together (issue #1566), said only where the cap holds one question and not those.
 */
export function councilCostLines(cost, { starts = true, set = null } = {}) {
  const cap = usd(cost.capMicros);
  const most = starts ? `One council costs at most ${cap}, its cap` : `Once they start, one costs at most ${cap}, its cap`;
  if (cost.holds === "none") return [];
  if (cost.holds === "unknown") return [most, `What ${listed(cost.unknown.slice(0, 5))} may cost is not known here, so whether ${cap} holds its ${cost.calls} votes is not known either`];
  const five = set?.holds === "none" ? ["Five questions asked together are more than that cap holds, so a council of such a set would not start"] : set?.holds === "part" ? ["Five questions asked together may need more than that cap: such a council can stop halfway as failed"] : [];
  if (cost.holds === "all") return [`${most}, and that holds its ${cost.calls} votes on these models`, ...five];
  return [`${most}. That may not hold its ${cost.calls} votes: it can stop halfway as failed, and what its votes cost is spent`];
}
/** What a cap that holds every vote would be, for the line with the press that puts it in the form. */
export const councilEnoughLine = (micros) => `${upTo(micros)} holds every vote on these models, each counted at its longest`;

/** The word a page's form carries for a project that had no council when it was drawn. */
export const NO_COUNCIL_DIGEST = "none";
/** The settings as a page was drawn from them, in one word its form sends back. */
export const councilDrawn = (council) => (council ? councilSettingsDigest(council) : NO_COUNCIL_DIGEST);
