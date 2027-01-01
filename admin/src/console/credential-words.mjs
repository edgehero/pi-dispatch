/**
 * What a job held, in words (issue #1311): the run page's "What the agent could read" and Settings > What jobs hold say one thing in one
 * way. Sentences for a person, made from the record's closed words; no name of a variable is in here.
 */
import { RELAY_STAYS } from "@edgehero/pi-dispatch/model-relay-record";
import { count, plural, usdText } from "./panels/common.mjs";

const HELD = Object.freeze({
  relay: "a token of its own for this machine's model relay, which ended with the run. The key stayed on the machine",
  key: "the key itself, which the agent could read",
  placeholder: "a placeholder: its venue put the key on outside the sandbox",
  lease: "a subscription's access token, for a short while at a time. The sign-in stayed on the machine",
  keyless: "nothing: this endpoint takes no key",
  apart: "nothing: its agent signed in by itself, as a user of its own that the job's commands can't look into",
});

/** What a run held for one provider, and for a key that could have gone to the relay and did not, why. */
export function modelHeldText({ provider, held }, relay = null) {
  const why = held === "key" ? RELAY_STAYS[relay?.stays?.[provider]] : undefined;
  return `${provider}: ${HELD[held]}${why === undefined ? "" : `, since ${why}`}`;
}

/** What the relay counted, beside what pi's own meter saw of the same calls. */
export function relayCountedText(relay) {
  if (relay.lost) return "what it counted could not be read when the run ended";
  const refused = Object.values(relay.refused ?? {}).reduce((sum, n) => sum + n, 0);
  const own = relay.unmetered === undefined ? null : relay.unmetered - (relay.outside ?? 0);
  return [
    `${plural(relay.calls, "call")}, ${usdText(relay.costMicros)}${relay.meterCalls === undefined ? "" : `. pi's own meter saw ${count(relay.meterCalls)}${relay.meterMicros === undefined ? "" : `, ${usdText(relay.meterMicros)}`}`}`,
    relay.failed > 0 ? `${count(relay.failed)} failed and cost nothing` : null,
    relay.outside > 0 ? `${count(relay.outside)} did not come from pi but from another program in the job${relay.outsideMicros > 0 ? `, ${usdText(relay.outsideMicros)}` : ""}` : null,
    own > 0 ? `${count(own)} of pi's own ${own === 1 ? "is" : "are"} missing from its meter` : null,
    relay.unread > 0 ? `${count(relay.unread)} did not say what ${relay.unread === 1 ? "it" : "they"} used` : null,
    relay.unpriced > 0 ? `${count(relay.unpriced)} had no price` : null,
    relay.cut > 0 ? `${count(relay.cut)} ${relay.cut === 1 ? "was" : "were"} cut off before the end` : null,
    refused > 0 ? `It refused ${count(refused)}${relay.refused["over-cap"] > 0 ? `, ${count(relay.refused["over-cap"])} of them over the run's cap` : ""}` : null,
  ].filter((part) => part !== null).join(". ");
}

/** How the token ended, for the GitHub App's own; every other one is the operator's and goes on. */
const ENDED = Object.freeze({
  revoked: "Revoked when the run ended",
  rejected: "GitHub took it no longer when the run ended, so it was over already",
  "revoke-failed": "It could not be revoked when the run ended, so it stopped working by itself, within the hour",
});

/** One run's holdings in one line, from their counts: no name. */
export function heldInShort(counted) {
  const model = [...new Set((counted.model ?? []).map(({ held }) => HELD_SHORT[held]))];
  const names = [["MCP token", counted.mcp], ["secret", counted.secrets], ["machine variable", counted.forwarded]].filter(([, n]) => n > 0).map(([word, n]) => plural(n, word));
  return [...model, ...(counted.forge ? [`a forge token, ${forgeTokenOwnerText(counted.forge)}`] : []), ...names].join("; ") || "nothing";
}
const HELD_SHORT = Object.freeze({ relay: "a relay token", key: "the model key", placeholder: "a placeholder for the model key", lease: "a subscription's short token", keyless: "no model key", apart: "no sign-in" });

/** The same in a few words, for a table: whose token it was, and how it ended. */
export const forgeTokenOwnerText = (source) => ({ app: "the GitHub App's, for this repository", gh: "the machine's gh login", pat: "the machine's access token" })[source];
export const forgeTokenEndText = (source, end) => (source !== "app" ? "goes on: pi-dispatch cannot end it" : { revoked: "revoked with the job", rejected: "was over already", "revoke-failed": "could not be revoked: ended within the hour" }[end] ?? "not recorded");

/** Whose forge token a run held, how far it reached and when it ended. `layered`: on OpenShell a running job is given no new one. */
export function forgeTokenHeldText(source, end, layered = false) {
  if (source === "app") return `the GitHub App's, for this one repository and an hour at most${layered ? "" : ", with a new one while the run went on"}. ${ENDED[end] ?? "How it ended is not recorded"}`;
  if (source === "gh") return "this machine's own gh login, with everything that account may do. It goes on after the run: a GitHub App's token would have ended with it";
  return "the access token this machine is set up with, which reaches whatever it was made for. It goes on after the run: pi-dispatch cannot end it";
}
