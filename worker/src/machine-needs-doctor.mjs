// Issue #1321: what `pi-dispatch doctor` says about the triggers that ask something of a machine (REQ-MACHINE-LABELS), a venue
// (`run.backend`) or a label (`run.requires`), from plain facts: what each asks, and the live registry rows doctor read. Pure.

import { hostsForNeeds, hostsPlacedOn, jobNeeds } from "./capabilities.mjs";

const NEED_WORDS = { b: "the venue", l: "the label" };
const worded = (needs) => needs.map((need) => `${NEED_WORDS[need.slice(0, 1)] ?? "a need"} ${need.slice(2)}`).join(" and ");

/**
 * One WARNING for each trigger no live host can run: its venue is blessed, or a label it requires held, by none of them, so each
 * of its jobs is refused before it spends anything. `asks` holds `{ label, backend, requires, own, needs }` a trigger, `own` the
 * one host that runs its jobs (a schedule, a local command) or null for a job any host may take. `whole` false, for a registry
 * read in part, says nothing: a host that was not read may be the one. So does a host of a release that publishes no venue, for
 * a venue. What this host's own PI_BACKENDS refuses is said by the venue's own failing line, and is not said twice.
 */
export function machineNeedChecks({ asks = [], hosts = [], whole = true, selfName = null } = {}) {
	if (!whole) return [];
	const checks = [];
	for (const ask of asks) {
		const rows = ask.own === null ? hosts : hosts.filter((h) => h.name === ask.own);
		const alone = rows.length === 1 && rows[0].name === selfName;
		const needs = jobNeeds({ ...(alone ? {} : { backend: ask.backend }), requires: ask.requires });
		const found = hostsForNeeds({ hosts: rows, needs });
		if (needs.length === 0 || !found.nobody) continue;
		const labels = ask.requires ?? [];
		const reason = needs.some((need) => need.startsWith("l:")) ? "host-requirement-unmet" : "backend-unblessed";
		checks.push({
			ok: false,
			warn: true,
			label: `no live host can run ${ask.label}: it asks for ${worded(needs)}, and ${ask.own === null ? `none of ${found.live.join(", ")} has ${needs.length === 1 ? "it" : "them all"}` : `${ask.own}, the host its jobs run on, has not ${needs.length === 1 ? "that" : "all of them"}`}, so its jobs are refused before they spend anything (${reason})`,
			fix: `${labels.length > 0 ? "give a host the label (its own settings, `hostLabels`; an `arch:` label is its default venue's own and is never set by hand), or change run.requires" : "add the venue to PI_BACKENDS on a host that runs it, or change run.backend"} on that trigger. A host that was switched off counts as none`,
		});
	}
	return checks;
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
