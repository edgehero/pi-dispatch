/**
 * Settings > Connections > Subscriptions, the groups of logins (issue #1778): a name for some logins of one provider in an order, which a project or an automation can
 * be held to. Each group with what uses it, its form, and one more. What a change does to the work that names it is its preview's to say (login-group-plans.mjs).
 *
 * WITH ONE LOGIN OF EACH PROVIDER AND NO GROUP THERE IS NO PART. An agent token reads no choice, here as on the rest of the page.
 */
import { LOGIN_GROUP_HOURS_MAX, LOGIN_GROUP_LOGINS_MAX, LOGIN_GROUPS_MAX, ROOM_PROVIDERS } from "@edgehero/pi-dispatch/login-limits";
import { loginGroupDigest, NO_HOURS, ORDER_FIRST, ROOM_FIRST } from "../../login-group-plans.mjs";
import { windowText } from "../../window-words.mjs";
import { planProviderName, titleNamed } from "../../logins-view.mjs";
import { listed } from "../../words.mjs";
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
  which: "Which goes first", order: "The first in this order", room: "The one with the most room",
  roomSays: "Room is what is left of a login's tightest limit, less what you keep back. Only logins that are on one list of next logins are compared. Where one of them does not say, they go in this order.",
  noRoom: "does not say how much of a plan is left before a job starts, so its logins go in this order.",
  hours: "Another one first at some hours",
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

/** Which login goes first: its order, the most room where the provider says how much that is, and other ones at some hours. */
function howFields(m, provider, group, key) {
  const names = idsOf(m, provider), room = ROOM_PROVIDERS.includes(provider), hours = group?.hours ?? [];
  const firsts = [...new Set([...(group?.logins ?? []), ...names])].map((id) => ({ value: id, label: titleNamed(m, provider, id) }));
  const box = (name, i, label, value, more = {}) => ui.field({ label, id: `lgh-${key}-${i}-${name}`, control: ui.input({ id: `lgh-${key}-${i}-${name}`, name: `${name}_${i}`, value, autocomplete: "off", sendsEmpty: true, ...more }) });
  const row = (one, i) => html`<fieldset><legend class="lgn__n">${one === null ? "Add hours" : windowText(one)}</legend><div class="wf-cols wf-cols--even">${box("from", i, "From", one?.from ?? "", { placeholder: "22:00", maxlength: 5 })}${box("to", i, "To", one?.to ?? "", { placeholder: "07:00", maxlength: 5 })}</div><div class="wf-cols wf-cols--even">${box("days", i, "Days, empty is every day", (one?.days ?? []).join(", "), { placeholder: "mon, tue", maxlength: 64 })}${box("tz", i, "Time zone, empty is UTC", one?.tz ?? "", { placeholder: "Europe/Amsterdam", maxlength: 64 })}</div>${ui.field({ label: "Goes first then", id: `lgh-${key}-${i}-first`, control: ui.select({ id: `lgh-${key}-${i}-first`, name: `first_${i}`, sendsEmpty: true, value: one === null ? "" : one.first ?? (one.prefer === "room" ? ROOM_FIRST : ORDER_FIRST), options: [one === null ? { value: "", label: "Not used" } : { value: NO_HOURS, label: "Take these hours away" }, ...firsts, ...(room ? [{ value: ROOM_FIRST, label: W.room }] : []), { value: ORDER_FIRST, label: W.order }] }) })}</fieldset>`;
  const first = room ? ui.field({ label: W.which, id: `lgh-${key}-prefer`, hint: W.roomSays, control: ui.select({ id: `lgh-${key}-prefer`, name: "prefer", value: group?.prefer ?? "order", options: [{ value: "order", label: W.order }, { value: "room", label: W.room }] }) }) : html`<p class="lgn__n">${planProviderName(provider)} ${W.noRoom}</p>`;
  const more = [...hours, ...(hours.length < LOGIN_GROUP_HOURS_MAX ? [null] : [])];
  return html`${first}${opens(W.hours, html`<div class="wf-cardform">${more.map(row)}</div>`, { icon: "clock" })}`;
}
/** How a group chooses, in its own words on the page, or null where it goes by its order alone. */
export function howLine(m, group) {
  const name = (id) => titleNamed(m, group.provider, id), hours = (group.hours ?? []).map((row) => ` From ${windowText(row)}: ${row.first !== undefined ? name(row.first) : row.prefer === "room" ? "the one with the most room" : "in this order"}.`);
  return group.prefer === undefined && hours.length === 0 ? null : `${group.prefer === "room" ? "The one with the most room goes first, where a list of next logins has them" : "They go in this order"}.${hours.join("")}`;
}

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
    const change = opens(ofWhat("Change", `the group ${name}`), ui.actForm({ action: "login-group", hidden: [["op", "change"], ...hidden], label: ofWhat("Preview the change", `of the group ${name}`), icon: "eye", fields: html`${list(m, group.provider, [...group.logins], `group-${at}`)}${howFields(m, group.provider, group, at)}` }));
    const away = users.length > 0 || unread.length > 0 ? null : ui.actForm({ action: "login-group", hidden: [["op", "delete"], ...hidden], label: ofWhat("Delete", `the group ${name}`), kind: ["sm", "ghost"] });
    return html`<article class="lgn" data-slot-here><div class="lgn__h"><b>${name}</b></div><p class="lgn__p">${planProviderName(group.provider)}: ${group.prefer === "room" ? listed(group.logins.map((id) => titleNamed(m, group.provider, id))) : group.logins.map((id) => titleNamed(m, group.provider, id)).join(", then ")}</p>${howLine(m, group) === null ? null : html`<p class="lgn__p">${howLine(m, group)}</p>`}<p class="lgn__u">${who}</p>${act ? html`<div class="tk__acts">${change}${away}</div>` : null}</article>`;
  };
  const free = m.providers.filter((p) => idsOf(m, p.provider).length > 1);
  const make = !act || groups.length >= LOGIN_GROUPS_MAX ? null : free.map((p, i) => opens(free.length === 1 ? "Make a group" : `Make a group of ${p.label} logins`, ui.actForm({
    action: "login-group", hidden: [["op", "new"], ["provider", p.provider]], label: ofWhat("Preview the group", `of ${p.label} logins`), icon: "eye",
    fields: html`${ui.field({ label: "Its name", id: `lgg-name-${i}`, hint: "Lowercase letters, digits, dash and underscore. It can't be changed later", control: ui.input({ id: `lgg-name-${i}`, name: "name", maxlength: 32, autocomplete: "off" }) })}${list(m, p.provider, [], `group-new-${i}`)}${howFields(m, p.provider, null, `new-${i}`)}`,
  }), { icon: "plus" }));
  return wfCard({ title: W.title, help: W.help, sub: groups.length === 0 ? null : plural(groups.length, "group"), body: html`${groups.length === 0 ? html`<p class="wf-sys__l">${W.none}</p>` : html`<div class="lgns">${groups.map(one)}</div>`}${make === null ? null : html`<div class="tk__acts" data-slot-here>${make}</div>`}` });
}
