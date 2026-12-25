import clsx from "clsx";
import type { ReactNode } from "react";

// Wide tables scroll sideways inside their card on small screens, with the
// first column pinned so each row stays identifiable.
export function Table({ head, children, className }: { head: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={clsx("overflow-x-auto", className)}>
      <table className="w-full min-w-max border-collapse text-sm">
        <thead className="bg-canvas text-left text-xs font-medium uppercase tracking-wide text-ink-muted">{head}</thead>
        <tbody className="divide-y divide-line">{children}</tbody>
      </table>
    </div>
  );
}

export const th = "px-4 py-2 font-medium";
export const thFirst = "sticky left-0 z-10 bg-canvas px-4 py-2 font-medium";
export const td = "px-4 py-2.5 align-middle";
export const tdFirst = "sticky left-0 z-10 bg-white px-4 py-2.5 align-middle";
