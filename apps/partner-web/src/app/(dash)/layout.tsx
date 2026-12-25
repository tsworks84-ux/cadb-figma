import { Suspense } from "react";
import { Shell } from "@/components/shell";
import { Spinner } from "@/components/ui";

export default function DashLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<Spinner />}>
      <Shell>{children}</Shell>
    </Suspense>
  );
}
