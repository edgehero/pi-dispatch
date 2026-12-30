/**
 * Settings > Connections > Subscriptions, the groups of logins (issue #1778): a name for some logins of one provider in an order, which a project or an automation can
 * be held to. Each group with what uses it, its form, and one more. What a change does to the work that names it is its preview's to say (login-group-plans.mjs).
 *
 * WITH ONE LOGIN OF EACH PROVIDER AND NO GROUP THERE IS NO PART. An agent token reads no choice, here as on the rest of the page.
 */
import { LOGIN_GROUP_LOGINS_MAX, LOGIN_GROUPS_MAX } from "@edgehero/pi-dispatch/login-limits";
import { loginGroupDigest } from "../../login-group-plans.mjs";
import { planProviderName, titleNamed } from "../../logins-view.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { wfCard } from "./automation-page.mjs";
import { canAct, plural } from "./common.mjs";
import { ofWhat, opens } from "./login-forms.mjs";
import { choiceLink, loginsOf } from "./logins.mjs";

export const LOGIN_GROUP_WORDS = Object.freeze({
  title: "Groups of logins",
  help: Object.freeze({ what: "A group", body: "A name for some logins of one provider, in the order their plans are used. A project or an automation that chooses it runs on those and no other. It opens no login by itself: a job goes on with the next one only where its machine's own list of next logins has both.", docs: "docs/subscription-auth.md#only-this-login" }),
  unread: "The groups could not be read just now, so none can be made or changed here. Reload the page.",
  none: "No group yet. Make one where some work may use two logins and no third.",
});
const W = LOGIN_GROUP_WORDS;

const idsOf = (m, provider) => [...new Set((m.providers.find((p) => p.provider === provider)?.logins ?? []).map((login) => login.id))];
/** The logins in the group's order, then the others, each with its tick and Move up: what is ticked is sent as it stands (`data-in-list`). */
function rowsOf(m, provider, on) {
  const order = [...on, ...idsOf(m, provider).filter((id) => !on.includes(id))];
  return order.map((id, i) => {
    const name = titleNamed(m, provider, id), known = idsOf(m, provider).includes(id);
    return html`<li><span class="lgw__n">${i + 1}</span><span><label class="wf-check"><input type="checkbox" name="logins" data-in-list="logins" value="${id}"${on.includes(id) ? html` checked` : null}> ${name}</label>${known ? name === id ? null : html`<small>${id}</small>` : html`<small>${m.partial ? "could not be read" : "no machine has it"}</small>`}</span><button type="button" class="btn btn--ghost btn--sm" data-order-move="up">Move up<span class="sr"> ${name}</span></button></li>`;
  });
}
const list = (m, provider, on, key) => html`${idsOf(m, provider).length > LOGIN_GROUP_LOGINS_MAX ? html`<p class="lgn__n">Tick at most ${LOGIN_GROUP_LOGINS_MAX}.</p>` : null}<ol class="lgo" data-order="${key}">${rowsOf(m, provider, on)}</ol>`;

/** Whether this page has the part at all, for the line that leads to it. */
export const groupsShown = (m) => !m.agent && !m.unread && (Object.keys(m.groups).length > 0 || m.providers.some((p) => idsOf(m, p.provider).length > 1));

export function loginGroups(view) {
  const m = loginsOf(view);
  if (!groupsShown(m)) return html``;
  if (m.groupsUnread) return wfCard({ title: W.title, help: W.help, body: html`<p class="wf-sys__l">${W.unread}</p>` });
  const act = canAct(view), groups = Object.entries(m.groups), unread = m.unreadFiles.filter((file) => file !== "always-on automations");
  const one = ([name, group], at) => {
    const users = m.choices.filter((c) => c.group === name), hidden = [["name", name], ["expected", loginGroupDigest(group)]];
    const who = users.length === 0 ? (unread.length > 0 ? "What uses it could not be read whole." : "Nothing uses it yet.") : html`Used by ${users.map((c, i) => html`${i === 0 ? null : i === users.length - 1 ? " and " : ", "}${choiceLink(c)}`)}.`;
    const change = opens(ofWhat("Change", `the group ${name}`), ui.actForm({ action: "login-group", hidden: [["op", "change"], ...hidden], label: ofWhat("Preview the change", `of the group ${name}`), icon: "eye", fields: list(m, group.provider, [...group.logins], `group-${at}`) }));
    const away = users.length > 0 || unread.length > 0 ? null : ui.actForm({ action: "login-group", hidden: [["op", "delete"], ...hidden], label: ofWhat("Delete", `the group ${name}`), kind: ["sm", "ghost"] });
    return html`<article class="lgn" data-slot-here><div class="lgn__h"><b>${name}</b></div><p class="lgn__p">${planProviderName(group.provider)}: ${group.logins.map((id) => titleNamed(m, group.provider, id)).join(", then ")}</p><p class="lgn__u">${who}</p>${act ? html`<div class="tk__acts">${change}${away}</div>` : null}</article>`;
  };
  const free = m.providers.filter((p) => idsOf(m, p.provider).length > 1);
  const make = !act || groups.length >= LOGIN_GROUPS_MAX ? null : free.map((p, i) => opens(free.length === 1 ? "Make a group" : `Make a group of ${p.label} logins`, ui.actForm({
    action: "login-group", hidden: [["op", "new"], ["provider", p.provider]], label: ofWhat("Preview the group", `of ${p.label} logins`), icon: "eye",
    fields: html`${ui.field({ label: "Its name", id: `lgg-name-${i}`, hint: "Lowercase letters, digits, dash and underscore. It can't be changed later", control: ui.input({ id: `lgg-name-${i}`, name: "name", maxlength: 32, autocomplete: "off" }) })}${list(m, p.provider, [], `group-new-${i}`)}`,
  }), { icon: "plus" }));
  return wfCard({ title: W.title, help: W.help, sub: groups.length === 0 ? null : plural(groups.length, "group"), body: html`${groups.length === 0 ? html`<p class="wf-sys__l">${W.none}</p>` : html`<div class="lgns">${groups.map(one)}</div>`}${make === null ? null : html`<div class="tk__acts" data-slot-here>${make}</div>`}` });
}
