"use client";

import * as React from "react";
import { IconKey, IconPlayerPlay, IconShieldLock } from "@tabler/icons-react";
import { useSession } from "@/components/providers/session-provider";
import { DataTableSkeleton } from "@/components/shared/data-table-skeleton";
import { JsonViewer } from "@/components/shared/json-viewer";
import { PageHeader } from "@/components/shared/page-header";
import { ProblemAlert } from "@/components/shared/problem-alert";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { apiFetch } from "@/lib/api-client";
import type {
  ErpAdapterDescriptorShape,
  ErpPreviewResponseShape,
} from "@/modules/erp/schemas";

const SAMPLE_PRODUCT = JSON.stringify(
  {
    _id: { $oid: "67123abc0000000000000001" },
    name: "Premium Basmati Rice 5kg",
    sellPrice: 850.5,
    purchasePrice: 710,
    inStock: 42,
    sku: "RICE-5KG",
    barcode: "8901234567890",
  },
  null,
  2,
);

const SAMPLE_ORDER = JSON.stringify(
  {
    _id: "67123abc0000000000000099",
    invoiceNumber: "INV-2026-1042",
    status: "Confirmed",
    shippingMethod: "Steadfast",
    entrySource: "Admin",
    items: [
      {
        productId: "67123abc0000000000000001",
        quantity: 2,
        sellPrice: 850.5,
      },
    ],
  },
  null,
  2,
);

export function ErpAdaptersPlayground() {
  const { isGlobalAdmin } = useSession();
  const [adapters, setAdapters] = React.useState<ErpAdapterDescriptorShape[]>(
    [],
  );
  const [loading, setLoading] = React.useState(isGlobalAdmin);
  const [error, setError] = React.useState<unknown>(null);

  const [selectedErp, setSelectedErp] = React.useState("grahok");
  const [kind, setKind] = React.useState<"product" | "order">("product");
  const [currency, setCurrency] = React.useState("BDT");
  const [payloadText, setPayloadText] = React.useState(SAMPLE_PRODUCT);
  const [previewLoading, setPreviewLoading] = React.useState(false);
  const [previewError, setPreviewError] = React.useState<unknown>(null);
  const [previewResult, setPreviewResult] =
    React.useState<ErpPreviewResponseShape | null>(null);

  React.useEffect(() => {
    if (!isGlobalAdmin) return;
    apiFetch<{ data: ErpAdapterDescriptorShape[] }>(
      "/api/v1/integrations/adapters",
    )
      .then((res) => {
        setAdapters(res.data);
        if (res.data[0]) setSelectedErp(res.data[0].erpKey);
      })
      .catch((err) => setError(err))
      .finally(() => setLoading(false));
  }, [isGlobalAdmin]);

  if (!isGlobalAdmin) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <IconShieldLock />
          </EmptyMedia>
          <EmptyTitle>Administrator access required</EmptyTitle>
          <EmptyDescription>
            ERP adapter contracts and preview playground are restricted to OWNER
            and ADMIN roles.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  async function handleRunPreview(event: React.FormEvent) {
    event.preventDefault();
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const payload = JSON.parse(payloadText) as Record<string, unknown>;
      const res = await apiFetch<ErpPreviewResponseShape>(
        `/api/v1/integrations/adapters/${encodeURIComponent(selectedErp)}/preview`,
        {
          method: "POST",
          body: JSON.stringify({
            kind,
            payload,
            currency: currency.trim().toUpperCase() || undefined,
          }),
        },
      );
      setPreviewResult(res);
    } catch (err) {
      setPreviewError(err);
    } finally {
      setPreviewLoading(false);
    }
  }

  const activeAdapter =
    adapters.find((a) => a.erpKey === selectedErp) ?? adapters[0] ?? null;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="ERP Adapters & Preview Playground"
        description="Inspect registered Grahok / Pushtidhara contracts and test raw Mongoose payload normalization before running imports."
        breadcrumbs={[
          { label: "Dashboard", href: "/" },
          { label: "ERP Clients", href: "/integrations" },
          { label: "ERP Adapters" },
        ]}
      />

      <ProblemAlert error={error} />

      {loading ? (
        <DataTableSkeleton rows={5} columns={4} />
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <IconKey className="size-4 text-muted-foreground" />
                Payload Normalization Playground
              </CardTitle>
              <CardDescription>
                Calls POST /api/v1/integrations/adapters/{selectedErp}/preview
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form
                onSubmit={handleRunPreview}
                className="flex flex-col gap-4"
              >
                <ProblemAlert error={previewError} />
                <FieldGroup>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Field>
                      <FieldLabel>Adapter</FieldLabel>
                      <Select
                        value={selectedErp}
                        onValueChange={(v) => v && setSelectedErp(v)}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            {adapters.map((a) => (
                              <SelectItem key={a.erpKey} value={a.erpKey}>
                                {a.displayName} ({a.erpKey})
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </Field>

                    <Field>
                      <FieldLabel>Payload kind</FieldLabel>
                      <Select
                        value={kind}
                        onValueChange={(v) => {
                          if (v === "product" || v === "order") {
                            setKind(v);
                            setPayloadText(
                              v === "product" ? SAMPLE_PRODUCT : SAMPLE_ORDER,
                            );
                          }
                        }}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            <SelectItem value="product">product</SelectItem>
                            <SelectItem value="order">order</SelectItem>
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </Field>

                    <Field>
                      <FieldLabel htmlFor="adp-curr">Currency</FieldLabel>
                      <Input
                        id="adp-curr"
                        maxLength={3}
                        value={currency}
                        onChange={(e) =>
                          setCurrency(e.target.value.toUpperCase())
                        }
                        className="font-mono uppercase"
                      />
                    </Field>
                  </div>

                  <Field>
                    <div className="flex items-center justify-between">
                      <FieldLabel htmlFor="adp-json">Raw ERP JSON</FieldLabel>
                      <div className="flex gap-1.5">
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          onClick={() => {
                            setKind("product");
                            setPayloadText(SAMPLE_PRODUCT);
                          }}
                        >
                          Load sample product
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          onClick={() => {
                            setKind("order");
                            setPayloadText(SAMPLE_ORDER);
                          }}
                        >
                          Load sample order
                        </Button>
                      </div>
                    </div>
                    <Textarea
                      id="adp-json"
                      rows={11}
                      value={payloadText}
                      onChange={(e) => setPayloadText(e.target.value)}
                      className="font-mono text-xs"
                      required
                    />
                  </Field>
                </FieldGroup>

                <Button type="submit" disabled={previewLoading}>
                  {previewLoading ? (
                    <Spinner data-icon="inline-start" />
                  ) : (
                    <IconPlayerPlay data-icon="inline-start" />
                  )}
                  Run normalization preview
                </Button>
              </form>

              {previewResult ? (
                <div className="mt-5 flex flex-col gap-3 border-t pt-4">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium">Result:</span>
                    <StatusBadge
                      status={previewResult.valid ? "ACTIVE" : "FAILED"}
                      label={previewResult.valid ? "Valid" : "Invalid"}
                    />
                  </div>
                  {previewResult.issues.length > 0 ? (
                    <div className="flex flex-col gap-1.5">
                      {previewResult.issues.map((issue, idx) => (
                        <div
                          key={idx}
                          className="flex items-center gap-2 rounded-md border p-2 text-xs"
                        >
                          <StatusBadge status={issue.severity} />
                          <span className="font-mono">{issue.code}</span>
                          <span className="text-muted-foreground">
                            {issue.message}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  <JsonViewer
                    title="Normalized DTO"
                    data={previewResult.normalized}
                  />
                </div>
              ) : null}
            </CardContent>
          </Card>

          {activeAdapter ? (
            <Card>
              <CardHeader>
                <CardTitle>{activeAdapter.displayName} Contract</CardTitle>
                <CardDescription>
                  Source: {activeAdapter.sourceSystem} · Default currency:{" "}
                  {activeAdapter.defaultCurrency} · Aliases:{" "}
                  {activeAdapter.aliases.join(", ") || "none"}
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(activeAdapter.orderStatusMap).map(
                    ([raw, action]) => (
                      <Badge key={raw} variant="outline" className="text-xs">
                        {raw} → {action}
                      </Badge>
                    ),
                  )}
                </div>

                <Tabs defaultValue="product">
                  <TabsList>
                    <TabsTrigger value="product">Product Fields</TabsTrigger>
                    <TabsTrigger value="order">Order Fields</TabsTrigger>
                    <TabsTrigger value="vendor">Vendor Entry</TabsTrigger>
                  </TabsList>

                  {(["product", "order", "vendorEntry"] as const).map((tabKey) => (
                    <TabsContent
                      key={tabKey}
                      value={tabKey === "vendorEntry" ? "vendor" : tabKey}
                      className="pt-3"
                    >
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Source</TableHead>
                            <TableHead>Target</TableHead>
                            <TableHead>Transform</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {activeAdapter.fieldMappings[tabKey].map((rule) => (
                            <TableRow key={`${rule.sourceField}-${rule.targetField}`}>
                              <TableCell className="font-mono text-xs">
                                {rule.sourceField}
                                {rule.required ? " *" : ""}
                              </TableCell>
                              <TableCell className="font-mono text-xs">
                                {rule.targetField}
                              </TableCell>
                              <TableCell className="text-xs text-muted-foreground">
                                {rule.transform}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </TabsContent>
                  ))}
                </Tabs>
              </CardContent>
            </Card>
          ) : null}
        </div>
      )}
    </div>
  );
}
