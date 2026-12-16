import { createContext, useContext, useMemo, type ReactNode } from "react";
import { Eye } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import type { ModuleKey } from "@/lib/auth-api";

/**
 * What the signed-in user may do in the module they are currently inside.
 *
 * The server is the boundary — every write into a view-only module is refused
 * there, whatever the client renders. This exists so the interface tells the
 * truth *before* someone fills in a form and loses the typing: a button that
 * looks live and then 403s is worse than one that is plainly disabled.
 */
type ModulePermission = {
  moduleKey: ModuleKey | "fte-ics" | null;
  /** False when the module is granted read-only. Defaults true outside a module. */
  canWrite: boolean;
};

const ModulePermissionContext = createContext<ModulePermission>({
  moduleKey: null,
  // Outside a scoped module — the workspace, the account pages, anything not
  // behind a module route — nothing is view-only, so the default has to be
  // permissive or every unscoped screen would render as read-only.
  canWrite: true,
});

export function ModuleScope({
  moduleKey,
  children,
}: {
  moduleKey: ModuleKey;
  children: ReactNode;
}) {
  const { user } = useAuth();

  const value = useMemo<ModulePermission>(() => {
    if (!user) return { moduleKey, canWrite: false };
    // Mirrors `isModuleViewOnly` on the server. The two must agree, and the
    // server's copy is the one that matters — this only decides what is drawn.
    const exempt =
      user.role === "super_admin" ||
      (user.role === "hr_super_admin" && moduleKey === "hrms");
    const viewOnly =
      !exempt && (user.moduleViewOnly?.includes(moduleKey) ?? false);
    return { moduleKey, canWrite: !viewOnly };
  }, [user, moduleKey]);

  return (
    <ModulePermissionContext.Provider value={value}>
      {!value.canWrite && <ViewOnlyBanner />}
      {children}
    </ModulePermissionContext.Provider>
  );
}

/**
 * Rendered by the scope itself rather than by each page, so a read-only user
 * is told once on every screen in the module without forty pages having to
 * remember to say it.
 */
function ViewOnlyBanner() {
  return (
    <div className="flex items-center gap-2 border-b border-amber-300 bg-amber-50 dark:bg-amber-950/30 px-5 py-2 text-xs">
      <Eye className="w-3.5 h-3.5 text-amber-600 shrink-0" />
      <p className="text-amber-900 dark:text-amber-200">
        <span className="font-medium">View only.</span> You can read everything
        in this module but not add, edit or delete. Ask a super admin for edit
        access.
      </p>
    </div>
  );
}

/** Everything the current module scope knows about the user's permission. */
export function useModulePermission(): ModulePermission {
  return useContext(ModulePermissionContext);
}

/**
 * The common case: may this user change anything on this screen?
 *
 * Use it on the `disabled` of a create/edit/delete control rather than to hide
 * it — a disabled button still tells a read-only user the action exists and
 * that someone can perform it, where a hidden one leaves them wondering
 * whether the feature is missing.
 */
export function useCanWrite(): boolean {
  return useContext(ModulePermissionContext).canWrite;
}

// Confidential payroll grants never inherit the general administrator exemptions.
export function FteScope({ canWrite, children }: { canWrite: boolean; children: ReactNode }) {
  return (
    <ModulePermissionContext.Provider value={{ moduleKey: "fte-ics", canWrite }}>
      {!canWrite && (
        <div className="border-b bg-muted px-5 py-2 text-xs">
          View only. You can read assigned records. Workflow actions are disabled.
        </div>
      )}
      {children}
    </ModulePermissionContext.Provider>
  );
}
