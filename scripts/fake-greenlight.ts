// FAKE GREENLIGHT — for local testing only. Never used in production.
//
// `npm run fake:greenlight` runs the fake from tests/fakes/greenlight.ts on localhost:4010.
// Trilho's dev server talks to it when .env.local has GREENLIGHT_API_URL=http://localhost:4010
// and the same GREENLIGHT_API_KEY. Each access link opens a small page whose buttons
// ("Upload new version", "Request changes", "Approve step", "Cancel") send the matching
// webhook, signed with GREENLIGHT_WEBHOOK_SECRET (R13), to the dev server. When Trilho
// cancels a review through the API (e.g. deleting a draft), the fake also sends the signed
// `cancelled` webhook, as Greenlight does.
//
// Variables (from .env.local through db/env.ts, or the shell):
//   GREENLIGHT_API_KEY         the Bearer key the fake accepts (required)
//   GREENLIGHT_WEBHOOK_SECRET  signs the webhooks (required)
//   FAKE_GREENLIGHT_PORT       default 4010
//   TRILHO_WEBHOOK_URL         default http://localhost:3000/api/v1/webhooks/greenlight
import "../db/env.ts";
import { startFakeGreenlight } from "../tests/fakes/greenlight.ts";

if (process.env.NODE_ENV === "production" || process.env.VERCEL) {
  console.error("The fake Greenlight is for local testing only; refusing to start here.");
  process.exit(1);
}

const apiKey = process.env.GREENLIGHT_API_KEY;
const webhookSecret = process.env.GREENLIGHT_WEBHOOK_SECRET;
if (!apiKey || !webhookSecret) {
  console.error("Set GREENLIGHT_API_KEY and GREENLIGHT_WEBHOOK_SECRET in .env.local first (see .env.example).");
  process.exit(1);
}

const port = Number(process.env.FAKE_GREENLIGHT_PORT ?? 4010);
const webhookUrl = process.env.TRILHO_WEBHOOK_URL ?? "http://localhost:3000/api/v1/webhooks/greenlight";

const fake = await startFakeGreenlight({ port, host: "localhost", apiKey, webhookSecret, webhookUrl });

console.log("FAKE GREENLIGHT — for local testing only");
console.log(`API:      ${fake.url}/api/v1   (GREENLIGHT_API_URL=${fake.url})`);
console.log(`Webhooks: ${webhookUrl}`);
console.log("Portal:   open the access link Trilho creates. Ctrl+C to stop (state is in memory only).");

const stop = () => {
  fake.close().finally(() => process.exit(0));
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
