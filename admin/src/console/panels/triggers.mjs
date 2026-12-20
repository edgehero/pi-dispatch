/**
 * Check an event (#750): hypothetical matching, what the matched rule would meet and what never takes effect. Its list of rules
 * moved to the Automations list (issue #1359, `panels/automation.mjs`).
 */
import {
  CHECK_EVENTS,
  CHECK_ACTORS,
  CHECK_PR_AUTHORS,
  CHECK_REVIEW_BODIES,
  CHECK_REVIEW_STATES,
  CHECK_PR_ACTIONS,
  CHECK_LIMITS,
} from "../../trigger-check.mjs";
import { APPLIES_NOTICE, APPLIES_ON_WORDS, appliesBadge } from "../../applies-view.mjs";
import { listed } from "../../words.mjs";
import { html as escapedHtml } from "../html.mjs";
import * as ui from "../kit.mjs";
import { exactTimeHtml, runLink } from "./common.mjs";
import { hrefOf } from "../addresses.mjs";
const html = (strings, ...values) =>
  escapedHtml(
    strings.map((s) => s.replace(/[ \t]*\n[ \t]*/g, "\n")),
    ...values,
  );
const card = (title, body, options = {}) =>
  ui.card({ title, body, ...options });
function checkSelect(name, label, values, { forges = false } = {}) {
  const options = forges
    ? Object.entries(values).flatMap(([forge, words]) =>
        words.map(
          (value) =>
            html`<option value="${value}" data-check-forge="${forge}">
              ${value}
            </option>`,
        ),
      )
    : values.map((value) => html`<option value="${value}">${value}</option>`);
  return html`<div class="field" data-check-field="${name}">
    <label
      >${label}<select class="select" name="${name}">
        ${options}
      </select></label
    >
  </div>`;
}
export function triggerCheckForm() {
  return html`<form data-trigger-check autocomplete="off">
    <fieldset data-trigger-check-fields disabled>
      <legend class="sr">Describe a hypothetical forge event</legend>
      <div class="tr-form">
        ${checkSelect("forge", "Forge", Object.keys(CHECK_EVENTS))}
        <div class="field" data-check-field="repository">
          <label
            >Repository<input
              class="input input--code"
              name="repository"
              maxlength="${CHECK_LIMITS.repository}"
              placeholder="owner/repository"
              required
              autocomplete="off"
              spellcheck="false"
          /></label>
        </div>
        ${checkSelect("event", "What happens", CHECK_EVENTS, {
          forges: true,
        })}${checkSelect("actor", "Who acts (assumed authority)", CHECK_ACTORS)}
        <div class="field" data-check-field="number">
          <label
            >Issue or pull request number<input
              class="input"
              type="number"
              name="number"
              min="1"
              max="2147483647"
              placeholder="1"
              autocomplete="off"
          /></label>
        </div>
        ${checkSelect("action", "Pull request action", CHECK_PR_ACTIONS, {
          forges: true,
        })}${checkSelect(
          "prAuthor",
          "Pull request author's authority",
          CHECK_PR_AUTHORS,
        )}${checkSelect(
          "reviewState",
          "Review verdict",
          CHECK_REVIEW_STATES,
        )}${checkSelect("reviewBody", "Review body", CHECK_REVIEW_BODIES)}
        <div class="field" data-check-field="reviewAuthor"><label>Reviewer login (optional)<input class="input" name="reviewAuthor" maxlength="44" autocomplete="off" placeholder="reviewer-app[bot]"></label></div>
        <div class="field tr-span" data-check-field="labels">
          <label
            >Current labels, one per line<textarea
              class="textarea"
              name="labels"
              rows="2"
              maxlength="${CHECK_LIMITS.labels * (CHECK_LIMITS.label + 1)}"
              spellcheck="false"
            ></textarea>
          </label>
        </div>
        <div class="field tr-span" data-check-field="previousLabels">
          <label
            >Previous labels, one per line<textarea
              class="textarea"
              name="previousLabels"
              rows="2"
              maxlength="${CHECK_LIMITS.labels * (CHECK_LIMITS.label + 1)}"
              spellcheck="false"
            ></textarea>
          </label>
        </div>
        <div class="field tr-span" data-check-field="comment">
          <label
            >Comment<textarea
              class="textarea"
              name="comment"
              rows="3"
              maxlength="${CHECK_LIMITS.comment}"
              spellcheck="false"
            ></textarea>
          </label>
        </div>
      </div>
      <p class="tr-sub">
        Authority is a hypothetical assumption. Comment text stays in this
        request; it is never placed in the address bar or audit log.
      </p>
      <button class="btn btn--primary" type="submit">
        ${ui.icon("search", { size: "sm" })}Check an event
      </button>
    </fieldset>
    <noscript
      ><p class="tr-problem">
        Enable JavaScript to check an event. Rules, filters and navigation
        remain available; no event text can be submitted into the address bar.
      </p></noscript
    >
    <div
      data-trigger-check-result
      role="region"
      aria-label="Event check result"
      aria-live="polite"
      tabindex="-1"
    >
      <p class="tr-sub">
        Describe an event to see hypothetical matching. Nothing will be sent to
        a forge, queued or spent.
      </p>
    </div>
  </form>`;
}
export function triggerCheckPage() {
  return card("Which rule would run?", triggerCheckForm(), {
    sub: "Read-only and available to viewers",
  });
}
/** Where a row is changed, as the link a role that may read the page follows. */
const setInLink = ({ label, page, query, anchor }) => (page === null || page === undefined ? label : html`<a class="link" href="${hrefOf(page, query ?? null)}${anchor ? `#${anchor}` : ""}">${label}</a>`);

/** What the verdict says in a sentence: the row that stops it, or what keeps anybody from saying that it would start. */
function meetsSays(view) {
  if (view.off) return "It is switched off, so this event starts nothing and nothing below is asked.";
  const first = view.rows.find((r) => r.key === view.first) ?? null;
  if (first !== null) return html`<b>${first.name}</b> would ${first.state === "holds" ? "make it wait" : "refuse it"}${first.until !== undefined ? html` until ${exactTimeHtml(first.until)}` : null}.`;
  if (view.verdict === "clear") return `Nothing read here would hold it or refuse it.${view.later.length > 0 ? ` ${view.later.length} more ${view.later.length === 1 ? "is" : "are"} asked only when its run starts.` : ""}`;
  const names = (keys) => listed(keys.map((key) => view.rows.find((r) => r.key === key).name));
  return `${view.unread.length > 0 ? `Not known: ${names(view.unread)}. ` : ""}${view.depends.length > 0 ? `${names(view.depends.map((d) => d.key))} ${view.depends.length === 1 ? "depends" : "depend"} on ${listed([...new Set(view.depends.flatMap((d) => d.on))].map((on) => APPLIES_ON_WORDS[on].short))}. ` : ""}So nothing here says it would start.`;
}

/** Whether the same task and skill were asked in the last ten minutes: a rule of several copies joins each to its own. */
function recentSays(recent) {
  if (recent?.state === "joins") return html`<p>The same task and skill were asked in the last ten minutes, so this event would join ${recent.jobs.length > 1 ? `${recent.jobs.length} jobs, ${runLink(recent.jobId)} the first,` : runLink(recent.jobId)} and start no second one.</p>`;
  if (recent?.state === "joins-some") return html`<p>The same task and skill were asked in the last ten minutes: ${recent.jobs.length} of its ${recent.of} copies would join the jobs that run, and the others start.</p>`;
  return null;
}

/** The names a row holds for an operator alone: its locks and its checks, as the file writes them. */
const ownNames = (row) => { const names = row.own?.locks ?? row.own?.checks ?? []; return names.length === 0 ? null : html` (${names.map((name, i) => html`${i > 0 ? ", " : ""}<span class="code">${name}</span>`)})`; };

/** What the matched rule's task would meet now (issue #1325), plainly: WorkEventCheck's own card draws it when its page is built. */
function meetsHtml(view) {
  if (!view) return null;
  return html`<h4>What it would meet now</h4>
    <p class="tr-res__s">${meetsSays(view)} ${APPLIES_NOTICE}</p>
    ${recentSays(view.recent)}
    <ul class="tr-gates">${view.rows.map((r) => html`<li>${ui.icon(r.key === view.first ? "attention" : "info", { size: "sm" })}<b>${r.name}</b><span>${r.says}${ownNames(r)}${appliesBadge(r) === null ? null : html` <b>${appliesBadge(r)}</b>`}. ${setInLink(r.setIn)}</span></li>`)}</ul>`;
}

/** What no event can ever start and no job can ever run, as the files prove it (issue #1325). */
function neverHtml(never) {
  if (!never || (never.notes.length === 0 && never.untold.length === 0)) return null;
  return html`<h4>Never takes effect</h4>
    <ul class="tr-gates">${never.notes.map((n) => html`<li>${ui.icon("attention", { size: "sm" })}<b>${n.title}</b><span>${n.sentence} ${setInLink(n.setIn)}</span></li>`)}${never.untold.length > 0 ? html`<li>${ui.icon("info", { size: "sm" })}<b>Not judged</b><span>${never.untold.some((u) => u.reason === "no-open-hour") ? "The pause windows could not be read. " : null}${never.untold.some((u) => u.reason === "job-cap-over-window") ? "The limits a job cap is held against could not be read." : null}</span></li>` : null}</ul>`;
}

export function renderTriggerCheckResult(result) {
  if (result?.refusal)
    return html`<div class="tr-check-error" role="alert">
      <h3>
        ${ui.icon("refused", { size: "sm" })}The event could not be checked
      </h3>
      <p>${result.refusal.sentence ?? "The event description was refused."}</p>
      <p>No delivery was sent or queued; nothing was spent.</p>
    </div>`;
  if (!result || typeof result !== "object")
    return html`<div class="tr-check-error" role="alert">
      <p>
        The console could not read a matching result. Nothing was sent or
        queued.
      </p>
    </div>`;
  const match = result.matched;
  return html`<div class="tr-result">
    <h3 class="tr-res__h">
      ${ui.icon(match ? "done" : "info", { size: "sm" })}${match
        ? html`${match.name ? `${match.name} (rule ${match.row ?? match.index + 1})` : `Rule ${match.row ?? match.index + 1}`} would
          match${match.flow
            ? html` with flow <b>${match.flow}</b>`
            : match.command
              ? html` with command <b>${match.command}</b>`
              : null}`
        : "No rule would match this description"}
    </h3>
    ${result.off ? html`<p class="tr-res__s">${ui.icon("attention", { size: "sm" })}<b>${result.off.name ? `${result.off.name} (rule ${result.off.row})` : `Rule ${result.off.row}`} is switched off.</b> It would take this event if it were on. Now it starts nothing.</p>` : null}
    ${match
      ? html`<p>
          Route:
          <span class="code">${match.route ?? "hypothetical match"}</span>. This
          is not a promise that a real delivery will start a paid job.
        </p>`
      : null}
    <p class="tr-res__s">
      ${result.notice ??
      "Hypothetical matching only. Nothing was authenticated, sent, queued or spent."}
    </p>
    ${meetsHtml(result.meets)}
    ${neverHtml(result.never)}
    <h4>The rules</h4>
    <ol class="tr-why">
      ${(result.rules ?? []).map(
        (r) =>
          html`<li>
            <span class="tr-n tr-n--sm">${r.row ?? r.index + 1}</span
            ><span
              >${r.name ? html`${r.name}, ` : null}<b>${r.status ?? "unknown"}</b>:
              ${r.sentence ?? "No explanation was provided."}</span
            >
          </li>`,
      )}
    </ol>
    <h4>Checks a real delivery must still pass</h4>
    <ul class="tr-gates">
      ${(result.gates ?? []).map(
        (g) =>
          html`<li>
            ${ui.icon(g.state === "would-refuse" ? "refused" : "info", {
              size: "sm",
            })}<b>${g.id}</b><span>${g.state}: ${g.sentence}</span>
          </li>`,
      )}
    </ul>
    ${!result.gates?.length
      ? html`<p>
          Delivery authentication and current admission gates were not checked
          here.
        </p>`
      : null}
  </div>`;
}
