/**
 * The pins (issue #1192, `INT-ARTIFACT-PINS-KEY`) as the console reads and writes them: the worker's own module over the
 * console's held Valkey client (or a client made on first use, for a tool call), each command under its bound. Every
 * answer is the worker's word, and a Valkey that did not answer is `{ unread }` on a read and a throw on a write, which
 * the action funnel words as Valkey's.
 */
import { addArtifactPin, readArtifactPins, removeArtifactPin } from "@edgehero/pi-dispatch/artifact-pins";

export const PINS_COMMAND_MS = 3_000;

export function makePinsService({ redis = null, redisFn = null, now = () => Date.now(), commandMs = PINS_COMMAND_MS } = {}) {
  let client = redis;
  let owned = false;
  const valkey = () => {
    if (client === null && typeof redisFn === "function") {
      client = redisFn();
      owned = true;
      client?.on?.("error", () => {});
    }
    return client;
  };
  return {
    async read() {
      return valkey() ? readArtifactPins(valkey(), { timeoutMs: commandMs }) : { unread: "unavailable" };
    },
    async add(pin) {
      if (!valkey()) throw Object.assign(new Error("no Valkey client"), { valkeyNotSent: true });
      return addArtifactPin(valkey(), pin, { nowMs: now(), timeoutMs: commandMs });
    },
    async remove(id, { holdUntilMs = null } = {}) {
      if (!valkey()) throw Object.assign(new Error("no Valkey client"), { valkeyNotSent: true });
      return removeArtifactPin(valkey(), id, { nowMs: now(), holdUntilMs, timeoutMs: commandMs });
    },
    dispose() {
      if (!owned) return;
      try {
        client?.disconnect?.();
      } catch {
        // a dropped client has stopped mattering
      }
    },
  };
}
