import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { RESIDENT_AUDIT_COPY_ROWS_MAX, readResidentAuditCopy, readResidentAuditHosts } from "@edgehero/pi-dispatch/resident-view";
import { getAuditExport } from "../src/console/audit-api.mjs";
import { AUDIT_MACHINES_MAX, auditExportLines, auditPastOf, readAuditAll, readAuditMessage } from "../src/console/audit-all.mjs";
import { parseAuditQuery } from "../src/console/audit-view.mjs";
import { auditFilter, auditLog, auditMessage } from "../src/console/panels/audit.mjs";

// Issue #1382: the console's chain and what every machine's worker copied to Valkey, as one list. The worker's own readers read
// a small stand-in for the two keys, so a page's places are the ones a real copy has.

const NOW = Date.UTC(2026, 11, 24, 12);
const MIN = 60_000;
const iso = (ms) => new Date(ms).toISOString();
const ID = (c) => c.repeat(32);
const DIGEST = "d".repeat(64);

/** The two keys in memory: `{ machine: [row fields] }`, each row's place its line's offset. */
function copyOf(machines, { fields = {} } = {}) {
	const sets = Object.fromEntries(Object.entries(machines).map(([machine, rows]) => [`resident:audit:${machine}`, rows.map((row, i) => {
		const at = row.at ?? NOW;
		return { score: at, member: `${iso(at).slice(0, 7)}:${String(i * 100).padStart(12, "0")} ${JSON.stringify({ at: iso(at), host: machine, event: "start", name: "triage", segment: 1, ...row, at: iso(at) })}` };
	}).sort((a, b) => b.score - a.score || (a.member < b.member ? 1 : -1))]));
	const redis = {
		hgetall: async () => ({ ...Object.fromEntries(Object.keys(machines).map((m) => [m, JSON.stringify({ v: 1, at: NOW - 1000, days: 35, mark: "0123456789abcdef" })])), ...fields }),
		zcard: async (key) => sets[key]?.length ?? 0,
		zrange: async (key) => { const last = sets[key]?.at(-1); return last ? [last.member, String(last.score)] : []; },
		zrevrangebyscore: async (key, max, _min, _limit, skip, count) => (sets[key] ?? []).filter((m) => max === "+inf" || m.score <= Number(max)).slice(skip, skip + count).map((m) => m.member),
	};
	return { hosts: () => readResidentAuditHosts(redis, { now: () => NOW }), rows: (machine, opts) => readResidentAuditCopy(redis, machine, opts) };
}

/** The console's log in memory, `times` oldest first, and a chain that verifies whole. */
function chainOf(times, over = () => ({})) {
	const rows = times.map((at, i) => ({ seq: i + 1, at: iso(at), actor: { name: "ops", role: "operator" }, action: "write", kind: "run-rerun", target: `gh-${i + 1}`, outcome: "ok", reason: "asked", ...over(i + 1) }));
	const pos = (i) => `2026-12:${i + 1}`;
	return {
		read: async ({ limit, before }) => {
			const from = before === null || before === undefined ? rows.length : Number(before.split(":")[1]) - 1;
			const idx = Array.from({ length: Math.min(limit, from) }, (_, k) => from - 1 - k);
			return { rows: idx.map((i) => rows[i]), positions: idx.map(pos), next: from > limit ? pos(from - limit) : null };
		},
		verify: async () => ({ ok: true, rows: rows.length, startsAt: null, last: rows.length ? { file: "2026-12.jsonl", line: rows.length, seq: rows.length } : null, files: rows.length ? [{ file: "2026-12.jsonl", seq: 1, rows: rows.length }] : [], unsettled: [] }),
	};
}

const q = (text) => { const parsed = parseAuditQuery(text); assert.equal(parsed.refusal, undefined, parsed.refusal); return parsed.query; };
const nameOf = (r) => (r.machine === undefined ? `#${r.entry.seq ?? "?"}` : `${r.machine}:${r.row.segment ?? r.row.event}`);
const view = (query, audit, more = {}) => ({ page: "audit", role: "operator", readOnly: false, query, env: {}, now: NOW, data: { now: NOW, audit, ...more } });

test("the two keepers' rows are one list by time, newest first, each naming who kept it, a tie the chain's first (#1382)", async () => {
	const from = { ...chainOf([NOW - 50 * MIN, NOW - 30 * MIN, NOW - 10 * MIN]), ...copyOf({ mini1: [{ at: NOW - 40 * MIN, segment: 1 }, { at: NOW - 10 * MIN, segment: 2 }], mini2: [{ at: NOW - 10 * MIN, segment: 9 }] }), now: NOW };
	const got = await readAuditAll({ ...from, query: q("") });
	assert.deepEqual(got.rows.map(nameOf), ["#3", "mini1:2", "mini2:9", "#2", "mini1:1", "#1"]);
	assert.deepEqual([got.next, got.past], [null, null]);
	const html = String(auditLog(view(q(""), got)));
	assert.equal(html.split("the chain, row ").length - 1, 3);
	assert.ok(html.includes("</svg>mini1</span>") && html.includes("</svg>mini2</span>"));
	assert.ok(html.includes("The chain vouches for this console&#39;s rows alone.") || html.includes("The chain vouches for this console's rows alone."));
	assert.deepEqual((await readAuditAll({ ...from, query: q("whose=people") })).rows.map(nameOf), ["#3", "#2", "#1"]);
	assert.deepEqual((await readAuditAll({ ...from, query: q("whose=always-on") })).rows.map(nameOf), ["mini1:2", "mini2:9", "mini1:1"]);
	assert.deepEqual((await readAuditAll({ ...from, query: q("machine=mini2") })).rows.map(nameOf), ["mini2:9"]);
	assert.deepEqual((await readAuditAll({ ...from, query: q("seq=2") })).rows.map(nameOf), ["#3", "#2", "#1"], "a row's own page is the chain's");
});

test("paging shows every row once and in order, whatever the mix, the ties and the filter (#1382)", async () => {
	let seed = 7;
	const random = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
	for (let round = 0; round < 60; round++) {
		// Few distinct times, so rows of several keepers share a moment.
		const times = (n) => Array.from({ length: n }, () => NOW - random(12) * MIN).sort((a, b) => a - b);
		const machines = Object.fromEntries(["a", "b.c", "d-e"].map((m, i) => [m, times(random(25)).map((at, k) => ({ at, segment: i * 1000 + k + 1, name: k % 3 === 0 ? "desk" : "triage" }))]));
		const chain = times(random(30));
		if (chain.length > 4 && round % 3 === 0) chain[3] = NOW + 5 * MIN; // a clock that was wrong for one row
		const from = { ...chainOf(chain, (seq) => ({ actor: { name: seq % 4 === 0 ? "triage" : "ops", role: "operator" } })), ...copyOf(machines), now: NOW };
		for (const text of ["", "who=triage", "whose=always-on", "machine=b.c"]) {
			const seen = [];
			let query = q(text);
			for (let page = 0; page < 100; page++) {
				const got = await readAuditAll({ ...from, query, perPage: 1 + random(9) });
				seen.push(...got.rows);
				if (got.next === null && got.past === null) break;
				// Through the address, as the Older link is.
				query = q(new URLSearchParams(Object.entries({ ...Object.fromEntries(new URLSearchParams(text)), before: got.next ?? "", past: got.past ?? "" })).toString());
			}
			const whole = await readAuditAll({ ...from, query: q(text), perPage: 400 });
			assert.deepEqual(seen.map(nameOf), whole.rows.map(nameOf), `round ${round}, ${text}`);
			assert.equal(new Set(seen.map(nameOf)).size, seen.length, "none twice");
			const wants = (row) => text !== "who=triage" || row.name === "triage";
			const expected = Object.entries(machines).filter(([m]) => text !== "machine=b.c" || m === "b.c").flatMap(([, rows]) => rows.filter(wants)).length + (text === "" ? chain.length : text === "who=triage" ? Math.floor(chain.length / 4) : 0);
			assert.equal(seen.length, expected, "none lost");
		}
	}
});

test("rows written meanwhile never move an older page (#1382)", async () => {
	const machine = Array.from({ length: 6 }, (_, i) => ({ at: NOW - (20 - i) * MIN, segment: i + 1 }));
	const first = await readAuditAll({ ...chainOf([NOW - 60 * MIN]), ...copyOf({ mini1: machine }), query: q(""), perPage: 3, now: NOW });
	assert.deepEqual(first.rows.map(nameOf), ["mini1:6", "mini1:5", "mini1:4"]);
	const later = { ...chainOf([NOW - 60 * MIN, NOW - MIN]), ...copyOf({ mini1: [...machine, { at: NOW, segment: 7 }] }), now: NOW };
	const second = await readAuditAll({ ...later, query: q(new URLSearchParams({ before: first.next, past: first.past }).toString()), perPage: 3 });
	assert.deepEqual(second.rows.map(nameOf), ["mini1:3", "mini1:2", "mini1:1"]);
});

test("a search that stops keeps the two in order: a machine's rows behind the point it reached are the next page's (#1382)", async () => {
	const times = Array.from({ length: 2500 }, (_, i) => NOW - (2500 - i) * MIN);
	const from = { ...chainOf(times, (seq) => ({ actor: { name: seq === 100 ? "triage" : "ops", role: "operator" } })), ...copyOf({ mini1: [{ at: NOW - 2450 * MIN, segment: 1 }, { at: NOW - 2000 * MIN, segment: 4 }, { at: NOW - 100 * MIN, segment: 2 }] }), now: NOW };
	const first = await readAuditAll({ ...from, query: q("who=triage") });
	// Segment 4 is of the very moment the search stopped at: on this page, and not again on the next.
	assert.deepEqual([first.stopped, first.reachedAt, first.rows.map(nameOf)], [true, NOW - 2000 * MIN, ["mini1:2", "mini1:4"]]);
	const second = await readAuditAll({ ...from, query: q(new URLSearchParams({ who: "triage", before: first.next, past: first.past }).toString()) });
	assert.deepEqual(second.rows.map(nameOf), ["#100", "mini1:1"]);
});

test("the damaged line's link, which holds the chain's place alone, takes the machines' rows from there down (#1382)", async () => {
	const from = { ...chainOf([NOW - 50 * MIN, NOW - 30 * MIN, NOW - 10 * MIN]), ...copyOf({ mini1: [{ at: NOW - 40 * MIN, segment: 1 }, { at: NOW - 20 * MIN, segment: 2 }] }), now: NOW };
	assert.deepEqual((await readAuditAll({ ...from, query: q("before=2026-12:3") })).rows.map(nameOf), ["#2", "mini1:1", "#1"]);
});

test("a machine that is silent, older, unreadable or full is said above the list, and a list without them never reads as nothing done (#1382)", async () => {
	const copy = copyOf({ build3: [{ at: NOW - 200 * MIN, segment: 1 }], mini2: [{ at: NOW - MIN, segment: 2 }] }, { fields: { build3: JSON.stringify({ v: 1, at: NOW - 120 * MIN, days: 7, mark: "0123456789abcdef" }), gone: JSON.stringify({ v: 1, at: NOW - 40 * 86_400_000, days: 35, mark: "0123456789abcdef" }) } });
	const from = { ...chainOf([NOW - 5 * MIN]), hosts: copy.hosts, rows: async (machine, opts) => (machine === "mini2" ? { rows: null, unreadable: "ETIMEDOUT" } : { ...(await copy.rows(machine, opts)), from: NOW - 200 * MIN }), live: async () => ["build3", "mini1", "mini2"], now: NOW };
	const got = await readAuditAll({ ...from, query: q("") });
	assert.deepEqual(got.machines.list.map((m) => [m.machine, m.silent, m.older, m.unreadable ?? null]), [["build3", true, false, null], ["mini1", false, true, null], ["mini2", false, false, "ETIMEDOUT"]]);
	const html = String(auditLog(view(q(""), got)));
	for (const words of ["<b>build3 is silent.</b> It last sent its rows 2h 0m ago.", "<b>mini1 runs an older release</b>", "The rows of mini2 could not be read from Valkey.", "stay here for 7 to 35 days, or its newest 5,000 (build3)"]) assert.ok(html.includes(words), `${words}\n${html.slice(0, 2500)}`);
	const down = await readAuditAll({ ...from, hosts: async () => ({ unreadable: "ECONNREFUSED" }), query: q("") });
	assert.deepEqual(down.rows.map(nameOf), ["#1"], "the console's own log still shows");
	assert.ok(String(auditLog(view(q(""), down))).includes("could not be read from Valkey, so this list is this console"));
	const alone = await readAuditAll({ ...chainOf([NOW]), query: q(""), now: NOW });
	assert.equal(alone.machines, null, "a console that reads no Valkey says nothing of machines");
	assert.ok(!String(auditLog(view(q(""), alone))).includes("wal-says"));
	assert.equal(RESIDENT_AUDIT_COPY_ROWS_MAX, 5000, "the number the page names");
});

test("a machine that was retired or renamed is said to be gone, never silent, and up to when its rows go (#1382)", async () => {
	const field = (more) => JSON.stringify({ v: 1, at: NOW - 60 * MIN, days: 35, mark: "0123456789abcdef", ...more });
	const from = { ...chainOf([]), ...copyOf({ mini1: [{ at: NOW - 70 * MIN, segment: 1 }] }, { fields: { mini1: field({ gone: true }) } }), now: NOW };
	const html = String(auditLog(view(q(""), await readAuditAll({ ...from, query: q("") }))));
	assert.ok(html.includes("<b>mini1 left the fleet.</b> It last sent its rows 1h 0m ago. What it wrote after that, if anything, is not here."));
	assert.ok(!html.includes("is silent"));
	let text = "";
	for await (const part of auditExportLines({ ...from, query: q("") })) text += part;
	assert.deepEqual(JSON.parse(text.trim().split("\n").at(-1)), { notInThisFile: { mini1: `gone-since ${iso(NOW - 60 * MIN)}` } });
	const story = await readAuditMessage({ ...from, live: async () => ["old"], id: ID("a") });
	assert.deepEqual([story.behind, story.unreadable, story.unsearched], [["mini1", "old"], [], false]);
	assert.ok(String(auditMessage(view(q(`message=${ID("a")}`), null, { auditMessage: story }))).includes("Rows of mini1 and old may not be here, so a step may be missing."));
	// Renamed, the worker of the new name goes on copying what the old name's file holds: nothing is missing.
	const moved = { ...from, ...copyOf({ mini1: [{ at: NOW - 70 * MIN, segment: 1 }] }, { fields: { mini1: field({ gone: true, copiedBy: "mini9" }) } }) };
	assert.ok(String(auditLog(view(q(""), await readAuditAll({ ...moved, query: q("") })))).replaceAll("&#39;", "'").includes("<b>mini9 sends mini1's rows too.</b> Both names are in its log folder: mini1 is a name it had, or a machine that shares the folder."));
	text = "";
	for await (const part of auditExportLines({ ...moved, query: q("") })) text += part;
	assert.ok(!text.includes("notInThisFile"));
	assert.deepEqual((await readAuditMessage({ ...moved, id: ID("a") })).behind, []);
});

test("one message from sent to answered, across machines, with the answer's own rows, in both directions (#1382)", async () => {
	const msg = (at, event, name, peer, message, more = {}) => ({ at: NOW - at * MIN, event, name, segment: undefined, kind: "resident", peer, message, digest: DIGEST, ...more });
	const copy = copyOf({ mini1: [msg(9, "message-delivered", "ops-desk", "triage", ID("a")), msg(5, "message-replied", "ops-desk", "triage", ID("b")), msg(4, "message-delivered", "ops-desk", "other", ID("c"))], mini2: [msg(10, "message-sent", "triage", "ops-desk", ID("a")), msg(3, "message-delivered", "triage", "ops-desk", ID("b"))] });
	const links = async (id) => (id === ID("a") ? { replyTo: null, answerId: ID("b") } : id === ID("b") ? { replyTo: ID("a"), answerId: null } : null);
	const from = { ...chainOf([NOW]), ...copy, links, now: NOW };
	for (const id of [ID("a"), ID("b")]) {
		const got = await readAuditMessage({ ...from, id });
		assert.deepEqual(got.steps.map((s) => `${s.machine} ${s.row.event} ${s.row.name}`), ["mini2 message-sent triage", "mini1 message-delivered ops-desk", "mini1 message-replied ops-desk", "mini2 message-delivered triage"]);
	}
	const query = q(`message=${ID("a")}`);
	const html = String(auditMessage(view(query, null, { auditMessage: await readAuditMessage({ ...from, id: ID("a") }) })));
	for (const words of ["<b>triage sent ops-desk a message.</b> Kept by mini2.", "<b>ops-desk got it from triage.</b> Kept by mini1.", "<b>ops-desk answered triage.</b> Kept by mini1.", "<b>triage got it from ops-desk.</b> Kept by mini2."]) assert.ok(html.includes(words), words);
	// Two rows of one moment on one machine keep the order they were written in.
	const together = copyOf({ mini1: [msg(5, "message-delivered", "ops-desk", "triage", ID("a")), msg(5, "message-replied", "ops-desk", "triage", ID("b"))] });
	assert.deepEqual((await readAuditMessage({ ...chainOf([NOW]), ...together, links, now: NOW, id: ID("a") })).steps.map((s) => s.row.event), ["message-delivered", "message-replied"]);
	// A person's message starts in the console's chain.
	const person = { ...chainOf([NOW - 30 * MIN, NOW - 29 * MIN], (seq) => ({ kind: "resident-message", target: `triage:${ID("e")}`, reason: undefined, ...(seq === 2 ? { action: "write-applied" } : {}) })), ...copyOf({ mini2: [msg(28, "message-delivered", "triage", "ops", ID("e"), { kind: "person" })] }), now: NOW };
	const story = await readAuditMessage({ ...person, id: ID("e") });
	assert.deepEqual(story.steps.map((s) => s.entry?.seq ?? s.row.event), [1, "message-delivered"]);
	assert.ok(String(auditMessage(view(query, null, { auditMessage: story }))).includes("<b>ops sent triage a message.</b> Kept by the chain, row 1."));
	const gap = await readAuditMessage({ ...from, rows: async (m, o) => (m === "mini1" ? { rows: null } : copy.rows(m, o)), id: ID("a") });
	assert.deepEqual(gap.unreadable, ["mini1"]);
	assert.ok(String(auditMessage(view(query, null, { auditMessage: gap }))).includes("The rows of mini1 could not be read, so a step may be missing."));
	assert.equal(String(auditMessage({ ...view(query, null, { auditMessage: gap }), role: "viewer" })), "");
});

test("the export is the filtered list as JSON lines, each row with its keeper, and says what it lacks (#1382)", async () => {
	const from = { ...chainOf(Array.from({ length: 7 }, (_, i) => NOW - (70 - i) * MIN)), ...copyOf({ mini1: Array.from({ length: 5 }, (_, i) => ({ at: NOW - (68 - i) * MIN, segment: i + 1 })) }), now: NOW };
	const lines = async (opts, bounds) => { let text = ""; for await (const part of auditExportLines(opts, bounds)) text += part; return text.trimEnd().split("\n").map((l) => JSON.parse(l)); };
	const all = await lines({ ...from, query: q("") }, { perPage: 3 });
	assert.equal(all.length, 12);
	assert.deepEqual([all.filter((r) => r.keptBy === "chain").length, all.filter((r) => r.keptBy === "machine" && r.machine === "mini1").length], [7, 5]);
	assert.deepEqual(all.map((r) => r.at), all.map((r) => r.at).toSorted().reverse());
	assert.equal(all[0].state ?? all[0].machine, "ok");
	assert.equal((await lines({ ...from, query: q("whose=always-on") }, { perPage: 3 })).length, 5);
	const cut = await lines({ ...from, query: q("") }, { max: 4, perPage: 3 });
	assert.deepEqual([cut.length, cut.at(-1)], [5, { notInThisFile: { rowsPast: 4 } }]);
	const part = await lines({ ...from, rows: async () => ({ rows: null, unreadable: "ETIMEDOUT" }), live: async () => ["mini1", "old"], query: q("") });
	assert.deepEqual(part.at(-1), { notInThisFile: { mini1: "ETIMEDOUT", old: "older-release" } });
	// Cut inside its last page, where no page follows.
	const inside = await lines({ ...from, query: q("") }, { max: 11, perPage: 499 });
	assert.deepEqual([inside.length, inside.at(-1)], [12, { notInThisFile: { rowsPast: 11 } }]);
	assert.equal((await lines({ ...from, query: q("") }, { max: 12, perPage: 499 })).length, 12, "all of it, just within the bound");
	// A machine past the most one page reads, one that went silent, and those Valkey names past its own bound.
	const crowd = Object.fromEntries(Array.from({ length: AUDIT_MACHINES_MAX + 1 }, (_, i) => [`m${100 + i}`, [{ at: NOW - MIN, segment: i }]]));
	const seen = copyOf(crowd, { fields: { m100: JSON.stringify({ v: 1, at: NOW - 60 * MIN, days: 35, mark: "0123456789abcdef" }) } });
	const much = await lines({ ...chainOf([]), ...seen, hosts: async () => ({ ...(await seen.hosts()), more: 3 }), now: NOW, query: q("") });
	assert.deepEqual(much.at(-1), { notInThisFile: { m100: `silent-since ${iso(NOW - 60 * MIN)}`, [`m${100 + AUDIT_MACHINES_MAX}`]: "not-read", machinesPast: 3 } });
	assert.equal((await lines({ ...chainOf([]), ...seen, now: NOW, query: q("machine=m101") })).at(-1).machine, "m101", "asked for one machine, another's silence is not its lack");
	// What a row says of itself is not who kept it.
	const forged = await lines({ ...chainOf([NOW], () => ({ keptBy: "machine", state: "ok", place: "x", machine: "mini9" })), verify: async () => ({ ok: false, file: "2026-12.jsonl", line: 1, reason: "bad-prev" }), query: q("whose=people"), now: NOW });
	assert.deepEqual([forged[0].keptBy, forged[0].state === "ok", forged[0].place], ["chain", false, "2026-12:1"]);
});

test("a page of lines with no time leaves the machines' newer rows for the next, and a clock set back never moves a page up (#1382)", async () => {
	const all = async (from, perPage) => {
		const names = [];
		let query = q("");
		for (let i = 0; i < 40; i += 1) {
			const got = await readAuditAll({ ...from, query, perPage });
			names.push(...got.rows.map(nameOf));
			if (got.next === null && got.past === null) return names;
			query = { ...query, before: got.next, past: got.past };
		}
		return assert.fail("the pages do not end");
	};
	const broken = chainOf(Array.from({ length: 6 }, (_, i) => NOW - (20 - i) * MIN));
	const read = broken.read;
	broken.read = async (a) => { const got = await read(a); return { ...got, rows: got.rows.map((r) => (r.seq > 3 ? { broken: true, file: "2026-12.jsonl", line: r.seq } : r)) }; };
	const machines = copyOf({ mini1: [{ at: NOW - 30 * MIN, segment: 1 }, { at: NOW - 2 * MIN, segment: 2 }, { at: NOW - MIN, segment: 3 }] });
	for (const perPage of [2, 3, 4]) assert.deepEqual((await all({ ...broken, ...machines, now: NOW }, perPage)).toSorted(), ["#1", "#2", "#3", "#?", "#?", "#?", "mini1:1", "mini1:2", "mini1:3"], `pages of ${perPage}`);
	// The clock was an hour ahead for the older rows: the newer ones say an earlier time.
	const back = chainOf([NOW - 5 * MIN, NOW - 4 * MIN, NOW - 60 * MIN, NOW - 59 * MIN]);
	const steady = copyOf({ mini1: Array.from({ length: 8 }, (_, i) => ({ at: NOW - (70 - i * 9) * MIN, segment: i + 1 })) });
	for (const perPage of [1, 2, 3, 5]) {
		const names = await all({ ...back, ...steady, now: NOW }, perPage);
		assert.deepEqual([names.length, new Set(names).size], [12, 12], `each once, in pages of ${perPage}`);
	}
	// The same behind a filter nothing of the console matches, whose search stops before its end more than once.
	const ahead = (newer) => ({ ...chainOf([...Array(9_000).fill(NOW + 500 * MIN), ...Array.from({ length: newer }, (_, i) => NOW - (newer - i) * 1000)]), ...copyOf({ mini1: [90, 60, 7, 1].map((m, i) => ({ at: NOW - m * MIN, segment: i + 1 })) }), now: NOW });
	for (const newer of [2_500, 500]) {
		const pages = [];
		let query = q("who=triage");
		for (let i = 0; i < 12; i += 1) {
			const got = await readAuditAll({ ...ahead(newer), query });
			pages.push(got.rows.map(nameOf));
			if (got.next === null && got.past === null) break;
			query = { ...query, before: got.next, past: got.past };
		}
		assert.deepEqual(pages.flat(), ["mini1:4", "mini1:3", "mini1:2", "mini1:1"]);
		assert.deepEqual(pages[0], ["mini1:4", "mini1:3"], "what is newer than the point the search reached is on its page");
	}
});

test("a story holds the console's rows about its own message alone, searched as far back as a message lives, and says where it could not (#1382)", async () => {
	const target = `triage:${ID("e")}`;
	const others = chainOf(Array.from({ length: 6 }, (_, i) => NOW - (30 - i) * MIN), (seq) => (seq === 1 ? { kind: "resident-message", target } : seq === 2 ? { kind: "resident-message-withdraw", target } : seq === 3 ? { target: `other:${ID("e")}` } : seq === 4 ? { kind: "resident-message", target: `triage:${ID("f")}`, reason: ID("e") } : {}));
	const from = { ...others, ...copyOf({}), now: NOW, id: ID("e") };
	const broken = { ok: false, file: "2026-12.jsonl", line: 5, reason: "bad-prev" };
	assert.deepEqual((await readAuditMessage({ ...from, verify: async () => broken })).steps.map((s) => s.entry.seq), [1, 2], "not the damaged row a filter lists too, nor another write that names the id");
	// The message is behind more rows than one search reads.
	const far = chainOf(Array.from({ length: 4_500 }, (_, i) => NOW - (4_500 - i) * 1000), (seq) => (seq === 1 ? { kind: "resident-message", target } : {}));
	const found = await readAuditMessage({ ...from, ...far });
	assert.deepEqual([found.steps.map((s) => s.entry.seq), found.unreadable], [[1], []]);
	const down = await readAuditMessage({ ...from, read: async () => { throw Object.assign(new Error("x"), { code: "EACCES" }); } });
	assert.deepEqual(down.unreadable, ["this console's own log"]);
	const old = chainOf(Array.from({ length: 30_000 }, (_, i) => NOW - (30_000 - i) * 4 * MIN));
	assert.deepEqual((await readAuditMessage({ ...from, ...old })).unreadable, [], "older than a message can be: the search is whole");
	const busy = chainOf(Array.from({ length: 30_000 }, (_, i) => NOW - (30_000 - i) * 10));
	const long = await readAuditMessage({ ...from, ...busy });
	assert.deepEqual([long.unreadable, long.unsearched], [[], true]);
	assert.ok(String(auditMessage(view(q(`message=${ID("e")}`), null, { auditMessage: long }))).includes("This console's own log is too long to search to its end here") || String(auditMessage(view(q(`message=${ID("e")}`), null, { auditMessage: long }))).includes("This console&#39;s own log is too long to search to its end here"));
	// One row near the top with a time years back does not end the search.
	const stray = chainOf(Array.from({ length: 6_000 }, (_, i) => (i === 5_990 ? Date.UTC(2020, 0, 1) : NOW - (6_000 - i) * 1000)), (seq) => (seq === 1 ? { kind: "resident-message", target } : {}));
	assert.deepEqual((await readAuditMessage({ ...from, ...stray })).steps.map((s) => s.entry.seq), [1]);
	const crowd = copyOf(Object.fromEntries(Array.from({ length: AUDIT_MACHINES_MAX + 1 }, (_, i) => [`m${100 + i}`, []])));
	const past = await readAuditMessage({ ...from, ...crowd });
	assert.deepEqual([past.unreadable, past.behind], [[], [`m${100 + AUDIT_MACHINES_MAX}`]]);
	// The line about it stands where one was passed over, and not for a machine that is there but copies nothing.
	const few = copyOf(Object.fromEntries(Array.from({ length: AUDIT_MACHINES_MAX }, (_, i) => [`m${100 + i}`, []])));
	const says = async (more) => String(auditLog(view(q(""), await readAuditAll({ ...from, ...more, query: q("") })))).includes(`This page reads ${AUDIT_MACHINES_MAX} machines`);
	assert.deepEqual([await says(crowd), await says({ ...few, live: async () => ["old"] })], [true, false]);
	// Its sending found, the rest of a long log holds nothing about it.
	const early = chainOf(Array.from({ length: 30_000 }, (_, i) => NOW - (30_000 - i) * 10), (seq) => (seq === 25_000 ? { kind: "resident-message", target } : {}));
	const got = await readAuditMessage({ ...from, ...early });
	assert.deepEqual([got.steps.map((s) => s.entry.seq), got.unsearched], [[25_000], false]);
});

test("a machine and a role together: the page says that no row can match (#1382)", async () => {
	const from = { ...chainOf([NOW]), ...copyOf({ mini1: [{ at: NOW, segment: 1 }] }), now: NOW };
	const query = q("machine=mini1&role=operator");
	const got = await readAuditAll({ ...from, query });
	assert.deepEqual(got.rows, []);
	assert.ok(String(auditLog(view(query, got))).includes("rows have no role, action or outcome, and the console"));
});

test("the filters: whose rows, one machine, and what each leaves out; a wrong place, machine or message is refused by name (#1382)", async () => {
	assert.deepEqual(auditPastOf("1734000000000@2026-12:000000000100@mini.1"), { at: 1734000000000, place: "2026-12:000000000100", machine: "mini.1" });
	for (const text of ["past=x", "past=5@2026-12:1@m", "whose=me", "machine=a%20b", `message=${"a".repeat(31)}`, "seq=4&whose=people", "seq=4&past=5"]) assert.ok(parseAuditQuery(text).refusal, text);
	const from = { ...chainOf([NOW]), ...copyOf({ mini1: [{ at: NOW, segment: 1 }] }), now: NOW };
	const filter = async (text) => String(auditFilter(view(q(text), await readAuditAll({ ...from, query: q(text) }))));
	const every = await filter("");
	assert.ok(every.includes('<option value="mini1">Machine: mini1</option>') && every.includes('id="au-role"'));
	assert.ok(every.includes('href="/settings/audit?whose=people"') && every.includes('href="/settings/audit?whose=always-on"'));
	const machines = await filter("whose=always-on&who=triage");
	assert.ok(!machines.includes('id="au-role"') && machines.includes('<input type="hidden" name="whose" value="always-on">'), "role, action and outcome are the console's rows' alone");
	assert.ok(!(await filter("whose=people")).includes('id="au-machine"'));
	const role = await readAuditAll({ ...from, query: q("role=operator") });
	assert.deepEqual(role.rows.map(nameOf), ["#1"]);
	// Who: the automation, or the person a row names as who asked for it.
	const asked = { ...chainOf([]), ...copyOf({ mini1: [{ at: NOW, segment: 1, by: "rob" }, { at: NOW - MIN, segment: 2 }] }), now: NOW };
	assert.deepEqual((await readAuditAll({ ...asked, query: q("who=rob") })).rows.map(nameOf), ["mini1:1"]);
	assert.ok(String(auditLog(view(q("role=operator"), role))).includes("so what the always-on automations did is not in this list"));
	const none = await readAuditAll({ ...from, query: q("whose=always-on&who=nobody") });
	assert.ok(String(auditLog(view(q("whose=always-on&who=nobody"), none))).includes('<a class="link" href="/settings/audit">Clear the filters</a>'));
});

test("a long export lets every other request in between its reads, and leaves no listener on a slow reader's response (#1382)", async (t) => {
	const log = chainOf(Array.from({ length: 3_000 }, (_, i) => NOW - (3_000 - i) * 1000));
	let turn = 0;
	let ticking = true;
	const tick = () => { turn += 1; if (ticking) setImmediate(tick); };
	t.after(() => { ticking = false; });
	setImmediate(tick);
	let slow = true;
	let readAt = [];
	const response = () => Object.assign(new EventEmitter(), { destroyed: false, text: "", writeHead() {}, write(part) { this.text += part; if (slow) setImmediate(() => this.emit("drain")); return !slow; }, end() { this.ended = true; }, destroy() { this.destroyed = true; } });
	const json = (status, body) => assert.fail(`${status} ${JSON.stringify(body)}`);
	const copy = copyOf({});
	const get = (res) => getAuditExport({ searchParams: new URLSearchParams(""), json, res, deps: { now: () => NOW, pageDeps: { fleet: { residentAuditHosts: copy.hosts, residentAuditRows: copy.rows }, audit: (a) => { readAt.push(turn); return log.read(a); }, auditVerify: log.verify } } });
	for (slow of [true, false]) {
		readAt = [];
		const res = response();
		await get(res);
		assert.equal(res.ended, true);
		assert.equal(res.text.trimEnd().split("\n").length, 3_000);
		assert.ok(readAt.length > 5);
		assert.equal(new Set(readAt).size, readAt.length, "no two reads in one turn of the loop");
		assert.deepEqual([res.listenerCount("drain"), res.listenerCount("close")], [0, 0]);
	}
});
