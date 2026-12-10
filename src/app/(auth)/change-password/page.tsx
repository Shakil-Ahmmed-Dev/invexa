import { Suspense } from "react";
import { redirect } from "next/navigation";
import { ChangePasswordForm } from "@/components/features/auth/change-password-form";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getServerSession } from "@/server/session";

async function ChangePasswordGate() {
  const session = await getServerSession();
  if (!session) {
    redirect("/login?next=/change-password");
  }

  return (
    <ChangePasswordForm
      mustChangePassword={session.user.mustChangePassword}
      userEmail={session.user.email}
    />
  );
}

export default function ChangePasswordPage() {
  return (
    <Suspense
      fallback={
        <Card>
          <CardHeader>
            <CardTitle>Update password</CardTitle>
            <CardDescription>Verifying session...</CardDescription>
          </CardHeader>
        </Card>
      }
    >
      <ChangePasswordGate />
    </Suspense>
  );
}
