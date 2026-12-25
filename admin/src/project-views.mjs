/**
 * A project's own views as the console reads and changes them (issue #1328, `INT-PROJECT-VIEW`): the store's reads and writes
 * (`project-view-store.mjs`) and the last read of its repository's files (`project-view-files.mjs`), as one answer a page draws from
 * (`console/project-view-draw.mjs`) and an agent's copy is made of (`agentProjectViews`, agent-read.mjs).
 *
 * Every answer is an object: `{ unread: true }` where Valkey did not answer, which a page says and never reads as "no views", and a
 * write's outcome passed on for the action to say. A console with no logs directory reads views and refuses every write, since a change
 * whose row cannot be written is never made.
 */
import { PROJECT_VIEW_FILTER_VALUES, PROJECT_VIEW_LAYOUTS, PROJECT_VIEW_LIMIT_MAX, PROJECT_VIEW_SOURCES } from "@edgehero/pi-dispatch/project-view";
import { projectViewFilesOf, projectViewsInForce } from "@edgehero/pi-dispatch/project-view-read";
import { makeProjectViewAudit, makeProjectViewStore } from "@edgehero/pi-dispatch/project-view-store";

const codeOf = (error) => (typeof error?.code === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(error.code) ? error.code : "error");

/**
 * What a page takes: `{ views, covered, default, missingDefault, proposals, moreViews, moreProposals, repository, files, wrong? }`. `proposals` is null where what
 * is kept of them cannot be understood; `moreViews` and `moreProposals` count the ones this release has no name for; and `wrong` (`newer` or `corrupt`) says that of the views, whose list is then the files' alone.
 */
export function projectViewsPage(stored, doc) {
  const wrong = stored.newer ? "newer" : stored.corrupt ? "corrupt" : null;
  const adopted = wrong === null ? stored : { views: [], default: null, repository: null };
  const repository = adopted.repository?.repository ?? null;
  const files = repository === null ? null : projectViewFilesOf(doc, repository);
  return { ...projectViewsInForce(adopted, files), proposals: Array.isArray(stored.proposals?.list) ? stored.proposals.list : null, moreViews: adopted.more ?? 0, moreProposals: stored.proposals?.more ?? 0, repository, files, ...(wrong === null ? {} : { wrong }) };
}

export function makeProjectViewsService({ redis, logsDir, fs, host = "console", now = () => Date.now() }) {
  const audit = typeof logsDir === "string" && logsDir !== "" ? makeProjectViewAudit({ logsDir, ...(fs ? { fs } : {}) }) : { append() { throw Object.assign(new Error("no logs directory"), { code: "no-logs-dir" }); } };
  const store = makeProjectViewStore({ redis, audit, host, now });
  const guarded = (fn) => async (...args) => {
    try {
      return await fn(...args);
    } catch (error) {
      return { unreadable: codeOf(error) };
    }
  };
  return {
    /** A project's views as a page takes them, or `{ unread: true }`. */
    async read(project) {
      try {
        const [stored, doc] = await Promise.all([store.read(project), store.files(project)]);
        return projectViewsPage(stored, doc);
      } catch {
        return { unread: true };
      }
    },
    set: guarded((project, spec, opts) => store.set(project, spec, opts)),
    remove: guarded((project, id, opts) => store.remove(project, id, opts)),
    setDefault: guarded((project, id, opts) => store.setDefault(project, id, opts)),
    setRepository: guarded((project, repository, opts) => store.setRepository(project, repository, opts)),
    propose: guarded((project, spec, opts) => store.propose(project, spec, opts)),
    adopt: guarded((project, key, opts) => store.adopt(project, key, opts)),
    dismiss: guarded((project, key, opts) => store.dismiss(project, key, opts)),
  };
}

const sourceLine = ([id, s]) => {
  const list = (words, names) => (names.length === 0 ? null : `${words} ${names.join(", ")}`);
  return `${id} (layouts ${s.layouts.join(", ")}; ${[list("filter", Object.keys(s.filter)), list("groupBy, rows and cols", s.groupBy), list("columns", Object.keys(s.columns)), list("sort", s.sort)].filter((l) => l !== null).join("; ")})`;
};
/** `dispatch_view_propose`'s description: the closed shape as the validator's own table has it, so a source added there is told here. */
export const PROJECT_VIEW_TOOL_WORDS = `Propose a view of one project: a spec the console draws, which a person adopts or dismisses. It shows nothing until they do; made at once, spends nothing. spec: id (lowercase letters, digits and dashes), layout (${PROJECT_VIEW_LAYOUTS.join(", ")}), source, and where the layout takes them filter, groupBy, columns (field names, or {field, label}), sort (a field, or -field for descending), rows and cols (a matrix), limit (1 to 200) and title. The sources and their fields: ${Object.entries(PROJECT_VIEW_SOURCES).map(sourceLine).join("; ")}. A field its source does not have is refused by name. Propose one only when the person asks for a view.`;

/** Its `spec` as the tool's input names it: every field any source has, since which of them this source takes is the validator's to say. */
export const PROJECT_VIEW_TOOL_SPEC = Object.freeze((() => {
  const word = { type: "string" };
  const values = { anyOf: [word, { type: "boolean" }, { type: "array", items: word, maxItems: PROJECT_VIEW_FILTER_VALUES }] };
  const filters = [...new Set(Object.values(PROJECT_VIEW_SOURCES).flatMap((s) => Object.keys(s.filter)))];
  return {
    type: "object",
    properties: {
      id: word, title: word, layout: { type: "string", enum: [...PROJECT_VIEW_LAYOUTS] }, source: { type: "string", enum: Object.keys(PROJECT_VIEW_SOURCES) }, filter: { type: "object", properties: Object.fromEntries(filters.map((f) => [f, values])) },
      groupBy: word, columns: { type: "array", items: { anyOf: [word, { type: "object", properties: { field: word, label: word }, required: ["field"] }] } }, sort: word, rows: word, cols: word, limit: { type: "integer", minimum: 1, maximum: PROJECT_VIEW_LIMIT_MAX },
    },
    required: ["id", "layout", "source"],
  };
})());
