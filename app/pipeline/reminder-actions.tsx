"use client";

import { useActionState } from "react";
import type { ReminderActionState } from "./actions";

type Props = {
  daysQuiet: number;
  /** Company and role, so each button has a unique accessible name. */
  context: string;
  action: (prev: ReminderActionState, formData: FormData) => Promise<ReminderActionState>;
};

const buttonClass =
  "inline-flex min-h-11 items-center justify-center rounded-full border border-border bg-surface-raised px-3 text-sm font-medium whitespace-nowrap text-fg hover:bg-secondary focus:outline-2 focus:outline-offset-2 focus:outline-focus disabled:opacity-60";

/** US05-1/5/6: "N days · Follow up?" with "Follow-up done" and "Dismiss". */
export function ReminderActions({ daysQuiet, context, action }: Props) {
  const [state, formAction, pending] = useActionState(action, {});

  return (
    <form action={formAction} className="mt-3 border-t border-reminder-fg/20 pt-3">
      <p className="text-sm font-semibold text-reminder-fg">
        {daysQuiet} {daysQuiet === 1 ? "day" : "days"} · Follow up?
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="submit"
          name="outcome"
          value="followup_done"
          className={buttonClass}
          disabled={pending}
          aria-label={`Follow-up done: ${context}`}
        >
          Follow-up done
        </button>
        <button
          type="submit"
          name="outcome"
          value="dismissed"
          className={buttonClass}
          disabled={pending}
          aria-label={`Dismiss reminder: ${context}`}
        >
          Dismiss
        </button>
      </div>
      <p aria-live="polite" className="mt-1 text-sm text-danger">
        {state.message}
      </p>
    </form>
  );
}
