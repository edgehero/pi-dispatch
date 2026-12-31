/**
 * The console's one rule for a time on a page (issue #1325, `DES-OPERATOR-CONSOLE`, "readable numbers and local times"), in
 * one function: the server draws with it in UTC, and the browser script is served the same function's source
 * (`script.mjs`) and draws again in the reader's own zone, so the two cannot disagree on what "yesterday" is.
 *
 * EIGHT FORMS, and a call site picks one by what its time is for:
 *   - `timeHtml`, when something happened, in every list and fact: "now", "2m ago", "3h ago", "yesterday 17:39" and
 *     "Tue 17:39" for the last 7 days, then the date and the time ("1 Oct 17:39", with its year where it is another one).
 *     An instant still to come is never an age, so this form writes it whole, as `exactTimeHtml` does;
 *   - `exactTimeHtml`, an instant somebody compares or acts on: a log's, an audit row's, a schedule, a deadline, "held
 *     until", a window's two ends. The date, the time and the zone ("2026-10-08 17:39 UTC+2");
 *   - `clockHtml`, the same where a column or a lane's card is narrow: the time alone on the reader's own day ("17:39"),
 *     the day with it on any other ("6 Oct 15:01");
 *   - `nextHtml`, when something comes round again, where a name or a day is enough (a plan's limit, issue #1746): the time on the
 *     reader's own day, the weekday for the six days after it ("Mon"), then the date ("1 Jan"). A story's lines have it too (issue #1792):
 *     the time today, the date of any day before it;
 *   - `aboutHtml`, an instant somebody reckoned (issue #1699), with the word that says so: "today around 17:39", "tomorrow around 09:15", and any
 *     other day by its date;
 *   - `doneHtml`, the day and the time something was done, as its page leads with it (issue #1699): "on Wed 9 Dec, at 18:52", "today, at 18:52";
 *   - `hourHtml`, the time alone whatever the day is, for a line that stands under its day (the audit log's);
 *   - `waitHtml`, how long something has waited, as a duration ("9h 37m"), for a column that says it is one.
 *
 * Every form is a `<time datetime>` with the instant in UTC, whose `title` says it whole in UTC, after what it is the time of
 * where the caller gives a word ("Asked 2026-10-08 15:13 UTC"). What a page says without the script names its zone: the
 * server does not know the reader's. With it, an age is written again each half minute and the zone is the reader's own.
 *
 * WHY NOT `Intl.RelativeTimeFormat`: "in the last 7 days, a weekday and a clock" is no unit it has, and its words differ
 * between engines, while a golden holds the server's bytes.
 */
import { DEFER_TIME_MAX_MS } from "@edgehero/pi-dispatch/defer-reasons";
import { html } from "./html.mjs";

/** The forms, as `data-time` names each but the first, which is every `<time>` that names none. */
export const TIME_FORMS = Object.freeze(["ago", "exact", "clock", "next", "about", "done", "hour", "wait"]);

/**
 * A `<time>`'s text: `form` one of `TIME_FORMS`, `ms` the instant, `now` the clock it is read on, `utc` whether the zone is
 * UTC (the server's, which names it) or the reader's. Null where `form` has no text for it, which only an age has, of an
 * instant to come. Served as code by `script.mjs`: it names nothing outside itself.
 *
 * Up to a minute ahead reads "now": the instant is a worker's clock and `now` this one's, and the two are never equal. Hours
 * are whole ("9h ago"): the minutes of a long age are noise in a list, and the hover holds the instant. Hours run on past
 * midnight up to 12, so at 00:50 a run of 23:50 is "1h ago", and one of yesterday afternoon is "yesterday 17:39" in the morning.
 */
export function timeWords(form, ms, now, utc) {
  const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
  const pad = (n) => String(n).padStart(2, "0");
  const part = (t, name) => new Date(t)[(utc ? "getUTC" : "get") + name]();
  const zone = utc ? " UTC" : "";
  const clock = pad(part(ms, "Hours")) + ":" + pad(part(ms, "Minutes"));
  const age = now - ms;
  if (form === "wait") {
    const s = Math.max(0, age);
    return s < MIN ? Math.floor(s / 1000) + "s" : s < HOUR ? Math.floor(s / MIN) + "m" : s < DAY ? Math.floor(s / HOUR) + "h " + Math.floor((s % HOUR) / MIN) + "m" : Math.floor(s / DAY) + "d " + Math.floor((s % DAY) / HOUR) + "h";
  }
  if (form === "exact") {
    // The offset belongs to this instant, a repeated autumn hour's included, never to the clock it is read on.
    const off = utc ? 0 : -new Date(ms).getTimezoneOffset(), abs = Math.abs(off);
    return part(ms, "FullYear") + "-" + pad(part(ms, "Month") + 1) + "-" + pad(part(ms, "Date")) + " " + clock + " UTC" + (off === 0 ? "" : (off < 0 ? "-" : "+") + Math.floor(abs / 60) + (abs % 60 ? ":" + pad(abs % 60) : ""));
  }
  // Whole days between the two dates on one calendar, so a day a clock change made 23 or 25 hours long is still one.
  const dayOf = (t) => Date.UTC(part(t, "FullYear"), part(t, "Month"), part(t, "Date")) / DAY;
  const days = dayOf(now) - dayOf(ms);
  const dated = part(ms, "Date") + " " + ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][part(ms, "Month")] + (part(ms, "FullYear") === part(now, "FullYear") ? "" : " " + part(ms, "FullYear")) + " " + clock + zone;
  if (form === "hour") return clock + zone;
  if (form === "clock") return days === 0 ? clock + zone : dated;
  if (form === "about") return (days === 0 ? "today " : days === -1 ? "tomorrow " : "") + "around " + (days === 0 || days === -1 ? clock + zone : dated);
  if (form === "done") return (days === 0 ? "today" : days === 1 ? "yesterday" : "on " + ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][part(ms, "Day")] + " " + dated.slice(0, dated.lastIndexOf(" " + clock))) + ", at " + clock + zone;
  if (form === "next") return days === 0 ? clock + zone : days < 0 && days > -7 ? ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][part(ms, "Day")] : dated.slice(0, dated.lastIndexOf(" " + clock));
  if (!(age >= -MIN)) return null;
  if (age < MIN) return "now";
  if (age < HOUR) return Math.floor(age / MIN) + "m ago";
  if (age < 12 * HOUR || days === 0) return Math.floor(age / HOUR) + "h ago";
  if (days === 1) return "yesterday " + clock + zone;
  // Six days back and no more, so a weekday never means today's.
  if (days < 7) return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][part(ms, "Day")] + " " + clock + zone;
  return dated;
}

/**
 * A calendar day that has no time (a roadmap's "waiting since", which the flow gives as a date): "6 Oct", with its year where it is
 * not `now`'s. Words and no `<time>`: a day nobody gave a zone to is the same one for every reader.
 */
export function dayText(ms, now) {
  if (utcText(ms) === "unknown") return "an unknown day";
  const [, day, month, year] = /^\S+ 0?(\d+) (\w+) (\d+)/.exec(new Date(ms).toUTCString());
  return Number.isFinite(now) && new Date(now).getUTCFullYear() === Number(year) ? `${day} ${month}` : `${day} ${month} ${year}`;
}

/**
 * An instant as `YYYY-MM-DD HH:MM UTC`. Only from 0 to the defer leaf's `DEFER_TIME_MAX_MS`, the year 9999's last instant:
 * outside it the ISO string's year is not four digits, and its first sixteen characters are a date that is not the
 * instant's, so it is "unknown".
 */
export function utcText(ms) {
  if (!Number.isFinite(ms) || ms < 0 || ms > DEFER_TIME_MAX_MS) return "unknown";
  return timeWords("exact", ms, ms, true);
}

/** A `<time>` in one of the forms; "unknown" stays plain text. Without a `now` there is no age to say, so the text is the instant whole. */
function timeOf(form, ms, now, since, cls) {
  const whole = utcText(ms);
  if (whole === "unknown") return whole;
  const text = (Number.isFinite(now) ? timeWords(form, ms, now, true) : null) ?? whole;
  return html`<time${cls === null ? null : html` class="${cls}"`} datetime="${new Date(ms).toISOString()}"${form === "ago" ? null : html` data-time="${form}"`}${text === whole && since === null ? null : html` title="${since === null ? whole : `${since} ${whole}`}"`}>${text}</time>`;
}

/**
 * When something happened (see the header). Without `now` the server's text is the instant in UTC and the script makes it
 * an age; with it a page reads the same before the script runs. `since` is what the instant began, said on hover
 * before it, and `cls` the element's class.
 */
export const timeHtml = (ms, now = null, { since = null, cls = null } = {}) => timeOf("ago", ms, now, since, cls);

/** An instant whole, whatever the clock says: a log's, a schedule's, a deadline's (see the header). */
export const exactTimeHtml = (ms, { since = null } = {}) => timeOf("exact", ms, ms, since, null);

/**
 * `text` with the instant it says as `said` written on the reader's own clock (issue #1743): for a sentence another part made whole, such
 * as a preview's question or a banner. `clock` is `{ said, at }`, or null; text that does not say it, and markup, stays as it is.
 */
export function onClock(text, clock) {
  if (typeof text !== "string" || !clock || typeof clock.said !== "string" || clock.said === "" || !Number.isSafeInteger(clock.at) || !text.includes(clock.said)) return text;
  return html`${text.split(clock.said).map((part, i) => html`${i === 0 ? null : exactTimeHtml(clock.at)}${part}`)}`;
}

/** An instant whole where there is little room for it (see the header). */
export const clockHtml = (ms, now = null) => timeOf("clock", ms, now, null, null);

/** When something comes round again, in a word or two (see the header). */
export const nextHtml = (ms, now = null) => timeOf("next", ms, now, null, null);

/** An instant that was reckoned and not planned (see the header). */
export const aboutHtml = (ms, now = null) => timeOf("about", ms, now, null, null);

/** The day and the time something was done, after the word Done (see the header). */
export const doneHtml = (ms, now = null) => timeOf("done", ms, now, null, null);

/** An instant's time alone, on a line that stands under its day. */
export const hourHtml = (ms, now = null) => timeOf("hour", ms, now, null, null);

/** How long something has waited, as a duration (see the header); `since` says what it has waited since. */
export const waitHtml = (ms, now, { since = null } = {}) => timeOf("wait", ms, now, since, null);
