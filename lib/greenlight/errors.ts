// Typed errors of the Greenlight client (decision 058). Messages never contain the API key,
// an Idempotency-Key or an access-link URL, so they are safe to log.

/** Base class: every failure of a Greenlight call is one of the subclasses below. */
export class GreenlightError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GreenlightError";
  }
}

export type UnavailableReason = "timeout" | "network" | "server_error" | "not_configured";

/** Greenlight could not be reached or failed: timeout, network error, 5xx, or no configuration. */
export class GreenlightUnavailableError extends GreenlightError {
  readonly reason: UnavailableReason;
  /** HTTP status for `server_error`. */
  readonly status: number | null;

  constructor(reason: UnavailableReason, status: number | null = null) {
    super(`Greenlight unavailable (${reason}${status === null ? "" : ` ${status}`})`);
    this.name = "GreenlightUnavailableError";
    this.reason = reason;
    this.status = status;
  }
}

/** `409`: the request conflicts with the review's current state (or the Idempotency-Key). */
export class GreenlightConflictError extends GreenlightError {
  readonly detail: string;

  constructor(detail: string) {
    super(`Greenlight conflict: ${detail}`);
    this.name = "GreenlightConflictError";
    this.detail = detail;
  }
}

/** Any other `4xx` (400, 401, 404, 422…): retrying will not help. `detail` is the problem's detail. */
export class GreenlightRejectedError extends GreenlightError {
  readonly status: number;
  readonly detail: string;

  constructor(status: number, detail: string) {
    super(`Greenlight rejected the request (${status}): ${detail}`);
    this.name = "GreenlightRejectedError";
    this.status = status;
    this.detail = detail;
  }
}

/** A success response whose body does not match the contract. */
export class GreenlightInvalidResponseError extends GreenlightError {
  readonly status: number;

  constructor(status: number, what: string) {
    super(`Greenlight response does not match the contract (${status}): ${what}`);
    this.name = "GreenlightInvalidResponseError";
    this.status = status;
  }
}
