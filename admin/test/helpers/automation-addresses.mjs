/**
 * Every address the Automations section answered on before #1534 built its first page (issue #1359, its last part), each
 * with the query forms its page took then, and the page it lands on now: the Triggers list and its kinds, a trigger's page
 * by its row and by its old `?index=`, Add a trigger with a recipe, the event checker, Watch and a rule's board, every
 * dispatcher, one in shadow and one workflow, the residents and a resident with a question or a message, the starters and a
 * starter, Spend's Flows map with its view, rule, paths, project and range, and the addresses each had before #1259.
 * `console-addresses.test.mjs` walks each by the console's own rules and `console-server.test.mjs` through the server.
 */
import { TRIGGER_LIST_KINDS } from "../../src/trigger-list.mjs";
import { TRIGGER_RECIPES } from "../../src/trigger-recipes.mjs";

const QUESTION = "c".repeat(64);
const MESSAGE = "ab".repeat(16);
const WORKFLOW = "0f".repeat(16);
const FINDING = "f-2f6a";

/** `[address, the page it lands on]`, the address as a person or a link had it before #1534. */
export const AUTOMATION_ADDRESSES_BEFORE_1534 = Object.freeze([
  // Automation's All, which the Automations list took (#1534), and the Triggers list it replaced, with each kind it filtered by.
  ["/automation", "automation"],
  ["/automation/triggers", "automation"],
  ...TRIGGER_LIST_KINDS.map((kind) => [`/automation/triggers?kind=${kind}`, "automation"]),
  ["/triggers", "automation"],
  ...TRIGGER_LIST_KINDS.map((kind) => [`/triggers?kind=${kind}`, "automation"]),
  // A trigger's page, by its row and, before #1259, by its index; a refused run's link carries becauseRun.
  ["/automation/triggers/3", "trigger"],
  ["/automation/triggers/3?becauseRun=gh-2f6a", "trigger"],
  ["/config/trigger?index=2", "trigger"],
  ["/config/trigger?index=2&becauseRun=gh-2f6a", "trigger"],
  // Add a trigger, with each recipe Setup offers.
  ["/automation/triggers/new", "trigger-add"],
  ...Object.keys(TRIGGER_RECIPES).map((recipe) => [`/automation/triggers/new?recipe=${recipe}`, "trigger-add"]),
  ["/config/trigger-add", "trigger-add"],
  ["/config/trigger-add?becauseRun=gh-2f6a", "trigger-add"],
  ["/automation/triggers/new?becauseRun=gh-2f6a", "trigger-add"],
  ...Object.keys(TRIGGER_RECIPES).map((recipe) => [`/config/trigger-add?recipe=${recipe}`, "trigger-add"]),
  // The event checker.
  ["/automation/check", "trigger-check"],
  ["/triggers/check", "trigger-check"],
  // Watch, one rule's findings, its board and one finding on it.
  ["/automation/watch", "watch"],
  ["/automation/watch?rule=shop-5xx", "watch"],
  ["/watch", "watch"],
  ["/watch?rule=shop-5xx", "watch"],
  ["/automation/watch/board?rule=shop-5xx", "watch-board"],
  [`/automation/watch/board?rule=shop-5xx&finding=${FINDING}`, "watch-board"],
  ["/watch/board?rule=shop-5xx", "watch-board"],
  [`/watch/board?rule=shop-5xx&finding=${FINDING}`, "watch-board"],
  // Every dispatcher (a part of Watch since #1711), one in shadow, and one workflow of a dispatcher in steps.
  ["/automation/dispatchers", "watch"],
  ["/automation/dispatchers?id=infra-dispatch", "dispatchers"],
  [`/automation/dispatchers?id=release-steps&wf=${WORKFLOW}`, "dispatchers"],
  ["/dispatchers", "watch"],
  ["/dispatchers?id=infra-dispatch", "dispatchers"],
  [`/dispatchers?id=release-steps&wf=${WORKFLOW}`, "dispatchers"],
  // The residents, and one with a question drawn whole or a message drawn whole (its Messages tab since #1359).
  ["/automation/residents", "residents"],
  ["/fleet/residents", "residents"],
  ["/automation/residents/triage", "resident"],
  [`/automation/residents/triage?question=${QUESTION}`, "resident"],
  [`/automation/residents/triage?message=${MESSAGE}`, "resident-messages"],
  ["/fleet/resident?name=triage", "resident"],
  [`/fleet/resident?name=triage&question=${QUESTION}`, "resident"],
  [`/fleet/resident?name=triage&message=${MESSAGE}`, "resident-messages"],
  // The starters and one starter.
  ["/automation/starters", "starters"],
  ["/starters", "starters"],
  ["/automation/starters/dev-team", "starter"],
  ["/starters/starter?name=dev-team", "starter"],
  // Spend's Flows map, with each thing its address could say (Automations > Map since #1359; Spend's range is not kept).
  ["/spend/flows", "automation-map"],
  ["/spend/flows?range=30d&project=web&view=list&select=3&paths=full", "automation-map"],
  ["/insights/flows", "automation-map"],
  ["/insights/flows?range=7d&view=map&select=0", "automation-map"],
]);

/**
 * Issue #1711: the panels Automations > Map, Check an event and Watch drew before their calm cards, by the page that drew each, and
 * what took its part there. A viewer's panel of Watch, a rule's board and a dispatcher had one id on three pages, so each page moves its
 * own (`OLD_PAGE_ANCHORS`).
 */
export const OLD_AUTOMATION_PANELS = Object.freeze({
  "automation-map": Object.freeze({ "p-wfm-find": "p-wfmc-look", "p-wfm-not": "p-wfmc-look", "p-wfm-key": "p-wfmc-map", "p-wfm-list": "p-wfmc-map", "p-wfm-map": "p-wfmc-map", "p-wfm-selected": "p-wfmc-map", "p-wfm-viewer": "p-wfmc-map" }),
  "trigger-check": Object.freeze({ "p-wec-form": "p-wecc-form", "p-wec-viewer": "p-wecc-form", "p-wec-result": "p-wecc-then", "p-wec-meet": "p-wecc-then", "p-wec-others": "p-wecc-others", "p-wec-never": "p-wecc-never", "p-wec-checks": "p-wecc-rest", "p-wec-file": "p-wecc-rest" }),
  "watch": Object.freeze({ "p-wwl-findings": "p-wwc-found", "p-wwl-rules": "p-wwc-rules", "p-wwl-sources": "p-wwc-rules", "p-wwl-count": "p-wwc-disp", "p-wwl-each": "p-wwc-disp", "p-wwl-today": "p-wwc-rest", "p-wwl-meet": "p-wwc-rest" }),
});
