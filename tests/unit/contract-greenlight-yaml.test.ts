// Contract test: the fake Greenlight (tests/fakes/greenlight.ts) and the request bodies of Trilho's
// client (lib/greenlight/client.ts) against the pinned contract docs/integration/greenlight-api.yaml.
// Every schema comes from the YAML ($ref resolved inside the file); nothing is copied by hand.
// Off-contract fake switches ("malformed", "slow") and the portal pages are left out on purpose.
import { createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import Ajv2020, { type ValidateFunction } from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { parse } from "yaml";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  cancelReviewRequest,
  createAccessLink,
  createReviewRequest,
  getReviewRequest,
  type CreateReviewRequestInput,
} from "@/lib/greenlight/client";
import { startFakeGreenlight, type FakeAction, type FakeGreenlight } from "../fakes/greenlight";

// ---------- Contract loading ----------

type Obj = Record<string, unknown>;
const isObj = (value: unknown): value is Obj => typeof value === "object" && value !== null && !Array.isArray(value);
function obj(value: unknown, where: string): Obj {
  if (!isObj(value)) throw new Error(`Contract: ${where} is missing or not an object`);
  return value;
}

const contractPath = fileURLToPath(new URL("../../docs/integration/greenlight-api.yaml", import.meta.url));
const contract = obj(parse(readFileSync(contractPath, "utf8")), "document");
const components = obj(contract.components, "components");
const schemas = obj(components.schemas, "components.schemas");
const ROOT = "https://contract.invalid/greenlight-api.yaml";

/** `#/components/schemas/X` → the same schema inside the root registered with Ajv. */
function rewriteRefs(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(rewriteRefs);
  if (!isObj(node)) return node;
  const out: Obj = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === "$ref" && typeof value === "string") {
      const match = /^#\/components\/schemas\/([^/]+)$/.exec(value);
      if (!match || !(match[1] in schemas)) throw new Error(`Contract: unresolvable schema $ref ${value}`);
      out[key] = `${ROOT}#/$defs/${match[1]}`;
    } else {
      out[key] = rewriteRefs(value);
    }
  }
  return out;
}

const ajv = new Ajv2020({ strict: true, allowUnionTypes: true, allErrors: true });
addFormats(ajv);
// OpenAPI keyword without validation meaning here (no oneOf); registered so strict mode still flags typos
ajv.addVocabulary(["discriminator"]);
ajv.addSchema({ $id: ROOT, $defs: rewriteRefs(schemas) as Obj });

const compiled = new Map<unknown, ValidateFunction>();
function validator(schema: unknown): ValidateFunction {
  let validate = compiled.get(schema);
  if (!validate) {
    validate = ajv.compile(rewriteRefs(obj(schema, "schema")) as Obj);
    compiled.set(schema, validate);
  }
  return validate;
}

function expectValid(schema: unknown, value: unknown, label: string): void {
  const validate = validator(schema);
  const ok = validate(value);
  expect(ok, `${label}: ${ajv.errorsText(validate.errors)} — ${JSON.stringify(value)}`).toBe(true);
}

function isValid(schema: unknown, value: unknown): boolean {
  return validator(schema)(value) as boolean;
}

/** Follows `$ref` JSON pointers inside the file (responses, parameters). */
function deref(node: unknown, where: string): Obj {
  let current = obj(node, where);
  while (typeof current.$ref === "string") {
    const ref = current.$ref;
    if (!ref.startsWith("#/")) throw new Error(`Contract: external $ref ${ref}`);
    let target: unknown = contract;
    for (const part of ref.slice(2).split("/")) {
      const key = part.replace(/~1/g, "/").replace(/~0/g, "~");
      target = isObj(target) ? target[key] : undefined;
    }
    current = obj(target, ref);
  }
  return current;
}

const paths = obj(contract.paths, "paths");
const serverUrl = String(obj((contract.servers as unknown[])[0], "servers[0]").url); // "/api/v1"

function operation(path: string, method: string): Obj {
  return obj(obj(paths[path], `paths.${path}`)[method.toLowerCase()], `paths.${path}.${method}`);
}

function parameter(op: Obj, name: string): Obj {
  const params = (Array.isArray(op.parameters) ? op.parameters : []).map((p, i) => deref(p, `parameters[${i}]`));
  const found = params.find((p) => p.name === name);
  if (!found) throw new Error(`Contract: parameter ${name} not declared`);
  return found;
}

/** The YAML path template an actual request path belongs to (e.g. /review-requests/{id}). */
function templateFor(actualPath: string): string {
  expect(actualPath.startsWith(`${serverUrl}/`), `${actualPath} is under ${serverUrl}`).toBe(true);
  const rest = actualPath.slice(serverUrl.length);
  const template = Object.keys(paths).find((t) => new RegExp(`^${t.replace(/\{[^}]+\}/g, "[^/]+")}$`).test(rest));
  if (!template) throw new Error(`No contract path for ${actualPath}`);
  return template;
}

const enumOf = (name: string) => obj(schemas[name], name).enum as string[];

// ---------- Coverage (checked by the last test) ----------

const covered = new Set<string>();
const eventTypesSeen = new Set<string>();
const statusesSeen = new Set<string>();

// ---------- Fake and HTTP helpers ----------

const API_KEY = "test-only-greenlight-key-not-real";
const WEBHOOK_SECRET = "test-only-webhook-secret-not-real";

type Delivered = { url: string; method: string; headers: Headers; raw: string };

let fake: FakeGreenlight;
let delivered: Delivered[];
const saved = { url: process.env.GREENLIGHT_API_URL, key: process.env.GREENLIGHT_API_KEY };

beforeEach(async () => {
  delivered = [];
  fake = await startFakeGreenlight({
    apiKey: API_KEY,
    webhookSecret: WEBHOOK_SECRET,
    deliver: async (request) => {
      delivered.push({ url: request.url, method: request.method, headers: request.headers, raw: await request.text() });
      return new Response(null, { status: 204 });
    },
  });
  process.env.GREENLIGHT_API_URL = fake.url;
  process.env.GREENLIGHT_API_KEY = API_KEY;
});

afterEach(async () => {
  await fake.close();
  for (const [name, value] of [["GREENLIGHT_API_URL", saved.url], ["GREENLIGHT_API_KEY", saved.key]] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

type ApiResult = { status: number; contentType: string; headers: Headers; text: string; body: unknown };

async function api(
  method: "GET" | "POST",
  path: string,
  opts: { body?: unknown; raw?: string; auth?: string | null; idempotencyKey?: string | null } = {},
): Promise<ApiResult> {
  const headers: Record<string, string> = {};
  if (opts.auth !== null) headers.Authorization = opts.auth ?? `Bearer ${API_KEY}`;
  if (method === "POST" && opts.idempotencyKey !== null) headers["Idempotency-Key"] = opts.idempotencyKey ?? randomUUID();
  const payload = opts.raw ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body));
  if (payload !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(`${fake.url}${serverUrl}${path}`, { method, headers, body: payload });
  const text = await response.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }
  const contentType = (response.headers.get("Content-Type") ?? "").split(";")[0].trim();
  return { status: response.status, contentType, headers: response.headers, text, body };
}

/** Status declared for the operation, media type as declared, body and declared headers valid. */
function expectResponse(res: ApiResult, path: string, method: "GET" | "POST"): void {
  const label = `${method} ${path} → ${res.status}`;
  const responses = obj(operation(path, method).responses, `${label} responses`);
  expect(Object.keys(responses), `${label}: status declared in the contract`).toContain(String(res.status));
  const declared = deref(responses[String(res.status)], label);
  const content = obj(declared.content, `${label} content`);
  expect(Object.keys(content), `${label}: Content-Type`).toContain(res.contentType);
  expect(res.body, `${label}: body is JSON`).not.toBeUndefined();
  expectValid(obj(content[res.contentType], label).schema, res.body, label);
  if (res.contentType === "application/problem+json") {
    expect((res.body as Obj).status, `${label}: problem.status equals the HTTP status`).toBe(res.status);
  }
  for (const [name, header] of Object.entries(isObj(declared.headers) ? declared.headers : {})) {
    const value = res.headers.get(name);
    if (value === null) continue;
    const schema = obj(obj(header, name).schema, `${name} schema`);
    const typed = schema.type === "integer" || schema.type === "number" ? (/^-?\d+(\.\d+)?$/.test(value) ? Number(value) : value) : value;
    expectValid(schema, typed, `${label} header ${name}`);
  }
  covered.add(`${method} ${path} ${res.status}`);
}

const validCreate = (overrides: Obj = {}): Obj => ({
  externalApplicationId: randomUUID(),
  documentType: "cover_letter",
  job: { company: "Fictional Lumen Energy", role: "Operations Trainee", jobType: "Trainee programme", deadline: "2027-01-15" },
  student: { externalUserId: "usr_fict_0001", displayName: "Student A (fictional)" },
  ...overrides,
});

async function create(body: Obj = validCreate()): Promise<Obj> {
  const res = await api("POST", "/review-requests", { body });
  expectResponse(res, "/review-requests", "POST");
  expect(res.status).toBe(201);
  return res.body as Obj;
}

async function getChecked(id: string): Promise<Obj> {
  const res = await api("GET", `/review-requests/${id}`);
  expectResponse(res, "/review-requests/{id}", "GET");
  expect(res.status).toBe(200);
  statusesSeen.add(String((res.body as Obj).status));
  return res.body as Obj;
}

// ---------- Webhook checks ----------

const webhookOp = obj(obj(obj(contract.webhooks, "webhooks").reviewRequestEvent, "reviewRequestEvent").post, "webhook post");
const webhookBodySchema = obj(obj(obj(webhookOp.requestBody, "requestBody").content, "content")["application/json"], "json").schema;
const timestampParam = parameter(webhookOp, "X-Greenlight-Timestamp");
const signatureScheme = obj(obj(components.securitySchemes, "securitySchemes").greenlightSignature, "greenlightSignature");
const webhookPath = /POST `?(\/api\/v1\/webhooks\/greenlight)`?/.exec(String(webhookOp.description))?.[1];

function checkWebhook(delivery: Delivered): Obj {
  const label = `webhook ${delivery.raw}`;
  expect(delivery.method).toBe("POST");
  expect(webhookPath, "webhook path stated in the contract").toBeDefined();
  expect(new URL(delivery.url).pathname).toBe(webhookPath);
  expect((delivery.headers.get("Content-Type") ?? "").split(";")[0].trim()).toBe("application/json");

  const event = JSON.parse(delivery.raw) as Obj;
  expectValid(webhookBodySchema, event, label);
  eventTypesSeen.add(String(event.type));

  const timestamp = delivery.headers.get(String(timestampParam.name));
  expect(timestamp, "timestamp header present").not.toBeNull();
  expectValid(timestampParam.schema, timestamp, `${label} ${timestampParam.name}`);
  expect(Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp))).toBeLessThanOrEqual(300);

  expect(signatureScheme.in).toBe("header");
  const signature = delivery.headers.get(String(signatureScheme.name));
  expect(signature).toMatch(/^sha256=[0-9a-f]{64}$/);
  // Recomputed independently of lib/rules/webhook-signature.ts
  const expected = `sha256=${createHmac("sha256", WEBHOOK_SECRET).update(`${timestamp}.${delivery.raw}`).digest("hex")}`;
  expect(signature).toBe(expected);
  return event;
}

/** Applies a reviewer action, checks its webhook, and checks GET agrees with the event. */
async function emitChecked(id: string, action: FakeAction, expectedType: string): Promise<Obj> {
  const before = delivered.length;
  const { status } = await fake.emit(id, action);
  expect(status).toBe(204);
  expect(delivered).toHaveLength(before + 1);
  const event = checkWebhook(delivered[before]);
  expect(event.type).toBe(expectedType);
  const read = await getChecked(id);
  expect(read.sequence).toBe(event.sequence);
  expect((event.data as Obj).status).toBe(read.status);
  expect((event.data as Obj).version).toBe(event.type === "approved" ? read.approvedVersion : read.latestVersion);
  return event;
}

/** A review driven to `approved`; returns its id. */
async function approvedReview(): Promise<string> {
  const id = String((await create()).id);
  await fake.emit(id, "new_version");
  for (let step = 0; step < 3; step += 1) await fake.emit(id, "approve_step");
  expect(fake.reviews.get(id)?.status).toBe("approved");
  return id;
}

// ---------- Tests ----------

describe("CONTRACT success responses", () => {
  it("CONTRACT: POST /review-requests → 201 ReviewRequest", async () => {
    const created = await create();
    expect(created).toMatchObject({ status: "awaiting_upload", currentStep: null, sequence: 0 });
  });

  it("CONTRACT: GET /review-requests/{id} → 200 ReviewRequest in every status", async () => {
    const a = String((await create()).id);
    await getChecked(a); // awaiting_upload
    await fake.emit(a, "new_version");
    await getChecked(a); // in_review
    await fake.emit(a, "request_changes");
    await getChecked(a); // changes_requested
    const b = await approvedReview();
    await getChecked(b); // approved
    const c = String((await create()).id);
    await fake.emit(c, "cancel");
    await getChecked(c); // cancelled
    for (const status of enumOf("ReviewStatus")) expect(statusesSeen, `GET in status ${status}`).toContain(status);
  });

  it("CONTRACT: POST /review-requests/{id}/access-links → 201 AccessLink (also for an approved review)", async () => {
    const id = String((await create()).id);
    const res = await api("POST", `/review-requests/${id}/access-links`);
    expectResponse(res, "/review-requests/{id}/access-links", "POST");
    expect(res.status).toBe(201);
    const approved = await approvedReview();
    const again = await api("POST", `/review-requests/${approved}/access-links`);
    expectResponse(again, "/review-requests/{id}/access-links", "POST");
    expect(again.status).toBe(201);
  });

  it("CONTRACT: POST /review-requests/{id}/cancel → 200 ReviewRequest", async () => {
    const id = String((await create()).id);
    const res = await api("POST", `/review-requests/${id}/cancel`);
    expectResponse(res, "/review-requests/{id}/cancel", "POST");
    expect(res.status).toBe(200);
    expect((res.body as Obj).status).toBe("cancelled");
  });

  it("CONTRACT: a repeat with the same Idempotency-Key returns the original status and body", async () => {
    const key = randomUUID();
    const body = validCreate();
    const first = await api("POST", "/review-requests", { body, idempotencyKey: key });
    const second = await api("POST", "/review-requests", { body, idempotencyKey: key });
    expectResponse(second, "/review-requests", "POST");
    expect(second.status).toBe(first.status);
    expect(second.text).toBe(first.text);
  });
});

describe("CONTRACT error responses (application/problem+json)", () => {
  const endpoints = (id: string) =>
    [
      ["POST", "/review-requests", "/review-requests", validCreate()],
      ["GET", `/review-requests/${id}`, "/review-requests/{id}", undefined],
      ["POST", `/review-requests/${id}/access-links`, "/review-requests/{id}/access-links", undefined],
      ["POST", `/review-requests/${id}/cancel`, "/review-requests/{id}/cancel", undefined],
    ] as const;

  it("CONTRACT: 401 for a missing or wrong API key, on all four endpoints", async () => {
    const id = String((await create()).id);
    for (const [method, actual, template, body] of endpoints(id)) {
      for (const auth of [null, "Bearer wrong-key", `Basic ${API_KEY}`]) {
        const res = await api(method, actual, { body: body === undefined ? undefined : validCreate(), auth });
        expect(res.status, `${method} ${actual} auth=${auth}`).toBe(401);
        expectResponse(res, template, method);
      }
      fake.failNext("401");
      const switched = await api(method, actual, { body });
      expect(switched.status).toBe(401);
      expectResponse(switched, template, method);
    }
  });

  it("CONTRACT: 404 for an unknown review request id", async () => {
    for (const [method, actual, template] of endpoints("rr_does_not_exist").slice(1)) {
      const res = await api(method, actual);
      expect(res.status, `${method} ${actual}`).toBe(404);
      expectResponse(res, template, method);
    }
  });

  it("CONTRACT: 409 for every conflict the fake produces", async () => {
    // Active review for the same application + document type
    const body = validCreate();
    await create(body);
    const duplicate = await api("POST", "/review-requests", { body });
    expect(duplicate.status).toBe(409);
    expectResponse(duplicate, "/review-requests", "POST");

    // Idempotency-Key reused with another body
    const key = randomUUID();
    await api("POST", "/review-requests", { body: validCreate(), idempotencyKey: key });
    const reused = await api("POST", "/review-requests", { body: validCreate(), idempotencyKey: key });
    expect(reused.status).toBe(409);
    expectResponse(reused, "/review-requests", "POST");

    // Cancelled review: access link and cancel
    const cancelled = String((await create()).id);
    await fake.emit(cancelled, "cancel");
    const link = await api("POST", `/review-requests/${cancelled}/access-links`);
    expect(link.status).toBe(409);
    expectResponse(link, "/review-requests/{id}/access-links", "POST");
    const cancelAgain = await api("POST", `/review-requests/${cancelled}/cancel`);
    expect(cancelAgain.status).toBe(409);
    expectResponse(cancelAgain, "/review-requests/{id}/cancel", "POST");

    // Approved review: cancel
    const approved = await approvedReview();
    const cancelApproved = await api("POST", `/review-requests/${approved}/cancel`);
    expect(cancelApproved.status).toBe(409);
    expectResponse(cancelApproved, "/review-requests/{id}/cancel", "POST");

    // The fake's 409 switch, on the endpoints that declare 409 (all POSTs)
    const id = String((await create()).id);
    for (const [method, actual, template, b] of endpoints(id).filter(([m]) => m === "POST")) {
      fake.failNext("409");
      const res = await api(method, actual, { body: b });
      expect(res.status).toBe(409);
      expectResponse(res, template, method);
    }
  });

  it("CONTRACT: 422 for every create-validation branch of the fake", async () => {
    const bodies: unknown[] = [
      [],
      null,
      validCreate({ job: undefined }),
      validCreate({ student: "Student A (fictional)" }),
      validCreate({ externalApplicationId: "" }),
      validCreate({ documentType: "transcript" }),
      validCreate({ job: { company: "Fictional Co", role: "", jobType: "Trainee programme" } }),
      validCreate({ student: { externalUserId: "usr_fict_0001" } }),
    ];
    for (const body of bodies) {
      const res = await api("POST", "/review-requests", { body });
      expect(res.status, JSON.stringify(body)).toBe(422);
      expectResponse(res, "/review-requests", "POST");
    }
  });

  it("CONTRACT: 400 for a missing Idempotency-Key or invalid JSON, on the POST endpoints", async () => {
    const id = String((await create()).id);
    for (const [method, actual, template, body] of endpoints(id).filter(([m]) => m === "POST")) {
      const noKey = await api(method, actual, { body, idempotencyKey: null });
      expect(noKey.status, `${actual} without key`).toBe(400);
      expectResponse(noKey, template, method);
      const badJson = await api(method, actual, { raw: "{not json" });
      expect(badJson.status, `${actual} invalid JSON`).toBe(400);
      expectResponse(badJson, template, method);
    }
  });

  it("CONTRACT: 500 and 503 (with an integer Retry-After) on all four endpoints", async () => {
    const id = String((await create()).id);
    for (const [method, actual, template, body] of endpoints(id)) {
      fake.failNext("500");
      const error = await api(method, actual, { body });
      expect(error.status).toBe(500);
      expectResponse(error, template, method);

      fake.failNext("503", { mode: "503", retryAfter: "0" });
      for (const expected of ["1", "0"]) {
        const unavailable = await api(method, actual, { body });
        expect(unavailable.status).toBe(503);
        expect(unavailable.headers.get("Retry-After")).toBe(expected);
        expectResponse(unavailable, template, method);
      }
    }
  });
});

describe("CONTRACT request schema and the fake's 422", () => {
  const createSchema = obj(
    obj(obj(operation("/review-requests", "POST").requestBody, "requestBody").content, "content")["application/json"],
    "json",
  ).schema;
  const long = (n: number) => "x".repeat(n);

  it("CONTRACT: bodies at the maximum lengths (counted in code points) are accepted with 201", async () => {
    const bodies = [
      validCreate({
        externalApplicationId: long(100),
        job: { company: long(200), role: long(200), jobType: long(100), deadline: "2028-02-29" },
        student: { externalUserId: long(100), displayName: long(200) },
      }),
      validCreate({ student: { externalUserId: "usr_fict_0002", displayName: "😀".repeat(200) } }),
      validCreate({ job: { company: "Fictional Co", role: "Analyst", jobType: "Summer internship" } }), // no deadline
    ];
    for (const body of bodies) {
      expect(isValid(createSchema, body), "test body is valid per the YAML").toBe(true);
      await create(body);
    }
  });

  it("CONTRACT: every body the YAML rejects is answered with 422", async () => {
    const job = { company: "Fictional Co", role: "Analyst", jobType: "Summer internship" };
    const student = { externalUserId: "usr_fict_0003", displayName: "Student B (fictional)" };
    const bodies: Record<string, Obj> = {
      "externalApplicationId too long": validCreate({ externalApplicationId: long(101) }),
      "job.company too long": validCreate({ job: { ...job, company: long(201) } }),
      "job.role too long": validCreate({ job: { ...job, role: long(201) } }),
      "job.jobType too long": validCreate({ job: { ...job, jobType: long(101) } }),
      "student.externalUserId too long": validCreate({ student: { ...student, externalUserId: long(101) } }),
      "student.displayName too long": validCreate({ student: { ...student, displayName: "😀".repeat(201) } }),
      "job.deadline not a date": validCreate({ job: { ...job, deadline: "15/01/2027" } }),
      "job.deadline impossible date": validCreate({ job: { ...job, deadline: "2027-02-30" } }),
      "job.deadline not a string": validCreate({ job: { ...job, deadline: 20270115 } }),
      "documentType unknown": validCreate({ documentType: "transcript" }),
      "student missing": validCreate({ student: undefined }),
      "job.jobType missing": validCreate({ job: { company: "Fictional Co", role: "Analyst" } }),
    };
    for (const [name, body] of Object.entries(bodies)) {
      expect(isValid(createSchema, body), `${name}: the YAML rejects it`).toBe(false);
      const res = await api("POST", "/review-requests", { body });
      expect(res.status, `${name}: the fake answers 422`).toBe(422);
      expectResponse(res, "/review-requests", "POST");
    }
  });
});

describe("CONTRACT webhooks", () => {
  it("CONTRACT: every event type is a valid, signed WebhookEvent with increasing sequence", async () => {
    const a = String((await create()).id);
    const events = [
      await emitChecked(a, "new_version", "new_version"),
      await emitChecked(a, "approve_step", "step_changed"),
      await emitChecked(a, "request_changes", "changes_requested"),
      await emitChecked(a, "new_version", "new_version"),
      await emitChecked(a, "approve_step", "step_changed"),
      await emitChecked(a, "approve_step", "approved"),
    ];
    events.forEach((event, i) => expect(event.sequence).toBe(i + 1));
    expect((events[5].data as Obj).version).toBe(2);

    // Cancelled before any upload (null step and version)
    const b = String((await create()).id);
    const cancelled = await emitChecked(b, "cancel", "cancelled");
    expect(cancelled.data).toMatchObject({ currentStep: null, currentStepName: null, version: null });

    for (const type of enumOf("WebhookEventType")) expect(eventTypesSeen, `event type ${type}`).toContain(type);
  });

  it("CONTRACT: a cancel through the API is followed by a valid, signed `cancelled` event", async () => {
    const id = String((await create()).id);
    await fake.emit(id, "new_version");
    const before = delivered.length;
    const res = await api("POST", `/review-requests/${id}/cancel`);
    expectResponse(res, "/review-requests/{id}/cancel", "POST");
    await fake.settled();
    expect(delivered).toHaveLength(before + 1);
    const event = checkWebhook(delivered[before]);
    expect(event).toMatchObject({ type: "cancelled", sequence: (res.body as Obj).sequence, reviewRequestId: id });
    expect(fake.sentAfterApi.map((s) => s.status)).toEqual([204]);
  });
});

describe("CONTRACT requests sent by Trilho's client", () => {
  const createSchema = obj(
    obj(obj(operation("/review-requests", "POST").requestBody, "requestBody").content, "content")["application/json"],
    "json",
  ).schema;
  // Same cut as contractDisplayName (lib/services/reviews.ts), which cannot be imported without a database
  const cut = (name: string) => Array.from(name).slice(0, 200).join("");

  it("CONTRACT: create bodies, Idempotency-Key, auth and paths match the contract", async () => {
    const inputs: CreateReviewRequestInput[] = [
      {
        externalApplicationId: randomUUID(),
        documentType: "cv",
        job: { company: "Fictional Lumen Energy", role: "Operations Trainee", jobType: "Trainee programme", deadline: "2027-01-15" },
        student: { externalUserId: "usr_fict_0001", displayName: "Student A (fictional)" },
      },
      {
        externalApplicationId: randomUUID(),
        documentType: "cover_letter",
        job: { company: "Fictional Co", role: "Analyst", jobType: "Summer internship" },
        student: { externalUserId: "usr_fict_0002", displayName: cut("Student B (fictional) ".repeat(12)) },
      },
      {
        externalApplicationId: randomUUID(),
        documentType: "portfolio",
        job: { company: "Fictional Studio", role: "Designer", jobType: "Graduate job" },
        student: { externalUserId: "usr_fict_0003", displayName: cut("😀".repeat(250)) },
      },
    ];
    for (const input of inputs) {
      const created = await createReviewRequest(input);
      await getReviewRequest(created.id);
      await createAccessLink(created.id);
      await cancelReviewRequest(created.id);
    }
    await fake.settled();

    const idempotencyParam = parameter(operation("/review-requests", "POST"), "Idempotency-Key");
    expect(fake.requests).toHaveLength(inputs.length * 4);
    for (const request of fake.requests) {
      const label = `${request.method} ${request.path}`;
      const template = templateFor(request.path);
      const op = operation(template, request.method);
      expect(request.authorization, label).toBe(`Bearer ${API_KEY}`);
      if (request.method === "POST") {
        expectValid(idempotencyParam.schema, request.idempotencyKey, `${label} Idempotency-Key`);
        // Each POST operation declares the header
        expect(parameter(op, "Idempotency-Key").required).toBe(true);
      } else {
        expect(request.idempotencyKey, label).toBeNull();
      }
      if (op.requestBody) {
        expectValid(createSchema, request.body, `${label} body`);
      } else {
        expect(request.body, `${label}: no request body declared, none sent`).toBeUndefined();
      }
    }
    const sentBodies = fake.requests.filter((r) => r.method === "POST" && r.path.endsWith("/review-requests")).map((r) => r.body);
    expect(sentBodies).toEqual(inputs);
  });
});

describe("CONTRACT coverage", () => {
  afterAll(() => {
    covered.clear();
  });

  it("CONTRACT: every declared status of every operation and every event type was checked", () => {
    for (const [path, item] of Object.entries(paths)) {
      for (const [method, op] of Object.entries(obj(item, path))) {
        for (const status of Object.keys(obj(obj(op, `${path}.${method}`).responses, "responses"))) {
          expect(covered, `${method.toUpperCase()} ${path} ${status}`).toContain(`${method.toUpperCase()} ${path} ${status}`);
        }
      }
    }
    for (const type of enumOf("WebhookEventType")) expect(eventTypesSeen).toContain(type);
  });
});
