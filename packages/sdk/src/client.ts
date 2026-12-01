export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}
export function localApiUrl(value = "http://127.0.0.1:4000") {
  const url = new URL(value);
  if (
    (url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
      )) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    throw new Error("API_URL must be an HTTPS or loopback HTTP origin");
  return url.origin;
}
export async function apiRequest<T = unknown>(
  base: string,
  path: string,
  method = "GET",
  body?: unknown,
  options: { csrfToken?: string; cookie?: string; origin?: string } = {},
): Promise<T> {
  const response = await fetch(`${localApiUrl(base)}${path}`, {
    method,
    credentials: "include",
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(options.csrfToken ? { "X-CSRF-Token": options.csrfToken } : {}),
      ...(options.cookie ? { Cookie: options.cookie } : {}),
      ...(options.origin ? { Origin: options.origin } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(25000),
  });
  const data = await response.json();
  if (!response.ok)
    throw new ApiError(
      response.status,
      data.error?.code ?? "API_ERROR",
      data.error?.message ?? `Request failed (${response.status})`,
      data.error?.details,
    );
  return data as T;
}
