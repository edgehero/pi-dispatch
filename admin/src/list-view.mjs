/**
 * Central lists as the console reads and changes them (`INT-ROADMAP-STATE` "Central lists", the worker's
 * roadmap-lists.mjs): their declarations, written only by the console's list actions (list-actions.mjs), and each
 * list's roadmap, through the roadmap store's list namespace (the lock, the audit row in `PI_LOGS_DIR/roadmaps/` first,
 * the compare and set). The console writes projects.json, so a confirm's read (`keep: true`) keeps the drop of a
 * project the file no longer names (`keepDrops`), with the note a person sees; a preview's read never writes, and
 * neither does a page's (the Lists tab and the fleet's Timeline read with `keep: false`, so a GET writes nothing).
 *
 * Every answer is an object: `{ unreadable }` where Valkey did not answer (never read as "no list"), and a write's
 * outcome passed on for the action to say.
 */
import { listCurrentOf, makeRoadmapLists, readListBoard } from "@edgehero/pi-dispatch/roadmap-lists";
import { makeRoadmapListStore } from "@edgehero/pi-dispatch/roadmap-store";

const codeOf = (error) => (typeof error?.code === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(error.code) ? error.code : "error");

/** `store` the projects' roadmap store (their facts and roadmaps, which a list's items are read from), `audit` the roadmap audit. */
export function makeListsService({ redis, audit, store, host = "console", now = () => Date.now() }) {
  // Two readers of one store: `kept` writes the drop of a project the file no longer names (a page's read, an edit's
  // confirm); `peek` never writes, so a preview writes nothing (actions.mjs).
  const kept = makeRoadmapLists({ redis, audit, host, keepDrops: true, now });
  const peek = makeRoadmapLists({ redis, audit, host, keepDrops: false, now });
  const lists = kept;
  const listStore = makeRoadmapListStore({ redis, audit, host });
  const guarded = async (fn) => {
    try {
      return await fn();
    } catch (error) {
      return { unreadable: codeOf(error) };
    }
  };
  const kindOf = (role) => (role === "agent" ? "agent" : "person");
  return {
    /** `{ ids }`: every declared list's id. */
    ids() {
      return guarded(async () => ({ ids: await lists.ids() }));
    },
    /**
     * Every declared list, for the Lists tab and the fleet's Timeline: `{ lists: [{ id, list, current? }] }` in id order,
     * `list` its declaration with every project projects.json no longer names left out (`{ corrupt: true }` for one that
     * does not decode), and with `lanes` its record as the planners take it (`listCurrentOf`: null for one that does not
     * decode). A page's read: it never writes, so a GET keeps no drop (`peek`); a confirm's read does.
     */
    all({ projectIds = null, lanes = false } = {}) {
      return guarded(async () => {
        const got = await Promise.all((await peek.ids()).map(async (id) => {
          const { list } = await peek.readWithText(id, { projectIds });
          if (list === null) return null;
          if (list.corrupt) return { id, list: { corrupt: true } };
          return { id, list, ...(lanes && { current: listCurrentOf(await listStore.current(id), id) }) };
        }));
        return { lists: got.filter((row) => row !== null) };
      });
    },
    /** `{ list, text }`: list `id`'s declaration (null for none, `{ corrupt }`) and its stored text, an edit's basis. */
    declaration(id, { projectIds = null, keep = false } = {}) {
      return guarded(() => (keep ? kept : peek).readWithText(id, { projectIds }));
    },
    /** Everything a change to list `id` is judged against (`readListBoard`), with its newest log rows. */
    read(id, { projectIds = null, logRows = 10, keep = false } = {}) {
      return guarded(async () => {
        const board = await readListBoard({ lists: keep ? kept : peek, listStore, store, id, projectIds });
        if (!board.list) return board;
        return { ...board, log: await listStore.log(id, logRows) };
      });
    },
    add(list, by, role = "person") {
      return guarded(() => lists.add(list, { by, role: kindOf(role) }));
    },
    edit(id, list, expected, by, role = "person") {
      return guarded(() => lists.edit(id, list, { expected, by, role: kindOf(role) }));
    },
    remove(id, expected, by, role = "person") {
      return guarded(() => lists.remove(id, { expected, by, role: kindOf(role) }));
    },
    /** Write a person's (or an agent's) roadmap of list `id` over the one whose id was `expectedId`: the store's outcome. */
    write(id, { roadmap, expectedId, by, row, touched = [], role = "person" }) {
      return guarded(() => listStore.write(id, { roadmap, expectedId, writer: { kind: kindOf(role), by }, row, now: now(), touched }));
    },
    pin(id, ref, lane, by, role = "person") {
      return guarded(async () => {
        await listStore.pin(id, ref, lane, { by, role: kindOf(role), now: now() });
        return { ok: true };
      });
    },
    unpin(id, ref, by, role = "person") {
      return guarded(async () => {
        await listStore.unpin(id, ref, { by, role: kindOf(role), now: now() });
        return { ok: true };
      });
    },
  };
}
