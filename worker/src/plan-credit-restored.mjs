/**
 * What a restore does to the count of a plan's credit (issue #1606, `INT-PLAN-CREDIT-COUNTER`). Both copies of a count come back from one backup
 * as they were that day, and what was spent since is in neither: they would agree on too little. So the credit of such a login is closed
 * (`count-unknown`) until a person says what was spent (`pi-dispatch auth credit-count`).
 *
 * The word is written into the journal as it goes back, with an `epoch` above any that was counted up to: the seconds of now. A person's count
 * raises an epoch by one, so no older copy in Valkey can win from it. Two cases keep the count open: the journal that is here stays where Valkey did
 * not go back (the later of it and the backup's), and a login whose own journal is not touched keeps the higher count it has.
 *
 * Pure but for `creditsWithoutJournal`, which reads; backup.mjs writes.
 */
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { AUTH_ID_RE } from "./auth-store.mjs";
import { PLAN_CREDIT_DIR, PLAN_CREDIT_VERSION, creditDocument, laterCopy } from "./plan-credit-counter.mjs";

/** The login whose journal the backup entry is, or null. */
export function creditJournalOf(entry) {
	const [, store, dir, file, ...rest] = String(entry.name).split("/");
	if (entry.store !== "subscription-auth" || store !== entry.store || dir !== PLAN_CREDIT_DIR || rest.length > 0 || !file?.endsWith(".json")) return null;
	const id = file.slice(0, -5);
	return AUTH_ID_RE.test(id) ? id : null;
}

const countIn = (text, id) => {
	try { return creditDocument(JSON.parse(text)?.count ?? null, id); } catch { return null; }
};
/** Whether the login's credit is closed: Valkey went back, or no journal that can be read is here to say what Valkey may not have. */
export const restoreCloses = ({ id, currentText, valkeyBack }) => valkeyBack || currentText === null || countIn(currentText, id) === null;

/** The journal's text as it goes back. `backupText` null for a login that has none in the backup or here, whose count in Valkey is as old. */
export function restoredJournal({ id, host, backupText, currentText, valkeyBack, now }) {
	const base = laterCopy(currentText === null ? null : countIn(currentText, id), backupText === null ? null : countIn(backupText, id));
	const at = Math.floor(now);
	const count = !restoreCloses({ id, currentText, valkeyBack }) ? base : {
		v: PLAN_CREDIT_VERSION, id, host: base?.host ?? host, epoch: Math.max((base?.epoch ?? 0) + 1, Math.floor(at / 1000)), seq: (base?.seq ?? 0) + 1, at: Math.max(base?.at ?? 0, at),
		cycles: base?.cycles ?? [], settled: base?.settled ?? [], closed: { why: "count-unknown", at, end: at, counted: 0, mark: null, step: 0 },
	};
	return JSON.stringify({ generation: count.seq, count, version: 1, id });
}

/** The logins of `host` that the connections file gives a credit and that have no journal in `storeDir`. A file nobody can read names none. */
export function creditsWithoutJournal({ connectionsText, storeDir, host, stat = lstatSync }) {
	let rows;
	try { rows = JSON.parse(connectionsText)?.connections; } catch { return []; }
	const absent = (id) => { try { stat(join(storeDir, PLAN_CREDIT_DIR, `${id}.json`)); return false; } catch { return true; } };
	return (Array.isArray(rows) ? rows : []).filter((row) => row?.credit && row.ownerHost === host && AUTH_ID_RE.test(row.id) && absent(row.id)).map((row) => row.id);
}
