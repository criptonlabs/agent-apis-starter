import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { WebSocketServer } from "ws";
import { onTestFinished } from "vite-plus/test";

/** What a node answers when a payment is about to be signed. */
const NODE_RESULTS: Readonly<Record<string, object>> = {
  server_info: {
    info: {
      build_version: "3.2.0",
      load_factor: 1,
      network_id: 0,
      validated_ledger: { base_fee_xrp: 0.00001, seq: 100234566 },
    },
  },
  ledger: { ledger_index: 100234566, validated: true },
  account_info: { account_data: { Sequence: 7 }, ledger_index: 100234566, validated: true },
};

/**
 * A local XRPL node on 127.0.0.1 that records the commands it receives, stopped when the test
 * ends; `answers` replaces what it answers to a command.
 */
export async function startNode(
  answers: Readonly<Record<string, object>> = {},
): Promise<{ url: string; commands: readonly string[] }> {
  const commands: string[] = [];
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  server.on("connection", (socket) => {
    socket.on("message", (data) => {
      const { id, command } = JSON.parse((data as Buffer).toString()) as {
        id: number;
        command: string;
      };
      commands.push(command);
      const result = answers[command] ?? NODE_RESULTS[command];
      socket.send(JSON.stringify({ id, result, status: "success", type: "response" }));
    });
  });
  onTestFinished(async () => {
    for (const socket of server.clients) socket.terminate();
    server.close();
    await once(server, "close");
  });
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  return { url: `ws://127.0.0.1:${port}`, commands };
}
