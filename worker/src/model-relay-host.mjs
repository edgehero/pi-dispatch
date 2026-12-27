/**
 * The worker's half of `model-relay-field.mjs` (issue #1311): what this machine says of its model relay with each beat. The relay is
 * asked over loopback, off the beat and once a minute at most; a beat says the last answer. Whether a job gets there through the
 * egress proxy is asked before each job and by doctor, not here.
 */
import { get as httpGet, Agent } from "node:http";
import { MODEL_RELAY_VERSION } from "./model-relay-contract.mjs";
import { openRelayGrants, relayAgreement, relayFolders, relayInstalled, relayPlace, relayProven } from "./model-relay-files.mjs";
import { relayField } from "./model-relay-field.mjs";
import { relayPlan } from "./model-relay-job.mjs";

export const RELAY_ASK_MS = 60_000;

/** What answers on the relay's port: `{ state: "up", release }`, `down` for nothing, `other` for anything that is not this version's relay in this very folder (`place`). */
export function askRelayHere({ port, place, get = httpGet, timeoutMs = 5_000 }) {
	return new Promise((resolve) => {
		const req = get({ host: "127.0.0.1", port, path: "/health", agent: new Agent(), timeout: timeoutMs }, (res) => {
			let text = "";
			res.setEncoding("utf8");
			res.on("data", (part) => (text = `${text}${part}`.slice(0, 4_096)));
			res.on("error", () => resolve({ state: "down" }));
			res.on("end", () => {
				try {
					const said = JSON.parse(text);
					resolve(said.relay === "pi-dispatch" && said.version === MODEL_RELAY_VERSION && (place === undefined || said.place === place) ? { state: "up", release: said.release ?? null } : { state: "other" });
				} catch {
					resolve({ state: "other" });
				}
			});
		});
		req.on("timeout", () => req.destroy(new Error("no answer")));
		req.on("error", () => resolve({ state: "down" }));
	});
}

/** For each provider this machine has a login for, `relay` or why it stays in the job. The rule is the one a job is judged by. */
function providersOf({ provider, model, held, managed, env, overlayModels }) {
	const others = (held ?? []).filter((name) => name !== provider);
	const { providers, stays } = relayPlan({ env, job: { provider, model, models: others.map((name) => `${name}/any`) }, subscriptionAuth: managed.map((name) => ({ provider: name })), overlayModels });
	return { ...stays, ...Object.fromEntries(Object.keys(providers).map((name) => [name, "relay"])) };
}

/** `() => text` for the row. `logins()` gives `{ held, managed }`: the providers with a login here, and the ones that are a subscription's. */
export function makeRelayTelemetry({ cwd, setting, port, serves, env, provider, model, logins, overlayModels = () => null, ask = askRelayHere, now = Date.now, fs }) {
	const files = fs === undefined ? {} : { fs };
	let answer = null;
	let askedAt = null;
	let asking = null;
	const refresh = () => {
		if (asking !== null || (askedAt !== null && now() - askedAt < RELAY_ASK_MS)) return;
		askedAt = now();
		asking = Promise.resolve().then(() => ask({ port, place: relayPlace(relayFolders(cwd), files) })).then((said) => (answer = said), () => (answer = { state: "down" })).finally(() => (asking = null));
	};
	return () => {
		try {
			const { runs, enforceSince, off } = relayAgreement(cwd, files);
			const mode = setting === "off" ? "off" : setting === "enforce" || (setting === "auto" && enforceSince !== null) ? "enforce" : "count";
			const due = setting !== "off" && (setting !== "auto" || relayProven(cwd, files));
			const wanted = due || relayInstalled(cwd, files);
			if (setting !== "off" && serves && wanted) refresh();
			const state = setting === "off" ? "off" : !serves ? "no-policy" : !wanted ? "not-set-up" : (answer?.state ?? "unasked");
			return relayField({ setting, state, mode, runs, due, jobs: openRelayGrants(cwd, files), release: answer?.release ?? null, apart: typeof off?.at === "string" ? off.at.slice(0, 10) : null, main: provider, providers: providersOf({ provider, model, env, overlayModels: overlayModels(), ...logins() }) });
		} catch {
			// A folder that cannot be read says nothing of the relay, and nothing here may cost a beat.
			return "";
		}
	};
}
