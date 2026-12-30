/**
 * A machine that is in the fleet already gets a password of its own for Valkey (issue #1762, `valkey-own`), in place of the one that all share.
 *
 * The console on Valkey's own machine made the user (`valkey-machines.mjs`) and sends its password sealed to this machine's key, with the apply
 * alone. IT IS TRIED BEFORE IT IS WRITTEN: this machine signs in with it once, at the address it uses now, so what stands in `.env` after is a
 * pair that was let in. Two lines change, the user in `VALKEY_URL` and `VALKEY_PASSWORD`, in one write: one without the other lets nobody in.
 * The worker starts again once its jobs are done, and until then goes on with the password it had, which still works.
 */
import { createHash } from "node:crypto";
import { planEnvChange, writeEnvChange } from "./host-env-ops.mjs";
import { HOST_LIMITS, VALKEY_OWN_SEAL_KEY } from "./setup-contract.mjs";

const hash = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const refused = (reason, extra = {}) => ({ state: "refused", reason, ...extra });

/** `url` with `user` in it, or null where it names one already: that is somebody's own arrangement, and is left alone. */
export function urlWithUser(url, user) {
	try {
		const at = new URL(url);
		if (at.username !== "" || at.password !== "") return null;
		at.username = user;
		return at.href.replace(/\/$/, url.endsWith("/") ? "/" : "");
	} catch { return null; }
}

/** `envFile` what `planEnvChange` takes, `seal` this machine's opener, `signsIn(url, password)` whether Valkey lets that pair in, `receiver` and `restart` as the env operations have them. */
export function makeValkeyOwn({ host, envFile, seal = null, signsIn, valkeyHere = async () => null, receiver = null, restart = null, managed = false, lock = () => ({ release() {} }), now = Date.now }) {
	const plannedOf = (key, value, secret) => planEnvChange({ ...envFile, bootCheck: null, op: "env-set", key, value, origin: "valkey-own", ...(secret ? { secret: true } : {}) });
	async function look({ user }) {
		if (!seal) return refused("no-seal-key");
		if (!managed) return refused("not-managed");
		const here = await valkeyHere();
		if (here !== false) return refused(here === true ? "holds-valkey" : "valkey-unknown");
		const now_ = plannedOf("VALKEY_URL", "redis://127.0.0.1:6379", false);
		if (now_.refusal) return refused(now_.refusal);
		const url = urlWithUser(now_.before ?? "", user);
		// The service has to read both from this file, or a change of the file changes nothing.
		if (url === null || (envFile.processEnv?.VALKEY_URL ?? now_.before) !== now_.before) return refused("valkey-shadowed");
		const slot = plannedOf("VALKEY_PASSWORD", null, true);
		if (slot.refusal) return refused(slot.refusal);
		return { url, plan: { user }, digest: hash({ op: "valkey-own", host, user, env: now_.read.digest, identity: now_.read.identity }) };
	}
	function open(input, meta) {
		const at = Number(now());
		if (!Number.isSafeInteger(meta?.requestedAt) || at - meta.requestedAt > HOST_LIMITS.requestTtlMs || meta.requestedAt - at > HOST_LIMITS.aheadMs) return { refusal: "expired" };
		const opened = seal.open(input.sealed, { id: meta.id, host: meta.host, key: VALKEY_OWN_SEAL_KEY, op: "valkey-own", requestedAt: meta.requestedAt });
		const password = opened?.value?.toString("utf8") ?? "";
		opened?.value?.fill(0);
		return /^[A-Za-z0-9_-]{43}$/.test(password) ? { password } : { refusal: "seal-invalid" };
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
				const { password, refusal } = open(input, meta);
				if (refusal) return refused(refusal);
				if (!(await signsIn(got.url, password))) return refused("valkey-unknown");
				const user = plannedOf("VALKEY_URL", got.url, false), its = plannedOf("VALKEY_PASSWORD", password, true);
				if (user.refusal ?? its.refusal) return refused(user.refusal ?? its.refusal);
				const saved = writeEnvChange(user, { ...envFile, also: [["VALKEY_PASSWORD", password]] });
				if (saved.state !== "applied") return saved;
				const effects = ["write-env"], planned = await receiver?.plan();
				if (planned && !planned.refusal && (await receiver.apply(planned)).state === "applied") effects.push("restart-receiver");
				if (restart?.schedule?.({ mode: "drained", deadlineMs: HOST_LIMITS.envDrainedMinutes * 60_000 }) === true) effects.push("restart-scheduled");
				return { state: "applied", reason: "ready", effects, plan: got.plan };
			} finally {
				held?.release?.();
			}
		},
	};
}
