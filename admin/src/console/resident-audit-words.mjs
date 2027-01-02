/** One row of an always-on automation's audit in words (ids and closed words only), for its own page and for the audit log of every machine (issue #1382). */

/** An item as a page names it: `github:acme/api#171` is `api#171`. */
const shortItem = (item) => (typeof item === "string" ? item.replace(/^[^/#]+\/(?=[^/#]+[#!])/, "") : "an item");

/** An audit row of its worker's as `[icon, words]`. */
export function auditDid(a) {
  const item = shortItem(a.item);
  switch (a.event) {
    case "start": return ["play", `Started segment ${a.segment ?? ""}`.trim()];
    case "stop": return ["cancel", `Stopped segment ${a.segment ?? ""}${a.reason ? `, ${a.reason}` : ""}`.replace(/ ,/, ",")];
    case "pause": return ["pause", "Paused"];
    case "resume": return ["play", "Resumed"];
    case "restart": return ["rerun", "A restart was asked"];
    case "new-limit": return ["spend", "Got a new limit for today"];
    case "message-sent": return ["steer", a.peer ? `Sent ${a.peer} a message` : "Sent a message"];
    case "message-replied": return ["comment", a.peer ? `Answered ${a.peer}` : "Answered a message"];
    case "message-delivered": return ["comment", a.peer ? `A message from ${a.peer} reached its inbox` : "A message reached its inbox"];
    case "message-refused": return ["refused", "A message was refused"];
    case "item-read": return ["eye", `Read ${item}'s text through its worker`];
    case "item-read-refused": return ["refused", `Was refused ${item}'s text${a.reason ? `, ${a.reason}` : ""}`];
    case "egress-lost": return ["globe", "Its grant was found not holding"];
    case "egress-reattached": return ["globe", "Its grant was written again"];
    case "renewal": return ["key", "Its forge token was renewed"];
    case "withdrawal": return ["key", "Its forge token was withdrawn"];
    default: return ["info", a.event];
  }
}

/** What else the row holds, in one line; "" for nothing. `said` leaves out what `auditDid`'s words already hold. */
export function auditDetail(a, { said = false } = {}) {
  const inWords = said && ["start", "stop", "item-read", "item-read-refused"].includes(a.event);
  const peerInWords = said && ["message-sent", "message-replied", "message-delivered"].includes(a.event);
  return [
    a.segment && !(inWords && ["start", "stop"].includes(a.event)) ? `segment ${a.segment}` : null,
    a.kind && !(said && a.peer) ? a.kind : null,
    a.reason && !inWords ? a.reason : null,
    a.peer && !peerInWords ? `with ${a.peer}` : null,
    a.item && !inWords ? a.item.replace(/^[a-z]+:/, "") : null,
    a.by ? `by ${a.by}` : null,
    a.generation ? `generation ${a.generation}` : null,
  ].filter(Boolean).join(", ");
}
