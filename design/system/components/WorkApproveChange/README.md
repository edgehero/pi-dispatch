A change to a protected file: what it is for, what it can reach, its lines, and one press that applies it to the branch.

**Built by #1571**, on a task's page and in Needs you (`admin/src/console/protected-change-part.mjs`), measured on github.com on 24 Dec. It works on GitHub, and is off until an automation names the gate and the merge App has Workflows. Decided by the owner on 22 Dec: pi-dispatch applies it after a person's Confirm. On another forge pi asks a person to copy a patch, as before.

**How a person uses it.**
- **One screen**: the question in pi's words, three facts pi-dispatch worked out, the lines, and three answers: Approve and apply, Ask for something else, Decline.
- **What it can reach** says what is new in the file: a permission, a secret, something from outside. A file it cannot read this way says Not checked.
- **Approve and apply** opens a preview, then adds one commit with exactly those lines, with the person's name in it. Take it back works until the merge.
- **How it travels**: pi proposes, it is checked, a person sees it, it is applied, its checks run, pi goes on. It stands under the request in place of How an answer travels. A change that does not fit goes back to pi and never reaches a person.
- **In Needs you**: a row under Approve a change, and what a viewer reads of it.
- **Every state**: the file changed first, it does not fit, another file, something else, declined, no permission, nobody can say whether it was applied, a question on the same task, somebody pushed over it, a take back that stopped, a file that can be run, a long change, a read-only console, another forge.

**Panels.** `p-wac-ask`, `p-wac-preview`, `p-wac-done`, `p-wac-reach`, `p-wac-how`, `p-wac-where`, `p-wac-states`.

**The server provides.** The proposed lines on the branch's head, what they ask for that the file did not have, the commit they make and the audit row (#1571). The list of protected files is the merge grant's floor, with `mergeFloor` once #1315 adds it.

**Why it works this way.** A person's part is to read a few lines and say yes. Copying a patch and pushing it is a program's work. pi never gets the right to push these files, so the person's yes stays the only way in.

**It is a request on a task's page**, not a page of its own, and a row in Needs you. Needs you has no Approve for it: its lines are not there.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
