One starter's page: its README, what it sets up, its files, and the form whose preview shows every file the Confirm writes.

**How a person uses it.**
- **Its README**: what it does, a typical day, what it needs, what it sets up, its desk, what to connect, and undoing it.
- **What it sets up**: each part, when it runs, its flow, its role and its cap per run, and its desk with its day hold.
- **Apply it**: where the work lives (a forge and a repository, a folder on this computer, or both), the parts to leave out and the optional ones to add, and a lower day cap. The preview shows a diff of each file: the triggers and desks, the project, its cap and the starter's files; a clash is refused before anything is written.
- **Its files**: what the Confirm writes to `starters/<name>/`, by path and size.

**Panels.** `p-starter-readme`, `p-starter-parts`, `p-starter-apply`, `p-starter-files`.

**The server provides.** The starter's own files, and the preview and Confirm of `starter-apply`: each write re-checked against the preview, a later refused write taking the earlier ones back, a ledger so Undo is exact.

**Who sees what.** Operators apply. Viewers read the README, the parts and the files.

**Why it works this way.** One preview for everything keeps a starter from landing half applied. Never overwriting by name means applying one cannot change what a person already runs, and two starters can sit side by side, sharing a project when they share a repository or folder.

**Decided** (Rob, 5 Dec): flows go into the deployment's `starters/` folder through each trigger's `skillsDir`; roles are `strong` and `cheap`, `explorer` taking cheap; each starter sets a small project day cap; no starter wires in an MCP server.

**Fixture note.** The page shows Dev team over this release's own starter.
