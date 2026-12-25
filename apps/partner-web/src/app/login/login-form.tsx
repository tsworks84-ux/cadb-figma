"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState, type FormEvent } from "react";
import { authCall, errorMessage } from "@/lib/api";
import { Button, ErrorNote, Field, Input } from "@/components/ui";

function Form({ colour }: { colour: string | null }) {
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // Only follow same-site paths after sign-in.
  const next = params.get("next");
  const target = next && next.startsWith("/") && !next.startsWith("//") ? next : "/";

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const { mustChangePassword } = await authCall<{ mustChangePassword: boolean }>("/api/auth/login", { email, password });
      router.replace(mustChangePassword ? "/account" : target);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      {error && <ErrorNote>{error}</ErrorNote>}
      <Field label="Email" htmlFor="email">
        <Input id="email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </Field>
      <Field label="Password" htmlFor="password">
        <Input id="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      <Button type="submit" variant="primary" loading={busy} className="mt-1 w-full" style={colour ? { background: colour } : undefined}>
        Sign in
      </Button>
    </form>
  );
}

export function LoginForm({ colour }: { colour: string | null }) {
  return (
    <Suspense>
      <Form colour={colour} />
    </Suspense>
  );
}
