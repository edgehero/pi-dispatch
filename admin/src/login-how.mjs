/**
 * Why a login was taken and not another (issue #1778), in words: what a run, a waiting job and a preview say of the reason the worker kept (`parseHow` in its
 * login-pins.mjs). It is ids and words of a closed list there, so this is the one place that makes a sentence of it. `nameOf(id)` is what the reader may read of a login, and
 * `clock(ms)` how its page says a time, in UTC where it gives none.
 */
import { listed } from "./words.mjs";

/**
 * What a person called the login `id`, for a sentence of the machine `host`: `names` is `[{ id, host, name }]`, a row for each login that is known, `name` null for one nobody
 * named. A login of a list may be another machine's, so its one name anywhere will do; two machines with a login of that id and two names say none, and neither does a
 * machine that has a login of that id itself and no name for it.
 */
export function namedOn(names, id, host) {
  const of = names.filter((row) => row.id === id), here = of.filter((row) => row.host === host), all = [...new Set((here.length > 0 ? here : of).map((row) => row.name).filter((name) => typeof name === "string" && name !== ""))];
  return all.length === 1 ? all[0] : null;
}

/** The logins of a group as `names`, in the way it chooses: an order is said only where it is what decides. */
const atHours = (group) => ((group?.hours ?? []).length > 0 ? ", and at some hours another one first" : "");
export const groupNames = (group, names) => (names.length === 1 ? names[0] : `${group?.prefer === "room" ? `the one with the most room of ${listed(names)}` : names.join(", then ")}${atHours(group)}`);
/** The same as the start of a sentence. A name is a person's own text and an id is exact, so neither gets a capital here. */
export const groupLead = (group, names) => (names.length === 1 ? `Only ${names[0]}` : `${group?.prefer === "room" ? `The one with the most room of ${listed(names)}` : `First ${names.join(", then ")}`}${atHours(group)}`);
/** "a, b or c". */
export const oneOf = (names) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`);
/** Whether a group does not go by its order alone. */
export const goesOtherWay = (group) => group !== undefined && (group.prefer !== undefined || (group.hours ?? []).length > 0);

const PASSED_MAX = 4;
const WHY = Object.freeze({
  full: "is full",
  "less-room": "has less room",
  "as-much": "has as much room, and is later in the order",
  later: "comes later in the order",
  reserve: "has only what you keep back",
  cooling: "was just refused by its provider for this model",
  "signed-out": "is signed out",
  "not-known": "does not say how much it has left",
  "not-allowed": "is not for this work",
});
/** By what it was taken, or null where that is the order alone. */
export const byWords = (by) => ({ room: "it had the most room", hours: "its group puts it first at that hour", kept: "it had the most room when it was chosen" })[by] ?? null;
/**
 * `[{ id, why, until }]` as parts of a sentence, each `{ text }`, `{ login: id }` or `{ at: ms }`, so a page draws an id and a time as it draws every other: "claude-a is full until Fri
 * 09:00, and claude-c is not for this work". Empty for none. An end that is past at `now` is not said.
 */
export function passedParts(passed, { now = null } = {}) {
  // What is on no list with it is one reason, said once for all of them.
  const alone = (passed ?? []).filter((row) => row.why === "not-listed").map((row) => row.id), apart = alone.length === 0 ? [] : [[...alone.slice(0, PASSED_MAX).flatMap((id, i, all) => [...(i === 0 ? [] : [{ text: i < all.length - 1 || alone.length > PASSED_MAX ? ", " : " and " }]), { login: id }]), { text: `${alone.length > PASSED_MAX ? ` and ${alone.length - PASSED_MAX} more` : ""} can't take over from it: no list of next logins has them together` }]];
  const rows = (passed ?? []).filter((row) => Object.hasOwn(WHY, row.why)), said = rows.length > PASSED_MAX + 1 ? rows.slice(0, PASSED_MAX) : rows, more = rows.length - said.length;
  const lines = [...said.map((row) => [{ login: row.id }, { text: ` ${WHY[row.why]}` }, ...(row.why === "full" && Number.isSafeInteger(row.until) && (now === null || row.until > now) ? [{ text: " until " }, { at: row.until }] : [])]), ...(more > 0 ? [[{ text: `${more} more could not take it` }]] : [])];
  return [...lines.flatMap((line, i) => [...(i === 0 ? [] : [{ text: i < lines.length - 1 ? ", " : " and " }]), ...line]), ...(lines.length === 0 || apart.length === 0 ? [] : [{ text: "; " }]), ...apart.flat()];
}
const UTC = (ms) => `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;
/** The same as one text, where a page has no parts. */
export const passedWords = (passed, { nameOf = (id) => id, clock = UTC, now = null } = {}) => passedParts(passed, { now }).map((part) => part.text ?? (part.login !== undefined ? nameOf(part.login) : clock(part.at))).join("");
