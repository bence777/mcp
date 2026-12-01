import { useCallback, useEffect, useState } from "react";
import { apiRequest } from "@evolving/sdk";
export const API_URL = process.env.NEXT_PUBLIC_API_URL || "/api/cms";
let csrfToken = "";
export function setCsrfToken(value: string) {
  csrfToken = value;
}
export async function api<T = unknown>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  let result: T;
  try {
    result = await apiRequest<T>(
      API_URL.startsWith("/") ? window.location.origin : API_URL,
      `${API_URL.startsWith("/") ? API_URL : ""}${path}`,
      method,
      body,
      { csrfToken },
    );
  } catch (error) {
    if (
      (error as { status?: number }).status === 401 &&
      typeof window !== "undefined"
    )
      window.dispatchEvent(new Event("evolving-auth-expired"));
    throw error;
  }
  if (method !== "GET" && typeof window !== "undefined")
    window.dispatchEvent(new Event("evolving-refresh"));
  return result;
}
export function useResource<T>(path: string | null) {
  const [state, setState] = useState<{
    path: string | null;
    data?: T;
    error?: string;
    loading: boolean;
  }>({ path, loading: !!path });
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  useEffect(() => {
    window.addEventListener("evolving-refresh", refresh);
    return () => window.removeEventListener("evolving-refresh", refresh);
  }, [refresh]);
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    void api<T>(path)
      .then((data) => {
        if (!controller.signal.aborted)
          setState({ path, data, loading: false });
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setState({ path, error: error.message, loading: false });
      });
    return () => controller.abort();
  }, [path, revision]);
  return {
    data: state.path === path ? state.data : undefined,
    error: state.path === path ? state.error : undefined,
    loading: !!path && (state.path !== path || state.loading),
    refresh,
  };
}
