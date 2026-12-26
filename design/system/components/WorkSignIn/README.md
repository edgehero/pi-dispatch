Signing in, and the access and error pages: one-time link, viewer, read-only, restart needed, 404 and 503; remembered browsers.

**Built by #1362**, part of #1352: `/login`, `/login/code`, the error pages, and Remembered browsers on `/settings/access`. As built, the code is one field of eight characters, as `pi-dispatch-console link` prints it, and the heading says Sign in to the console, since the page before signing in names no deployment.

**How a person uses it.**
- **Sign in**: on this computer (approve in the terminal), the sign-in code, or a pasted token, folded. Remember this browser.
- **Access and error pages**: each in one sentence with its way back. Error pages keep the sidebar.
- **Remembered browsers**: forget one, or sign everyone out after a preview.

**Panels.** `p-wsi-card`, `p-wsi-states`, `p-wsi-browsers`.

**The server provides.** The sign-in routes, the device code, the token check, remembered devices, roles.

**Why it works this way.** It replaces SignIn, AccessStates, ErrorPage and DevicesScreen. The sign-in page is the one page outside the shell.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
