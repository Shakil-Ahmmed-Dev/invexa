import { toNextJsHandler } from "better-auth/next-js";
import { getAuth } from "@/server/auth";

/**
 * Better Auth catch-all. Constructs the handler lazily so importing this module
 * during build does not require runtime secrets.
 */
function handler() {
  return toNextJsHandler(getAuth());
}

export function GET(request: Request) {
  return handler().GET(request);
}

export function POST(request: Request) {
  return handler().POST(request);
}
