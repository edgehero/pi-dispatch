/**
 * Doctor's resident lines (issue #1136, `DES-RESIDENT-SUPERVISOR`): one line per resident the triggers file assigns to
 * this host, from the status its supervisor last wrote (`resident:status:<name>`, `readResidents`), and one line on
 * whether the running egress proxy holds the residents' static rules. Nothing at all on a host that serves no resident.
 *
 * Words and counts only: the state and its closed reason, the segment, the heartbeat's age, the restarts inside the
 * crash-loop window, the stored pause's kind. Never a path, a value, or anything a resident wrote.
 */

/** The next step for each closed refusal reason, as doctor's `fix`. A reason not listed points at docs/reasons.md. */
const REFUSAL_FIX = Object.freeze({
	"credentials-not-built": "this release runs residents that hold no credential: remove models, secrets, secretsProfile, dayHoldUsd, forge and secretFiles from the entry until credentials and spend ship",
	"egress-host-not-allowed": "add each host of the entry's egress to egress-allowlist.conf, or remove it from the entry",
	"egress-provider-host": "a writer holds no model key: remove the provider's host from the entry's egress",
	"private-endpoint-unknown": "declare the endpoint in private-endpoints.json, or remove it from the entry",
	"day-hold-above-cap": "lower the entry's dayHoldUsd to at most PI_DAILY_COST_USD",
	"size-above-max": "lower the entry's memory or cpus, or raise PI_RESIDENT_MAX_MEMORY or PI_RESIDENT_MAX_CPUS",
	"project-unknown": "add the project to the projects file, or remove it from the entry",
	"folder-overlap": "move the entry's folder or exchange directories out of the deployment's folders, every trigger's folder and every other resident's",
	"folder-unreadable": "check that the worker's account can read the entry's folder and exchange directories",
	"host-budget": "free room on this host (fewer or smaller residents, a smaller PI_JOB_MEMORY or PI_JOB_CPUS), or raise PI_HOST_MEMORY_BUDGET or PI_HOST_CPU_BUDGET: a resident starts only while one default job still fits beside it",
	"egress-not-ready": "`pi-dispatch egress render` in the deployment folder, then reload the proxy (the line it prints); a proxy from before #918 needs `pi-dispatch up` first",
	"egress-off": "residents need the egress policy: remove PI_EGRESS=0",
	"image-capability": "build the resident's image from this release's job image, which declares the resident capability, and pin its new digest",
	"image-missing": "pull or build the resident's image on this host: the worker never pulls one",
	"venue-unsupported": "add the entry's venue to PI_BACKENDS, or name a venue this worker runs",
	"history-unwritable": "check that the worker can write its logs folder: a resident does not start without its audit row and record",
	"residents-dir-unwritable": "point PI_RESIDENTS_DIR at a folder this account owns, or fix its owner and mode",
	"pause-unreadable": "the worker could not read the queues' pause flags or the residents' pauses in Valkey; it starts nothing until it can",
	"lease-unreadable": "the worker could not reach Valkey to take the resident's lease",
	"runtime-unavailable": "the venue's runtime did not answer; `pi-dispatch doctor` above says why",
	"run-args-refused": "the worker would not build this resident's container on its venue: on Podman, check the job-user lines above (a resident runs keep-id and needs a user to map); then check the entry's folder and exchange paths",
});

const ageWords = (ms) => (ms === null || ms === undefined ? null : ms < 120_000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60_000)} min`);

/**
 * The lines. `entries` is the `residents` block, `workerName` this host's worker name, `read` what `readResidents`
 * answered for the assigned names (`{ residents, unreadable }`, or null when Valkey could not be asked at all), `egress`
 * the readiness of the proxy for residents (`{ ok }`, `{ ok: false, reason, why }`), or null when not asked.
 */
export function residentDoctorChecks({ entries, workerName, read, egress }) {
	const assigned = Object.values(entries ?? {}).filter((entry) => entry?.worker === workerName);
	if (assigned.length === 0) return [];
	const checks = [];
	const byName = new Map((read?.residents ?? []).map((row) => [row.name, row]));
	for (const entry of assigned) {
		const row = byName.get(entry.name) ?? null;
		const head = `Resident ${entry.name}`;
		if (read === null || read === undefined) {
			checks.push({ ok: false, warn: true, label: `${head}: its status could not be read (no Valkey to ask)`, fix: "check VALKEY_URL: the supervisor writes each resident's status there" });
			continue;
		}
		const status = row?.status ?? null;
		const paused = row?.paused ?? null;
		if (status === null) {
			checks.push({ ok: false, warn: true, label: `${head}: no status from its worker in the last day${paused ? ` (stored pause: ${paused.kind})` : ""}`, fix: `the worker named ${workerName} writes it every 5 s: check that it runs this release and reads this triggers file (PI_TRIGGERS_FILE)` });
			continue;
		}
		const beat = ageWords(status.heartbeatAgeMs);
		const segment = status.segment ? `segment ${status.segment.number}` : null;
		const facts = [segment, entry.heartbeat === false ? "no heartbeat" : beat ? `heartbeat ${beat} ago` : null, `${status.restarts} restart${status.restarts === 1 ? "" : "s"} in the window`, status.host !== workerName ? `written by ${status.host}` : null].filter(Boolean).join(", ");
		const what = `${status.state}${status.reason ? ` (${status.reason})` : ""}`;
		if (status.state === "running" || status.state === "starting") checks.push({ ok: true, label: `${head}: ${what}, ${facts}` });
		else if (status.state === "paused" && status.reason !== "exit-2") checks.push({ ok: true, label: `${head}: ${what}${status.reason === "kill-switch" ? ", stopped while dispatch is paused" : `, until pi-dispatch resident resume ${entry.name}`}` });
		else if (status.state === "refused") checks.push({ ok: false, warn: true, label: `${head}: refused (${status.reason ?? "no reason"})`, fix: REFUSAL_FIX[status.reason] ?? "docs/reasons.md#resident-refusal-reasons says what each reason means" });
		else if (status.state === "crash-loop") checks.push({ ok: false, warn: true, label: `${head}: stopped as a crash loop (${facts})`, fix: `read its log (pi-dispatch resident logs ${entry.name}), fix the cause, then pi-dispatch resident resume ${entry.name}` });
		else if (status.state === "paused") checks.push({ ok: false, warn: true, label: `${head}: stopped after exit 2`, fix: `read its log (pi-dispatch resident logs ${entry.name}), fix the cause, then pi-dispatch resident resume ${entry.name}` });
		else if (status.state === "elsewhere") checks.push({ ok: false, warn: true, label: `${head}: another worker holds its lease`, fix: `two workers carry the name ${workerName}: give each host its own PI_WORKER_NAME` });
		else checks.push({ ok: true, label: `${head}: ${what}, ${facts}` });
	}
	if (egress) {
		if (egress.ok) checks.push({ ok: true, label: "Residents: the running egress proxy holds the residents' rules (a CONNECT to 443 of each resident's own hosts only)" });
		else if (egress.reason === "egress-off") checks.push({ ok: false, label: "Residents: refused while PI_EGRESS=0", fix: REFUSAL_FIX["egress-off"] });
		else checks.push({ ok: false, label: `Residents: the running egress proxy does not hold the residents' rules (${egress.why ?? "unread"}), so no resident starts`, fix: REFUSAL_FIX["egress-not-ready"] });
	}
	return checks;
}
