/**
 * The forms that change a machine's logins from Connections (issue #1605, the WorkLogins card): add one, change what people read of it,
 * and the ordered list a job may go on with. Each posts the action of login-actions.mjs, which the login's own machine plans: what it
 * writes, what it refuses and why are that machine's words. Nothing typed here is kept in an address.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";

/** A button that opens its own form under it, one control (bundle.css `.wl-open`). */
export const opens = (label, body, { kind = "btn btn--sm", icon = null } = {}) => html`<details class="wl-open"><summary class="${kind}">${icon === null ? null : ui.icon(icon, { size: "sm" })}${label}</summary>${body}</details>`;

const NAME_MAX = 60;
const PLAN_MAX = 40;
export const nameField = (id, value = null) => ui.field({ label: "Its name", id, hint: "What you call it, or leave it empty for its id", control: ui.input({ id, name: "name", value, maxlength: NAME_MAX, autocomplete: "off" }) });
export const planField = (id, value = null) => ui.field({ label: "Plan", id, hint: "Your own word for it, or leave it empty. It chooses nothing", control: ui.input({ id, name: "plan", value, maxlength: PLAN_MAX, autocomplete: "off" }) });

/** Edit on a login's card. With the names unread there is no form: it would take away the ones nobody could show. */
export function editLoginForm({ login, index, unread }) {
  const body = unread
    ? html`<p class="lgn__n">Its name and plan could not be read just now. Reload to change them.</p>`
    : ui.actForm({ action: "host-auth-edit", hidden: [["host", login.host], ["connection", login.id]], label: "Preview the change", fields: html`<div class="lgn-f">${nameField(`lgn-name-${index}`, login.name ?? "")}${planField(`lgn-plan-${index}`, login.plan ?? "")}</div>` });
  return opens("Edit", body);
}

export const addLoginForm = () => null;
