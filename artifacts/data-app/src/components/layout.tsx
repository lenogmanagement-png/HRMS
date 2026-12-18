import { FTE_PATH, useFteAccess } from "@/hooks/use-fte-access";
import RecruitmentAdminModeButton from "./recruitment-admin-mode-button";
import { TutorialButton } from "@/tutorial/tutorial-launcher";
import { ReactNode, useState } from "react";
import { Link, useLocation } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  LayoutDashboard,
  FileText,
  LayoutGrid,
  History,
  Gauge,
  BarChart3,
  Moon,
  Sun,
  ChevronDown,
  ShieldCheck,
  HardHat,
  CalendarX,
  Clock,
  LogOut,
  ShieldAlert,
  ClipboardList,
  ClipboardCheck,
  TrendingUp,
  Briefcase,
  Settings,
  Contact,
  RefreshCw,
  Network,
  Hash,
  Sparkles,
  Users,
  GraduationCap,
  Star,
  Link2,
  UserCircle,
  IdCard,
  ChevronRight,
  MoreHorizontal,
  FileSignature,
  Wallet,
  MessageSquareQuote,
  Layers,
  FileStack,
  CalendarCheck,
  Building2,
  Settings2,
  UserMinus,
  CalendarX2,
  Recycle,
  FolderKanban,
  MapPin,
  CalendarRange,
  Home,
  TableProperties,
  UserCheck,
} from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { fetchSsoConfig } from "@/lib/auth-api";
import { useToast } from "@/hooks/use-toast";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useTheme } from "@/components/theme-provider";
import logoMark from "@/assets/lenog-mark.png";

type NavItem = {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
  badge?: number;
  // If present, this item renders as a nested sub-group (its own small
  // toggle) instead of a direct link — href is unused in that case, just
  // keep it as an empty string for the type.
  items?: NavItem[];
};

// True if this item or any item nested inside it points at the current
// page — used so a parent group auto-expands when you're already
// somewhere inside it, however deep.
function containsActive(
  item: NavItem,
  isActive: (href: string) => boolean,
): boolean {
  if (isActive(item.href)) return true;
  return item.items?.some((child) => containsActive(child, isActive)) ?? false;
}

// Height animation for the nav dropdowns. The collapsible-down/up keyframes
// come from tw-animate-css and interpolate to Radix's own measured content
// height, so nothing here has to know how tall a module's list is.
// `overflow-hidden` is what keeps the items clipped while that height is
// mid-flight; without it they spill past the closing panel.
const NAV_COLLAPSE_ANIM =
  "overflow-hidden motion-reduce:animate-none " +
  "data-[state=open]:animate-collapsible-down " +
  "data-[state=closed]:animate-collapsible-up";

const HRMS_ITEMS: NavItem[] = [
  {
    href: "/hrms/organisation-chart",
    label: "Company Organisation Chart",
    icon: Network,
  },
  {
    href: "/hrms/dashboard",
    label: "HRMS Dashboard",
    icon: LayoutDashboard,
  },
  // Every screen that is a list of people, behind one toggle. The three are
  // one register split by whether the person still works here and, if not,
  // why they left — the directory deliberately hides anyone with an exit
  // date, so the two exit screens are exactly the rows it excludes. Sitting
  // them side by side at the top level read as three unrelated modules.
  // href is unused for a sub-group — see NavItem.
  {
    href: "",
    label: "Staff Directory",
    icon: Users,
    items: [
      {
        href: "/hrms/employees",
        label: "Employee Directory",
        icon: Users,
      },
      {
        href: "/hrms/attrition",
        label: "Resigned & Attrition",
        icon: UserMinus,
      },
      {
        href: "/hrms/end-of-contract",
        label: "End of Contract",
        icon: CalendarX2,
      },
    ],
  },
  {
    href: "/hrms/training",
    label: "Training & Competency",
    icon: GraduationCap,
  },
  {
    href: "/hrms/recruitment",
    label: "Recruitment Requests",
    icon: Briefcase,
  },
  {
    href: "/hrms/recruitment/checklists",
    label: "Onboarding Checklists",
    icon: Briefcase,
  },
  {
    href: "/hrms/satisfaction",
    label: "Employee Satisfaction",
    icon: Star,
  },
  // Last, below the working screens. Companies, departments, sub-departments
  // and grades — named for what the screen is rather than listing its tabs,
  // which stopped fitting once the company register joined them. It is set-up
  // rather than day-to-day work: needed once before the people are keyed in,
  // and rarely opened after, so it sits out of the way of the screens that are
  // used daily.
  {
    href: "/hrms/reference",
    label: "Reference Lists",
    icon: Settings2,
  },
];

const FTE_LABEL = "FTE & ICS Administration";
const FTE_ITEMS: NavItem[] = [
  {
    href: FTE_PATH,
    label: "Payroll Review & Approval",
    icon: ClipboardCheck,
  },
  {
    href: `${FTE_PATH}/approved`,
    label: "Approved Payroll",
    icon: TableProperties,
  },
  {
    href: `${FTE_PATH}/tracker`,
    label: "Staff Payroll Tracker",
    icon: UserCheck,
  },
];

const HR_ADMINISTRATION_ITEMS: NavItem[] = [
  {
    href: "/hr-administration/independant-contractor-payroll",
    label: "Independent Contractor Payroll",
    icon: Wallet,
  },
  // Manpower hired from outside (CTR, freelance, others) and the project
  // locations they are attached to. href is unused for a sub-group.
  {
    href: "",
    label: "External Administration",
    icon: Building2,
    items: [
      {
        href: "/hr-administration/external/manpower",
        label: "Manpower Database",
        icon: Contact,
      },
      {
        href: "/hr-administration/external/document-submissions",
        label: "Document Submission Tracker",
        icon: ClipboardCheck,
      },
      {
        href: "/hr-administration/external/project-locations",
        label: "Project Locations",
        icon: MapPin,
      },
      {
        href: "/hr-administration/external/payroll-process-tracking",
        label: "Payroll Process Tracking",
        icon: ClipboardList,
      },
    ],
  },
];

/* ─── Collapsible nav group (dropdown) ─────────────────────────────────────── */

/**
 * A whole module reduced to its icon, for the shrunken sidebar.
 *
 * The items don't disappear — they move into a dropdown anchored to the
 * icon, so every page stays two clicks away at any width. Flattens one level
 * of nesting (sub-groups like "Contract Manpower Management" become a
 * labelled section) because a submenu inside a 3rem-wide rail is more
 * fiddly than it is useful.
 */
function CollapsedNavGroup({
  label,
  icon: HeaderIcon,
  items,
  isActive,
}: {
  label: string;
  icon: typeof LayoutDashboard;
  items: NavItem[];
  isActive: (href: string) => boolean;
}) {
  const active = items.some((item) => containsActive(item, isActive));

  return (
    <SidebarGroup className="py-0.5 px-1.5">
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={label}
                data-tour={`nav-group:${label}`}
                className={`w-full flex items-center justify-center h-9 rounded-lg transition-colors ${
                  active
                    ? "bg-sidebar-foreground/15 text-sidebar-foreground"
                    : "text-sidebar-foreground/70 hover:text-sidebar-foreground hover:bg-sidebar-foreground/10"
                }`}
              >
                <HeaderIcon className="w-4.5 h-4.5" />
              </button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent side="right">{label}</TooltipContent>
        </Tooltip>
        <DropdownMenuContent side="right" align="start" className="w-60">
          <DropdownMenuLabel className="text-[11px] uppercase tracking-widest text-muted-foreground">
            {label}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          {items.map((item) =>
            item.items && item.items.length > 0 ? (
              <div key={item.label}>
                <DropdownMenuLabel className="text-[10px] font-normal text-muted-foreground pt-2">
                  {item.label}
                </DropdownMenuLabel>
                {item.items.map((child) => (
                  <DropdownMenuItem key={child.href} asChild>
                    <Link href={child.href} data-tour={`nav:${child.href}`} className="gap-2 cursor-pointer">
                      <child.icon className="w-3.5 h-3.5" />
                      <span className="flex-1 whitespace-normal break-words leading-tight">
                        {child.label}
                      </span>
                    </Link>
                  </DropdownMenuItem>
                ))}
              </div>
            ) : (
              <DropdownMenuItem key={item.href} asChild>
                <Link href={item.href} data-tour={`nav:${item.href}`} className="gap-2 cursor-pointer">
                  <item.icon className="w-3.5 h-3.5" />
                  <span className="flex-1 whitespace-normal break-words leading-tight">
                    {item.label}
                  </span>
                  {!!item.badge && (
                    <span className="shrink-0 min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center">
                      {item.badge > 99 ? "99+" : item.badge}
                    </span>
                  )}
                </Link>
              </DropdownMenuItem>
            ),
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </SidebarGroup>
  );
}

function NavGroupSection({
  label,
  icon: HeaderIcon,
  items,
  isActive,
  variant = "plain",
  open,
  onOpenChange,
}: {
  label: string;
  icon: typeof LayoutDashboard;
  items: NavItem[];
  isActive: (href: string) => boolean;
  variant?: "card" | "plain";
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { state, isMobile } = useSidebar();
  // On mobile the sidebar opens as a full-width sheet, so it is never in the
  // icon rail state however `state` reads.
  if (state === "collapsed" && !isMobile) {
    return (
      <CollapsedNavGroup
        label={label}
        icon={HeaderIcon}
        items={items}
        isActive={isActive}
      />
    );
  }
  return (
    <ExpandedNavGroup
      label={label}
      icon={HeaderIcon}
      items={items}
      isActive={isActive}
      variant={variant}
      open={open}
      onOpenChange={onOpenChange}
    />
  );
}

function ExpandedNavGroup({
  label,
  icon: HeaderIcon,
  items,
  isActive,
  variant = "plain",
  open,
  onOpenChange,
}: {
  label: string;
  icon: typeof LayoutDashboard;
  items: NavItem[];
  isActive: (href: string) => boolean;
  variant?: "card" | "plain";
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  // Open/closed is owned by AppLayout so that opening one module can close
  // the others — see the accordion note there. Which module starts open is
  // decided there too, from the page being loaded.
  //
  // The same rule applies one level down, and this is the shared owner for
  // it: opening a sub-module closes its siblings within this module.
  //
  // Starts at `null` — every sub-module shut. It used to open whichever one
  // held the current page; the nav now always starts fully collapsed, so the
  // list reads as a short index rather than opening pre-expanded.
  const [openNested, setOpenNested] = useState<string | null>(null);
  const isCard = variant === "card";

  return (
    <SidebarGroup className={isCard ? "py-1 px-2" : "py-0.5"}>
      <Collapsible
        open={open}
        onOpenChange={onOpenChange}
        className={
          isCard
            ? "rounded-xl border border-sidebar-border/70 bg-sidebar-accent/[0.06] overflow-hidden"
            : ""
        }
      >
        <CollapsibleTrigger asChild>
          <button
            type="button"
            data-tour={`nav-group:${label}`}
            className={`w-full flex items-center gap-2 text-left rounded-md transition-colors text-sidebar-foreground/80 hover:text-sidebar-foreground ${
              isCard
                ? "px-2.5 py-2 hover:bg-sidebar-foreground/5"
                : "px-3 py-1.5 text-[11px] font-semibold uppercase tracking-widest text-sidebar-foreground/70"
            }`}
          >
            <HeaderIcon
              className={
                isCard
                  ? "w-4 h-4 shrink-0 text-sidebar-foreground/60"
                  : "w-3 h-3 shrink-0"
              }
            />
            <span
              className={`flex-1 min-w-0 text-left whitespace-normal break-words leading-tight ${isCard ? "text-[12px] font-semibold" : ""}`}
            >
              {label}
            </span>
            <ChevronDown
              // Matches the panel's 200ms ease-out so the chevron and the
              // list it controls settle together.
              className={`w-3.5 h-3.5 shrink-0 transition-transform duration-200 ease-out ${open ? "" : "-rotate-90"}`}
            />
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent className={NAV_COLLAPSE_ANIM}>
          <SidebarMenu className={isCard ? "px-1 pb-1.5" : ""}>
            {items.map((item) =>
              item.items && item.items.length > 0 ? (
                <NestedNavGroup
                  key={item.label}
                  item={item}
                  isActive={isActive}
                  open={openNested === item.label}
                  onOpenChange={(next) =>
                    setOpenNested(next ? item.label : null)
                  }
                />
              ) : (
                <NavLeafItem
                  key={item.href}
                  item={item}
                  isActive={isActive(item.href)}
                />
              ),
            )}
          </SidebarMenu>
        </CollapsibleContent>
      </Collapsible>
    </SidebarGroup>
  );
}

function NavLeafItem({ item, isActive }: { item: NavItem; isActive: boolean }) {
  const Icon = item.icon;
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        asChild
        isActive={isActive}
        className="justify-start text-left text-sidebar-foreground/80 hover:text-sidebar-foreground hover:bg-sidebar-foreground/10 data-[active=true]:bg-sidebar-foreground/15 data-[active=true]:text-sidebar-foreground data-[active=true]:font-semibold rounded-md mx-1 h-8 text-[12px]"
      >
        <Link href={item.href} data-tour={`nav:${item.href}`}>
          <Icon className="w-3.5 h-3.5 shrink-0" />
          <span className="text-left flex-1 whitespace-normal break-words leading-tight">
            {item.label}
          </span>
          {!!item.badge && (
            <span className="ml-auto shrink-0 min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center">
              {item.badge > 99 ? "99+" : item.badge}
            </span>
          )}
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

// A second-level toggle nested inside a top-level nav group — same idea
// as NavGroupSection but visually smaller/indented, since it's one level
// deeper. Used for sub-modules like "Contract Manpower Management" that
// bundle several pages under one collapsible label.
function NestedNavGroup({
  item,
  isActive,
  open,
  onOpenChange,
}: {
  item: NavItem;
  isActive: (href: string) => boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  // Owned by the enclosing ExpandedNavGroup so opening this one can close
  // its siblings — same reason the module level is owned by AppLayout.
  const Icon = item.icon;

  return (
    <Collapsible open={open} onOpenChange={onOpenChange}>
      <CollapsibleTrigger asChild>
        <button
          type="button"
          data-tour={`nav-group:${item.label}`}
          className="w-full flex items-center gap-2 text-left rounded-md mx-1 min-h-8 py-1.5 px-2 text-[12px] text-sidebar-foreground/70 hover:text-sidebar-foreground hover:bg-sidebar-foreground/10 transition-colors"
        >
          <Icon className="w-3.5 h-3.5 shrink-0" />
          <span className="flex-1 min-w-0 text-left whitespace-normal break-words leading-tight">
            {item.label}
          </span>
          <ChevronDown
            className={`w-3 h-3 shrink-0 transition-transform duration-200 ease-out ${open ? "" : "-rotate-90"}`}
          />
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent className={NAV_COLLAPSE_ANIM}>
        <SidebarMenu className="pl-3">
          {item.items!.map((child) => (
            <NavLeafItem
              key={child.href}
              item={child}
              isActive={isActive(child.href)}
            />
          ))}
        </SidebarMenu>
      </CollapsibleContent>
    </Collapsible>
  );
}

/* ─── Layout ─────────────────────────────────────────────────────────────────── */

/**
 * Whether the sidebar should start expanded.
 *
 * SidebarProvider writes `sidebar_state` on every toggle but only reads it
 * server-side in the framework it ships for; this app is a plain SPA, so
 * without this the sidebar would silently spring back open on every reload
 * and the shrunken state would never survive a page load.
 */
function readSidebarPreference(): boolean {
  if (typeof document === "undefined") return true;
  const match = document.cookie.match(/(?:^|;\s*)sidebar_state=(true|false)/);
  return match ? match[1] === "true" : true;
}

const ADMIN_ITEMS: NavItem[] = [
  { href: "/admin/users", label: "Users", icon: ShieldCheck },
];

/* ─── Layout ─────────────────────────────────────────────────────────────────── */

export function AppLayout({ children }: { children: ReactNode }) {
  const [location, navigate] = useLocation();
  const { theme, toggleTheme } = useTheme();
  const { user, logout } = useAuth();
  // Where the Home button goes: Lenog's system selection. Absent until
  // SSO_PORTAL_URL is set, and then the button isn't drawn.
  const { data: ssoConfig } = useQuery({
    queryKey: ["sso-config"],
    queryFn: fetchSsoConfig,
    staleTime: Infinity,
  });
  const isActive = (href: string) => {
    if (href === FTE_PATH) return location === href || location.startsWith(`${FTE_PATH}/cycles/`);
    if (href === "/hrms/recruitment") return location === href;
    if (href === "/hrms/recruitment/dashboard") return location.startsWith("/hrms/recruitment/");
    return href === "/" ? location === "/" : location.startsWith(href);
  };

  // Mirrors the backend's hasModuleAccess.
  const canSeeHrms =
    !!user &&
    (user.role === "super_admin" ||
      user.role === "hr_super_admin" ||
      user.moduleAccess == null ||
      user.moduleAccess.includes("hrms"));
  const { allowed: canSeeFte } = useFteAccess();
  const canSeeAdmin = user?.role === "super_admin";
  const canSeeHrAdministration =
    !!user &&
    (user.role === "super_admin" ||
      user.moduleAccess == null ||
      user.moduleAccess.includes("hr-administration"));

  const [refreshing, setRefreshing] = useState(false);
  const qc = useQueryClient();
  const { toast } = useToast();

  async function handleRefreshAll() {
    setRefreshing(true);
    try {
      await qc.invalidateQueries();
      toast({ title: "Refreshed" });
    } catch {
      toast({
        title: "Refresh failed",
        description: "Some data may not have updated.",
        variant: "destructive",
      });
    } finally {
      setRefreshing(false);
    }
  }

  const navGroups: {
    label: string;
    icon: typeof LayoutDashboard;
    items: NavItem[];
    variant?: "card" | "plain";
    visible: boolean;
    landing?: string;
  }[] = [
    {
      label: "HRMS",
      icon: Users,
      items: HRMS_ITEMS,
      variant: "card",
      visible: canSeeHrms,
    },
    {
      label: "HR Administration",
      icon: Briefcase,
      items: HR_ADMINISTRATION_ITEMS,
      variant: "card",
      visible: canSeeHrAdministration,
    },
    {
      label: FTE_LABEL,
      icon: FileSignature,
      items: FTE_ITEMS,
      landing: FTE_PATH,
      variant: "card",
      visible: canSeeFte,
    },
    { label: "Admin", icon: ShieldCheck, items: ADMIN_ITEMS, visible: canSeeAdmin },
  ];
  const visibleNavGroups = navGroups.filter((g) => g.visible);

  // One module open at a time; open the module containing the current page.
  const [openNavGroup, setOpenNavGroup] = useState<string | null>(() => {
    if (
      location.startsWith(FTE_PATH) ||
      location === "/hr-administration/fte-ics" ||
      (!canSeeHrms && !canSeeHrAdministration)
    ) return FTE_LABEL;
    return location.startsWith("/hr-administration") || !canSeeHrms
      ? "HR Administration"
      : "HRMS";
  });

  return (
    <SidebarProvider
      defaultOpen={readSidebarPreference()}
      style={
        {
          "--sidebar-width": "220px",
          "--sidebar-width-icon": "3.25rem",
        } as React.CSSProperties
      }
    >
      <div className="flex h-screen w-full bg-background overflow-hidden">
        <Sidebar
          collapsible="icon"
          className="border-r border-sidebar-border shrink-0"
        >
          <div className="px-3 py-3 border-b border-sidebar-border group-data-[collapsible=icon]:px-1.5">
            <Link
              href="/"
              className="flex items-center gap-2 group-data-[collapsible=icon]:justify-center"
            >
              <img
                src={logoMark}
                alt="Lenog"
                className="h-7 w-7 object-contain shrink-0"
              />
              <div className="min-w-0 group-data-[collapsible=icon]:hidden">
                <div className="font-bold text-[13px] text-sidebar-foreground leading-tight">
                  Lenog HRMS
                </div>
                <div className="text-[10px] text-sidebar-foreground/60 leading-tight">
                  Human Resource Management System
                </div>
              </div>
            </Link>
          </div>

          <SidebarContent className="pt-2">
            {visibleNavGroups.map((group) => (
              <NavGroupSection
                key={group.label}
                label={group.label}
                icon={group.icon}
                items={group.items}
                isActive={isActive}
                variant={group.variant}
                open={openNavGroup === group.label}
                onOpenChange={(next) => {
                  setOpenNavGroup(next ? group.label : null);
                  if (next && group.landing && location !== group.landing) {
                    navigate(group.landing);
                  }
                }}
              />
            ))}
          </SidebarContent>

          <div className="mt-auto px-3 py-3 border-t border-sidebar-border group-data-[collapsible=icon]:px-1.5">
            <div className="flex items-center justify-between group-data-[collapsible=icon]:justify-center">
              <p className="text-[9px] text-sidebar-foreground/40 group-data-[collapsible=icon]:hidden">
                HRMS · Lenog
              </p>
              <button
                onClick={toggleTheme}
                data-tour="sidebar-theme"
                className="p-1 rounded hover:bg-sidebar-foreground/10 text-sidebar-foreground/60 hover:text-sidebar-foreground transition-colors"
                title={`Switch to ${theme === "light" ? "dark" : "light"} mode`}
              >
                {theme === "light" ? (
                  <Moon className="h-3 w-3" />
                ) : (
                  <Sun className="h-3 w-3" />
                )}
              </button>
            </div>
          </div>
        </Sidebar>

        <div className="flex-1 flex flex-col overflow-hidden">
          <header className="h-14 border-b border-border bg-card flex items-center px-4 gap-3 shrink-0">
            <SidebarTrigger className="shrink-0" data-tour="sidebar-toggle" />
            {ssoConfig?.portalUrl && (
              <a
                href={ssoConfig.portalUrl}
                className="shrink-0 flex items-center gap-1.5 px-2 py-1.5 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground transition-colors text-xs"
                title="Back to Lenog"
              >
                <Home className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Home</span>
              </a>
            )}
            {/* The tutorial: on every page and for every role, on the left
                where the header has room for its label. */}
            <TutorialButton />
            <div className="flex-1 min-w-0 flex items-center justify-end gap-1">
              <button
                onClick={handleRefreshAll}
                data-tour="header-refresh"
                disabled={refreshing}
                className="p-1.5 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50"
                title="Refresh data on this page"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
                />
              </button>
              <RecruitmentAdminModeButton />
              {user && (
                <div className="pl-2 ml-1 border-l border-border">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        data-tour="header-user-menu"
                        className="flex items-center gap-2 px-2 py-1.5 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground transition-colors max-w-[220px]"
                      >
                        <div className="w-6 h-6 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                          <UserCircle className="h-4 w-4 text-primary" />
                        </div>
                        <span className="text-xs truncate hidden sm:block">
                          {user.firstName} {user.lastName}
                        </span>
                        <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-60">
                      <DropdownMenuLabel className="pb-1">
                        <div className="text-sm font-semibold truncate">
                          {user.firstName} {user.lastName}
                        </div>
                        <div className="text-[11px] font-normal text-muted-foreground truncate">
                          {user.email}
                        </div>
                        {user.position && (
                          <div className="text-[11px] font-normal text-muted-foreground truncate">
                            {user.position}
                          </div>
                        )}
                      </DropdownMenuLabel>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        onClick={toggleTheme}
                        className="gap-2 cursor-pointer"
                      >
                        {theme === "light" ? (
                          <Moon className="h-3.5 w-3.5" />
                        ) : (
                          <Sun className="h-3.5 w-3.5" />
                        )}
                        <span>
                          Switch to {theme === "light" ? "dark" : "light"} mode
                        </span>
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        onClick={() => logout()}
                        className="gap-2 cursor-pointer text-destructive focus:text-destructive"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        <span>Sign out</span>
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              )}
            </div>
          </header>

          <main className="flex-1 overflow-y-auto bg-background dot-grid-bg">
            {children}
          </main>
        </div>
      </div>
    </SidebarProvider>
  );
}
