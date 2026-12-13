// US19-6, decision 058: the Greenlight client against the local fake (never a real Greenlight).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cancelReviewRequest,
  createAccessLink,
  createReviewRequest,
  getReviewRequest,
  retryDelayMs,
  type CreateReviewRequestInput,
} from "@/lib/greenlight/client";
import {
  GreenlightConflictError,
  GreenlightInvalidResponseError,
  GreenlightRejectedError,
  GreenlightUnavailableError,
} from "@/lib/greenlight/errors";
import { closedPortUrl, startFakeGreenlight, type FakeGreenlight } from "../fakes/greenlight";

const API_KEY = "test-only-greenlight-key-not-real";
const FAST = { timeoutMs: 200 };

const input: CreateReviewRequestInput = {
  externalApplicationId: "3f6c2a1e-8b4d-4c3a-9e2f-1a7b5d9c0e41",
  documentType: "cover_letter",
  job: { company: "Fictional Lumen Energy", role: "Operations Trainee", jobType: "Trainee programme", deadline: "2027-01-15" },
  student: { externalUserId: "usr_fict_0001", displayName: "Student A (fictional)" },
};

let fake: FakeGreenlight;
const saved = { url: process.env.GREENLIGHT_API_URL, key: process.env.GREENLIGHT_API_KEY };

beforeEach(async () => {
  fake = await startFakeGreenlight({ apiKey: API_KEY, slowMs: 600 });
  process.env.GREENLIGHT_API_URL = fake.url;
  process.env.GREENLIGHT_API_KEY = API_KEY;
});

afterEach(async () => {
  await fake.close();
  vi.restoreAllMocks();
  for (const [name, value] of [["GREENLIGHT_API_URL", saved.url], ["GREENLIGHT_API_KEY", saved.key]] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

/** Runs `fn` and returns the error it throws. */
async function errorOf(fn: () => Promise<unknown>): Promise<unknown> {
  try {
    await fn();
  } catch (error) {
    return error;
  }
  throw new Error("expected an error");
}

describe("Greenlight client — the four endpoints", () => {
  it("US19-3: create sends Bearer auth, an Idempotency-Key and the body to /api/v1/review-requests", async () => {
    const created = await createReviewRequest(input);

    expect(created).toMatchObject({ externalApplicationId: input.externalApplicationId, status: "awaiting_upload", sequence: 0 });
    expect(fake.requests).toHaveLength(1);
    const [request] = fake.requests;
    expect(request).toMatchObject({ method: "POST", path: "/api/v1/review-requests", authorization: `Bearer ${API_KEY}`, body: input });
    expect(request.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("US19-7: get reads a review request without an Idempotency-Key", async () => {
    const created = await createReviewRequest(input);
    const read = await getReviewRequest(created.id);
    expect(read).toEqual(created);
    expect(fake.requests[1]).toMatchObject({ method: "GET", path: `/api/v1/review-requests/${created.id}`, idempotencyKey: null });
  });

  it("US19-5: create access link returns a URL and an expiry", async () => {
    const created = await createReviewRequest(input);
    const link = await createAccessLink(created.id);
    expect(link.url).toContain(created.id);
    expect(Date.parse(link.expiresAt)).toBeGreaterThan(Date.now());
  });

  it("US19-8: cancel returns the cancelled review", async () => {
    const created = await createReviewRequest(input);
    expect((await cancelReviewRequest(created.id)).status).toBe("cancelled");
  });

  it("Decision 058: each operation gets its own Idempotency-Key", async () => {
    const created = await createReviewRequest(input);
    await createAccessLink(created.id);
    await createAccessLink(created.id);
    const keys = fake.requests.map((r) => r.idempotencyKey);
    expect(new Set(keys).size).toBe(3);
  });

  it("Decision 058: unknown response fields and unknown status values are tolerated", async () => {
    const created = await createReviewRequest(input);
    fake.reviews.get(created.id)!.status = "on_hold";
    expect((await getReviewRequest(created.id)).status).toBe("on_hold");
  });
});

describe("Greenlight client — retries (decision 058)", () => {
  it("US19-6: 500 then success → retried once with the same Idempotency-Key", async () => {
    fake.failNext("500");
    const created = await createReviewRequest(input);
    expect(created.status).toBe("awaiting_upload");
    expect(fake.requests).toHaveLength(2);
    expect(fake.requests[1].idempotencyKey).toBe(fake.requests[0].idempotencyKey);
  });

  it("US19-6: 503 with Retry-After: 1 → waits about 1 s, then retries once with the same key", async () => {
    fake.failNext("503");
    const started = Date.now();
    await createReviewRequest(input);
    expect(Date.now() - started).toBeGreaterThanOrEqual(950);
    expect(fake.requests).toHaveLength(2);
    expect(fake.requests[1].idempotencyKey).toBe(fake.requests[0].idempotencyKey);
  });

  it("US19-6: Retry-After above 2 s is honoured only up to 2 s", async () => {
    fake.failNext({ mode: "503", retryAfter: "30" });
    const started = Date.now();
    await createReviewRequest(input);
    const elapsed = Date.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(1950);
    expect(elapsed).toBeLessThan(4000);
  });

  it("Decision 058: Retry-After in seconds or as a date, capped; absent or unreadable → 0", () => {
    expect(retryDelayMs("1", 2000)).toBe(1000);
    expect(retryDelayMs("30", 2000)).toBe(2000);
    expect(retryDelayMs(null, 2000)).toBe(0);
    expect(retryDelayMs("soon", 2000)).toBe(0);
    const now = Date.parse("2026-12-14T10:00:00Z");
    expect(retryDelayMs("Mon, 14 Dec 2026 10:00:01 GMT", 2000, now)).toBe(1000);
  });

  it("US19-6: 500 twice → unavailable after exactly two attempts", async () => {
    fake.failNext("500", "500");
    const error = await errorOf(() => createReviewRequest(input));
    expect(error).toBeInstanceOf(GreenlightUnavailableError);
    expect(error).toMatchObject({ reason: "server_error", status: 500 });
    expect(fake.requests).toHaveLength(2);
  });

  it("US19-6: 503 twice → unavailable after exactly two attempts", async () => {
    fake.failNext({ mode: "503", retryAfter: "0" }, { mode: "503", retryAfter: "0" });
    const error = await errorOf(() => createReviewRequest(input));
    expect(error).toMatchObject({ name: "GreenlightUnavailableError", reason: "server_error", status: 503 });
    expect(fake.requests).toHaveLength(2);
  });

  it("US19-6: timeout then success → retried once with the same key", async () => {
    fake.failNext("slow");
    const created = await createReviewRequest(input, FAST);
    expect(created.status).toBe("awaiting_upload");
    expect(fake.requests).toHaveLength(2);
    expect(fake.requests[1].idempotencyKey).toBe(fake.requests[0].idempotencyKey);
  });

  it("US19-6: timeout twice → unavailable (timeout)", async () => {
    fake.failNext("slow", "slow");
    const error = await errorOf(() => getReviewRequest("rr_any", FAST));
    expect(error).toBeInstanceOf(GreenlightUnavailableError);
    expect(error).toMatchObject({ reason: "timeout" });
    expect(fake.requests).toHaveLength(2);
  });

  it("US19-6: network error (nothing listening) → unavailable (network)", async () => {
    process.env.GREENLIGHT_API_URL = await closedPortUrl();
    const error = await errorOf(() => createReviewRequest(input));
    expect(error).toBeInstanceOf(GreenlightUnavailableError);
    expect(error).toMatchObject({ reason: "network" });
  });

  it("US19-6: missing configuration → unavailable (not_configured), no request", async () => {
    delete process.env.GREENLIGHT_API_URL;
    const error = await errorOf(() => createReviewRequest(input));
    expect(error).toMatchObject({ name: "GreenlightUnavailableError", reason: "not_configured" });
    expect(fake.requests).toHaveLength(0);
  });
});

describe("Greenlight client — errors that are never retried", () => {
  it("Decision 058: 401 → rejected with the problem detail, one request only", async () => {
    fake.failNext("401");
    const error = await errorOf(() => createReviewRequest(input));
    expect(error).toBeInstanceOf(GreenlightRejectedError);
    expect(error).toMatchObject({ status: 401, detail: "Missing or invalid API key." });
    expect(fake.requests).toHaveLength(1);
  });

  it("Decision 058: a wrong API key is rejected by the fake → 401 rejected", async () => {
    process.env.GREENLIGHT_API_KEY = "another-fictional-key";
    const error = await errorOf(() => createReviewRequest(input));
    expect(error).toMatchObject({ name: "GreenlightRejectedError", status: 401 });
    expect(fake.requests).toHaveLength(1);
  });

  it("Decision 058: 404 (unknown review) → rejected, one request only", async () => {
    const error = await errorOf(() => getReviewRequest("rr_unknown"));
    expect(error).toMatchObject({ name: "GreenlightRejectedError", status: 404, detail: "Review request not found." });
    expect(fake.requests).toHaveLength(1);
  });

  it("Decision 058: 422 (invalid body) → rejected with the detail", async () => {
    const error = await errorOf(() =>
      createReviewRequest({ ...input, job: { ...input.job, role: "" } }),
    );
    expect(error).toMatchObject({ name: "GreenlightRejectedError", status: 422 });
    expect((error as GreenlightRejectedError).detail).toContain("job.role");
  });

  it("US19-2: 409 → conflict with the detail, one request only", async () => {
    await createReviewRequest(input);
    const error = await errorOf(() => createReviewRequest(input));
    expect(error).toBeInstanceOf(GreenlightConflictError);
    expect((error as GreenlightConflictError).detail).toContain("active review already exists");
    expect(fake.requests).toHaveLength(2);
  });

  it("US19-2: 409 from the switch → conflict, not retried", async () => {
    fake.failNext("409");
    await expect(createReviewRequest(input)).rejects.toBeInstanceOf(GreenlightConflictError);
    expect(fake.requests).toHaveLength(1);
  });

  it("US19-5: access link for a cancelled review → conflict", async () => {
    const created = await createReviewRequest(input);
    await cancelReviewRequest(created.id);
    await expect(createAccessLink(created.id)).rejects.toBeInstanceOf(GreenlightConflictError);
  });

  it("Decision 058: a malformed response → invalid response, not retried", async () => {
    fake.failNext("malformed");
    const error = await errorOf(() => createReviewRequest(input));
    expect(error).toBeInstanceOf(GreenlightInvalidResponseError);
    expect(fake.requests).toHaveLength(1);
  });

  it("Decision 058: a malformed access link → invalid response", async () => {
    const created = await createReviewRequest(input);
    fake.failNext("malformed");
    await expect(createAccessLink(created.id)).rejects.toBeInstanceOf(GreenlightInvalidResponseError);
  });

  it("Decision 058: the API key and Idempotency-Key never appear in errors or console output", async () => {
    const logged: unknown[] = [];
    for (const level of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push(...args));
    }
    fake.failNext("500", "500");
    const unavailable = await errorOf(() => createReviewRequest(input));
    fake.failNext("401");
    const rejected = await errorOf(() => createReviewRequest(input));
    fake.failNext("malformed");
    const invalid = await errorOf(() => createReviewRequest(input));

    const keys = fake.requests.map((r) => r.idempotencyKey!);
    const text = [unavailable, rejected, invalid, ...logged]
      .map((e) => (e instanceof Error ? `${e.name} ${e.message} ${e.stack}` : String(e)))
      .join("\n");
    expect(text).not.toContain(API_KEY);
    for (const key of keys) expect(text).not.toContain(key);
  });
});
