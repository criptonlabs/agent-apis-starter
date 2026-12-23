---
"agent-apis-starter": patch
---

Never share out the two addresses of a payment by their order. The verbs (`A pays B`, `B receives`, `sent by A`, `A paga a B`) and the field names (`payer`, `payTo`, `origen`, `destino`) now tell who pays and who is paid; before, `x402 preflight: A pays B` and `verify payment: A paid B` swapped them. When nothing tells, the agent asks. A number after `invoice`, `ledger` or `at` is no longer taken as the amount, an amount such as `half of 10`, `5 RLUSD twice` or `ten RLUSD` is asked for, `side: sell` is read as a sale, and `this month` or a second account is named as not used.
