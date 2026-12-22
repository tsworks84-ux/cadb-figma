"use client";

import clsx from "clsx";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, Plus, Trash2 } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import { usePartners, useReportCatalog, useRoles } from "@/lib/queries";
import type { PartnerRole, ReportPermission } from "@/lib/types";
import { PermissionMatrix, permissionSummary, samePermissions, SensitiveBadges } from "@/components/permission-matrix";
import { Badge, Button, Card, EmptyState, ErrorNote, Field, Input, Modal, PageHeader, Select, Spinner } from "@/components/ui";

function RoleEditor({ role, onSaved }: { role: PartnerRole; onSaved: () => void }) {
  const { data: catalog } = useReportCatalog();
  const [name, setName] = useState(role.name);
  const [description, setDescription] = useState(role.description ?? "");
  const [perms, setPerms] = useState<ReportPermission[]>(role.permissions);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    setName(role.name);
    setDescription(role.description ?? "");
    setPerms(role.permissions);
  }, [role]);

  const dirty = name !== role.name || description !== (role.description ?? "") || !samePermissions(perms, role.permissions);

  const save = useMutation({
    mutationFn: () => api<PartnerRole>(`/roles/${role.id}`, { method: "PATCH", body: { name, description: description || null, permissions: perms } }),
    onSuccess: () => { onSaved(); toast.success("Role saved"); },
  });
  const remove = useMutation({
    mutationFn: () => api(`/roles/${role.id}`, { method: "DELETE" }),
    onSuccess: () => { setConfirmDelete(false); onSaved(); toast.success("Role deleted"); },
  });

  if (!catalog) return <Spinner />;
  return (
    <div className="border-t border-line bg-canvas/30">
      <div className="grid grid-cols-1 gap-4 px-4 py-4 sm:grid-cols-2 sm:px-5">
        <Field label="Role name" htmlFor={`rn-${role.id}`}>
          <Input id={`rn-${role.id}`} value={name} minLength={2} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Description" htmlFor={`rd-${role.id}`}>
          <Input id={`rd-${role.id}`} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Who this role is for" />
        </Field>
      </div>
      <div className="mx-4 mb-4 overflow-hidden rounded-md border border-line bg-white sm:mx-5">
        <PermissionMatrix catalog={catalog} value={perms} onChange={setPerms} />
      </div>
      <div className="flex flex-col gap-3 px-4 pb-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <Button variant="danger" size="sm" onClick={() => { remove.reset(); setConfirmDelete(true); }}>
          <Trash2 className="h-4 w-4" /> Delete role
        </Button>
        {save.error && <ErrorNote>{errorMessage(save.error)}</ErrorNote>}
        {dirty && (
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button variant="ghost" onClick={() => { setName(role.name); setDescription(role.description ?? ""); setPerms(role.permissions); }}>Discard changes</Button>
            <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Save role</Button>
          </div>
        )}
      </div>
      {role.userCount > 0 && dirty && (
        <p className="px-4 pb-4 text-xs text-amber-800 sm:px-5">
          Saving changes what {role.userCount} user{role.userCount === 1 ? "" : "s"} can see, straight away.
        </p>
      )}

      <Modal
        open={confirmDelete}
        title="Delete role"
        onClose={() => setConfirmDelete(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmDelete(false)}>Cancel</Button>
            <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate()}>Delete “{role.name}”</Button>
          </>
        }
      >
        <div className="flex flex-col gap-3 text-sm text-ink-soft">
          <p>This removes the role for good. Roles that still have users can't be deleted.</p>
          {remove.error && <ErrorNote>{errorMessage(remove.error)}</ErrorNote>}
        </div>
      </Modal>
    </div>
  );
}

export default function RolesPage() {
  const qc = useQueryClient();
  const { data: partners, isLoading: loadingPartners } = usePartners();
  const [partnerId, setPartnerId] = useState<string>("");
  const { data: roles, isLoading, error } = useRoles(partnerId || undefined);
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ name: "", description: "", copyFromRoleId: "" });

  // Default to the first active partner.
  useEffect(() => {
    if (!partnerId && partners?.length) setPartnerId((partners.find((p) => !p.isArchived) ?? partners[0]).id);
  }, [partners, partnerId]);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["roles"] });
    qc.invalidateQueries({ queryKey: ["partner-users"] });
  };

  const create = useMutation({
    mutationFn: () =>
      api<PartnerRole>("/roles", {
        method: "POST",
        body: { partnerId, name: form.name, description: form.description || undefined, copyFromRoleId: form.copyFromRoleId || undefined },
      }),
    onSuccess: (r) => { refresh(); setCreating(false); setOpen(r.id); toast.success("Role created"); },
  });
  const submit = (e: FormEvent) => { e.preventDefault(); create.mutate(); };

  const partner = partners?.find((p) => p.id === partnerId);

  return (
    <>
      <PageHeader
        title="Roles"
        description="A role sets which reports a partner user can view and download, and which student data those reports include. Which schools they see is set per user."
        actions={
          <Button variant="primary" disabled={!partnerId || partner?.isArchived} onClick={() => { setForm({ name: "", description: "", copyFromRoleId: "" }); create.reset(); setCreating(true); }}>
            <Plus className="h-4 w-4" /> New role
          </Button>
        }
      />

      <div className="mb-4 max-w-xs">
        <Field label="Partner" htmlFor="roles-partner">
          <Select id="roles-partner" value={partnerId} onChange={(e) => { setPartnerId(e.target.value); setOpen(null); }} disabled={loadingPartners}>
            {partners?.map((p) => <option key={p.id} value={p.id}>{p.name}{p.isArchived ? " (archived)" : ""}</option>)}
          </Select>
        </Field>
      </div>

      {error && <ErrorNote>{errorMessage(error)}</ErrorNote>}
      {isLoading || loadingPartners ? (
        <Spinner />
      ) : !partners?.length ? (
        <Card><EmptyState title="No partners yet">Add a partner first.</EmptyState></Card>
      ) : !roles?.length ? (
        <Card>
          <EmptyState title={`${partner?.name ?? "This partner"} has no roles yet`}>
            Create one, for example “Principal – standard”, “Regional head” or “Management”. Each partner user needs a role.
          </EmptyState>
        </Card>
      ) : (
        <Card>
          <ul className="divide-y divide-line">
            {roles.map((r) => {
              const s = permissionSummary(r.permissions);
              const isOpen = open === r.id;
              return (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => setOpen(isOpen ? null : r.id)}
                    aria-expanded={isOpen}
                    className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-canvas/60 sm:items-center sm:px-5"
                  >
                    <ChevronRight className={clsx("mt-0.5 h-4 w-4 shrink-0 text-ink-muted transition-transform sm:mt-0", isOpen && "rotate-90")} aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium text-ink">{r.name}</span>
                      <span className="block text-xs text-ink-muted">
                        {r.description ? `${r.description} · ` : ""}Views {s.view} of {r.permissions.length} reports · downloads {s.download}
                      </span>
                    </span>
                    <span className="hidden shrink-0 items-center gap-2 sm:flex">
                      <SensitiveBadges groups={s.sensitive} />
                      <Badge>{r.userCount} user{r.userCount === 1 ? "" : "s"}</Badge>
                    </span>
                  </button>
                  {isOpen && <RoleEditor role={r} onSaved={refresh} />}
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      <Modal
        open={creating}
        title="New role"
        onClose={() => setCreating(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreating(false)}>Cancel</Button>
            <Button variant="primary" type="submit" form="role-form" loading={create.isPending}>Create role</Button>
          </>
        }
      >
        <form id="role-form" onSubmit={submit} className="flex flex-col gap-4">
          <p className="text-sm text-ink-muted">For {partner?.name}.</p>
          <Field label="Role name" htmlFor="nr-name">
            <Input id="nr-name" required minLength={2} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Principal – standard" />
          </Field>
          <Field label="Description" htmlFor="nr-desc">
            <Input id="nr-desc" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </Field>
          <Field
            label="Start from"
            htmlFor="nr-copy"
            hint={form.copyFromRoleId ? "A copy of that role's permissions." : "Every report viewable, nothing downloadable, Identity and Academic data only."}
          >
            <Select id="nr-copy" value={form.copyFromRoleId} onChange={(e) => setForm({ ...form, copyFromRoleId: e.target.value })}>
              <option value="">Standard defaults</option>
              {roles?.map((r) => <option key={r.id} value={r.id}>Copy of {r.name}</option>)}
            </Select>
          </Field>
          {create.error && <ErrorNote>{errorMessage(create.error)}</ErrorNote>}
        </form>
      </Modal>
    </>
  );
}
