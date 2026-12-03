// Issue #1192: a resident's pin tools (`INT-RESIDENT-RUNTIME-CONTRACT` "Its pins"). A resident has no console login: it
// asks its worker, through a reserved file of its own `/pages` folder, `pins.json` (`{ "version": 1, "pins": [names] }`,
// at most 8, its own pages only), which `pin_page` and `unpin_page` keep. The worker reads it on its next pages pass
// (within a minute), pins or unpins on Overview as it lists, and writes what happened into the read-only `/inbox` as
// `pins.json`, which each tool reads back and says. The shared limit of 8 and a person's 7-day hold are the worker's to
// judge: a tool says what it asked for and the last answer it can see, never that a page is pinned before it is.
//
// Registered only for a resident whose entry has `pages` (the folder is mounted), never for a job.
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { registerExact } from "./exact-arguments.mjs";
import { LAYOUTS } from "./layout.mjs";

export const RESIDENT_PINS_FACTORY = "resident-pins";
export const PIN_PAGE_TOOL = "pin_page";
export const UNPIN_PAGE_TOOL = "unpin_page";
export const RESIDENT_PINS_FILE = "pins.json";
export const RESIDENT_PINS_MAX = 8;
// The page name rule the worker keeps a page by (artifacts-record.mjs ARTIFACT_NAME_RE); a copy, pinned by a test.
export const PAGE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

const text = (t, isError = false) => ({ content: [{ type: "text", text: t }], ...(isError ? { isError: true } : {}) });

/** The names `pins.json` lists now, or [] where it is absent or not one (the next write replaces it whole). */
function listed(pagesDir, fs) {
	try {
		const raw = JSON.parse(fs.readFileSync(join(pagesDir, RESIDENT_PINS_FILE), "utf8"));
		return raw?.version === 1 && Array.isArray(raw.pins) ? raw.pins.filter((n) => typeof n === "string" && PAGE_NAME_RE.test(n)).slice(0, RESIDENT_PINS_MAX) : [];
	} catch {
		return [];
	}
}

/** The worker's last answer for `name`, as words, or null where it has said none yet. */
function lastAnswer(inboxDir, name, fs) {
	let raw;
	try { raw = JSON.parse(fs.readFileSync(join(inboxDir, RESIDENT_PINS_FILE), "utf8")); } catch { return null; }
	if (typeof raw?.refused === "string") return `the worker refused the last pins.json: ${raw.refused}`;
	const row = Array.isArray(raw?.pins) ? raw.pins.find((p) => p?.name === name) : null;
	if (!row) return null;
	if (row.state === "pinned") return "pinned";
	if (row.state === "full") return "not pinned: Overview holds 8 pins already, shared by people, agents and residents";
	if (row.state === "held") return `not pinned: a person unpinned it, so it may not be pinned again until ${row.until}`;
	if (row.state === "not-a-page") return "not pinned: its worker keeps no page of that name from your /pages";
	return null;
}

/** Write the list whole, by a rename of a name the worker skips (a leading dot). */
function writeListed(pagesDir, names, fs) {
	const temp = join(pagesDir, `.pins.json.${randomBytes(6).toString("hex")}`);
	fs.writeFileSync(temp, `${JSON.stringify({ version: 1, pins: names })}\n`, { flag: "wx" });
	fs.renameSync(temp, join(pagesDir, RESIDENT_PINS_FILE));
}

/** The tools, or null where this resident has no pages folder. */
export function createResidentPins({ pagesDir = "/pages", inboxDir = LAYOUTS.mounts.inbox, fs = nodeFs } = {}) {
	try {
		if (!fs.statSync(pagesDir).isDirectory()) return null;
	} catch {
		return null;
	}
	const nameOf = (args) => (typeof args?.name === "string" && PAGE_NAME_RE.test(args.name) && args.name !== RESIDENT_PINS_FILE && args.name !== "page.json" ? args.name : null);
	const tools = [
		{
			name: PIN_PAGE_TOOL,
			label: "pin a page to Overview",
			description: `Asks your worker to pin one of your own pages (a file you keep in /pages, by its name) to the pi-dispatch console's Overview, where every console shows it until someone unpins it. At most ${RESIDENT_PINS_MAX} pins in all, shared by people, agents and residents. Your worker carries it out within a minute; call again to see what it said.`,
			parameters: { type: "object", properties: { name: { type: "string", maxLength: 64 } }, required: ["name"], additionalProperties: false },
			async execute(_id, args) {
				const name = nameOf(args);
				if (name === null) return text("name must be the name of one of your pages in /pages (letters, digits, . _ -), not page.json or pins.json.", true);
				const names = listed(pagesDir, fs);
				if (!names.includes(name)) {
					if (names.length >= RESIDENT_PINS_MAX) return text(`You already ask for ${RESIDENT_PINS_MAX} pins (${names.join(", ")}); unpin one first.`, true);
					try { writeListed(pagesDir, [...names, name], fs); } catch (e) { return text(`pins.json could not be written in /pages (${e?.code ?? "error"}); nothing was asked.`, true); }
				}
				const said = lastAnswer(inboxDir, name, fs);
				return text(`Asked your worker to pin ${name}; it reads /pages within a minute. Its last answer for ${name}: ${said ?? "none yet"}.`);
			},
		},
		{
			name: UNPIN_PAGE_TOOL,
			label: "unpin a page from Overview",
			description: "Asks your worker to take one of your own pins off the console's Overview, by the page's name. A pin a person or an agent made is theirs, and stays.",
			parameters: { type: "object", properties: { name: { type: "string", maxLength: 64 } }, required: ["name"], additionalProperties: false },
			async execute(_id, args) {
				const name = nameOf(args);
				if (name === null) return text("name must be the name of one of your pages in /pages.", true);
				const names = listed(pagesDir, fs);
				if (names.includes(name)) {
					try { writeListed(pagesDir, names.filter((n) => n !== name), fs); } catch (e) { return text(`pins.json could not be written in /pages (${e?.code ?? "error"}); nothing was asked.`, true); }
				}
				return text(`Asked your worker to unpin ${name}; it reads /pages within a minute. A pin a person or an agent made stays.`);
			},
		},
	];
	return { tools, names: tools.map((t) => t.name), factories: [{ name: RESIDENT_PINS_FACTORY, factory(api) { for (const tool of tools) registerExact(api, tool); } }] };
}
