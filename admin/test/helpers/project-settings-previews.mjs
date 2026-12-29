/**
 * What the forms of a project's Settings preview (issue #1363), over the real planners: a health target's limit, one taken away, its
 * members with the lines of the projects file, and its name. Apart from the page's states, which a test of the page draws without
 * the console's whole action world.
 */
import { fileFormValueDigest } from "../../src/file-form-fields.mjs";
import { createFileFormActions } from "../../src/file-forms.mjs";
import { healthFormValues } from "../../src/health-forms.mjs";
import { readFileSync } from "node:fs";
import { HEALTH_TARGETS, projectSettingsPage, triggersWith } from "./project-settings-goldens.mjs";

/** The form of `target` as the page sends it, with what a person changed. */
function healthBody(path, target, over) {
  const file = JSON.parse(readFileSync(path, "utf8"));
  const source = file.watchSources["billing-health"];
  const rule = file.triggers.find((t) => t.on.id === "billing-off");
  return { ...healthFormValues({ sourceId: "billing-health", source, target, rule }), sourceDigest: fileFormValueDigest(source), ruleDigest: fileFormValueDigest(rule), ...over };
}

const editable = (page) => projectSettingsPage({ page, change: (p) => { p.editRefusal = null; } });
/** Each state, given the goldens' own world and slot (panel-goldens.mjs). */
const DRAW = Object.freeze({
  "project-settings-health-preview.operator": async ({ actionWorld, answerHtml, openSlotAfter }) => {
    const path = triggersWith();
    const answer = await actionWorld({ fileForms: createFileFormActions({ paths: { triggersPath: path } }) }).preview("health-set", healthBody(path, "open-bugs", { limit: "5", every: "15" }));
    return openSlotAfter(await editable("project-health"), "p-wpsc-health", { inner: answerHtml(answer, 200, "a target's limit") });
  },
  "project-settings-health-remove-preview.operator": async ({ actionWorld, answerHtml, openSlotAfter }) => {
    const path = triggersWith();
    const answer = await actionWorld({ fileForms: createFileFormActions({ paths: { triggersPath: path } }) }).preview("health-set", healthBody(path, "triage", { remove: "yes" }));
    return openSlotAfter(await editable("project-health"), "p-wpsc-health", { inner: answerHtml(answer, 200, "a target taken away") });
  },
  // The last target of its source, whose rule goes with it: an automation that repairs its issue is left with nothing to repair.
  "project-settings-health-last-preview.operator": async ({ actionWorld, answerHtml, openSlotAfter }) => {
    const path = triggersWith({ "billing-health": HEALTH_TARGETS.slice(0, 1) });
    const answer = await actionWorld({ fileForms: createFileFormActions({ paths: { triggersPath: path } }) }).preview("health-set", healthBody(path, "main-green", { remove: "yes" }));
    return openSlotAfter(await editable("project-health"), "p-wpsc-health", { inner: answerHtml(answer, 200, "the last target taken away") });
  },
  "project-settings-members-preview.operator": async ({ followUpWorld, entry, answerHtml, openSlotAfter }) => {
    const answer = await followUpWorld(entry, [{ id: "billing", name: "billing", members: ["github:acme/billing"] }]).preview("project-edit", { id: "billing", members: "github:acme/billing\ngithub:acme/billing-docs" });
    return openSlotAfter(await editable("project-repositories"), "p-wpsc-repos", { inner: answerHtml(answer, 200, "a member added") });
  },
  "project-settings-name-preview.operator": async ({ followUpWorld, entry, answerHtml, openSlotAfter }) => {
    const answer = await followUpWorld(entry, [{ id: "billing", name: "billing", members: ["github:acme/billing"] }]).preview("project-edit", { id: "billing", name: "Billing and invoices" });
    return openSlotAfter(await editable("project-repositories"), "p-wpsc-repos", { inner: answerHtml(answer, 200, "the name people read") });
  },
});
export const PROJECT_SETTINGS_CONFIRM_STATES = Object.freeze(Object.keys(DRAW));
export const PROJECT_SETTINGS_CONFIRM = (world) => Object.fromEntries(Object.entries(DRAW).map(([name, draw]) => [name, () => draw(world)]));
