/**
 * The console's private input store (`INT-CONSOLE-SETUP-HOST`, "Private key state"; issue #1293 PR 5): what a person typed
 * that must never ride a ticket's payload, a diff, a flash, a live event or a cache, held in this process for the one
 * preview it was typed for. ONE store per console, shared by its two writers: the setup child's provider keys
 * (`setup-actions.mjs`) and a host's sealed secrets (`console/host-secrets.mjs`), so the limits below hold across both.
 *
 *   - At most 60 seconds from receipt (`PRIVATE_INPUT_TTL_MS`), counted from when the input arrived, including the time a
 *     host spends planning; a slow plan never renews it. Expiry runs without new traffic (a 250 ms sweep).
 *   - At most 32 entries per process, refused at capacity rather than evicting a preview a person is confirming.
 *   - At most one KEY per session (`key: true`): a provider key and a secret value share that one place.
 *   - Each entry carries its own `authorized(session)`, asked on every sweep: a sign-in that ended, a role that changed or
 *     a grant that went discards it. `endSession(id)` (sign-out, revocation) and `close()` (shutdown) discard too.
 *   - A value is a Buffer, zeroed when it is discarded or redeemed. Best effort: a JavaScript string copy made on the way
 *     in or out is not something this can clear.
 */
import { randomBytes } from "node:crypto";

export const PRIVATE_INPUT_TTL_MS = 60_000;
export const PRIVATE_INPUT_MAX = 32;
export const PRIVATE_KEY_PENDING = "A private key preview is already pending. Cancel it before entering another key.";
export const PRIVATE_INPUT_FULL = "The console has reached its private preview limit. Confirm or cancel an existing preview before retrying.";

export function makePrivateInputs({ now = Date.now, random = randomBytes, interval = setInterval, clearIntervalFn = clearInterval, ttlMs = PRIVATE_INPUT_TTL_MS, max = PRIVATE_INPUT_MAX } = {}) {
  const held = new Map();
  let closed = false;
  function discard(ref) {
    const entry = held.get(ref);
    if (!entry) return;
    entry.value?.fill(0);
    entry.value = null;
    held.delete(ref);
    entry.stopListening?.();
    entry.controller?.abort();
  }
  function allowed(entry) {
    try { return typeof entry.authorized !== "function" || entry.authorized(entry.session) === true; } catch { return false; }
  }
  function sweep() {
    const at = now();
    for (const [ref, entry] of held) if (entry.expiresAt <= at || !allowed(entry)) discard(ref);
  }
  const timer = interval(sweep, 250);
  timer?.unref?.();
  return {
    /** The entries by reference. Its owners read and change their own entries in place; nothing else reads it. */
    held,
    /**
     * Hold one private input for `session`: `{ ref, expiresAt }`, or `{ refusal, status }`. `value` (a string) is copied
     * into a Buffer; `key: true` takes the session's one key place; the rest of `data` rides the entry as it is.
     */
    hold({ session, value = null, key = false, ...data }) {
      sweep();
      if (closed) return { refusal: PRIVATE_INPUT_FULL, status: 503 };
      if (key && [...held.values()].some((e) => e.key === true && e.session.id === session.id)) return { refusal: PRIVATE_KEY_PENDING, status: 409 };
      if (held.size >= max) return { refusal: PRIVATE_INPUT_FULL, status: 429 };
      const ref = random(16).toString("hex");
      const expiresAt = now() + Math.min(ttlMs, PRIVATE_INPUT_TTL_MS);
      held.set(ref, { ...data, session: { ...session }, key: key === true, value: typeof value === "string" ? Buffer.from(value, "utf8") : null, expiresAt });
      return { ref, expiresAt };
    },
    /** Redeem: the entry is taken out whatever happens next (a wrong caller burns it too), or null where none is held. */
    take(ref) {
      const entry = typeof ref === "string" ? held.get(ref) : undefined;
      if (!entry) return null;
      held.delete(ref);
      entry.stopListening?.();
      return entry;
    },
    discard,
    sweep,
    endSession(id) {
      for (const [ref, entry] of held) if (entry.session.id === id) discard(ref);
    },
    close() {
      closed = true;
      clearIntervalFn(timer);
      for (const ref of [...held.keys()]) discard(ref);
    },
    size: () => held.size,
  };
}
