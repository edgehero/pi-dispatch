Settings > What jobs hold: the model relay on each host, forge tokens with their scope and end, what each automation's jobs hold, and today's revocations.

**Planned (#1311).** Not built. Drawn in the one layout #1352 decided on 9 Dec.

**How a person uses it.**
- **Model keys stay on the hosts**: each relay and its jobs; a subscription's lease; a provider the relay does not serve.
- **Forge tokens**: per attempt, what it may do and when it ends; tokens that cannot be revoked say so.
- **What each automation's jobs hold**, **Revoked today**.

**Panels.** `p-wcr-relay`, `p-wcr-forge`, `p-wcr-autos`, `p-wcr-log`.

**The server provides.** The host relay, job tokens, forge token issue and revoke records (#1311).

**Why it works this way.** A person can see at a glance that no job holds a key longer than it runs.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
