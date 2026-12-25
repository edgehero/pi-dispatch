/**
 * Which automations stay switched off through a restore (issue #1359): a module of its own, as backup-follow-ups.mjs is, so
 * that a backup's command loads no triggers.
 *
 * A person switched an automation off since the backup was made, and the backup's triggers.json has it on. Putting that file
 * back as it was would start paid runs the moment the services are up, which nobody asked for, so the entry goes back with
 * `off: true`, as a revoked sign-in token stays revoked. The other way needs nothing: one that is on now and off in the
 * backup comes back off, which starts nothing.
 */
import { automationLabel, automationNameProblem } from "./automation-name.mjs";
import { isForgeKind } from "./forges.mjs";
import { isOff, parseTriggers } from "./triggers.mjs";
import { triggersFileText } from "./triggers-file.mjs";

const ordered = (value) => (Array.isArray(value) ? value.map(ordered) : value !== null && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, ordered(value[key])])) : value);
const nameOf = (entry) => (automationNameProblem(entry.name) === null ? entry.name.trim() : null);

/**
 * What tells one entry from another, beside its row: `key` for a kind the file holds once (an id, or a forge's one comment
 * rule), `whole` its event and run without the spent mark the worker writes, and `lane` its whole event and what it runs, for
 * one whose other fields were edited since. The event whole, its labels included: by its type alone, two label automations of
 * one skill were taken for each other, and the one a person stopped came back on (issue #1359's review).
 */
function marksOf(entry) {
	const { on: { disarmed: _disarmed, ...on }, run } = entry;
	const forge = typeof run.kind === "string" && isForgeKind(run.kind);
	return {
		key: typeof on.id === "string" ? JSON.stringify([["cron", "watch", "after_merge"].includes(on.type) ? on.type : "event", on.id]) : on.type === "comment" && forge ? JSON.stringify(["comment", run.kind]) : null,
		name: nameOf(entry),
		type: JSON.stringify([on.type, run.kind]),
		whole: JSON.stringify(ordered({ on, run })),
		lane: JSON.stringify([ordered(on), run.kind, run.flow ?? null, run.command ?? null]),
	};
}

/**
 * How the same automation is found in the other file, the surest first. Two that differ in nothing are one `inOrder` pass:
 * where both files hold as many of them, the first here is the first there, so a row put above them since does not make one
 * take the other's place. A name alone comes last and is not `sure`: what it starts on or runs is another since, and a name may
 * have been given to another automation.
 */
const SAME = [
	{ same: (a, b) => a.key !== null && a.key === b.key },
	{ same: (a, b) => a.whole === b.whole && a.name === b.name, inOrder: true },
	{ same: (a, b) => a.row === b.row && a.whole === b.whole && a.name === b.name },
	{ same: (a, b) => a.name !== null && a.whole === b.whole && a.name === b.name },
	{ same: (a, b) => a.whole === b.whole, inOrder: true },
	{ same: (a, b) => a.row === b.row && a.whole === b.whole },
	{ same: (a, b) => a.whole === b.whole },
	{ same: (a, b) => a.lane === b.lane, inOrder: true },
	{ same: (a, b) => a.row === b.row && a.lane === b.lane },
	{ same: (a, b) => a.name !== null && a.type === b.type && a.name === b.name, unsure: true },
];

/** A file's entries as it spells them, `null` at the row of one that is no entry; or null for text that is no triggers file. */
function rawEntries(text) {
	try {
		const triggers = JSON.parse(text)?.triggers;
		const usable = (t) => t !== null && typeof t === "object" && t.on !== null && typeof t.on === "object" && t.run !== null && typeof t.run === "object";
		return Array.isArray(triggers) ? triggers.map((t) => (usable(t) ? t : null)) : null;
	} catch {
		return null;
	}
}

const rowOf = (entry, index) => ({ index, label: automationLabel(entry, index), ...(nameOf(entry) !== null && { name: nameOf(entry) }), flow: typeof entry.run.flow === "string" ? entry.run.flow : null });

/**
 * What of `current` is switched off, against the backup's file: `{ stays, unmatched }`. `stays` are the backup's entries that
 * are off here and on in it, by their row in the backup. `unmatched` are the entries that are off here and could not be told for
 * certain in it, by their row HERE: newer than the backup, changed so much since that nobody can say which row of it they are, or
 * found by their name alone, so a person looks before they restore. Both as `[{ index, label, name?, flow }]`.
 *
 * NOTHING COMES BACK ON WITHOUT A WORD: an entry that is off here is in one of the two. And one more row of the backup that
 * starts the same thing on the same event, deleted here since, goes back off beside it: with every one of its kind here off,
 * what a person stopped is that event's run, and the deleted twin would start it again.
 *
 * `current` is read as JSON alone: a file that does not load (an edit by hand, a release that wrote it later) still says which
 * of its entries a person switched off. A backup's file that does not load starts nothing, whatever it says, so it answers none.
 */
export function offAgainstBackup(current, backup) {
	const none = { stays: [], unmatched: [] };
	const now = typeof current === "string" ? rawEntries(current) : null;
	if (now === null || typeof backup !== "string") return none;
	let parsed;
	try {
		parsed = parseTriggers(backup, "triggers.json");
	} catch {
		return none;
	}
	const then = rawEntries(backup);
	const marked = (entries) => entries.map((entry, row) => (entry === null ? null : { row, entry, ...marksOf(entry) })).filter(Boolean);
	const backupRows = marked(then);
	const found = new Map();
	const taken = new Set();
	// Every entry looks for its own, the ones that are on too: one that is on must not lose its row to a twin that is off.
	const rows = marked(now);
	const unsure = new Set();
	for (const { same, inOrder, unsure: byNameAlone } of SAME) {
		const free = backupRows.filter((b) => !taken.has(b.row));
		const open = rows.filter((r) => !found.has(r.row));
		for (const here of open) {
			const there = free.filter((b) => same(here, b));
			if (inOrder && there.length !== open.filter((r) => same(here, r)).length) continue;
			const mine = there.find((b) => !taken.has(b.row));
			if (mine === undefined) continue;
			found.set(here.row, mine.row);
			taken.add(mine.row);
			if (byNameAlone) unsure.add(here.row);
		}
	}
	const off = rows.filter((r) => r.entry.off === true);
	const stopped = new Set(off.map((r) => r.lane));
	for (const r of rows) if (r.entry.off !== true) stopped.delete(r.lane);
	const twins = backupRows.filter((b) => !taken.has(b.row) && stopped.has(b.lane)).map((b) => b.row);
	return {
		stays: [...off.filter((r) => found.has(r.row)).map((r) => found.get(r.row)), ...twins].sort((a, b) => a - b).filter((i) => !isOff(parsed[i])).map((i) => rowOf(then[i], i)),
		unmatched: off.filter((r) => !found.has(r.row) || unsure.has(r.row)).map((r) => rowOf(r.entry, r.row)),
	};
}

/** The backup's text with those entries switched off, through the file's one serializer; the very text where there is none. */
export function keepSwitchedOff(backup, current) {
	const { stays } = offAgainstBackup(current, backup);
	if (stays.length === 0) return backup;
	const doc = JSON.parse(backup);
	const off = new Set(stays.map((r) => r.index));
	return triggersFileText(doc.triggers.map((t, i) => (off.has(i) ? { ...t, off: true } : t)), doc);
}
