<p align="center">
  <img src=".github/assets/banner.svg" alt="Criptonlabs Agent APIs starter: an AI agent template for XRPL and Solana that shows each route and its cost first" width="100%">
</p>

<h1 align="center">Criptonlabs Agent APIs starter</h1>

<p align="center">
  A template for an AI agent that answers questions about the XRP Ledger and Solana with data from the <a href="https://api.criptonlabs.com">Criptonlabs Agent APIs</a>. It uses the <a href="https://github.com/criptonlabs/agent-apis-sdk/tree/main/packages/xrpl"><code>@criptonlabs/agent-apis-xrpl</code></a> and <a href="https://github.com/criptonlabs/agent-apis-sdk/tree/main/packages/solana"><code>@criptonlabs/agent-apis-solana</code></a> kits, shows its plan and cost before any request, works with any OpenAI-compatible LLM, and, by default, pays nothing and signs nothing. The full guide is on the <a href="https://criptonlabs.com/sdk/docs/">documentation site</a>.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@criptonlabs/agent-apis-xrpl"><img alt="@criptonlabs/agent-apis-xrpl" src="https://img.shields.io/npm/v/@criptonlabs/agent-apis-xrpl?style=flat-square&amp;logo=npm&amp;logoColor=white&amp;label=xrpl%20kit"></a>
  <a href="https://www.npmjs.com/package/@criptonlabs/agent-apis-solana"><img alt="@criptonlabs/agent-apis-solana" src="https://img.shields.io/npm/v/@criptonlabs/agent-apis-solana?style=flat-square&amp;logo=npm&amp;logoColor=white&amp;label=solana%20kit"></a>
  <a href="https://github.com/criptonlabs/agent-apis-starter/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/criptonlabs/agent-apis-starter/ci.yml?branch=main&amp;style=flat-square&amp;logo=githubactions&amp;logoColor=white&amp;label=CI"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/github/license/criptonlabs/agent-apis-starter?style=flat-square&amp;color=blue"></a>
  <a href="https://nodejs.org"><img alt="Node.js" src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fcriptonlabs%2Fagent-apis-starter%2Fmain%2Fpackage.json&amp;query=%24.engines.node&amp;label=node&amp;style=flat-square&amp;logo=nodedotjs&amp;logoColor=white&amp;color=5FA04E"></a>
  <a href="https://pnpm.io"><img alt="pnpm 12" src="https://img.shields.io/badge/pnpm-12-F69220?style=flat-square&amp;logo=pnpm&amp;logoColor=white"></a>
  <a href="https://www.typescriptlang.org"><img alt="TypeScript strict" src="https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&amp;logo=typescript&amp;logoColor=white"></a>
  <a href="https://www.conventionalcommits.org"><img alt="Conventional Commits" src="https://img.shields.io/badge/Conventional_Commits-1.0.0-FE5196?style=flat-square&amp;logo=conventionalcommits&amp;logoColor=white"></a>
  <a href="https://github.com/changesets/changesets"><img alt="Versioned with changesets" src="https://img.shields.io/badge/versioned_with-changesets-4B32C3?style=flat-square"></a>
  <a href="https://github.com/gitleaks/gitleaks"><img alt="Secrets scanned with gitleaks" src="https://img.shields.io/badge/secrets-gitleaks-2EA44F?style=flat-square"></a>
  <a href="https://github.com/criptonlabs/agent-apis-starter/commits/main"><img alt="Last commit" src="https://img.shields.io/github/last-commit/criptonlabs/agent-apis-starter?style=flat-square&amp;logo=git&amp;logoColor=white"></a>
</p>

<p align="center">
  <a href="https://modelcontextprotocol.io"><img alt="MCP servers from the kits" src="https://img.shields.io/badge/MCP-kit_servers-000000?style=flat-square&amp;logo=modelcontextprotocol&amp;logoColor=white"></a>
  <a href="https://www.x402.org"><img alt="x402 pay-per-call" src="https://img.shields.io/badge/x402-pay--per--call-1F6FEB?style=flat-square"></a>
  <a href="https://ai-sdk.dev"><img alt="Vercel AI SDK tools" src="https://img.shields.io/badge/Vercel_AI_SDK-tools-000000?style=flat-square&amp;logo=vercel&amp;logoColor=white"></a>
  <a href="https://ai-sdk.dev/providers/openai-compatible-providers"><img alt="Any OpenAI-compatible LLM" src="https://img.shields.io/badge/OpenAI--compatible-LLM-412991?style=flat-square"></a>
  <a href="https://xrpl.org"><img alt="XRP Ledger, RLUSD" src="https://img.shields.io/badge/XRP_Ledger-RLUSD-23292F?style=flat-square&amp;logo=xrp&amp;logoColor=white"></a>
  <a href="https://solana.com"><img alt="Solana, USDC or EURC" src="https://img.shields.io/badge/Solana-USDC_%7C_EURC-9945FF?style=flat-square&amp;logo=solana&amp;logoColor=white"></a>
</p>

<p align="center">
  <a href="https://github.com/criptonlabs/agent-apis-starter/generate"><img alt="Use this template" src="https://img.shields.io/badge/Use_this_template-2EA44F?style=flat-square&amp;logo=github&amp;logoColor=white"></a>
  <a href="https://criptonlabs.com/sdk/docs/"><img alt="Documentation site" src="https://img.shields.io/badge/Documentation-read_the_guide-0F766E?style=flat-square"></a>
</p>

<p align="center">
  <img src=".github/assets/terminal.svg" alt="pnpm agent in a color terminal: Orbi the mascot, the Plan section with each API route and its cost, then the Answer and Cost sections, the Repeat line and the disclaimer" width="100%">
</p>

<p align="center">
  <a href="#meet-orbi">Meet Orbi</a> ·
  <a href="#documentation">Documentation</a> ·
  <a href="#quickstart">Quickstart</a> ·
  <a href="#run-the-agent">Run the agent</a> ·
  <a href="#question-types">Question types</a> ·
  <a href="#settings">Settings</a> ·
  <a href="#other-llms">Other LLMs</a> ·
  <a href="#mcp-clients">MCP clients</a> ·
  <a href="#pay-per-call">Pay per call</a> ·
  <a href="#prepaid-credits">Prepaid credits</a> ·
  <a href="#customize">Customize</a> ·
  <a href="#security">Security</a>
</p>

## Meet Orbi

<p align="center">
  <img src=".github/assets/orbi.svg" alt="Orbi, a teal pixel-art ring with one eye, on a dark background; the eye changes from idle to working to done" width="192">
</p>

Orbi is the starter's terminal mascot: a small pixel-art ring drawn beside the status line in the styled view. Its eye shows what the agent is doing:

- **idle**: no plan is running: Orbi waits for a question, or a turn ended without an answer.
- **working**: Orbi runs the plan, one step at a time.
- **done**: Orbi has answered.

Orbi is only a picture: it reads nothing and decides nothing. The image above cycles through the three states, and it stays still on idle when the system asks for reduced motion. The plain and JSON views have no Orbi.

## Documentation

The [documentation site](https://criptonlabs.com/sdk/docs/) covers the starter and both kits in more depth than this README:

- [Quickstart](https://criptonlabs.com/sdk/docs/quickstart.html): your copy, live data with no key, the LLM and your first question.
- [From question to receipt](https://criptonlabs.com/sdk/docs/how-it-works.html): how a question becomes a plan, its requests and its answer.
- [Settings, LLMs and MCP](https://criptonlabs.com/sdk/docs/configure.html): settings and `.env`, other LLMs and MCP clients.
- [Examples](https://criptonlabs.com/sdk/docs/examples.html): XRPL and Solana questions, running a type directly, JSON for other programs and kit code.
- [Terminal, plain and JSON](https://criptonlabs.com/sdk/docs/views.html): the three views.
- [Quota, x402 and credits](https://criptonlabs.com/sdk/docs/payments.html): the free quota, pay per call and prepaid credits.
- [Security](https://criptonlabs.com/sdk/docs/security.html): secrets, what the model sees, payments, untrusted text and the network.
- [Question types, flags, exit codes](https://criptonlabs.com/sdk/docs/reference.html): the reference.

The kits have their own pages: the [XRPL kit](https://criptonlabs.com/sdk/docs/xrpl.html) and the [Solana kit](https://criptonlabs.com/sdk/docs/solana.html).

## Quickstart

Press **Use this template**, clone your copy, then run these two commands. They need Node.js 24.11 or newer (`.nvmrc` has 26) and [pnpm 12](https://pnpm.io/installation). No key, no wallet, no `.env`.

```bash
pnpm install
pnpm quickstart
```

`pnpm quickstart` makes one free call per network: the XRP Ledger fee tiers (`/v1/xrpl/fee`) and the Solana network health (`/v1/solana/health`). It prints both answers as one JSON object, with one member per network:

```text
{
  "xrpl": { ... },
  "solana": { ... }
}
```

Each answer has a `meta` object that says how fresh the data is. When a call fails, the command prints one line for that network on stderr, such as `XRP Ledger: <code>: <message>`, prints the answer of the other network, and exits with code 1. If the free daily quota is spent, the line holds the code `rate-limited` and the retry delay in seconds, and one more line says how to go on: pay per call, buy prepaid credits at `https://api.criptonlabs.com/credits`, or wait until 00:00 UTC (see [Pay per call](#pay-per-call) and [Prepaid credits](#prepaid-credits)). The code is in `src/quickstart.ts`.

## Run the agent

1. Run the guided set-up:

   ```bash
   pnpm configure
   ```

   It asks where the LLM runs (OpenRouter with a free key, a model on your computer such as Ollama, or another OpenAI-compatible endpoint), then the key, which is not shown while you type, the model id, the [profile](#profiles) and the language of the terminal text (`AGENT_LANGUAGE`: the system's, English or Spanish; see [Settings](#settings)). It writes `.env` and sets its mode to 600. Then it makes one free API request and one LLM request, to check both. It never turns payment on and never asks for a seed or a credit token. Press Ctrl+C at any question to stop without changes. On a first run the language question reads `Choose a language, 1 to 3 [1]: `; the bracket shows the current choice. It comes after the menu `1) From the system (LC_ALL, LANG)`, `2) English` and `3) Español`. A run that works ends like this:

   ```text
   Saved .env.
   API: ok
   LLM: ok
   Paid modes are optional: see "Pay per call" and "Prepaid credits" in README.md.
   Ready. Run: pnpm agent
   ```

   You can run it again at any time: Enter keeps every value, lines you did not change stay as they are, and it asks before it changes a value that is not empty. If a check fails, `.env` is kept and the command exits with a non-zero code. Fix the cause, or wait a minute if the service is busy, then run it again. It needs an interactive terminal.

   To set up by hand instead, get a free key at [openrouter.ai/settings/keys](https://openrouter.ai/settings/keys), copy the example environment file, and put the key in `LLM_API_KEY`:

   ```bash
   cp .env.example .env
   ```

2. Ask a question. The examples use public mainnet accounts. Use your own addresses for a real check.

   ```bash
   pnpm agent "What is the XRPL fee now?"
   pnpm agent "Is Solana healthy?"
   pnpm agent "¿Cuál es la comisión de xrpl ahora?"
   pnpm agent "Show the trust lines of rhub8VRN55s94qWKDv6jmDy1pUykJzF3wq"
   pnpm agent "Prepare a payment of 10 XRP from rvYAfWj5gh67oV6fW32ZzP3Aw4Eubs59B to rhub8VRN55s94qWKDv6jmDy1pUykJzF3wq with tag 12345"
   ```

   The last one prints an unsigned XRPL payment. The agent never signs or submits it: check it in your own wallet before you sign it. To sign and submit, read [Submitting payments](https://github.com/criptonlabs/agent-apis-sdk/tree/main/packages/xrpl#submitting-payments) and [Submitting transfers](https://github.com/criptonlabs/agent-apis-sdk/tree/main/packages/solana#submitting-transfers) in the kits' documentation.

`.env` is ignored by Git. Variables already set in your shell win over the file. The agent starts without an LLM key: the rules and the options need none. A question that the rules cannot resolve then goes straight to the options, after this line:

```text
The model was not asked: set an LLM key or a local endpoint with `pnpm configure`.
```

### How a question is answered

The agent answers one question at a time, on either network. It does not let a model call tools. Each question goes through three steps:

1. **Rules.** Keyword and format rules, in English or Spanish, choose a question type of the catalog and find its inputs in the question: addresses, assets, amounts, hashes and tags. An XRPL address or a Solana address also decides the network. A value that can be read in two ways, such as `1.000`, `10,5`, an unknown `USD` or `5 XRP` in an x402 check that takes drops, is asked for and never guessed; without an interactive terminal the run ends with the names of those inputs.
2. **Model.** Only when the rules find no single type, one LLM request asks the model to choose a type from the list, with inputs that appear in the question. The model's text is never printed.
3. **Options.** When neither finds one type, the agent lists up to 9 options, each with its routes and cost, and you choose one. When no question type is a candidate at all, an interactive terminal shows no menu: it prints `I found no question type for that. Try one of these:`, three example questions and a line that says how to go on, and the turn ends. In a chat that line is `Type /topics to see every question, or /help.`; on the command line it is ``List the question types with `pnpm agent --list` and run one with `pnpm agent --type <id>`.`` `None of these` in a menu ends the turn the same way. A pipe or `--json` prints ``No question type was chosen. List the question types with `pnpm agent --list` and run one with `pnpm agent --type <id>`.`` instead.

Then the agent prints the plan: the type, each API route with its cost, the network, how the type was chosen, the inputs, and a `--type` command that repeats the plan without the model. A line before it names the parts of your question that the plan does not use, and another one says when you name a test network. Then the plan runs, with no confirmation. The answer is a fixed template over the fields of the API's responses, never the model's text.

By default the agent reads the free routes and signs nothing. No plan submits a transaction or buys credits.

```mermaid
flowchart LR
  q["Question"] --> chk{"Holds a secret or is too long?"}
  chk -->|"yes"| refused["Refused, nothing sent"]
  chk -->|"no"| rules["Rules"]
  rules -->|"one type"| plan["Plan: each route and its cost"]
  rules -->|"none or a tie"| model["Model: one choice from the type list"]
  rules -->|"no LLM set"| options["Options: you choose"]
  model -->|"one type"| plan
  model -->|"no single type"| options
  options --> plan
  plan --> run["Run: each step's kit tool"]
  run --> api["api.criptonlabs.com"]
  run --> answer["Answer: template over the API's fields"]
  answer --> receipt["API requests and their cost, then the disclaimer"]
```

### The plan and its cost

The plan goes to stderr before any request of the plan. For example, on the free tier:

```text
Plan: xrpl.prepare_payment (Unsigned XRPL payment, prepared)
- /v1/xrpl/payment-readiness free (daily quota)
- /v1/xrpl/paths free (daily quota)
- /v1/xrpl/fee free (daily quota)
Network: xrpl
Chosen by: rules
Inputs: source=rvYAfWj5gh67oV6fW32ZzP3Aw4Eubs59B, destination=rhub8VRN55s94qWKDv6jmDy1pUykJzF3wq, asset=XRP, amount=10, destinationTag=12345
Repeat: pnpm agent --type xrpl.prepare_payment --input source=rvYAfWj5gh67oV6fW32ZzP3Aw4Eubs59B --input destination=rhub8VRN55s94qWKDv6jmDy1pUykJzF3wq --input asset=XRP --input amount=10 --input destinationTag=12345
```

- `Chosen by` is `rules`, `model`, `you` (an option you chose) or `--type`. The model's choice is not guaranteed to be the same each time, so the `Repeat:` line gives the flags that run the same plan without it. A value with a space or a shell character is written in single quotes.
- Check the inputs before you rely on the answer: they are what the plan will send.
- The cost of each route comes from the API at run time; no price is written in the starter. On the free tier every route shows `free (daily quota)`. With `CRIPTON_TIER=pro`, the agent reads the API's price index (`GET /v1/pro/requirements`, free, with no credential) at most once per run, and each route shows its credit debit per denomination and its per-call price in the route network's currencies, such as `credits: <denomination> <debit>; per call: <amount> RLUSD` on XRPL or `per call: <amount> USDC or <amount> EURC` on Solana. That read comes before the first plan or option line that needs a cost, so it is the one request that may precede the plan; it is not a data request, and the requests block does not list it. A route the index does not list, or an index that cannot be read, shows `cost not known`.

While the plan runs, stderr gets one trace line per step: the tool name, then `ok` or the error code, such as `xrpl_fee: ok`. A paid call adds what it paid, such as `(paid <amount> RLUSD on <network>)`.

When the turn ends, stdout gets, in this order:

1. The conclusion: the type's template filled with the API's fields. A prepare type adds the unsigned transaction exactly as the kit returned it, under `Unsigned transaction (<tool>):`.
2. What the [mode](#modes) adds.
3. The API requests of the turn and what each cost, as the next block shows.
4. When the daily quota or the prepaid credits refused a request, one line that says how to go on.
5. The disclaimer: this agent only shows data from the Criptonlabs API and cannot give investment, financial, legal or tax advice. It ends every turn, also a turn that failed.

The requests block lists each data request of the turn, a tool's own requests included, in the order in which they ended; the price index read is not in it. A turn that made no request prints `API requests: none.` For example:

```text
API requests:
- /v1/xrpl/payment-readiness: no charge
- /v1/xrpl/paths: no charge
- /v1/xrpl/fee: no charge
```

Each route line ends with one of these:

- `no charge`: a free route.
- `paid <amount> <currency> on <network>`: a per-call payment, as its receipt gives it. There is no sum: each receipt is shown.
- `prepaid credits`: the request was paid with credits.
- `cost not known`: the request may have cost something and its outcome is not certain. It is never shown as `no charge`.

A request that failed has `failed, ` before its cost. When a request of the turn was paid with credits, one more line follows: `Prepaid credits spent: <amounts>. Left: <amounts>.` See [Prepaid credits](#prepaid-credits) for how it is counted.

### Modes

The mode says what follows the conclusion:

| Mode       | What follows the conclusion                                                                    |
| ---------- | ---------------------------------------------------------------------------------------------- |
| `minimal`  | Nothing                                                                                        |
| `balanced` | The fields the template used, one line each: `<route> <path>: <value>`                         |
| `extended` | Each response of the plan in full, under `Response (<route>):`, every row of a series included |

A prepare type's unsigned transaction is printed in every mode. A refusal or a failure prints no fields and no responses. The mode comes from `--mode`, else from the profile.

### Profiles

A profile limits the question types that the rules, the model, the options and `--list` consider, and sets the default mode. `--type` may still name any type. The [catalog](#question-types) lists the profiles of each type.

| Profile        | Question types                                                           | Default mode |
| -------------- | ------------------------------------------------------------------------ | ------------ |
| `general`      | Every question type on both networks.                                    | `balanced`   |
| `analyst`      | Accounts, tokens, transactions, AMM pools and network state.             | `extended`   |
| `market`       | XRP Ledger order books, DEX quotes, slippage, paths and arbitrage.       | `balanced`   |
| `payments`     | Payment readiness, fees, unsigned payments and payment checks.           | `balanced`   |
| `stablecoins`  | Stablecoin registry checks, pegs, liquidity stress, supply and FX basis. | `balanced`   |
| `operations`   | Network health and its history, the latest ledger or slot, and fees.     | `minimal`    |
| `verification` | Payment checks, address kinds, domain access, token hygiene and expiry.  | `balanced`   |

The profile comes from `--profile`, else from `AGENT_PROFILE`, else `general`.

### Flags

`pnpm agent --help` prints:

```text
Usage: pnpm agent [question] [flags]
  --type <id>             run this question type, with no model
  --input <name>=<value>  an input of the type (repeatable; needs --type)
  --profile <profile>     the question types to consider and the default mode: general, analyst, market, payments, stablecoins, operations or verification
  --mode <mode>           what follows the answer: minimal, balanced or extended
  --json                  print one JSON document per question and never ask
  --list                  list the question types
  --routes                with --list, also print each type's routes
  --help                  show this help
```

- `--list` prints the profile's question types grouped by topic: a heading with the topic and its number of types, such as `Network (10)`, then each type as its id and title, with an `Example:` question on the line under it. `--routes` adds a `Routes:` line under each type, with its API routes. In a terminal the topics, titles and examples are in the output language ([Settings](#settings)); off a terminal they are in English, and `--list --json` prints the same English text listing, never a JSON document. `--help` and `--list` send no request.
- `--type` skips the rules and the model and sends no LLM request. `--input` splits at its first `=`, so a value may hold `=`. The question's values fill the inputs that `--input` leaves empty. Each value is checked by its kind before any request.
- An unknown flag, an unknown `--type`, `--profile` or `--mode` value, `--input` without `--type`, an input the type does not have, or `--type`, `--profile`, `--mode` or one `--input` name given twice refuses the start with one line on stderr, before any request. So does `--routes` without `--list` (`--routes needs --list.`), and an `--input` value that fails its check: `Invalid value for the input <name> of <id>: <format line>`, where the format line says what the input accepts and gives an example. The value itself is never printed.

For example:

```bash
pnpm agent --list --profile payments
pnpm agent --list --routes
pnpm agent --type xrpl.account_lines --input address=rhub8VRN55s94qWKDv6jmDy1pUykJzF3wq
pnpm agent --profile operations "Is the network healthy?"
pnpm agent --mode extended "What is the latest Solana slot?"
```

`pnpm agent --list --routes` begins like this:

```text
Network (10)
  xrpl.fee                   XRPL fee tiers and congestion
                             Example: What is the XRPL fee right now?
                             Routes: /v1/xrpl/fee
  xrpl.network_health        XRPL network health
                             Example: Is XRPL healthy right now?
                             Routes: /v1/xrpl/network/health
```

A missing required input is asked in an interactive terminal, and checked: the prompt is the input's description followed by `:`, and a value that fails its check is not repeated. The agent prints the format line (what the input accepts, then `Example: ...`) and asks again. A value that looks like a secret or is over 2,000 characters is refused and counts too. At the third invalid value the agent leaves the question with `Three values were not valid, so this question was left.`, then prints the three example questions and the line that says how to go on. The same limit applies at the option prompt. An empty line asks again and does not count as a value. After the required inputs, the agent offers each optional input the question did not give, with `(optional, Enter to skip)` after its description, also with `--type` in a terminal. Without a terminal, the agent names the missing input and stops with no request:

```text
Missing inputs for xrpl.account_lines: address.
```

### JSON output

`--json` prints exactly one JSON document per question on stdout, on one line, and nothing else there. It never asks: options and missing inputs are members of the document, with exit code 2. stderr keeps the same lines as the plain view. In a chat, each non-blank line gives one document. `--help` and `--list` ignore `--json`: `--list --json` prints the English text listing, never a document. A refused start prints its line on stderr and no document, and so does a command or an unknown command (see [Chat](#chat)).

Every document has these members, in this order, with `null` where they do not apply: `type`, `network`, `chosen_by`, `inputs`, `plan`, `conclusion`, `transaction`, `fields`, `responses`, `calls`, `credits`, `invitation`, `options`, `missing_inputs`, `error`, `disclaimer`, `suggestions` and `catalog`. `suggestions` holds three example questions, in English, on a turn with no candidate and on a greeting, and is `null` in every other document. `catalog` says where the question types came from: `served` (the API, this run), `cache` (the saved copy in `.cache/`) or `bundled` (the file in `src/catalog/`). The question itself is never a member. For example:

```bash
pnpm agent --json "Show the trust lines"
```

```text
{"type":"xrpl.account_lines","network":"xrpl","chosen_by":"rules","inputs":{},"plan":null,"conclusion":null,"transaction":null,"fields":null,"responses":null,"calls":[],"credits":null,"invitation":null,"options":null,"missing_inputs":["address"],"error":null,"disclaimer":"This agent only shows data from the Criptonlabs API. It cannot give investment, financial, legal or tax advice.","suggestions":null,"catalog":"bundled"}
```

### Exit codes

| Code | A question on the command line                                                                                                                                                                                                                                                                             |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0    | Answered: a conclusion, or a refusal that the API gave and the template explains; or a greeting, or a command that needs no answer (`/help`, `/topics`, `/exit`, `/cancel` and `/back`)                                                                                                                    |
| 1    | Failed or refused: a failed request, an LLM failure, a refused question, a plan stopped before a step, or a refused start (a flag, `--routes` without `--list`, `LLM_API_KEY`, `LLM_BASE_URL`, `AGENT_HISTORY_TURNS`, `AGENT_PROFILE`, `AGENT_LANGUAGE`, a `CRIPTON_*` setting or an `--input` value)      |
| 2    | A choice or an input is needed and cannot be asked (no terminal, or `--json`); a cancelled turn (Esc, `/cancel`, `/exit` or Ctrl+C at a prompt); the limit of three invalid values; an unknown command; a question that is only an Esc character; or no question type was found (`None of these` included) |

A chat ends with 0.

### Chat

`pnpm agent` with no question, or a blank one, opens a chat. End it with `/exit` or Ctrl+D (Ctrl+Z, then Enter, on Windows). Blank lines are skipped. Each turn prints what a question prints. When a turn fails, the chat goes on.

The plain chat opens with one line on stderr: `Chat started. Type /help for the commands. End it with /exit or Ctrl+D (Ctrl+Z, then Enter, on Windows).` The styled chat shows a hint under the status line instead: `/help for commands · Ctrl+D to quit`, and `Ask another question, /help, or Ctrl+D to quit` after a turn.

A line that starts with `/` is a command. There are five, in English whatever the language, with no aliases:

| Command   | At the chat prompt                    | At an input or option prompt                    |
| --------- | ------------------------------------- | ----------------------------------------------- |
| `/help`   | Lists the commands                    | Prints what the prompt accepts, then asks again |
| `/topics` | Lists the questions, grouped by topic | The same listing, then the same prompt          |
| `/cancel` | `Nothing to cancel.`                  | Leaves the question: `Cancelled.`               |
| `/back`   | `Nothing to go back to.`              | Goes back to the previous input (see below)     |
| `/exit`   | Ends the chat                         | Leaves the question, then ends the chat         |

At the chat prompt and on the command line, any other line that starts with `/` prints `Unknown command. Commands: /help, /topics, /cancel, /back, /exit.` At an input or option prompt it is a value like any other, and fails its check if the input does not accept it. A command and an unknown command are never sent to the model, never kept in the history, never echoed, and they print no cost line, no disclaimer and no JSON document. Esc then Enter at a prompt also cancels the question.

A greeting (`hi`, `hello`, `hey`, `hola` or `buenas`, in any case, with or without a leading `¡` or `¿` and trailing `!`, `.`, `,` or `?`) is not a question: the agent answers with a short hello, three example questions and the commands, and sends no request. When no question type is a candidate, the agent prints the same kind of three examples (see [How a question is answered](#how-a-question-is-answered)).

When the agent needs an input, the prompt shows the input's description, and `(optional, Enter to skip)` for an optional one. A value that fails its check prints the format line with an example, and the agent asks again; the third invalid value ends the question. `/back` goes to the previous input. At the first input it goes back to the option menu when the type came from it, and otherwise it cancels the question; at the option prompt it cancels (`Cancelled.`). A rejected value is never printed.

In a chat over piped input, a line that holds only a number chooses that option of the previous turn, when that turn ended with options and the number is one of them. Any other line is a new question.

When a question reaches the model, the request also holds the last `AGENT_HISTORY_TURNS` questions of the chat that got a type (5 by default), each with its chosen type. Every extra turn is sent again with each request, so input tokens and cost grow with it. A model with a large context can take more; as a rough guide, 20 to 50 turns already make a long chat. If the history no longer fits the model, the provider answers with its own error: restart `pnpm agent` with a smaller `AGENT_HISTORY_TURNS`.

### Terminal, plain text and JSON

The agent picks one view per run:

- **Styled**, in an interactive terminal with colors (stdin and stdout are terminals, no `--json`, `NO_COLOR` unset or empty). Orbi, the mascot, opens the run with `Ready. Ask me about XRPL and Solana.` (the networks of the profile). Each turn has a `Plan` section, one line per step as it runs, then the `Answer` and `Cost` sections, the `Repeat` line and the disclaimer. A cost of money or credits shows a receipt: one line per request, the total paid, the session budget left and the credits spent and left. Options open a menu: ↑ and ↓ move, a digit moves to that option, Enter chooses, Esc or Ctrl+C cancels the turn (`Cancelled.`), and `None of these` ends it with the guidance for a turn with no candidate. In a chat, the prompt is `ask`, with the hints of [Chat](#chat) under the status line.
- **Plain**, in a pipe, with `NO_COLOR` set, or in a terminal without colors: the lines this README shows, the plan and the trace on stderr and the rest on stdout. It asks with `Option number:`, and with the input's description and `:` for each missing input, as [Chat](#chat) describes.
- **JSON**, with `--json`, for other programs and agents: see [JSON output](#json-output).

Every text from the API, the catalog or your question is printed with its control, format and line-separator characters escaped as `\uXXXX`.

Ctrl+C asks the agent to stop, and what that means depends on where it comes:

- **While a plan runs**, a request in flight is never cut: it ends first, and its result and cost are printed. Then no later step starts (a step that did not start shows `<tool>: interrupted`), the turn ends with its cost and the disclaimer, and the run ends. A second Ctrl+C does nothing more.
- **At a prompt** (an option menu or an input question, in a terminal), it cancels the turn: `Cancelled.` The chat goes on; on the command line the exit code is 2.
- **While the model is asked**, in an interactive chat, it cancels the turn and the chat goes on. In a chat over piped input, and on the command line, it stops as in the first case.
- **At the chat prompt**, it ends the chat with 0.

## Question types

The catalog has 32 XRPL types and 15 Solana types. Their data (title, keywords, inputs, tool, fields, topic, profiles and examples) is in `src/catalog/questions.json`; `src/catalog/xrpl.ts` and `src/catalog/solana.ts` keep the answer templates, the refusals and the routes. Every type is in `general`. `pnpm agent --list` prints the same types grouped by topic, as [Flags](#flags) shows.

A question or chat run reads the API's signed question catalog once at start, and waits at most 3 seconds for it; Ctrl+C stops the wait. It keeps the answer in `.cache/`, which git ignores. From that catalog the agent takes only the texts (titles, examples, keywords and input descriptions) of the question types it already knows, and it ignores a type it has no code for. When the API answers nothing usable, the agent uses the bundled `src/catalog/questions.json`. `--help` and `--list` send no request. Two lines go on stderr:

- `The question catalog from the API was refused (<reason>).` when the catalog failed its signature or integrity checks; `<reason>` says why. The run goes on with the cache or the bundled file.
- `The API knows <n> question type(s) that need newer kits; update the @criptonlabs kits to use them.` Only in a terminal, when the API has types that the installed kits cannot run.

| Type                        | Network | Topic               | What it answers                                        | Routes                                                         | Profiles                        |
| --------------------------- | ------- | ------------------- | ------------------------------------------------------ | -------------------------------------------------------------- | ------------------------------- |
| `xrpl.fee`                  | xrpl    | Network             | XRPL fee tiers and congestion                          | `/v1/xrpl/fee`                                                 | general, payments               |
| `xrpl.network_health`       | xrpl    | Network             | XRPL network health                                    | `/v1/xrpl/network/health`                                      | general, analyst, operations    |
| `xrpl.health_history`       | xrpl    | Network             | XRPL network health history                            | `/v1/xrpl/health/history`                                      | general, operations             |
| `xrpl.latest_ledger`        | xrpl    | Network             | Latest validated XRPL ledger                           | `/v1/xrpl/ledger/latest`                                       | general, analyst, operations    |
| `xrpl.orderbook`            | xrpl    | Market              | XRPL order book of a currency pair                     | `/v1/xrpl/orderbook`                                           | general, market                 |
| `xrpl.slippage`             | xrpl    | Market              | XRPL slippage of a trade                               | `/v1/xrpl/slippage`                                            | general, market                 |
| `xrpl.dex_quote`            | xrpl    | Market              | XRPL DEX quote across the order book and AMM pools     | `/v1/xrpl/slippage`                                            | general, market                 |
| `xrpl.amm`                  | xrpl    | Market              | XRPL AMM pool of two assets                            | `/v1/xrpl/amm/{a}/{b}`                                         | general, analyst, market        |
| `xrpl.account_summary`      | xrpl    | Accounts and tokens | XRPL account summary                                   | `/v1/xrpl/account/{address}/summary`                           | general, analyst                |
| `xrpl.account_lines`        | xrpl    | Accounts and tokens | XRPL trust lines of an account                         | `/v1/xrpl/account/{address}/lines`                             | general, analyst                |
| `xrpl.account_transactions` | xrpl    | Accounts and tokens | Recent XRPL transactions of an account                 | `/v1/xrpl/account/{address}/transactions`                      | general, analyst                |
| `xrpl.token`                | xrpl    | Accounts and tokens | XRPL token posture                                     | `/v1/xrpl/token/{asset}`                                       | general, analyst                |
| `xrpl.payment_readiness`    | xrpl    | Payments            | XRPL payment readiness                                 | `/v1/xrpl/payment-readiness`                                   | general, payments               |
| `xrpl.paths`                | xrpl    | Payments            | XRPL payment paths and source amounts                  | `/v1/xrpl/paths`                                               | general, market                 |
| `xrpl.prepare_payment`      | xrpl    | Payments            | Unsigned XRPL payment, prepared                        | `/v1/xrpl/payment-readiness`, `/v1/xrpl/paths`, `/v1/xrpl/fee` | general, payments               |
| `xrpl.address_kind`         | xrpl    | Verification        | Kind of an XRPL address                                | `/v1/xrpl/address/{address}/kind`                              | general, verification           |
| `xrpl.stablecoin`           | xrpl    | Stablecoins         | XRPL stablecoin check against the registry             | `/v1/xrpl/stablecoin/{asset}`                                  | general, stablecoins            |
| `xrpl.mpt`                  | xrpl    | Accounts and tokens | XRPL multi-purpose token                               | `/v1/xrpl/mpt/{mpt_issuance_id}`                               | general, analyst                |
| `xrpl.payment_verify`       | xrpl    | Verification        | XRPL payment verification                              | `/v1/xrpl/payment/verify`                                      | general, payments, verification |
| `xrpl.x402_preflight`       | xrpl    | Payments            | XRPL x402 payment preflight                            | `/v1/xrpl/x402/preflight`                                      | general, payments               |
| `xrpl.domain_eligibility`   | xrpl    | Verification        | XRPL permissioned domain eligibility                   | `/v1/xrpl/domain/{domain_id}/eligibility`                      | general, verification           |
| `xrpl.account_offers`       | xrpl    | Accounts and tokens | Open XRPL offers of an account                         | `/v1/xrpl/account/{address}/offers`                            | general, analyst, market        |
| `xrpl.account_commitments`  | xrpl    | Accounts and tokens | XRPL account commitments and deletion blockers         | `/v1/xrpl/account/{address}/commitments`                       | general, analyst                |
| `xrpl.market_pressure`      | xrpl    | Market              | XRPL market pressure of a currency pair                | `/v1/xrpl/metrics/pressure`                                    | general, market                 |
| `xrpl.peg`                  | xrpl    | Stablecoins         | XRPL stablecoin peg status                             | `/v1/xrpl/metrics/peg`                                         | general, stablecoins            |
| `xrpl.fx_basis`             | xrpl    | Stablecoins         | XRPL stablecoin FX basis                               | `/v1/xrpl/metrics/fx-basis`                                    | general, stablecoins            |
| `xrpl.arbitrage`            | xrpl    | Market              | XRPL arbitrage gaps between the AMM and the order book | `/v1/xrpl/metrics/arbitrage`                                   | general, market                 |
| `xrpl.liquidity_stress`     | xrpl    | Stablecoins         | XRPL liquidity stress of a registry stablecoin         | `/v1/xrpl/metrics/liquidity-stress`                            | general, market, stablecoins    |
| `xrpl.network_metrics`      | xrpl    | Network             | XRPL network metrics: fees and burn                    | `/v1/xrpl/metrics/network`                                     | general, operations             |
| `xrpl.network_history`      | xrpl    | Network             | XRPL network metrics by day                            | `/v1/xrpl/metrics/network-history`                             | general, operations             |
| `xrpl.amm_flow`             | xrpl    | Market              | XRPL AMM liquidity flow and yield                      | `/v1/xrpl/metrics/amm-flow`                                    | general, analyst, market        |
| `xrpl.book_trend`           | xrpl    | Market              | XRPL order book trend by hour                          | `/v1/xrpl/metrics/book-trend`                                  | general, market                 |
| `solana.latest_slot`        | solana  | Network             | Latest Solana slot                                     | `/v1/solana/slot/latest`                                       | general, analyst, operations    |
| `solana.network_health`     | solana  | Network             | Solana network health                                  | `/v1/solana/health`                                            | general, analyst, operations    |
| `solana.health_history`     | solana  | Network             | Solana network health history                          | `/v1/solana/health/history`                                    | general, operations             |
| `solana.token`              | solana  | Accounts and tokens | Solana token posture                                   | `/v1/solana/token/{mint}`                                      | general, analyst                |
| `solana.transfer_readiness` | solana  | Payments            | Solana SOL or token transfer readiness                 | `/v1/solana/transfer-readiness`                                | general, payments               |
| `solana.prepare_transfer`   | solana  | Payments            | Unsigned Solana SOL or token transfer, prepared        | `/v1/solana/transfer-readiness`                                | general, payments               |
| `solana.address_kind`       | solana  | Verification        | Kind of a Solana address                               | `/v1/solana/address/{address}/kind`                            | general, verification           |
| `solana.stablecoin`         | solana  | Stablecoins         | Solana stablecoin check against the registry           | `/v1/solana/stablecoin/{mint}`                                 | general, stablecoins            |
| `solana.payment_verify`     | solana  | Verification        | Solana payment verification                            | `/v1/solana/payment/verify`                                    | general, payments, verification |
| `solana.fee_readiness`      | solana  | Payments            | Solana fee readiness of an account                     | `/v1/solana/account/{address}/fee-readiness`                   | general, payments               |
| `solana.token_hygiene`      | solana  | Accounts and tokens | Solana token account hygiene                           | `/v1/solana/account/{address}/token-hygiene`                   | general, verification           |
| `solana.x402_preflight`     | solana  | Payments            | Solana x402 payment preflight                          | `/v1/solana/x402/preflight`                                    | general, payments               |
| `solana.transaction_expiry` | solana  | Verification        | Solana transaction expiry                              | `/v1/solana/transaction/expiry`                                | general, verification           |
| `solana.fee_regime`         | solana  | Network             | Solana fee regime                                      | `/v1/solana/metrics/fee-regime`                                | general, operations             |
| `solana.stablecoin_supply`  | solana  | Stablecoins         | Solana stablecoin supply change                        | `/v1/solana/metrics/stablecoin-supply`                         | general, stablecoins            |

`xrpl.prepare_payment` and `solana.prepare_transfer` print an unsigned transaction. The model may name one of them, but it never runs one: you see it, or the rules' tied types, as options to choose from.

## Settings

| Variable              | Default                        | Meaning                                                                                  |
| --------------------- | ------------------------------ | ---------------------------------------------------------------------------------------- |
| `LLM_API_KEY`         | none                           | Key for the LLM endpoint. Not needed for a local endpoint, or for the rules and `--type` |
| `LLM_BASE_URL`        | `https://openrouter.ai/api/v1` | OpenAI-compatible endpoint                                                               |
| `LLM_MODEL`           | set in `src/llm-settings.ts`   | Model id                                                                                 |
| `AGENT_HISTORY_TURNS` | `5`                            | Earlier questions sent with each request to the model, in a chat                         |
| `AGENT_PROFILE`       | `general`                      | The [profile](#profiles). `--profile` wins over it                                       |
| `AGENT_LANGUAGE`      | the system's                   | The language of the terminal text: `en` or `es`                                          |

An empty value counts as unset. `pnpm configure` writes these values, `AGENT_LANGUAGE` included. The `CRIPTON_*` variables are in [Pay per call](#pay-per-call) and [Prepaid credits](#prepaid-credits); `CRIPTON_API_URL` changes the API base URL of both kits and of the price index.

The agent refuses to start, with one line on stderr and no request, when:

- `LLM_API_KEY` holds a space, a line break or a non-ASCII character (the line never shows the key);
- `LLM_BASE_URL` points to the Criptonlabs API host, `api.criptonlabs.com`, on any port, or to the host and port of `CRIPTON_API_URL`, where the key and your questions would go to the API (the line never shows the URL);
- `LLM_BASE_URL` uses plain `http` to a host other than `localhost`, `127.0.0.1` or `[::1]`;
- `AGENT_HISTORY_TURNS` is not a positive integer, or `AGENT_PROFILE` is not a profile;
- `AGENT_LANGUAGE` is not `en` or `es` (`Unknown AGENT_LANGUAGE: <value>`).

A refusal that repeats a value you gave (an unknown flag, an unknown `AGENT_PROFILE` or `AGENT_LANGUAGE`, `--profile`, `--mode` or `--type`, an `--input` name, or an `--input` without `=`) names only the kind of secret, and nothing of the value, when the value holds what looks like a secret, also when it is glued to a prefix such as `seed=`. Any other value is shown cut to 64 characters.

`AGENT_LANGUAGE` must be exactly `en` or `es`, in lower case. When it is empty or unset, `LC_ALL` and then `LANG` decide: a value that starts with `es` gives Spanish, any other gives English. Only the output of a terminal follows it: the hints, the prompts, the format lines, the guidance, the `--list` listing and the option titles. Output that is not a terminal (a pipe, with or without `NO_COLOR`) and `--json` stay in English. So do the plan, the trace, the answer, the cost, the disclaimer, the refusals and errors, `--help` and the model's request. The commands are in English in both languages. In a terminal, a greeting is answered in its own language (`hola` in Spanish, `hi` in English), whatever the setting; off a terminal or with `--json`, in English.

The default endpoint is OpenRouter, with a model whose id ends in `:free`. At the time of writing, OpenRouter limits those models to 20 requests per minute, and to 50 per day, or 1,000 per day after you buy at least 10 credits. Only a question that the rules cannot resolve sends a request to the model. The default model is named in `src/llm-settings.ts`.

## Other LLMs

Set `LLM_BASE_URL`, `LLM_API_KEY` and `LLM_MODEL` in `.env`. The endpoint must implement OpenAI Chat Completions with `tools`: the model answers by calling one tool, `choose_question_type`.

The vendor details below (keys, plans, limits, model sizes) are as each vendor documented them at the time of writing, and they change: check the vendor's own page before you rely on them.

| Endpoint             | `LLM_BASE_URL`                                             | Key                                                                   | Notes                                                                                        |
| -------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| OpenRouter (default) | `https://openrouter.ai/api/v1`                             | Free account key                                                      | `:free` models, with the limits above                                                        |
| Ollama, local        | `http://localhost:11434/v1`                                | None                                                                  | Free and private. Example model: `gemma4`                                                    |
| Ollama cloud         | `https://ollama.com/v1`                                    | Key from [ollama.com/settings/keys](https://ollama.com/settings/keys) | Pay per token, no free allowance. Example model: `gpt-oss:120b`                              |
| Groq                 | `https://api.groq.com/openai/v1`                           | Key from the Groq console                                             | Has a free plan; your limits are on the limits page of your account                          |
| OpenAI               | `https://api.openai.com/v1`                                | Paid key                                                              | Some newer models need the Responses API for tool calling, which this agent does not use     |
| Anthropic            | `https://api.anthropic.com/v1/`                            | Claude Console API key                                                | Anthropic describes this layer as meant for testing and comparing models, not for production |
| Google Gemini        | `https://generativelanguage.googleapis.com/v1beta/openai/` | Gemini API key                                                        | Function calling is supported                                                                |

For example, with local Ollama (no key):

```bash
ollama pull gemma4
```

```text
LLM_BASE_URL=http://localhost:11434/v1
LLM_MODEL=gemma4
```

At the time of writing, `gemma4` is a 6.6 GB download with tool support, and `qwen3.8:27b` (18 GB, tools too) is a larger choice for a powerful machine.

- The agent sends requests without a key only when `LLM_BASE_URL` points to `localhost`, `127.0.0.1` or `[::1]`. A keyless server elsewhere on your network takes any placeholder key, over `https`.
- At the time of writing, Ollama uses a 4k context when the machine has less than 24 GiB of VRAM. That can be too small for the list of question types that each request holds. Raise it with `OLLAMA_CONTEXT_LENGTH=64000 ollama serve`, or with the context slider in the Ollama app.
- In direct requests to Ollama cloud, use the model names that `https://ollama.com/api/tags` lists. The `:cloud` names are for the local Ollama app.

## MCP clients

Use the kits' tools inside an MCP client, with no LLM key and no code. The client runs both kits' MCP servers from this clone's own install, and its model calls the tools. The free tier needs no wallet and no account.

```json
{
  "mcpServers": {
    "xrpl": {
      "command": "pnpm",
      "args": ["exec", "agent-apis-xrpl", "mcp"],
      "env": { "CRIPTON_TIER": "free" }
    },
    "solana": {
      "command": "pnpm",
      "args": ["exec", "agent-apis-solana", "mcp"],
      "env": { "CRIPTON_TIER": "free" }
    }
  }
}
```

Run `pnpm install` first: the servers use the kits and the `@modelcontextprotocol/server` version locked in `pnpm-lock.yaml`, and nothing is fetched when they start.

**Claude Desktop.** Merge the server entries above into its configuration file, with `"--dir", "<absolute path of the clone>"` before `"exec"` in each `args`, then quit Claude Desktop completely and start it again.

- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`
- Linux: `~/.config/Claude/claude_desktop_config.json`

You can also open the file from Settings, Developer, Edit Config. An app started from the desktop may not see your shell's `PATH`: if Claude Desktop cannot start `pnpm`, put the absolute path that `which pnpm` prints in `command`.

**Cursor.** This repository's `.cursor/mcp.json` already has both servers. Open the repository in Cursor.

**Claude Code.** This repository's `.mcp.json` already has both servers. Run `claude` in this directory; it asks you to approve them the first time.

### Other MCP clients

A configuration file outside the clone needs `--dir` and the clone's absolute path before `exec`, as for Claude Desktop. The client details below are as each vendor documented them at the time of writing; check the vendor's page before you rely on them.

| Client               | Where                                                                                                                                    | Format                                                                                                                                                                                                                                                  |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| VS Code with Copilot | `.mcp.json` at the workspace root, offered by MCP: Add Server when the experimental setting `chat.mcp.workspaceRootConfig.enabled` is on | `mcpServers`, with `"type": "stdio"` in each entry: the committed `.mcp.json` has none, so add it in a configuration of your own outside the repository. VS Code's reference calls `.vscode/mcp.json` (key `servers`) deprecated for new Copilot setups |
| Codex CLI            | `~/.codex/config.toml`, or `.codex/config.toml` in a trusted project                                                                     | TOML: an `[mcp_servers.<name>]` table with `command`, `args` and `env`; or `codex mcp add`                                                                                                                                                              |
| Gemini CLI           | `~/.gemini/settings.json`, or `.gemini/settings.json` in the project                                                                     | The `mcpServers` object above                                                                                                                                                                                                                           |
| Windsurf             | Cascade, MCP menu, Open MCP config file (`~/.codeium/windsurf/mcp_config.json` in the stable build)                                      | The `mcpServers` object above                                                                                                                                                                                                                           |
| ChatGPT              | Connects to remote servers by URL (SSE or streaming HTTP); its documentation lists no stdio support                                      | Does not run these local servers. The API hosts a free MCP server at `https://api.criptonlabs.com/mcp` (streamable HTTP)                                                                                                                                |

For Codex CLI, the same servers as TOML tables:

```toml
[mcp_servers.xrpl]
command = "pnpm"
args = ["--dir", "<absolute path of the clone>", "exec", "agent-apis-xrpl", "mcp"]

[mcp_servers.xrpl.env]
CRIPTON_TIER = "free"

[mcp_servers.solana]
command = "pnpm"
args = ["--dir", "<absolute path of the clone>", "exec", "agent-apis-solana", "mcp"]

[mcp_servers.solana.env]
CRIPTON_TIER = "free"
```

### Paid mode

To use the paid tier from an MCP client, set `CRIPTON_TIER=pro` and add one of these to the server's `env`:

- `CRIPTON_MAX_PER_CALL`, the network's payer (`CRIPTON_XRPL_PAYER_SEED` or `CRIPTON_SOLANA_PAYER_KEY`) and `CRIPTON_SESSION_BUDGET` (the session budget is required), or
- `CRIPTON_CREDITS_TOKEN`.

Keep these values in a secret store, never in a committed file. Put paid settings (the payer secret, the caps and `CRIPTON_CREDITS_TOKEN`) only in the client's user-level configuration, outside any repository, and never in a project file: not `.mcp.json`, `.cursor/mcp.json`, `.codex/config.toml`, `.gemini/settings.json` or `.vscode/mcp.json`. `.gitignore` lists `.codex/` and `.gemini/`, so their project files are not committed by mistake. A user-level file holds its `env` in plain text: keep it private.

The user-level locations, as each vendor documented them at the time of writing:

| Client               | User-level configuration                                                                                                               |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Desktop       | Its configuration file, listed above (it is user-level only)                                                                           |
| Claude Code          | `~/.claude.json`, written by `claude mcp add --scope user`                                                                             |
| Cursor               | `~/.cursor/mcp.json` (its global configuration)                                                                                        |
| VS Code with Copilot | `~/.copilot/mcp-config.json` (or `$COPILOT_HOME/mcp-config.json`), or the profile's `mcp.json` that MCP: Open User Configuration opens |
| Codex CLI            | `~/.codex/config.toml`                                                                                                                 |
| Gemini CLI           | `~/.gemini/settings.json`                                                                                                              |
| Windsurf             | `~/.codeium/windsurf/mcp_config.json`                                                                                                  |

- The two servers are two processes, and each has its own limits. `CRIPTON_SESSION_BUDGET` is a budget per server there, not one budget for both networks as in `pnpm agent`: set on both servers, they may spend up to twice its value together.
- With `CRIPTON_CREDITS_TOKEN`, no cap applies: the client's model can spend the whole credit balance.
- Do not add `CRIPTON_TOPUP_MAX` and `CRIPTON_TOPUP_BUDGET`, or the `CRIPTON_XRPL_SEND_*` and `CRIPTON_SOLANA_SEND_*` limits: with them, the kits give the client's model a tool that buys credits or one that signs and submits payments.

## Pay per call

Optional. It spends real money, on mainnet only: RLUSD on the XRP Ledger, USDC or EURC on Solana. A test-network payer (`CRIPTON_XRPL_NETWORK=testnet` or `CRIPTON_SOLANA_NETWORK=devnet`) against the public API gets `no-supported-payment-option`.

By default nothing is paid, and `pnpm configure` never turns payment on. To let the agent pay for calls, set these in `.env`, with the payer of each network you want to pay on:

```text
CRIPTON_TIER=pro
CRIPTON_MAX_PER_CALL=0.08
CRIPTON_SESSION_BUDGET=0.50
CRIPTON_XRPL_PAYER_SEED=
CRIPTON_SOLANA_PAYER_KEY=
```

- `CRIPTON_XRPL_PAYER_SEED` is the seed of the XRPL wallet that pays in RLUSD. `CRIPTON_SOLANA_PAYER_KEY` is the secret key of the Solana wallet that pays (base58, or a JSON array of 64 integers); it pays in USDC, or in EURC with `CRIPTON_SOLANA_PAY_ASSET=EURC`. With `CRIPTON_TIER=pro`, a network that has neither its payer nor a credit token cannot pay, and its requests fail with `payment-disabled`. Use a dedicated wallet with a low balance. The keys stay in the environment: never in a file you commit, never in a command-line argument.
- `CRIPTON_SESSION_BUDGET` is one budget for both networks: every payment on either network counts toward it, in nominal units (1 RLUSD = 1 USDC = 1 EURC). It is the most a whole run may spend. Without it the agent refuses to start, and a value that is not a positive decimal refuses the start too.
- `CRIPTON_MAX_PER_CALL` caps each call, on each network: a call priced above it is refused before anything is signed.
- Both caps are your own limits, and the values above are examples set low: prices change, and the API reports them at run time.
- A paid call's trace line carries what it paid, such as `(paid <amount> USDC on <network>)`, and the requests block lists what each request paid. In the styled view, the receipt also shows the session budget left.
- Optional: `CRIPTON_XRPL_WS_URL` points the XRPL payer at your own node, and `CRIPTON_SOLANA_RPC_URL` the Solana payer at your own RPC.
- To stop paying, unset `CRIPTON_TIER`. A credit token works only with the pro tier, so unset the token as well.

## Prepaid credits

Optional. Credits are bought once and spent over many calls, without signing a payment for each one. One credit token serves the routes of both networks.

To spend credits, set these in `.env`:

```text
CRIPTON_TIER=pro
CRIPTON_CREDITS_TOKEN=
```

A credit token with the free tier is refused. The token is a secret: environment only, never a command-line argument.

You buy a bundle yourself. The agent has no tool that buys credits. Buy on the API's credits page, [https://api.criptonlabs.com/credits](https://api.criptonlabs.com/credits), or run the kit's `topup` command in a terminal, outside the agent, from this clone: `pnpm exec` runs the kit of the clone's locked install, and nothing is fetched. The command reads no `.env`, so the payer secret must be in that shell's environment. Read it with `read -rs` (bash or zsh): paste the value at the silent prompt and press Enter. It is never typed on a command line and never kept in the shell's history.

On the XRP Ledger, it pays in RLUSD with the wallet of `CRIPTON_XRPL_PAYER_SEED`:

Run this block first, in the terminal where you will buy:

```bash
read -rs CRIPTON_XRPL_PAYER_SEED && export CRIPTON_XRPL_PAYER_SEED
```

Then run the purchase in the same terminal:

```bash
CRIPTON_CLI_ALLOW_SPEND=1 pnpm exec agent-apis-xrpl topup <bundle> --max <amount>
```

On Solana, it pays with the wallet of `CRIPTON_SOLANA_PAYER_KEY`, in its configured asset, `CRIPTON_SOLANA_PAY_ASSET` (USDC, the default, pays the bundles priced in USD; EURC the bundles priced in EUR):

Run this block first, in the terminal where you will buy:

```bash
read -rs CRIPTON_SOLANA_PAYER_KEY && export CRIPTON_SOLANA_PAYER_KEY
```

Then run the purchase in the same terminal:

```bash
CRIPTON_CLI_ALLOW_SPEND=1 pnpm exec agent-apis-solana topup <bundle> --max <amount>
```

Close that terminal when you are done, or run `unset CRIPTON_XRPL_PAYER_SEED CRIPTON_SOLANA_PAYER_KEY`. `pnpm exec agent-apis-<network> topup --help` prints the command's own help, with no request.

- This spends real money. Bundle ids and prices come from the API at run time.
- The API's [prepaid credits guide](https://api.criptonlabs.com/docs/guides/prepaid.md) gives each route's debit and the approximate number of calls per bundle.
- `--max` is the cap of this purchase: a bundle priced above it is refused before anything is signed. `CRIPTON_MAX_PER_CALL` and `CRIPTON_SESSION_BUDGET` never apply to purchases.
- The command prints the credit token once. Store it in `CRIPTON_CREDITS_TOKEN` at once.
- A lost XRPL credit token cannot be recovered. A Solana wallet can get a new token for its credits with the kit's `rotate-token` command, and can spend its credits without a token through Sign-In-With-X (SIWX): see the [Solana kit's Prepaid credits section](https://github.com/criptonlabs/agent-apis-sdk/tree/main/packages/solana#prepaid-credits). Both `rotate-token` and SIWX need the optional peer `@x402/extensions`, which this starter does not install.
- The per-call caps do not limit credits: with a credit token, the agent's plans can spend the whole credit balance. Buy only what you accept to lose.

How the agent counts the credits of a turn:

- With a credit token, `pnpm agent` reads your balance once, after the first plan is printed and before its first step. A chat does not read it again: each turn starts from the balance the previous one left. That read uses one of the wallet's few daily summary reads, so each run may use one.
- After a turn, the line `Prepaid credits spent: ... Left: ...` shows, per denomination, the balance before the turn minus the lowest balance that the turn's requests reported. `Left` is that lowest balance.
- It says `Prepaid credits spent: not known` when the balance could not be read at the start, when any request of the turn has a cost that is not known, or when the balances cannot be compared. `Left` is still shown.
- Credits spent are a difference of balances, not a sum of prices. Another program that spends the same credits while a turn runs changes the balance, and the line counts that too.

## Project layout

| Path                                                          | Content                                                                                                                                                                                   |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/quickstart.ts`                                           | The key-less calls, one per network                                                                                                                                                       |
| `src/agent.ts`                                                | The agent: start-up checks, turns, chat, options and missing inputs                                                                                                                       |
| `src/terminal-mode.ts`                                        | Whether stdin and stdout are both a terminal                                                                                                                                              |
| `src/cli-args.ts`                                             | The flags and the usage text                                                                                                                                                              |
| `src/catalog/questions.json`                                  | The question types as data: titles, examples, keywords, inputs, tool, fields, topic and profiles, and the topics                                                                          |
| `src/catalog/schema.ts`, `src/catalog/load.ts`                | The schema of that file and its load-time checks: an error names the member that is wrong                                                                                                 |
| `src/catalog/xrpl.ts`, `src/catalog/solana.ts`                | The answer templates and refusals of each type, and the routes of each tool                                                                                                               |
| `src/catalog/profiles.ts`, `src/catalog/types.ts`             | The default modes and descriptions of the profiles, and the shape of a question type                                                                                                      |
| `src/dialogue/`                                               | The dialogue of the terminal and the chat: the state machine and its driver, the line classes, the message catalog (`messages.json`), the language, the suggestions and the topic listing |
| `src/resolve/`                                                | The rules, the model's choice, the options, and the checks of a question and of its inputs                                                                                                |
| `src/engine/`                                                 | The plan lines, the run of a plan, the cost of each route and the modes                                                                                                                   |
| `src/networks/`                                               | One adapter per network: the only code that imports a kit, and the joint session budget                                                                                                   |
| `src/ui/`                                                     | The plain, JSON and styled views, the keys and menus, the line readers (`line-reader.ts`), the palette and Orbi                                                                           |
| `src/configure.ts`                                            | The guided set-up: questions, `.env` writing and the two checks                                                                                                                           |
| `src/env-files.ts`, `src/env-text.ts`, `src/terminal.ts`      | `.env` reading and writing, and the set-up's terminal questions                                                                                                                           |
| `src/llm-settings.ts`, `src/llm-model.ts`                     | The LLM variables, the default endpoint and model, the start-up refusals and the LLM model                                                                                                |
| `src/api-cost.ts`                                             | The API requests of a turn and their cost, and the credits spent                                                                                                                          |
| `src/invitation.ts`                                           | The line that says how to go on when the quota or the credits run out                                                                                                                     |
| `src/agent-tools.ts`                                          | The trace line, the error codes and the disclaimer                                                                                                                                        |
| `src/chat-history.ts`, `src/kit-error.ts`, `src/printable.ts` | `AGENT_HISTORY_TURNS`, kit errors as one line, and the escaping of printed text                                                                                                           |
| `scripts/terminal-svg.ts`                                     | Draws `.github/assets/terminal.svg` from the view's own renderers (`pnpm terminal-image`)                                                                                                 |
| `scripts/orbi-svg.ts`                                         | Draws `.github/assets/orbi.svg` from Orbi's pixel grids (`pnpm orbi-image`)                                                                                                               |
| `scripts/evaluate.ts`, `scripts/evaluation.ts`                | The evaluation of the rules over a set of questions (`pnpm evaluate`)                                                                                                                     |
| `test/`                                                       | Offline tests: no network, no key. `test/fixtures/evaluation/` holds the evaluation set and its baseline                                                                                  |
| `.env.example`                                                | The LLM, history, profile, language and payment variables, with the payment lines commented                                                                                               |
| `.cursor/mcp.json`, `.mcp.json`                               | The free-tier MCP servers for Cursor and Claude Code                                                                                                                                      |
| `.gitleaks.toml`                                              | Secret rules for payer keys, credit tokens and LLM keys                                                                                                                                   |

Scripts:

```bash
pnpm quickstart
pnpm configure
pnpm agent "<question>"
pnpm test
pnpm typecheck
pnpm lint
pnpm format
pnpm terminal-image
pnpm orbi-image
pnpm evaluate
```

The TypeScript runs as it is, with Node's built-in type stripping: no build step.

## Customize

- **A question type.** Add an entry to `types` in `src/catalog/questions.json`: its id, network, topic, profiles, titles and example questions in English and Spanish, keywords, inputs with their kinds, the kit tool and the response fields that its template uses. The file is checked when the agent starts, and an error names the member that is wrong. Then add its answer template (`conclude`) to `XRPL_CODE` in `src/catalog/xrpl.ts` or `SOLANA_CODE` in `src/catalog/solana.ts`, and the routes of its tool to `XRPL_TOOLS` or `SOLANA_TOOLS` there. The tests then check it: the tool must exist in the kit's AI SDK map, the fields must exist in a recorded response under `test/fixtures/responses/<network>/`, and `test/resolve-rules.test.ts` needs an English and a Spanish example question for it. Then add its row to the catalog table in [Question types](#question-types) and update the type counts there ("32 XRPL types and 15 Solana types") and in `test/catalog.test.ts`: a test compares the table with the catalog. The kits document [the XRPL tools](https://criptonlabs.com/sdk/docs/xrpl.html#tools) and [the Solana tools](https://criptonlabs.com/sdk/docs/solana.html#tools).
- **Topics and profiles.** The `topics` of `src/catalog/questions.json` group the types in `--list`, `/topics` and the suggestions; a type's `profiles` list says which profiles consider it. `DEFAULT_MODES` and `PROFILE_DESCRIPTIONS` stay in `src/catalog/profiles.ts`.
- **Dialogue texts.** The hints, prompts, guidance, command descriptions and format lines, in English and Spanish, are in `src/dialogue/messages.json`. Titles, examples and the texts of that file are one line of plain text, with no price, no cost figure, no personal name and no emoji. The example questions of a type name assets by symbol (`XRP`, `RLUSD`, `SOL`, `USDC`, `EURC`) and hold no address, hash or signature. The tests check these rules.
- **The evaluation.** `pnpm evaluate` runs a set of questions in `test/fixtures/evaluation/` through the rules and prints how often they find the right type and its inputs, next to the recorded baseline. `pnpm evaluate --record` writes a new baseline after you change keywords or examples. `pnpm evaluate --model` also sends the questions that the rules leave open to your configured LLM. It reads `.env`, uses your key and your quota, and never runs in CI: run it yourself, when you want to compare models.
- **Prompt.** `modelInstructions` in `src/resolve/model.ts`. The program never prints the model's text, so a changed prompt cannot make the agent print advice.
- **Model.** `LLM_MODEL` in `.env`.
- **Badges.** The CI, license, Node, last commit and "Use this template" badges at the top of this README point at `criptonlabs/agent-apis-starter`. In a copy, change `criptonlabs/agent-apis-starter` in their URLs to your own repository, so they show your own repository, and set `STARTER_REPOSITORY` in `test/repository.test.ts` to the same name: the tests check these URLs.
- **Releases.** The `release` job in `.github/workflows/ci.yml` runs only on pushes to `main` of `criptonlabs/agent-apis-starter`, so it never runs in a copy. To version a copy with changesets, change the repository in that job's `if:` condition to your own, set `STARTER_REPOSITORY` in `test/repository.test.ts` to the same name, and allow GitHub Actions to create pull requests in the repository settings. Otherwise leave `.changeset/` and the job in place: the job does nothing in a copy.
- **The terminal image.** After a change to the styled view (`src/ui/render.ts`, `palette.ts` or `orbi.ts`), to the disclaimer, or to `xrpl.fee`, the type its sample shows, run `pnpm terminal-image` to draw `.github/assets/terminal.svg` again: a test compares the committed image with what the renderers draw.
- **The Orbi image.** After a change to `src/ui/orbi.ts` or the palette, run `pnpm orbi-image` to draw `.github/assets/orbi.svg` again: a test compares the committed image with what the script draws.

## Frameworks

This starter uses the [Vercel AI SDK](https://ai-sdk.dev) to run the kits' tools and to ask the model. The kits also ship Mastra and ElizaOS adapters, described in the Frameworks section of the [XRPL kit](https://criptonlabs.com/sdk/docs/xrpl.html#frameworks) and of the [Solana kit](https://criptonlabs.com/sdk/docs/solana.html#frameworks). Neither is a dependency here. The [documentation site](https://criptonlabs.com/sdk/docs/) covers both kits.

## What the agent will not do

- It gives no investment, financial, legal or tax advice, and no opinion. Every turn ends with a line that says so.
- It never prints the model's text. The model only chooses a question type, and inputs that appear in the question; it is told to calculate nothing. An input value the question does not hold, or one that contradicts the question's `from`, `to` or `tag` words, is refused.
- Each conclusion is a fixed template over the fields of the API's responses.
- It chooses no value for you, but the rules or the model do assign the question's values to the type's inputs. The plan shows those inputs before any request: check every amount and address, and any destination tag, against your own before you rely on the answer or sign anything.
- It cannot sign or submit a transaction, and it cannot buy credits.
- An MCP client runs its own model. This starter cannot enforce any of the above there.

## What the model sees

- The model receives the system prompt, with the list of question types and their input names; your question; the chat's earlier questions with their chosen types; and the one choice tool, `choose_question_type`. It never receives API data: no tool results and none of the kits' tool definitions.
- Only a question that the rules cannot resolve sends a request to the model, but that request carries the earlier questions too. The texts of the dialogue (hints, prompts, suggestions, format lines) and the examples of the catalog never reach it.
- It never receives your payer seed or key, your credit token or `LLM_API_KEY`: the LLM key goes only in the `Authorization` header of requests to the LLM endpoint. The tests record every request sent to a fake LLM endpoint and fail if a secret appears in one.
- What you type can go to your LLM provider. Never paste a secret into the chat. A question that looks like it holds one is refused before the rules and the model.
- A remote LLM provider sees those requests: your questions and their chosen types, including the addresses you ask about. With local Ollama, everything stays on your machine.
- OpenRouter does not store prompts or responses unless you opt in to logging. Whether an endpoint's provider may train on your prompts follows that provider's own policy. Your OpenRouter privacy settings have separate options for paid and free models, and with training opted out OpenRouter does not route to providers that train. See [openrouter.ai/settings/privacy](https://openrouter.ai/settings/privacy). Choose a paid or local model when the data must stay private.
- Per-call payments stay within `CRIPTON_MAX_PER_CALL` and `CRIPTON_SESSION_BUDGET`. A credit token (or, on Solana, SIWX spending) has no such cap: the agent's plans can spend the whole credit balance. Use a dedicated wallet with a low balance.
- No plan submits a transaction or buys credits, and the model runs no tool. With pay per call on, the kits sign only the payments for their own API calls, within your caps.

## Security

- Payer keys, seeds and tokens go in `.env` or your environment, never in code or a committed file. `.env` and every `.env.*` file except `.env.example` are ignored by Git, and `.env.example` holds no secret.
- A question that looks like it holds a secret (an XRPL family seed, a Solana secret key, a JSON key array, a credit token or the LLM key), also one glued to a prefix such as `seed=` or `token:`, is refused before the rules and the model, with one line that names the kind of secret and nothing of the value. It is sent nowhere and kept out of the chat history. A start refusal that would repeat a value you gave (an `--input` name or value, an unknown flag, `--type`, `--profile`, `--mode` or `AGENT_PROFILE`, or an `--input` without `=`) does the same when the value looks like a secret: it names the kind and nothing of the value. Any other echoed value is cut to 64 characters.
- A question of more than 2,000 characters is refused before any request.
- A value that a prompt rejects is never printed back, not even cut: the prompt gives the reason and the format line instead. A value typed at a prompt that looks like a secret or is longer than 2,000 characters is refused the same way. A line that starts with `/` (a command or an unknown command) is never printed back, sent to the model or kept in the chat history, in a chat and on the command line. A rejected `AGENT_LANGUAGE` that looks like a secret names only the kind of secret.
- Ctrl+C never cuts a request in flight while a plan runs, so a signed payment is never retried. At a prompt it sends no request at all.
- The question catalog, `src/catalog/questions.json`, is read from the starter's own folder only: no path comes from the environment or the arguments. It is refused when it is larger than 256 KiB, and an unknown member in it is refused too.
- The agent refuses an `LLM_BASE_URL` on the Criptonlabs API host (any port) or on the host and port of `CRIPTON_API_URL`, and a plain `http` one to a host other than `localhost`, `127.0.0.1` or `[::1]`. It never prints `LLM_API_KEY` or a credit token, and masks any run of 8 or more of the key's characters that an LLM error repeats.
- The model's choices are bounded: a type from the list, inputs that appear whole in the question and pass their checks, and addresses and tags that match the question's `from`, `to` and `tag` words. It never starts `xrpl.prepare_payment` or `solana.prepare_transfer`: those are only offered to you.
- Every text from the API or your input is printed with its control, format and line-separator characters escaped as `\uXXXX`. The model's text is never printed.
- The MCP configurations run the kits of this clone's locked install, with `@modelcontextprotocol/server` pinned to an exact version: nothing is fetched when a server starts.
- `.gitleaks.toml` adds rules for the payer keys of both networks, for credit tokens and for LLM keys to gitleaks' default rules, and CI runs gitleaks with them.
- Report a vulnerability as [SECURITY.md](SECURITY.md) describes. Do not open a public issue for it.
- Issues are disabled in this repository. For questions and bugs, open an issue in the [SDK repository](https://github.com/criptonlabs/agent-apis-sdk/issues).

## License

[Apache-2.0](LICENSE), with a [NOTICE](NOTICE). The kits this starter installs have the same license. Names, logos and the Orbi character are not licensed under Apache 2.0; see the [trademark policy](https://github.com/criptonlabs/agent-apis-sdk/blob/main/TRADEMARKS.md).

## Disclaimer

This starter is free, open-source software released under the Apache License 2.0. It is not a product or service for sale: nobody is charged for downloading, installing or using it, and nobody is required to use it.

- The only charges that exist are made by the hosted Criptonlabs Agent APIs for their paid calls, and only when you configure payment yourself. Any payment is between you and the API, under the conditions the API publishes in its [Terms of Use](https://api.criptonlabs.com/terms); this starter is designed to sign only the payments you authorize, within the limits you set, but it cannot guarantee that it does so in every case.
- The software is experimental and provided "as is" and "as available", without warranty of any kind, as stated in sections 7 and 8 of the `LICENSE`. API data and tool output, including prices, fees, liquidity, slippage, verdicts, scores and readiness checks, are estimates derived from on-chain and third-party data and may be inaccurate, incomplete, stale, delayed or unavailable; check `meta.stale` and verify independently before relying on them.
- Nothing in this starter or its output is financial, investment, legal, tax or accounting advice, a recommendation to buy, sell or hold any asset, or an offer or solicitation to buy or sell any asset. Where a tool description names a decision (for example trading, holding or providing liquidity), it says what the data is about, not what you should do; any decision is yours alone.
- You are solely responsible for how you or your agents use the starter, for your keys and seeds, for its configuration and every limit you set or leave unset, for every transaction you sign or submit, and for checking that its output fits your use case. You assume all risks, including the total loss of funds.
- Third parties named or used by this starter, including blockchain networks and their node and RPC providers, stablecoin issuers, x402 facilitators, signers and custody vendors such as Privy, and AI frameworks and clients, are not affiliated with or endorsed by this starter's authors or the hosted API. Their availability, policies, fees and failures are theirs, not ours; their names and marks belong to their owners.
- You are responsible for every action your agent takes, including actions caused by malicious or misleading input such as prompt injection.
- To the maximum extent permitted by applicable law, the authors, copyright holders and contributors are not liable for any loss or damage, direct or indirect, including any loss of funds, lost profits or lost data, arising from the use, misuse, modification or inability to use this software, including defects or bugs, inaccurate or stale data from the API or any upstream source, the behaviour of blockchain networks, failures of third-party signers or services, actions taken by an agent (including through prompt injection), or any modified copy or fork. Nothing here limits any liability that applicable law does not allow to be limited.
