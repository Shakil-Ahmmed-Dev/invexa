"use client";

import * as React from "react";
import { IconAlertTriangle } from "@tabler/icons-react";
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
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import { apiFetch } from "@/lib/api-client";

export interface StoreSettingsData {
  storeId: string;
  reservationPolicyType: "MANUAL" | "AUTOMATIC" | "HYBRID";
  automaticReservationTtlSeconds: number;
  currencyCode: string;
  timezone: string;
  stockCacheDurationSeconds: number;
  webhookRetryConfig: Record<string, unknown> | null;
  reconciliationConfig: Record<string, unknown> | null;
  extras: Record<string, unknown> | null;
}

export function StoreSettingsTab({
  storeId,
  settings,
  isAdmin,
  isArchived,
  onUpdated,
}: {
  storeId: string;
  settings: StoreSettingsData | null;
  isAdmin: boolean;
  isArchived: boolean;
  onUpdated: () => Promise<void>;
}) {
  const settingsKey = settings
    ? `${settings.reservationPolicyType}:${settings.automaticReservationTtlSeconds}:${settings.currencyCode}:${settings.timezone}:${settings.stockCacheDurationSeconds}`
    : "default";

  return (
    <StoreSettingsForm
      key={settingsKey}
      storeId={storeId}
      settings={settings}
      isAdmin={isAdmin}
      isArchived={isArchived}
      onUpdated={onUpdated}
    />
  );
}

function StoreSettingsForm({
  storeId,
  settings,
  isAdmin,
  isArchived,
  onUpdated,
}: {
  storeId: string;
  settings: StoreSettingsData | null;
  isAdmin: boolean;
  isArchived: boolean;
  onUpdated: () => Promise<void>;
}) {
  const [policy, setPolicy] = React.useState<"MANUAL" | "AUTOMATIC">(
    settings?.reservationPolicyType === "AUTOMATIC" ? "AUTOMATIC" : "MANUAL",
  );
  const [ttlSeconds, setTtlSeconds] = React.useState(
    String(settings?.automaticReservationTtlSeconds ?? 3600),
  );
  const [currencyCode, setCurrencyCode] = React.useState(
    settings?.currencyCode ?? "BDT",
  );
  const [timezone, setTimezone] = React.useState(
    settings?.timezone ?? "Asia/Dhaka",
  );
  const [cacheSeconds, setCacheSeconds] = React.useState(
    String(settings?.stockCacheDurationSeconds ?? 60),
  );
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<unknown>(null);

  const readOnly = !isAdmin || isArchived;

  async function handleSave(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await apiFetch<StoreSettingsData>(`/api/v1/stores/${storeId}/settings`, {
        method: "PATCH",
        body: JSON.stringify({
          reservationPolicyType: policy,
          automaticReservationTtlSeconds: Number.parseInt(ttlSeconds, 10),
          currencyCode: currencyCode.trim().toUpperCase(),
          timezone: timezone.trim(),
          stockCacheDurationSeconds: Number.parseInt(cacheSeconds, 10),
        }),
      });
      toast.add({ type: "success", title: "Store settings saved" });
      await onUpdated();
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Store Configuration</CardTitle>
        <CardDescription>
          Reservation expiry policy, currency, timezone, and cache parameters.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSave} className="flex flex-col gap-5">
          <ProblemAlert error={error} />

          {settings?.currencyCode &&
          currencyCode.trim().toUpperCase() !== settings.currencyCode ? (
            <Alert>
              <IconAlertTriangle />
              <AlertTitle>Currency change guard</AlertTitle>
              <AlertDescription>
                Changing currency while store products have prices returns{" "}
                <code className="font-mono text-xs">STORE_REPRICING_REQUIRED</code>.
                Clear prices first before switching currency.
              </AlertDescription>
            </Alert>
          ) : null}

          <FieldGroup>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel>Reservation policy</FieldLabel>
                <Select
                  value={policy}
                  onValueChange={(v) =>
                    v && setPolicy(v as "MANUAL" | "AUTOMATIC")
                  }
                  disabled={readOnly}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="MANUAL">
                        MANUAL (no automatic expiry)
                      </SelectItem>
                      <SelectItem value="AUTOMATIC">
                        AUTOMATIC (expires after TTL)
                      </SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <FieldDescription>
                  HYBRID policy semantics are deferred and unsupported.
                </FieldDescription>
              </Field>

              <Field>
                <FieldLabel htmlFor="ss-ttl">
                  Automatic reservation TTL (seconds)
                </FieldLabel>
                <Input
                  id="ss-ttl"
                  type="number"
                  min={60}
                  max={604800}
                  value={ttlSeconds}
                  onChange={(e) => setTtlSeconds(e.target.value)}
                  disabled={readOnly}
                  className="font-mono tabular-nums"
                  required
                />
                <FieldDescription>
                  Allowed: 60s to 604,800s (7 days).{" "}
                  {Number.isFinite(Number(ttlSeconds))
                    ? `≈ ${Math.round(Number(ttlSeconds) / 60)} min`
                    : ""}
                </FieldDescription>
              </Field>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <Field>
                <FieldLabel htmlFor="ss-currency">
                  Currency (ISO 4217)
                </FieldLabel>
                <Input
                  id="ss-currency"
                  maxLength={3}
                  value={currencyCode}
                  onChange={(e) => setCurrencyCode(e.target.value.toUpperCase())}
                  disabled={readOnly}
                  className="font-mono uppercase"
                  required
                />
              </Field>

              <Field>
                <FieldLabel htmlFor="ss-tz">Timezone (IANA)</FieldLabel>
                <Input
                  id="ss-tz"
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  disabled={readOnly}
                  placeholder="Asia/Dhaka"
                  required
                />
              </Field>

              <Field>
                <FieldLabel htmlFor="ss-cache">
                  Stock cache duration (s)
                </FieldLabel>
                <Input
                  id="ss-cache"
                  type="number"
                  min={0}
                  max={3600}
                  value={cacheSeconds}
                  onChange={(e) => setCacheSeconds(e.target.value)}
                  disabled={readOnly}
                  className="font-mono tabular-nums"
                  required
                />
              </Field>
            </div>
          </FieldGroup>

          {!readOnly ? (
            <div className="flex justify-end">
              <Button type="submit" disabled={saving}>
                {saving ? <Spinner data-icon="inline-start" /> : null}
                Save settings
              </Button>
            </div>
          ) : null}
        </form>
      </CardContent>
    </Card>
  );
}
