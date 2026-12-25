/**
 * The form for `subscriptions.json` (issue #1361, Spend's Breakdown): one plan's fields as an entry of the file, and what a person
 * reads before it is written. PURE but for the file it is planned against; the schema is the worker's own parser
 * (`parseSubscriptions`), which `writeSubscriptions` runs over the whole file before it writes.
 *
 * WHAT A PLAN HERE DOES. It says how runs are shown: runs of its provider and models count as carried by the plan and not as paid,
 * and are compared with its price (`DES-SUBSCRIPTIONS-ARE-COUNTERFACTUAL-ONLY`). It signs in to nothing, routes no job and moves
 * no cap, and the preview says so.
 */
import { escapeInterpreted } from "./panel.mjs";

export const PLAN_WINDOW_PERS = Object.freeze(["5h", "7d", "30d", "month"]);
export const PLAN_WINDOW_UNITS = Object.freeze(["tokens", "requests", "prompts", "credits"]);
/** The windows one form holds. A plan with more is changed in the file. */
export const PLAN_WINDOWS_MAX = 6;
const WINDOW_KEYS = Object.freeze(["per", "rolling", "unit", "min", "limit", "scope"]);
/** Every field the form posts: `was` names the plan it changes, absent for a new one; each limit's are `w1per` and so on. */
export const PLAN_FORM_FIELDS = Object.freeze([
  "was", "id", "vendor", "provider", "models", "amount", "currency", "shared", "considered", "baseline",
  ...Array.from({ length: PLAN_WINDOWS_MAX }, (_, i) => WINDOW_KEYS.map((key) => `w${i + 1}${key}`)).flat(),
]);

const text = (v) => (typeof v === "string" ? v.trim() : "");
const list = (v) => (Array.isArray(v) ? v : text(v).split(/[\s,]+/)).map((s) => String(s).trim()).filter(Boolean);
const amount = (v) => (typeof v === "number" ? v : /^\d{1,9}(\.\d{1,6})?$/.test(text(v)) ? Number(text(v)) : null);

/** A form's fields as an entry of the file: `{ entry }` or `{ refusal }`, a sentence. What the parser judges is left to it. */
export function planEntryOf(body) {
  const id = text(body.id);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(id)) return { refusal: "Give the plan a short name of letters, digits, dots, dashes or underscores: runs on it are shown under it." };
  for (const [key, word] of [["vendor", "who sells it"], ["provider", "the provider it covers"]]) if (text(body[key]) === "") return { refusal: `Say ${word}.` };
  const price = amount(body.amount);
  if (price === null || price <= 0) return { refusal: "The price is an amount a month, above 0, such as 19 or 19.99." };
  const baseline = text(body.baseline);
  const slash = baseline.indexOf("/");
  if (baseline !== "" && (slash < 1 || slash === baseline.length - 1)) return { refusal: "Name the model to compare with as provider/model, or leave it empty." };
  const windows = [];
  for (let i = 1; i <= PLAN_WINDOWS_MAX; i++) {
    const at = (key) => body[`w${i}${key}`];
    const per = text(at("per"));
    const said = ["unit", "min", "limit", "scope"].some((key) => text(at(key)) !== "");
    if (per === "") {
      if (said) return { refusal: `Limit ${i} says how much, and not over how long: pick its window.` };
      continue;
    }
    const [min, max] = [text(at("min")), text(at("limit"))];
    const [least, most] = [amount(at("min")), amount(at("limit"))];
    if ((min !== "" && least === null) || (max !== "" && most === null)) return { refusal: `Limit ${i} is a number, or empty where the vendor does not say.` };
    if (min !== "" && max === "") return { refusal: `Limit ${i} says the least and not the most: fill in the most, or both.` };
    const scope = list(at("scope"));
    windows.push({ per, rolling: at("rolling") === true, unit: text(at("unit")) || null, limit: max === "" ? null : min === "" ? most : [least, most], scope: scope.length > 0 ? scope : null });
  }
  const models = list(body.models);
  return {
    entry: {
      id, vendor: text(body.vendor), provider: text(body.provider), models: models.length > 0 ? models : ["*"],
      price: { amount: price, currency: text(body.currency).toUpperCase() || "USD", per: "month" },
      sharedWithOtherProducts: body.shared === true, hypothetical: body.considered === true,
      counterfactualModel: baseline === "" ? null : { provider: baseline.slice(0, slash), id: baseline.slice(slash + 1) },
      windows,
    },
  };
}

/** One plan as the form's fields, for a plan that is changed; null where it has more windows than the form holds. */
export function planFieldsOf(plan) {
  if ((plan?.windows?.length ?? 0) > PLAN_WINDOWS_MAX) return null;
  const out = {
    was: plan.id, id: plan.id, vendor: plan.vendor, provider: plan.provider, models: plan.models.join(", "), amount: String(plan.price.amount), currency: plan.price.currency,
    shared: plan.sharedWithOtherProducts, considered: plan.hypothetical, baseline: plan.counterfactualModel ? `${plan.counterfactualModel.provider}/${plan.counterfactualModel.id}` : "",
  };
  plan.windows.forEach((w, i) => {
    const range = Array.isArray(w.limit);
    Object.assign(out, { [`w${i + 1}per`]: w.per, [`w${i + 1}rolling`]: w.rolling, [`w${i + 1}unit`]: w.unit ?? "", [`w${i + 1}min`]: range ? String(w.limit[0]) : "", [`w${i + 1}limit`]: w.limit === null ? "" : String(range ? w.limit[1] : w.limit), [`w${i + 1}scope`]: w.scope?.join(", ") ?? "" });
  });
  return out;
}

const said = (v) => escapeInterpreted(String(v));
const covers = (p) => `${said(p.provider)}, ${p.models.length === 1 && p.models[0] === "*" ? "every model" : p.models.map(said).join(", ")}`;
export const PLAN_SHOWS_ONLY = "It changes how runs are shown, past ones too. It signs in to nothing, picks no model and moves no cap.";

/** What the preview says of a plan that is added or changed. */
export function planSaveLines(entry, was) {
  return [
    `${was ? "Change" : "Add"} the plan ${said(entry.id)}, ${said(entry.vendor)}, ${entry.price.amount} ${said(entry.price.currency)} a month`,
    entry.hypothetical ? `Only being considered: runs of ${covers(entry)} still count as paid, and it is compared with them.` : `Runs of ${covers(entry)} count as on this plan, and no longer as paid.`,
    entry.counterfactualModel ? `Compared with ${said(entry.counterfactualModel.provider)}/${said(entry.counterfactualModel.id)} at its list price.` : "With no model to compare with, the page says what a run on it comes to and not whether it saves.",
    PLAN_SHOWS_ONLY,
  ];
}

/** Plan a save or a removal against the file as `readSubscriptions` answers it: `{ plan }` as `fileAction` takes one, or `{ refusal }`. */
export function planPlanSave(body, held) {
  if (held?.invalid || held?.unreadable) return { refusal: `The plans file ${held.unreadable ? "could not be read" : "does not load"}, so its plans cannot be kept. Nothing was changed.`, status: 409 };
  const got = planEntryOf(body);
  if (got.refusal) return got;
  const plans = held?.subscriptions ?? [];
  const was = text(body.was) || null;
  if (was !== null && !plans.some((p) => p.id === was)) return { refusal: `There is no plan named ${said(was)} any more. Nothing was changed.`, status: 409 };
  if (got.entry.id !== was && plans.some((p) => p.id === got.entry.id)) return { refusal: `A plan is named ${said(got.entry.id)} already.`, status: 409 };
  const [title, ...summary] = planSaveLines(got.entry, was);
  const cur = was === null ? null : plans.find((p) => p.id === was);
  return { plan: { id: got.entry.id, was, back: cur && planFieldsOf(cur), title, summary, mutate: (cur) => (was === null ? [...cur, got.entry] : cur.map((p) => (p.id === was ? got.entry : p))) } };
}

export function planPlanRemove(id, held) {
  if (held?.invalid || held?.unreadable) return { refusal: `The plans file ${held.unreadable ? "could not be read" : "does not load"}. Nothing was changed.`, status: 409 };
  const cur = (held?.subscriptions ?? []).find((p) => p.id === id);
  if (!cur) return { refusal: `There is no plan named ${said(id)}. Nothing was changed.`, status: 409 };
  return { plan: { id, back: planFieldsOf(cur), title: `Remove the plan ${said(id)}`, summary: [cur.hypothetical ? "It was only being considered, so no run changes." : `Runs of ${covers(cur)} count by their own price again: as paid where their provider has one, and as $0 where it has none.`, PLAN_SHOWS_ONLY], mutate: (list_) => list_.filter((p) => p.id !== id) } };
}
