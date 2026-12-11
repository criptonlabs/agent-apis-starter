# agent-apis-starter

## 0.2.0

### Minor Changes

- 73e4087: Guide the conversation: questions are matched against a catalog of question types grouped by topic, and a question with no match gets three suggested questions. The chat has five commands (`/help`, `/topics`, `/cancel`, `/back`, `/exit`), answers a greeting in its own language in a terminal, and can show its terminal text in English or Spanish through `AGENT_LANGUAGE`. Missing inputs are asked with a format line and up to three attempts, optional inputs can be skipped with Enter, and Esc or Ctrl+C at a prompt cancels the turn without leaving the chat. `--list` groups the question types by topic and `--list --routes` adds their routes. The JSON view adds a `suggestions` member. A labelled evaluation set and `pnpm evaluate` check the matching accuracy against its recorded baseline.

### Patch Changes

- 73e4087: Use `@criptonlabs/agent-apis-xrpl` and `@criptonlabs/agent-apis-solana` 0.6.3.

## 0.1.0

### Minor Changes

- e1ffbd6: First release: a TypeScript starter for AI agents that ask the Criptonlabs Agent APIs about the XRP Ledger and Solana, with a styled terminal view, a plain view and a JSON view.
