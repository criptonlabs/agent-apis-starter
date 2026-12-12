---
"agent-apis-starter": minor
---

Read the question catalog that the API serves. A question or chat run fetches the signed catalog once at start (3 s timeout, stopped by Ctrl+C), checks its signature against the keys pinned in `@criptonlabs/agent-apis-core`, caches it in `.cache/`, and takes only its texts (titles, examples, keywords and input descriptions) for the question types the starter already knows. Plans, routes and conclusions never change, and the bundled catalog stays the fallback. A refused catalog prints one line on `err`, and the JSON view adds a `catalog` member (`served`, `cache` or `bundled`). `NOTICE` now names Orbi and excludes its artwork and the Criptonlabs logos from the Apache License. Uses `@criptonlabs/agent-apis-core`, `@criptonlabs/agent-apis-xrpl` and `@criptonlabs/agent-apis-solana` 0.7.0.
