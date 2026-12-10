/**
 * The test's own `setup github --frames` (issue #1265): the worker's frames runner itself, with GitHub a loopback stub
 * (`PI_TEST_GITHUB_ROOT`) and a fetch that refuses every other address, so an end-to-end test drives the real child, its
 * real listener and the real relay without leaving this machine. The relay spawns it in place of the worker's cli.mjs,
 * with the same argv, which it ignores.
 */
import { runGithubAppFrames } from "@edgehero/pi-dispatch/github-app-frames";

const apiRoot = process.env.PI_TEST_GITHUB_ROOT;
const fetchFn = async (url, opts) => {
  if (new URL(url).hostname !== "127.0.0.1") throw new Error("a test child reached past loopback");
  return fetch(url, opts);
};
process.exitCode = await runGithubAppFrames({ deps: { apiRoot, fetchFn } });
