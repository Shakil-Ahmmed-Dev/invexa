"use client";

import * as React from "react";
import { IconAlertTriangle, IconKey } from "@tabler/icons-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { CopyButton } from "./copy-button";

export function SecretRevealDialog({
  open,
  onOpenChange,
  title,
  description,
  secretLabel,
  secretValue,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  secretLabel: string;
  secretValue: string | null;
}) {
  const [acknowledgedFor, setAcknowledgedFor] = React.useState<string | null>(
    null,
  );
  const acknowledged = Boolean(secretValue) && acknowledgedFor === secretValue;

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !acknowledged) return;
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent showCloseButton={false} className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <IconKey className="size-4 text-primary" />
            {title}
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        <Alert>
          <IconAlertTriangle />
          <AlertTitle>Shown once</AlertTitle>
          <AlertDescription>
            Store this {secretLabel.toLowerCase()} securely now. Invexa only
            retains a cryptographic hash/reference and cannot display it again.
          </AlertDescription>
        </Alert>

        <div className="flex flex-col gap-2">
          <span className="text-xs font-medium text-muted-foreground">
            {secretLabel}
          </span>
          <div className="flex items-center gap-2 rounded-lg border bg-muted/40 p-3">
            <code className="min-w-0 flex-1 break-all font-mono text-xs text-foreground">
              {secretValue ?? ""}
            </code>
            {secretValue ? (
              <CopyButton value={secretValue} label="Copy" variant="outline" size="sm" />
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-2.5 pt-1">
          <Checkbox
            id="secret-acknowledged"
            checked={acknowledged}
            onCheckedChange={(checked) =>
              setAcknowledgedFor(checked === true ? secretValue : null)
            }
          />
          <Label htmlFor="secret-acknowledged" className="text-sm font-normal">
            I have copied and stored this secret securely.
          </Label>
        </div>

        <DialogFooter>
          <Button
            type="button"
            disabled={!acknowledged}
            onClick={() => onOpenChange(false)}
          >
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
