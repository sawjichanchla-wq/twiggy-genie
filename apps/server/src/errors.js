export class AppError extends Error {
  constructor(message, { status = 400, code = "BAD_REQUEST", details = undefined } = {}) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function toErrorPayload(error) {
  if (error instanceof AppError) {
    const payload = {
      error: error.code,
      message: error.message,
    };
    if (error.details !== undefined) payload.details = error.details;
    return { status: error.status, payload };
  }
  return {
    status: 500,
    payload: {
      error: "INTERNAL_ERROR",
      message: error instanceof Error ? error.message : "Unexpected server error",
    },
  };
}
