"use client";

import clsx from "clsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CheckCircle2, Copy, KeyRound, Plus, Power, ShieldAlert, X } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import { useReportCatalog, useRoles } from "@/lib/queries";
import {
  LEVEL_HELP,
  LEVEL_LABEL,
  type PartnerUserDetail,
  type PartnerUserListItem,
  type ProjectDetail,
  type ProjectListItem,
  type ReportPermission,
  type SchoolLevel,
  type UserGrant,
} from "@/lib/types";
import { GROUP_SHORT, PermissionRow, samePermissions } from "@/components/permission-matrix";
import { TempPasswordModal } from "@/components/temp-password";
import { Badge, Button, Card, CardHeader, EmptyState, ErrorNote, Field, Input, Modal, PageHeader, Select, Spinner } from "@/components/ui";

const LEVELS: SchoolLevel[] = ["FULL", "SUMMARY", "BENCHMARK"];

// ─── Schools ────────────────────────────────────────────────────────────────

const grantKey = (grants: UserGrant[]) =>
  JSON.stringify(
    grants
      .map((g) => [g.projectId, g.schools.filter((s) => s.level).map((s) => [s.schoolId, s.level]).sort()])
      .sort(),
  );

function GrantsCard({ user, onSaved }: { user: PartnerUserDetail; onSaved: (u: PartnerUserDetail) => void }) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<UserGrant[]>(user.grants);
  const [adding, setAdding] = useState("");
  useEffect(() => setDraft(user.grants), [user]);

  const { data: projects } = useQuery({
    queryKey: ["projects", "list", user.partner.id],
    queryFn: () => api<ProjectListItem[]>(`/projects?partnerId=${user.partner.id}&status=ACTIVE`),
  });
  const available = (projects ?? []).filter((p) => !draft.some((g) => g.projectId === p.id));

  const addProject = useMutation({
    mutationFn: (projectId: string) => qc.fetchQuery({ queryKey: ["projects", projectId], queryFn: () => api<ProjectDetail>(`/projects/${projectId}`) }),
    onSuccess: (p) => {
      setDraft((d) => [
        ...d,
        {
          projectId: p.id,
          internalName: p.internalName,
          displayName: p.displayName,
          type: p.type,
          status: p.status,
          schools: p.schools.map((s) => ({ schoolId: s.schoolId, name: s.name, level: null })),
        },
      ]);
      setAdding("");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const setLevel = (projectId: string, schoolId: string | null, level: SchoolLevel | null) =>
    setDraft((d) =>
      d.map((g) =>
        g.projectId !== projectId ? g : { ...g, schools: g.schools.map((s) => (schoolId === null || s.schoolId === schoolId ? { ...s, level } : s)) },
      ),
    );

  const empty = draft.filter((g) => !g.schools.some((s) => s.level));
  const dirty = grantKey(draft) !== grantKey(user.grants);

  const save = useMutation({
    mutationFn: () =>
      api<PartnerUserDetail>(`/partner-users/${user.id}/grants`, {
        method: "PUT",
        body: {
          projects: draft.map((g) => ({
            projectId: g.projectId,
            schools: g.schools.filter((s) => s.level).map((s) => ({ schoolId: s.schoolId, level: s.level })),
          })),
        },
      }),
    onSuccess: (u) => { onSaved(u); qc.invalidateQueries({ queryKey: ["projects"] }); toast.success("School access saved"); },
  });

  return (
    <Card>
      <CardHeader
        title="Schools"
        description="Which schools this user sees in each project, and how deep. Anything not granted here is hidden."
      />
      <div className="flex flex-col gap-4 p-4 sm:p-5">
        {draft.length === 0 && <p className="text-sm text-ink-muted">No projects granted. This user sees nothing.</p>}

        {draft.map((g) => {
          const granted = g.schools.filter((s) => s.level).length;
          return (
            <div key={g.projectId} className="overflow-hidden rounded-md border border-line">
              <div className="flex flex-col gap-3 border-b border-line bg-canvas/50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-medium text-ink">
                    {g.internalName}
                    <Badge tone="brand">{g.type}</Badge>
                    {g.status === "ARCHIVED" && <Badge tone="amber">Archived: not shown</Badge>}
                  </p>
                  <p className="text-xs text-ink-muted">
                    Partners see “{g.displayName}” · {granted} of {g.schools.length} school{g.schools.length === 1 ? "" : "s"} granted
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Select
                    aria-label={`Set every school in ${g.internalName}`}
                    className="w-full sm:w-52"
                    value=""
                    onChange={(e) => e.target.value && setLevel(g.projectId, null, e.target.value === "NONE" ? null : (e.target.value as SchoolLevel))}
                  >
                    <option value="">Set every school to…</option>
                    {LEVELS.map((l) => <option key={l} value={l}>{LEVEL_LABEL[l]}</option>)}
                    <option value="NONE">No access</option>
                  </Select>
                  <Button size="sm" variant="ghost" aria-label={`Remove ${g.internalName}`} onClick={() => setDraft((d) => d.filter((x) => x.projectId !== g.projectId))}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              </div>
              {g.schools.length === 0 ? (
                <p className="px-4 py-3 text-sm text-ink-muted">This project has no schools yet.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {g.schools.map((s) => (
                    <li key={s.schoolId} className="flex flex-col gap-2 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                      <span className={clsx("text-sm", s.level ? "text-ink" : "text-ink-muted")}>{s.name ?? "School no longer in CADB"}</span>
                      <div className="flex rounded-md border border-line bg-white p-0.5" role="radiogroup" aria-label={`Access to ${s.name ?? "school"}`}>
                        {[null, ...LEVELS].map((l) => (
                          <button
                            key={l ?? "none"}
                            type="button"
                            role="radio"
                            aria-checked={s.level === l}
                            title={l ? LEVEL_HELP[l] : "Hidden from this user."}
                            onClick={() => setLevel(g.projectId, s.schoolId, l)}
                            className={clsx(
                              "flex-1 rounded px-2.5 py-1 text-xs font-medium transition-colors sm:flex-none",
                              s.level === l ? (l ? "bg-brand text-white" : "bg-canvas text-ink") : "text-ink-muted hover:text-ink",
                            )}
                          >
                            {l ? LEVEL_LABEL[l] : "None"}
                          </button>
                        ))}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}

        {available.length > 0 && !user.partner.isArchived && (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Select aria-label="Project to add" className="sm:w-80" value={adding} onChange={(e) => setAdding(e.target.value)}>
              <option value="">Add a project…</option>
              {available.map((p) => <option key={p.id} value={p.id}>{p.internalName} ({p.schoolCount} schools)</option>)}
            </Select>
            <Button disabled={!adding} loading={addProject.isPending} onClick={() => addProject.mutate(adding)}>
              <Plus className="h-4 w-4" /> Add
            </Button>
          </div>
        )}

        <details className="text-xs text-ink-muted">
          <summary className="cursor-pointer">What the levels mean</summary>
          <ul className="mt-2 flex flex-col gap-1">
            {LEVELS.map((l) => <li key={l}><span className="font-medium text-ink">{LEVEL_LABEL[l]}:</span> {LEVEL_HELP[l]}</li>)}
          </ul>
        </details>

        {save.error && <ErrorNote>{errorMessage(save.error)}</ErrorNote>}
        {dirty && (
          <div className="flex flex-col gap-2 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-end">
            {empty.length > 0 && (
              <p className="text-xs text-amber-800 sm:mr-auto">Grant at least one school in {empty.map((g) => g.internalName).join(", ")}, or remove it.</p>
            )}
            <Button variant="ghost" onClick={() => setDraft(user.grants)}>Discard changes</Button>
            <Button variant="primary" disabled={empty.length > 0} loading={save.isPending} onClick={() => save.mutate()}>Save school access</Button>
          </div>
        )}
      </div>
    </Card>
  );
}

// ─── Exceptions to the role ─────────────────────────────────────────────────

function OverridesCard({ user, onSaved }: { user: PartnerUserDetail; onSaved: (u: PartnerUserDetail) => void }) {
  const { data: catalog } = useReportCatalog();
  const { data: roles } = useRoles(user.partner.id);
  const role = roles?.find((r) => r.id === user.role.id);
  const [draft, setDraft] = useState<ReportPermission[]>(user.overrides);
  useEffect(() => setDraft(user.overrides), [user]);

  const save = useMutation({
    mutationFn: () => api<PartnerUserDetail>(`/partner-users/${user.id}/overrides`, { method: "PUT", body: { overrides: draft } }),
    onSuccess: (u) => { onSaved(u); toast.success("Exceptions saved"); },
  });

  if (!catalog || !role) return <Card><Spinner /></Card>;
  const fromRole = new Map(role.permissions.map((p) => [p.reportKey, p]));
  const mine = new Map(draft.map((p) => [p.reportKey, p]));
  const dirty = !samePermissions(draft, user.overrides);

  return (
    <Card>
      <CardHeader
        title="Exceptions to the role"
        description={`By default this user gets what “${role.name}” allows. An exception replaces the role for that one report, for this user only.`}
      />
      <div className="divide-y divide-line">
        {catalog.reports.map((def) => {
          const own = mine.get(def.key);
          const base = fromRole.get(def.key) ?? { reportKey: def.key, canView: false, canDownload: false, dataGroups: [] };
          return (
            <PermissionRow
              key={def.key}
              def={def}
              groups={catalog.dataGroups}
              value={own ?? base}
              disabled={!own}
              onChange={(p) => setDraft((d) => d.map((x) => (x.reportKey === p.reportKey ? p : x)))}
              aside={
                <Select
                  aria-label={`${def.name}: role or exception`}
                  className="w-36"
                  value={own ? "own" : "role"}
                  onChange={(e) =>
                    setDraft((d) => (e.target.value === "own" ? [...d, { ...base }] : d.filter((x) => x.reportKey !== def.key)))
                  }
                >
                  <option value="role">Follows role</option>
                  <option value="own">Exception</option>
                </Select>
              }
            />
          );
        })}
      </div>
      {(dirty || save.error) && (
        <div className="flex flex-col gap-2 border-t border-line px-4 py-3 sm:flex-row sm:justify-end sm:px-5">
          {save.error && <ErrorNote>{errorMessage(save.error)}</ErrorNote>}
          <Button variant="ghost" onClick={() => setDraft(user.overrides)}>Discard changes</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Save exceptions</Button>
        </div>
      )}
    </Card>
  );
}

// ─── What they can see ──────────────────────────────────────────────────────

function AccessPreview({ user }: { user: PartnerUserDetail }) {
  const { data: catalog } = useReportCatalog();
  const a = user.access;
  const schoolNames = useMemo(() => new Map(user.grants.flatMap((g) => g.schools.map((s) => [s.schoolId, s.name]))), [user]);
  const visible = a.reports.filter((r) => r.canView);

  return (
    <Card>
      <CardHeader title="What they can see" description="Worked out from the saved role, exceptions and school grants. Unsaved edits above aren't included." />
      <div className="flex flex-col gap-4 p-4 sm:p-5">
        {a.active ? (
          <p className="flex items-start gap-2 text-sm text-emerald-800"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> Can sign in and see the following.</p>
        ) : (
          <p className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" /> Sees nothing: {a.blockedReason}
          </p>
        )}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="min-w-0">
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-ink-muted">Schools</p>
            {a.projects.length === 0 ? (
              <p className="text-sm text-ink-muted">None.</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {a.projects.map((p) => (
                  <li key={p.projectId}>
                    <p className="text-sm font-medium text-ink">“{p.displayName}”</p>
                    <ul className="mt-1 flex flex-col gap-1">
                      {p.schools.map((s) => (
                        <li key={s.schoolId} className="flex items-center justify-between gap-2 text-sm text-ink-soft">
                          <span className="min-w-0 truncate">{schoolNames.get(s.schoolId) ?? s.schoolId}</span>
                          <Badge tone={s.level === "FULL" ? "brand" : "neutral"}>{LEVEL_LABEL[s.level]}</Badge>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="min-w-0">
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-ink-muted">Reports</p>
            {visible.length === 0 ? (
              <p className="text-sm text-ink-muted">None.</p>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {visible.map((r) => (
                  <li key={r.reportKey} className="text-sm text-ink-soft">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span className="text-ink">{catalog?.reports.find((d) => d.key === r.reportKey)?.name ?? r.reportKey}</span>
                      <span className="text-xs text-ink-muted">{r.canDownload ? "view + download" : "view only"}</span>
                      {r.source === "override" && <Badge tone="amber">Exception</Badge>}
                    </span>
                    {r.dataGroups.length > 0 && <span className="block text-xs text-ink-muted">Student data: {r.dataGroups.map((g) => GROUP_SHORT[g]).join(", ")}</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
        <p className="text-xs text-ink-muted">Student rows only ever appear for schools at Full access.</p>
      </div>
    </Card>
  );
}

// ─── Page ───────────────────────────────────────────────────────────────────

export default function PartnerUserPage() {
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const key = ["partner-users", "detail", id];
  const { data: user, isLoading, error } = useQuery({ queryKey: key, queryFn: () => api<PartnerUserDetail>(`/partner-users/${id}`) });
  const { data: roles } = useRoles(user?.partner.id);

  const [details, setDetails] = useState({ name: "", email: "", roleId: "" });
  const [dialog, setDialog] = useState<null | "reset" | "deactivate" | "copy">(null);
  const [issued, setIssued] = useState<string | null>(null);
  const [copyFrom, setCopyFrom] = useState({ fromUserId: "", includeRole: true });

  useEffect(() => { if (user) setDetails({ name: user.name, email: user.email, roleId: user.role.id }); }, [user]);

  const saved = (u: PartnerUserDetail) => {
    qc.setQueryData(key, u);
    qc.invalidateQueries({ queryKey: ["partner-users"], predicate: (q) => q.queryKey[1] !== "detail" });
    qc.invalidateQueries({ queryKey: ["roles"] });
    qc.invalidateQueries({ queryKey: ["partners"] });
  };

  const { data: peers } = useQuery({
    queryKey: ["partner-users", user?.partner.id, "", ""],
    queryFn: () => api<PartnerUserListItem[]>(`/partner-users?partnerId=${user!.partner.id}`),
    enabled: dialog === "copy" && !!user,
  });

  const saveDetails = useMutation({
    mutationFn: () => api<PartnerUserDetail>(`/partner-users/${id}`, { method: "PATCH", body: details }),
    onSuccess: (u) => { saved(u); toast.success("Details saved"); },
  });
  const setActive = useMutation({
    mutationFn: (isActive: boolean) => api<PartnerUserDetail>(`/partner-users/${id}`, { method: "PATCH", body: { isActive } }),
    onSuccess: (u) => { saved(u); setDialog(null); toast.success(u.isActive ? "User reactivated" : "User deactivated and signed out"); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const reset = useMutation({
    mutationFn: () => api<{ temporaryPassword: string }>(`/partner-users/${id}/reset-password`, { method: "POST", body: {} }),
    onSuccess: (r) => { setDialog(null); setIssued(r.temporaryPassword); qc.invalidateQueries({ queryKey: key }); },
  });
  const copy = useMutation({
    mutationFn: () => api<PartnerUserDetail>(`/partner-users/${id}/copy-access`, { method: "POST", body: copyFrom }),
    onSuccess: (u) => { saved(u); setDialog(null); toast.success("Access copied"); },
  });

  if (isLoading) return <Spinner />;
  if (error || !user) return <ErrorNote>{error ? errorMessage(error) : "User not found."}</ErrorNote>;

  const detailsDirty = details.name !== user.name || details.email !== user.email || details.roleId !== user.role.id;
  const emailChanged = details.email.trim().toLowerCase() !== user.email;

  return (
    <>
      <Link href="/users" className="mb-3 inline-flex items-center gap-1 text-sm text-ink-muted hover:text-ink">
        <ArrowLeft className="h-4 w-4" /> Users
      </Link>
      <PageHeader
        title={user.name}
        description={`${user.partner.name} · ${user.role.name} · ${user.lastLoginAt ? `last signed in ${new Date(user.lastLoginAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}` : "not signed in yet"}`}
        actions={
          <>
            {!user.isActive && <Badge>Deactivated</Badge>}
            {user.isActive && user.mustChangePassword && <Badge tone="amber">Temporary password</Badge>}
            <Button size="sm" onClick={() => { copy.reset(); setCopyFrom({ fromUserId: "", includeRole: true }); setDialog("copy"); }}>
              <Copy className="h-4 w-4" /> Copy access from…
            </Button>
            {user.isActive && (
              <Button size="sm" onClick={() => { reset.reset(); setDialog("reset"); }}><KeyRound className="h-4 w-4" /> Reset password</Button>
            )}
            {user.isActive ? (
              <Button size="sm" variant="danger" onClick={() => setDialog("deactivate")}><Power className="h-4 w-4" /> Deactivate</Button>
            ) : (
              <Button size="sm" variant="primary" loading={setActive.isPending} onClick={() => setActive.mutate(true)}><Power className="h-4 w-4" /> Reactivate</Button>
            )}
          </>
        }
      />

      <div className="flex flex-col gap-5">
        <Card>
          <CardHeader title="Details" />
          <div className="flex flex-col gap-4 p-4 sm:p-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Field label="Full name" htmlFor="u-name">
                <Input id="u-name" value={details.name} onChange={(e) => setDetails({ ...details, name: e.target.value })} />
              </Field>
              <Field label="Email" htmlFor="u-email" hint={emailChanged ? "Changing it signs them out." : undefined}>
                <Input id="u-email" type="email" value={details.email} onChange={(e) => setDetails({ ...details, email: e.target.value })} />
              </Field>
              <Field label="Role" htmlFor="u-role">
                <Select id="u-role" value={details.roleId} onChange={(e) => setDetails({ ...details, roleId: e.target.value })}>
                  {roles?.map((r) => <option key={r.id} value={r.id}>{r.name}</option>) ?? <option value={user.role.id}>{user.role.name}</option>}
                </Select>
              </Field>
            </div>
            {saveDetails.error && <ErrorNote>{errorMessage(saveDetails.error)}</ErrorNote>}
            {detailsDirty && (
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <Button variant="ghost" onClick={() => setDetails({ name: user.name, email: user.email, roleId: user.role.id })}>Discard changes</Button>
                <Button variant="primary" loading={saveDetails.isPending} onClick={() => saveDetails.mutate()}>Save details</Button>
              </div>
            )}
          </div>
        </Card>

        <AccessPreview user={user} />
        <GrantsCard user={user} onSaved={saved} />
        <OverridesCard user={user} onSaved={saved} />
      </div>

      <Modal
        open={dialog === "deactivate"}
        title="Deactivate user"
        onClose={() => setDialog(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDialog(null)}>Cancel</Button>
            <Button variant="danger" loading={setActive.isPending} onClick={() => setActive.mutate(false)}>Deactivate {user.name}</Button>
          </>
        }
      >
        <p className="text-sm text-ink-soft">
          They're signed out at once and can't sign in again. Their grants are kept, so reactivating restores the same access.
        </p>
      </Modal>

      <Modal
        open={dialog === "reset"}
        title="Reset password"
        onClose={() => setDialog(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDialog(null)}>Cancel</Button>
            <Button variant="primary" loading={reset.isPending} onClick={() => reset.mutate()}>Reset password</Button>
          </>
        }
      >
        <div className="flex flex-col gap-3 text-sm text-ink-soft">
          <p>{user.name} is signed out everywhere and gets a new temporary password, which you'll see once.</p>
          {reset.error && <ErrorNote>{errorMessage(reset.error)}</ErrorNote>}
        </div>
      </Modal>

      <Modal
        open={dialog === "copy"}
        title="Copy access from another user"
        onClose={() => setDialog(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDialog(null)}>Cancel</Button>
            <Button variant="primary" disabled={!copyFrom.fromUserId} loading={copy.isPending} onClick={() => copy.mutate()}>Copy access</Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <Field label="Copy from" htmlFor="cp-from">
            <Select id="cp-from" value={copyFrom.fromUserId} onChange={(e) => setCopyFrom({ ...copyFrom, fromUserId: e.target.value })}>
              <option value="">Choose a {user.partner.name} user…</option>
              {peers?.filter((p) => p.id !== user.id).map((p) => (
                <option key={p.id} value={p.id}>{p.name} · {p.role.name} · {p.schoolCount} school{p.schoolCount === 1 ? "" : "s"}</option>
              ))}
            </Select>
          </Field>
          <label className="flex items-start gap-2 text-sm text-ink">
            <input type="checkbox" className="mt-0.5 h-4 w-4 rounded border-line accent-brand" checked={copyFrom.includeRole} onChange={(e) => setCopyFrom({ ...copyFrom, includeRole: e.target.checked })} />
            <span>Copy their role too</span>
          </label>
          <p className="text-sm text-ink-soft">
            This replaces {user.name}'s school grants and exceptions with the other user's. Archived projects aren't copied.
          </p>
          {peers && peers.filter((p) => p.id !== user.id).length === 0 && <EmptyState title="No other users at this partner" />}
          {copy.error && <ErrorNote>{errorMessage(copy.error)}</ErrorNote>}
        </div>
      </Modal>

      <TempPasswordModal value={issued ? { password: issued, email: user.email } : null} who={user.name} onClose={() => setIssued(null)} />
    </>
  );
}
