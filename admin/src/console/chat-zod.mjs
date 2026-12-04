/**
 * Issue #1191: zod, which the AI SDK checks each streamed part with, probes once for eval (`new Function`) when a schema
 * is built, unless told it may not compile one; under the console's CSP (`script-src 'self'`) that probe is a reported
 * violation, though it is caught. The AI SDK builds its schemas as it loads, so this is imported by the chat's bundle
 * before the AI SDK (`chat-client.mjs`'s first import), and zod never probes.
 */
import { config } from "zod";

config({ jitless: true });
