import { Suspense } from "react";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { AppShellSkeleton } from "@/components/layout/app-shell-skeleton";
import { SessionProvider } from "@/components/providers/session-provider";
import { getServerSession } from "@/server/session";

async function SessionGate({ children }: { children: React.ReactNode }) {
  const session = await getServerSession();
  if (!session) {
    redirect("/login");
  }
  if (session.user.mustChangePassword) {
    redirect("/change-password");
  }

  return (
    <SessionProvider user={session.user} stores={session.stores}>
      <AppShell>{children}</AppShell>
    </SessionProvider>
  );
}

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <Suspense fallback={<AppShellSkeleton />}>
      <SessionGate>{children}</SessionGate>
    </Suspense>
  );
}
