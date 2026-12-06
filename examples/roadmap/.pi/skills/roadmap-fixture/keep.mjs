#!/usr/bin/env node
// The zero judgement roadmap update: keeps every lane as it is and adds each item no lane holds yet to the end of
// Later. Reads the snapshot (default /job/roadmap.json) and writes the update (default /outbox/roadmap.json). Node only,
// no dependencies.
import { readFileSync, writeFileSync } from "node:fs";

const [snapshotPath = "/job/roadmap.json", outPath = "/outbox/roadmap.json"] = process.argv.slice(2);
let snapshot;
try {
	snapshot = JSON.parse(readFileSync(snapshotPath, "utf8"));
} catch {
	console.log("No roadmap snapshot: nothing written.");
	process.exit(0);
}
const lanes = { now: [], next: [], later: [] };
const fresh = [];
for (const item of snapshot.items ?? []) {
	if (item.lane === "now" || item.lane === "next" || item.lane === "later") lanes[item.lane].push(item.ref);
	else if (item.lane === null) fresh.push(item.ref);
}
lanes.later.push(...fresh);
writeFileSync(outPath, `${JSON.stringify({ version: 1, basis: snapshot.roadmap ?? null, lanes }, null, 2)}\n`);
console.log(`Kept ${lanes.now.length} in Now, ${lanes.next.length} in Next, ${lanes.later.length} in Later (${fresh.length} new).`);
