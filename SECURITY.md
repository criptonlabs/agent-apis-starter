# Security policy

Report vulnerabilities in this starter or in the Criptonlabs kits it uses (`@criptonlabs/agent-apis-xrpl` and `@criptonlabs/agent-apis-solana`) through the SDK repository's GitHub private vulnerability reporting: open the [Security tab](https://github.com/criptonlabs/agent-apis-sdk/security) and choose **Report a vulnerability**. The full policy is in the [SDK security policy](https://github.com/criptonlabs/agent-apis-sdk/blob/main/SECURITY.md).

Do not report a vulnerability in a public issue, pull request or discussion.

Never include real seeds, private keys or tokens in a report. Use throwaway testnet or devnet keys if a key is needed to reproduce.

## What the starter does to protect you

- **Secrets stay in the environment.** The XRP Ledger payer seed (`CRIPTON_XRPL_PAYER_SEED`), the Solana payer key (`CRIPTON_SOLANA_PAYER_KEY`), the credit token (`clc_...`, `CRIPTON_CREDITS_TOKEN`) and `LLM_API_KEY` go in `.env` or your shell, never in code, a committed file or a command-line argument. `.env` and every `.env.*` file except `.env.example` are ignored by Git, and `.env.example` holds no secret. The agent never prints `LLM_API_KEY` or a credit token, and a question or `--input` value that looks like a seed, a key or a token is refused before the rules and the model and is sent nowhere. A secret glued to a prefix such as `seed=` is found too. A start refusal that would repeat a value you gave (an unknown flag, `--type`, `--profile`, `--mode` or `AGENT_PROFILE`, an `--input` name, or an `--input` without `=`) names only the kind of secret when the value looks like one, never the value, and cuts any other echoed value to 64 characters.
- **Payment is opt-in, with caps.** By default the agent uses the free tier, with no wallet, and signs nothing. Paying per call on either network needs `CRIPTON_TIER=pro`, that network's payer, `CRIPTON_MAX_PER_CALL` (each call) and `CRIPTON_SESSION_BUDGET` (one budget for both networks, in nominal units: 1 RLUSD = 1 USDC = 1 EURC). A call priced above a cap is refused before anything is signed. The caps do not limit prepaid credits: with a credit token, the agent's plans can spend the whole credit balance. The agent never submits a transaction and never buys credits.
- **Escaped text.** Every text from the API, the catalog or your input is printed with its control, format and line-separator characters escaped as `\uXXXX`, so it cannot hide characters or break a line where the terminal shows none. The model's text is never printed: the model only chooses a question type, and each answer is a fixed template over the API's fields.
- **Secret scanning.** `.gitleaks.toml` adds rules for the payer keys of both networks, for credit tokens and for LLM keys, and CI runs gitleaks with them.

Use a dedicated wallet with a low balance on each network. See the README's [Security](README.md#security) section for the full list.
