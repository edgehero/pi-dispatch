/**
 * The form a person makes and changes a project's view with (issue #1328, the WorkViewsCalm card's `p-wvc-form`), and what is made of what it
 * sends. PURE: it reads nothing.
 *
 * DRAWN FROM THE SOURCES' OWN TABLE (`PROJECT_VIEW_SOURCES`). What a view shows and its shape are chosen first, by a link each, and the
 * form has the fields of those two and no others, so a field the source does not have cannot be chosen. The one validator still judges
 * what is sent (`judgeProjectView`): the form is a help, never the rule.
 *
 * WHAT A FORM HAS NO BOX FOR IS KEPT. A column's own label and the order a view has its columns in are the view's: a change that leaves a
 * column ticked leaves both.
 */
import { PROJECT_VIEW_LAYOUTS, PROJECT_VIEW_LAYOUT_FIELDS, PROJECT_VIEW_LIMIT_DEFAULT, PROJECT_VIEW_LIMIT_MAX, PROJECT_VIEW_SOURCES, PROJECT_VIEW_SOURCE_IDS, PROJECT_VIEW_TEXT_MAX } from "@edgehero/pi-dispatch/project-view";
import { plural } from "../words.mjs";
import { hrefOf } from "./addresses.mjs";
import { html } from "./html.mjs";
import * as ui from "./kit.mjs";
import { foldHtml } from "./needs-you.mjs";
import { fieldWords, LAYOUT_WORDS } from "./project-view-draw.mjs";
import { groupsOf } from "./project-view-sources.mjs";

/** The form of a source and a layout in an address: `work.table`. */
export const viewFormKey = (source, layout) => `${source}.${layout}`;
/** `{ source, layout }` of a key, or null for one no source can be drawn as. */
export function viewFormOf(key) {
  const [source, layout, more] = String(key).split(".");
  return more === undefined && Object.hasOwn(PROJECT_VIEW_SOURCES, source) && PROJECT_VIEW_SOURCES[source].layouts.includes(layout) ? { source, layout } : null;
}
/** The form New view opens with: a table of tasks, where most of a view's fields can be seen. */
export const VIEW_FORM_FIRST = viewFormKey("work", "table");

const filterName = (field) => `filter_${field}`;
/** The id of a field's control: its name in small letters and hyphens. */
const idFor = (name) => `wv-${name.replace(/_/g, "-").replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
const FILTER_FIELDS = [...new Set(PROJECT_VIEW_SOURCE_IDS.flatMap((id) => Object.keys(PROJECT_VIEW_SOURCES[id].filter)))];
/** Every field the form may send, for the action's own list. */
export const VIEW_FORM_FIELDS = Object.freeze(["view", "name", "source", "layout", "title", "groupBy", "columns", "sort", "rows", "cols", "limit", "pageBy", "pageOf", "pageName", "pageHost", ...FILTER_FIELDS.map(filterName)]);
/** Whether a body is the form's, and not a whole spec. */
export const isViewForm = (body) => body !== null && typeof body === "object" && body.spec === undefined && typeof body.layout === "string";

const usesOf = (source, layout) => (source === "resident" ? [] : PROJECT_VIEW_LAYOUT_FIELDS[layout] ?? []);
const blank = (v) => v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);
/** A name for a view's address from what a person calls it: "Exports migration" is `exports-migration`. */
export const viewIdFrom = (title) => String(title ?? "").normalize("NFKD").toLowerCase().replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").slice(0, 32).replace(/^-+|-+$/g, "");
const fieldOf = (c) => (typeof c === "string" ? c : c.field);

/**
 * The spec a form's body asks for, for the validator to judge. `held` is the view it changes, or null for a new one. A blank box is a
 * field left out, which the validator fills with the source's own default or refuses by its name.
 */
export function specFromForm(body, held = null) {
  const { source, layout } = body;
  const src = Object.hasOwn(PROJECT_VIEW_SOURCES, source) ? PROJECT_VIEW_SOURCES[source] : null;
  const uses = src === null ? [] : usesOf(source, layout);
  const before = held?.source === source ? held : null;
  const out = { id: held?.id ?? (blank(body.name) ? viewIdFrom(body.title) : body.name), ...(blank(body.title) ? {} : { title: body.title }), layout, source };
  const filter = {};
  for (const field of Object.keys(src?.filter ?? {})) {
    const sent = body[filterName(field)];
    if (blank(sent)) continue;
    const rule = src.filter[field];
    if (rule.one === true) { filter[field] = rule.closed === true ? sent === "yes" ? true : sent === "no" ? false : sent : String(sent).trim(); continue; }
    const values = (Array.isArray(sent) ? sent : String(sent).split(/\r?\n/)).map((v) => String(v).trim()).filter((v) => v !== "");
    if (values.length === 0) continue;
    filter[field] = values.length === 1 && !Array.isArray(before?.filter?.[field]) ? values[0] : values;
  }
  if (Object.keys(filter).length > 0) out.filter = filter;
  for (const key of ["groupBy", "rows", "cols", "sort"]) if (uses.includes(key) && !blank(body[key])) out[key] = body[key];
  if (uses.includes("columns") && Array.isArray(body.columns)) {
    // In the view's own order with its labels, then what was ticked besides in the source's order.
    const kept = (before?.columns ?? []).filter((c) => body.columns.includes(fieldOf(c)));
    out.columns = [...kept, ...body.columns.filter((c) => !kept.some((k) => fieldOf(k) === c))];
  }
  if (uses.includes("page")) out.page = pageFrom(body, before?.page);
  if (uses.includes("limit") && !blank(body.limit)) out.limit = /^[0-9]{1,6}$/.test(String(body.limit).trim()) ? Number(body.limit) : body.limit;
  return out;
}

const text = (v) => (blank(v) ? "" : String(v).trim());
/** The page the boxes name. One that is the view's own already keeps its copy (`sha256`), which a person adopted. */
function pageFrom(body, held) {
  const name = text(body.pageName);
  if (body.pageBy !== "run") return { resident: text(body.pageOf), name };
  const page = { run: text(body.pageOf), name, ...(text(body.pageHost) === "" ? {} : { host: text(body.pageHost) }) };
  return held?.sha256 !== undefined && held.run === page.run && held.name === page.name && held.host === page.host ? held : page;
}

// ---- the form ----------------------------------------------------------------------------------------------------------------

/** One closed value in the console's own word. */
function wordOf(source, field, value) {
  if (field === "lane") return groupsOf([], "lane", { source, filter: {} }).find((g) => g.of.key === value)?.of.words ?? value;
  const words = String(value).replace(/-/g, " ");
  return `${words.slice(0, 1).toUpperCase()}${words.slice(1)}`;
}
const checks = (list, options, on) => html`<div class="ae-tools">${options.map(([value, words]) => html`<label class="wf-check"><input type="checkbox" data-in-list="${list}" name="${list}" value="${value}"${on.includes(value) ? html` checked` : null}> ${words}</label>`)}</div>`;
const block = (label, control, hint = null) => html`<div class="field" role="group" aria-label="${label}"><span class="field__l">${label}</span>${control}${hint === null ? null : html`<p class="field__hint">${hint}</p>`}</div>`;

function filterField(source, field, held) {
  const rule = PROJECT_VIEW_SOURCES[source].filter[field];
  const name = filterName(field);
  const label = fieldWords(source, field);
  const now = held?.source === source ? held.filter?.[field] : undefined;
  const values = now === undefined ? [] : [now].flat();
  if (rule.closed === true && rule.one === true) return ui.field({ label, id: idFor(name), control: ui.select({ id: idFor(name), name, value: now === true ? "yes" : now === false ? "no" : "", options: [{ value: "", label: "Either" }, { value: "yes", label: "Yes" }, { value: "no", label: "No" }] }) });
  if (Array.isArray(rule.words)) return block(label, checks(name, rule.words.map((w) => [w, wordOf(source, field, w)]), values));
  if (rule.one === true) return ui.field({ label, id: idFor(name), control: ui.input({ id: idFor(name), name, value: values.join("") }), hint: `${rule.says.slice(0, 1).toUpperCase()}${rule.says.slice(1)}.` });
  return ui.field({ label, id: idFor(name), control: ui.textarea({ id: idFor(name), name, value: values.join("\n"), rows: 2 }), hint: `One a line: ${rule.says}.` });
}

/** Which page a view of its own shows (issue #1329): whose it is, its file, and for a run's file on which machine. */
function pageFields(page) {
  const by = page?.run === undefined ? "resident" : "run";
  return html`${ui.field({ label: "The page is kept by", id: idFor("pageBy"), control: ui.select({ id: idFor("pageBy"), name: "pageBy", value: by, options: [{ value: "resident", label: "An always-on automation of this project" }, { value: "run", label: "A run, which kept it as a file" }] }), hint: "An automation's page may change later without asking you. A run's file is copied into the view as it is now." })}
${ui.field({ label: "Its name or run", id: idFor("pageOf"), control: ui.input({ id: idFor("pageOf"), name: "pageOf", value: page?.resident ?? page?.run ?? "" }), hint: "The automation's name, or the run's id." })}
${ui.field({ label: "Its file", id: idFor("pageName"), control: ui.input({ id: idFor("pageName"), name: "pageName", value: page?.name ?? "" }), hint: "An HTML page, at most 256 KiB." })}
${ui.field({ label: "Its machine", id: idFor("pageHost"), control: ui.input({ id: idFor("pageHost"), name: "pageHost", value: page?.host ?? "" }), hint: "Of a run's file on another machine. Empty is this console's own." })}`;
}

/** The two choices the fields follow from, each value a link to its own form. */
function choices(view, { source, layout, entry }) {
  const id = view.query.id;
  const at = (s, l) => `${hrefOf("project-views", { id, ...(entry === null ? {} : { view: entry.id }), form: viewFormKey(s, l) })}#p-wvc-form`;
  const seg = (label, items) => block(label, html`<div class="seg">${items.map(([href, words, on]) => html`<a href="${href}"${on ? html` aria-current="page"` : null}>${words}</a>`)}</div>`);
  return html`${seg("What it shows", PROJECT_VIEW_SOURCE_IDS.map((s) => [at(s, PROJECT_VIEW_SOURCES[s].layouts.includes(layout) ? layout : PROJECT_VIEW_SOURCES[s].layouts[0]), PROJECT_VIEW_SOURCES[s].label, s === source]))}${seg("Its shape", PROJECT_VIEW_LAYOUTS.filter((l) => PROJECT_VIEW_SOURCES[source].layouts.includes(l)).map((l) => [at(source, l), LAYOUT_WORDS[l], l === layout]))}`;
}

/**
 * The form of `source` drawn as `layout`: `entry` the adopted view it changes, or null for a new one. A view changed to another source
 * starts with that source's own fields, and a field both have keeps what it holds.
 */
export function projectViewForm(view, { source, layout, entry = null, slot }) {
  const id = view.query.id;
  const src = PROJECT_VIEW_SOURCES[source];
  const held = entry?.spec ?? null;
  const same = held?.source === source ? held : null;
  const uses = usesOf(source, layout);
  const groups = src.groupBy.map((f) => ({ value: f, label: fieldWords(source, f) }));
  const group = (name, label, value, none = null) => ui.field({ label, id: idFor(name), control: ui.select({ id: idFor(name), name, value: value ?? "", options: [...(none === null ? [] : [{ value: "", label: none }]), ...groups] }) });
  const columns = (same?.columns ?? src.defaults.columns ?? []).map(fieldOf);
  const filters = Object.keys(src.filter).filter((f) => f !== src.needs);
  const set = filters.filter((f) => same?.filter?.[f] !== undefined).length;
  const grouping = uses.includes("groupBy") ? group("groupBy", "Grouped by", same?.groupBy ?? (["board", "counts"].includes(layout) || source === "spend" ? src.defaults.groupBy : ""), ["board", "counts"].includes(layout) || source === "spend" ? null : "Not grouped") : null;
  return html`${choices(view, { source, layout, entry })}<form class="act" data-action="project-view-set" data-slot-to="${slot}" data-lands="${hrefOf("project-views", { id, ...(entry === null ? {} : { view: entry.id }) })}" autocomplete="off">${ui.hiddenFields([["project", id], ["source", source], ["layout", layout], ...(entry === null ? [] : [["view", entry.id], ["digest", entry.digest]])])}<div class="stack">
${ui.field({ label: "Name", id: "wv-title", control: ui.input({ id: "wv-title", name: "title", value: held?.title ?? "", maxlength: PROJECT_VIEW_TEXT_MAX }), hint: `At most ${PROJECT_VIEW_TEXT_MAX} characters. An operator reads it; anyone else reads its id.` })}
${entry === null ? ui.field({ label: "Its id", id: "wv-name", control: ui.input({ id: "wv-name", name: "name", value: "" }), hint: "For its address. Empty makes one from the name: small letters, digits and -." }) : block("Its id", html`<span class="code">${entry.id}</span>`, "It stays: another id is another view.")}
${src.needs === undefined ? null : filterField(source, src.needs, held)}
${uses.includes("page") ? pageFields(same?.page ?? null) : null}
${uses.includes("rows") ? html`${group("rows", "Rows", same?.rows ?? src.groupBy[0])}${group("cols", "Columns", same?.cols ?? src.groupBy[1])}` : null}
${grouping}
${uses.includes("columns") ? block("Columns", checks("columns", Object.entries(src.columns), columns), "A column keeps its place and its own label while it is ticked; a new one comes last.") : null}
${uses.includes("sort") ? ui.field({ label: "Sorted by", id: "wv-sort", control: ui.select({ id: "wv-sort", name: "sort", value: same?.sort ?? src.defaults.sort, options: src.sort.flatMap((f) => [{ value: f, label: `${fieldWords(source, f)}, ascending` }, { value: `-${f}`, label: `${fieldWords(source, f)}, descending` }]) }) }) : null}
${uses.includes("limit") ? ui.field({ label: "At most", id: "wv-limit", control: ui.input({ id: "wv-limit", name: "limit", value: String(same?.limit ?? PROJECT_VIEW_LIMIT_DEFAULT) }), hint: `1 to ${PROJECT_VIEW_LIMIT_MAX} rows. How many more match is said under the view.` }) : null}
${filters.length === 0 ? null : foldHtml("Only some of them", html`<div class="stack">${filters.map((f) => filterField(source, f, held))}</div>`, { open: set > 0, sub: set === 0 ? "every one" : plural(set, "field") })}
<div class="tk__acts">${ui.btn({ type: "submit", kind: ["sm", "primary"], icon: "eye", label: entry === null ? "Preview the view" : "Preview the change" })}${ui.btn({ href: hrefOf("project-views", { id, ...(entry === null ? {} : { view: entry.id }) }), kind: ["sm", "ghost"], label: "Close" })}</div></div></form>`;
}
