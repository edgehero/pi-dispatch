/** What a request says it holds up, as pi-dispatch names an item (issue #1645). Pure. */
const ITEM_RE = /^(github|gitlab|forgejo|azure):(.+)[#!][1-9][0-9]*$/;
/**
 * Where each forge has an issue, or a pull request and a tab of it, by the addresses `forgeRefKind` takes. Each `[pattern, how the item is named
 * after its project or repository]`. A GitLab served under a path of its own (`https://host/gitlab`) has that path in the name, since its
 * groups nest and nothing here says where they begin: such an address is then no task of a plan, and never one of another project.
 */
const PAIRED = Object.freeze([[/([^/]+\/[^/]+)\/(?:issues|pulls?)\/([1-9][0-9]*)(?:\/[a-z-]{1,20})?$/, (path, n) => `${path}#${n}`]]);
const ADDRESSES = Object.freeze({
  github: PAIRED,
  forgejo: PAIRED,
  gitlab: Object.freeze([
    [/^\/(.+?)\/-\/(?:issues|work_items)\/([1-9][0-9]*)$/, (path, n) => `${path}#${n}`],
    [/^\/(.+?)\/-\/merge_requests\/([1-9][0-9]*)(?:\/[a-z-]{1,20})?$/, (path, n) => `${path}!${n}`],
  ]),
  azure: Object.freeze([
    [/([^/]+)\/_workitems\/edit\/([1-9][0-9]*)$/, (path, n) => `${path}#${n}`],
    [/([^/]+\/_git\/[^/]+)\/pullrequest\/([1-9][0-9]*)$/, (path, n) => `${path.replace("/_git/", "/")}!${n}`],
  ]),
});
const SHORT_RE = /^([^#!\s]*)([#!])([1-9][0-9]{0,9})$/;

/**
 * What a request says it blocks, as pi-dispatch names an item (`github:acme/api#140`), read beside the item the request is on (`on`),
 * or null where that is not known. A reference is as the run wrote it (`forgeRefKind`): `#140`, a repository of the same forge before
 * it, or an address on that forge.
 */
export function blockedItemOf(ref, on) {
  const own = ITEM_RE.exec(typeof on === "string" ? on : "");
  if (own === null || typeof ref !== "string") return null;
  const [, kind, path] = own;
  const short = SHORT_RE.exec(ref);
  if (short !== null) {
    // An Azure DevOps work item belongs to its project, the first part of a repository's name.
    const repo = short[1] !== "" ? short[1] : kind === "azure" && short[2] === "#" ? path.split("/")[0] : path;
    return `${kind}:${repo}${short[2]}${short[3]}`;
  }
  let address;
  try {
    address = decodeURIComponent(new URL(ref).pathname).replace(/\/+$/, "");
  } catch {
    return null;
  }
  for (const [pattern, named] of ADDRESSES[kind]) {
    const found = pattern.exec(address);
    if (found !== null) return `${kind}:${named(found[1], found[2])}`;
  }
  return null;
}
