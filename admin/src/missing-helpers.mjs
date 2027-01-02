/** The words of a helper a run went without (issue #1847), for the run's page and for the preview of a start. */
import { recordedMissingHelpers } from "@edgehero/pi-dispatch/optional-helpers";

const WHY = Object.freeze({ full: "its plan was full", reserve: "its plan was at its reserve", "signed-out": "it was signed out", credit: "the run was on its plan's credit, which pays for no helper", ended: "its sign-in ended during the run" });
const WHY_NOW = Object.freeze({ full: "its plan is full", reserve: "its plan is at its reserve", "signed-out": "it is signed out", credit: "the run would be on its plan's credit, which pays for no helper" });

/** `[{ model, why, at }]` of a run record in words, `at` the time a sign-in ended or null. Empty where the run had every helper, or its record is from before. */
export const missingHelpersOf = (record) => (recordedMissingHelpers(record?.helpersMissing) ?? []).map(({ model, why, at = null }) => ({ model, why: WHY[why], at }));

/** What a start now would go without, for the preview: "without openai/gpt-5.5, since its plan is full". Nothing where it has every helper. */
export const withoutText = (omitted) => (omitted ?? []).filter(({ why }) => Object.hasOwn(WHY_NOW, why)).map(({ model, why }) => `without ${model}, since ${WHY_NOW[why]}`).join(", and ");
