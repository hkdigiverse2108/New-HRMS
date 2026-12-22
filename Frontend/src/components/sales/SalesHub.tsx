import { useEffect, useRef, useState } from "react";
import { usePersistentState } from "@/hooks/usePersistentState";
import { 
  LayoutDashboard, 
  Kanban, 
  Users, 
  ClipboardList, 
  BarChart3, 
  Trophy, 
  FileText, 
  SlidersHorizontal,
  Briefcase,
  X,
  Download
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/components/auth/AuthContext";
import { isUserAdmin, hasModulePermission } from "@/lib/permissions";
import { fetchInvoiceServices, exportServicesCatalogPdf, InvoiceService } from "@/lib/invoice-services";
import { toast } from "@/lib/toast";
import { ServicesCatalogCard } from "@/components/admin/settings/ServicesCatalogCard";
import { SalesDashboard } from "./SalesDashboard";
import { SalesPipeline } from "./SalesPipeline";
import { SalesLeads } from "./SalesLeads";
import { SalesTasks } from "./SalesTasks";
import { SalesAnalytics } from "./SalesAnalytics";
import { SalesTeamPerformance } from "./SalesTeamPerformance";
import { SalesReports } from "./SalesReports";
import { SalesSettings } from "./SalesSettings";

interface SalesHubProps {
  initialTab?: string;
  setActive?: (url: string) => void;
  onAction?: (action: string) => void;
  isNew?: boolean;
}

const SALES_TABS = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard, urls: ["/work/sales/dashboard"] },
  { id: "pipeline", label: "Pipeline", icon: Kanban, urls: ["/work/sales/pipeline"] },
  { id: "leads", label: "Leads", icon: Users, urls: ["/work/sales/leads"] },
  { id: "tasks", label: "Tasks & Follow-ups", icon: ClipboardList, urls: ["/work/sales/tasks"] },
  { id: "analytics", label: "Analytics", icon: BarChart3, urls: ["/work/sales/analytics"] },
  { id: "team", label: "Team Performance", icon: Trophy, urls: ["/work/sales/team"] },
  { id: "reports", label: "Reports", icon: FileText, urls: ["/work/sales/reports"] },
  { id: "settings", label: "Settings", icon: SlidersHorizontal, urls: ["/work/sales/settings"] },
] as const;

type SalesTabId = typeof SALES_TABS[number]["id"];

export function SalesHub({ initialTab = "dashboard", setActive, onAction, isNew }: SalesHubProps) {
  const { user } = useAuth();
  const isAdmin = isUserAdmin(user);
  const perms = user?.permissions;

  // Filter tabs dynamically based on user's permissions
  let visibleTabs = SALES_TABS.filter((tab) => {
    if (isAdmin) return true;
    return tab.urls.some((u) => hasModulePermission(user, u, "read"));
  });

  // Fallback: If no sub-tab is explicitly configured but user has top-level /work/sales access, default to Dashboard
  if (visibleTabs.length === 0 && (isAdmin || hasModulePermission(user, "/work/sales", "read"))) {
    const firstTab = SALES_TABS[0];
    if (firstTab) {
      visibleTabs = [firstTab];
    }
  }

  const defaultTab = visibleTabs.some((t) => t.id === initialTab)
    ? (initialTab as SalesTabId)
    : (visibleTabs[0]?.id || "dashboard");

  const [activeTab, setActiveTab] = usePersistentState<SalesTabId>(
    `salesHub.${initialTab}`,
    defaultTab
  );
  const [isPricingOpen, setIsPricingOpen] = useState(false);
  const [liveServices, setLiveServices] = useState<InvoiceService[]>([]);
  const [loadingServices, setLoadingServices] = useState(false);
  const [focusedLeadId, setFocusedLeadId] = useState<string | null>(null);

  const handleOpenLeadInLeads = (leadId: string) => {
    setFocusedLeadId(leadId);
    setActiveTab("leads");
  };

  const openPricingModal = async () => {
    setIsPricingOpen(true);
    setLoadingServices(true);
    try {
      const list = await fetchInvoiceServices();
      setLiveServices(list || []);
    } catch {
      setLiveServices([]);
    } finally {
      setLoadingServices(false);
    }
  };

  // If activeTab is ever not in visibleTabs, reset to first valid tab
  useEffect(() => {
    if (visibleTabs.length > 0 && !visibleTabs.some((t) => t.id === activeTab)) {
      const firstTab = visibleTabs[0];
      if (firstTab) {
        setActiveTab(firstTab.id);
      }
    }
  }, [visibleTabs, activeTab, setActiveTab]);

  // Keep the selected tab visible inside the horizontally scrollable pill bar
  const tabBarRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const bar = tabBarRef.current;
    const activeBtn = bar?.querySelector<HTMLElement>('[data-active="true"]');
    if (!bar || !activeBtn) return;
    const target = activeBtn.offsetLeft - (bar.clientWidth - activeBtn.offsetWidth) / 2;
    bar.scrollTo({ left: Math.max(0, target), behavior: "smooth" });
  }, [activeTab, visibleTabs.length]);

  return (
    <div className="space-y-4 sm:space-y-6 min-w-0">
      {/* Top Header & Integrated Sub-Navigation Tabs */}
      <div className="flex flex-col 2xl:flex-row 2xl:items-center justify-between gap-3 sm:gap-4 border-b border-border/80 pb-3 min-w-0">
        <div>
          <h1 className="text-xl sm:text-2xl font-black tracking-tight text-foreground flex items-center gap-2">
            <span>🎯</span> Sales Hub
          </h1>
          <p className="text-xs text-muted-foreground mt-0.5">
            Manage your sales pipeline, leads, team targets, reports, and analytics in one place.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              try {
                const list = liveServices.length > 0 ? liveServices : (await fetchInvoiceServices()) || [];
                if (list.length === 0) {
                  toast.error("No services configured yet");
                  return;
                }
                const name = await exportServicesCatalogPdf(list);
                toast.success(`Downloaded ${name}`);
              } catch {
                toast.error("Failed to export Services PDF");
              }
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600/10 hover:bg-emerald-600/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20 text-xs font-bold cursor-pointer transition shrink-0"
            title="Download Services Rate List PDF"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download Services PDF</span>
          </button>

        {/* Tab Pills: ONLY show if user has access to MORE THAN 1 tab */}
        {visibleTabs.length > 1 && (
          <div ref={tabBarRef} className="relative flex items-center gap-1 overflow-x-auto max-w-full scrollbar-none bg-muted/60 p-1 rounded-xl border border-border/60">
            {visibleTabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-active={isActive}
                  onClick={() => {
                    setActiveTab(tab.id);
                    if (setActive) {
                      const targetUrl = tab.id === "dashboard" ? "/work/sales" : `/work/sales/${tab.id}`;
                      setActive(targetUrl);
                    }
                  }}
                  className={cn(
                    "flex shrink-0 items-center gap-1.5 px-3 py-1.5 min-h-[40px] sm:min-h-0 rounded-lg text-xs font-semibold whitespace-nowrap transition-all",
                    isActive
                      ? "bg-card text-foreground shadow-xs border border-border/80 font-bold"
                      : "text-muted-foreground hover:text-foreground hover:bg-muted/80"
                  )}
                >
                  <Icon className={cn("w-3.5 h-3.5 shrink-0", isActive ? "text-primary" : "text-muted-foreground")} />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        )}
        </div>
      </div>

      {/* Live Services & Min-Max Pricing Modal */}
      {isPricingOpen && (
        <div className="fixed inset-0 z-[400] flex items-center justify-center bg-black/55 backdrop-blur-sm p-4">
          <div className="w-full max-w-4xl max-h-[88vh] flex flex-col rounded-2xl border border-border bg-background shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-border bg-muted/20">
              <div className="flex items-center gap-2">
                <Briefcase className="w-4 h-4 text-primary" />
                <h3 className="text-sm font-black text-foreground">Live Services &amp; Min–Max Pricing</h3>
              </div>
              <div className="flex items-center gap-2">
                {!isAdmin && liveServices.length > 0 && (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const name = await exportServicesCatalogPdf(liveServices);
                        toast.success(`Downloaded ${name}`);
                      } catch {
                        toast.error("Failed to export Services PDF");
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-bold hover:bg-primary/90 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> Download PDF
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsPricingOpen(false)}
                  className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-5">
              {isAdmin ? (
                <ServicesCatalogCard />
              ) : loadingServices ? (
                <p className="text-center py-8 text-xs text-muted-foreground">Loading live services...</p>
              ) : liveServices.length === 0 ? (
                <p className="text-center py-8 text-xs text-muted-foreground">No services configured yet.</p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-border/60">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-muted/30 text-[10px] font-black uppercase text-muted-foreground border-b border-border/50">
                      <tr>
                        <th className="px-4 py-3">Service / Package</th>
                        <th className="px-4 py-3 text-right">Standard Rate</th>
                        <th className="px-4 py-3 text-right">Min Price (Floor)</th>
                        <th className="px-4 py-3 text-right">Max Price (Cap)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/30">
                      {liveServices.map((s) => (
                        <tr key={s._id} className="hover:bg-muted/10">
                          <td className="px-4 py-3 font-bold text-foreground">{s.description}</td>
                          <td className="px-4 py-3 text-right font-mono">₹{Number(s.rate || 0).toLocaleString("en-IN")}</td>
                          <td className="px-4 py-3 text-right font-mono font-bold text-amber-600">
                            {s.min_price ? `₹${Number(s.min_price).toLocaleString("en-IN")}` : "-"}
                          </td>
                          <td className="px-4 py-3 text-right font-mono font-bold text-emerald-600">
                            {s.max_price ? `₹${Number(s.max_price).toLocaleString("en-IN")}` : "-"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Tab Contents: Render only if the tab is permitted */}
      <div className="min-w-0">
        {activeTab === "dashboard" && visibleTabs.some(t => t.id === "dashboard") && (
          <SalesDashboard {...(setActive ? { setActive } : {})} {...(onAction ? { onAction } : {})} />
        )}
        {activeTab === "pipeline" && visibleTabs.some(t => t.id === "pipeline") && (
          <SalesPipeline
            {...(setActive ? { setActive } : {})}
            {...(onAction ? { onAction } : {})}
            onOpenLeadInLeads={handleOpenLeadInLeads}
          />
        )}
        {activeTab === "leads" && visibleTabs.some(t => t.id === "leads") && (
          <SalesLeads
            {...(onAction ? { onAction } : {})}
            {...(isNew !== undefined ? { isNew } : {})}
            focusedLeadId={focusedLeadId}
            onClearFocusedLead={() => setFocusedLeadId(null)}
          />
        )}
        {activeTab === "tasks" && visibleTabs.some(t => t.id === "tasks") && (
          <SalesTasks {...(onAction ? { onAction } : {})} />
        )}
        {activeTab === "analytics" && visibleTabs.some(t => t.id === "analytics") && (
          <SalesAnalytics {...(onAction ? { onAction } : {})} />
        )}
        {activeTab === "team" && visibleTabs.some(t => t.id === "team") && (
          <SalesTeamPerformance {...(onAction ? { onAction } : {})} />
        )}
        {activeTab === "reports" && visibleTabs.some(t => t.id === "reports") && (
          <SalesReports {...(onAction ? { onAction } : {})} />
        )}
        {activeTab === "settings" && visibleTabs.some(t => t.id === "settings") && (
          <SalesSettings />
        )}
      </div>
    </div>
  );
}
