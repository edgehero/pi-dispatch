/**
 * A CHOICE OF ONE PROVIDER IS ONE WORD, wherever it goes between a form, a plan, an Undo and a line: null for none, a login's id, `only:<id>` for that login and no
 * other, or `group:<name>` for the logins of a group. The two marks end in a colon, which is in no login's id (issue #1778, login-limits.mjs).
 */
const ONLY = "only:", GROUP = "group:";
export const onlyChoice = (id) => `${ONLY}${id}`;
export const groupChoice = (name) => `${GROUP}${name}`;
/** What a level's two fields say of `provider`, as that one word. */
export function choiceWord(level, provider) {
  const own = (map) => (map !== null && typeof map === "object" && Object.hasOwn(map, provider) ? map[provider] : undefined);
  const only = own(level?.onlyLogins), login = own(level?.logins);
  return only === true ? (login === undefined ? null : onlyChoice(login)) : typeof only === "string" ? groupChoice(only) : login ?? null;
}
/** And back: `{ login, only, group }`, `login` null where the choice names none by itself. */
export const choiceParts = (word) => ({ login: word === null || word.startsWith(GROUP) ? null : word.startsWith(ONLY) ? word.slice(ONLY.length) : word, only: word?.startsWith(ONLY) === true, group: word?.startsWith(GROUP) ? word.slice(GROUP.length) : null });
/** A choice as a line names it: only its login, or a group. */
export const choiceSaid = (word) => { const { login, only, group } = choiceParts(word); return group !== null ? `the group ${group}` : only ? `only ${login}` : login; };
