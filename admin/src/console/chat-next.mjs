/**
 * Issue #1364 (REQ-FLEET-CHAT): what the Assistant offers to click: the questions under "Try", and the buttons and links of an
 * answer. Pure, for the page, the bundle and the tests alike.
 *
 * NOTHING HERE IS THE MODEL'S. A "Try" is one of the console's own fixed questions, picked by the page the person is on, so it
 * costs nothing to show. A button is a link to a page of this console, and its words and its address are what one of the
 * console's tools answered with: an address the console wrote (`page`), held here to the addresses it has. The answer's own
 * text only says which of the items its tools read it is about; no word and no address of it is ever drawn as a button, since a
 * text from outside may have written it.
 */

import { hrefOf, matchPagePath, PAGE_PATHS } from "./addresses.mjs";

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** The most questions under "Try", and the most buttons under an answer. */
export const CHAT_TRY_MAX = 3;
export const CHAT_NEXT_MAX = 3;

/** The questions a page offers, by the page's name; `CHAT_TRY_ANY` on every other page and on the Assistant's own. */
export const CHAT_TRY_ANY = Object.freeze(["What waits on me?", "What did pi finish this week?", "What did today cost?"]);
const ITS_RUN = Object.freeze(["What did this run do?", "Why did it end this way?", "What did it cost?"]);
const ITS_AUTOMATION = Object.freeze(["When does this start next?", "What did its last runs do?", "What does it cost a day?"]);
const ALWAYS_ON = Object.freeze(["Is this running well?", "What did it do today?", "Why did it stop last?"]);
const ITS_PROJECT = Object.freeze(["How is this project doing?", "What waits on me here?", "What did it cost this month?"]);
const ITS_ROADMAP = Object.freeze(["What comes next on this roadmap?", "What is stuck, and on what?", "What changed this week?"]);
const MONEY = Object.freeze(["What did today cost?", "Which automation costs the most?", "Will we stay under this month's limit?"]);
const MACHINES = Object.freeze(["Is every machine well?", "What waits for a free slot?", "Is anything paused?"]);
const ITS_MACHINE = Object.freeze(["What keeps this machine from work?", "What runs here now?", "What waits for room here?"]);
const AUTOMATIONS = Object.freeze(["Which automations are off?", "What starts tonight?", "Which one fails most?"]);
export const CHAT_TRY = Object.freeze({
  parked: Object.freeze(["What should I answer first?", "What does each of these block?", "What waits longest?"]),
  tasks: Object.freeze(["What is pi working on now?", "Which tasks are stuck, and why?", "What can be merged?"]),
  task: Object.freeze(["Where does this task stand?", "What does it wait for?", "What did it cost so far?"]),
  runs: Object.freeze(["Which runs failed today, and why?", "What runs now?", "Which run cost the most?"]),
  outcomes: Object.freeze(["What was merged this week?", "What did a merged change cost?", "What waits for a merge?"]),
  run: ITS_RUN,
  artifact: ITS_RUN,
  automation: AUTOMATIONS,
  "automation-map": AUTOMATIONS,
  trigger: ITS_AUTOMATION,
  "trigger-tasks": ITS_AUTOMATION,
  "trigger-edit": ITS_AUTOMATION,
  "trigger-merging": ITS_AUTOMATION,
  "trigger-history": ITS_AUTOMATION,
  residents: Object.freeze(["Is anything here down?", "Which of these cost the most today?", "Why did one stop?"]),
  resident: ALWAYS_ON,
  "resident-messages": ALWAYS_ON,
  "resident-history": ALWAYS_ON,
  "resident-edit": ALWAYS_ON,
  projects: Object.freeze(["Which project needs me?", "Which project is over its share?", "What is in line for each?"]),
  "projects-timeline": ITS_ROADMAP,
  "projects-lists": ITS_ROADMAP,
  "project-home": ITS_PROJECT,
  "project-runs": ITS_PROJECT,
  "project-knowledge": ITS_PROJECT,
  "project-progress": ITS_PROJECT,
  "project-main": ITS_PROJECT,
  "project-views": ITS_PROJECT,
  "project-roadmap": ITS_ROADMAP,
  "project-roadmap-update": ITS_ROADMAP,
  "project-roadmap-item": Object.freeze(["Where does this item stand?", "What does it wait for?", "What did it cost so far?"]),
  council: Object.freeze(["What did this council decide?", "How often do I agree with it?", "What does it cost?"]),
  insights: MONEY,
  "insights-budget-split": MONEY,
  "insights-capacity": MONEY,
  "insights-breakdown": MONEY,
  models: Object.freeze(["Which model delivers best?", "Which model costs the most?", "Which models can be used here?"]),
  "models-all": Object.freeze(["Which model delivers best?", "Which model costs the most?", "What waits on a model?"]),
  "model-pool": Object.freeze(["Which model delivers best?", "Which models can be used here?", "What waits on a model?"]),
  "models-edit": Object.freeze(["Which models can be used here?", "Which model delivers best?", "What waits on a model?"]),
  system: MACHINES,
  fleet: MACHINES,
  host: ITS_MACHINE,
  "host-disk": ITS_MACHINE,
  "host-settings": ITS_MACHINE,
  "host-retire": Object.freeze(["What is still bound to this machine?", "What happens to its jobs?", "What runs here now?"]),
  "host-add": MACHINES,
  upgrade: Object.freeze(["Is an upgrade going on?", "Which release does each machine run?", "What runs now?"]),
  jobs: Object.freeze(["What is running now?", "What waits, and for what?", "Why did a job fail?"]),
  // Issue #1416: counts, which are all the Assistant is given here. No host is an agent's to read.
  network: Object.freeze(["How many requests were refused this week?", "How many hosts are worth a look?", "Is every machine well?"]),
  venues: MACHINES,
});

/** The name of the page an address of this console opens, or null: a path the console has, with no other host in it. */
export function pageNameOf(address) {
  if (typeof address !== "string" || address.length > 600 || !/^\/(?![/\\])[^\s\\]*$/.test(address)) return null;
  const path = address.split(/[?#]/)[0];
  for (const [name, own] of Object.entries(PAGE_PATHS)) if (own === path && !own.includes("/:")) return name;
  return matchPagePath(path)?.name ?? null;
}

/** The questions to try on the page at `address` (none for the Assistant's own page): the console's words, at most three. */
export function triesFor(address = null) {
  const name = pageNameOf(address);
  return [...(name !== null && Object.hasOwn(CHAT_TRY, name) ? CHAT_TRY[name] : CHAT_TRY_ANY)].slice(0, CHAT_TRY_MAX);
}

/** The page each read is about, `[name, words]`: a tool's row opens it. A read of no one page (a status, the docs) has none. */
export const CHAT_TOOL_PAGES = Object.freeze({
  dispatch_waiting: Object.freeze(["system", "System"]),
  dispatch_work: Object.freeze(["tasks", "Tasks"]),
  dispatch_parked: Object.freeze(["parked", "Needs you"]),
  dispatch_runs: Object.freeze(["runs", "Runs"]),
  dispatch_residents: Object.freeze(["residents", "Always on"]),
  dispatch_projects: Object.freeze(["projects", "Projects"]),
  dispatch_automation: Object.freeze(["automation", "Automations"]),
  dispatch_spend: Object.freeze(["insights", "Spend"]),
  dispatch_fleet: Object.freeze(["fleet", "Fleet"]),
  dispatch_roadmap: Object.freeze(["projects-timeline", "Roadmaps"]),
  dispatch_starters: Object.freeze(["starters", "Starters"]),
  dispatch_models: Object.freeze(["models", "Models"]),
});

/** The link of a read's row, `{ label, href }`, or null. */
export function toolPageLink(name) {
  if (!Object.hasOwn(CHAT_TOOL_PAGES, name)) return null;
  const [page, label] = CHAT_TOOL_PAGES[name];
  return { label, href: hrefOf(page) };
}

/** `github:acme/api#131` or `acme/api#131` as every list of the console says it: `api#131`. */
const shortItem = (item) => /^(?:[a-z]+:)?(?:[A-Za-z0-9_.-]+\/)*([A-Za-z0-9_.-]{1,100}[#!][0-9]{1,12})$/.exec(typeof item === "string" ? item : "")?.[1] ?? null;
const nameOf = (v) => (typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$/.test(v) ? v : null);

/** Whether `text` says `name` as a word of its own: `api#13` is not said by `api#131`, nor `web` by `web-app`. */
function says(text, name) {
  for (let at = text.indexOf(name); at !== -1; at = text.indexOf(name, at + 1)) {
    if (!/[A-Za-z0-9_#!-]/.test(text[at - 1] ?? " ") && !/^(?:[A-Za-z0-9_-]|[.:/#!][A-Za-z0-9])/.test(text.slice(at + name.length))) return true;
  }
  return false;
}

/** An open question or approval of `dispatch_parked` as a button: `{ says, label, href, primary }`, or null. */
function parkedLink(item) {
  if (!isObject(item)) return null;
  const short = shortItem(item.item);
  const names = [short, nameOf(item.run), nameOf(item.resident)].filter((n) => n !== null);
  if (names.length === 0 || !["run", "resident"].includes(pageNameOf(item.page))) return null;
  // Issue #1571: a change to a protected file is read and approved on its own page alone, so its button only opens it.
  const verb = item.needs === "change" ? "Open" : item.kind === "approval" ? "Decide" : "Answer";
  return { says: names, label: `${verb} ${names[0]}`, href: item.page, primary: true };
}

/** Issue #1573: the decisions a project's goal waits for, as `Open <project>'s decisions`. A person takes one on the roadmap; no answer of the chat's does. */
function decisionLink(row) {
  const project = isObject(row) && (row.unread === true || row.open > 0) ? nameOf(row.project) : null;
  return project === null ? null : { says: [project], label: `Open ${project}'s decisions`, href: `${hrefOf("project-roadmap", { id: project })}#p-wrm-decisions`, primary: true };
}

/** What a read lists besides, as `Open <name>`: each row's own name, and the address its answer gives or the page of that kind. */
function openLinks(name, out) {
  const rows = (key) => (Array.isArray(out[key]) ? out[key] : []).filter(isObject);
  const link = (label, page, address) => (label === null || pageNameOf(address) !== page ? null : { says: [label], label: `Open ${label}`, href: address, primary: false });
  if (name === "dispatch_projects") return rows("projects").map((p) => link(nameOf(p.id), "project-home", p.page));
  if (name === "dispatch_residents") return rows("residents").map((r) => link(nameOf(r.name), "resident", hrefOf("resident", { name: r.name })));
  if (name === "dispatch_fleet") return (Array.isArray(out.hosts?.hosts) ? out.hosts.hosts : []).filter(isObject).map((h) => link(nameOf(h.name), "host", hrefOf("host", { name: h.name })));
  if (name === "dispatch_runs") return (nameOf(out.jobId) !== null ? [out] : rows("runs")).map((r) => link(nameOf(r.jobId), "run", hrefOf("run", { id: r.jobId })));
  return [];
}

/**
 * The buttons under a finished answer: `[{ label, href, primary }]`, at most three, the questions and approvals to answer first.
 * Only an item the answer names, and only one its own tools read. `parts` is the message's kept parts, as `partView` reads them.
 */
export function answerLinks(message) {
  const parts = Array.isArray(message?.parts) ? message.parts.filter(isObject) : [];
  if (message?.role === "user") return [];
  const text = parts.filter((p) => p.type === "text" && typeof p.text === "string").map((p) => p.text).join("\n");
  if (text === "") return [];
  const found = [];
  for (const part of parts) {
    const name = part.type === "dynamic-tool" ? part.toolName : typeof part.type === "string" && part.type.startsWith("tool-") ? part.type.slice(5) : "";
    if (part.state !== "output-available" || !isObject(part.output) || typeof name !== "string") continue;
    // An answer that holds text from outside comes wrapped, with its note (`chat-service.mjs`): its ids and addresses are the console's still.
    const out = part.output.outside === true && isObject(part.output.data) ? part.output.data : part.output;
    if (name === "dispatch_parked") found.push(...(Array.isArray(out.items) ? out.items : []).map(parkedLink), ...(Array.isArray(out.goalDecisions?.rows) ? out.goalDecisions.rows : []).map(decisionLink));
    else found.push(...openLinks(name, out));
  }
  const links = found.filter((l) => l !== null && l.says.some((n) => says(text, n)));
  const once = links.filter((l, i) => links.findIndex((o) => o.href === l.href) === i);
  return [...once.filter((l) => l.primary), ...once.filter((l) => !l.primary)].slice(0, CHAT_NEXT_MAX).map(({ label, href, primary }) => ({ label, href, primary }));
}
