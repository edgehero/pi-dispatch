/**
 * Settings a person changes on the page they read them on (issues #1712 and #1710, the WorkResidentEditCalm and WorkAutomationEditCalm
 * cards): a line says a setting's name and value as `setting-lines.mjs`'s does, and a press on it opens its fields under it. One form
 * holds every line, and one bar at its foot has the one Preview.
 *
 * WHAT CHANGED is said by the script (`data-setting` in `script.mjs`) from the fields alone: a line says its new value and what it was,
 * and the bar says each in words, "Turns: 60 to no limit". So there is no second list of names to keep beside the fields. How a value
 * is said ("$4.00" of a box that holds 4.00) stands on its field, `settingSaid`.
 *
 * WITHOUT THE SCRIPT each line still opens, being a `<details>`, and the bar stands there with its Preview: the script takes it away
 * until something changed. Its own rules are `setting-edit-css.mjs`, which a page adds to its own.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { SETTING_UNKNOWN } from "./setting-lines.mjs";

/**
 * How a field's value is said, as attributes of its control: `as` with a % where the value goes ("$%", "% GiB"), `none` for an empty one
 * where its placeholder does not say it, `on` and `off` of a switch, and `hidden` for what is never said back, such as a secret.
 */
export const settingSaid = ({ as = null, none = null, on = null, off = null, hidden = false } = {}) => html`${as === null ? null : html` data-say="${as}"`}${none === null ? null : html` data-say-none="${none}"`}${on === null ? null : html` data-say-on="${on}"`}${off === null ? null : html` data-say-off="${off}"`}${hidden ? html` data-say-never` : null}`;

/** One field of an open line: its label, its control with a unit beside it, what it does in one sentence, and where a refusal is said (`error`, the planner's name of the field). */
export const settingField = ({ label, control, unit = null, hint = null, error = null }) => html`<div class="field"><label class="field"><span class="field__label">${label}</span><span class="ew-u">${control}${unit}</span></label>${hint === null ? null : html`<small class="field__hint">${hint}</small>`}${error === null ? null : html`<p class="field__err" data-field-error="${error}" hidden></p>`}</div>`;

/**
 * `rows` are `{ id, name, value, own, fields, open }`: the first four as in `settingLines`, `id` its own address, and `fields` what a press
 * opens. A row with no `fields` is a line that opens nothing: who changes nothing, or what only the file can change; one with an `href` leads to
 * where it is changed. `done: false` leaves out Done, for a line whose fields have a Preview of their own. `find`, where given, makes it a line
 * the page's chips and its Find a setting look through (`data-line`): the words to find it by beside its name and value, and `here`, whether the
 * file sets it (`own` unless said). `label` names the list.
 */
export function settingEdits(rows, { label = null } = {}) {
  const lines = rows.filter((row) => row !== null && row !== undefined);
  if (lines.length === 0) return null;
  const line = ({ id = null, name, value, own = false, here = own, fields = null, href = null, open = false, done = true, find = null }) => {
    const known = value !== null && value !== undefined;
    const said = known && own ? html`<b data-setting-value>${value}</b>` : html`<small data-setting-value>${known ? value : SETTING_UNKNOWN}</small>`;
    const at = id === null ? null : html` id="${id}"`;
    const li = find === null ? html`<li>` : html`<li data-line="${here ? "here" : "else"}" data-find="${find}">`;
    if (href !== null) return html`${li}<a${at} href="${href}"><span>${name}</span>${said}</a></li>`;
    if (fields === null) return html`${li}<div${at}><span>${name}</span>${said}</div></li>`;
    return html`${li}<details${at} data-setting${open ? html` open` : null}><summary><span data-setting-name>${name}</span>${said}<b data-setting-now hidden></b></summary><div class="set-b">${fields}${done ? html`<button class="btn btn--sm" type="button" data-setting-done hidden>Done</button>` : null}</div></details></li>`;
  };
  return html`<ul class="sets"${label === null ? null : html` aria-label="${label}"`}>${lines.map(line)}</ul>`;
}

/** The attribute of the form that holds the lines and the bar. */
export const SETTING_FORM = html` data-setting-form`;

/**
 * The bar at the foot of the form: how many changes, each in words, then `then`, what else a change does ("It restarts."), Discard and
 * Preview the change. `foot` draws it as the foot of a page (`.nt-foot`), else as `.ew-bar`. The script hides it while nothing changed, and `hidden` starts it so: for a page whose fields do nothing without the script.
 */
export function settingBar({ then = null, foot = false, id = null, disabled = false, hidden = false } = {}) {
  const off = disabled ? html` disabled` : null;
  const words = html`<b data-setting-count>What you change</b>`;
  const list = html`<span data-setting-words>is said here before it is written.</span>${then === null ? null : html`<span data-setting-then hidden> ${then}</span>`}`;
  const discard = html`<button class="btn btn--ghost" type="reset"${off}>Discard</button>`;
  const preview = html`<button class="btn btn--primary" type="submit"${off}>${foot ? null : ui.icon("eye")}Preview the change</button>`;
  const at = id === null ? null : html` id="${id}"`, gone = hidden ? html` hidden` : null;
  if (foot) return html`<div class="nt-foot set-bar"${at} role="status" data-setting-bar${gone}><span class="gt-f">${words} ${list}</span><span>${discard}${preview}</span></div>`;
  return html`<div class="ew-bar set-bar"${at} role="status" data-setting-bar${gone}><span>${words}<small>${list}</small></span>${discard}${preview}</div>`;
}
