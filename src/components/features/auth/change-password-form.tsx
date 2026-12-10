"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { IconKey } from "@tabler/icons-react";
import { ProblemAlert } from "@/components/shared/problem-alert";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import { apiFetch } from "@/lib/api-client";

export function ChangePasswordForm({
  mustChangePassword,
  userEmail,
}: {
  mustChangePassword: boolean;
  userEmail: string;
}) {
  const router = useRouter();
  const [currentPassword, setCurrentPassword] = React.useState("");
  const [newPassword, setNewPassword] = React.useState("");
  const [confirmPassword, setConfirmPassword] = React.useState("");
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<unknown>(null);
  const [validationError, setValidationError] = React.useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setValidationError(null);

    if (newPassword.length < 8) {
      setValidationError("New password must be at least 8 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setValidationError("New password and confirmation do not match.");
      return;
    }

    setPending(true);
    try {
      await apiFetch<{ ok: true; mustChangePassword: false }>(
        "/api/v1/me/password",
        {
          method: "POST",
          body: JSON.stringify({
            currentPassword,
            newPassword,
            revokeOtherSessions: true,
          }),
        },
      );
      toast.add({
        type: "success",
        title: "Password updated",
        description: "Your account password has been changed.",
      });
      router.replace("/");
      router.refresh();
    } catch (err) {
      setError(err);
    } finally {
      setPending(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <IconKey className="size-4 text-muted-foreground" />
          Update password
        </CardTitle>
        <CardDescription>
          Signed in as <span className="font-medium text-foreground">{userEmail}</span>
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="flex flex-col gap-5">
          {mustChangePassword ? (
            <Alert>
              <AlertTitle>Password change required</AlertTitle>
              <AlertDescription>
                Set a personal password before accessing inventory operations.
              </AlertDescription>
            </Alert>
          ) : null}

          <ProblemAlert error={error} />

          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="current-password">Current password</FieldLabel>
              <Input
                id="current-password"
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
                disabled={pending}
              />
            </Field>
            <Field data-invalid={Boolean(validationError) || undefined}>
              <FieldLabel htmlFor="new-password">New password</FieldLabel>
              <Input
                id="new-password"
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                aria-invalid={Boolean(validationError) || undefined}
                required
                minLength={8}
                disabled={pending}
              />
              <FieldDescription>Minimum 8 characters.</FieldDescription>
            </Field>
            <Field data-invalid={Boolean(validationError) || undefined}>
              <FieldLabel htmlFor="confirm-password">Confirm new password</FieldLabel>
              <Input
                id="confirm-password"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                aria-invalid={Boolean(validationError) || undefined}
                required
                minLength={8}
                disabled={pending}
              />
              {validationError ? (
                <FieldError>{validationError}</FieldError>
              ) : null}
            </Field>
          </FieldGroup>

          <div className="flex items-center gap-2">
            {!mustChangePassword ? (
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => router.back()}
              >
                Cancel
              </Button>
            ) : null}
            <Button type="submit" disabled={pending} className="flex-1">
              {pending ? <Spinner data-icon="inline-start" /> : null}
              {pending ? "Updating..." : "Save password"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
