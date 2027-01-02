import { useState, useEffect } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { AppSidebar } from "@/components/AppSidebar";

// Sales Components
import { SalesHub } from "@/components/sales/SalesHub";
import { SalesDashboard } from "@/components/sales/SalesDashboard";
import { SalesPipeline } from "@/components/sales/SalesPipeline";
import { SalesLeads } from "@/components/sales/SalesLeads";
import { SalesTasks } from "@/components/sales/SalesTasks";
import { SalesAnalytics } from "@/components/sales/SalesAnalytics";
import { SalesTeamPerformance } from "@/components/sales/SalesTeamPerformance";
import { SalesReports } from "@/components/sales/SalesReports";
import { SalesSettings } from "@/components/sales/SalesSettings";
import { PayrollDashboard } from "@/components/payroll/PayrollDashboard";
import { SalaryStructure } from "@/components/payroll/SalaryStructure";
import { PayrollSettings } from "@/components/payroll/PayrollSettings";
import { PayrollProcessing } from "@/components/payroll/PayrollProcessing";
import { BonusDeductions } from "@/components/payroll/BonusDeductions";
import { Payslips } from "@/components/payroll/Payslips";
import { QuickActionModals } from "@/components/sales/QuickActionModals";
import { SalesProvider } from "@/components/sales/SalesContext";
import { Dashboard } from "@/components/dashboard/Dashboard";
import { EmployeeList } from "@/components/employees/EmployeeList";
import { DepositTracking } from "@/components/employees/DepositTracking";
import { OrgStructure } from "@/components/employees/OrgStructure";
import { DepartmentDesignationManager } from "@/components/employees/DepartmentDesignationManager";
import { AttendanceList } from "@/components/employees/AttendanceList";
import { LeaveRequests } from "@/components/employees/LeaveRequests";
import { Overtime } from "@/components/overtime/Overtime";
import { toast } from "@/lib/toast";
import { DepartmentProvider } from "@/components/employees/DepartmentContext";
import { EmployeeProvider } from "@/components/employees/EmployeeContext";
import { SettingsProvider } from "@/components/payroll/SettingsContext";
import { Interviews } from "@/components/recruitment/Interviews";
import { Hirings } from "@/components/recruitment/Hirings";
import { Schedule } from "@/components/schedule/Schedule";
import { WorkLogs } from "@/components/work/WorkLogs";
import { Tasks } from "@/components/work/Tasks";
import { Chat } from "@/components/work/Chat";
import { Research } from "@/components/work/Research";
import { Projects } from "@/components/work/Projects";
import { ClientReviewPortal } from "@/components/work/ClientReviewPortal";
import { ModuleErrorBoundary } from "@/components/common/ModuleErrorBoundary";
import { CommandPalette } from "@/components/common/CommandPalette";
import { Penalties } from "@/components/employees/Penalties";
import { Remarks } from "@/components/employees/Remarks";
import { ActivityLogs } from "@/components/admin/ActivityLogs";
import { ActivityTracker } from "@/components/admin/ActivityTracker";
import { Restrictions } from "@/components/admin/Restrictions";
import { AdminSettings } from "@/components/admin/AdminSettings";
import { AccessControl } from "@/components/admin/AccessControl";
import { RecycleBin } from "@/components/admin/RecycleBin";
import { ElectionsHub } from "@/components/admin/ElectionsHub";
import { Elections } from "@/components/admin/Elections";
import { Recognitions } from "@/components/admin/Recognitions";
import { TeamLeaderOfWeek } from "@/components/admin/TeamLeaderOfWeek";
import SeatingArrangementPage from "@/components/workspace/Seating";
import ResourceManagementPage from "@/components/workspace/Resource";
import { Gallery } from "@/components/workspace/Gallery";
import { Documents } from "@/components/documents/Documents";
import { DocumentGenerator } from "@/components/documents/DocumentGenerator";
import { DailyProgress } from "@/components/approvals/DailyProgress";
import { ApprovalHistory } from "@/components/approvals/ApprovalHistory";
import { AllInvoices } from "@/components/invoice/AllInvoices";
import { CreateInvoice } from "@/components/invoice/CreateInvoice";
import { AllQuotations } from "@/components/invoice/AllQuotations";
import { InvoiceLedger } from "@/components/invoice/InvoiceLedger";
import { InvoiceApprovals } from "@/components/approvals/InvoiceApprovals";
import { Transactions } from "@/components/finance/Transactions";
import { FinancialPlan } from "@/components/finance/FinancialPlan";
import { FinancialSummary } from "@/components/finance/FinancialSummary";
import { OtherTransactions } from "@/components/finance/OtherTransactions";
import { FinanceReport } from "@/components/finance/FinanceReport";
import { FinanceOtpGate } from "@/components/finance/FinanceOtpGate";
import { lockFinance } from "@/components/finance/financeUnlock";
import { FinanceOtpDialog } from "@/components/admin/settings/FinanceOtpDialog";
import { UserProfile } from "@/components/profile/UserProfile";
import { SocialHub } from "@/components/social/SocialHub";
import { GlobalModalProvider } from "@/components/GlobalModalContext";
import { GlobalModalManager } from "@/components/GlobalModalManager";
import { useAuth } from "@/components/auth/AuthContext";
import { LoginPage } from "@/components/auth/LoginPage";
import { hasModulePermission } from "@/lib/permissions";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "HRMS" },
      {
        name: "description",
        content:
          "A grouped, searchable and collapsible sidebar for an HR, payroll and work management platform.",
      },
      { property: "og:title", content: "HR Suite — Optimized Sidebar Navigation" },
      {
        property: "og:description",
        content:
          "Grouped sections, quick search, pinned shortcuts and badge counts for a 40+ item admin menu.",
      },
    ],
  }),
  component: Index,
});

const improvements = [
  ["Grouped sections", "40+ flat items are now split into Overview, People, Time, Finance, Work, Workplace and Admin."],
  ["Menu search", "Type to filter items and sub-items instantly — the fastest path in a deep menu."],
  ["Pinned shortcuts", "Hover any item to pin it to the top; each user keeps their own 3–5 daily screens."],
  ["Icon-collapse mode", "Shrinks to a 68px icon rail instead of disappearing, so the content area gets more room."],
  ["Single-column accordions", "Sub-items sit on a guide rail with a clear active pill — no more losing your place."],
  ["Live badges", "Counts on Leave Requests, Interviews, Tasks and Chat surface work without opening pages."],
];

const suggestions = [
  ["Command palette (⌘K)", "Jump to any screen or record, plus quick actions like 'Create Invoice'."],
  ["Recently visited", "Auto-list the last 5 screens under Pinned — zero setup for the user."],
  ["Role-based menus", "Hide Finance/Restrictions from non-admins; a shorter menu is a faster menu."],
  ["Notifications inbox", "One bell for approvals, penalties and remarks instead of hunting per module."],
  ["Approvals hub", "Merge Leave Requests, Penalty and Invoice approvals into one queue."],
  ["Reports & Analytics", "Attendance, payroll cost and hiring funnel in one place — currently missing."],
  ["Global 'Create' button", "Invoice, task, employee, leave — the top 4 create actions in one menu."],
  ["Mobile drawer", "Off-canvas sidebar with a bottom bar for the 4 most used screens."],
];

export function Index() {
  // Public client review portal gate: NEVER redirect to login, NEVER show sidebar, NEVER replace URL
  if (typeof window !== 'undefined') {
    const p = window.location.pathname;
    const s = window.location.search;
    if (p.startsWith('/client-review') || p.startsWith('/review') || s.includes('review=1') || s.includes('portal=client')) {
      return <ClientReviewPortal />;
    }
  }

  const { user, token, isAuthenticated, isLoading: isAuthLoading } = useAuth();
  const [isClient, setIsClient] = useState(false);
  const [active, setActiveState] = useState(() => {
    if (typeof window !== 'undefined') {
      const path = window.location.pathname;
      if (path && path !== "/" && path !== "/login") {
        return path + (window.location.search || "");
      }
      return localStorage.getItem("activeSidebarTab") || "/dashboard";
    }
    return "/dashboard";
  });

  const stripNewParam = (url: string) => {
    const cleaned = url.replace(/([?&])new=1(&|$)/g, (_, sep, tail) => (tail ? sep : "")).replace(/[?&]$/, "");
    return cleaned || "/dashboard";
  };

  useEffect(() => {
    setIsClient(true);
    if (typeof window !== 'undefined') {
      const search = window.location.search || "";
      const pathname = window.location.pathname || "/";
      const sp = new URLSearchParams(search);
      if (sp.get("open_cc") === "1") {
        const pid = sp.get("project_id");
        const cid = sp.get("cc_item_id");
        const mo = sp.get("month");
        if (pid) localStorage.setItem("hrms_selected_project_id", pid);
        if (cid) localStorage.setItem("hrms_cc_highlight_id", cid);
        if (mo) localStorage.setItem("hrms_cc_target_month", mo);
        localStorage.setItem("activeSidebarTab", "/work/projects");
        setActiveState("/work/projects");
        window.dispatchEvent(new CustomEvent("navigate_tab", { detail: "/work/projects" }));
        try {
          window.history.replaceState({}, '', '/');
        } catch {}
        return;
      }
      // If credentials were leaked in query string, clean them out immediately
      if (search.includes("email=") || search.includes("password=")) {
        try {
          window.history.replaceState({}, '', pathname);
        } catch {}
      } else if (
        pathname !== "/" && 
        pathname !== "/login" && 
        !pathname.startsWith("/client-review") && 
        !pathname.startsWith("/review")
      ) {
        try {
          // Address bar is reset to '/', so remember this page for the next refresh (without ?new=1)
          localStorage.setItem("activeSidebarTab", stripNewParam(pathname + search));
          window.history.replaceState({}, '', '/');
        } catch {}
      }
    }
  }, []);

  const setActive = (val: string) => {
    setActiveState(val);
    if (typeof window !== 'undefined') {
      const persisted = stripNewParam(val);
      localStorage.setItem("activeSidebarTab", persisted);
      try {
        window.history.replaceState({}, '', persisted);
      } catch (e) {}
    }
  };

  useEffect(() => {
    const handleNavigateTab = (e: any) => {
      if (e.detail) {
        setActive(e.detail);
      }
    };
    window.addEventListener("navigate_tab", handleNavigateTab);
    return () => window.removeEventListener("navigate_tab", handleNavigateTab);
  }, []);

  // Listen for Service Worker push notification clicks and redirect accordingly
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;

    const handleServiceWorkerMessage = (event: MessageEvent) => {
      const data = event.data;
      if (!data) return;

      if (data.type === "NOTIFICATION_CLICK") {
        const rawUrl = data.url || data.data?.url;
        if (rawUrl) {
          try {
            const urlObj = new URL(rawUrl, window.location.origin);
            const targetPath = urlObj.pathname + urlObj.search;
            if (targetPath && targetPath !== "/") {
              setActive(targetPath);
              window.dispatchEvent(new CustomEvent("navigate_tab", { detail: targetPath }));
            } else if (data.data?.channel_id) {
              const chatPath = `/chat?channel=${data.data.channel_id}`;
              setActive(chatPath);
              window.dispatchEvent(new CustomEvent("navigate_tab", { detail: chatPath }));
            }
          } catch {
            setActive(rawUrl);
            window.dispatchEvent(new CustomEvent("navigate_tab", { detail: rawUrl }));
          }
        } else if (data.data?.channel_id) {
          const chatPath = `/chat?channel=${data.data.channel_id}`;
          setActive(chatPath);
          window.dispatchEvent(new CustomEvent("navigate_tab", { detail: chatPath }));
        }
      } else if (data.type === "OPEN_MEETING_SUMMON") {
        window.dispatchEvent(new CustomEvent("open_meeting_summon", { detail: data.summonData }));
      }
    };

    navigator.serviceWorker.addEventListener("message", handleServiceWorkerMessage);
    return () => {
      navigator.serviceWorker.removeEventListener("message", handleServiceWorkerMessage);
    };
  }, []);

  // Permission guard: automatically redirect to /dashboard if current tab is not accessible by this role
  useEffect(() => {
    if (
      user &&
      active !== "/dashboard" &&
      active !== "/recruitment/hirings" &&
      active !== "/hirings" &&
      active !== "/recruitment/interviews" &&
      active !== "/recruitment" &&
      !hasModulePermission(user, active.split("?")[0], "read")
    ) {
      setActive("/dashboard");
    }
  }, [user, active]);

  // Leaving the Finance section locks it again; moving between Finance pages does not
  useEffect(() => {
    if (!active.split("?")[0]?.startsWith("/finance/")) lockFinance();
  }, [active]);

  const [activeAction, setActiveAction] = useState<string | null>(null);

  const handleQuickAction = (label: string) => {
    if (label === "Export Excel" || label === "Export PDF") {
      const type = label.split(" ")[1];
      toast.loading(`Exporting data to ${type}...`, { duration: 1500 });
      setTimeout(() => toast.success(`${type} export complete!`, { description: "Your file has been downloaded." }), 1500);
    } else {
      setActiveAction(label);
    }
  };

  // 1. If still running SSR or validating existing session token on the client (and no cached user), show clean loader
  if (!isClient || (token && isAuthLoading && !user)) {
    return (
      <div className="h-dvh w-screen flex items-center justify-center bg-background">
        <div className="w-8 h-8 rounded-full border-4 border-primary border-r-transparent animate-spin" />
      </div>
    );
  }

  // 2. If session is not authenticated and no token exists, show LoginPage
  if (!isAuthenticated && !token) {
    return <LoginPage />;
  }

  // 3. If session could not be authenticated after validation, show LoginPage
  if (!isAuthenticated) {
    return <LoginPage />;
  }

  const basePath = active.split('?')[0] || "/";
  const isNew = active.includes('?new=1');

  return (
    <GlobalModalProvider>
      <SettingsProvider>
        <DepartmentProvider>
          <EmployeeProvider>
            <SalesProvider>
              <div className="flex h-dvh overflow-hidden bg-gradient-to-br from-background via-background to-primary/5">
                <AppSidebar active={active} setActive={setActive} />
                <CommandPalette onNavigate={setActive} onQuickAction={handleQuickAction} />
                <GlobalModalManager />
                <main className="min-w-0 flex-1 overflow-x-hidden overflow-y-auto px-3.5 sm:px-6 md:px-8 lg:px-10 pb-24 pt-[4.25rem] md:pb-8 md:pt-8">
                  <div className="mx-auto w-full max-w-[1600px] min-[1920px]:max-w-[1800px]">
                  {/* Main Dashboard */}
                  {basePath === "/dashboard" && <Dashboard setActive={setActive} onAction={handleQuickAction} />}

                  {/* Render the unified sales hub */}
                  {(basePath === "/work/sales" || basePath === "/work/sales/dashboard") && (
                    <SalesHub initialTab="dashboard" setActive={setActive} onAction={handleQuickAction} isNew={isNew} />
                  )}
                  {basePath === "/work/sales/pipeline" && (
                    <SalesHub initialTab="pipeline" setActive={setActive} onAction={handleQuickAction} isNew={isNew} />
                  )}
                  {basePath === "/work/sales/leads" && (
                    <SalesHub initialTab="leads" setActive={setActive} onAction={handleQuickAction} isNew={isNew} />
                  )}
                  {basePath === "/work/sales/tasks" && (
                    <SalesHub initialTab="tasks" setActive={setActive} onAction={handleQuickAction} isNew={isNew} />
                  )}
                  {basePath === "/work/sales/analytics" && (
                    <SalesHub initialTab="analytics" setActive={setActive} onAction={handleQuickAction} isNew={isNew} />
                  )}
                  {basePath === "/work/sales/team" && (
                    <SalesHub initialTab="team" setActive={setActive} onAction={handleQuickAction} isNew={isNew} />
                  )}
                  {basePath === "/work/sales/reports" && (
                    <SalesHub initialTab="reports" setActive={setActive} onAction={handleQuickAction} isNew={isNew} />
                  )}
                  {basePath === "/work/sales/settings" && (
                    <SalesHub initialTab="settings" setActive={setActive} onAction={handleQuickAction} isNew={isNew} />
                  )}

                  {/* Render Payroll pages */}
                  {basePath === "/payroll/dashboard" && <PayrollDashboard />}
                  {basePath === "/payroll/structure" && <SalaryStructure />}
                  {basePath === "/payroll/settings" && <PayrollSettings />}
                  {basePath === "/payroll/processing" && <PayrollProcessing />}
                  {basePath === "/payroll/bonuses" && <BonusDeductions />}
                  {basePath === "/payroll/payslips" && <Payslips />}
                  {basePath === "/employees/overtime" && <Overtime />}

                  {/* Render Employee pages */}
                  {(basePath === "/employees" || basePath === "/employees/list") && <EmployeeList isNew={isNew} />}
                  {basePath === "/employees/deposits" && <DepositTracking />}
                  {basePath === "/employees/org" && <OrgStructure />}
                  {(basePath === "/employees/departments-setup" || basePath === "/employees/sub-departments" || basePath === "/employees/designations" || basePath === "/employees/departments") && <DepartmentDesignationManager />}
                  {(basePath === "/employees/attendance" || basePath === "/attendance") && <AttendanceList />}
                  {(basePath === "/employees/leave-requests" || basePath === "/leave" || basePath === "/approvals/leave-requests") && <LeaveRequests isNew={isNew} />}
                  {(basePath === "/employees/documents" || basePath === "/documents") && (
                    <ModuleErrorBoundary moduleName="Documents">
                      <Documents setActive={setActive} />
                    </ModuleErrorBoundary>
                  )}
                  {(basePath === "/employees/documents/generate" || basePath === "/documents/generate") && (
                    <ModuleErrorBoundary moduleName="Document Generator">
                      <DocumentGenerator onBack={() => setActive("/employees/documents")} activeTabPath={active} />
                    </ModuleErrorBoundary>
                  )}
                  {(basePath === "/penalty" || basePath === "/approvals/penalties" || basePath === "/employees/penalties") && <Penalties />}
                  {(basePath === "/approvals/daily-progress" || basePath === "/daily-progress") && <DailyProgress />}
                  {basePath === "/approvals/history" && <ApprovalHistory />}
                  {basePath === "/approvals/invoices" && <InvoiceApprovals />}
                  {basePath === "/remarks" && <Remarks />}

                  {/* Finance */}
                  {basePath.startsWith("/finance/") && (
                    <FinanceOtpGate>
                      {basePath === "/finance/transactions" && <Transactions />}
                      {basePath === "/finance/plan" && <FinancialPlan />}
                      {basePath === "/finance/summary" && <FinancialSummary />}
                      {basePath === "/finance/clients" && <OtherTransactions />}
                      {basePath === "/finance/report" && <FinanceReport />}
                    </FinanceOtpGate>
                  )}
                  {/* Invoices (5 Sub-Departments) */}
                  {(basePath === "/invoice" || basePath === "/invoice/all") && <AllInvoices setActive={setActive} />}
                  {basePath === "/invoice/ledger" && <InvoiceLedger />}
                  {basePath === "/invoice/create" && <CreateInvoice onBack={() => setActive("/invoice/all")} activeTabPath={active} />}
                  {(basePath === "/invoice/proforma" ||
                    basePath === "/invoice/quotation" ||
                    basePath === "/quotation" ||
                    basePath === "/quotations") && (
                    <AllQuotations setActive={setActive} activeTabPath={active} />
                  )}

                  {/* Reports & Analysis sub-department — REMOVED per Audio PDF */}

                  {/* Recruitment */}
                  {(basePath === "/recruitment" || basePath === "/recruitment/interviews") && <Interviews setActive={setActive} />}
                  {(basePath === "/recruitment/hirings" || basePath === "/hirings") && <Hirings setActive={setActive} />}

                  {/* Schedule */}
                  {basePath === "/schedule" && <Schedule isNew={isNew} />}

                  {/* Work */}
                  {basePath === "/work/logs" && <WorkLogs />}
                  {basePath === "/work/projects" && (
                    <ModuleErrorBoundary moduleName="Clients & Projects">
                      <Projects isNew={isNew} />
                    </ModuleErrorBoundary>
                  )}
                  {basePath === "/tasks" && <Tasks setActive={setActive} isNew={isNew} />}
                  {basePath === "/chat" && <Chat activeTabPath={active} />}
                  {basePath === "/work/research" && <Research />}

                  {/* Workspace */}
                  {basePath === "/workspace/seating" && <SeatingArrangementPage />}
                  {basePath === "/workspace/resource" && <ResourceManagementPage />}
                  {basePath === "/workspace/gallery" && <Gallery />}


                  {/* Admin (Command Center REMOVED per Audio PDF) */}
                  {basePath === "/activity-logs" && <ActivityLogs />}
                  {basePath === "/activity-tracker" && <ActivityTracker />}
                  {basePath === "/restrictions" && <Restrictions />}
                  {basePath === "/settings" && (
                    <ModuleErrorBoundary moduleName="Admin Settings">
                      <AdminSettings />
                    </ModuleErrorBoundary>
                  )}
                  {basePath === "/access-control" && <AccessControl />}
                  {basePath === "/recycle-bin" && <RecycleBin />}
                  {basePath === "/elections" && <ElectionsHub initialTab="elections" />}
                  {basePath === "/recognitions" && <ElectionsHub initialTab="recognitions" />}
                  {basePath === "/team-leader-of-the-week" && <ElectionsHub initialTab="leader" />}

                  {/* User Profile */}
                  {basePath === "/profile" && <UserProfile />}

                  {/* Social Automation Hub */}
                  {basePath.startsWith("/social") && hasModulePermission(user, "/social", "read") && (
                    <ModuleErrorBoundary moduleName="Social Automation">
                      <SocialHub initialPath={active} setActive={setActive} />
                    </ModuleErrorBoundary>
                  )}

                  {/* Fallback original content for all other items */}
                  {basePath !== "/dashboard" && basePath !== "/profile" && basePath !== "/access-control" && basePath !== "/schedule" && basePath !== "/work/logs" && basePath !== "/work/projects" && basePath !== "/tasks" && basePath !== "/chat" && basePath !== "/work/research" && basePath !== "/penalty" && basePath !== "/approvals/penalties" && basePath !== "/remarks" && basePath !== "/activity-logs" && basePath !== "/activity-tracker" && basePath !== "/restrictions" && basePath !== "/settings" && basePath !== "/recycle-bin" && basePath !== "/elections" && basePath !== "/recognitions" && basePath !== "/team-leader-of-the-week" && !basePath.startsWith("/ceo-dashboard") && !basePath.startsWith("/work/sales") && !basePath.startsWith("/payroll") && !basePath.startsWith("/employees") && !basePath.startsWith("/recruitment") && !basePath.startsWith("/workspace") && !basePath.startsWith("/approvals") && !basePath.startsWith("/invoice") && !basePath.startsWith("/reports") && !basePath.startsWith("/finance") && !basePath.startsWith("/social") && (
                    <>
                      <header className="mb-8 max-w-3xl">
                        <p className="text-xs font-bold uppercase tracking-widest text-muted-foreground">
                          Navigation review
                        </p>
                        <h1 className="mt-2 text-3xl font-black tracking-tight sm:text-4xl">
                          Your sidebar, reorganized
                        </h1>
                        <p className="mt-3 text-muted-foreground">
                          Same menu items from your screenshots — regrouped, searchable and collapsible. Click
                          around the sidebar to try it.
                        </p>
                      </header>

                      <section className="mb-10">
                        <h2 className="mb-4 text-lg font-bold">What changed</h2>
                        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                          {improvements.map(([title, body]) => (
                            <div key={title} className="rounded-xl border border-border bg-card p-4">
                              <p className="font-semibold">{title}</p>
                              <p className="mt-1 text-sm text-muted-foreground">{body}</p>
                            </div>
                          ))}
                        </div>
                      </section>

                      <section className="max-w-5xl">
                        <h2 className="mb-4 text-lg font-bold">Worth adding next</h2>
                        <ul className="grid gap-3 sm:grid-cols-2">
                          {suggestions.map(([title, body]) => (
                            <li key={title} className="rounded-xl border border-dashed border-border p-4">
                              <p className="font-semibold">{title}</p>
                              <p className="mt-1 text-sm text-muted-foreground">{body}</p>
                            </li>
                          ))}
                        </ul>
                      </section>
                    </>
                  )}
                  </div>
                </main>
                <QuickActionModals activeAction={activeAction} onClose={() => setActiveAction(null)} />
                <FinanceOtpDialog />
              </div>
            </SalesProvider>
          </EmployeeProvider>
        </DepartmentProvider>
      </SettingsProvider>
    </GlobalModalProvider>
  );
}
