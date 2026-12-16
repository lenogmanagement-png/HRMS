import { FtePermissionSettings } from "@/components/fte-permissions";
import { useState } from "react";
import { UserSignatureSettings } from "@/components/user-signature-settings";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronUp,
  Check,
  X,
  Mail,
  Phone,
  Building2,
  Shield,
  ShieldAlert,
  Plus,
  Trash2,
  Users2,
  Briefcase,
  Settings,
  PlugZap,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";

import { useAuth } from "@/components/auth-provider";
import {
  adminListUsers,
  adminCreateUser,
  adminApproveUser,
  adminRejectUser,
  adminDeleteUser,
  adminSetModuleAccess,
  adminSetRole,
  adminUpdateUserProfile,
  adminListSubDepartments,
  adminAddSubDepartment,
  adminDeleteSubDepartment,
  adminTestLenogConnection,
  type PublicUser,
  type UserProfileUpdate,
  type UserStatus,
  type ModuleKey,
  type UserRole,
} from "@/lib/auth-api";
const ROLE_LABELS: Record<UserRole, string> = {
  user: "User",
  hr_super_admin: "HR Super Admin",
  super_admin: "Super Admin",
};

const ROLE_CONFIRM: Record<UserRole, (name: string) => string> = {
  user: (n) => `Make ${n} a regular user? They lose any role-based access.`,
  hr_super_admin: (n) =>
    `Make ${n} an HR super admin? They'll get HRMS with edit access and can see grade salary bands, import employees and delete them permanently. Not this Users page.`,
  super_admin: (n) =>
    `Make ${n} a super admin? They'll get full HRMS, HR Administration and Users access. Confidential payroll access stays separate.`,
};

// Legacy grants only. FTE permissions are stored separately.
const MODULES: { key: ModuleKey; label: string }[] = [
  { key: "hrms", label: "HRMS" },
  { key: "hr-administration", label: "HR Administration" },
];

const DEPARTMENTS: readonly NonNullable<PublicUser["department"]>[] = [
  "Operation",
  "Finance",
  "Project",
  "Sales",
  "Technical",
  "Human Resource",
];

const STATUS_TABS: { value: UserStatus | "all"; label: string }[] = [
  { value: "pending", label: "Pending" },
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Rejected" },
  { value: "all", label: "All" },
];

function statusBadgeVariant(
  status: UserStatus,
): "default" | "secondary" | "destructive" {
  if (status === "approved") return "default";
  if (status === "rejected") return "destructive";
  return "secondary";
}

function initialsOf(user: PublicUser): string {
  return `${user.firstName?.[0] ?? ""}${user.lastName?.[0] ?? ""}`.toUpperCase();
}

function UserProfileForm({ user }: { user: PublicUser }) {
  const [draft, setDraft] = useState<UserProfileUpdate>({});
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { user: currentUser, refresh } = useAuth();
  const firstName = draft.firstName ?? user.firstName;
  const lastName = draft.lastName ?? user.lastName;
  const position = draft.position ?? user.position ?? "";
  const department =
    draft.department === undefined ? user.department : draft.department;

  const changes: UserProfileUpdate = {};
  if (draft.firstName !== undefined && firstName.trim() !== user.firstName) {
    changes.firstName = firstName.trim();
  }
  if (draft.lastName !== undefined && lastName.trim() !== user.lastName) {
    changes.lastName = lastName.trim();
  }
  if (
    draft.position !== undefined &&
    (position.trim() || null) !== user.position
  ) {
    changes.position = position.trim() || null;
  }
  if (user.companyType === "lenog" && department !== user.department) {
    changes.department = department;
  }

  const saveProfile = useMutation({
    mutationFn: (profile: UserProfileUpdate) =>
      adminUpdateUserProfile(user.id, profile),
    onSuccess: (updated) => {
      queryClient.setQueriesData<PublicUser[]>(
        { queryKey: ["admin-users"] },
        (users) =>
          users?.map((row) =>
            row.id === updated.id
              ? {
                  ...row,
                  firstName: updated.firstName,
                  lastName: updated.lastName,
                  position: updated.position,
                  department: updated.department,
                  subDepartment: updated.subDepartment,
                  updatedBy: updated.updatedBy,
                  updatedAt: updated.updatedAt,
                }
              : row,
          ),
      );
      setDraft({});
      void queryClient.invalidateQueries({ queryKey: ["admin-users"] });
      if (currentUser?.id === user.id) void refresh();
      toast({ title: "User details updated" });
    },
    onError: (err: Error) => {
      toast({
        title: "Failed to update user details",
        description: err.message,
        variant: "destructive",
      });
    },
  });
  const canSave = Object.keys(changes).length > 0 && changes.firstName !== "";
  const fieldId = `user-profile-${user.id}`;

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (canSave && !saveProfile.isPending) saveProfile.mutate(changes);
      }}
    >
      <fieldset className="space-y-3" disabled={saveProfile.isPending}>
        <legend className="text-sm font-medium mb-2">User details</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor={`${fieldId}-first-name`}>First name</Label>
            <Input
              id={`${fieldId}-first-name`}
              value={firstName}
              onChange={(event) =>
                setDraft({ ...draft, firstName: event.target.value })
              }
              className="h-8"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${fieldId}-last-name`}>Last name</Label>
            <Input
              id={`${fieldId}-last-name`}
              value={lastName}
              onChange={(event) =>
                setDraft({ ...draft, lastName: event.target.value })
              }
              className="h-8"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${fieldId}-position`}>Position / Title</Label>
            <Input
              id={`${fieldId}-position`}
              value={position}
              onChange={(event) =>
                setDraft({ ...draft, position: event.target.value })
              }
              placeholder="e.g. Project Engineer"
              className="h-8"
            />
          </div>
          {user.companyType === "lenog" && (
            <div className="space-y-1.5">
              <Label htmlFor={`${fieldId}-department`}>Department</Label>
              <Select
                value={department ?? "unassigned"}
                disabled={saveProfile.isPending}
                onValueChange={(value) =>
                  setDraft({
                    ...draft,
                    department:
                      value === "unassigned"
                        ? null
                        : (DEPARTMENTS.find((option) => option === value) ??
                          user.department),
                  })
                }
              >
                <SelectTrigger id={`${fieldId}-department`} className="h-8">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="unassigned">No Department</SelectItem>
                  {user.department && !DEPARTMENTS.includes(user.department) && (
                    <SelectItem value={user.department}>
                      {user.department}
                    </SelectItem>
                  )}
                  {DEPARTMENTS.map((name) => (
                    <SelectItem key={name} value={name}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>
        {changes.firstName === "" && (
          <p className="text-sm text-destructive">Enter a first name.</p>
        )}
        <Button size="sm" variant="outline" type="submit" disabled={!canSave}>
          {saveProfile.isPending ? "Saving…" : "Save user details"}
        </Button>
      </fieldset>
    </form>
  );
}

function NewUserDialog() {
  const [open, setOpen] = useState(false);
  const client = useQueryClient();
  const create = useMutation({
    mutationFn: adminCreateUser,
    onSuccess: () => client.invalidateQueries({ queryKey: ["admin-users"] }),
  });
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <Plus className="h-4 w-4 mr-1" /> New user
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (create.isPending) return;
          setOpen(next);
          if (!next) create.reset();
        }}
      >
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {create.data ? "Configure access" : "New Lenog user"}
            </DialogTitle>
            <DialogDescription>
              {create.data
                ? create.data.email
                : "Create a pending profile, then set permissions. Sign-in still requires a verified Lenog account."}
            </DialogDescription>
          </DialogHeader>
          {create.data ? (
            <ManagementPanel user={create.data} />
          ) : (
            <form
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                const data = new FormData(event.currentTarget);
                create.mutate({
                  firstName: String(data.get("firstName")),
                  lastName: String(data.get("lastName")),
                  email: String(data.get("email")),
                });
              }}
            >
              <Label>
                First name
                <Input name="firstName" required maxLength={100} />
              </Label>
              <Label>
                Last name
                <Input name="lastName" required maxLength={100} />
              </Label>
              <Label>
                Lenog email
                <Input type="email" name="email" required maxLength={254} />
              </Label>
              {create.error && (
                <p role="alert" className="text-sm text-destructive">
                  {create.error.message}
                </p>
              )}
              <Button disabled={create.isPending}>
                Create profile and configure access
              </Button>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

// ─── Shared management panel content — profile, role, module access.
// Used both inside UserCard's inline expand (Pending/Rejected/All tabs) and
// inside the directory Dialog (Approved tab), so the same actions and logic
// exist in exactly one place. No password tools: sign-in is only via Lenog.
function ManagementPanel({ user }: { user: PublicUser }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { user: currentUser } = useAuth();
  const isSelf = currentUser?.id === user.id;

  const setRole = useMutation({
    mutationFn: (role: UserRole) => adminSetRole(user.id, role),
    onSuccess: (_data, role) => {
      queryClient.invalidateQueries({ queryKey: ["admin-users"] });
      toast({
        title: `${user.firstName} ${user.lastName} is now ${ROLE_LABELS[role].toLowerCase()}`,
      });
    },
    onError: (err: unknown) => {
      toast({
        title: "Failed to update role",
        description: String(err),
        variant: "destructive",
      });
    },
  });

  // Only the two legacy modules inherit access when unmanaged.
  const [moduleAccess, setModuleAccess] = useState<ModuleKey[]>(
    user.moduleAccess ?? MODULES.map((m) => m.key),
  );
  /** Which of the granted modules are read-only. Never granted on its own. */
  const [viewOnly, setViewOnly] = useState<ModuleKey[]>(
    user.moduleViewOnly ?? [],
  );

  const saveModuleAccess = useMutation({
    mutationFn: ({
      access,
      view,
    }: {
      access: ModuleKey[];
      view: ModuleKey[];
    }) => adminSetModuleAccess(user.id, access, view),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-users"] });
      toast({ title: `Access updated for ${user.firstName} ${user.lastName}` });
    },
    onError: (err: unknown) => {
      toast({
        title: "Failed to update access",
        description: String(err),
        variant: "destructive",
      });
    },
  });

  function toggleModule(key: ModuleKey, checked: boolean) {
    const next = checked
      ? [...moduleAccess, key]
      : moduleAccess.filter((m) => m !== key);
    // Revoking a module drops its read-only mark too: a rule about a module
    // the user cannot reach is not a rule, and leaving it would quietly take
    // effect again if the module were ever granted back.
    const nextView = checked ? viewOnly : viewOnly.filter((m) => m !== key);
    setModuleAccess(next);
    setViewOnly(nextView);
    saveModuleAccess.mutate({ access: next, view: nextView });
  }

  function toggleViewOnly(key: ModuleKey, checked: boolean) {
    const nextView = checked
      ? [...viewOnly, key]
      : viewOnly.filter((m) => m !== key);
    setViewOnly(nextView);
    saveModuleAccess.mutate({ access: moduleAccess, view: nextView });
  }

  return (
    <div className="space-y-3">
      <UserProfileForm key={user.id} user={user} />
      <div className="pt-3 border-t">
        <UserSignatureSettings user={user} />
      </div>

      <div className="pt-3 border-t space-y-2">
        <p className="text-sm font-medium flex items-center gap-1.5">
          <ShieldAlert className="h-3.5 w-3.5" /> Role
        </p>
        <div className="flex items-center gap-2 flex-wrap">
          <Badge variant={user.role === "super_admin" ? "default" : "outline"}>
            {ROLE_LABELS[user.role] ?? user.role}
          </Badge>
          <Select
            value={user.role}
            disabled={
              setRole.isPending || (user.role === "super_admin" && isSelf)
            }
            onValueChange={(next) => {
              const role = next as UserRole;
              if (role === user.role) return;
              if (
                confirm(
                  ROLE_CONFIRM[role](`${user.firstName} ${user.lastName}`),
                )
              )
                setRole.mutate(role);
            }}
          >
            <SelectTrigger className="h-8 w-[190px] text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="user">User</SelectItem>
              <SelectItem value="hr_super_admin">HR Super Admin</SelectItem>
              <SelectItem value="super_admin">Super Admin</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <p className="text-xs text-muted-foreground">
          An HR super admin always has HRMS with edit access, and is the only
          role besides super admin that can see grade salary bands, import
          employees or delete them permanently. It can't open this Users page.
        </p>
        {user.role === "super_admin" && isSelf && (
          <p className="text-xs text-muted-foreground">
            You can't remove your own super admin access.
          </p>
        )}
      </div>

      <div className="pt-3 border-t space-y-2">
        <p className="text-sm font-medium flex items-center gap-1.5">
          <Shield className="h-3.5 w-3.5" /> Module Access
        </p>
        <p className="text-xs text-muted-foreground">
          View only prevents changes. FTE &amp; ICS requires an explicit grant even for administrators.
          {user.role === "hr_super_admin" && " HR super admins always keep edit access to HRMS."}
        </p>
        {/* Two columns rather than one: access and edit rights are separate
            questions, and a single tri-state control would make "no access"
            and "read-only" look like neighbouring settings when one of them
            removes the module entirely. */}
        <div className="pt-1 space-y-1.5">
          <div className="grid grid-cols-[1fr_auto] gap-x-6 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            <span>Module</span>
            <span className="w-20 text-center">View only</span>
          </div>
          {MODULES.map((m) => {
            const fixed = user.role === "super_admin";
            const granted = fixed || moduleAccess.includes(m.key);
            return (
              <div
                key={m.key}
                className="grid grid-cols-[1fr_auto] gap-x-6 items-center"
              >
                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <Checkbox
                    checked={granted}
                    disabled={fixed}
                    onCheckedChange={(c) => toggleModule(m.key, c === true)}
                  />
                  {m.label}
                </label>
                <div className="w-20 flex justify-center">
                  <Checkbox
                    // Meaningless without the grant, so it is disabled
                    // rather than hidden — the column stays aligned and it
                    // is obvious what enabling the module would offer.
                    disabled={fixed || !granted}
                    checked={!fixed && granted && viewOnly.includes(m.key)}
                    onCheckedChange={(c) => toggleViewOnly(m.key, c === true)}
                    aria-label={`${m.label} view only`}
                  />
                </div>
              </div>
            );
          })}
          <FtePermissionSettings key={user.id} id={user.id} isSelf={isSelf} />
        </div>
      </div>
    </div>
  );
}

// ─── Approve / reject / delete — shared by UserCard's inline expand and
// the All-tab directory dialog, so both offer exactly the same actions.
function UserAdminActions({ user }: { user: PublicUser }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const mutationFor = (
    fn: () => Promise<unknown>,
    done: string,
    failed: string,
  ) => ({
    mutationFn: fn,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-users"] });
      toast({ title: `${user.firstName} ${user.lastName} ${done}` });
    },
    onError: (err: unknown) =>
      toast({
        title: failed,
        description: String(err),
        variant: "destructive" as const,
      }),
  });

  const approve = useMutation(
    mutationFor(
      () => adminApproveUser(user.id),
      "approved",
      "Failed to approve",
    ),
  );
  const reject = useMutation(
    mutationFor(() => adminRejectUser(user.id), "rejected", "Failed to reject"),
  );
  const remove = useMutation(
    mutationFor(() => adminDeleteUser(user.id), "deleted", "Failed to delete"),
  );

  return (
    <>
      {user.status === "pending" && (
        <div className="flex gap-2 pt-2 flex-wrap">
          <Button
            size="sm"
            onClick={() => approve.mutate()}
            disabled={approve.isPending}
          >
            <Check className="h-4 w-4 mr-1" /> Approve
          </Button>
          <Button
            size="sm"
            variant="destructive"
            onClick={() => reject.mutate()}
            disabled={reject.isPending}
          >
            <X className="h-4 w-4 mr-1" /> Reject
          </Button>
        </div>
      )}
      <div className="flex gap-2 pt-2 border-t">
        <Button
          size="sm"
          variant="outline"
          className="text-destructive border-destructive/40 hover:bg-destructive/10"
          disabled={remove.isPending}
          onClick={() => {
            if (
              confirm(
                `Permanently delete ${user.firstName} ${user.lastName} (${user.email})? This can't be undone. If Lenog still gives them access, their next sign-in creates a new view-only account — to keep them out, reject them instead.`,
              )
            ) {
              remove.mutate();
            }
          }}
        >
          <Trash2 className="h-4 w-4 mr-1" /> Delete User
        </Button>
      </div>
    </>
  );
}

function UserCard({ user }: { user: PublicUser }) {
  const [expanded, setExpanded] = useState(false);

  const affiliation =
    user.companyType === "lenog"
      ? `Lenog Sdn Bhd — ${user.department ?? "No Department"}`
      : user.companyName;

  return (
    <Card>
      <CardHeader
        className="cursor-pointer flex-row items-center justify-between gap-4 py-4"
        onClick={() => setExpanded((v) => !v)}
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="min-w-0">
            <p className="font-medium truncate">
              {user.firstName} {user.lastName}
              {user.position && (
                <span className="text-muted-foreground font-normal">
                  {" "}
                  — {user.position}
                </span>
              )}
            </p>
            <p className="text-sm text-muted-foreground truncate">
              {affiliation}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Badge
            variant={statusBadgeVariant(user.status)}
            className="capitalize"
          >
            {user.status}
          </Badge>
          {user.role === "super_admin" && (
            <Badge variant="outline">Super Admin</Badge>
          )}
          {expanded ? (
            <ChevronUp className="h-4 w-4" />
          ) : (
            <ChevronDown className="h-4 w-4" />
          )}
        </div>
      </CardHeader>

      {expanded && (
        <CardContent className="pt-0 space-y-3 border-t">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-sm pt-4">
            <div className="flex items-center gap-2 text-muted-foreground">
              <Mail className="h-4 w-4" /> {user.email}
            </div>
            <div className="flex items-center gap-2 text-muted-foreground">
              <Phone className="h-4 w-4" /> {user.phone}
            </div>
            <div className="flex items-center gap-2 text-muted-foreground">
              <Building2 className="h-4 w-4" /> {affiliation}
            </div>
            <div className="text-muted-foreground">
              Requested {new Date(user.createdAt).toLocaleDateString()}
            </div>
            {user.approvedAt && (
              <div className="text-muted-foreground sm:col-span-2">
                {user.status === "approved" ? "Approved" : "Rejected"} on{" "}
                {new Date(user.approvedAt).toLocaleDateString()}
              </div>
            )}
          </div>

          <div className="pt-3 border-t">
            <ManagementPanel user={user} />
          </div>

          <UserAdminActions user={user} />
        </CardContent>
      )}
    </Card>
  );
}

// ─── Directory card — matches the reference screenshot's visual style.
// Clicking it opens a dialog with the full management panel.
function DirectoryCard({
  user,
  external,
  showStatus,
  onClick,
}: {
  user: PublicUser;
  external?: boolean;
  // The All tab mixes pending/approved/rejected, so those cards label
  // the status; the Approved directory doesn't need to.
  showStatus?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="w-full text-left bg-card border border-border rounded-lg p-4 hover:border-primary/50 transition-colors"
    >
      {/* Only the name row is indented beside the avatar. Position, email
          and department sit below it at the card's own left edge rather
          than in the avatar's column, so they line up with each other and
          get the full card width instead of 40px less. */}
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-full bg-emerald-500/15 text-emerald-600 flex items-center justify-center font-semibold text-sm shrink-0">
          {initialsOf(user)}
        </div>
        <div className="min-w-0 flex-1 flex items-center gap-2 flex-wrap">
          <p className="font-semibold text-sm truncate">
            {user.firstName} {user.lastName}
          </p>
          {external && (
            <Badge variant="outline" className="text-[10px]">
              External
            </Badge>
          )}
          {user.role === "super_admin" && (
            <Badge className="text-[10px]">Super Admin</Badge>
          )}
          {showStatus && (
            <Badge
              variant={statusBadgeVariant(user.status)}
              className="text-[10px] capitalize"
            >
              {user.status}
            </Badge>
          )}
        </div>
      </div>
      <div className="mt-2 space-y-1 min-w-0">
        <p className="text-xs text-muted-foreground flex items-center gap-1">
          <Briefcase className="w-3 h-3 shrink-0" />
          <span className="truncate">{user.position || "—"}</span>
        </p>
        <p className="text-xs text-muted-foreground flex items-center gap-1">
          <Mail className="w-3 h-3 shrink-0" />
          <span className="truncate">{user.email}</span>
        </p>
        <p className="text-xs text-muted-foreground flex items-center gap-1">
          <Building2 className="w-3 h-3 shrink-0" />
          <span className="truncate">
            {external
              ? "External"
              : `Department — ${user.department ?? "—"}${
                  user.subDepartment ? ` · ${user.subDepartment}` : ""
                }`}
          </span>
        </p>
      </div>
    </button>
  );
}

function DirectoryGroup({
  icon: Icon,
  label,
  users,
  external,
  onSelectUser,
}: {
  icon: typeof Users2;
  label: string;
  users: PublicUser[];
  external?: boolean;
  onSelectUser: (u: PublicUser) => void;
}) {
  if (users.length === 0) return null;
  return (
    <div className="space-y-2">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground flex items-center gap-1.5">
        <Icon className="w-3.5 h-3.5" />
        {label} ({users.length})
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {users.map((u) => (
          <DirectoryCard
            key={u.id}
            user={u}
            external={external}
            onClick={() => onSelectUser(u)}
          />
        ))}
      </div>
    </div>
  );
}

// ─── Grouped directory view — replaces the flat list specifically on the
// Approved tab. Lenog users are grouped by Department; anyone registered
// with a company other than Lenog is grouped separately as External Contacts.
function ApprovedUsersDirectory({ users }: { users: PublicUser[] }) {
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const selected = users.find((user) => user.id === selectedId);
  const selectUser = (user: PublicUser) => setSelectedId(user.id);

  const lenogUsers = users.filter((u) => u.companyType === "lenog");
  const externalUsers = users.filter((u) => u.companyType !== "lenog");

  const byDepartment = DEPARTMENTS.map((d) => ({
    department: d,
    users: lenogUsers.filter((u) => u.department === d),
  })).filter((g) => g.users.length > 0);

  return (
    <div className="space-y-6">
      {byDepartment.map((g) => (
        <DirectoryGroup
          key={g.department}
          icon={Users2}
          label={`${g.department} Users`}
          users={g.users}
          onSelectUser={selectUser}
        />
      ))}
      <DirectoryGroup
        icon={Users2}
        label="No Department"
        users={lenogUsers.filter(
          (user) => !DEPARTMENTS.some((name) => name === user.department),
        )}
        onSelectUser={selectUser}
      />
      <DirectoryGroup
        icon={Building2}
        label="External Contacts"
        users={externalUsers}
        external
        onSelectUser={selectUser}
      />
      {users.length === 0 && (
        <p className="text-muted-foreground">No approved users.</p>
      )}

      <Dialog open={!!selected} onOpenChange={(v) => !v && setSelectedId(null)}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          {selected && (
            <>
              <DialogHeader>
                <DialogTitle>
                  {selected.firstName} {selected.lastName}
                </DialogTitle>
                <DialogDescription>
                  {selected.companyType === "lenog"
                    ? `Lenog Sdn Bhd — ${selected.department ?? "No Department"}`
                    : selected.companyName}
                  {" · "}
                  {selected.email}
                </DialogDescription>
              </DialogHeader>
              <ManagementPanel user={selected} />
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ─── All-tab directory — every user as a card, five to a row, grouped by
// department. Laid out with flex-wrap rather than a grid so a group that
// doesn't fill a row centres its remaining cards instead of leaving a gap
// on the right; the widths are "one fifth minus the gaps" at lg and up.
const CARD_WIDTH =
  "w-full sm:w-[calc((100%-0.75rem)/2)] md:w-[calc((100%-1.5rem)/3)] lg:w-[calc((100%-3rem)/5)]";

function AllUsersGroup({
  icon: Icon,
  label,
  users,
  external,
  onSelectUser,
}: {
  icon: typeof Users2;
  label: string;
  users: PublicUser[];
  external?: boolean;
  onSelectUser: (u: PublicUser) => void;
}) {
  if (users.length === 0) return null;
  return (
    <div className="space-y-2">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground flex items-center justify-center gap-1.5">
        <Icon className="w-3.5 h-3.5" />
        {label} ({users.length})
      </p>
      <div className="flex flex-wrap justify-center gap-3">
        {users.map((u) => (
          <div key={u.id} className={`${CARD_WIDTH} flex`}>
            <DirectoryCard
              user={u}
              external={external}
              showStatus
              onClick={() => onSelectUser(u)}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

function AllUsersDirectory({ users }: { users: PublicUser[] }) {
  const [selected, setSelected] = useState<PublicUser | null>(null);
  // Keep the dialog's user in step with a refetch (e.g. right after an
  // approve), so the panel doesn't keep showing the stale status.
  const current = selected
    ? (users.find((u) => u.id === selected.id) ?? selected)
    : null;

  const lenogUsers = users.filter((u) => u.companyType === "lenog");
  const externalUsers = users.filter((u) => u.companyType !== "lenog");
  const byDepartment = DEPARTMENTS.map((d) => ({
    department: d,
    users: lenogUsers.filter((u) => u.department === d),
  })).filter((g) => g.users.length > 0);
  const unassigned = lenogUsers.filter(
    (u) => !DEPARTMENTS.some((name) => name === u.department),
  );

  return (
    <div className="space-y-6">
      {byDepartment.map((g) => (
        <AllUsersGroup
          key={g.department}
          icon={Users2}
          label={`${g.department} Users`}
          users={g.users}
          onSelectUser={setSelected}
        />
      ))}
      <AllUsersGroup
        icon={Users2}
        label="No Department"
        users={unassigned}
        onSelectUser={setSelected}
      />
      <AllUsersGroup
        icon={Building2}
        label="External Contacts"
        users={externalUsers}
        external
        onSelectUser={setSelected}
      />

      <Dialog open={!!selected} onOpenChange={(v) => !v && setSelected(null)}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          {current && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  {current.firstName} {current.lastName}
                  <Badge
                    variant={statusBadgeVariant(current.status)}
                    className="capitalize"
                  >
                    {current.status}
                  </Badge>
                </DialogTitle>
                <DialogDescription>
                  {current.companyType === "lenog"
                    ? `Lenog Sdn Bhd — ${current.department ?? "No Department"}`
                    : current.companyName}
                  {" · "}
                  {current.email}
                </DialogDescription>
              </DialogHeader>
              <ManagementPanel user={current} />
              <UserAdminActions user={current} />
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function LenogConnectionPanel() {
  const test = useMutation({ mutationFn: adminTestLenogConnection });
  const result = test.data;

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Lenog data connection</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          Checks that HRMS can sign in to Lenog's data connection. No data is
          exchanged yet.
        </p>
        <Button
          variant="outline"
          size="sm"
          className="gap-1.5"
          disabled={test.isPending}
          onClick={() => test.mutate()}
        >
          <PlugZap className="h-4 w-4" />
          {test.isPending ? "Testing…" : "Test HRMS → Lenog"}
        </Button>
        {test.isError && (
          <p className="text-sm text-destructive">{String(test.error)}</p>
        )}
        {result?.ok === true && (
          <p className="text-sm text-green-700 dark:text-green-400">
            Connected — Lenog knows this system as “{result.status.system.name}
            ”.
          </p>
        )}
        {result?.ok === false && (
          <p className="text-sm text-destructive">
            {result.message}{" "}
            <span className="text-muted-foreground">
              ({result.httpStatus ? `${result.httpStatus} ` : ""}
              {result.error})
            </span>
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function SubDepartmentsPanel() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [expanded, setExpanded] = useState(false);
  const [department, setDepartment] = useState<string>(DEPARTMENTS[0]);
  const [name, setName] = useState("");

  const { data: subDepartments } = useQuery({
    queryKey: ["admin-sub-departments"],
    queryFn: adminListSubDepartments,
    enabled: expanded,
  });

  const add = useMutation({
    mutationFn: () => adminAddSubDepartment(department, name.trim()),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-sub-departments"] });
      setName("");
      toast({ title: "Sub-department added" });
    },
    onError: (err: unknown) =>
      toast({
        title: "Failed to add",
        description: String(err),
        variant: "destructive",
      }),
  });

  const remove = useMutation({
    mutationFn: (id: number) => adminDeleteSubDepartment(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-sub-departments"] });
      toast({ title: "Sub-department removed" });
    },
    onError: (err: unknown) =>
      toast({
        title: "Failed to remove",
        description: String(err),
        variant: "destructive",
      }),
  });

  return (
    <Card>
      <CardHeader
        className="cursor-pointer flex-row items-center justify-between gap-4 py-4"
        onClick={() => setExpanded((v) => !v)}
      >
        <div>
          <p className="font-medium">Manage Sub-Departments</p>
          <p className="text-sm text-muted-foreground">
            Sub-departments available to assign, per department.
          </p>
        </div>
        {expanded ? (
          <ChevronUp className="h-4 w-4" />
        ) : (
          <ChevronDown className="h-4 w-4" />
        )}
      </CardHeader>
      {expanded && (
        <CardContent className="pt-0 border-t space-y-4">
          <div className="flex items-end gap-2 pt-4">
            <div className="space-y-1.5 w-40">
              <Label>Department</Label>
              <Select value={department} onValueChange={setDepartment}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DEPARTMENTS.map((d) => (
                    <SelectItem key={d} value={d}>
                      {d}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5 flex-1">
              <Label>Sub-Department Name</Label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Contract Management"
              />
            </div>
            <Button
              size="sm"
              disabled={!name.trim() || add.isPending}
              onClick={() => add.mutate()}
              className="gap-1"
            >
              <Plus className="h-4 w-4" /> Add
            </Button>
          </div>

          <div className="space-y-1.5">
            {DEPARTMENTS.map((d) => {
              const rows = (subDepartments ?? []).filter(
                (s) => s.department === d,
              );
              if (rows.length === 0) return null;
              return (
                <div key={d} className="text-sm">
                  <span className="font-medium">{d}:</span>{" "}
                  {rows.map((s) => (
                    <span
                      key={s.id}
                      className="inline-flex items-center gap-1 bg-muted rounded-full px-2 py-0.5 mr-1.5 mt-1"
                    >
                      {s.name}
                      <button
                        onClick={() => remove.mutate(s.id)}
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              );
            })}
            {(subDepartments ?? []).length === 0 && (
              <p className="text-sm text-muted-foreground">
                No sub-departments defined yet.
              </p>
            )}
          </div>
        </CardContent>
      )}
    </Card>
  );
}

export default function AdminUsers() {
  const [tab, setTab] = useState<UserStatus | "all">("pending");
  // Sub-departments are admin housekeeping, not part of reviewing users —
  // they live behind the gear button instead of taking up the top of the
  // page.
  const [settingsOpen, setSettingsOpen] = useState(false);

  const { data: users, isLoading } = useQuery({
    queryKey: ["admin-users", tab],
    queryFn: () => adminListUsers(tab),
  });

  return (
    <div className="p-6 space-y-6 max-w-[1400px] mx-auto">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Users</h1>
          <p className="text-muted-foreground">
            People arrive through Lenog and start with HRMS view-only. Give edit
            access or a role here, or reject someone to block them.
          </p>
        </div>
        <NewUserDialog />
        <Button
          variant="outline"
          size="sm"
          className="gap-1.5 shrink-0"
          onClick={() => setSettingsOpen(true)}
        >
          <Settings className="h-4 w-4" /> Settings
        </Button>
      </div>

      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>User Settings</DialogTitle>
            <DialogDescription>
              Sub-departments available to assign to users, and the Lenog data
              connection.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <SubDepartmentsPanel />
            <LenogConnectionPanel />
          </div>
        </DialogContent>
      </Dialog>

      <Tabs value={tab} onValueChange={(v) => setTab(v as UserStatus | "all")}>
        <TabsList>
          {STATUS_TABS.map((t) => (
            <TabsTrigger key={t.value} value={t.value}>
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      <div className="space-y-3">
        {isLoading && <p className="text-muted-foreground">Loading...</p>}
        {!isLoading && users?.length === 0 && (
          <p className="text-muted-foreground">
            No {tab === "all" ? "" : tab} users.
          </p>
        )}
        {!isLoading && users && users.length > 0 && tab === "approved" && (
          <ApprovedUsersDirectory users={users} />
        )}
        {!isLoading && users && users.length > 0 && tab === "all" && (
          <AllUsersDirectory users={users} />
        )}
        {!isLoading &&
          users &&
          tab !== "approved" &&
          tab !== "all" &&
          users.map((u) => <UserCard key={u.id} user={u} />)}
      </div>
    </div>
  );
}
