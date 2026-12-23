---
"agent-apis-starter": patch
---

Fix payments that swapped who pays and who is paid when a question named the addresses with words such as `to wallet … from wallet …` or `a la cartera … desde la cartera …`. `sent by`, `paid by`, `enviado por` and `pagado por` now mark who pays, and the agent asks for both addresses when the question does not tell them apart.
