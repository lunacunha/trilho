// US18: Greenlight → Trilho webhook (contract docs/integration/greenlight-api.yaml, `webhooks`).
// No session: /api is outside the proxy matcher, and the R13 signature is this route's
// authentication. Never log the secret, the signature or the body.
import { verifyWebhookSignature } from "@/lib/rules/webhook-signature";
import { NotFoundError } from "@/lib/services/errors";
import { applyWebhookEvent } from "@/lib/services/reviews";
import { greenlightWebhookEventSchema } from "@/lib/validation";

/** RFC 9457 problem details, with the titles and details from the contract. */
function problem(status: 400 | 401 | 404 | 500, detail: string): Response {
  const titles = { 400: "Bad Request", 401: "Unauthorized", 404: "Not Found", 500: "Internal Server Error" };
  return new Response(JSON.stringify({ type: "about:blank", title: titles[status], status, detail }), {
    status,
    headers: { "Content-Type": "application/problem+json" },
  });
}

const RETRY_LATER = "The event could not be processed. Retry later.";

export async function POST(request: Request): Promise<Response> {
  const secret = process.env.GREENLIGHT_WEBHOOK_SECRET;
  if (!secret) {
    // 5xx so Greenlight retries once the configuration is fixed
    console.error("Greenlight webhook: GREENLIGHT_WEBHOOK_SECRET is not set");
    return problem(500, RETRY_LATER);
  }

  // The signature covers the raw bytes, so read the body before any parsing
  const rawBody = await request.text();
  const check = verifyWebhookSignature({
    secret,
    timestamp: request.headers.get("X-Greenlight-Timestamp"),
    signature: request.headers.get("X-Greenlight-Signature"),
    rawBody,
    nowSeconds: Math.floor(Date.now() / 1000),
  });
  if (!check.valid) {
    console.warn(`Greenlight webhook rejected: ${check.reason}`);
    return problem(401, "Invalid signature or timestamp.");
  }

  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    return problem(400, "The event body is not valid.");
  }
  const parsed = greenlightWebhookEventSchema.safeParse(json);
  if (!parsed.success) {
    console.warn("Greenlight webhook: body does not match WebhookEvent");
    return problem(400, "The event body is not valid.");
  }
  const event = parsed.data;

  try {
    const result = await applyWebhookEvent(event);
    if (result.outcome === "duplicate") {
      console.info(`Greenlight webhook ${event.eventId}: duplicate`);
    } else if (result.outcome === "ignored") {
      // A new type or status means the contract moved on: worth a warning, not an error
      const log = result.reason.startsWith("unknown_") ? console.warn : console.info;
      log(`Greenlight webhook ${event.eventId}: ignored (${result.reason})`);
    }
    return new Response(null, { status: 204 });
  } catch (error) {
    if (error instanceof NotFoundError) {
      console.warn(`Greenlight webhook ${event.eventId}: unknown review or application`);
      return problem(404, "Unknown review request or application.");
    }
    console.error(
      `Greenlight webhook ${event.eventId}: processing failed`,
      error instanceof Error ? error.message : "unknown error",
    );
    return problem(500, RETRY_LATER);
  }
}
