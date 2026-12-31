Settings > Access, calm: who can get in, and what may each of them do?

**Built (#1722, part of #1675).** It took the place of the section Access of WorkSecurity, on the same address. An invitation works for a day, only its button uses it, and it can be taken back (#1734). A viewer's access is ended here, behind the preview every change has; an operator's and an agent's token are made, renewed and ended on the host, so Rotate and Revoke say the command there.

**How a person uses it.**
- **Who can get in**: people and agents, with their role in words, and when they were last here. Rotate gives a new secret. Revoke ends it at once.
- **What each may do** is a table of ticks, with the names of your own people and not of roles.
- **Limits for agents**: only a person changes them.
- **Handling requests for you (#1736)**: which session may read your requests and answer or withdraw one on your word, for which projects, how much a day and until when. Stop ends it at once. The form under it has everything off, and says what the grant can't do.
- **Invite someone (#1734)** makes a link for a person who may look along. It says first what they will see, it works once and for a day, and it can be taken back while nobody opened it. What they see is WorkViewerCalm.
- **Revoke** opens its preview.
- **The rest of it**: browsers that stay signed in, and signing everyone out.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wacs-who`, `p-wacs-may`, `p-wacs-agents`, `p-wacs-req`, `p-wacs-rest`, `p-wacs-inv`, `p-wacs-rev`, `p-wacs-xreq`, `p-wacs-xwho`, `p-wacs-xag`, `p-wacs-xbr`.

**The server provides.** As before (#1362): the names and roles of the tokens file, what the environment lets an agent do, and the remembered browsers. New here: when each was last here, from the audit log.

**Why it works this way.** What a role may do was a paragraph under the table.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaced has a way here, which reach.py checked until that card went.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
