/**
 * Settings as lines (issue #1710, the `sets` list of the calm cards): a name, its value and an arrow, since a line opens where it is changed. A value set
 * here is bold; one that comes from elsewhere (the project's, the deployment's, pi-dispatch's own) is grey, and is the value that counts, never
 * the word "default" alone. Its rules are bundle.css's `.sets`; a page that draws it needs none of its own.
 */
import { html } from "../html.mjs";

/** What a line says where its value was not read. */
export const SETTING_UNKNOWN = "not known";

/**
 * `rows` are `{ name, value, own, href }`: `value` a word or markup, null where it was not read; `own` whether it is set here; `href` where it is
 * changed, or null for who changes nothing, whose line is then no link. Null rows are left out, and a list of none is null.
 */
export function settingLines(rows, { label = null } = {}) {
  const lines = rows.filter((row) => row !== null && row !== undefined);
  if (lines.length === 0) return null;
  const line = ({ name, value, own = false, href = null }) => {
    const said = value === null || value === undefined ? html`<small>${SETTING_UNKNOWN}</small>` : own ? html`<b>${value}</b>` : html`<small>${value}</small>`;
    return html`<li>${href === null ? html`<div><span>${name}</span>${said}</div>` : html`<a href="${href}"><span>${name}</span>${said}</a>`}</li>`;
  };
  return html`<ul class="sets"${label === null ? null : html` aria-label="${label}"`}>${lines.map(line)}</ul>`;
}
