"use client";

import { useEffect, useState, type AnchorHTMLAttributes } from "react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { studentApi } from "@/lib/studentApi";

/**
 * Uploaded files (/uploads/...) need a login now — only profile photos are public.
 * A bare <a href> or <img src> can't send the token, so open and embed them through
 * these helpers, which fetch with the right client (and its token refresh).
 *
 *   who = "staff"   → the dashboard's `api` client
 *   who = "student" → the student portal's `studentApi` client
 */
export type FileAudience = "staff" | "student";

const API_BASE = api.defaults.baseURL ?? "";
const clientFor = (who: FileAudience) => (who === "student" ? studentApi : api);

/** Off-site files (e.g. S3) are opened as they are; ours go through the API client. */
function isOurs(url: string): boolean {
  return url.startsWith("/") || (!!API_BASE && url.startsWith(API_BASE));
}
function toPath(url: string): string {
  return API_BASE && url.startsWith(API_BASE) ? url.slice(API_BASE.length) : url;
}

async function fetchFile(url: string, who: FileAudience): Promise<Blob> {
  const res = await clientFor(who).get(toPath(url), { responseType: "blob" });
  return res.data as Blob;
}

/** Errors on a blob request arrive as a Blob too — read the real message out of it. */
async function errorText(e: any): Promise<string> {
  const status = e?.response?.status;
  try {
    const body = JSON.parse(await (e?.response?.data as Blob).text());
    if (body?.error) return body.error;
  } catch { /* not JSON */ }
  if (status === 403) return "You don't have access to this file";
  if (status === 404) return "File not found";
  return "Couldn't open the file";
}

/** Opens a file in a new tab. Call it straight from a click handler. */
export async function openFile(url: string, who: FileAudience = "staff"): Promise<void> {
  if (!isOurs(url)) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  // Open the tab now, inside the click, so popup blockers allow it; fill it once loaded.
  const tab = window.open("", "_blank");
  try {
    const objectUrl = URL.createObjectURL(await fetchFile(url, who));
    if (tab) tab.location.href = objectUrl;
    else window.location.href = objectUrl;
    setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
  } catch (e) {
    tab?.close();
    toast.error(await errorText(e));
  }
}

/** A local object URL for embedding a file in <img> / <iframe>; null while loading. */
export function useFileObjectUrl(url: string | null | undefined, who: FileAudience = "staff") {
  const [state, setState] = useState<{ src: string | null; error: boolean }>({ src: null, error: false });

  useEffect(() => {
    if (!url) { setState({ src: null, error: false }); return; }
    if (!isOurs(url)) { setState({ src: url, error: false }); return; }
    let cancelled = false;
    let objectUrl: string | null = null;
    setState({ src: null, error: false });
    fetchFile(url, who)
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setState({ src: objectUrl, error: false });
      })
      .catch(() => { if (!cancelled) setState({ src: null, error: true }); });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url, who]);

  return state;
}

/** Drop-in for <a href={file}>: same props, opens the file with the viewer's login. */
export function FileLink({
  href, who = "staff", onClick, children, ...rest
}: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; who?: FileAudience }) {
  return (
    <a
      {...rest}
      href={href}
      onClick={(e) => {
        onClick?.(e);
        e.preventDefault();
        void openFile(href, who);
      }}
    >
      {children}
    </a>
  );
}
