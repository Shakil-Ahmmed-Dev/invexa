import { eq } from "drizzle-orm";
import { z } from "zod";
import { user } from "@/db/schema";
import { recordAudit } from "@/server/audit";
import { getAuth } from "@/server/auth";
import { requireUser } from "@/server/authz";
import { getDb } from "@/server/db";
import { AppError, ProblemCode } from "@/server/errors";
import { handleApi, jsonResponse, readJsonBody } from "@/server/http";

export const PasswordChangeInput = z
  .object({
    currentPassword: z.string().min(1),
    newPassword: z.string().min(8).max(128),
    revokeOtherSessions: z.boolean().optional(),
  })
  .strict()
  .meta({ id: "PasswordChangeInput" });

export const PasswordChangeResult = z
  .object({
    ok: z.literal(true),
    mustChangePassword: z.literal(false),
  })
  .meta({ id: "PasswordChangeResult" });

export async function POST(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    const sessionUser = await requireUser(request);
    const input = await readJsonBody(request, PasswordChangeInput);

    try {
      await getAuth().api.changePassword({
        headers: request.headers,
        body: {
          currentPassword: input.currentPassword,
          newPassword: input.newPassword,
          revokeOtherSessions: input.revokeOtherSessions ?? true,
        },
      });
    } catch (error) {
      const message =
        error instanceof Error && error.message
          ? error.message
          : "Current password is invalid or new password does not meet requirements.";
      throw new AppError(
        400,
        ProblemCode.BAD_REQUEST,
        "Password change failed",
        message,
      );
    }

    await getDb().transaction(async (tx) => {
      await tx
        .update(user)
        .set({ mustChangePassword: false, updatedAt: new Date() })
        .where(eq(user.id, sessionUser.id));

      await recordAudit(
        tx,
        { userId: sessionUser.id, requestId },
        {
          action: "user.password_changed",
          entityType: "user",
          entityId: sessionUser.id,
          before: { mustChangePassword: sessionUser.mustChangePassword },
          after: { mustChangePassword: false },
        },
      );
    });

    return jsonResponse({ ok: true, mustChangePassword: false }, { requestId });
  });
}
