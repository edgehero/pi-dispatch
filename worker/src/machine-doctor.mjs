// Issue #1361: what `pi-dispatch doctor` says about a rename or a retirement that is under way in this folder, from its journal
// (machine-journal.mjs) alone, so also without a Valkey. A worker that waits for its new name takes no job: that is a failure here,
// with the command that ends it, since jobs may lie on a queue nobody reads until then.

import { MACHINE_JOURNAL_FILE } from "./machine-journal.mjs";
import { SETUP_LOCK_FILE } from "./setup-lock.mjs";

const AGAIN = "pi-dispatch service restart";
/** Of each word of `RENAME_WAITS`: what is in the way, and what ends it. */
const WAITS = {
	"name-in-use": ({ to }) => [`another worker is connected under the name ${to}`, `where that is this machine's own connection from before it went down, it ends by itself, within some twenty minutes at most, and this worker goes on. Where another machine has the name, give that one another name in its console once no job is in line for it, or stop its worker there: pi-dispatch service stop. The worker's log (machine_rename_waits) has the address it is connected from`],
	"name-reserved": ({ to }) => [`the name ${to} is held in Valkey for another machine's rename`, "it ends by itself within a day. To hold the name for this machine now: pi-dispatch machine finish"],
	"name-shadowed": ({ to }) => [`.env says PI_WORKER_NAME=${to}, and the service gets another name from elsewhere`, `take PI_WORKER_NAME out of the service's own environment, then: ${AGAIN}`],
	"setup-lock": () => ["another change of this deployment holds its lock", `where none is running, remove ${SETUP_LOCK_FILE} in this folder, then: ${AGAIN}`],
	env: () => ["PI_WORKER_NAME could not be written in .env", `make .env a file this account can write, with one PI_WORKER_NAME line, then: ${AGAIN}`],
};

/** The lines, none where nothing is under way. `read` is what `readJournal` answers. */
export function machineChangeChecks({ journal = null, unread = false } = {}) {
	if (unread) return [{ ok: false, label: `The record of a rename or a retirement of this machine does not read (${MACHINE_JOURNAL_FILE}), so neither goes on`, fix: "look at that file and at PI_WORKER_NAME in .env: jobs may still be in line under the machine's other name" }];
	if (journal?.op === "retire") return [{ ok: false, warn: true, label: `${journal.host} is being retired, and takes no new job`, fix: "it goes on by itself while its worker runs. Where that is gone: pi-dispatch machine finish" }];
	if (journal?.op !== "rename") return [];
	const named = `${journal.from} is taking the name ${journal.to}`;
	if (journal.waits === undefined) return [{ ok: false, warn: true, label: `${named}, and that is not done yet`, fix: `it goes on by itself while the worker runs, once no job runs under the old name. Where the worker is stopped: ${AGAIN}` }];
	const [why, fix] = WAITS[journal.waits](journal);
	return [{ ok: false, label: `${named}, and its worker takes no job: ${why}`, fix }];
}
