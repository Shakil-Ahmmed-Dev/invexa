"use client";

import { toast } from "@/components/ui/toast";

export interface ProblemDetailsShape {
  type?: string;
  title?: string;
  status?: number;
  code?: string;
  detail?: string;
  instance?: string;
  requestId?: string;
  errors?: unknown;
}

export class ApiProblemError extends Error {
  readonly status: number;
  readonly code: string;
  readonly title: string;
  readonly detail?: string;
  readonly instance?: string;
  readonly requestId?: string;
  readonly errors?: unknown;
  readonly retryAfter?: string | null;

  constructor(
    problem: ProblemDetailsShape & { status: number; code: string; title: string },
    retryAfter?: string | null,
  ) {
    super(problem.detail ?? problem.title);
    this.name = "ApiProblemError";
    this.status = problem.status;
    this.code = problem.code;
    this.title = problem.title;
    this.detail = problem.detail;
    this.instance = problem.instance;
    this.requestId = problem.requestId;
    this.errors = problem.errors;
    this.retryAfter = retryAfter;
  }
}

export function buildQueryString(
  params: Record<string, string | number | boolean | null | undefined>,
): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    search.set(key, String(value));
  }
  const encoded = search.toString();
  return encoded ? `?${encoded}` : "";
}

let sessionRedirectPending = false;

export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has("Accept")) {
    headers.set("Accept", "application/json");
  }
  if (init.body !== undefined && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(path, {
    ...init,
    credentials: "same-origin",
    headers,
  });

  if (response.status === 204) {
    return undefined as T;
  }

  const requestIdHeader = response.headers.get("x-request-id") ?? undefined;
  const contentType = response.headers.get("content-type") ?? "";
  const isJson =
    contentType.includes("application/json") ||
    contentType.includes("application/problem+json");

  const payload = isJson ? ((await response.json().catch(() => null)) as unknown) : null;

  if (!response.ok) {
    const body =
      payload && typeof payload === "object"
        ? (payload as ProblemDetailsShape)
        : undefined;

    const retryAfter = response.headers.get("Retry-After");
    const err = new ApiProblemError(
      {
        status: body?.status ?? response.status,
        code: body?.code ?? (response.status === 401 ? "UNAUTHORIZED" : "HTTP_ERROR"),
        title: body?.title ?? (response.statusText || "Request failed"),
        detail: body?.detail,
        instance: body?.instance,
        requestId: body?.requestId ?? requestIdHeader,
        errors: body?.errors,
      },
      retryAfter,
    );

    if (err.status === 401 && typeof window !== "undefined" && !sessionRedirectPending) {
      sessionRedirectPending = true;
      toast.add({
        type: "error",
        title: "Session expired",
        description: "Sign in again to continue.",
      });
      const current = `${window.location.pathname}${window.location.search}`;
      const nextParam = current && current !== "/login" ? `?next=${encodeURIComponent(current)}` : "";
      window.location.replace(`/login${nextParam}`);
    }

    throw err;
  }

  return payload as T;
}

export function getErrorMessage(error: unknown): string {
  if (error instanceof ApiProblemError) {
    if (error.status === 429 && error.retryAfter) {
      return `${error.detail ?? error.title} Retry in ${error.retryAfter}s.`;
    }
    return error.detail ?? error.title;
  }
  if (error instanceof Error) return error.message;
  return "An unexpected error occurred.";
}
