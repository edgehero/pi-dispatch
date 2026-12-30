System > Fleet > Add a machine: what do I run there?

**Planned (#1762).** Not built. It takes the place of WorkHostAdd once it is, on the same address, and that card goes.

**How a person uses it.**
- **One line to copy**, and that is the page. It has the address of this machine and a code that works once, for an hour.
- **The script** looks if Docker or Podman is there, installs the release that this console runs, gets the settings, and starts pi-dispatch as a service. It asks nothing and needs no root. Read the script first is beside Copy.
- **The page sees it come**, and then asks the one thing that a script can't know: which subscriptions and keys it may use.
- **The first time** it asks whether other machines may reach this one, since that opens an address. Its queue starts again, which takes a few seconds. For a server somewhere else both stand on one VPN, and the address there is the one to choose.
- **When it does not come** the page has the three reasons, and a new line.
- **Do it by hand** is still there, for Windows and for who wants it.

**Panels.** `p-whac-line`, `p-whac-term`, `p-whac-then`, `p-whac-let`, `p-whac-stuck`, `p-whac-states2`, `p-whac-s1`, `p-whac-s2`, `p-whac-s3`, `p-whac-s4`, `p-whac-states`.

**The server provides.** What WorkHostAdd has today, and secrets that are sealed to a machine's own key. New are the code, the script, and the settings that a new machine gets by it.

**Why it works this way.** The owner on 29 Dec: adding a host should be extremely simple, like a Git runner, just a script that runs on another computer or server. It had four steps, a form, and a file to edit with a password in it.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
