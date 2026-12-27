/**
 * The store's own lock (auth-store.mjs, proper-lockfile), for a test where several hold it in turn. That lock is stale by the time of its
 * folder, which the disk's clock sets. With `Date` 399 days ahead (.github/scripts/shift-clock.mjs) a lock of this second is over a year old,
 * so the next one takes it from its holder. The distance between the two clocks is added here; with none it is the real lock as it is.
 */
import lockfile from "proper-lockfile";

const ahead = () => Math.max(0, Date.now() - (performance.timeOrigin + performance.now()));
export const lock = (path, options) => lockfile.lock(path, { ...options, stale: options.stale + ahead() });
