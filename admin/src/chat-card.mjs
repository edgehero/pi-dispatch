/**
 * The fleet chat's answer card (issue #1292, the owner's decision of 2026-12-07, `REQ-FLEET-CHAT`,
 * `INT-CONSOLE-CHAT-API`): what binds a card to the one answer it drafted. A leaf, so the chat service that drafts a card
 * and the console's preview and confirm that judge one take the same rule without taking each other.
 */
import { createHash } from "node:crypto";

/**
 * A card's tool call id, as its ask header names it (`chat=<conv>&card=<call>`): the tool call ids the form cards take,
 * at most 128 characters, so the header stays within `ASKED_BY_MAX` with every character encoded.
 */
export const CHAT_CARD_CALL_RE = /^[A-Za-z0-9_][A-Za-z0-9_.:|-]{0,127}$/;

/**
 * The digest an answer card binds: its action and its body, the body's keys in order. The console keeps it with the card,
 * the preview of a card's ask refuses a body whose digest is not the card's, and the confirm ticket carries it, so a body
 * the card did not draft, another question, or a card already sent is refused.
 */
export function answerCardDigest(action, body) {
  const sorted = body !== null && typeof body === "object" && !Array.isArray(body) ? Object.fromEntries(Object.keys(body).sort().map((k) => [k, body[k]])) : null;
  return createHash("sha256").update(JSON.stringify([String(action), sorted])).digest("hex");
}
