"use client";

import { IconAlertOctagon } from "@tabler/icons-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { ApiProblemError } from "@/lib/api-client";
import { CopyButton } from "./copy-button";

interface IssueItem {
  path?: Array<string | number>;
  message?: string;
}

export function ProblemAlert({
  error,
  title,
  className,
}: {
  error: unknown;
  title?: string;
  className?: string;
}) {
  if (!error) return null;

  const isProblem = error instanceof ApiProblemError;
  const heading = title ?? (isProblem ? error.title : "Action failed");
  const detail = isProblem
    ? error.detail ?? error.title
    : error instanceof Error
      ? error.message
      : "An unexpected error occurred.";

  const issues: IssueItem[] =
    isProblem && Array.isArray(error.errors) ? (error.errors as IssueItem[]) : [];

  return (
    <Alert variant="destructive" className={className}>
      <IconAlertOctagon />
      <AlertTitle className="flex flex-wrap items-center gap-2">
        <span>{heading}</span>
        {isProblem ? (
          <Badge variant="outline" className="font-mono text-xs">
            {error.code}
          </Badge>
        ) : null}
      </AlertTitle>
      <AlertDescription className="flex flex-col gap-2">
        <span>{detail}</span>
        {issues.length > 0 ? (
          <ul className="ml-4 flex list-disc flex-col gap-1 text-xs">
            {issues.slice(0, 6).map((issue, idx) => (
              <li key={idx}>
                {issue.path?.length ? (
                  <span className="font-mono font-medium">
                    {issue.path.join(".")}:{" "}
                  </span>
                ) : null}
                {issue.message ?? "Invalid value"}
              </li>
            ))}
          </ul>
        ) : null}
        {isProblem && error.requestId ? (
          <div className="flex items-center gap-1.5 pt-1 text-xs text-muted-foreground">
            <span>Request ID:</span>
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-foreground">
              {error.requestId}
            </code>
            <CopyButton value={error.requestId} label="Copy request ID" />
          </div>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}
