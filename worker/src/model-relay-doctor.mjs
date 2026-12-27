/**
 * Doctor's lines on the model relay (issue #1311): whether jobs of this machine reach it, asked the way a job does, and for each
 * provider with a key here whether that key stays out of the job.
 */

import { providerKeyCandidates } from "./env-allowlist.mjs";
import { RELAY_PROVIDERS, RELAY_PROVIDER_NAMES, modelRelayPort, modelRelaySetting } from "./model-relay-contract.mjs";
import { relayAgreement, relayFolders, relayInstalled, relayPlace, relayProven } from "./model-relay-files.mjs";
import { askRelay, relayPlan } from "./model-relay-job.mjs";
import { RELAY_AGREEING_RUNS, RELAY_STAYS } from "./model-relay-record.mjs";

const INSTALL = "`pi-dispatch service install --relay` in the deployment folder";
const FIXES = {
	rules: "`pi-dispatch egress render` in the deployment folder, then the reload it prints: the proxy's rules do not let a job reach the relay",
	down: `start it: \`pi-dispatch service start --relay\`. Where it was never installed: ${INSTALL}`,
	other: "something else answers on the relay's port, or a relay of another deployment folder or version: `pi-dispatch service restart --relay`, or give the relay another port (PI_MODEL_RELAY_PORT in .env, then restart the relay and the worker and run `pi-dispatch egress render`)",
	unread: "the egress proxy could not be asked: see the proxy's own line",
};
const WHY = {
	rules: "the egress proxy refuses its address",
	down: "it does not answer",
	other: "another program, or the relay of another folder or version, answers on its port",
	unread: "the egress proxy could not be asked for it",
};

const dollars = (micros) => `$${(micros / 1e6).toFixed(4)}`;
/** Whether the relay only counts, or keeps to a job's cap too, and what stands between the two. */
function countLines(setting, { runs, enforceSince, off }) {
	const enforces = setting === "enforce" || (setting === "auto" && enforceSince !== null);
	const label = enforces
		? "Model relay: it keeps each job to its cost cap too, beside the job's own meter"
		: setting === "count"
			? "Model relay: it only counts beside the job's own meter (PI_MODEL_RELAY=count)"
			: `Model relay: it counts beside the job's own meter. ${runs} of ${RELAY_AGREEING_RUNS} jobs in a row agreed, and then it keeps each job to its cost cap too`;
	if (off === null || runs >= RELAY_AGREEING_RUNS) return [{ ok: true, label }];
	const apart = `on ${String(off.at).slice(0, 10)} a job's relay counted ${off.calls} calls and ${dollars(off.costMicros)}, its own meter ${off.meterCalls} and ${dollars(off.meterMicros)}`;
	return [{ ok: true, label }, { ok: false, warn: true, label: `Model relay: the two counts were apart: ${apart}`, fix: "open that day's runs: a run's page shows both counts. If it happens again, report it with that run's record" }];
}

/** Every variable whose value decides what the plan says, for doctor to read as the service does. */
export function relayKeyNames(env) {
	return [...new Set([...RELAY_PROVIDER_NAMES.flatMap((name) => [RELAY_PROVIDERS[name].variable, ...providerKeyCandidates(name)]), ...(env.PI_FORWARD_ENV ?? "").split(",").map((name) => name.trim()).filter((name) => name !== "")])];
}

/**
 * `bins`: the runtimes whose proxy runs, `{ bin, prefix }`. `keys` is an environment with the provider keys as the service reads them;
 * no value of it is said. `subscriptions`: the providers this machine is signed in to. `imageKnows(bin)`: the job image's name and whether
 * its runner knows the relay, `{ image, knows }`, or null where it could not be read.
 */
export async function modelRelayChecks({ env, cwd, armed, bins, proxy, provider, model, keys, subscriptions = [], overlayModels = null, imageKnows = null, spawnFn, ask = askRelay }) {
	let setting;
	let port;
	try {
		setting = modelRelaySetting(env.PI_MODEL_RELAY);
		port = modelRelayPort(env.PI_MODEL_RELAY_PORT);
	} catch (error) {
		return [{ ok: false, label: `Model relay: ${error.message}, so the worker does not start`, fix: "correct the line in .env, then restart the worker" }];
	}
	if (setting === "off") return [{ ok: true, label: "Model relay: off here (PI_MODEL_RELAY=off), so every job holds its model key itself" }];
	// Without the egress policy a job reaches everything as it is, and without Docker or Podman none would use a relay.
	if (!armed || bins.length === 0) return [];
	const installed = relayInstalled(cwd);
	const due = setting !== "auto" || relayProven(cwd);
	if (!installed && !due) return [{ ok: false, warn: true, label: "Model relay: not set up, so every job holds its model key itself", fix: `${INSTALL}. Jobs then get a token of their own, and it ends with the job` }];
	const out = [];
	let up = false;
	for (const { bin, prefix = "" } of bins) {
		const answer = await ask({ spawnFn, bin, proxy, port, place: relayPlace(relayFolders(cwd)) });
		up ||= answer.up;
		if (answer.up) out.push({ ok: true, label: `${prefix}Model relay: jobs reach it (port ${port}${setting === "auto" ? "" : `, PI_MODEL_RELAY=${setting}`})` });
		else out.push({ ok: false, warn: !due, label: `${prefix}Model relay: jobs do not reach it: ${WHY[answer.why]}. ${due ? "Jobs wait for it" : "Until it answers once, jobs hold their model key themselves"}`, fix: FIXES[answer.why] });
	}
	if (!up) return out;
	const others = RELAY_PROVIDER_NAMES.filter((name) => name !== provider && providerKeyCandidates(name).some((variable) => keys[variable]));
	const { providers, stays } = relayPlan({ env: keys, job: { provider, model, models: others.map((name) => `${name}/any`) }, subscriptionAuth: subscriptions.map((name) => ({ provider: name })), overlayModels });
	const kept = Object.keys(providers);
	if (kept.length > 0) out.push({ ok: true, label: `Model relay: the key stays out of the job for ${kept.join(", ")}` });
	const inside = Object.entries(stays).map(([name, why]) => `${name} (${RELAY_STAYS[why]})`);
	if (inside.length > 0) out.push({ ok: true, label: `Model relay: these keep their login in the job: ${inside.join(", ")}` });
	if (kept.length === 0) return out;
	// A job whose key would go to the relay is refused on an image from before it.
	for (const { bin, prefix = "" } of bins) {
		const image = imageKnows === null ? null : await imageKnows(bin);
		if (image?.knows === false) out.push({ ok: false, label: `${prefix}Model relay: the job image ${image.image} is from before it, so each job whose key would go to the relay is refused`, fix: "use the job image of this release (`pi-dispatch up` brings it, or build your own on it). Until then PI_MODEL_RELAY=off in .env gives jobs the key itself" });
	}
	out.push(...countLines(setting, relayAgreement(cwd)));
	return out;
}
