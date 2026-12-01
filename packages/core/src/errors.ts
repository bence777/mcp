export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}
export function requireValue<T>(
  value: T | undefined | null,
  message = "Resource not found",
): T {
  if (value === undefined || value === null)
    throw new AppError(404, "NOT_FOUND", message);
  return value;
}
export function assertValid(issues: string[], message = "Validation failed") {
  if (issues.length)
    throw new AppError(422, "VALIDATION_FAILED", message, issues);
}
