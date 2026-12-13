// Errors thrown by services. The entry layer turns them into user-facing messages.

/** The resource does not exist or does not belong to the user (SPEC §10: "Not found"). */
export class NotFoundError extends Error {
  constructor() {
    super("Not found");
    this.name = "NotFoundError";
  }
}

/** The user's role cannot perform this action (US07-1: "Access denied"). */
export class AccessDeniedError extends Error {
  constructor() {
    super("Access denied");
    this.name = "AccessDeniedError";
  }
}

/** The input breaks a business rule the service enforces itself (e.g. R6). */
export class ValidationError extends Error {
  // A normal field, not a parameter property: the seed runs with Node's type stripping,
  // which only supports erasable syntax (tsconfig "erasableSyntaxOnly").
  readonly field: string;

  constructor(field: string, message: string) {
    super(message);
    this.name = "ValidationError";
    this.field = field;
  }
}

/** The action conflicts with the current state (e.g. a review of this document is already active, US19-2). */
export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConflictError";
  }
}

/** Another system Trilho depends on (Greenlight) is unavailable; the message is safe to show (US19-6). */
export class ServiceUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ServiceUnavailableError";
  }
}
