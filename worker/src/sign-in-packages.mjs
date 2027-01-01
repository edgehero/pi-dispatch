/**
 * Which staged pi packages only sign pi in with a plan (issue #1843). A file of its own: `community-auth-metadata.mjs` is the runner's too, byte for byte.
 */
import { COMMUNITY_AUTH_ADAPTERS } from "./community-auth-metadata.mjs";

const SIGN_IN_PACKAGES = new Set(Object.values(COMMUNITY_AUTH_ADAPTERS).map((one) => one.package).filter(Boolean));
/** Whether a staged pi package only signs pi in with a plan. It gives a job nothing to work with, so an agent that can't load pi packages misses nothing by it (issue #1843). */
export const signsInOnly = (name) => SIGN_IN_PACKAGES.has(name);
/** Whether any of these staged packages, `[{ name }]`, is one that only pi can run. */
export const packagesNeedPi = (packages) => (Array.isArray(packages) ? packages : []).some((row) => !signsInOnly(row?.name));
