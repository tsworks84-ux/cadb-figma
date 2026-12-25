"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import type { Me } from "./types";

export const useMe = () => useQuery({ queryKey: ["me"], queryFn: () => api<Me>("/me"), staleTime: 60_000 });

/** A data-service read that waits until a project is chosen. */
export const useData = <T,>(path: string | null) =>
  useQuery({ queryKey: ["data", path], queryFn: () => api<T>(path!), enabled: !!path });
