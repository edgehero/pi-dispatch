import { test } from "node:test";
import { checkLedgerCache } from "./helpers/ledger-cache.mjs";

test("2,000 pairs of same-length atomic rewrites preserve the latest spend on the real filesystem", checkLedgerCache);
