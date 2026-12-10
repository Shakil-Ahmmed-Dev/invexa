import { IconBoxSeam } from "@tabler/icons-react";
import { ThemeToggleButton } from "@/components/layout/theme-toggle-button";

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[1.05fr_0.95fr]">
      <div className="relative hidden flex-col justify-between border-r bg-sidebar p-10 text-sidebar-foreground lg:flex">
        <div className="flex items-center gap-2.5">
          <div className="flex size-9 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <IconBoxSeam className="size-5" />
          </div>
          <div className="flex flex-col">
            <span className="text-base font-semibold tracking-tight">Invexa</span>
            <span className="text-xs text-muted-foreground">
              Inventory Control Plane
            </span>
          </div>
        </div>

        <div className="flex max-w-md flex-col gap-4">
          <h1 className="text-3xl font-semibold tracking-tight">
            Authoritative stock, reservations, and multi-ERP sync in one ledger.
          </h1>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Manage global product catalogs, store-specific pricing, central or
            warehouse stock pools, order-bound reservations, and live ERP
            migrations with full transactional auditability.
          </p>
        </div>

        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>Single-organization multi-store ledger</span>
          <span className="font-mono">API v1</span>
        </div>
      </div>

      <div className="flex flex-col justify-between p-6 md:p-10">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 lg:hidden">
            <div className="flex size-8 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <IconBoxSeam className="size-4" />
            </div>
            <span className="font-semibold tracking-tight">Invexa</span>
          </div>
          <div className="ml-auto">
            <ThemeToggleButton />
          </div>
        </div>

        <div className="mx-auto flex w-full max-w-sm flex-col gap-6 py-8">
          {children}
        </div>

        <div className="text-center text-xs text-muted-foreground">
          Access is provisioned by your platform administrator.
        </div>
      </div>
    </div>
  );
}
