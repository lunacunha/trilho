// Display helpers for the pipeline and the application page. Pure: "today" is a parameter.
// Presentation only — no business rule (SPEC §5) lives here.
import { daysBetween } from "./rules/dates.ts";

/** A deadline is "soon" (reminder colours) when 3 days or fewer are left, or it has passed. */
export const DEADLINE_SOON_DAYS = 3;

/** e.g. "5 days left", "1 day left", "Due today", "Deadline passed". */
export function deadlineCountdown(deadline: string, today: string): { text: string; soon: boolean } {
  const days = daysBetween(today, deadline);
  const soon = days <= DEADLINE_SOON_DAYS;
  if (days < 0) return { text: "Deadline passed", soon };
  if (days === 0) return { text: "Due today", soon };
  return { text: `${days} ${days === 1 ? "day" : "days"} left`, soon };
}

/**
 * Initials for the account circle: first letters of the first and last words, upper case.
 * "Ana Sofia Martins" → "AM", "Beatriz" → "B", "  élio   costa " → "ÉC".
 */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "";
  const first = (word: string) => Array.from(word)[0].toLocaleUpperCase("pt-PT");
  return words.length === 1 ? first(words[0]) : first(words[0]) + first(words[words.length - 1]);
}

/** Pipeline summary line, e.g. "4 applications · 1 needs a follow-up". */
export function pipelineSummary(total: number, followUps: number): string {
  const applications = `${total} ${total === 1 ? "application" : "applications"}`;
  return `${applications} · ${followUps} ${followUps === 1 ? "needs" : "need"} a follow-up`;
}
