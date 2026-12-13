// Runs before each integration test file. Loads .env.test and refuses to run anywhere else.
import "../../db/env.ts";

if (process.env.NODE_ENV !== "test") {
  throw new Error(`Integration tests require NODE_ENV=test (got "${process.env.NODE_ENV}").`);
}
const url = process.env.DATABASE_URL;
if (!url) {
  throw new Error("DATABASE_URL is not set. Integration tests read it from .env.test.");
}
console.log(`[integration] database host: ${new URL(url).host}`);

// Tests never call a real Greenlight: whatever .env.test holds, the client starts unconfigured
// ("unavailable"). Tests that need Greenlight point it at the local fake (tests/fakes/greenlight.ts).
delete process.env.GREENLIGHT_API_URL;
delete process.env.GREENLIGHT_API_KEY;
