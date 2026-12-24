# agent-apis-starter

## 0.3.6

### Patch Changes

- 479ac9c: Use `@criptonlabs/agent-apis-core` and `@criptonlabs/agent-apis-xrpl` 0.7.4. The XRPL payment verify waits up to 15 seconds, since the API now searches the full ledger history.

## 0.3.5

### Patch Changes

- 7362ea5: Use `@criptonlabs/agent-apis-core`, `@criptonlabs/agent-apis-xrpl` and `@criptonlabs/agent-apis-solana` 0.7.3. Their tools now refuse fields that they do not know instead of dropping them.

## 0.3.4

### Patch Changes

- 4a18fcd: Read the values of a question without guessing. Destination tags are found in more forms (`etiqueta de destino 7`, `tag #7`, `destination tag is 7`); the amount is the number of its asset, not the first one; the delivered and the spent asset keep their places; sales are no longer answered as purchases; and periods such as `last week` fill the window. The agent asks for a value with two readings (`1.000`, `10,5`, an unknown `USD`, an x402 amount in tokens instead of base units), and names the parts of the question that it does not use.
- eadba26: Never share out the two addresses of a payment by their order. The verbs (`A pays B`, `B receives`, `sent by A`, `A paga a B`) and the field names (`payer`, `payTo`, `origen`, `destino`) now tell who pays and who is paid; before, `x402 preflight: A pays B` and `verify payment: A paid B` swapped them. When nothing tells, the agent asks. A number after `invoice`, `ledger` or `at` is no longer taken as the amount, an amount such as `half of 10`, `5 RLUSD twice` or `ten RLUSD` is asked for, `side: sell` is read as a sale, and `this month` or a second account is named as not used.

## 0.3.3

### Patch Changes

- 935a92b: Fix payments that swapped who pays and who is paid when a question named the addresses with words such as `to wallet … from wallet …` or `a la cartera … desde la cartera …`. `sent by`, `paid by`, `enviado por` and `pagado por` now mark who pays, and the agent asks for both addresses when the question does not tell them apart.

## 0.3.2

### Patch Changes

- 8a28f39: Use `@criptonlabs/agent-apis-core`, `@criptonlabs/agent-apis-xrpl` and `@criptonlabs/agent-apis-solana` 0.7.2.

## 0.3.1

### Patch Changes

- 0b65394: Use `@criptonlabs/agent-apis-core`, `@criptonlabs/agent-apis-xrpl` and `@criptonlabs/agent-apis-solana` 0.7.1.

## 0.3.0

### Minor Changes

- e7bb6cc: Read the question catalog that the API serves. A question or chat run fetches the signed catalog once at start (3 s timeout, stopped by Ctrl+C), checks its signature against the keys pinned in `@criptonlabs/agent-apis-core`, caches it in `.cache/`, and takes only its texts (titles, examples, keywords and input descriptions) for the question types the starter already knows. Plans, routes and conclusions never change, and the bundled catalog stays the fallback. A refused catalog prints one line on `err`, and the JSON view adds a `catalog` member (`served`, `cache` or `bundled`). `NOTICE` now names Orbi and excludes its artwork and the Criptonlabs logos from the Apache License. Uses `@criptonlabs/agent-apis-core`, `@criptonlabs/agent-apis-xrpl` and `@criptonlabs/agent-apis-solana` 0.7.0.

## 0.2.1

### Patch Changes

- b74b63c: The question catalog (version 2) corrects four input descriptions to the stablecoins and constraints the API accepts and replaces one token example.
- 112b252: The catalog file check now refuses a question type that lists the same profile twice.

## 0.2.0

### Minor Changes

- 73e4087: Guide the conversation: questions are matched against a catalog of question types grouped by topic, and a question with no match gets three suggested questions. The chat has five commands (`/help`, `/topics`, `/cancel`, `/back`, `/exit`), answers a greeting in its own language in a terminal, and can show its terminal text in English or Spanish through `AGENT_LANGUAGE`. Missing inputs are asked with a format line and up to three attempts, optional inputs can be skipped with Enter, and Esc or Ctrl+C at a prompt cancels the turn without leaving the chat. `--list` groups the question types by topic and `--list --routes` adds their routes. The JSON view adds a `suggestions` member. A labelled evaluation set and `pnpm evaluate` check the matching accuracy against its recorded baseline.

### Patch Changes

- 73e4087: Use `@criptonlabs/agent-apis-xrpl` and `@criptonlabs/agent-apis-solana` 0.6.3.

## 0.1.0

### Minor Changes

- e1ffbd6: First release: a TypeScript starter for AI agents that ask the Criptonlabs Agent APIs about the XRP Ledger and Solana, with a styled terminal view, a plain view and a JSON view.
