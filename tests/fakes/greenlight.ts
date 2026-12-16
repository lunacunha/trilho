// FAKE GREENLIGHT — for local testing only. Never used in production.
//
// An in-process fake of Greenlight's API (docs/integration/greenlight-api.yaml) on `node:http`:
// the four endpoints, Bearer auth, Idempotency-Key replay, problem+json errors, and switches
// that make the next requests fail (slow, 401, 500, 503 + Retry-After, 409, malformed).
// It also plays the reviewer: `emit()` changes a review and sends Trilho a webhook signed
// with R13, and `/portal/r/{id}` is a tiny page with buttons that do the same. Like Greenlight
// (contract: cancel), a cancel through the API is followed by a signed `cancelled` webhook,
// sent after the reply; `settled()` waits for such deliveries.
//
// Used by the tests (random port, webhooks delivered straight to the route handler) and by
// `npm run fake:greenlight` (localhost:4010, webhooks over HTTP to the dev server).
// Relative `.ts` imports and erasable syntax only, so plain `node` can run it too.
import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { signWebhookBody } from "../../lib/rules/webhook-signature.ts";

export const FAKE_STEP_NAMES = ["Peer review", "Career Service review", "Mentor review"];
const DOCUMENT_TYPES = ["cv", "cover_letter", "portfolio"];
const TERMINAL = ["approved", "cancelled"];
const ACCESS_LINK_MINUTES = 15;

export type FakeFailure =
  | "slow" // waits beyond the client's timeout, then drops the connection
  | "401"
  | "500"
  | "503" // with Retry-After (1 s unless given)
  | "409"
  | "malformed"; // a success status with a body that does not match the contract

export type FakeFailureSpec = FakeFailure | { mode: "503"; retryAfter: string };

/** Reviewer actions: the portal buttons and the matching webhook events. */
export type FakeAction = "new_version" | "request_changes" | "approve_step" | "cancel";

export type FakeReview = {
  id: string;
  externalApplicationId: string;
  documentType: string;
  status: string;
  currentStep: number | null;
  totalSteps: number;
  currentStepName: string | null;
  latestVersion: number | null;
  approvedVersion: number | null;
  createdAt: string;
  updatedAt: string;
  sequence: number;
  /** What Trilho sent (kept to check US19-4 and to show on the portal page). */
  job: Record<string, unknown>;
  student: Record<string, unknown>;
};

export type RecordedRequest = {
  method: string;
  path: string;
  authorization: string | null;
  idempotencyKey: string | null;
  body: unknown;
};

export type WebhookEvent = {
  eventId: string;
  type: string;
  sequence: number;
  occurredAt: string;
  reviewRequestId: string;
  externalApplicationId: string;
  data: {
    status: string;
    currentStep: number | null;
    currentStepName: string | null;
    totalSteps: number;
    version: number | null;
  };
};

export type Deliver = (request: Request) => Promise<Response>;

export type FakeGreenlightOptions = {
  /** 0 (default) = a random free port. */
  port?: number;
  host?: string;
  /** The Bearer key the fake accepts. */
  apiKey: string;
  /** Needed to send webhooks (`emit`, portal buttons). */
  webhookSecret?: string;
  /** Where webhooks go. Default: Trilho's route on localhost:3000. */
  webhookUrl?: string;
  /** How a webhook is delivered. Tests pass the route handler; default `fetch`. */
  deliver?: Deliver;
  /** How long "slow" waits. Default 1 s (tests use a shorter client timeout). */
  slowMs?: number;
};

export type FakeGreenlight = {
  /** Origin, e.g. http://127.0.0.1:53211 — what GREENLIGHT_API_URL holds. */
  url: string;
  /** Every API request received (portal pages excluded), in order. */
  requests: RecordedRequest[];
  reviews: Map<string, FakeReview>;
  /** The next API requests fail in this order, one failure per request. */
  failNext(...failures: FakeFailureSpec[]): void;
  /** Runs before each API request is handled (e.g. to change Trilho's data at that moment). */
  onRequest(hook: ((request: RecordedRequest) => Promise<void> | void) | null): void;
  /** Applies a reviewer action and sends the signed webhook. Returns Trilho's answer (null: not delivered). */
  emit(reviewId: string, action: FakeAction): Promise<{ event: WebhookEvent; status: number | null }>;
  /** Webhooks sent on their own after an API call (the `cancelled` after a cancel), with Trilho's answer. */
  sentAfterApi: { event: WebhookEvent; status: number | null }[];
  /** Waits until every webhook sent after an API call has been delivered (or failed). */
  settled(): Promise<void>;
  /** Waits for pending deliveries, then stops the server. */
  close(): Promise<void>;
};

const DEFAULT_WEBHOOK_URL = "http://localhost:3000/api/v1/webhooks/greenlight";

// ---------- Webhook helpers ----------

/** A webhook request signed as R13 says: `sha256=` HMAC of `<timestamp>.<raw body>`. */
export function signedWebhookRequest(
  url: string,
  secret: string,
  event: WebhookEvent,
  nowSeconds = Math.floor(Date.now() / 1000),
): Request {
  const rawBody = JSON.stringify(event);
  const timestamp = String(nowSeconds);
  return new Request(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Greenlight-Timestamp": timestamp,
      "X-Greenlight-Signature": signWebhookBody(secret, timestamp, rawBody),
    },
    body: rawBody,
  });
}

/** Sends a correctly signed webhook to Trilho's route (or straight to its handler in tests). */
export async function sendSignedWebhook(
  event: WebhookEvent,
  opts: { secret: string; url?: string; deliver?: Deliver },
): Promise<Response> {
  const deliver = opts.deliver ?? ((request: Request) => fetch(request));
  return deliver(signedWebhookRequest(opts.url ?? DEFAULT_WEBHOOK_URL, opts.secret, event));
}

/** The URL of a port nothing listens on: for "Greenlight is down" tests. */
export async function closedPortUrl(): Promise<string> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return `http://127.0.0.1:${port}`;
}

// ---------- Review state machine (contract-notes.md "Status lifecycle") ----------

function applyAction(review: FakeReview, action: FakeAction): string {
  const active = !TERMINAL.includes(review.status);
  if (action === "cancel") {
    if (!active) throw new Error("The review is already approved or cancelled.");
    review.status = "cancelled";
    return "cancelled";
  }
  if (action === "new_version") {
    if (!["awaiting_upload", "changes_requested"].includes(review.status)) {
      throw new Error("A new version can be uploaded only while awaiting upload or after changes were requested.");
    }
    review.latestVersion = (review.latestVersion ?? 0) + 1;
    review.status = "in_review";
    // After changes_requested, back to the step that asked for them (contract-notes proposal)
    review.currentStep = review.currentStep ?? 1;
    review.currentStepName = FAKE_STEP_NAMES[review.currentStep - 1] ?? `Step ${review.currentStep}`;
    return "new_version";
  }
  if (review.status !== "in_review" || review.currentStep === null) {
    throw new Error("Only a review in review can be approved or sent back.");
  }
  if (action === "request_changes") {
    review.status = "changes_requested";
    return "changes_requested";
  }
  if (review.currentStep < review.totalSteps) {
    review.currentStep += 1;
    review.currentStepName = FAKE_STEP_NAMES[review.currentStep - 1] ?? `Step ${review.currentStep}`;
    return "step_changed";
  }
  review.status = "approved";
  review.approvedVersion = review.latestVersion;
  return "approved";
}

/** The contract's `ReviewRequest` (what the fake stores beyond it stays private). */
function publicReview(review: FakeReview) {
  return {
    id: review.id,
    externalApplicationId: review.externalApplicationId,
    status: review.status,
    currentStep: review.currentStep,
    totalSteps: review.totalSteps,
    currentStepName: review.currentStepName,
    latestVersion: review.latestVersion,
    approvedVersion: review.approvedVersion,
    createdAt: review.createdAt,
    updatedAt: review.updatedAt,
    sequence: review.sequence,
  };
}

// ---------- Server ----------

type Reply = { status: number; body: unknown; headers?: Record<string, string> };
/** A reply, and what to do once it is sent (only for the original request, never a replay). */
type Handled = { reply: Reply; afterReply?: () => void };

function problem(status: number, title: string, detail: string): Reply {
  return { status, body: { type: "about:blank", title, status, detail } };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const nonEmpty = (value: unknown) => typeof value === "string" && value.trim().length > 0;
/** A real calendar date `YYYY-MM-DD` (RFC 3339 full-date): 2027-02-30 is not one. */
function isCalendarDate(value: unknown): boolean {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day); // unlike Date.UTC, keeps years 0–99 as written
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => (data += chunk));
    request.on("end", () => resolve(data));
    request.on("error", reject);
  });
}

function send(response: ServerResponse, reply: Reply): void {
  const isProblem = reply.status >= 400;
  response.writeHead(reply.status, {
    "Content-Type": isProblem ? "application/problem+json" : "application/json",
    ...reply.headers,
  });
  response.end(JSON.stringify(reply.body));
}

const escapeHtml = (value: unknown) =>
  String(value ?? "—").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export async function startFakeGreenlight(options: FakeGreenlightOptions): Promise<FakeGreenlight> {
  const reviews = new Map<string, FakeReview>();
  const requests: RecordedRequest[] = [];
  const failures: FakeFailureSpec[] = [];
  /** Idempotency-Key → the request it was used with and the original reply. */
  const idempotency = new Map<string, { fingerprint: string; reply: Reply }>();
  /** Access-link tokens → review id and expiry. */
  const tokens = new Map<string, { reviewId: string; expiresAt: number }>();
  let hook: ((request: RecordedRequest) => Promise<void> | void) | null = null;
  const pending = new Set<Promise<void>>();
  const sentAfterApi: { event: WebhookEvent; status: number | null }[] = [];
  let counter = 0;
  let eventCounter = 0;
  let baseUrl = "";

  const nowIso = () => new Date().toISOString();

  /** Builds the event for the review's current state and sends it signed (R13). */
  async function sendEvent(review: FakeReview, type: string): Promise<{ event: WebhookEvent; status: number | null }> {
    if (!options.webhookSecret) throw new Error("The fake needs webhookSecret to send webhooks.");
    eventCounter += 1;
    const event: WebhookEvent = {
      eventId: `evt_fake_${eventCounter}_${randomUUID().slice(0, 8)}`,
      type,
      sequence: review.sequence,
      occurredAt: review.updatedAt,
      reviewRequestId: review.id,
      externalApplicationId: review.externalApplicationId,
      data: {
        status: review.status,
        currentStep: review.currentStep,
        currentStepName: review.currentStepName,
        totalSteps: review.totalSteps,
        version: review.latestVersion,
      },
    };
    // Like Greenlight, the state has changed even if Trilho cannot be reached (Trilho can catch up with GET, R15)
    try {
      const response = await sendSignedWebhook(event, {
        secret: options.webhookSecret,
        url: options.webhookUrl,
        deliver: options.deliver,
      });
      return { event, status: response.status };
    } catch {
      return { event, status: null };
    }
  }

  async function emit(reviewId: string, action: FakeAction): Promise<{ event: WebhookEvent; status: number | null }> {
    const review = reviews.get(reviewId);
    if (!review) throw new Error(`Unknown review ${reviewId}`);
    if (!options.webhookSecret) throw new Error("The fake needs webhookSecret to send webhooks.");
    const type = applyAction(review, action);
    review.sequence += 1;
    review.updatedAt = nowIso();
    return sendEvent(review, type);
  }

  /** Sends a webhook on its own, after the API reply (never awaited by the request). */
  function sendAfterReply(review: FakeReview, type: string): void {
    if (!options.webhookSecret) return; // a fake without a secret sends no webhooks
    const delivery = sendEvent(review, type).then((result) => {
      sentAfterApi.push(result);
    });
    pending.add(delivery);
    void delivery.finally(() => pending.delete(delivery));
  }

  async function settled(): Promise<void> {
    while (pending.size > 0) await Promise.allSettled([...pending]);
  }

  function handleApi(method: string, path: string, body: unknown): Handled {
    const handled = handleApiReply(method, path, body);
    return "reply" in handled ? handled : { reply: handled };
  }

  function handleApiReply(method: string, path: string, body: unknown): Reply | Handled {
    if (method === "POST" && path === "/review-requests") {
      if (!isRecord(body) || !isRecord(body.job) || !isRecord(body.student)) {
        return problem(422, "Unprocessable Content", "job and student are required.");
      }
      const { externalApplicationId, documentType, job, student } = body;
      if (!nonEmpty(externalApplicationId) || !DOCUMENT_TYPES.includes(String(documentType))) {
        return problem(422, "Unprocessable Content", "externalApplicationId and a known documentType are required.");
      }
      if (!nonEmpty(job.company) || !nonEmpty(job.role) || !nonEmpty(job.jobType)) {
        return problem(422, "Unprocessable Content", "job.company, job.role and job.jobType are required.");
      }
      if (!nonEmpty(student.externalUserId) || !nonEmpty(student.displayName)) {
        return problem(422, "Unprocessable Content", "student.externalUserId and student.displayName are required.");
      }
      // Contract maxLength (counted in code points, as JSON Schema does) and `format: date`
      const tooLong = Object.entries({
        externalApplicationId: [externalApplicationId, 100],
        "job.company": [job.company, 200],
        "job.role": [job.role, 200],
        "job.jobType": [job.jobType, 100],
        "student.externalUserId": [student.externalUserId, 100],
        "student.displayName": [student.displayName, 200],
      } as const).find(([, [value, max]]) => Array.from(String(value)).length > max);
      if (tooLong) return problem(422, "Unprocessable Content", `${tooLong[0]} is too long.`);
      if (job.deadline !== undefined && !isCalendarDate(job.deadline)) {
        return problem(422, "Unprocessable Content", "job.deadline must be a date (YYYY-MM-DD).");
      }
      const active = [...reviews.values()].some(
        (r) => r.externalApplicationId === externalApplicationId && r.documentType === documentType && !TERMINAL.includes(r.status),
      );
      if (active) {
        return problem(409, "Conflict", "An active review already exists for this application and document type.");
      }
      counter += 1;
      const now = nowIso();
      const review: FakeReview = {
        id: `rr_fake_${counter}_${randomUUID().slice(0, 8)}`,
        externalApplicationId: String(externalApplicationId),
        documentType: String(documentType),
        status: "awaiting_upload",
        currentStep: null,
        totalSteps: FAKE_STEP_NAMES.length,
        currentStepName: null,
        latestVersion: null,
        approvedVersion: null,
        createdAt: now,
        updatedAt: now,
        sequence: 0,
        job,
        student,
      };
      reviews.set(review.id, review);
      return { status: 201, body: publicReview(review) };
    }

    const match = /^\/review-requests\/([^/]+)(\/access-links|\/cancel)?$/.exec(path);
    const review = match ? reviews.get(decodeURIComponent(match[1])) : undefined;
    if (!match) return problem(404, "Not Found", "No such endpoint.");
    if (!review) return problem(404, "Not Found", "Review request not found.");
    const action = match[2];

    if (method === "GET" && !action) return { status: 200, body: publicReview(review) };
    if (method === "POST" && action === "/access-links") {
      if (review.status === "cancelled") return problem(409, "Conflict", "The review request is cancelled.");
      const token = randomUUID();
      const expiresAt = Date.now() + ACCESS_LINK_MINUTES * 60_000;
      tokens.set(token, { reviewId: review.id, expiresAt });
      return {
        status: 201,
        body: { url: `${baseUrl}/portal/r/${review.id}?token=${token}`, expiresAt: new Date(expiresAt).toISOString() },
      };
    }
    if (method === "POST" && action === "/cancel") {
      if (TERMINAL.includes(review.status)) {
        return problem(409, "Conflict", "The review request is already approved or cancelled.");
      }
      review.status = "cancelled";
      review.sequence += 1;
      review.updatedAt = nowIso();
      // Contract: Greenlight always sends the `cancelled` webhook, also when Trilho cancelled
      return { reply: { status: 200, body: publicReview(review) }, afterReply: () => sendAfterReply(review, "cancelled") };
    }
    return problem(405, "Method Not Allowed", "Method not allowed.");
  }

  async function handleRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? "/", "http://fake.invalid");
    const method = request.method ?? "GET";
    const raw = await readBody(request);

    if (url.pathname.startsWith("/portal/")) {
      await handlePortal(method, url, raw, response);
      return;
    }

    let body: unknown;
    let invalidJson = false;
    if (raw) {
      try {
        body = JSON.parse(raw);
      } catch {
        invalidJson = true;
      }
    }
    const recorded: RecordedRequest = {
      method,
      path: url.pathname,
      authorization: request.headers.authorization ?? null,
      idempotencyKey: (request.headers["idempotency-key"] as string | undefined) ?? null,
      body,
    };
    requests.push(recorded);
    if (hook) await hook(recorded);

    const failure = failures.shift();
    if (failure === "slow") {
      // Never answers in time: the client times out, then the connection is dropped
      await new Promise((resolve) => setTimeout(resolve, options.slowMs ?? 1_000));
      request.socket.destroy();
      return;
    }
    if (failure === "401") return send(response, problem(401, "Unauthorized", "Missing or invalid API key."));
    if (failure === "500") return send(response, problem(500, "Internal Server Error", "Unexpected error. Retry later."));
    if (failure === "503" || (typeof failure === "object" && failure.mode === "503")) {
      const retryAfter = typeof failure === "object" ? failure.retryAfter : "1";
      const reply = problem(503, "Service Unavailable", "Service temporarily unavailable. Retry later.");
      return send(response, { ...reply, headers: { "Retry-After": retryAfter } });
    }
    if (failure === "409") return send(response, problem(409, "Conflict", "Conflict (fake switch)."));
    if (failure === "malformed") {
      return send(response, { status: method === "GET" ? 200 : url.pathname.endsWith("/cancel") ? 200 : 201, body: { unexpected: true } });
    }

    if (recorded.authorization !== `Bearer ${options.apiKey}`) {
      return send(response, problem(401, "Unauthorized", "Missing or invalid API key."));
    }
    if (!url.pathname.startsWith("/api/v1/")) return send(response, problem(404, "Not Found", "No such endpoint."));
    if (invalidJson) return send(response, problem(400, "Bad Request", "The body is not valid JSON."));

    const path = url.pathname.slice("/api/v1".length);
    if (method !== "POST") return send(response, handleApi(method, path, body).reply);

    // Idempotency: same key + same request → original reply; same key + other request → 409
    const key = recorded.idempotencyKey;
    if (!key) return send(response, problem(400, "Bad Request", "The Idempotency-Key header is required."));
    const fingerprint = `${method} ${path} ${raw}`;
    const seen = idempotency.get(key);
    if (seen) {
      if (seen.fingerprint !== fingerprint) {
        return send(response, problem(409, "Conflict", "This Idempotency-Key was used with a different request body."));
      }
      return send(response, seen.reply);
    }
    const { reply, afterReply } = handleApi(method, path, body);
    idempotency.set(key, { fingerprint, reply });
    send(response, reply);
    afterReply?.();
  }

  // ---------- Portal (manual testing) ----------

  async function handlePortal(method: string, url: URL, raw: string, response: ServerResponse): Promise<void> {
    const match = /^\/portal\/r\/([^/]+)$/.exec(url.pathname);
    const token = method === "POST" ? new URLSearchParams(raw).get("token") : url.searchParams.get("token");
    const grant = token ? tokens.get(token) : undefined;
    const review = match ? reviews.get(decodeURIComponent(match[1])) : undefined;
    if (!match || !review || !grant || grant.reviewId !== review.id || grant.expiresAt < Date.now()) {
      response.writeHead(403, { "Content-Type": "text/html; charset=utf-8" });
      response.end(page("Link invalid or expired", "<p>Ask Trilho for a new link.</p>"));
      return;
    }
    let message = "";
    if (method === "POST") {
      const action = new URLSearchParams(raw).get("action") as FakeAction | null;
      try {
        if (!action || !["new_version", "request_changes", "approve_step", "cancel"].includes(action)) {
          throw new Error("Unknown action.");
        }
        const { event, status } = await emit(review.id, action);
        message =
          `Applied <code>${escapeHtml(event.type)}</code> (sequence ${event.sequence}). ` +
          (status === null ? "Delivery to Trilho failed (is the dev server running?)." : `Trilho answered ${status}.`);
      } catch (error) {
        message = `Not applied: ${escapeHtml(error instanceof Error ? error.message : "error")}`;
      }
    }
    const button = (action: FakeAction, label: string) =>
      `<button name="action" value="${action}">${label}</button>`;
    const job = review.job;
    const body = `
      ${message ? `<p class="msg" role="status">${message}</p>` : ""}
      <dl>
        <dt>Review</dt><dd>${escapeHtml(review.id)} · ${escapeHtml(review.documentType)}</dd>
        <dt>Job</dt><dd>${escapeHtml(job.role)} at ${escapeHtml(job.company)} (${escapeHtml(job.jobType)})</dd>
        <dt>Student</dt><dd>${escapeHtml(review.student.displayName)}</dd>
        <dt>Status</dt><dd>${escapeHtml(review.status)}</dd>
        <dt>Step</dt><dd>${escapeHtml(review.currentStep)} / ${review.totalSteps} · ${escapeHtml(review.currentStepName)}</dd>
        <dt>Latest version</dt><dd>${escapeHtml(review.latestVersion)} · approved: ${escapeHtml(review.approvedVersion)}</dd>
        <dt>Sequence</dt><dd>${review.sequence}</dd>
      </dl>
      <form method="post">
        <input type="hidden" name="token" value="${escapeHtml(token)}">
        ${button("new_version", "Upload new version")}
        ${button("request_changes", "Request changes")}
        ${button("approve_step", "Approve step")}
        ${button("cancel", "Cancel")}
      </form>`;
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(page(`Review ${review.id}`, body));
  }

  const page = (title: string, body: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>FAKE GREENLIGHT — ${escapeHtml(title)}</title>
<style>body{font:16px system-ui,sans-serif;max-width:40rem;margin:1rem auto;padding:0 1rem;color:#111;background:#fff}
.banner{background:#b00020;color:#fff;padding:.75rem;font-weight:700;text-align:center}
dt{font-weight:600;margin-top:.5rem}dd{margin:0}button{margin:.25rem;padding:.5rem .75rem;font-size:1rem}
.msg{background:#eef;padding:.5rem}</style></head>
<body><div class="banner">FAKE GREENLIGHT — for local testing only</div><h1>${escapeHtml(title)}</h1>${body}</body></html>`;

  const server: Server = createServer((request, response) => {
    handleRequest(request, response).catch(() => {
      if (!response.headersSent) send(response, problem(500, "Internal Server Error", "Fake failure."));
      else response.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(options.port ?? 0, options.host ?? "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://${options.host ?? "127.0.0.1"}:${port}`;

  return {
    url: baseUrl,
    requests,
    reviews,
    failNext: (...next) => failures.push(...next),
    onRequest: (next) => (hook = next),
    emit,
    sentAfterApi,
    settled,
    close: async () => {
      await settled();
      await new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      });
    },
  };
}
