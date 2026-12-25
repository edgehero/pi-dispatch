/**
 * The metrics file as Spend's "For your dashboards" card draws it (issue #1312): whether the timer of THIS machine's account is on,
 * and when the file was last written. Read off the disk alone, so no machine is asked and nothing is started. Another machine may
 * write one too; each is turned on where it is.
 */
import * as nodeFs from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { deploymentFacts } from "@edgehero/pi-dispatch/capacity-cli";
import { metricsTimerNow } from "@edgehero/pi-dispatch/machine-ops";

export const METRICS_FILE = "metrics/pi-dispatch.prom";
/** How many of its own turns a timer may miss before the card says that it could not write. */
const MISSED_TURNS = 3;

/**
 * `{ host, on, everyMin, foreign, writtenMs, state }`. `state` is `off`, `written`, `waiting` (on, and no file yet) or `late` (on,
 * and the file is older than three of its turns, so its runs fail). `foreign` is a timer of that name that is not pi-dispatch's.
 */
export async function metricsFileState({ dir, env, home = homedir(), platform = process.platform, fs = nodeFs, now = Date.now }) {
  const facts = await deploymentFacts(env);
  const timer = metricsTimerNow({ platform, home, fs });
  let writtenMs = null;
  try { writtenMs = Math.floor(fs.statSync(join(dir, METRICS_FILE)).mtimeMs); } catch { /* no file yet, or none this account may see: both read as not written */ }
  const on = timer.on === true;
  const late = on && writtenMs !== null && Number(now()) - writtenMs > MISSED_TURNS * (timer.everyMin ?? 60) * 60_000;
  return { host: facts.localHost ?? null, on, everyMin: timer.everyMin ?? null, foreign: timer.foreign === true, writtenMs, state: !on ? "off" : writtenMs === null ? "waiting" : late ? "late" : "written" };
}
