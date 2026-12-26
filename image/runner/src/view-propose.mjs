import nodeFs from "node:fs";
import { join } from "node:path";
import { registerExact } from "./exact-arguments.mjs";
import { LAYOUT } from "./layout.mjs";
/**
 * Issue #1328: the tool a job whose trigger sets `run.proposeViews` proposes a view of its project with (`INT-PROJECT-VIEW`).
 *
 * A view is a spec, one small closed JSON object: a layout, a source, a filter over that source's own fields. The tool looks at
 * its shape, writes it as `/outbox/view.json` and does nothing else. The worker reads the file when the run has completed, judges
 * it again by the one validator (worker/src/project-view.mjs) and leaves it on the project as a proposal, where a person adopts or
 * dismisses it. The last call stands: one run proposes one view.
 *
 * `VIEW_SOURCES` is a copy of the validator's own table, since neither side can import the other at run time; a test holds it equal.
 */

export const VIEW_PROPOSE_TOOL = "view_propose";
export const VIEW_PROPOSE_FACTORY = "job-view-propose";
export const VIEW_FILE = "view.json";
export const VIEW_MAX_BYTES = 8 * 1024;
export const VIEW_LAYOUTS = Object.freeze(["board", "table", "timeline", "matrix", "counts", "custom"]);
export const VIEW_FIELDS = Object.freeze(["id", "title", "layout", "source", "filter", "groupBy", "columns", "sort", "rows", "cols", "limit", "page"]);
const row = (layouts, filter, columns, sort, groupBy) => Object.freeze({ layouts: layouts.split(" "), filter: filter.split(" "), columns: columns === "" ? [] : columns.split(" "), sort: sort === "" ? [] : sort.split(" "), groupBy: groupBy === "" ? [] : groupBy.split(" ") });
export const VIEW_SOURCES = Object.freeze({
	work: row("board table timeline matrix counts custom", "lane repository trigger flow review checks followUp ask", "item title lane repository checks review followUp ask flow trigger pull runs spent since", "since spent runs item lane repository", "lane repository flow trigger review checks followUp ask"),
	runs: row("board table timeline matrix counts custom", "repo kind flow trigger host backend outcome reason model problems", "run item outcome repository flow trigger host backend model spent started ended", "ended started spent outcome flow repository", "outcome repository flow trigger host backend model day"),
	roadmap: row("board table timeline matrix counts custom", "lane pinned blocked repository", "item title lane repository state pinned blocked dependsOn start end", "lane start end item repository", "lane repository state pinned blocked"),
	spend: row("table matrix counts custom", "repository trigger flow model", "group runs spent", "spent runs group", "day repository trigger flow model"),
	outcomes: row("board table matrix counts custom", "delivery after firstPass change repository trigger flow model", "run item change pull delivery firstPass after repository flow trigger model ended merged", "ended merged delivery flow repository", "delivery after firstPass change repository flow trigger model day"),
	resident: row("table counts", "resident", "", "", ""),
});

const OURS = `<inline:${VIEW_PROPOSE_FACTORY}>`;
const listed = (words) => words.join(", ");
const DESCRIPTION = [
	"Propose a view of this project's console page, for a person to adopt or dismiss. Nothing changes until a person adopts it.",
	"A view is one small JSON object, drawn by the console with its own parts: no markup, no query, no script.",
	"`id` is 1 to 32 of a-z, 0-9 and -. `title` is one line of up to 80 characters. `limit` is 1 to 200 rows.",
	"A board, a table, a timeline and counts take `groupBy`; a board and a table take `sort` (a field, with - before it for the other way round); a table takes `columns` (field names, or",
	"{ field, label }); a matrix takes `rows` and `cols`, two fields to group by. `filter` has fields of the source, each with one value or a list of up to 20.",
	...Object.entries(VIEW_SOURCES).map(([id, s]) => `Source ${id}: drawn as ${listed(s.layouts)}; filter by ${listed(s.filter)}${s.columns.length === 0 ? "" : `; columns ${listed(s.columns)}; sort by ${listed(s.sort)}; group by ${listed(s.groupBy)}`}.`),
	"The layout custom shows an HTML page you wrote instead, in a sealed frame: `page` is { name } for a file this run leaves in /artifacts, or { resident, name } for a page an",
	"always-on automation of this project keeps. It takes `sort` and `limit`, and is posted the numbers of the source as { type: \"pi-dispatch.snapshot\", at, state, total, rows }: ids, numbers, fixed words and times, never a title.",
	"The last call of a run is the one that counts.",
].join(" ");
const words = (max) => ({ type: "string", minLength: 1, maxLength: max });
const PARAMETERS = {
	type: "object",
	properties: {
		id: { type: "string", pattern: "^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$", description: "the view's name in its address" },
		title: { ...words(80), description: "what people read above it" },
		layout: { type: "string", enum: [...VIEW_LAYOUTS] },
		source: { type: "string", enum: Object.keys(VIEW_SOURCES) },
		filter: { type: "object", description: "fields of the source, each one value or a list" },
		groupBy: words(40),
		columns: { type: "array", minItems: 1, items: { anyOf: [words(40), { type: "object", properties: { field: words(40), label: words(80) }, required: ["field"], additionalProperties: false }] } },
		sort: words(41),
		rows: words(40),
		cols: words(40),
		limit: { type: "integer", minimum: 1, maximum: 200 },
		page: { type: "object", description: "the page a custom view shows", properties: { resident: words(64), name: words(200) }, required: ["name"], additionalProperties: false },
	},
	required: ["id", "layout", "source"],
	additionalProperties: false,
};

const has = (list, name) => typeof name === "string" && list.includes(name);

/** Why a call's arguments are no view, or null. The names alone: the worker judges every value again. */
export function viewArgsError(args) {
	if (args === null || typeof args !== "object" || Array.isArray(args)) return "the arguments must be an object";
	for (const key of Object.keys(args)) if (!VIEW_FIELDS.includes(key)) return `unknown argument ${JSON.stringify(key)}`;
	if (typeof args.id !== "string" || !/^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/.test(args.id)) return "id must be 1 to 32 of a-z, 0-9 and -";
	if (typeof args.source !== "string" || !Object.hasOwn(VIEW_SOURCES, args.source)) return `source must be one of ${listed(Object.keys(VIEW_SOURCES))}`;
	const src = VIEW_SOURCES[args.source];
	if (!has(src.layouts, args.layout)) return `layout must be one of ${listed(src.layouts)}`;
	if (args.filter !== undefined) {
		if (args.filter === null || typeof args.filter !== "object" || Array.isArray(args.filter)) return "filter must be an object";
		for (const key of Object.keys(args.filter)) if (!src.filter.includes(key)) return `filter has no field ${JSON.stringify(key)}: it has ${listed(src.filter)}`;
	}
	for (const key of ["groupBy", "rows", "cols"]) if (args[key] !== undefined && !has(src.groupBy, args[key])) return `${key} must be one of ${listed(src.groupBy)}`;
	if (args.sort !== undefined && (typeof args.sort !== "string" || !src.sort.includes(args.sort.replace(/^-/, "")))) return `sort must be one of ${listed(src.sort)}`;
	if (args.columns !== undefined && (!Array.isArray(args.columns) || args.columns.some((c) => !has(src.columns, typeof c === "string" ? c : c?.field)))) return `columns must be a list of ${listed(src.columns)}`;
	if ((args.layout === "custom") !== (args.page !== undefined)) return args.page === undefined ? "a custom view names its page" : "only a custom view has a page";
	if (args.page !== undefined && (args.page === null || typeof args.page !== "object" || Array.isArray(args.page) || typeof args.page.name !== "string" || Object.keys(args.page).some((key) => key !== "name" && key !== "resident") || (args.page.resident !== undefined && typeof args.page.resident !== "string"))) return "page must be { name } or { resident, name }";
	if (Buffer.byteLength(JSON.stringify(args), "utf8") > VIEW_MAX_BYTES) return `a view is at most ${VIEW_MAX_BYTES} bytes`;
	return null;
}

const answer = (text, isError = false) => ({ content: [{ type: "text", text }], details: {}, ...(isError && { isError: true }) });

/** The factory to hand the loader, held as report-progress.mjs holds its tool's name. */
export function createViewPropose({ outbox = LAYOUT.outbox, fs = nodeFs } = {}) {
	const factories = [
		{
			name: VIEW_PROPOSE_FACTORY,
			factory: (api) => {
				registerExact(api, {
					name: VIEW_PROPOSE_TOOL,
					label: "propose a view of this project",
					description: DESCRIPTION,
					promptSnippet: "propose a view of this project's console page, for a person to adopt",
					parameters: PARAMETERS,
					async execute(_toolCallId, args) {
						const error = viewArgsError(args);
						if (error !== null) return answer(`not proposed: ${error}`, true);
						try {
							fs.writeFileSync(join(outbox, VIEW_FILE), `${JSON.stringify(args)}\n`);
						} catch {
							return answer("not proposed: the proposal could not be written", true);
						}
						return answer(`proposed: ${args.id}. A person sees it on the project when this run completes, and adopts or dismisses it.`);
					},
				});
				api.on("tool_call", (event) => {
					if (event.toolName !== VIEW_PROPOSE_TOOL) return undefined;
					const tool = api.getAllTools().find((candidate) => candidate.name === VIEW_PROPOSE_TOOL);
					if (tool && tool.sourceInfo?.path !== OURS) return { block: true, reason: `${VIEW_PROPOSE_TOOL} is the job's own tool, and another extension registered it` };
					return undefined;
				});
			},
		},
	];
	return { factories };
}
