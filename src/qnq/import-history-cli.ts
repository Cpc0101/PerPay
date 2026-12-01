import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import {
  importQnqHistoryOrdersOnConnection,
  purgeClosedQnqHistoryOrdersOnConnection,
  type QnqHistoryOrder,
} from "./import-history.ts";

function arg(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  if (index < 0) return undefined;
  return process.argv[index + 1];
}

function usage(): never {
  process.stderr.write(
    "usage: node dist/qnq/import-history-cli.js --db /data/perpay.sqlite3 --from orders.json --api-client-id site_...\n" +
      "       node dist/qnq/import-history-cli.js --db /data/perpay.sqlite3 --purge-closed\n",
  );
  process.exit(2);
}

const dbPath = arg("--db");
const from = arg("--from");
const apiClientId = arg("--api-client-id");
const actor = arg("--actor") ?? "qnq-import";
const purgeClosed = process.argv.includes("--purge-closed");
if (!dbPath) usage();
if (!purgeClosed && (!from || !apiClientId)) usage();

const connection = new DatabaseSync(dbPath, {
  enableForeignKeyConstraints: true,
  timeout: 5000,
});
try {
  const columns = connection.prepare("PRAGMA table_info(qnq_shop_orders)").all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "display_code")) {
    throw new Error("qnq_shop_orders is missing display_code; boot PerPay onto schema 54+ first");
  }
  const deleted = purgeClosed ? purgeClosedQnqHistoryOrdersOnConnection(connection) : 0;
  if (!from) {
    process.stdout.write(`${JSON.stringify({ deleted })}\n`);
  } else {
    const raw: unknown = JSON.parse(readFileSync(from, "utf8"));
    const orders = (Array.isArray(raw) ? raw : (raw as { orders?: unknown }).orders) as QnqHistoryOrder[] | undefined;
    if (!Array.isArray(orders)) {
      process.stderr.write("input JSON must be an array or { orders: [] }\n");
      process.exit(2);
    }
    if (!apiClientId) usage();
    const result = importQnqHistoryOrdersOnConnection(connection, { apiClientId, orders, actor });
    process.stdout.write(`${JSON.stringify({ ...result, deleted })}\n`);
  }
} finally {
  connection.close();
}
