"use client";

import { useActionState } from "react";
import { secondaryButtonClass } from "@/components/form-field";
import type { ReviewActionState } from "./review-messages";

type Action = (prev: ReviewActionState) => Promise<ReviewActionState>;

type Props = {
  /** e.g. "CV review": read by screen readers after each button label. */
  context: string;
  /** US20-4: absent for a cancelled review. */
  openAction?: Action;
  /** US20-5: drafts with an active review only. */
  refreshAction?: Action;
};

/** US20-4/5: "View comments in Greenlight" and "Refresh status" for one review. */
export function ReviewActionsButtons({ context, openAction, refreshAction }: Props) {
  if (!openAction && !refreshAction) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {openAction && <OpenButton action={openAction} context={context} />}
      {refreshAction && <RefreshButton action={refreshAction} context={context} />}
    </div>
  );
}

function Messages({ state }: { state: ReviewActionState }) {
  return (
    <>
      <p role="alert" className="text-sm text-danger empty:hidden">
        {state.error}
      </p>
      <p role="status" className="text-sm text-success empty:hidden">
        {state.status}
      </p>
    </>
  );
}

function OpenButton({ action, context }: { action: Action; context: string }) {
  // The action redirects to Greenlight's portal; the link never reaches this page (decision 059)
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="flex flex-col gap-1">
      <button type="submit" className={secondaryButtonClass} disabled={pending}>
        {pending ? "Opening…" : "View comments in Greenlight"}
        <span className="sr-only"> ({context})</span>
      </button>
      <Messages state={state} />
    </form>
  );
}

function RefreshButton({ action, context }: { action: Action; context: string }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="flex flex-col gap-1">
      <button type="submit" className={secondaryButtonClass} disabled={pending}>
        {pending ? "Refreshing…" : "Refresh status"}
        <span className="sr-only"> ({context})</span>
      </button>
      <Messages state={state} />
    </form>
  );
}
