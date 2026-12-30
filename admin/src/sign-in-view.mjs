/**
 * Until when a login is signed in, as every page says it (issue #1756, `REQ-WORK-LOGINS`): Subscriptions, its sign-in page, Models, Home and
 * System. Pure, over a row of `subscription-auth-view.mjs`, so no two pages judge one login differently.
 *
 * THE FIVE FORMS: `Signed in until 2 Jan`, `Sign in before Thu 10 Dec`, `Renews its sign-in itself`, `Signed out since 15:31`, `When it ends
 * is not known`. A day that has passed while the login still works is said as that: its provider decides, not the calendar. Unless the provider
 * named that end: then it has ended, and its machine finds out within minutes. A named end less than a day off is a time, not a day.
 */
import { signInEndsSoon } from "@edgehero/pi-dispatch/sign-in-ends";
import { dayText, timeWords } from "./console/when.mjs";

const DAY = 86_400_000;
const WEEKDAYS = Object.freeze(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]);
const OUT = Object.freeze(["disconnected", "reauth-required", "refresh-uncertain"]);
const weekday = (at) => WEEKDAYS[new Date(at).getUTCDay()];
/** A day of a sign-in: with its weekday where it is within the week, else its date alone. */
export const signInDay = (at, now) => (Math.abs(at - now) < 7 * DAY ? `${weekday(at)} ${dayText(at, now)}` : dayText(at, now));

/** The time of an end that its provider named less than a day from now, else null: "11:15 UTC", with its date where that is another day. */
const timeOf = ({ at, named }, now) => (named === true && Math.abs(at - now) < DAY ? timeWords("clock", at, now, true) : null);
const endDay = ({ to, named }, now) => timeOf({ at: to, named }, now) ?? dayText(to, now);
/** When it is to end, or ended: "at 11:15 UTC", "on 30 Dec". */
export const endedText = (at, now) => { const time = timeOf({ at: at.to, named: at.named }, now); return time === null ? `on ${dayText(at.to, now)}` : /^\d+ /.test(time) ? `on ${time}` : `at ${time}`; };

/** Whether a login is signed out, so that only a person can put it right: not one whose machine is away, or that nobody could read. */
export const isSignedOut = (login) => OUT.includes(login.state);

/**
 * `{ kind, soon, from, to, since, named? }`: `out`, `renews`, `known`, `over` (its day has passed, and its machine says it works), `unknown`, or null
 * where its machine did not say how it stands. `soon` asks a person to sign in now. `named` where the provider named that one instant.
 */
export function signInStands(login, now) {
  if (isSignedOut(login)) return { kind: "out", soon: true, from: null, to: null, since: login.outSince ?? null };
  if (login.state !== "connected") return null;
  const end = login.ends ?? null;
  if (end === null || end.basis === "unknown") return { kind: "unknown", soon: false, from: null, to: null, since: null };
  const soon = signInEndsSoon(login.provider, end, now), at = { from: end.from, to: end.to, since: null, ...(end.basis === "said" && end.from === end.to ? { named: true } : {}) };
  if (now >= end.to) return { kind: "over", soon: true, ...at };
  return { kind: end.basis === "renews" && !soon ? "renews" : "known", soon, ...at };
}

/** One of the forms, as text. `clock` draws the instant it is out since, for a page; else its day. */
export function signInText(login, now) {
  const at = signInStands(login, now);
  if (at === null) return null;
  if (at.kind === "out") return at.since === null ? "Signed out" : `Signed out since ${signInDay(at.since, now)}`;
  if (at.kind === "unknown") return "When it ends is not known";
  if (at.kind === "renews") return "Renews its sign-in itself";
  if (at.kind === "over") return at.named ? `Ended ${endedText(at, now)}` : `Expected to end ${dayText(at.to, now)}, and still works`;
  return at.soon ? `Sign in before ${timeOf({ at: at.to, named: at.named }, now) ?? signInDay(at.from <= now ? at.to : at.from, now)}` : `Signed in until ${endDay(at, now)}`;
}

/** What a sign-in that just worked says of its end, after "Claude, own is". Null where its machine named none: an earlier release. */
export function signedInUntil(ends, now) {
  const at = ends === null || ends === undefined ? null : signInStands({ state: "connected", ends }, now);
  if (at === null) return null;
  if (at.kind === "renews") return "signed in, and renews its sign-in itself";
  return at.kind === "known" ? `signed in until ${endDay(at, now)}${ends.basis === "expected" ? ", expected" : ""}` : "signed in. When that ends is not known";
}

/** The days it can end on: "between Thu and Sun", "on Mon 14 Dec". */
export function endsBetween({ from, to, named }, now) {
  if (timeOf({ at: to, named }, now) !== null) return endedText({ to, named }, now);
  if (from <= now) return `by ${signInDay(to, now)}`;
  return dayText(from, now) === dayText(to, now) ? `on ${signInDay(to, now)}` : `between ${weekday(from)} and ${weekday(to)}`;
}
/** The same as the two lines of a row: "Thu to Sun" over "in 1 to 4 days". */
export function endsShort({ from, to, named }, now) {
  const time = timeOf({ at: to, named }, now), minutes = Math.max(1, Math.round((to - now) / 60_000));
  if (time !== null) return [time, minutes < 60 ? `in ${minutes === 1 ? "1 minute" : `${minutes} minutes`}` : `in about ${Math.round(minutes / 60) === 1 ? "1 hour" : `${Math.round(minutes / 60)} hours`}`];
  const days = (at) => Math.max(0, Math.floor((at - now) / DAY)), a = days(from), b = days(to), near = to - now < 7 * DAY;
  const day = near && dayText(from, now) !== dayText(to, now) ? `${from <= now ? "Now" : weekday(from)} to ${weekday(to)}` : near ? signInDay(to, now) : dayText(to, now);
  const count = (n) => (n === 1 ? "1 day" : `${n} days`);
  return [day, b === 0 ? "within a day" : near && a !== b ? `in ${a} to ${count(b)}` : `in ${count(b)}`];
}

/** The logins in the order their sign-ins end: out first, then the first to end, those that renew themselves, and those nobody can say of. */
export function byEnd(logins, now) {
  const rank = (login) => { const at = signInStands(login, now); return at === null ? 5 : at.kind === "out" ? 0 : at.from !== null && at.kind !== "renews" ? 1 : at.kind === "renews" ? 2 : 3; };
  return logins.map((login) => ({ login, rank: rank(login), at: signInStands(login, now)?.from ?? 0 })).sort((a, b) => a.rank - b.rank || a.at - b.at).map(({ login }) => login);
}
