import { join } from "node:path";
import { registerExact } from "./exact-arguments.mjs";
import { LAYOUT } from "./layout.mjs";
/**
 * Issue #1254: the tool a job of a project with a roadmap changes that roadmap with (`INT-ROADMAP-EDIT`). Offered when
 * the worker set PI_ROADMAP_EDIT=1: the job's repository is a member of a project whose roadmap is in keep or drive mode
 * (the owner's decision, 7 Dec: any job of the project may change it, Now included).
 *
 * The agent names an item (`#12` for an issue of its own repository, or a full reference as the roadmap spells it) and a
 * lane, Now, Next or Later, and optionally a position in it. The tool does nothing else: it checks the arguments and
 * answers what it asked. What it asks lives only in the transcript, where the worker reads the call (and its result: an
 * error result is ignored) and applies the moves when the run completes, judged as a person's move is: an open item of
 * the project only, a pinned item stays, a dropped one stays dropped, the project's moves per update and its Now limit
 * hold. Where the roadmap stands is in `/job/roadmap-lanes.json`, written by the worker before the run.
 *
 * An inline extension like report-progress.mjs. Its name is held the same way: a call to another extension's
 * `roadmap_move` is blocked, so its error result never counts.
 */

export const ROADMAP_MOVE_TOOL = "roadmap_move";
export const ROADMAP_MOVE_FACTORY = "job-roadmap-move";
export const ROADMAP_LANES_FILE = "roadmap-lanes.json";
export const ROADMAP_MOVE_LANES = Object.freeze(["now", "next", "later"]);
/** The most moves one run asks; the worker reads no more than these. */
export const ROADMAP_MOVES_MAX = 10;
export const ROADMAP_ITEM_MAX = 300;

const OURS = `<inline:${ROADMAP_MOVE_FACTORY}>`;

const DESCRIPTION = [
	"Move an item of this project's roadmap to a lane: now, next or later. The roadmap's lanes, pins and limits are in",
	`${join(LAYOUT.job, ROADMAP_LANES_FILE)}; read it first. \`item\` is \`#<number>\` for an issue or pull request of this`,
	"repository, or the item's full reference as that file spells it. `position` (from 1) places it in the lane; without it",
	"the item goes to the end. The moves apply when this run completes, judged by pi-dispatch: an item a person pinned",
	"stays, a dropped one stays dropped, and the project's limits on moves and on Now hold. An item you put in Now is not",
	`started on its own. At most ${ROADMAP_MOVES_MAX} moves in a run.`,
].join(" ");

const PARAMETERS = {
	type: "object",
	properties: {
		item: { type: "string", minLength: 1, description: "#<number>, or the item's full reference" },
		lane: { type: "string", enum: [...ROADMAP_MOVE_LANES], description: "now, next or later" },
		position: { type: "integer", minimum: 1, description: "where in the lane, from 1; the end when left out" },
	},
	required: ["item", "lane"],
	additionalProperties: false,
};

const KEYS = new Set(["item", "lane", "position"]);
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/** Why the arguments are refused, or null when they are a move. Pure, so the tests pin every edge. */
export function moveArgsError(args) {
	if (args === null || typeof args !== "object" || Array.isArray(args)) return "the arguments must be an object";
	for (const key of Object.keys(args)) if (!KEYS.has(key)) return `unknown argument ${JSON.stringify(key)}`;
	const { item, lane, position } = args;
	if (typeof item !== "string" || item.trim() === "" || item.length > ROADMAP_ITEM_MAX || CONTROL.test(item)) return "item must be #<number> or an item's reference";
	if (!ROADMAP_MOVE_LANES.includes(lane)) return "lane must be now, next or later";
	if (position !== undefined && (!Number.isSafeInteger(position) || position < 1 || position > 1000)) return "position must be a whole number from 1";
	return null;
}

/** The factory to hand the loader. It counts the moves asked, so the agent hears when it is past the run's bound. */
export function createRoadmapMove() {
	let asked = 0;
	const factories = [
		{
			name: ROADMAP_MOVE_FACTORY,
			factory: (api) => {
				registerExact(api, {
					name: ROADMAP_MOVE_TOOL,
					label: "roadmap move",
					description: DESCRIPTION,
					promptSnippet: "move an item of this project's roadmap to now, next or later",
					parameters: PARAMETERS,
					async execute(_toolCallId, args) {
						const error = moveArgsError(args);
						if (error !== null) return { content: [{ type: "text", text: `not asked: ${error}` }], details: {}, isError: true };
						if (asked >= ROADMAP_MOVES_MAX) return { content: [{ type: "text", text: `not asked: this run asked its ${ROADMAP_MOVES_MAX} moves already` }], details: {}, isError: true };
						asked += 1;
						const where = args.position === undefined ? `the end of ${args.lane}` : `position ${args.position} of ${args.lane}`;
						return { content: [{ type: "text", text: `asked: ${args.item} to ${where}. It applies when this run completes, if the roadmap's rules allow it.` }], details: {} };
					},
				});
				api.on("tool_call", (event) => {
					if (event.toolName !== ROADMAP_MOVE_TOOL) return undefined;
					const tool = api.getAllTools().find((candidate) => candidate.name === ROADMAP_MOVE_TOOL);
					if (tool && tool.sourceInfo?.path !== OURS) return { block: true, reason: `${ROADMAP_MOVE_TOOL} is the job's own tool, and another extension registered it` };
					return undefined;
				});
			},
		},
	];
	return { factories };
}
