"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { Button, Modal } from "./ui";

/** Shows a temporary password exactly once. It is not stored anywhere the console can read again. */
export function TempPasswordModal({ value, who, onClose }: { value: { password: string; email: string } | null; who: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (!value) return;
    await navigator.clipboard.writeText(value.password).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <Modal
      open={value !== null}
      title="Temporary password"
      onClose={onClose}
      footer={<Button variant="primary" onClick={onClose}>I've passed it on</Button>}
    >
      <div className="flex flex-col gap-3 text-sm text-ink-soft">
        <p>
          Give this to <span className="font-medium text-ink">{who}</span> ({value?.email}) over a private channel. It is shown only
          once. They must choose a new password when they first sign in.
        </p>
        <div className="flex items-center gap-2">
          <code className="tabular flex-1 select-all rounded-md border border-line bg-canvas px-3 py-2.5 text-center font-mono text-base tracking-wider text-ink">
            {value?.password}
          </code>
          <Button onClick={copy} aria-label="Copy password">
            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
          </Button>
        </div>
        <p className="text-xs text-ink-muted">No look-alike characters (I, l, 1, O, 0, S, 5, B, 8) are used. The dashes are part of it.</p>
      </div>
    </Modal>
  );
}
