System > Settings: every setting as a control, with notifications, integrations, connections and backup.

**Built by #1362**, part of #1352: `/settings`, its sections each at an address of its own. As built, Notifications runs a machine's script for a failed job alone, until #1326 adds when a person is needed, and Backup is a page of its own. What jobs hold is a section of its own (#1311).

**How a person uses it.**
- **Sections** on the left: General, Notifications, Integrations, Connections, Access, Secrets, Updates, Backup, Audit log.
- **General** (#1325, #1293): the default view, relative times, live transcripts and update looks as switches, never variables.
- **Notifications** (#1326): the hook script each host runs on a failure or when a person is needed, and its last results. pi-dispatch ships no transport.
- **Integrations** (#1323, #1264): known tools added in one Confirm; OAuth tools through the host's broker.
- **Connections** (#1265): the GitHub App made in the browser, GitLab through a token, Forgejo and Azure DevOps to connect, and folders with no forge, whose tasks pi-dispatch keeps itself.
- **Backup** (#1322): Back up now and Restore as buttons that run the checked commands on the host. The preview of a backup says what stops, the running jobs (wait or interrupt), whether the sessions are in it, which entries are secret, and whether it is the full set or this machine's own files. The preview of a restore says what comes back, what fires again and what under-counts, and refuses a backup of a newer release.

**Panels.** `p-wse-general`, `p-wse-notify`, `p-wse-integrations`, `p-wse-connections`, `p-wse-backup`.

**The server provides.** The settings the console writes with its usual preview, Confirm, audit row and undo.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
