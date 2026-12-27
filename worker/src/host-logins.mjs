/**
 * A person's changes to the logins of this host (issue #1605, `INT-HOST-REQUESTS`, `REQ-WORK-LOGINS`): add one, its name and plan,
 * which one is a provider's default, the list of next logins, the credit that comes with its plan, what a job may cost past it, a login that another machine keeps, and taking one away. Asked from the console and done by the worker
 * whose file it is, or by `pi-dispatch auth` on that machine: the same plan and the same apply for both.
 *
 * Each is a plan and an apply bound to the plan's digest, which holds every byte of the file, so what a person confirms is what is
 * written. An apply plans again under the lock of the file's own folder (login-wiring.mjs). The worker reads the file at each use, so it needs no restart.
 *
 * A LOGIN OF ANOTHER MACHINE is a row that only names it (issue #1642): written where that machine runs and says it keeps the login, so
 * a typing mistake makes no login that nobody has. Its sign-in, its limits and its amounts stay that machine's own to change.
 *
 * THESE DECIDE WHO PAYS, so none happens by itself: adding a login makes it nobody's default, and taking one away is refused while
 * anything names it, or while something that could was not read. No credential is in an input, a plan, a result or a log line: a
 * Claude login takes the reviewed package this host has, a Google one pi's client or the client of a login this host already has.
 */
import { createHash } from "node:crypto";
import { COMMUNITY_AUTH_ADAPTERS } from "./community-auth-metadata.mjs";
import { HOST_LOGIN_OPERATIONS, LOGIN_USES_LISTED, creditFacts, extraMicrosOf } from "./login-contract.mjs";
import { editLogins, loginFileDigest, readLoginFile, writeLoginFile } from "./login-file.mjs";
import { creditCycle, creditKeyNameOf, creditUsdOf, creditMicros, spentMicrosOf } from "./plan-credit.mjs";
import { creditView, leftBefore } from "./plan-credit-counter.mjs";
import { AUTH_STATES } from "./setup-contract.mjs";

const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const refused = (reason, extra = {}) => ({ state: "refused", reason, ...extra });
const GOOGLE = "google-ai-ultra";

/**
 * `path` is the connections file (null where this host is set up for none), `stagedAdapters()` the reviewed packages staged here,
 * each `{ adapter, root, digest }`, `stateOf(id)` a login's sign-in as this host's status says it, `usesOf` login-uses.mjs',
 * `alsoOn(id)` the other machines that keep a login of that id, `changed()` publishes what this host keeps after a write. `counter` is
 * this host's count of what was spent of each credit (plan-credit-counter.mjs) and `keyState(slot)` how a credit's slot stands here.
 * `overExtra(login, bound, micros)` the automations that an amount for paid extra usage stops on a login (login-over.mjs).
 */
export function makeLoginOperations({ host, path = null, stagedAdapters = () => [], stateOf = async () => "unknown", usesOf, alsoOn = async () => null, counter = null, keyState = () => "missing", overExtra = () => ({ stops: [], unread: ["automations"] }), now = Date.now, lock, changed = async () => {}, fs, uid }) {
	const io = { ...(fs ? { fs } : {}), ...(uid === undefined ? {} : { uid }) };

	/** The row a new login of `provider` gets, or what is missing for one. */
	function rowFor(input, rows) {
		const base = { id: input.connection, provider: input.provider };
		const mine = rows.filter((row) => row.provider === input.provider && row.ownerHost === host);
		if (input.provider === GOOGLE) {
			if (input.terms !== true) return refused("login-terms-missing");
			if (input.client === undefined) return refused("login-client-missing");
			const like = input.client === "pi" ? null : mine.find((row) => row.id === input.client);
			if (like === undefined) return refused("login-client-missing");
			return { row: { ...base, adapter: GOOGLE, ownerHost: host, client: like === null ? "pi" : like.client, acceptsGoogleUnpaidServicesTerms: true }, from: like === null ? "built-in" : "login" };
		}
		const own = Object.keys(COMMUNITY_AUTH_ADAPTERS).find((name) => COMMUNITY_AUTH_ADAPTERS[name].provider === input.provider && !COMMUNITY_AUTH_ADAPTERS[name].community);
		if (own !== undefined) return { row: { ...base, adapter: own, ownerHost: host }, from: "built-in" };
		// A package: the one this host's logins of the provider use, else the one reviewed package staged here. Two are no answer.
		const packages = (list) => [...new Map(list.map((one) => [`${one.adapter} ${one.root} ${one.digest}`, { adapter: one.adapter, root: one.root, digest: one.digest }])).values()];
		const used = packages(mine);
		const found = used.length > 0 ? used : packages(stagedAdapters().filter((one) => COMMUNITY_AUTH_ADAPTERS[one.adapter]?.provider === input.provider));
		if (found.length !== 1) return refused(found.length === 0 ? "login-package-missing" : "login-package-unclear");
		return { row: { ...base, adapter: found[0].adapter, ownerHost: host, root: found[0].root, digest: found[0].digest }, from: used.length > 0 ? "login" : "staged" };
	}

	const text = (row) => ({ name: row.name ?? null, plan: row.plan ?? null });
	const signIn = async (id) => { const state = await stateOf(id); return AUTH_STATES.includes(state) ? state : "unknown"; };

	/** `{ edit, plan }` for the operation, a refusal, or nothing to do. */
	async function asked(op, input, read) {
		const rows = read.parsed.connections;
		if (op === "auth-next") {
			const list = read.parsed.next?.[input.provider]?.logins ?? null;
			const away = input.logins.filter((id) => rows.some((row) => row.id === id && row.ownerHost !== host));
			return { edit: { op: "next", provider: input.provider, logins: input.logins, terms: input.terms }, plan: { provider: input.provider, before: list, after: input.logins.length === 0 ? null : input.logins, away, credits: input.logins.filter((id) => rows.some((row) => row.id === id && row.ownerHost === host && row.credit)) } };
		}
		if (op === "auth-add") {
			const got = rowFor(input, read.doc.connections);
			if (got.state === "refused") return got;
			const { row } = got;
			return { edit: { op: "add", row, name: input.name, plan: input.plan }, plan: { connection: row.id, provider: row.provider, adapter: row.adapter, from: got.from, after: { name: input.name ?? null, plan: input.plan ?? null }, defaultNow: read.parsed.bindings[row.provider] ?? null, alsoOn: (await alsoOn({ provider: row.provider, id: row.id }))?.slice(0, 16) ?? null } };
		}
		if (op === "auth-link") {
			if (input.owner === host) return refused("link-own");
			if (rows.some((one) => one.id === input.connection)) return refused("login-exists");
			const keepers = await alsoOn({ provider: input.provider, id: input.connection });
			if (keepers === null || !keepers.includes(input.owner)) return refused(keepers === null ? "link-owner-unread" : "link-owner-missing");
			// The parser asks a whole row of every login: the package this machine has for it, or for Google a client and the person's word on
			// the terms. Nothing here ever signs it in, so which client that is says nothing.
			const got = rowFor({ ...input, ...(input.provider === GOOGLE ? { client: "pi" } : {}) }, read.doc.connections);
			if (got.state === "refused") return got;
			return { edit: { op: "add", row: { ...got.row, ownerHost: input.owner } }, plan: { connection: input.connection, provider: input.provider, owner: input.owner } };
		}
		const row = rows.find((one) => one.id === input.connection);
		if (!row) return refused("auth-connection-unknown");
		const base = { connection: row.id, provider: row.provider };
		if (op === "auth-unlink") {
			if (row.ownerHost === host) return refused("link-missing");
			// Only this file's own default and lists reach a login through its row here: what names it by its id runs on its own machine.
			const { bindings, next } = read.parsed;
			const uses = [...(bindings[row.provider] === row.id ? ["default"] : []), ...(next?.[row.provider]?.logins.includes(row.id) ? ["next"] : [])].map((kind) => ({ kind, name: row.provider }));
			const plan = { ...base, owner: row.ownerHost, uses };
			return uses.length > 0 ? refused("login-in-use", { plan }) : { edit: { op: "remove", id: row.id }, plan };
		}
		if (row.ownerHost !== host) return refused("auth-other-host");
		if (op === "auth-edit") return { edit: { op: "edit", id: row.id, name: input.name, plan: input.plan }, plan: { ...base, before: text(row), after: { name: input.name === undefined ? row.name ?? null : input.name, plan: input.plan === undefined ? row.plan ?? null : input.plan } } };
		if (op === "auth-default") return { edit: { op: "default", id: row.id }, plan: { ...base, defaultNow: read.parsed.bindings[row.provider] ?? null, state: await signIn(row.id) } };
		if (op === "auth-extra") {
			// The one amount here that a provider bills, so a person says that they know it does.
			if (input.confirmed !== true) return refused("extra-unconfirmed");
			const after = extraMicrosOf(input.usd);
			const { stops, unread } = overExtra({ provider: row.provider, id: row.id }, read.parsed.bindings[row.provider] ?? null, after);
			return { edit: { op: "extra", id: row.id, micros: after }, plan: { ...base, before: row.extraUsageCreditMicros ?? null, after, credit: row.credit !== undefined, stops: stops.slice(0, LOGIN_USES_LISTED), stopsMore: Math.max(0, stops.length - LOGIN_USES_LISTED), unread } };
		}
		if (op === "auth-extra-stop") return row.extraUsageCreditMicros === undefined ? refused("extra-missing") : { edit: { op: "extra", id: row.id, micros: null }, plan: { ...base, before: row.extraUsageCreditMicros } };
		if (op === "auth-credit-stop") return row.credit ? { edit: { op: "credit", id: row.id, credit: null }, plan: { ...base, before: creditFacts(row.credit) } } : refused("credit-missing");
		if (op === "auth-credit" || op === "auth-credit-count") {
			if (counter === null) return refused("unavailable");
			const doc = await counter.kept(row.id);
			const spent = input.spent === undefined ? 0 : spentMicrosOf(input.spent);
			if (op === "auth-credit-count") {
				if (!row.credit) return refused("credit-missing");
				const view = doc === null ? null : creditView(doc, row.credit, Number(now()));
				const seen = doc?.closed?.why === "count-unknown" ? null : view;
				const beside = view === null ? 0 : view.before + leftBefore(doc, row.credit, Number(now()), spent);
				return { edit: null, count: () => counter.set(row.id, row.credit, spent), plan: { ...base, usd: creditUsdOf(creditMicros(row.credit)), before: seen?.spent ?? null, after: spent, previous: beside, sure: beside > 0 ? view.sure : null, end: creditCycle(row.credit, Number(now())).end } };
			}
			// The amount a person says is all that is spent, so it says that the provider adds nothing to it.
			if (input.confirmed !== true) return refused("credit-unconfirmed");
			const credit = { usd: input.usd, renews: input.renews, nextBilling: input.nextBilling, key: input.key ?? row.credit?.key ?? creditKeyNameOf(row.id), usedBy: input.usedBy ?? row.credit?.usedBy ?? "marked", confirmsNoPaidCredits: true };
			const counted = doc !== null;
			return {
				edit: { op: "credit", id: row.id, credit },
				// A count that is there goes on, whatever changes. Only without one does what a person says was spent make the first.
				...(counted && doc.host === host && !["key-refused", "refused-for-now"].includes(doc.closed?.why) ? {} : { count: () => counter.setUp(row.id, credit, { spent }) }),
				plan: { ...base, before: creditFacts(row.credit), after: creditFacts(credit), counted, spent: !counted ? spent : doc.closed?.why === "count-unknown" ? null : creditView(doc, credit, Number(now())).spent, keyState: keyState(credit.key), end: creditCycle(credit, Number(now())).end },
			};
		}
		// auth-remove
		const { uses, unread } = await usesOf({ provider: row.provider, id: row.id }, read.parsed);
		if (uses.length > 0 || unread.length > 0) return refused(uses.length > 0 ? "login-in-use" : "login-use-unread", { plan: { ...base, uses: uses.slice(0, LOGIN_USES_LISTED), usesMore: Math.max(0, uses.length - LOGIN_USES_LISTED), unread, only: !rows.some((one) => one !== row && one.provider === row.provider) } });
		// Its credential goes with its sign-out, which tells the provider too: a row taken away over it would leave it lying here.
		const state = await signIn(row.id);
		if (state !== "disconnected") return refused("login-signed-in");
		return { edit: { op: "remove", id: row.id }, plan: { ...base, uses: [], usesMore: 0, unread: [] } };
	}

	async function planned(op, input) {
		if (!HOST_LOGIN_OPERATIONS.includes(op)) return refused("unsupported");
		if (path === null) return refused("auth-unconfigured");
		const read = readLoginFile(path, io);
		if (read.refusal) return refused(read.refusal);
		let got;
		try { got = await asked(op, input, read); } catch { return refused("unavailable"); }
		if (got.state === "refused") return got;
		const edited = got.edit === null ? { unchanged: true } : editLogins(read.doc, got.edit);
		if (edited.refusal) return refused(edited.refusal);
		if (edited.unchanged && !got.count) return { state: "unchanged", reason: "ready", plan: { ...got.plan, rewrites: false } };
		const plan = { ...got.plan, rewrites: edited.rewrites ?? false };
		return { read, doc: edited.doc ?? null, count: got.count, plan, digest: hash({ op, host, input, file: loginFileDigest(read), doc: edited.doc ?? null, plan }) };
	}

	return {
		async plan(op, input) {
			const got = await planned(op, input);
			return got.digest === undefined ? got : { state: "planned", reason: "ready", digest: got.digest, plan: got.plan };
		},
		async apply(op, input, expected) {
			const held = lock();
			if (held?.refusal) return refused(held.refusal);
			let done;
			try {
				const got = await planned(op, input);
				if (got.digest === undefined) return got;
				if (got.digest !== expected) return refused("plan-stale");
				// The count first: a credit in the file with no count beside it is one that nothing opens.
				if (got.count) try { await got.count(); } catch { return refused("credit-count-unwritten"); }
				done = { ...(got.doc === null ? { state: "applied", reason: "ready" } : writeLoginFile(path, got.read, got.doc, io)), plan: got.plan };
			} finally { held?.release?.(); }
			if (done.state !== "applied") return refused(done.reason);
			await Promise.resolve().then(changed).catch(() => {});
			return { ...done, effects: ["write-logins"] };
		},
	};
}
