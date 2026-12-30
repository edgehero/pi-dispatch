/**
 * Hours on a wall clock: "from 22:00 to 07:00 in Amsterdam, on weekdays", whether an instant is inside them, when they end and when they
 * start again. The one place that knows a clock can change at night. Pause windows (pause-windows.mjs) and the hours of a group of logins
 * (login-limits.mjs, issue #1778) both ask it. A leaf: it imports nothing.
 */
export const DAYS = Object.freeze(["sun", "mon", "tue", "wed", "thu", "fri", "sat"]);

/** "HH:MM" to minutes since midnight in [0,1439]. */
function minutesOf(value, label, fail) {
	const m = typeof value === "string" ? /^([0-9]{1,2}):([0-9]{2})$/.exec(value.trim()) : null;
	if (!m) throw fail(`${label} must be "HH:MM": ${JSON.stringify(value)}`);
	const h = Number(m[1]), min = Number(m[2]);
	if (h > 23 || min > 59) throw fail(`${label} out of range 00:00-23:59: ${JSON.stringify(value)}`);
	return h * 60 + min;
}

/** `{ fromMin, toMin, tz, days }` of hours as a file holds them, `days` null for every day. `fail(what)` makes the error that is thrown for one that is none. */
export function readHours(w, fail) {
	const fromMin = minutesOf(w.from, "from", fail), toMin = minutesOf(w.to, "to", fail);
	// The same time twice would be a whole day for ever, or nothing: neither is what the file seems to say.
	if (fromMin === toMin) throw fail("from and to must differ, since the same time twice says no hours");
	const tz = w.tz === undefined ? "UTC" : w.tz;
	try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); } catch { throw fail(`tz is not a valid IANA timezone: ${JSON.stringify(tz)}`); }
	if (w.days === undefined) return { fromMin, toMin, tz, days: null };
	if (!Array.isArray(w.days) || w.days.length === 0) throw fail("days must be a non-empty array of weekday names (mon..sun)");
	return { fromMin, toMin, tz, days: w.days.map((day) => {
		const key = String(day).trim().toLowerCase().slice(0, 3);
		if (!DAYS.includes(key)) throw fail(`unknown weekday ${JSON.stringify(day)} (use mon..sun)`);
		return key;
	}) };
}

const WEEKDAY_INDEX = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** The wall-clock parts of instant `ms` in `tz`: `{ y, mo, d, hh, mi, dow }` (dow 0=Sun..6=Sat). */
function zonedParts(tz, ms, formatters = null) {
	const fmt = formatters?.get(tz) ?? new Intl.DateTimeFormat("en-US", {
		timeZone: tz, hour12: false,
		year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short",
	});
	if (formatters && !formatters.has(tz)) formatters.set(tz, fmt);
	const p = {};
	for (const part of fmt.formatToParts(new Date(ms))) p[part.type] = part.value;
	let hh = Number(p.hour);
	if (hh === 24) hh = 0; // some ICU builds render midnight as "24"
	return { y: Number(p.year), mo: Number(p.month), d: Number(p.day), hh, mi: Number(p.minute), dow: WEEKDAY_INDEX[p.weekday] };
}

const MINUTE_MS = 60_000;
export const DAY_MS = 86_400_000;

/**
 * Epoch ms for a wall-clock time `(y,mo,d,hh,mi)` in `tz`. One-pass offset correction: format the naive-UTC
 * guess back in `tz`, diff to recover the zone offset, subtract. An hour out near a clock change, so only `shiftDay`
 * asks it, for a noon; a window's end is `windowEndAt`'s own (issue #1587).
 */
function wallToMs(tz, y, mo, d, hh, mi, formatters = null) {
	const guess = Date.UTC(y, mo - 1, d, hh, mi);
	const shown = zonedParts(tz, guess, formatters);
	const shownAsUtc = Date.UTC(shown.y, shown.mo - 1, shown.d, shown.hh, shown.mi);
	return guess - (shownAsUtc - guess);
}

/** The date `delta` days from `parts`' date, computed at local noon to dodge DST edges. Returns zoned parts. */
function shiftDay(tz, parts, delta, formatters = null) {
	const noon = wallToMs(tz, parts.y, parts.mo, parts.d, 12, 0, formatters);
	return zonedParts(tz, noon + delta * 86400000, formatters);
}

function ymd(parts) {
	return `${String(parts.y).padStart(4, "0")}-${String(parts.mo).padStart(2, "0")}-${String(parts.d).padStart(2, "0")}`;
}

/** Whether a window occurrence STARTING on `parts`' day is allowed by its `days` and `dateFrom`/`dateTo`. */
function qualifies(w, parts) {
	if (w.days && !w.days.includes(DAYS[parts.dow])) return false;
	const date = ymd(parts);
	if (w.dateFrom && date < w.dateFrom) return false;
	if (w.dateTo && date > w.dateTo) return false;
	return true;
}

/** Whether `w` is on where its zone's clock shows `p`: `now` for an occurrence that started today, `next` for one that ends the day after, else null. */
function occurrenceAt(w, p, formatters) {
	const nowMin = p.hh * 60 + p.mi;
	if (w.fromMin < w.toMin) return nowMin >= w.fromMin && nowMin < w.toMin && qualifies(w, p) ? "now" : null;
	// Overnight window (from > to): started tonight (>= from, today qualifies) -> ends tomorrow at `to`,
	// or started last night (< to, yesterday qualified) -> ends today at `to`.
	if (nowMin >= w.fromMin && qualifies(w, p)) return "next";
	return nowMin < w.toMin && qualifies(w, shiftDay(w.tz, p, -1, formatters)) ? "now" : null;
}

/**
 * The end epoch ms of the pause `w` holds at `nowMs`, or null if `now` is not inside `w`: the first minute after `now` at which
 * the zone's clock shows a time outside the window (issue #1587). So on the night a clock changes, a `to` the clock skips ends
 * the window at the change, and a clock that goes back out of the window ends it there too, until it shows a time inside again.
 * Exported so the admin panel can mark a single window "currently paused, resumes in ..." without a synthetic job.
 * An optional caller-owned formatter cache lets a bounded calendar projection reuse clocks; the worker default
 * still constructs its clock per call, and both paths evaluate exactly the same wall-time rules.
 */
export function windowEndAt(w, nowMs, formatters = null) {
	const p = zonedParts(w.tz, nowMs, formatters);
	const ends = occurrenceAt(w, p, formatters);
	if (ends === null) return null;
	const day = ends === "next" ? shiftDay(w.tz, p, 1, formatters) : p;
	const shown = Date.UTC(day.y, day.mo - 1, day.d, Math.floor(w.toMin / 60), w.toMin % 60);
	const minute = Math.floor(nowMs / MINUTE_MS) * MINUTE_MS;
	const before = Date.UTC(p.y, p.mo - 1, p.d, p.hh, p.mi) - minute;
	const end = shown - before;
	if (offsetAt(w.tz, end, formatters) === before) return end;
	// The clock changes on the way there: the window ends at the change if that takes the clock out of it, else where it ends as
	// seen from the change.
	const change = clockChangeIn(w.tz, minute, end, formatters);
	return windowEndAt(w, change, formatters) ?? change;
}

/** What `tz`'s clock is ahead of UTC at the whole minute `ms`, in ms. */
function offsetAt(tz, ms, formatters) {
	const shown = zonedParts(tz, ms, formatters);
	return Date.UTC(shown.y, shown.mo - 1, shown.d, shown.hh, shown.mi) - ms;
}

/** The minute `tz`'s clock changes in `(from, to]`, given that it does: whole minutes, a day or two apart. */
function clockChangeIn(tz, from, to, formatters) {
	const before = offsetAt(tz, from, formatters);
	let low = from;
	let high = to;
	while (high - low > MINUTE_MS) {
		const middle = low + Math.floor((high - low) / 2 / MINUTE_MS) * MINUTE_MS;
		if (offsetAt(tz, middle, formatters) === before) low = middle;
		else high = middle;
	}
	return high;
}

/**
 * When `w` next starts to hold jobs AFTER `nowMs`, in epoch ms, or null where it does not within `days` days of its own
 * zone. A window that is on at `nowMs` is not one: `pauseRunEnd` says when it ends.
 *
 * `windowEndAt` is what decides: an answer is a minute it holds a job at, right after one it does not, so the page and the
 * worker cannot name different times. Only where to ask is worked out here. A window starts where the clock shows its
 * `from`, which near a clock change may be at either offset, or at the change itself, where the clock skips over its `from`
 * or goes back into the window.
 */
export function windowStartAfter(w, nowMs, { days = 8, formatters = null } = {}) {
	const clocks = formatters ?? new Map();
	const startsAt = (at) => at > nowMs && windowEndAt(w, at, clocks) !== null && windowEndAt(w, at - MINUTE_MS, clocks) === null;
	const today = zonedParts(w.tz, nowMs, clocks);
	let best = null;
	let foundOn = null;
	// From yesterday: far ahead of UTC a change early today is more than a day before today's own start.
	for (let i = -1; i <= days; i++) {
		// A change is looked for up to a day past the day's own start, so the day after a found one may still hold an earlier.
		if (foundOn !== null && i > foundOn + 1) break;
		const p = i === 0 ? today : shiftDay(w.tz, today, i, clocks);
		const guess = Date.UTC(p.y, p.mo - 1, p.d, Math.floor(w.fromMin / 60), w.fromMin % 60);
		const before = offsetAt(w.tz, guess - DAY_MS, clocks);
		const after = offsetAt(w.tz, guess + DAY_MS, clocks);
		const asked = before === after ? [guess - before] : [guess - before, guess - after, clockChangeIn(w.tz, guess - DAY_MS, guess + DAY_MS, clocks)];
		for (const at of asked) if ((best === null || at < best) && startsAt(at)) best = at;
		if (best !== null && foundOn === null) foundOn = i;
	}
	return best;
}
