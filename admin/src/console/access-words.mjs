/** The commands of this console's tokens, for a person on its machine (issue #1362): a token's value is printed there once, never on a page. */
export const DEFAULT_CONSOLE_COMMANDS = Object.freeze([
  ["pi-dispatch-console", "token", "add", "--name", "<name>", "--role", "operator|viewer|agent"],
  ["pi-dispatch-console", "token", "rotate", "--name", "<name>"],
  ["pi-dispatch-console", "token", "revoke", "--name", "<name>"],
]);
