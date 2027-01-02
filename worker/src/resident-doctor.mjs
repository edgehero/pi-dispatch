/**
 * Doctor's resident lines (issue #1136, `DES-RESIDENT-SUPERVISOR`): one line per resident the triggers file assigns to
 * this host, from the status its supervisor last wrote (`resident:status:<name>`, `readResidents`), or, where another
 * worker holds its lease, from the lease (`residentElsewhereOf`, issue #1153), and one line on
 * whether the running egress proxy holds the residents' static rules. Nothing at all on a host that serves no resident.
 *
 * Words and counts only: the state and its closed reason, the segment, the heartbeat's age, the restarts inside the
 * crash-loop window, the stored pause's kind, one more line where its egress grant has not held since a check (issue
 * #1152), one more where no check could read its egress proxy since a first one (issue #1158), and for a model-side
 * resident one more line with today's hold, settled and held amounts. Issue #1761: one line for all of them where their
 * folder is in the operating system's temporary folder and one of them has pages, questions or messages, since what it has not
 * read yet is only there. Never a path, a value, or anything a resident wrote.
 */

import { formatMicros } from "./money.mjs";
import { RESIDENT_DAY_CRASHED_TEXT, residentDayCrashed } from "./resident-segments.mjs";
import { RESIDENT_EGRESS_UNREAD_TEXT, residentEgressLostText, residentElsewhereOf } from "./resident-state.mjs";

/** The next step for each closed refusal reason, as doctor's `fix`. A reason not listed points at docs/reasons.md. */
const REFUSAL_FIX = Object.freeze({
	"credentials-not-built": "a worker built without residents' credentials refused it: run this release on the entry's worker",
	"console-not-local": "the Assistant runs on the console's host: name that host's worker in the entry, or give this host's console a loopback or unix PI_CONSOLE_LISTEN",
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
	"model-unknown": "list models the catalog or the overlay's models.json knows (a Radius decision model is not in the catalog), or fix models.json if pi would not load it",
	"model-unpriced": "list a chat model the runner's cost bound can price, or a classifier priced on input only with a known context window: every resident call runs under its segment's cap",
	"model-fallback-unlisted": "add the server-side fallbacks the listed model declares to the entry's models, or list another model",
	"model-overlay-unreadable": "the overlay's models.json could not be read just now; the worker asks again",
	"secret-profile-unknown": "declare the entry's secretsProfile in PI_SECRET_PROFILES or the settings overlay, with an executable resolver",
	"secret-profile-ambiguous": "the entry's secretsProfile is declared both in PI_SECRET_PROFILES and in the settings overlay: keep one",
	"secret-name-reserved": "a key the entry declares is on PI_FORWARD_ENV, so the deployment already sets it: remove one of the two",
	"secret-unresolved": "run the profile's resolver by hand against each reference the entry declares: it refused one or printed nothing",
	"secret-resolver-unreachable": "the profile's resolver could not reach its store just now; the worker asks again",
	"provider-unconfigured": "declare the provider's API key in the entry's secrets or the worker's environment, or sign its provider's subscription in on this host (the console's sign-in, or `pi-dispatch auth login <connection>`)",
	"dollar-cap": "a dollar window would not take the segment's reservation: wait for the window, or raise PI_DAILY_COST_USD, the folder's scoped row, its project's row or the model's row",
	"budget-unreadable": "the worker could not reserve the segment's hold in Valkey; it starts nothing until it can",
	"dollar-windows-too-many": "the segment's hold would cover more dollar windows than a hold's record keeps; a resident's own windows always fit, so report it with the worker's resident_reserve_too_wide log line",
	"forge-profile-unknown": "declare the entry's forge.profile in PI_RENEWABLE_PROFILES (env only), with an executable resolver of your own GitHub App",
	"forge-resolver-unreachable": "the renewable profile's resolver did not answer (exit 1, a timeout or a spawn fault); the worker asks again",
	"forge-token-refused": "run the renewable resolver by hand with the resident's name: it must print one JSON object, an installation token (ghs_) of your own App and an expiresAt at most 65 minutes ahead; the worker's log line resident_forge_refused says which rule refused it",
	"credential-expired": "the writer's token could not be renewed before it ran out: run the renewable resolver by hand; the worker starts it again once a start's resolve answers",
	"model-endpoint-undeclared": "a listed model's server (its overlay baseUrl) is on a port other than 443 and neither model-endpoints.json nor a private endpoint the entry names covers it: declare it in model-endpoints.json, then `pi-dispatch egress render` and the reload it prints",
	"egress-grant-too-long": "its hosts, private endpoints and the model endpoints its models dial come to more than the 14 lines its egress grant holds: list fewer",
	"starter-missing": "its starter has no desk/ folder in the deployment's starters/ folder on this host: apply the starter in the console here, or delete the desk's entry",
	"auth-reauth-required": "its subscription sign-in needs signing in again: sign in on its owner host (the console's sign-in, or `pi-dispatch auth login <connection>`)",
	"auth-connection-missing": "the login it uses is not in this host's connections file: add it there and sign it in, or let the entry use one that is there",
	"auth-refresh-uncertain": "its subscription sign-in needs signing in again: sign in on its owner host (the console's sign-in, or `pi-dispatch auth login <connection>`)",
	"auth-snapshot-too-short": "its subscription sign-in needs signing in again: sign in on its owner host (the console's sign-in, or `pi-dispatch auth login <connection>`)",
	"auth-binding-changed": "its subscription sign-in needs signing in again: sign in on its owner host (the console's sign-in, or `pi-dispatch auth login <connection>`)",
	"subscription-stale-binding": "its subscription sign-in needs signing in again: sign in on its owner host (the console's sign-in, or `pi-dispatch auth login <connection>`)",
	"auth-owner-host": "its subscription connection belongs to another host: name that host's worker in the entry",
	"auth-adapter-unavailable": "its Claude sign-in's reviewed adapter is not staged as its connection names it: run `pi-dispatch import-pi --with-packages` and check the connection's digest",
	"auth-adapter-conflicting": "its Claude sign-in's reviewed adapter is not staged as its connection names it: run `pi-dispatch import-pi --with-packages` and check the connection's digest",
	"auth-adapter-unapproved": "its Claude sign-in's reviewed adapter is not staged as its connection names it: run `pi-dispatch import-pi --with-packages` and check the connection's digest",
	"auth-adapter-unsupported": "its Claude sign-in's reviewed adapter is not staged as its connection names it: run `pi-dispatch import-pi --with-packages` and check the connection's digest",
	"auth-adapter-disabled": "its Claude sign-in's reviewed adapter is not staged as its connection names it: run `pi-dispatch import-pi --with-packages` and check the connection's digest",
	"auth-store-unavailable": "the subscription's store or usage could not be read; the worker tries again",
	"auth-usage-unavailable": "the subscription's store or usage could not be read; the worker tries again",
	"subscription-observation-required": "the subscription's store or usage could not be read; the worker tries again",
	"auth-policy-invalid": "its models and its subscription connection do not fit together: check auth-connections.json and the entry's models",
	"auth-policy-google-client": "the connections file has a Google AI Ultra row without a valid `client`, which stops every subscription on this host: set it to \"pi\" or your own Google client",
	"auth-policy-next-terms": "the connections file has a list of next logins without the word that a person read the plans' terms, which stops every subscription on this host: set `acceptsNextLoginTerms: true` or take the list out",
	"auth-policy-credit": "the connections file has a login's included credit that is not one: it needs its amount, how it renews, its next billing day, a key slot no other login names and `confirmsNoPaidCredits: true`, on a Claude or ChatGPT login. That stops every subscription on this host: correct its `credit` or take it out",
	"auth-policy-unpaid-terms": "the connections file has a Google AI Ultra row that does not accept Google's Unpaid Services terms, which stops every subscription on this host: set `acceptsGoogleUnpaidServicesTerms: true` or take the row out",
	"auth-model-unverified": "its models and its subscription connection do not fit together: check auth-connections.json and the entry's models",
	"auth-capability-unsupported": "its models and its subscription connection do not fit together: check auth-connections.json and the entry's models",
	"auth-endpoint-unsupported": "its models and its subscription connection do not fit together: check auth-connections.json and the entry's models",
	"auth-model-not-offered": "it names a model its ChatGPT or Google AI Ultra sign-in does not offer: name one the sign-in offers (doctor lists them under the connection)",
	"auth-venue-unsupported": "its models and its subscription connection do not fit together: check auth-connections.json and the entry's models",
	"auth-route-unbounded": "its models and its subscription connection do not fit together: check auth-connections.json and the entry's models",
	"auth-mixed-billing": "its models and its subscription connection do not fit together: check auth-connections.json and the entry's models",
	"auth-credit-cap-required": "its connection has paid extra usage: lower `dayHoldUsd` to the connection's credit, or turn extra usage off",
	"subscription-extra-usage": "its connection has paid extra usage: lower `dayHoldUsd` to the connection's credit, or turn extra usage off",
	"messages-not-built": "this worker does not deliver a resident's messages yet: take messages out of the entry, or run it on a worker of the release that does",
	"forge-read-not-built": "this worker does not read an item's text for a resident yet: take forgeRead out of the entry, or run it on a worker of the release that does",
});

/**
 * Issue #1152: a running resident whose grant a check found not holding, from its status's `egress.lost`: since when,
 * what failed and what it reaches meanwhile (`residentEgressLostText`), and the step that helps. Null for none.
 */
function egressLine(entry, status) {
	const lost = status.egress?.lost;
	if (!lost) return null;
	const stayed = lost.detach === "blocked"
		? " The proxy stayed on its network because the detach gate refused to take it off: the worker's log line resident_egress_detach_blocked says why, and on a rootless Podman 4.x the gate takes it off only while the rootless network keeper pi-dispatch-netns-keeper holds."
		: lost.detach === "failed"
			? " The proxy stayed on its network because its disconnect failed: the worker's log line resident_egress_detach_blocked says so."
			: "";
	return { ok: false, warn: true, label: `Resident ${entry.name}: its egress grant has not held since ${lost.at}: ${residentEgressLostText(lost)}`, fix: `check the egress proxy and the deployment's grant folder: the worker checks again every 30 s and writes the grant where the proxy sits.${stayed}` };
}

/**
 * Issue #1158: a running resident whose egress check could not read the proxy, from its status's `egressUnread`: since
 * when, and that no check can confirm or restore its grant meanwhile (`RESIDENT_EGRESS_UNREAD_TEXT`), with the step
 * that helps. Null for none.
 */
function egressUnreadLine(entry, status) {
	const unread = status.egressUnread;
	if (!unread) return null;
	return { ok: false, warn: true, label: `Resident ${entry.name}: its egress grant has gone unconfirmed since ${unread.since}: ${RESIDENT_EGRESS_UNREAD_TEXT}`, fix: "check that the egress proxy runs and that its runtime answers an inspect of it: the worker checks again every 30 s, and a check that reads the proxy ends this, putting the proxy and its grant back where either is missing" };
}

/**
 * Issue #1153: a resident another worker holds the lease of, from the lease (`residentElsewhereOf`), never from a status
 * row, which a worker without the lease never writes: held by another worker name, or under this one by one of two live
 * workers that carry it. Said before the holder's own status lines, which follow it where the holder wrote the status.
 */
function elsewhereLine(entry, away, workerName) {
	const head = `Resident ${entry.name}`;
	if (away.why === "lease") return { ok: false, warn: true, label: `${head}: its lease is held by ${away.host}, not by ${workerName}, the worker its entry names`, fix: `the worker named ${away.host} keeps it while its own triggers file names it there: give both workers the same triggers file, and ${away.host} lets it go on its next tick` };
	return { ok: false, warn: true, label: `${head}: two workers carry the name ${away.host}, and the one without its lease starts nothing`, fix: "give each host its own PI_WORKER_NAME, then restart both workers" };
}

const ageWords = (ms) => (ms === null || ms === undefined ? null : ms < 120_000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60_000)} min`);
const usd = (micros) => `$${formatMicros(micros)}`;

/**
 * Issue #1136: a model-side resident's spend today, from its day ledger (`readResidentDaySpend`, `read.spend[name]`):
 * its day hold, what its segments settled and what the running one holds. A ledger that could not be read is said, never
 * guessed.
 */
/** Issue #1218: what a model side's running segment signs in with, from its status's `login`. */
function loginLine(entry, status) {
	const login = status.login;
	if (!login) return { ok: true, label: `Resident ${entry.name}: model login, an API key or a local model (no subscription sign-in in this segment)` };
	return { ok: true, label: `Resident ${entry.name}: model login, the ${login.providers.join(", ")} subscription, ${login.notional ? "included in the subscription (counted at list price against its day hold, never billed)" : "with paid extra usage (calls past what the subscription includes are billed, within its day hold)"}` };
}

function spendLine(entry, spend) {
	const head = `Resident ${entry.name}`;
	const hold = Number.isSafeInteger(entry.dayHoldMicros) ? entry.dayHoldMicros : 0;
	if (!spend || spend.unreadable || spend.unknown || !Number.isSafeInteger(spend.settledMicros) || !Number.isSafeInteger(spend.heldMicros)) {
		return { ok: false, warn: true, label: `${head}: today's spend against its ${usd(hold)} day hold could not be read`, fix: "check Valkey: the supervisor keeps each model-side resident's day in resident:budget:<name>:<day>" };
	}
	return { ok: true, label: `${head}: today (UTC ${spend.day}) hold ${usd(hold)}${spend.moreMicros ? ` and ${usd(spend.moreMicros)} given again after a crash` : ""}, settled ${usd(spend.settledMicros)}, held ${usd(spend.heldMicros)}${residentDayCrashed(spend, hold) ? `, ${RESIDENT_DAY_CRASHED_TEXT}` : ""}` };
}

/**
 * The lines. `entries` is the `residents` block, `workerName` this host's worker name, `read` what `readResidents`
 * answered for the assigned names (`{ residents, unreadable }`, or null when Valkey could not be asked at all), `egress`
 * the readiness of the proxy for residents (`{ ok }`, `{ ok: false, reason, why }`), or null when not asked.
 */
export function residentDoctorChecks({ entries, workerName, read, egress, tempFolder = false }) {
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
		const away = residentElsewhereOf({ entry, lease: row?.lease ?? null, status });
		if (away !== null) {
			checks.push(elsewhereLine(entry, away, workerName));
			// The holder's own status stands beside the warning (its crash loop, its egress); a row its holder did not write
			// says nothing of where it runs now.
			if (!away.said) {
				if (entry.side === "model") checks.push(spendLine(entry, read.spend?.[entry.name]));
				continue;
			}
		}
		if (status === null) {
			checks.push({ ok: false, warn: true, label: `${head}: no status from its worker in the last day${paused ? ` (stored pause: ${paused.kind})` : ""}`, fix: `the worker named ${workerName} writes it every 5 s: check that it runs this release and reads this triggers file (PI_TRIGGERS_FILE)` });
			if (entry.side === "model") checks.push(spendLine(entry, read.spend?.[entry.name]));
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
		else checks.push({ ok: true, label: `${head}: ${what}, ${facts}` });
		const egressLost = egressLine(entry, status);
		if (egressLost !== null) checks.push(egressLost);
		const egressUnread = egressUnreadLine(entry, status);
		if (egressUnread !== null) checks.push(egressUnread);
		if (entry.side === "model" && status.segment) checks.push(loginLine(entry, status));
		if (entry.side === "model") checks.push(spendLine(entry, read.spend?.[entry.name]));
	}
	if (tempFolder && assigned.some((entry) => entry.pages || entry.messages)) checks.push({ ok: false, warn: true, label: "Residents: their folder is in the temporary folder, which this system empties by itself: their pages, and the answers and messages they have not read yet, can be lost", fix: "set PI_RESIDENTS_DIR to a folder that stays, move what is in the old one there while the worker is stopped, and start it again (docs/residents.md)" });
	if (egress) {
		if (egress.ok) checks.push({ ok: true, label: "Residents: the running egress proxy holds the residents' rules (a CONNECT to 443 of each resident's own hosts only)" });
		else if (egress.reason === "egress-off") checks.push({ ok: false, label: "Residents: refused while PI_EGRESS=0", fix: REFUSAL_FIX["egress-off"] });
		else checks.push({ ok: false, label: `Residents: the running egress proxy does not hold the residents' rules (${egress.why ?? "unread"}), so no resident starts`, fix: REFUSAL_FIX["egress-not-ready"] });
	}
	return checks;
}
