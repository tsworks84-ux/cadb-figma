"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** My To-Do moved into Loop (personal to-dos are Loop's private tasks). Old links land there. */
export default function TodosMovedPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace(`/dashboard/loop${window.location.search}`);
  }, [router]);
  return <div className="py-16 text-center text-sm text-gray-400">My To-Do is now part of Loop…</div>;
}
