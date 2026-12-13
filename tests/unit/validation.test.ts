import { describe, expect, it } from "vitest";
import {
  applicationInputSchema,
  DATE_SENT_FUTURE_MESSAGE,
  EMAIL_DOMAIN_MESSAGE,
  greenlightWebhookEventSchema,
  markAsSentSchema,
  registrationSchema,
  statusChangeInputSchema,
  type StatusChangeContext,
} from "@/lib/validation";

const TODAY = "2026-11-15";

type ParseResult = { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } };

/** Error messages grouped by the first path segment (the form field). */
function fieldErrors(result: ParseResult): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const issue of result.error?.issues ?? []) {
    const key = String(issue.path[0] ?? "");
    (out[key] ??= []).push(issue.message);
  }
  return out;
}

describe("Registration (US01-1, US01-2)", () => {
  const valid = { name: "Ana Demo", email: "ana@up.pt", password: "12345678" };
  const parse = (patch: Partial<typeof valid>) => registrationSchema().safeParse({ ...valid, ...patch });

  it("US01-1: name, @up.pt email and an 8-character password are accepted", () => {
    expect(parse({}).success).toBe(true);
  });

  it("US01-2: ana@gmail.com is rejected with the University of Porto message", () => {
    const result = parse({ email: "ana@gmail.com" });
    expect(result.success).toBe(false);
    expect(fieldErrors(result).email).toContain(EMAIL_DOMAIN_MESSAGE);
    expect(EMAIL_DOMAIN_MESSAGE).toBe("Use your University of Porto email (@up.pt or @fe.up.pt)");
  });

  it("US01-2: the domain check ignores case (ANA@UP.PT is accepted)", () => {
    expect(parse({ email: "ANA@UP.PT" }).success).toBe(true);
  });

  it("US01-2: @fe.up.pt is accepted", () => {
    expect(parse({ email: "ana@fe.up.pt" }).success).toBe(true);
  });

  it("US01-2: subdomains such as @edu.fe.up.pt are rejected (exact domains only)", () => {
    expect(fieldErrors(parse({ email: "ana@edu.fe.up.pt" })).email).toContain(EMAIL_DOMAIN_MESSAGE);
  });

  it("US01-2: look-alike domains (@notup.pt, @up.pt.com) are rejected", () => {
    expect(parse({ email: "ana@notup.pt" }).success).toBe(false);
    expect(parse({ email: "ana@up.pt.com" }).success).toBe(false);
  });

  it("US01-1: a 7-character password is rejected", () => {
    expect(fieldErrors(parse({ password: "1234567" })).password).toBeDefined();
  });

  it("US01-1: an empty name is rejected", () => {
    expect(fieldErrors(parse({ name: "   " })).name).toBeDefined();
  });
});

describe("Application input (US02-2, US02-3, US02-7, SPEC §10)", () => {
  const valid = {
    company: "Lumen Energy",
    roleTitle: "Operations Trainee",
    sector: "Energy & Utilities",
    channel: "Career Fair",
    jobType: "Trainee programme",
    dateSent: TODAY,
  };
  const parse = (patch: Record<string, unknown>) => applicationInputSchema(TODAY).safeParse({ ...valid, ...patch });

  it("US02-1: a complete application is accepted", () => {
    expect(parse({}).success).toBe(true);
  });

  it.each(["company", "roleTitle", "sector", "channel", "jobType", "dateSent"])(
    "US02-2: missing %s → error on that field only",
    (field) => {
      const result = parse({ [field]: undefined });
      expect(result.success).toBe(false);
      expect(Object.keys(fieldErrors(result))).toEqual([field]);
    },
  );

  it.each(["sector", "channel", "jobType", "dateSent"])(
    "US02-2: %s sent empty by the form ('') → error on that field only",
    (field) => {
      expect(Object.keys(fieldErrors(parse({ [field]: "" })))).toEqual([field]);
    },
  );

  it.each(["company", "roleTitle"])("US02-2: %s with only spaces is treated as empty", (field) => {
    expect(fieldErrors(parse({ [field]: "   " }))[field]).toBeDefined();
  });

  it("US02-3: date sent defaults to today, and today is accepted", () => {
    expect(parse({ dateSent: TODAY }).success).toBe(true);
  });

  it("US02-3: a date in the future → 'Date sent cannot be in the future'", () => {
    const result = parse({ dateSent: "2026-11-16" });
    expect(fieldErrors(result).dateSent).toContain(DATE_SENT_FUTURE_MESSAGE);
    expect(DATE_SENT_FUTURE_MESSAGE).toBe("Date sent cannot be in the future");
  });

  it("US02-3: an invalid date is rejected", () => {
    expect(fieldErrors(parse({ dateSent: "2026-02-30" })).dateSent).toBeDefined();
  });

  it.each([
    ["sector", "Aerospace"],
    ["channel", "Carrier pigeon"],
    ["jobType", "Part-time"],
  ])("US02-7: %s outside the fixed list ('%s') is rejected", (field, value) => {
    expect(fieldErrors(parse({ [field]: value }))[field]).toBeDefined();
  });

  it("§10: company and role of 120 characters are accepted", () => {
    expect(parse({ company: "C".repeat(120), roleTitle: "R".repeat(120) }).success).toBe(true);
  });

  it("§10: company or role of 121 characters is rejected", () => {
    const errors = fieldErrors(parse({ company: "C".repeat(121), roleTitle: "R".repeat(121) }));
    expect(errors.company).toBeDefined();
    expect(errors.roleTitle).toBeDefined();
  });

  it("§10: length is measured after trimming, and values are trimmed", () => {
    const result = applicationInputSchema(TODAY).safeParse({
      ...valid,
      company: `  ${"C".repeat(120)}  `,
      roleTitle: "  Analyst  ",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.company).toBe("C".repeat(120));
      expect(result.data.roleTitle).toBe("Analyst");
    }
  });
});

describe("Draft input (US17-1, US17-5)", () => {
  const valid = {
    company: "Lumen Energy",
    roleTitle: "Operations Trainee",
    sector: "Energy & Utilities",
    channel: "Career Fair",
    jobType: "Trainee programme",
  };
  const parse = (patch: Record<string, unknown>) => applicationInputSchema(TODAY).safeParse({ ...valid, ...patch });

  it("US17-1: 'Sent' stays the default — without a choice, the date sent is still required", () => {
    const result = parse({});
    expect(result.success).toBe(false);
    expect(Object.keys(fieldErrors(result))).toEqual(["dateSent"]);
    const ok = parse({ dateSent: TODAY });
    expect(ok.success && ok.data.sendState).toBe("sent");
  });

  it("US17-1: 'Not sent yet (draft)' is accepted without a date sent", () => {
    const result = parse({ sendState: "draft" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.sendState).toBe("draft");
      expect(result.data).not.toHaveProperty("dateSent");
    }
  });

  it("US17-1: a date sent submitted with a draft is ignored (the form may still post the hidden field)", () => {
    const result = parse({ sendState: "draft", dateSent: "2026-11-30" });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data).not.toHaveProperty("dateSent");
  });

  it("US17-1: an unknown status choice is rejected", () => {
    expect(fieldErrors(parse({ sendState: "interview", dateSent: TODAY })).sendState).toBeDefined();
  });

  it("US17-5: the deadline is optional; empty means no deadline", () => {
    const result = parse({ sendState: "draft", deadline: "" });
    expect(result.success && result.data.sendState === "draft" && result.data.deadline).toBe(null);
  });

  it("US17-5: a deadline in the future is accepted", () => {
    const result = parse({ sendState: "draft", deadline: "2026-12-20" });
    expect(result.success && result.data.sendState === "draft" && result.data.deadline).toBe("2026-12-20");
  });

  it("US17-5: an invalid deadline is rejected on the deadline field", () => {
    expect(Object.keys(fieldErrors(parse({ sendState: "draft", deadline: "2026-02-30" })))).toEqual(["deadline"]);
  });
});

describe("Mark as sent input (US17-3)", () => {
  const parse = (input: Record<string, unknown>) => markAsSentSchema(TODAY).safeParse(input);

  it("US17-3: today (the pre-filled date) is accepted", () => {
    expect(parse({ dateSent: TODAY }).success).toBe(true);
  });

  it("US17-3: an earlier date is accepted (editable)", () => {
    expect(parse({ dateSent: "2026-11-10" }).success).toBe(true);
  });

  it("US17-3: a date in the future → 'Date sent cannot be in the future'", () => {
    expect(fieldErrors(parse({ dateSent: "2026-11-16" })).dateSent).toContain(DATE_SENT_FUTURE_MESSAGE);
  });

  it("US17-3: an empty date is rejected", () => {
    expect(fieldErrors(parse({ dateSent: "" })).dateSent).toBeDefined();
  });
});

describe("Status change input (US04-2, US04-3, R6)", () => {
  const ctx: StatusChangeContext = {
    currentStatus: "sent",
    dateSent: "2026-10-01",
    lastChangeOn: "2026-10-01",
    today: TODAY,
  };
  const parse = (input: Record<string, unknown>, patch: Partial<StatusChangeContext> = {}) =>
    statusChangeInputSchema({ ...ctx, ...patch }).safeParse(input);

  it("US04-1: In process on 18 Oct is accepted", () => {
    expect(parse({ status: "in_process", changedOn: "2026-10-18" }).success).toBe(true);
  });

  it("US04-2: No response is not a selectable status", () => {
    expect(fieldErrors(parse({ status: "no_response", changedOn: TODAY })).status).toBeDefined();
  });

  it("US04-2: the current status cannot be selected again", () => {
    expect(fieldErrors(parse({ status: "sent", changedOn: TODAY })).status).toBeDefined();
  });

  it("US04-3: today (the pre-filled date) is accepted", () => {
    expect(parse({ status: "interview", changedOn: TODAY }).success).toBe(true);
  });

  it("US04-3: a future date is rejected", () => {
    expect(fieldErrors(parse({ status: "interview", changedOn: "2026-11-16" })).changedOn).toBeDefined();
  });

  it("US04-3: a date before the date sent is rejected", () => {
    expect(fieldErrors(parse({ status: "interview", changedOn: "2026-09-30" })).changedOn).toBeDefined();
  });

  it("US04-3: a date before the last status change is rejected", () => {
    const result = parse(
      { status: "interview", changedOn: "2026-10-10" },
      { currentStatus: "in_process", lastChangeOn: "2026-10-18" },
    );
    expect(fieldErrors(result).changedOn).toBeDefined();
  });

  it("US17-3: a draft cannot use the status change form — 'Mark the application as sent first'", () => {
    const result = parse(
      { status: "in_process", changedOn: TODAY },
      { currentStatus: "draft", dateSent: null, lastChangeOn: null },
    );
    expect(fieldErrors(result).status).toContain("Mark the application as sent first");
  });

  it("US04-8: from No response, a manual status is accepted (late reply)", () => {
    expect(
      parse({ status: "interview", changedOn: TODAY }, { currentStatus: "no_response", lastChangeOn: "2026-11-01" })
        .success,
    ).toBe(true);
  });
});

describe("US18 — Greenlight webhook body (contract WebhookEvent)", () => {
  // Contract example "newVersion" (docs/integration/greenlight-api.yaml), fictional ids
  const newVersion = {
    eventId: "evt_0001",
    type: "new_version",
    sequence: 1,
    occurredAt: "2026-12-14T10:30:00Z",
    reviewRequestId: "rr_7d1e0c94",
    externalApplicationId: "3f6c2a1e-8b4d-4c3a-9e2f-1a7b5d9c0e41",
    data: { status: "in_review", currentStep: 1, currentStepName: "Peer review", totalSteps: 3, version: 1 },
  };
  const parse = (body: unknown) => greenlightWebhookEventSchema.safeParse(body);

  it("US18-2: the contract's newVersion example is accepted", () => {
    expect(parse(newVersion).success).toBe(true);
  });

  it("US18-2: nullable step, step name and version are accepted (cancelled before any upload)", () => {
    const body = {
      ...newVersion,
      type: "cancelled",
      data: { status: "cancelled", currentStep: null, currentStepName: null, totalSteps: 3, version: null },
    };
    expect(parse(body).success).toBe(true);
  });

  it("US18-2: extra members are ignored (contract: new optional fields)", () => {
    const result = parse({ ...newVersion, extra: 1, data: { ...newVersion.data, reviewer: "x" } });
    expect(result.success).toBe(true);
  });

  it("US18-6: an unknown type or status is accepted by the schema (R14 ignores it)", () => {
    expect(parse({ ...newVersion, type: "comment_added" }).success).toBe(true);
    expect(parse({ ...newVersion, data: { ...newVersion.data, status: "on_hold" } }).success).toBe(true);
  });

  it("US18-7: a missing required field is rejected", () => {
    for (const key of Object.keys(newVersion)) {
      const body: Record<string, unknown> = { ...newVersion };
      delete body[key];
      expect(parse(body).success, key).toBe(false);
    }
    for (const key of Object.keys(newVersion.data)) {
      const data: Record<string, unknown> = { ...newVersion.data };
      delete data[key];
      expect(parse({ ...newVersion, data }).success, `data.${key}`).toBe(false);
    }
  });

  it("US18-7: sequence 0, a negative or fractional sequence is rejected (minimum 1, integer)", () => {
    for (const sequence of [0, -1, 1.5, "1"]) {
      expect(parse({ ...newVersion, sequence }).success, String(sequence)).toBe(false);
    }
  });

  it("US18-7: a non-integer step, step 0 or totalSteps 0 is rejected", () => {
    expect(parse({ ...newVersion, data: { ...newVersion.data, currentStep: 1.5 } }).success).toBe(false);
    expect(parse({ ...newVersion, data: { ...newVersion.data, currentStep: 0 } }).success).toBe(false);
    expect(parse({ ...newVersion, data: { ...newVersion.data, totalSteps: 0 } }).success).toBe(false);
    expect(parse({ ...newVersion, data: { ...newVersion.data, version: 0 } }).success).toBe(false);
  });

  it("US18-7: occurredAt that is not a date-time is rejected", () => {
    expect(parse({ ...newVersion, occurredAt: "14 Dec 2026" }).success).toBe(false);
  });

  it("US18-7: empty eventId, type or reviewRequestId is rejected", () => {
    expect(parse({ ...newVersion, eventId: "" }).success).toBe(false);
    expect(parse({ ...newVersion, type: "" }).success).toBe(false);
    expect(parse({ ...newVersion, reviewRequestId: "" }).success).toBe(false);
  });
});
