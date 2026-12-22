"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, Plus, Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import { usePartners, useRoles } from "@/lib/queries";
import type { PartnerUserDetail, PartnerUserListItem } from "@/lib/types";
import { TempPasswordModal } from "@/components/temp-password";
import { Badge, Button, Card, EmptyState, ErrorNote, Field, Input, Modal, PageHeader, Select, Spinner } from "@/components/ui";

const lastSeen = (u: PartnerUserListItem) =>
  u.lastLoginAt
    ? `Last signed in ${new Date(u.lastLoginAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}`
    : "Not signed in yet";

function InviteModal({ open, onClose, defaultPartnerId }: { open: boolean; onClose: () => void; defaultPartnerId: string }) {
  const qc = useQueryClient();
  const router = useRouter();
  const { data: partners } = usePartners();
  const [form, setForm] = useState({ partnerId: defaultPartnerId, roleId: "", name: "", email: "" });
  const { data: roles } = useRoles(form.partnerId || undefined);
  const [issued, setIssued] = useState<{ id: string; name: string; email: string; password: string } | null>(null);

  useEffect(() => { if (open) setForm({ partnerId: defaultPartnerId, roleId: "", name: "", email: "" }); }, [open, defaultPartnerId]);
  useEffect(() => { if (roles?.length && !roles.some((r) => r.id === form.roleId)) setForm((f) => ({ ...f, roleId: roles[0].id })); }, [roles, form.roleId]);

  const invite = useMutation({
    mutationFn: () => api<{ user: PartnerUserDetail; temporaryPassword: string }>("/partner-users", { method: "POST", body: form }),
    onSuccess: ({ user, temporaryPassword }) => {
      qc.invalidateQueries({ queryKey: ["partner-users"] });
      qc.invalidateQueries({ queryKey: ["roles"] });
      qc.invalidateQueries({ queryKey: ["partners"] });
      onClose();
      setIssued({ id: user.id, name: user.name, email: user.email, password: temporaryPassword });
    },
  });
  const submit = (e: FormEvent) => { e.preventDefault(); invite.mutate(); };
  const noRoles = roles !== undefined && roles.length === 0;

  return (
    <>
      <Modal
        open={open}
        title="Invite partner user"
        onClose={onClose}
        footer={
          <>
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button variant="primary" type="submit" form="invite-form" loading={invite.isPending} disabled={noRoles}>Create user</Button>
          </>
        }
      >
        <form id="invite-form" onSubmit={submit} className="flex flex-col gap-4">
          <Field label="Partner" htmlFor="iv-partner">
            <Select id="iv-partner" value={form.partnerId} onChange={(e) => setForm({ ...form, partnerId: e.target.value, roleId: "" })}>
              {partners?.filter((p) => !p.isArchived).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
          </Field>
          <Field label="Full name" htmlFor="iv-name">
            <Input id="iv-name" required minLength={2} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <Field label="Email" htmlFor="iv-email" hint="Their sign-in name for the partner dashboard.">
            <Input id="iv-email" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </Field>
          <Field label="Role" htmlFor="iv-role" error={noRoles ? "This partner has no roles yet. Create one under Roles first." : undefined}>
            <Select id="iv-role" required value={form.roleId} disabled={noRoles} onChange={(e) => setForm({ ...form, roleId: e.target.value })}>
              {roles?.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </Select>
          </Field>
          <p className="text-xs text-ink-muted">
            A new user sees nothing until you grant them schools on the next screen. You'll get a temporary password to pass on.
          </p>
          {invite.error && <ErrorNote>{errorMessage(invite.error)}</ErrorNote>}
        </form>
      </Modal>
      <TempPasswordModal
        value={issued ? { password: issued.password, email: issued.email } : null}
        who={issued?.name ?? ""}
        onClose={() => { const id = issued?.id; setIssued(null); if (id) router.push(`/users/${id}`); }}
      />
    </>
  );
}

export default function UsersPage() {
  const { data: partners } = usePartners();
  const [partnerId, setPartnerId] = useState("");
  const [status, setStatus] = useState<"" | "active" | "inactive">("active");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [inviting, setInviting] = useState(false);

  useEffect(() => { const t = setTimeout(() => setQuery(search.trim()), 250); return () => clearTimeout(t); }, [search]);

  const params = new URLSearchParams({ ...(partnerId && { partnerId }), ...(status && { status }), ...(query && { search: query }) });
  const { data, isLoading, error } = useQuery({
    queryKey: ["partner-users", partnerId, status, query],
    queryFn: () => api<PartnerUserListItem[]>(`/partner-users?${params}`),
  });
  const firstActive = partners?.find((p) => !p.isArchived)?.id ?? "";

  return (
    <>
      <PageHeader
        title="Users"
        description="Principals, regional heads and management who sign in to the partner dashboard. Each sees only the schools granted to them."
        actions={<Button variant="primary" disabled={!firstActive} onClick={() => setInviting(true)}><Plus className="h-4 w-4" /> Invite user</Button>}
      />

      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" aria-hidden />
          <Input aria-label="Search users" className="pl-9" placeholder="Search name or email" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select aria-label="Partner" value={partnerId} onChange={(e) => setPartnerId(e.target.value)}>
          <option value="">All partners</option>
          {partners?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
        <Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
          <option value="active">Active</option>
          <option value="inactive">Deactivated</option>
          <option value="">Everyone</option>
        </Select>
      </div>

      {error && <ErrorNote>{errorMessage(error)}</ErrorNote>}
      {isLoading ? (
        <Spinner />
      ) : !data?.length ? (
        <Card>
          <EmptyState title={query || partnerId || status !== "active" ? "No users match" : "No partner users yet"}>
            {!query && !partnerId && status === "active" && "Invite the first principal. They'll see nothing until you grant them schools."}
          </EmptyState>
        </Card>
      ) : (
        <Card>
          <ul className="divide-y divide-line">
            {data.map((u) => (
              <li key={u.id}>
                <Link href={`/users/${u.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-canvas/60 sm:px-5">
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-ink">{u.name}</span>
                      {!u.isActive && <Badge>Deactivated</Badge>}
                      {u.isActive && u.schoolCount === 0 && <Badge tone="amber">No schools granted</Badge>}
                    </span>
                    <span className="block truncate text-xs text-ink-muted">
                      {u.email} · {u.partner.name} · {u.role.name}
                    </span>
                    <span className="block text-xs text-ink-muted sm:hidden">
                      {u.schoolCount} school{u.schoolCount === 1 ? "" : "s"} · {lastSeen(u)}
                    </span>
                  </span>
                  <span className="hidden shrink-0 text-right text-xs text-ink-muted sm:block">
                    <span className="block">{u.schoolCount} school{u.schoolCount === 1 ? "" : "s"} in {u.projectCount} project{u.projectCount === 1 ? "" : "s"}</span>
                    <span className="block">{lastSeen(u)}</span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <InviteModal open={inviting} onClose={() => setInviting(false)} defaultPartnerId={partnerId && partners?.find((p) => p.id === partnerId && !p.isArchived) ? partnerId : firstActive} />
    </>
  );
}
