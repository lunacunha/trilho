// UI redesign: the deadline countdown chip and the pipeline summary line (presentation only).
import { describe, expect, it } from "vitest";
import { deadlineCountdown, initials, pipelineSummary } from "../../lib/display.ts";

// Fictional names only
describe("Account initials (nav account indicator)", () => {
  it("two words → first letter of each", () => {
    expect(initials("Ana Martins")).toBe("AM");
  });

  it("three words → first and last word", () => {
    expect(initials("Ana Sofia Martins")).toBe("AM");
  });

  it("one word → one letter", () => {
    expect(initials("Beatriz")).toBe("B");
  });

  it("extra spaces are ignored", () => {
    expect(initials("  Rui    Pereira  ")).toBe("RP");
  });

  it("accented and lower-case letters → upper-case accented initials", () => {
    expect(initials("élio árvore")).toBe("ÉÁ");
  });

  it("an empty name → no initials", () => {
    expect(initials("   ")).toBe("");
  });
});

describe("Deadline countdown (application page and pipeline chips)", () => {
  const today = "2026-10-12";

  it("US17-5: deadline in 5 days → '5 days left', not soon", () => {
    expect(deadlineCountdown("2026-10-17", today)).toEqual({ text: "5 days left", soon: false });
  });

  it("US17-5: deadline in 4 days → not soon yet", () => {
    expect(deadlineCountdown("2026-10-16", today).soon).toBe(false);
  });

  it("US17-5: deadline in 3 days → '3 days left', reminder colours", () => {
    expect(deadlineCountdown("2026-10-15", today)).toEqual({ text: "3 days left", soon: true });
  });

  it("US17-5: deadline tomorrow → '1 day left' (singular)", () => {
    expect(deadlineCountdown("2026-10-13", today)).toEqual({ text: "1 day left", soon: true });
  });

  it("US17-5: deadline today → 'Due today'", () => {
    expect(deadlineCountdown("2026-10-12", today)).toEqual({ text: "Due today", soon: true });
  });

  it("US17-5: deadline yesterday → 'Deadline passed'", () => {
    expect(deadlineCountdown("2026-10-11", today)).toEqual({ text: "Deadline passed", soon: true });
  });

  it("US17-5: counts calendar days across the end of summer time", () => {
    expect(deadlineCountdown("2026-10-26", "2026-10-24").text).toBe("2 days left");
  });
});

describe("Pipeline summary line", () => {
  it("US03: plural counts", () => {
    expect(pipelineSummary(4, 2)).toBe("4 applications · 2 need a follow-up");
  });

  it("US05: one follow-up → 'needs'", () => {
    expect(pipelineSummary(4, 1)).toBe("4 applications · 1 needs a follow-up");
  });

  it("US03: one application, no follow-ups", () => {
    expect(pipelineSummary(1, 0)).toBe("1 application · 0 need a follow-up");
  });
});
