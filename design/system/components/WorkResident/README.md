An always-on automation's own page: its status line, the page it writes with questions waiting on you, messages to and from it, the pages it keeps, what it did, what it gets and its spend.

**Planned (#1352).** Not built. A feature of the old layout kept whole in the one layout: the owner decided on 9 Dec that no feature is removed.

**How a person uses it.**
- **Status line**: live or not, its beat, restarts, today's money, its segment; one more sentence when its state holds it (a crash loop, a refusal, a pause).
- **Needs you** (#1462): first, and only when something waits. Its question in full, as WorkNeedsYou draws it on a task: this page is its home. The same item is a row on Home and a card on the board, and answering on any of them settles all three. Its priority, In short, pi suggests and each choice's effect come with #1462; a question that carries only its text and choices (#1166) still shows, with nothing more.
- **Its page**: drawn from the file it writes: its summary and numbers, and what was answered today; an answer goes to its read-only inbox.
- **Messages** (#1266): Message it opens a box with its own preview; the message reaches its read-only inbox through its worker, as data. The thread shows each message and its state (queued, delivered, answered with the answer under it, withdrawn, refused), and messages to and from another resident when both entries name each other. Each message gets one answer. Withdraw takes a message back while it waits, and after delivery removes its file, which it may have read. A viewer sees counts and states; an agent only counts: a message is a person's.
- **Pages it keeps**, **What it did**, **What it gets**, **Spend** in segments.
- **Forge read** (#1263): a model side holds no forge token; its worker reads an item its feed names (title, body and comments), scrubs it and hands it over marked as text from outside, at most 30 an hour.
- **Pause** needs no Confirm; **Resume** does.

**Panels.** `p-wrs2-you`, `p-wrs2-page`, `p-wrs2-messages`, `p-wrs2-feed`, `p-wrs2-pages`, `p-wrs2-gets`, `p-wrs2-spend`.

**The server provides.** The resident's state and beat, its page.json and pages (#1162, #1164), its questions and inbox (#1166), its messages and their thread (#1266), items its worker read for it (#1263), segments and spend, its entry.

**Why it works this way.** It keeps ResidentPage and ResidentDetail whole, as an automation of the kind Always on.

**Added for #1462.** Its question drawn by the Needs you item, in full, in place of rows of its own, as the owner asked on 14 Dec.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
