/**
 * Connections' included credit (issue #1606, the WorkPlanCredit card): one amount for each login that has one, what a person can change of
 * it, and what pi-dispatch cannot see. The lines and bars are plan-credit-parts.mjs'; each form posts an action of login-actions.mjs or the
 * sealed secret form that Secrets uses, so the login's own machine plans, refuses and writes every change.
 *
 * NOTHING IS FILLED IN that a person must read off the provider's page: no amount, no renewal and no day has a default, and a day is asked
 * again at each change, since the day the page shows is the only one that is right. The key's slot is an operator's to read and its value
 * nobody's; the published status holds neither.
 */
import { CREDIT_PROVIDERS, creditKeyNameOf } from "@edgehero/pi-dispatch/plan-credit";
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { unsaidWords } from "../../login-reach.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { wfCard } from "./automation-page.mjs";
import { canAct, deploymentUnread, hostSecretForm } from "./common.mjs";
import { choiceOf, loginMachines, machinesLeftOut, ofWhat, opens } from "./login-forms.mjs";
import { loginName, loginsOf } from "./logins.mjs";
import { creditEdge, creditLine, creditRenews, creditShut, spentText } from "./plan-credit-parts.mjs";

export const PLAN_CREDIT_WORDS = Object.freeze({
  title: "One amount for each login",
  sub: "the credit that comes with a plan, spent only while the plan is full",
  none: "Not set up: with its plan full, a job spends no credit.",
  help: Object.freeze({ what: "The included credit", body: "Some Claude and ChatGPT plans come with API credit for each billing cycle. Work can go on with it while the plan is full, up to the amount you write down and never past it.", docs: "docs/subscription-auth.md#the-credit-that-comes-with-a-plan" }),
  confirm: "Auto-reload is off at the provider, and no credits were bought for this key",
  cantTitle: "What pi-dispatch can't see",
});
const W = PLAN_CREDIT_WORDS;
const PAGES = Object.freeze({ anthropic: ["https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers", "Anthropic's page"], openai: ["https://help.openai.com/en/articles/20001626", "OpenAI's page"] });
const pageOf = (provider) => ui.outLink({ href: PAGES[provider][0], label: PAGES[provider][1] });
const RENEWS = Object.freeze([{ value: "", label: "Choose one" }, { value: "monthly", label: "Every month" }, { value: "yearly", label: "Every year" }]);

/** The fields of a credit. `credit` is the one that is there; its amount and renewal are shown, its day is asked again. */
function creditFields(key, credit, pages) {
  return html`<div class="lgn-f">${ui.field({ label: "Dollars each time", id: `${key}-usd`, hint: html`What the plan gives for one cycle. ${pages}`, control: ui.input({ id: `${key}-usd`, name: "usd", value: credit === null ? null : formatMicros(credit.amount), maxlength: 14, autocomplete: "off", required: true }) })}${ui.field({ label: "Renews", id: `${key}-renews`, hint: "Some yearly plans give a year at once", control: ui.select({ id: `${key}-renews`, name: "renews", options: RENEWS, value: credit?.renews ?? "", required: true }) })}${ui.field({ label: "Next on", id: `${key}-next`, hint: "The day the provider's page shows. A day earlier only where your clock is ahead of UTC", control: ui.input({ id: `${key}-next`, name: "nextBilling", type: "date", required: true }) })}${credit !== null ? null : ui.field({ label: "Spent of it already", id: `${key}-spent`, hint: "What the page shows for this cycle. Left empty, nothing was", control: ui.input({ id: `${key}-spent`, name: "spent", maxlength: 14, autocomplete: "off" }) })}</div>${credit === null ? null : html`<p class="lgn__n">What was counted of it stays. To change that, use Set the count.</p>`}<p class="wf-sys__l">Used by</p>${choiceOf("usedBy", "Used by", [["every", "Every automation"], ["marked", "Automations I mark"]], credit?.usedBy ?? "every")}<p class="lgn__n">Every automation: each run on this login with a dollar limit of its own. One can turn it off for itself.</p><label class="wf-check lgn-c"><input type="checkbox" name="confirmed"> ${W.confirm}</label>`;
}

const hiddenOf = (login) => [["host", login.host], ["connection", login.id]];

/** Add a credit: for which login, then its fields. Several are one form, whose picked login alone is sent. */
function addForm(view, m, machines) {
  const free = m.logins.filter((l) => CREDIT_PROVIDERS.includes(l.provider) && l.credit === null && l.creditUnsaid === null && l.host !== null && machines.can.includes(l.host));
  if (free.length === 0) return machines.older.length === 0 || !m.logins.some((l) => CREDIT_PROVIDERS.includes(l.provider) && l.credit === null) ? null : opens("Add a credit", html`<div>${machinesLeftOut(view, { ...machines, cannot: [] })}</div>`, { icon: "plus" });
  const pages = [...new Set(free.map((l) => l.provider))].map((p, i) => html`${i === 0 ? null : " "}${pageOf(p)}`);
  const pick = free.length === 1
    ? html`<p class="wf-sys__l">For ${loginName(free[0])}, kept on ${free[0].host}.</p><input type="hidden" name="host" value="${free[0].host}"><input type="hidden" name="connection" value="${free[0].id}">`
    : html`<p class="wf-sys__l">For which login</p>${choiceOf("crd-login", "For which login", free.map((l) => [l.key, l.title]), free[0].key, { sent: false })}${free.map((l, i) => html`<div data-with="${l.key}" data-shown-with="${l.key}"${i === 0 ? null : html` hidden`}><p class="lgn__n">${l.plan ?? l.label}, kept on ${l.host}</p><input type="hidden" name="host" value="${l.host}"><input type="hidden" name="connection" value="${l.id}"></div>`)}`;
  return opens("Add a credit", html`<div class="lgn-new" data-slot-here>${ui.actForm({ action: "host-auth-credit", label: "Preview the credit", icon: "eye", fields: html`${pick}${creditFields("crd-add", null, pages)}` })}<p class="lgn__n">Its key is the next step, under the login here: nothing is spent before the key is in.</p></div>`, { icon: "plus" });
}

/** What a person can change of one login's credit, each opening in place under its row. */
function changes(view, login, index) {
  const { credit } = login, slot = creditKeyNameOf(login.id), key = `crd-${index}`;
  const count = ui.actForm({ action: "host-auth-credit-count", hidden: hiddenOf(login), label: ofWhat("Preview the count", `of ${login.title}`), icon: "eye", fields: html`<div class="lgn-f">${ui.field({ label: "Spent this cycle", id: `${key}-count`, hint: credit.spent === null ? "What the provider's page shows for this cycle" : `What the provider's page shows for this cycle. We counted ${spentText(credit.spent)}`, control: ui.input({ id: `${key}-count`, name: "spent", maxlength: 14, autocomplete: "off", required: true }) })}</div><p class="lgn__n">In the first two days of a cycle the page may still show the last one: enter 0 until it has renewed there. What was counted of the last cycle stays beside it until then.</p>` });
  const store = html`<div><p class="lgn__n">A key of the organization this credit arrives in, sealed to ${login.host} and shown to nobody. It goes in <span class="code">${slot}</span>, the slot a login gets by itself. Where its credit names another slot, store it on ${login.host}.</p>${hostSecretForm(view, { id: `${key}-key`, key: slot, host: login.host, set: credit.key !== "missing", of: `in the slot of ${login.title}` })}</div>`;
  const why = creditShut(credit), open = why === "key-missing" || why === "key-refused" || why === "key-shared" ? "key" : ["count-unknown", "provider-closed"].includes(why) ? "count" : null;
  const parts = { count: opens("Set the count", count), key: opens(credit.key !== "missing" ? "Store another key" : "Store its key", store), change: opens("Change", ui.actForm({ action: "host-auth-credit", hidden: hiddenOf(login), label: ofWhat("Preview the change", `of ${login.title}'s credit`), icon: "eye", fields: creditFields(key, credit, pageOf(login.provider)) })) };
  // What mends it stands first.
  const order = open === null ? ["change", "count", "key"] : [open, ...["change", "count", "key"].filter((k) => k !== open)];
  return html`<div class="tk__acts">${order.map((k) => parts[k])}${ui.actForm({ action: "host-auth-credit-stop", hidden: hiddenOf(login), label: ofWhat("Stop using it", `for ${login.title}`), kind: ["sm", "ghost"] })}</div>`;
}

const KEY_WORDS = Object.freeze({ ok: "stored on", missing: "not stored on", shared: "the same as another variable on" });

export function creditForEach(view) {
  const m = loginsOf(view);
  if (m.agent || m.unread) return null;
  const operator = view?.role === "operator", rows = m.logins.filter((l) => l.credit !== null);
  const machines = loginMachines(view), act = canAct(view) && !deploymentUnread(view);
  const add = act ? addForm(view, m, machines) : null;
  // A machine that is away, or that does not say, may have one: said, and never drawn as none.
  const could = m.logins.filter((l) => CREDIT_PROVIDERS.includes(l.provider)), unsaid = could.filter((l) => l.creditUnsaid !== null);
  const notKnown = unsaid.map((l) => html`<p class="wf-sys__l">Whether ${loginName(l)} has one is not known: ${unsaidWords({ host: l.host, unsaid: l.creditUnsaid })}.</p>`);
  if (rows.length === 0) return add === null && !unsaid.some((l) => l.creditUnsaid === "away") ? null : wfCard({ title: W.title, help: W.help, sub: null, end: add, body: html`${unsaid.length === could.length ? null : html`<p class="wf-sys__l">${W.none}</p>`}${notKnown}` });
  // A file that is not there holds no automation (issue #1741): only one that could not be read leaves this unknown.
  const file = view.data?.snapshot?.triggers;
  const says = (word) => (file?.missing === true ? [] : file?.triggers ?? null)?.filter((row) => row?.planCredit === word).length ?? null, marked = says(true), off = says(false);
  const who = (credit) => (credit.usedBy === "every" ? html`<b>every automation on it</b><small>with a dollar limit${off === null ? ". Whether one turned it off could not be read" : off === 0 ? null : `. ${off} turned it off`}</small>` : html`<b>marked automations</b><small>${marked === null ? "how many are marked could not be read" : `${marked === 0 ? "none is" : marked === 1 ? "1 is" : `${marked} are`} marked`}</small>`);
  const heads = ["Login", "Its plan gives", "Renews", ...(operator ? ["Key"] : []), "Who may use it"];
  const body = rows.map((login, i) => {
    const { credit } = login, edge = creditEdge(credit, m.now), can = act && machines.can.includes(login.host);
    const keyCell = operator ? html`<td data-h="Key">${creditShut(credit) === "key-refused" ? "refused by the provider" : html`${KEY_WORDS[credit.key]} ${login.host}`}</td>` : null;
    return html`<tr><td><b>${loginName(login)}</b><small>${login.plan ?? login.label}</small></td><td><b>${spentText(credit.amount)}</b><small>${creditLine(credit, m.now, { whole: false })}</small></td><td data-h="Renews">${creditRenews(credit, m.now)}</td>${keyCell}<td>${who(credit)}</td></tr>${edge === null && !can ? null : html`<tr class="crd-more"><td colspan="${heads.length}">${edge === null ? null : html`<p class="lgn__n">${edge}</p>`}${can ? changes(view, login, i) : null}</td></tr>`}`;
  });
  const facts = [["A job spends only the credit of the login it runs on,", "never another login's."], ["Each login has a key of its own.", "Claude and ChatGPT link one organization to one plan."], ["With a list of next logins,", "each one's credit goes before the plan of the next. Paid extra usage goes last."]];
  return wfCard({ title: W.title, help: W.help, sub: W.sub, end: add, body: html`<div class="wt-wrap"><table class="wt lgn-t"><thead><tr>${heads.map((h) => html`<th>${h}</th>`)}</tr></thead><tbody>${body}</tbody></table></div>${notKnown}<ul class="lgn-list">${facts.map(([b, t]) => html`<li><b>${b}</b> ${t}</li>`)}</ul>` });
}

/** What the count can't know, beside a credit that is used. */
export function creditCantSee(view) {
  const m = loginsOf(view);
  if (m.agent || m.unread || !m.logins.some((l) => l.credit !== null)) return null;
  const facts = [["What another tool spends", "from this credit. No provider page names a way to read what is left, so the number is our own count."], ["Whether auto-reload is on.", "With it, calls go on after the credit and cost real money. Only the provider can stop that."], ["That your plan changed.", "Set what the provider's billing page shows now, and the full amount from the next cycle."]];
  return wfCard({ title: W.cantTitle, body: html`<ul class="lgn-list">${facts.map(([b, t]) => html`<li><b>${b}</b> ${t}</li>`)}</ul>` });
}
