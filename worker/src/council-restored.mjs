/**
 * Whether Valkey's data went back (issue #1241): a snapshot put back, a volume restored, an older file copied in. A council that decides stands on what
 * Valkey holds, the switch a person turned off since and the count of what it settled today among it, and an older copy of that would decide again with
 * nobody asked. So a restore closes every switch, and the day counts as spent.
 *
 * KNOWN BY THE LAST WRITE A HOST SAW. Every write of a switch and every settle has a random id, the newest of them kept in Valkey (`council:writes`), and each worker
 * keeps the last one it saw in its own logs folder (`councils/seen.json`). A Valkey that does not know that id is an older one, or has written so much since that nobody can
 * say: either way it is taken for an older one. A count would not do: one that went back and grew past what a host had seen while it was away looks like the same one.
 * `pi-dispatch restore` says it itself, by a mark in that file, for a host whose own folder went back or is new.
 *
 * A host that never saw a council (no file) believes what it finds. One whose file cannot be read decides nothing until it can be: `read` throws.
 */
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { COUNCIL_WRITE_RE } from "./council-decide.mjs";

const pathOf = (logsDir) => join(logsDir, "councils", "seen.json");
function write(logsDir, value, fs) {
	const path = pathOf(logsDir);
	fs.mkdirSync(join(logsDir, "councils"), { recursive: true, mode: 0o700 });
	// Two workers of one host may write it at once.
	const mine = `${path}.${process.pid}.tmp`;
	fs.writeFileSync(mine, JSON.stringify(value), { mode: 0o600 });
	fs.renameSync(mine, path);
}
/** What `read` answers after `pi-dispatch restore`. No id is this word. */
export const COUNCILS_RESTORED = "restored";
/**
 * What this host has seen: `read()` the id of the last write, `COUNCILS_RESTORED` after a restore, or null where it never saw one; `write(id)` one it sees now, which never
 * takes a restore's mark away; and `over(id)`, which does, once every switch is closed.
 */
export function makeCouncilSeen({ logsDir, fs = nodeFs }) {
	const read = () => {
		let text;
		try { text = fs.readFileSync(pathOf(logsDir), "utf8"); } catch (error) { if (error?.code === "ENOENT") return null; throw error; }
		const value = JSON.parse(text);
		if (value?.restored === true) return COUNCILS_RESTORED;
		if (!COUNCIL_WRITE_RE.test(value?.id ?? "")) throw new TypeError("councils/seen.json is malformed");
		return value.id;
	};
	const over = (id) => write(logsDir, { id }, fs);
	return { read, write(id) { if (read() !== COUNCILS_RESTORED) over(id); }, over };
}
/** Said by a restore of Valkey's data (backup.mjs): the next worker that looks closes every switch. */
export const markCouncilsRestored = ({ logsDir, fs = nodeFs }) => write(logsDir, { restored: true }, fs);

/**
 * Look, and close what must be: before every settle and every minute. Answers whether the data had gone back. `switches` is `makeCouncilSwitches`'s, `store`
 * the councils' (`spendDay`), `seen` `makeCouncilSeen`'s. Throws where Valkey or the file does not answer, and then nothing is settled. The new id is noted last,
 * so a worker that dies in between leaves it all to be done again.
 */
export async function closeIfRestored({ switches, store, seen, log }) {
	// What was seen first, and then what there is: an id is in Valkey before any host has seen it.
	const saw = seen.read();
	const ids = await switches.writes();
	if (saw === null || ids.includes(saw)) {
		// Another worker of this host may have seen a newer one meanwhile.
		if (ids.length > 0 && ids[0] !== saw && seen.read() === saw) seen.write(ids[0]);
		return false;
	}
	log("council_data_restored", {});
	await store.spendDay();
	seen.over(await switches.endAll(saw === COUNCILS_RESTORED ? null : saw));
	return true;
}
