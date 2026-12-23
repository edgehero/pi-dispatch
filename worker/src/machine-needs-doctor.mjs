// Issue #1321: what `pi-dispatch doctor` says about the triggers that ask something of a machine (REQ-MACHINE-LABELS), a venue
// (`run.backend`) or a label (`run.requires`), from plain facts: what each asks, and the live registry rows doctor read; and about the
// follow-ups that wait for a machine that is gone, off the work records' facts (`readMachineWaits`). The checks are pure.

import { hostAgainstNeeds, hostsForNeeds, hostsPlacedOn, jobNeeds } from "./capabilities.mjs";

import { FORGE_KINDS } from "./forges.mjs";
import { parseWorkDueMember, workDueKey, workFactsKey } from "./work-record.mjs";

const NEED_WORDS = { b: "the venue", l: "the label", s: "the secret profile", w: "the wait profile" };
const LABEL_FIX = "give a host the label (its own settings, `hostLabels`; an `arch:` label is its default venue's own and is never set by hand), or change run.requires";
const VENUE_FIX = "add the venue to PI_BACKENDS on a host that runs it, or change run.backend";
const worded = (needs) => needs.map((need) => `${NEED_WORDS[need.slice(0, 1)] ?? "a need"} ${need.slice(2)}`).join(" and ");

/**
 * One WARNING for each trigger no live host can run: its venue is blessed, or a label it requires held, by none of them, so each
 * of its jobs is refused before it spends anything. `asks` holds `{ label, backend, requires, own, needs }` a trigger, `own` the
 * one host that runs its jobs (a schedule, a local command) or null for a job any host may take. `whole` false, for a registry
 * read in part, says nothing: a host that was not read may be the one. So does a host of a release that publishes no venue, for
 * a venue. What this host's own PI_BACKENDS refuses is said by the venue's own failing line, and is not said twice.
 *
 * The reason and what to do go by what is LACKING, as the pickup judges it: the venue first, then the labels. A host without the
 * venue refuses `backend-unblessed` whatever labels it holds, so where the hosts differ in what they lack both reasons are named.
 */
export function machineNeedChecks({ asks = [], hosts = [], whole = true, selfName = null } = {}) {
	if (!whole) return [];
	const checks = [];
	for (const ask of asks) {
		const rows = ask.own === null ? hosts : hosts.filter((h) => h.name === ask.own);
		const alone = rows.length === 1 && rows[0].name === selfName;
		const needs = jobNeeds({ ...(alone ? {} : { backend: ask.backend }), requires: ask.requires });
		const found = hostsForNeeds({ hosts: rows, needs });
		if (needs.length === 0) continue;
		if (!found.nobody) {
			// A host has the venue and the labels, but its secret or wait profile is on another one. A profile no host has is its own line's.
			const profiles = ask.own === null ? (ask.needs ?? []).filter((need) => /^[sw]:/.test(need)) : [];
			if (!profiles.every((need) => hostsForNeeds({ hosts: rows, needs: [need] }).serving.length > 0) || !hostsForNeeds({ hosts: rows, needs: [...needs, ...profiles] }).nobody) continue;
			checks.push({
				ok: false,
				warn: true,
				label: `no live host can run ${ask.label}: it asks for ${worded([...needs, ...profiles])}, and none of ${found.live.join(", ")} has them all, so its jobs are refused before they spend anything`,
				fix: `give one host all of them: the profile where the ${needs.some((need) => need.startsWith("l:")) ? "label" : "venue"} is, or the other way round. A host that was switched off counts as none`,
			});
			continue;
		}
		const lacks = rows.filter((h) => found.live.includes(h.name)).map((h) => hostAgainstNeeds(h, needs).lacks);
		const reasons = [...new Set(lacks.map((missing) => (missing.some((need) => need.startsWith("b:")) ? "backend-unblessed" : "host-requirement-unmet")))].sort();
		// What no live host has is what to give one. Where each has a part, one host must come to have both.
		const none = needs.filter((need) => lacks.every((missing) => missing.includes(need)));
		const fixes = [...((none.length > 0 ? none : needs).some((need) => need.startsWith("b:")) ? [VENUE_FIX] : []), ...((none.length > 0 ? none : needs).some((need) => need.startsWith("l:")) ? [LABEL_FIX] : [])];
		checks.push({
			ok: false,
			warn: true,
			label: `no live host can run ${ask.label}: it asks for ${worded(needs)}, and ${ask.own === null ? `none of ${found.live.join(", ")} has ${needs.length === 1 ? "it" : "them all"}` : `${ask.own}, the host its jobs run on, has not ${needs.length === 1 ? "that" : "all of them"}`}, so its jobs are refused before they spend anything (${reasons.join(" or ")})`,
			fix: `${fixes.join(none.length > 0 ? "; and " : "; or ")} on that trigger${none.length > 0 ? "" : ", so that one host has them all"}. A host that was switched off counts as none`,
		});
	}
	return checks;
}

/** The most items one forge has looks due for, which is every one a follow-up of can still wait (`makeWorkLook`'s own bound). */
const DUE_READ_MAX = 500;
/**
 * How many follow-ups wait for each machine, by its name: the items with a look due whose card says `machine-away`. `bound(promise)`
 * bounds each command; a read that fails is the caller's to take as no answer.
 */
export async function readMachineWaits(client, { bound = (p) => p } = {}) {
	const due = await Promise.all(FORGE_KINDS.map((kind) => bound(client.zrange(workDueKey(kind), 0, DUE_READ_MAX - 1))));
	const items = due.flat().map((member) => parseWorkDueMember(member)?.item).filter((item) => typeof item === "string");
	const facts = items.length === 0 ? [] : await bound(client.mget(...items.map((item) => workFactsKey(item))));
	const waits = {};
	for (const text of facts) {
		let f = null;
		try { f = JSON.parse(text)?.followUp ?? null; } catch {}
		if (f?.word === "held" && f.why === "machine-away" && typeof f.machine === "string") Object.defineProperty(waits, f.machine, { value: (Object.hasOwn(waits, f.machine) ? waits[f.machine] : 0) + 1, enumerable: true, writable: true, configurable: true });
	}
	return waits;
}

/** One WARNING for each machine that follow-ups wait for and that is not live. Nothing for a registry read in part. */
export function machineWaitChecks({ waits = null, hosts = [], whole = true } = {}) {
	if (!whole || waits === null) return [];
	return Object.keys(waits).filter((name) => !hosts.some((h) => h.name === name)).sort().map((name) => ({
		ok: false,
		warn: true,
		label: `${waits[name]} ${waits[name] === 1 ? "follow-up waits" : "follow-ups wait"} for ${name}, which is not running, and ${waits[name] === 1 ? "goes" : "go"} to no other machine`,
		fix: `start the worker of ${name}. If it is gone for good, cancel the jobs that wait for it on their run pages; a follow-up with no job there yet is given up after an hour, and its task then asks a person`,
	}));
}

/**
 * Whether every job of these triggers for a venue is sent past this host, by the routing rule itself, so that its own
 * PI_BACKENDS without the venue is no fault: the hosts its jobs go to, or an empty list. `asks` is that venue's, and one whose
 * jobs run on a host of their own keeps it a fault.
 */
export function venueServedElsewhere({ asks = [], hosts = [], whole = true, selfName = null } = {}) {
	if (!whole || asks.length === 0) return [];
	const placed = asks.map((ask) => (ask.own === null ? hostsPlacedOn({ hosts, needs: ask.needs }) : []));
	if (placed.some((names) => names.length === 0 || names.includes(selfName))) return [];
	return [...new Set(placed.flat())].sort();
}
