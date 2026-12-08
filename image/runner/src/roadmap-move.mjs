import { join } from "node:path";
import { registerExact } from "./exact-arguments.mjs";
import { LAYOUT } from "./layout.mjs";
/**
 * Issue #1254: the tools a job of a project with a roadmap manages that roadmap's board with (`INT-ROADMAP-EDIT`).
 * Offered when the worker set PI_ROADMAP_EDIT=1: the job's repository is a member of a project whose roadmap is in keep
 * or drive mode (the owner's decisions of 7 and 8 Dec: any job of the project may change it, Now included, pin and unpin
 * its items, and switch drive's real starts on or off).
 *
 *   - `roadmap_move` moves an item (`#12` for an issue of its own repository, or a full reference as the roadmap spells
 *     it) to Now, Next, Later or Not planned (a drop, with a one-line reason), optionally at a position;
 *   - `roadmap_pin` pins an item where it is, or takes its pin off;
 *   - `roadmap_drive` switches drive's real starts on or off.
 *
 * The tools do nothing else: each checks its arguments and answers what it asked. What it asks lives only in the
 * transcript, where the worker reads the call (and its result: an error result is ignored) and applies it when the run
 * completes, judged as a person's would be: an open item of the project only, a pinned item stays until its pin is taken
 * off, the project's moves per update and its Now limit hold, and drive switches on only in drive mode with its shadow
 * record at its bar. Where the roadmap stands is in `/job/roadmap-lanes.json`, written by the worker before the run.
 *
 * A central list (PI_ROADMAP_LISTS, set by a worker that applies a list's edits, beside the two flags above): where a list
 * names the job's project, `roadmap_move` and `roadmap_pin` take `list`, that list's id, and the move or pin is then the
 * list's, judged the same way against the list's own roadmap; the lists stand in the same file, under `lists`. A list has
 * no drive, so `roadmap_drive` takes none.
 *
 * Inline extensions like report-progress.mjs. Their names are held the same way: a call to another extension's tool of
 * one of these names is blocked, so its error result never counts.
 */

export const ROADMAP_MOVE_TOOL = "roadmap_move";
/** Issue #1254, the owner's decisions of 8 Dec: a job also pins an item, and switches drive's real starts on or off. */
export const ROADMAP_PIN_TOOL = "roadmap_pin";
export const ROADMAP_DRIVE_TOOL = "roadmap_drive";
export const ROADMAP_MOVE_FACTORY = "job-roadmap-move";
export const ROADMAP_LANES_FILE = "roadmap-lanes.json";
export const ROADMAP_MOVE_LANES = Object.freeze(["now", "next", "later", "notPlanned"]);
/** The lanes a job may move to without the board tools (PI_ROADMAP_BOARD unset: a worker of before 8 Dec). */
export const ROADMAP_MOVE_LANES_PLAIN = Object.freeze(["now", "next", "later"]);
/** The most edits one run asks, of the three tools together; the worker reads no more than these. */
export const ROADMAP_MOVES_MAX = 10;
export const ROADMAP_ITEM_MAX = 300;
export const ROADMAP_WHY_MAX = 140;
/** A central list's id: the worker's rule (worker/src/roadmap-lists.mjs `ROADMAP_LIST_ID_RE`); a copy, held equal by a test. */
export const ROADMAP_LIST_ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

const OURS = `<inline:${ROADMAP_MOVE_FACTORY}>`;
const TOOLS = [ROADMAP_MOVE_TOOL, ROADMAP_PIN_TOOL, ROADMAP_DRIVE_TOOL];
const LANES_AT = join(LAYOUT.job, ROADMAP_LANES_FILE);

const PLAIN_MOVE_DESCRIPTION = [
	`Move an item of this project's roadmap to Now, Next or Later. The roadmap's lanes, pins and limits are in ${LANES_AT};`,
	"read it first. `item` is `#<number>` for an issue or pull request of this repository, or the item's full reference as",
	"that file spells it. `position` (from 1) places it in the lane; without it the item goes to the end. The moves apply",
	"when this run completes, judged by pi-dispatch: an item pinned stays where it is pinned, and the project's limits on",
	`moves and on Now hold. At most ${ROADMAP_MOVES_MAX} moves in a run.`,
].join(" ");
const MOVE_DESCRIPTION = [
	`Move an item of this project's roadmap to a lane: now, next, later, or notPlanned to drop it. The roadmap's lanes,`,
	`pins, limits and drive's state are in ${LANES_AT}; read it first. \`item\` is \`#<number>\` for an issue or pull request`,
	"of this repository, or the item's full reference as that file spells it. `position` (from 1) places it in the lane;",
	`without it the item goes to the end. \`why\` is a one-line reason (up to ${ROADMAP_WHY_MAX} characters) for a drop. A dropped`,
	"item comes back by moving it to another lane. The moves apply when this run completes, judged by pi-dispatch: an item",
	"pinned stays where it is pinned, and the project's limits on moves and on Now hold. An item you put in Now may be started",
	`by the roadmap's drive when its real starts are on. At most ${ROADMAP_MOVES_MAX} edits in a run, of this tool and the other two.`,
].join(" ");
const LIST_SENTENCE = `\`list\`, a central list's id as that file's \`lists\` names it, makes the edit that list's instead of this project's, judged the same way (its items are its projects' open items); leave it out for this project's roadmap.`;
const PIN_DESCRIPTION = [
	"Pin an item of this project's roadmap where it is (pinned: true), so no update moves it, or take its pin off (pinned: false).",
	`Same item spelling and the same run bound as ${ROADMAP_MOVE_TOOL}; applied when this run completes.`,
].join(" ");
const DRIVE_DESCRIPTION = [
	"Switch the roadmap's drive real starts on (on: true) or off (on: false) for this project. Switching on applies only when",
	`the project's roadmap is in drive mode and drive's shadow record meets its bar (${LANES_AT} says both); off always`,
	"applies. Applied when this run completes.",
].join(" ");

const MOVE_PARAMETERS = {
	type: "object",
	properties: {
		item: { type: "string", minLength: 1, description: "#<number>, or the item's full reference" },
		lane: { type: "string", enum: [...ROADMAP_MOVE_LANES], description: "now, next, later or notPlanned" },
		position: { type: "integer", minimum: 1, description: "where in the lane, from 1; the end when left out" },
		why: { type: "string", description: `a one-line reason for a drop, up to ${ROADMAP_WHY_MAX} characters` },
	},
	required: ["item", "lane"],
	additionalProperties: false,
};
const PLAIN_MOVE_PARAMETERS = {
	type: "object",
	properties: {
		item: MOVE_PARAMETERS.properties.item,
		lane: { type: "string", enum: [...ROADMAP_MOVE_LANES_PLAIN], description: "now, next or later" },
		position: MOVE_PARAMETERS.properties.position,
	},
	required: ["item", "lane"],
	additionalProperties: false,
};
const LIST_PARAMETER = { type: "string", pattern: ROADMAP_LIST_ID_RE.source, description: "a central list's id, from the lanes file's lists; leave it out for this project's roadmap" };
const LIST_MOVE_PARAMETERS = { ...MOVE_PARAMETERS, properties: { ...MOVE_PARAMETERS.properties, list: LIST_PARAMETER } };
const PIN_PARAMETERS = {
	type: "object",
	properties: { item: { type: "string", minLength: 1, description: "#<number>, or the item's full reference" }, pinned: { type: "boolean", description: "true to pin it where it is, false to take its pin off" } },
	required: ["item", "pinned"],
	additionalProperties: false,
};
const LIST_PIN_PARAMETERS = { ...PIN_PARAMETERS, properties: { ...PIN_PARAMETERS.properties, list: LIST_PARAMETER } };
const DRIVE_PARAMETERS = {
	type: "object",
	properties: { on: { type: "boolean", description: "true to switch drive's real starts on, false to switch them off" } },
	required: ["on"],
	additionalProperties: false,
};

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const REASON_REFUSED = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}]/u;
const itemError = (item) => (typeof item !== "string" || item.trim() === "" || item.length > ROADMAP_ITEM_MAX || CONTROL.test(item) ? "item must be #<number> or an item's reference" : null);

const listError = (list) => (list !== undefined && (typeof list !== "string" || !ROADMAP_LIST_ID_RE.test(list)) ? "list must be a central list's id, as the lanes file's lists names it" : null);

/**
 * Why a move's arguments are refused, or null when they are one. Pure, so the tests pin every edge. `board` false (no
 * PI_ROADMAP_BOARD) takes Now, Next and Later alone and no `why`, as a worker of before 8 Dec applies; `lists` (PI_ROADMAP_LISTS)
 * takes a central list's id as `list`.
 */
export function moveArgsError(args, { board = true, lists = false } = {}) {
	if (args === null || typeof args !== "object" || Array.isArray(args)) return "the arguments must be an object";
	for (const key of Object.keys(args)) if (!["item", "lane", "position", ...(board ? ["why"] : []), ...(board && lists ? ["list"] : [])].includes(key)) return `unknown argument ${JSON.stringify(key)}`;
	if (listError(args.list)) return listError(args.list);
	const { item, lane, position, why } = args;
	if (itemError(item)) return itemError(item);
	if (!(board ? ROADMAP_MOVE_LANES : ROADMAP_MOVE_LANES_PLAIN).includes(lane)) return board ? "lane must be now, next, later or notPlanned" : "lane must be now, next or later";
	if (position !== undefined && (!Number.isSafeInteger(position) || position < 1 || position > 1000)) return "position must be a whole number from 1";
	if (why !== undefined && (typeof why !== "string" || why.trim() === "" || why.length > ROADMAP_WHY_MAX || REASON_REFUSED.test(why))) return `why must be one line of up to ${ROADMAP_WHY_MAX} characters`;
	return null;
}
/** Why a pin's arguments are refused, or null. `lists` (PI_ROADMAP_LISTS) takes a central list's id as `list`. */
export function pinArgsError(args, { lists = false } = {}) {
	if (args === null || typeof args !== "object" || Array.isArray(args)) return "the arguments must be an object";
	for (const key of Object.keys(args)) if (!["item", "pinned", ...(lists ? ["list"] : [])].includes(key)) return `unknown argument ${JSON.stringify(key)}`;
	if (itemError(args.item)) return itemError(args.item);
	if (listError(args.list)) return listError(args.list);
	return typeof args.pinned === "boolean" ? null : "pinned must be true or false";
}
/** Why a drive switch's arguments are refused, or null. */
export function driveArgsError(args) {
	if (args === null || typeof args !== "object" || Array.isArray(args) || Object.keys(args).some((k) => k !== "on")) return "the arguments are { on: true | false }";
	return typeof args.on === "boolean" ? null : "on must be true or false";
}

/**
 * The factory to hand the loader: `roadmap_move`, and with `board` (PI_ROADMAP_BOARD) `roadmap_pin` and `roadmap_drive`
 * too and the notPlanned lane, all sharing the run's bound. Without `board` the runner offers only what a worker of
 * before 8 Dec reads off the transcript and applies, so no call it answers "asked" is dropped unsaid. `lists`
 * (PI_ROADMAP_LISTS, only with `board`) adds `list` to the move and the pin; without it their schemas and words are
 * byte for byte what they were.
 */
export function createRoadmapMove({ board = false, lists = false } = {}) {
	const withLists = board && lists === true;
	let asked = 0;
	const tools = board ? TOOLS : [ROADMAP_MOVE_TOOL];
	const tool = (api, name, label, description, parameters, check, said) => registerExact(api, {
		name,
		label,
		description,
		promptSnippet: label,
		parameters,
		async execute(_toolCallId, args) {
			const error = check(args);
			if (error !== null) return { content: [{ type: "text", text: `not asked: ${error}` }], details: {}, isError: true };
			if (asked >= ROADMAP_MOVES_MAX) return { content: [{ type: "text", text: `not asked: this run asked its ${ROADMAP_MOVES_MAX} edits already` }], details: {}, isError: true };
			asked += 1;
			return { content: [{ type: "text", text: `asked: ${said(args)}. It applies when this run completes, if the roadmap's rules allow it.` }], details: {} };
		},
	});
	const factories = [
		{
			name: ROADMAP_MOVE_FACTORY,
			factory: (api) => {
				const onList = (a) => (a.list === undefined ? "" : ` on list ${a.list}`);
				const moved = (a) => `${a.item} to ${a.position === undefined ? `the end of ${a.lane}` : `position ${a.position} of ${a.lane}`}${onList(a)}`;
				if (board) {
					tool(api, ROADMAP_MOVE_TOOL, "move an item of this project's roadmap to now, next, later or notPlanned", withLists ? `${MOVE_DESCRIPTION} ${LIST_SENTENCE}` : MOVE_DESCRIPTION, withLists ? LIST_MOVE_PARAMETERS : MOVE_PARAMETERS, (a) => moveArgsError(a, { board: true, lists: withLists }), moved);
					tool(api, ROADMAP_PIN_TOOL, "pin or unpin an item of this project's roadmap", withLists ? `${PIN_DESCRIPTION} ${LIST_SENTENCE}` : PIN_DESCRIPTION, withLists ? LIST_PIN_PARAMETERS : PIN_PARAMETERS, (a) => pinArgsError(a, { lists: withLists }), (a) => (a.pinned ? `pin ${a.item} where it is${onList(a)}` : `take the pin off ${a.item}${onList(a)}`));
					tool(api, ROADMAP_DRIVE_TOOL, "switch the roadmap's drive real starts on or off", DRIVE_DESCRIPTION, DRIVE_PARAMETERS, driveArgsError, (a) => `drive's real starts ${a.on ? "on" : "off"}`);
				} else tool(api, ROADMAP_MOVE_TOOL, "move an item of this project's roadmap to now, next or later", PLAIN_MOVE_DESCRIPTION, PLAIN_MOVE_PARAMETERS, (a) => moveArgsError(a, { board: false }), moved);
				// Held at every call, as in report-progress.mjs: a call to another extension's tool of one of these names is
				// blocked, so its error result never counts.
				api.on("tool_call", (event) => {
					if (!tools.includes(event.toolName)) return undefined;
					const found = api.getAllTools().find((candidate) => candidate.name === event.toolName);
					if (found && found.sourceInfo?.path !== OURS) return { block: true, reason: `${event.toolName} is the job's own tool, and another extension registered it` };
					return undefined;
				});
			},
		},
	];
	return { factories };
}
