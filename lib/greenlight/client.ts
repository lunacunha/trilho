// Greenlight API client (contract docs/integration/greenlight-api.yaml, decision 058).
// Server only: it holds the API key. One function per contract endpoint.
//
// - Base URL: GREENLIGHT_API_URL (origin) + /api/v1. Auth: `Authorization: Bearer GREENLIGHT_API_KEY`.
// - Every POST sends an Idempotency-Key: one UUID per operation, reused by its retry.
// - 5 s timeout per attempt; exactly one retry, only on timeout, network error, 500 or 503
//   (waiting for Retry-After, at most 2 s). Never retried: 4xx and invalid responses.
// - Every response is validated with Zod; unknown fields and enum values are tolerated.
// Never log the API key, an Idempotency-Key or an access-link URL.
import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  GreenlightConflictError,
  GreenlightInvalidResponseError,
  GreenlightRejectedError,
  GreenlightUnavailableError,
} from "./errors.ts";

export const DEFAULT_TIMEOUT_MS = 5_000;
export const MAX_RETRY_AFTER_MS = 2_000;
const API_PATH = "/api/v1";

export type GreenlightCallOptions = {
  /** Per attempt. Default 5 s; tests use less. */
  timeoutMs?: number;
  /** Longest wait honoured from Retry-After. Default 2 s. */
  maxRetryAfterMs?: number;
  /** POST only: reuse a key (e.g. to repeat an operation). Default: a new UUID. */
  idempotencyKey?: string;
};

// ---------- Contract schemas ----------

const positiveInt = z.number().int().min(1);
const dateTime = z.iso.datetime({ offset: true });

/** `ReviewRequest`. `status` is any string: clients must tolerate new values. */
export const reviewRequestSchema = z.object({
  id: z.string().min(1),
  externalApplicationId: z.string().min(1),
  status: z.string().min(1),
  currentStep: positiveInt.nullable(),
  totalSteps: positiveInt,
  currentStepName: z.string().nullable(),
  latestVersion: positiveInt.nullable(),
  approvedVersion: positiveInt.nullable(),
  createdAt: dateTime,
  updatedAt: dateTime,
  sequence: z.number().int().min(0),
});
export type GreenlightReviewRequest = z.infer<typeof reviewRequestSchema>;

/** `AccessLink`. The URL is a secret: never log it. */
export const accessLinkSchema = z.object({ url: z.url(), expiresAt: dateTime });
export type GreenlightAccessLink = z.infer<typeof accessLinkSchema>;

const problemSchema = z.object({ detail: z.string() });

/** `CreateReviewRequest`: exactly what the contract lists (US19-4). */
export type CreateReviewRequestInput = {
  externalApplicationId: string;
  documentType: "cv" | "cover_letter" | "portfolio";
  job: { company: string; role: string; jobType: string; deadline?: string };
  student: { externalUserId: string; displayName: string };
};

// ---------- Endpoints ----------

/** `POST /review-requests` → 201 ReviewRequest. */
export function createReviewRequest(
  input: CreateReviewRequestInput,
  opts: GreenlightCallOptions = {},
): Promise<GreenlightReviewRequest> {
  return call({ method: "POST", path: "/review-requests", body: input, expect: 201 }, reviewRequestSchema, opts);
}

/** `GET /review-requests/{id}` → 200 ReviewRequest. */
export function getReviewRequest(id: string, opts: GreenlightCallOptions = {}): Promise<GreenlightReviewRequest> {
  return call({ method: "GET", path: `/review-requests/${encodeURIComponent(id)}`, expect: 200 }, reviewRequestSchema, opts);
}

/** `POST /review-requests/{id}/access-links` → 201 AccessLink. */
export function createAccessLink(id: string, opts: GreenlightCallOptions = {}): Promise<GreenlightAccessLink> {
  return call(
    { method: "POST", path: `/review-requests/${encodeURIComponent(id)}/access-links`, expect: 201 },
    accessLinkSchema,
    opts,
  );
}

/** `POST /review-requests/{id}/cancel` → 200 ReviewRequest. */
export function cancelReviewRequest(id: string, opts: GreenlightCallOptions = {}): Promise<GreenlightReviewRequest> {
  return call(
    { method: "POST", path: `/review-requests/${encodeURIComponent(id)}/cancel`, expect: 200 },
    reviewRequestSchema,
    opts,
  );
}

// ---------- Transport ----------

type Operation = { method: "GET" | "POST"; path: string; body?: unknown; expect: 200 | 201 };

type Attempt =
  | { kind: "response"; status: number; retryAfter: string | null; text: string }
  | { kind: "timeout" }
  | { kind: "network" };

function readConfig(): { baseUrl: string; apiKey: string } {
  const baseUrl = process.env.GREENLIGHT_API_URL;
  const apiKey = process.env.GREENLIGHT_API_KEY;
  if (!baseUrl || !apiKey) throw new GreenlightUnavailableError("not_configured");
  return { baseUrl: baseUrl.replace(/\/+$/, ""), apiKey };
}

async function attempt(url: string, init: RequestInit, timeoutMs: number): Promise<Attempt> {
  try {
    // The signal covers the whole exchange, body included
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    const text = await response.text();
    return { kind: "response", status: response.status, retryAfter: response.headers.get("Retry-After"), text };
  } catch (error) {
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      return { kind: "timeout" };
    }
    return { kind: "network" };
  }
}

const isRetryable = (a: Attempt) => a.kind !== "response" || a.status === 500 || a.status === 503;

/** Retry-After in seconds or as an HTTP date, capped; 0 when absent or unreadable. */
export function retryDelayMs(retryAfter: string | null, maxMs: number, nowMs = Date.now()): number {
  if (!retryAfter) return 0;
  const trimmed = retryAfter.trim();
  const ms = /^\d+$/.test(trimmed) ? Number(trimmed) * 1000 : Date.parse(trimmed) - nowMs;
  return Number.isFinite(ms) ? Math.min(Math.max(ms, 0), maxMs) : 0;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function problemDetail(text: string): string {
  const parsed = problemSchema.safeParse(parseJson(text));
  return parsed.success ? parsed.data.detail : "No problem details.";
}

async function call<T>(op: Operation, schema: z.ZodType<T>, opts: GreenlightCallOptions): Promise<T> {
  const { baseUrl, apiKey } = readConfig();
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRetryAfterMs = opts.maxRetryAfterMs ?? MAX_RETRY_AFTER_MS;

  const headers: Record<string, string> = { Authorization: `Bearer ${apiKey}`, Accept: "application/json" };
  if (op.method === "POST") {
    // One key per logical operation: the retry below reuses it (Greenlight returns the original response)
    headers["Idempotency-Key"] = opts.idempotencyKey ?? randomUUID();
  }
  if (op.body !== undefined) headers["Content-Type"] = "application/json";
  const init: RequestInit = {
    method: op.method,
    headers,
    body: op.body === undefined ? undefined : JSON.stringify(op.body),
  };
  const url = `${baseUrl}${API_PATH}${op.path}`;

  let result = await attempt(url, init, timeoutMs);
  if (isRetryable(result)) {
    await sleep(result.kind === "response" ? retryDelayMs(result.retryAfter, maxRetryAfterMs) : 0);
    result = await attempt(url, init, timeoutMs);
  }

  if (result.kind === "timeout") throw new GreenlightUnavailableError("timeout");
  if (result.kind === "network") throw new GreenlightUnavailableError("network");

  const { status, text } = result;
  if (status >= 500) throw new GreenlightUnavailableError("server_error", status);
  if (status === 409) throw new GreenlightConflictError(problemDetail(text));
  if (status >= 400) throw new GreenlightRejectedError(status, problemDetail(text));
  if (status !== op.expect) throw new GreenlightInvalidResponseError(status, `expected status ${op.expect}`);

  const parsed = schema.safeParse(parseJson(text));
  if (!parsed.success) {
    // Paths only: values could include the access-link URL
    const fields = parsed.error.issues.map((issue) => issue.path.join(".") || "(body)").join(", ");
    throw new GreenlightInvalidResponseError(status, `invalid ${fields}`);
  }
  return parsed.data;
}
