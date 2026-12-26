/**
 * A forge connected to one machine in one step (issue #1362, `forge-connect`): its address, the token pi works with and the webhook
 * secret, all from one form. The two secrets come sealed to this machine's key with the apply alone, as every other does.
 *
 * NOTHING IS WRITTEN BEFORE THE FORGE KNEW THE TOKEN. This machine asks the forge once who the token is (`askForge`), at the address the
 * person gave, following no redirect, so a typing mistake costs a refusal and not a receiver that does not start. Then the keys go into
 * the `.env` one after another under the setup lock, judged together by the worker's own boot check, the receiver restarts at once and
 * the worker when its jobs are done.
 */
import { createHash } from "node:crypto";
import { resolveAzureSelfId } from "./azure-identity.mjs";
import { planEnvChange, writeEnvChange } from "./host-env-ops.mjs";
import { HOST_LIMITS, forgeSealKey, forgeUrl } from "./setup-contract.mjs";

const hash = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const refused = (reason, extra = {}) => ({ state: "refused", reason, ...extra });

/** Each forge's keys. `mode` is how its receiver checks a delivery, a key with no default: set to what every version of the forge can do, and left alone where it is set. */
export const FORGE_KEYS = Object.freeze({
	gitlab: Object.freeze({ url: "GITLAB_URL", token: "GITLAB_TOKEN", hook: "GITLAB_WEBHOOK_SECRET", mode: Object.freeze(["GITLAB_WEBHOOK_MODE", "token"]) }),
	forgejo: Object.freeze({ url: "FORGEJO_URL", token: "FORGEJO_TOKEN", hook: "FORGEJO_WEBHOOK_SECRET", botId: "FORGEJO_BOT_ID" }),
	azure: Object.freeze({ url: "AZURE_ORG_URL", token: "AZURE_TOKEN", hook: "AZURE_WEBHOOK_SECRET", mode: Object.freeze(["AZURE_WEBHOOK_MODE", "basic"]) }),
});
/** What a GitLab token needs for a job to clone, push and comment (docs/gitlab.md); `api` alone holds the others. */
const GITLAB_SCOPE = "api";
const ASK_MS = 10_000;

async function json(fetchFn, url, headers) {
	const res = await fetchFn(url, { headers: { accept: "application/json", ...headers }, redirect: "error", signal: AbortSignal.timeout(ASK_MS) });
	let body = null;
	if (res.ok) try { body = await res.json(); } catch { body = null; }
	else try { await res.body?.cancel?.(); } catch { /* its status is the answer */ }
	return { status: res.status, body };
}
const nameOf = (v) => (typeof v === "string" && /^[^\u0000-\u001f\u007f]{1,128}$/.test(v) ? v : null);

/**
 * Who `token` is at `url`: `{ account }`, its name there or null, or `{ refusal }`: `forge-refused` (the forge does not know the token),
 * `forge-scope` (it does, and the token may not do what pi needs) or `forge-unreachable`. Never what the forge printed.
 */
export async function askForge({ forge, url, token, botId = null, fetchFn = fetch }) {
	const root = url.replace(/\/+$/, "");
	try {
		if (forge === "gitlab") {
			const who = await json(fetchFn, `${root}/api/v4/user`, { "PRIVATE-TOKEN": token });
			if (who.status === 401) return { refusal: "forge-refused" };
			if (who.status === 403) return { refusal: "forge-scope" };
			if (!Number.isInteger(who.body?.id)) return { refusal: "forge-unreachable" };
			// Its own scopes, where this GitLab says them (15.5 on); one that does not is taken at its word.
			const own = await json(fetchFn, `${root}/api/v4/personal_access_tokens/self`, { "PRIVATE-TOKEN": token }).catch(() => null);
			if (Array.isArray(own?.body?.scopes) && !own.body.scopes.includes(GITLAB_SCOPE)) return { refusal: "forge-scope" };
			return { account: nameOf(who.body.username) };
		}
		if (forge === "forgejo") {
			const who = await json(fetchFn, `${root}/api/v1/user`, { Authorization: `token ${token}` });
			if (who.status === 401) return { refusal: "forge-refused" };
			// A token of one repository may not ask who it is (docs/forgejo.md): the person says the account's number instead.
			if (who.status === 403) return botId === null ? { refusal: "forge-bot-id" } : { account: null };
			return Number.isInteger(who.body?.id) ? { account: nameOf(who.body.login) } : { refusal: "forge-unreachable" };
		}
		const who = await resolveAzureSelfId({ orgUrl: root, token, fetchFn: (at, init) => fetchFn(at, { ...init, signal: AbortSignal.timeout(ASK_MS) }) });
		return { account: nameOf(who.email) };
	} catch (error) {
		// Azure answers a token it does not know with a sign-in page or a 401, which its reader says as a setting to correct.
		return { refusal: forge === "azure" && /returned 40[13]|instead of JSON/.test(String(error?.message)) ? "forge-refused" : "forge-unreachable" };
	}
}

/**
 * `envFile` what `planEnvChange` takes, `seal` this machine's opener (null where it has no key), `receiver` and `restart` as the env
 * operations have them.
 */
export function makeForgeConnect({ host, envFile, seal = null, receiver = null, restart = null, managed = false, lock = () => ({ release() {} }), ask = askForge, now = Date.now }) {
	const plannedOf = (key, value, secret) => planEnvChange({ ...envFile, bootCheck: null, op: "env-set", key, value, origin: "queue", ...(secret ? { secret: true } : {}) });
	const receiverState = async () => {
		if (!receiver) return "none";
		const got = await receiver.plan();
		return ["missing-service", "missing-receiver"].includes(got?.refusal) ? "none" : !got || got.refusal ? "not-ours" : "restart";
	};
	async function look({ forge, url, botId = null }) {
		if (!seal) return refused("no-seal-key");
		const keys = FORGE_KEYS[forge];
		const at = plannedOf(keys.url, url, false);
		const token = plannedOf(keys.token, null, true), hook = plannedOf(keys.hook, null, true);
		for (const one of [at, token, hook]) if (one.refusal) return refused(one.refusal);
		if (botId !== null && (keys.botId === undefined || plannedOf(keys.botId, botId, false).refusal)) return refused("invalid-value");
		// A receiver that checks GitLab's own signature needs the signing token GitLab made (docs/gitlab.md), which nobody here can make:
		// its check and its secret stay as they are, and the one this console made is not written.
		const keepsHook = forge === "gitlab" && plannedOf(keys.mode[0], keys.mode[1], false).before === "signature";
		return {
			plan: { forge, keepsHook, url: { before: at.before === null || at.before === "" ? null : forgeUrl(at.before) ? at.before : "an address that is not shown", after: url }, token: token.slotSet === true, hook: hook.slotSet === true, receiver: await receiverState(), managed: managed === true, account: null },
			digest: hash({ op: "forge-connect", host, forge, url, botId, env: at.read.digest, identity: at.read.identity }),
		};
	}
	function open(input, meta) {
		const at = Number(now());
		if (!Number.isSafeInteger(meta?.requestedAt) || at - meta.requestedAt > HOST_LIMITS.requestTtlMs || meta.requestedAt - at > HOST_LIMITS.aheadMs) return { refusal: "expired" };
		const opened = seal.open(input.sealed, { id: meta.id, host: meta.host, key: forgeSealKey(input.forge), op: "forge-connect", requestedAt: meta.requestedAt });
		if (!opened?.value) return { refusal: "seal-invalid" };
		try {
			const { token, hook, ...more } = JSON.parse(opened.value.toString("utf8"));
			return typeof token === "string" && token !== "" && typeof hook === "string" && hook !== "" && Object.keys(more).length === 0 ? { token, hook } : { refusal: "seal-invalid" };
		} catch {
			return { refusal: "seal-invalid" };
		} finally {
			opened.value.fill(0);
		}
	}
	return {
		async plan(input) { const got = await look(input); return got.state ? got : { state: "planned", reason: "ready", digest: got.digest, plan: got.plan }; },
		async apply(input, expected, meta = {}) {
			if (input.sealed === undefined) return refused("invalid-request");
			const held = lock();
			if (held?.refusal) return refused(held.refusal);
			try {
				const got = await look(input);
				if (got.state) return got;
				if (got.digest !== expected) return refused("plan-stale");
				const secrets = open(input, meta);
				if (secrets.refusal) return refused(secrets.refusal);
				const { forge, url, botId = null } = input;
				const keys = FORGE_KEYS[forge];
				const who = await ask({ forge, url, token: secrets.token, botId });
				if (who.refusal) return refused(who.refusal);
				const changes = [[keys.url, url, false], [keys.token, secrets.token, true], ...(got.plan.keepsHook ? [] : [[keys.hook, secrets.hook, true]]), ...(botId === null ? [] : [[keys.botId, botId, false]])];
				if (keys.mode) { const [name, value] = keys.mode; const set = plannedOf(name, value, false); if (!set.refusal && (set.before === null || set.before === "")) changes.push([name, value, false]); }
				// All of them together, as the worker's next start would read them, before the first is written.
				for (const [key, value, secret] of changes) { const one = plannedOf(key, value, secret); if (one.refusal) return refused(one.refusal); }
				if (typeof envFile.bootCheck === "function") {
					const fails = (env) => { try { envFile.bootCheck(env); return false; } catch { return true; } };
					if (fails({ ...envFile.processEnv, ...Object.fromEntries(changes.map(([key, value]) => [key, value])) }) && !fails(envFile.processEnv ?? {})) return refused("invalid-value");
				}
				const effects = [];
				for (const [key, value, secret] of changes) {
					const one = plannedOf(key, value, secret);
					const done = one.refusal ? { state: "refused", reason: one.refusal } : one.unchanged ? { state: "applied" } : writeEnvChange(one, envFile);
					if (done.state !== "applied") return effects.length > 0 ? { state: "partial", reason: done.reason, effects } : refused(done.reason);
					if (effects.length === 0) effects.push("write-env");
				}
				const plan = { ...got.plan, account: who.account };
				if (got.plan.receiver === "restart") {
					const planned = await receiver.plan();
					const back = planned?.refusal ? { state: "refused", reason: planned.refusal } : await receiver.apply(planned);
					if (back.state !== "applied") return { state: "partial", reason: back.reason === "ready" ? "process-failed" : back.reason, effects, plan };
					effects.push("restart-receiver");
				}
				if (managed && restart?.schedule?.({ mode: "drained", deadlineMs: HOST_LIMITS.envDrainedMinutes * 60_000 }) === true) effects.push("restart-scheduled");
				return { state: "applied", reason: "ready", effects, plan };
			} finally {
				held?.release?.();
			}
		},
	};
}
