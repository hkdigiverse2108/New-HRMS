import React, { Fragment, useMemo, useState, useEffect } from "react";
import { usePersistentState } from "@/hooks/usePersistentState";
import { TrendingUp, Target, Plus, Search, MoreHorizontal, Phone, Mail, Clock, Flame, X, Upload, Download, Users, ChevronDown, ChevronRight, Trash2, RefreshCw, MessageSquare, Tag, Globe } from "lucide-react";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { formatCurrency, type Lead } from "./sales-data";
import { useSales } from "./SalesContext";
import { useEmployeesContext } from "@/components/employees/EmployeeContext";
import { useAuth } from "@/components/auth/AuthContext";
import { api } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent } from "@/components/ui/sheet";

import { FollowUpDialog } from "./FollowUpDialog";
import { ConvertToClientModal } from "./ConvertToClientModal";
import { StatusChangeModal } from "./StatusChangeModal";
import { BulkAssignModal } from "./BulkAssignModal";
import { BulkImportModal } from "./BulkImportModal";

const DEFAULT_CATEGORIES = [
  "Jewellery",
  "Restaurants",
  "Real Estate",
  "Doctors",
  "Education",
  "Hospital",
  "Manufacturing",
  "Textile",
  "Finance",
  "Automobile",
  "Travel",
  "IT Company",
  "Salon",
  "Gym",
  "Construction",
  "Others",
];

const DEFAULT_SOURCES = [
  "Meta Ads",
  "Google Ads",
  "Instagram",
  "Facebook",
  "WhatsApp",
  "Website",
  "Direct Call",
  "JustDial",
  "Reference",
  "Cold Calling",
  "Cold Outreach",
  "LinkedIn",
  "Walk-in",
  "Exhibition",
  "BNI",
  "PBN",
  "Organic",
  "Others",
];

const STAGE_COLORS: Record<string, string> = {
  Lead: "bg-blue-100 text-blue-700 border-blue-200",
  "New Lead": "bg-blue-100 text-blue-700 border-blue-200",
  Contacted: "bg-purple-100 text-purple-700 border-purple-200",
  Meeting: "bg-cyan-100 text-cyan-700 border-cyan-200",
  Demo: "bg-sky-100 text-sky-700 border-sky-200",
  "Proposal Sent": "bg-amber-100 text-amber-700 border-amber-200",
  Proposal: "bg-amber-100 text-amber-700 border-amber-200",
  Negotiation: "bg-orange-100 text-orange-700 border-orange-200",
  "On Hold": "bg-slate-100 text-slate-700 border-slate-300",
  "Client Won": "bg-emerald-100 text-emerald-700 border-emerald-300",
  Won: "bg-emerald-100 text-emerald-700 border-emerald-300",
  "Client Lost": "bg-rose-100 text-rose-700 border-rose-300",
  Lost: "bg-rose-100 text-rose-700 border-rose-300",
};

export function SalesLeads({
  onAction,
  isNew,
  focusedLeadId,
  onClearFocusedLead,
}: {
  onAction?: (action: string) => void;
  isNew?: boolean;
  focusedLeadId?: string | null;
  onClearFocusedLead?: () => void;
}) {
  const { user } = useAuth();
  const {
    leads,
    targets,
    fetchLeads,
    fetchTargets,
    addLead,
    updateLead,
    deleteLead,
    bulkDeleteLeads,
    stages,
    salesSettings,
    addFollowUp,
  } = useSales();
  const { employees } = useEmployeesContext();

  const currentUserName =
    user?.name ||
    `${user?.firstName || user?.first_name || ""} ${user?.lastName || user?.last_name || ""}`.trim() ||
    "Sales Rep";

  // Tab & Filters
  const [activeTab, setActiveTab] = usePersistentState<string>("salesLeads.tab", "active");
  const [searchTerm, setSearchTerm] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [subCategoryFilter, setSubCategoryFilter] = useState("all");
  const [sourceFilter, setSourceFilter] = useState("all");
  const [subSourceFilter, setSubSourceFilter] = useState("all");
  const [dateFilter, setDateFilter] = useState<"all" | "today" | "this_month" | "last_month">("all");
  const [employeeFilter, setEmployeeFilter] = useState("all");

  // Selection for bulk actions
  const [selectedLeads, setSelectedLeads] = useState<string[]>([]);
  const [isBulkAssignOpen, setIsBulkAssignOpen] = useState(false);
  const [isBulkImportOpen, setIsBulkImportOpen] = useState(false);

  // Modals for conversion & status change
  const [convertingLead, setConvertingLead] = useState<Lead | null>(null);
  const [statusChangeLeadId, setStatusChangeLeadId] = useState<string | null>(null);
  const [statusChangeNewStatus, setStatusChangeNewStatus] = useState<string>("");

  // Drawer for lead details
  const [selectedLeadDrawer, setSelectedLeadDrawer] = useState<Lead | null>(null);

  // Shared Follow-up Dialog state
  const [selectedFollowUpLead, setSelectedFollowUpLead] = useState<Lead | null>(null);

  useEffect(() => {
    if (!focusedLeadId || leads.length === 0) return;
    const target = leads.find((l: any) => String(l.id || l._id) === String(focusedLeadId));
    if (target) {
      const st = String((target as any).stage || (target as any).status || "").toLowerCase();
      if (st.includes("won")) setActiveTab("won");
      else if (st.includes("lost")) setActiveTab("lost");
      else setActiveTab("active");
      setSearchTerm((target as any).company || (target as any).contact || "");
      setSelectedLeadDrawer(target);
      onClearFocusedLead?.();
    }
  }, [focusedLeadId, leads]);

  // Pagination states
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(30);

  // Reset pagination when active tab or filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [activeTab, searchTerm, categoryFilter, subCategoryFilter, sourceFilter, subSourceFilter, dateFilter, employeeFilter]);

  useEffect(() => {
    setSubCategoryFilter("all");
  }, [categoryFilter]);

  useEffect(() => {
    setSubSourceFilter("all");
  }, [sourceFilter]);

  // Quick Add Form with Sticky Dropdowns (Persisted in localStorage)
  const [quickAddName, setQuickAddName] = useState("");
  const [quickAddPhone, setQuickAddPhone] = useState("");
  const [quickAddCategory, setQuickAddCategory] = useState<string>(() => {
    return (typeof window !== "undefined" && localStorage.getItem("hrms_sticky_quickadd_category")) || "Jewellery";
  });
  const [quickAddSource, setQuickAddSource] = useState<string>(() => {
    return (typeof window !== "undefined" && localStorage.getItem("hrms_sticky_quickadd_source")) || "Direct Call";
  });
  const [quickAddSubCategory, setQuickAddSubCategory] = useState<string>("");
  const [quickAddSubSource, setQuickAddSubSource] = useState<string>("");
  const [isQuickAdding, setIsQuickAdding] = useState(false);
  const phoneInputRef = React.useRef<HTMLInputElement>(null);

  // Persist sticky selections
  useEffect(() => {
    if (typeof window !== "undefined") {
      localStorage.setItem("hrms_sticky_quickadd_category", quickAddCategory);
    }
  }, [quickAddCategory]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      localStorage.setItem("hrms_sticky_quickadd_source", quickAddSource);
    }
  }, [quickAddSource]);

  // Inline editing state
  const [inlineEditing, setInlineEditing] = useState<{ id: string; field: string } | null>(null);
  const [collapsedCategories, setCollapsedCategories] = useState<Record<string, boolean>>({});

  // Target Form
  const [targetForm, setTargetForm] = useState({
    employeeId: "",
    memberIds: [] as string[],
    type: "Monthly",
    month: "October",
    year: new Date().getFullYear(),
    startDate: new Date().toISOString().split("T")[0],
    endDate: new Date(Date.now() + 14 * 86400000).toISOString().split("T")[0],
    targetAmount: 100000,
    category: "Overall",
    subCategory: "",
    source: "Overall",
    subSource: "",
  });
  const [isTargetSubmitting, setIsTargetSubmitting] = useState(false);

  useEffect(() => {
    if (isNew) {
      onAction?.("Add Lead");
    }
  }, [isNew, onAction]);

  // Dynamic pipeline stages synced from settings (Audio 7 [39:46-41:09])
  const availableStages = useMemo(() => {
    const list = Array.isArray(stages) && stages.length > 0
      ? [...stages]
      : ["Stage 0", "Lead", "Contacted", "Proposal Sent", "On Hold", "Client Won", "Client Lost"];
    if (!list.some((s) => s.toLowerCase().includes("won"))) {
      list.push("Client Won");
    }
    if (!list.some((s) => s.toLowerCase().includes("lost"))) {
      list.push("Client Lost");
    }
    if (!list.some((s) => s.toLowerCase().includes("hold"))) {
      list.push("On Hold");
    }
    return Array.from(new Set(list));
  }, [stages]);

  // Dynamic lead sources + categories synced from settings (Audio 7 & 8) - settings is source of truth
  const availableSources = useMemo(() => {
    const fromSettings = salesSettings?.sources || [];
    if (fromSettings.length > 0) return fromSettings;
    return DEFAULT_SOURCES;
  }, [salesSettings]);
  const availableCategories = useMemo(() => {
    const fromSettings = (salesSettings?.categories || []).map((c: any) => c.name).filter(Boolean);
    if (fromSettings.length > 0) return fromSettings;
    return DEFAULT_CATEGORIES;
  }, [salesSettings]);

  const availableFilterSubCategories = useMemo(() => {
    if (categoryFilter === "all") return [];
    return (salesSettings?.categories || []).find((c: any) => c.name === categoryFilter)?.subCategories || [];
  }, [salesSettings, categoryFilter]);

  const availableFilterSubSources = useMemo(() => {
    if (sourceFilter === "all") return [];
    return salesSettings?.source_sub_map?.[sourceFilter] || [];
  }, [salesSettings, sourceFilter]);

  const quickAddSubCategories = useMemo(() => {
    return (salesSettings?.categories || []).find((c: any) => c.name === quickAddCategory)?.subCategories || [];
  }, [salesSettings, quickAddCategory]);

  const quickAddSubSources = useMemo(() => {
    return salesSettings?.source_sub_map?.[quickAddSource] || [];
  }, [salesSettings, quickAddSource]);

  const categoryPerformanceList = useMemo(() => {
    const isWon = (l: any) => {
      const st = String(l.status || l.stage || "").toLowerCase();
      return st === "client won" || st === "won" || st === "5" || st.includes("won");
    };
    const getRev = (l: any) =>
      Number(l.netAmount || l.net_amount || l.dealValue || l.deal_value || l.budget || l.expectedIncome) || 0;
    const catMap = new Map<string, { name: string; target: number; totalLeads: number; wonDeals: number; revenue: number }>();
    (salesSettings?.categories || []).forEach((c: any) => {
      if (c?.name) {
        catMap.set(c.name, { name: c.name, target: Number(c.target) || 0, totalLeads: 0, wonDeals: 0, revenue: 0 });
      }
    });
    leads.forEach((l: any) => {
      const name = l.category || "Others";
      const entry = catMap.get(name) || { name, target: 0, totalLeads: 0, wonDeals: 0, revenue: 0 };
      entry.totalLeads += 1;
      if (isWon(l)) {
        entry.wonDeals += 1;
        entry.revenue += getRev(l);
      }
      catMap.set(name, entry);
    });
    return Array.from(catMap.values()).map((c) => ({
      ...c,
      achievementPct: c.target > 0 ? Math.round((c.revenue / c.target) * 100) : null,
      conversionPct: c.totalLeads > 0 ? Math.round((c.wonDeals / c.totalLeads) * 100) : 0,
    }));
  }, [salesSettings, leads]);

  const sourcePerformanceList = useMemo(() => {
    const isWon = (l: any) => {
      const st = String(l.status || l.stage || "").toLowerCase();
      return st === "client won" || st === "won" || st === "5" || st.includes("won");
    };
    const isLost = (l: any) => {
      const st = String(l.status || l.stage || "").toLowerCase();
      return st === "client lost" || st === "lost" || st === "6" || st.includes("lost");
    };
    const getRev = (l: any) =>
      Number(l.netAmount || l.net_amount || l.dealValue || l.deal_value || l.budget || l.expectedIncome) || 0;
    const sourceTargetsConfig = salesSettings?.source_targets || {};
    const subMapConfig = salesSettings?.source_sub_map || {};
    const srcMap = new Map<
      string,
      {
        name: string;
        target: number;
        totalLeads: number;
        activeHotLeads: number;
        wonDeals: number;
        revenue: number;
        members: Set<string>;
        subs: Map<string, { name: string; totalLeads: number; wonDeals: number; revenue: number }>;
      }
    >();
    (salesSettings?.sources || []).forEach((s: string) => {
      if (!s) return;
      const subs = new Map<string, { name: string; totalLeads: number; wonDeals: number; revenue: number }>();
      (subMapConfig[s] || []).forEach((ss: string) => {
        if (ss) subs.set(ss, { name: ss, totalLeads: 0, wonDeals: 0, revenue: 0 });
      });
      srcMap.set(s, { name: s, target: Number(sourceTargetsConfig[s]) || 0, totalLeads: 0, activeHotLeads: 0, wonDeals: 0, revenue: 0, members: new Set<string>(), subs });
    });
    leads.forEach((l: any) => {
      const srcName = l.source || "Others";
      const entry = srcMap.get(srcName) || {
        name: srcName,
        target: Number(sourceTargetsConfig[srcName]) || 0,
        totalLeads: 0,
        activeHotLeads: 0,
        wonDeals: 0,
        revenue: 0,
        members: new Set<string>(),
        subs: new Map<string, { name: string; totalLeads: number; wonDeals: number; revenue: number }>(),
      };
      entry.totalLeads += 1;
      const arr = Array.isArray(l.assignedTo) ? l.assignedTo : [l.assignedTo || l.owner];
      arr.forEach((m: any) => {
        const s = String(m || "").trim();
        if (s) entry.members.add(s);
      });
      const won = isWon(l);
      const lost = isLost(l);
      if (won) {
        entry.wonDeals += 1;
        entry.revenue += getRev(l);
      } else if (!lost) {
        entry.activeHotLeads += 1;
      }
      const subName = l.subSource || l.sub_source;
      if (subName) {
        const subEntry = entry.subs.get(subName) || { name: subName, totalLeads: 0, wonDeals: 0, revenue: 0 };
        subEntry.totalLeads += 1;
        if (won) {
          subEntry.wonDeals += 1;
          subEntry.revenue += getRev(l);
        }
        entry.subs.set(subName, subEntry);
      }
      srcMap.set(srcName, entry);
    });
    return Array.from(srcMap.values()).map((s) => ({
      ...s,
      memberCount: s.members.size,
      memberNames: Array.from(s.members),
      conversionPct: s.totalLeads > 0 ? Math.round((s.wonDeals / s.totalLeads) * 100) : 0,
      subList: Array.from(s.subs.values()).map((sub) => ({
        ...sub,
        conversionPct: sub.totalLeads > 0 ? Math.round((sub.wonDeals / sub.totalLeads) * 100) : 0,
      })),
    }));
  }, [salesSettings, leads]);

  useEffect(() => {
    setQuickAddSubCategory((prev) => (quickAddSubCategories.includes(prev) ? prev : ""));
  }, [quickAddCategory, quickAddSubCategories]);

  useEffect(() => {
    setQuickAddSubSource((prev) => (quickAddSubSources.includes(prev) ? prev : ""));
  }, [quickAddSource, quickAddSubSources]);

  // Lead helper filters
  const isOverdueOrDue = (l: Lead) => {
    const today = new Date().toISOString().split("T")[0] || "";
    if (l.status === "On Hold" || l.stage === "On Hold") {
      if (l.holdResumeDate && l.holdResumeDate <= today) return true;
    }
    const nextDate = l.nextFollowUpDate || l.nextFollowUp;
    if (nextDate) {
      const dStr = nextDate.split("T")[0] || "";
      return dStr <= today;
    }
    return false;
  };

  const overdueLeads = useMemo(() => {
    return leads.filter((l) => {
      const status = l.status || l.stage;
      if (status === "Client Won" || status === "Won" || status === "Client Lost" || status === "Lost") return false;
      return isOverdueOrDue(l);
    });
  }, [leads]);

  const activeLeads = useMemo(() => {
    return leads.filter((l) => {
      const status = l.status || l.stage;
      return status !== "Client Won" && status !== "Won" && status !== "Client Lost" && status !== "Lost";
    });
  }, [leads]);

  const hotLeads = useMemo(() => {
    return leads.filter((l) => {
      const status = l.status || l.stage;
      return !!l.isHot && status !== "Client Won" && status !== "Won" && status !== "Client Lost" && status !== "Lost";
    });
  }, [leads]);

  const convertedLeads = useMemo(() => {
    return leads.filter((l) => {
      const status = l.status || l.stage;
      return status === "Client Won" || status === "Won";
    });
  }, [leads]);

  // Overall Stats
  const stats = useMemo(() => {
    const leadAmountVal = (l: any) =>
      Number(l.budget) || parseFloat(String(l.expectedIncome ?? "").replace(/[^0-9.]/g, "")) || 0;
    const activeValue = activeLeads.reduce((sum, l) => sum + leadAmountVal(l), 0);
    const convertedValue = convertedLeads.reduce((sum, l) => sum + leadAmountVal(l), 0);
    const hotValue = hotLeads.reduce((sum, l) => sum + leadAmountVal(l), 0);

    return [
      {
        title: "Active Pipeline",
        value: `₹${(activeValue / 100000).toFixed(1)}L`,
        sub: `${activeLeads.length} Deals`,
        icon: <TrendingUp className="w-5 h-5 text-blue-600" />,
        bg: "bg-blue-50",
      },
      {
        title: "Follow-ups Due",
        value: String(overdueLeads.length),
        sub: "Overdue & Today",
        icon: <Clock className="w-5 h-5 text-rose-600" />,
        bg: "bg-rose-50",
      },
      {
        title: "Hot Leads 🔥",
        value: `₹${(hotValue / 100000).toFixed(1)}L`,
        sub: `${hotLeads.length} Hot Deals`,
        icon: <Flame className="w-5 h-5 text-orange-600 fill-orange-500" />,
        bg: "bg-orange-50",
      },
      {
        title: "Converted Won",
        value: `₹${(convertedValue / 100000).toFixed(1)}L`,
        sub: `${convertedLeads.length} Clients Won`,
        icon: <Target className="w-5 h-5 text-emerald-600" />,
        bg: "bg-emerald-50",
      },
    ];
  }, [activeLeads, convertedLeads, hotLeads, overdueLeads]);

  // Date helpers for filtering
  const todayStr = useMemo(() => {
    const s = new Date().toISOString().split("T");
    return s[0] || "";
  }, []);
  const thisMonthStr = useMemo(() => todayStr.slice(0, 7), [todayStr]);
  const prevMonthStr = useMemo(() => {
    const d = new Date();
    d.setMonth(d.getMonth() - 1);
    const s = d.toISOString().split("T");
    return (s[0] || "").slice(0, 7);
  }, []);

  const todayLeadsCount = useMemo(() => {
    return leads.filter((l) => {
      const lDate = l.date || (l.createdAt ? (l.createdAt.split("T")[0] || "") : "");
      const fDate = l.nextFollowUpDate || l.nextFollowUp;
      const fDateStr = fDate ? (fDate.split("T")[0] || "") : "";
      return lDate === todayStr || fDateStr === todayStr;
    }).length;
  }, [leads, todayStr]);

  // Filter function for table data
  const filterLeads = (data: Lead[]) => {
    let result = data;
    const q = searchTerm.trim().toLowerCase();
    if (q) {
      result = result.filter(
        (l) =>
          (l.company || "").toLowerCase().includes(q) ||
          (l.contact || "").toLowerCase().includes(q) ||
          (l.phone || "").toLowerCase().includes(q) ||
          (l.email || "").toLowerCase().includes(q) ||
          (l.remarks || "").toLowerCase().includes(q)
      );
    }
    if (categoryFilter !== "all") {
      result = result.filter((l) => (l.category || "Others") === categoryFilter);
    }
    if (subCategoryFilter !== "all") {
      result = result.filter((l) => (l.subCategory || (l as any).sub_category || "") === subCategoryFilter);
    }
    if (sourceFilter !== "all") {
      result = result.filter((l) => (l.source || "").toLowerCase() === sourceFilter.toLowerCase());
    }
    if (subSourceFilter !== "all") {
      result = result.filter((l) => (l.subSource || (l as any).sub_source || "").toLowerCase() === subSourceFilter.toLowerCase());
    }
    if (dateFilter === "today") {
      result = result.filter((l) => {
        const lDate = l.date || (l.createdAt ? (l.createdAt.split("T")[0] || "") : "");
        const fDate = l.nextFollowUpDate || l.nextFollowUp;
        const fDateStr = fDate ? (fDate.split("T")[0] || "") : "";
        return lDate === todayStr || fDateStr === todayStr;
      });
    } else if (dateFilter === "this_month") {
      result = result.filter((l) => {
        const lDate = l.date || (l.createdAt ? (l.createdAt.split("T")[0] || "") : "");
        return Boolean(lDate && lDate.startsWith(thisMonthStr));
      });
    } else if (dateFilter === "last_month") {
      result = result.filter((l) => {
        const lDate = l.date || (l.createdAt ? (l.createdAt.split("T")[0] || "") : "");
        return Boolean(lDate && lDate.startsWith(prevMonthStr));
      });
    }
    if (employeeFilter !== "all") {
      result = result.filter((l) => {
        const assigned = Array.isArray(l.assignedTo)
          ? l.assignedTo.join(", ")
          : String(l.assignedTo || l.owner || "");
        return assigned.toLowerCase().includes(employeeFilter.toLowerCase());
      });
    }
    return result;
  };

  // 1-Click Follow-Up Handlers
  const handleQuickCNR = async (lead: Lead) => {
    const leadId = lead.id || lead._id || "";
    const tomorrow = new Date(Date.now() + 24 * 3600000);
    const nextDate = tomorrow.toISOString().split("T")[0] || "";
    const hh = String(tomorrow.getHours()).padStart(2, "0");
    const mm = String(tomorrow.getMinutes()).padStart(2, "0");
    const nextTime = `${hh}:${mm}`;
    const combined = `${nextDate}T${nextTime}:00`;

    const ok = await addFollowUp(
      leadId,
      "CNR (Call Not Received) - 1-Click automated log",
      combined,
      "CNR",
      nextTime
    );
    if (ok) {
      toast.success(`CNR recorded for ${lead.company || lead.contact || lead.phone}. Rescheduled for tomorrow.`);
    }
  };

  const handleQuickCallLater = async (lead: Lead) => {
    const leadId = lead.id || lead._id || "";
    const later = new Date(Date.now() + 2 * 3600000);
    const nextDate = later.toISOString().split("T")[0] || "";
    const hh = String(later.getHours()).padStart(2, "0");
    const mm = String(later.getMinutes()).padStart(2, "0");
    const nextTime = `${hh}:${mm}`;
    const combined = `${nextDate}T${nextTime}:00`;

    const ok = await addFollowUp(
      leadId,
      "Client Busy / Call Later - 1-Click automated log",
      combined,
      "Call Later",
      nextTime
    );
    if (ok) {
      toast.success(`Call Later recorded for ${lead.company || lead.contact || lead.phone}. Rescheduled in 2 hours.`);
    }
  };

  // WhatsApp Handler — wa.me opens desktop app if installed, else web (with clipboard fallback)
  const handleOpenWhatsApp = (phoneStr: string, e: React.MouseEvent) => {
    e.stopPropagation();
    let digits = phoneStr.replace(/[^0-9]/g, "");
    if (!digits) {
      toast.error("Invalid phone number");
      return;
    }
    if (digits.length === 10) {
      digits = `91${digits}`;
    } else if (digits.length === 11 && digits.startsWith("0")) {
      digits = `91${digits.slice(1)}`;
    }
    if (digits.length < 12) {
      toast.error("Enter valid 10-digit mobile number");
      return;
    }

    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(digits).catch(() => { });
    }

    // wa.me triggers the installed WhatsApp desktop app (via protocol handler);
    // falls back to WhatsApp Web automatically when app is not installed.
    window.open(`https://wa.me/${digits}`, "_blank", "noopener,noreferrer");
  };

  // Quick Add Lead Handler (Sticky Category & Source, Auto-focus Phone) — digits only
  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const digitsOnly = quickAddPhone.replace(/[^0-9]/g, "");
    if (!digitsOnly) {
      toast.error("Phone number is required for Quick Add");
      phoneInputRef.current?.focus();
      return;
    }
    if (digitsOnly.length < 10) {
      toast.error("Enter valid 10-digit mobile number");
      phoneInputRef.current?.focus();
      return;
    }

    setIsQuickAdding(true);
    try {
      const companyVal = quickAddName.trim() || `Lead ${digitsOnly.slice(-4)}`;
      const catVal = quickAddCategory === "none_selected" ? "Others" : quickAddCategory;
      const defaultStage: string = (stages && stages[0]) || "New Lead";

      await addLead({
        company: companyVal,
        contact: quickAddName.trim() || companyVal,
        phone: digitsOnly,
        category: catVal,
        subCategory: quickAddSubCategory || undefined,
        source: quickAddSource || "Direct Call",
        subSource: quickAddSubSource || undefined,
        stage: defaultStage,
        status: defaultStage,
        priority: "Medium",
        assignedTo: [currentUserName],
        owner: currentUserName,
        createdByUserName: currentUserName,
        date: new Date().toISOString().split("T")[0] || "",
      });

      toast.success("Lead quickly added!");
      setQuickAddName("");
      setQuickAddPhone("");
      // Keep quickAddCategory and quickAddSource sticky across entries
      setTimeout(() => {
        phoneInputRef.current?.focus();
      }, 50);
    } catch {
      toast.error("Failed to quick add lead");
    } finally {
      setIsQuickAdding(false);
    }
  };

  // Inline update helper
  const handleInlineUpdate = async (id: string, field: string, value: any) => {
    setInlineEditing(null);
    try {
      await updateLead(id, { [field]: value });
      toast.success("Updated");
    } catch {
      toast.error("Failed to update field");
    }
  };

  // Status change handler (Single atomic API update without duplicates)
  const onStatusSelect = async (lead: Lead, val: string) => {
    const leadId = lead.id || lead._id || "";
    const lower = val.toLowerCase();
    if (lower.includes("won")) {
      setConvertingLead(lead);
    } else if (lower.includes("lost") || lower.includes("hold")) {
      setStatusChangeLeadId(leadId);
      setStatusChangeNewStatus(val);
    } else {
      try {
        await updateLead(leadId, { status: val, stage: val });
        toast.success("Updated");
      } catch {
        toast.error("Failed to update status");
      }
    }
  };

  // Export to CSV
  const handleExportCSV = () => {
    const dataToExport = filterLeads(
      activeTab === "overdue"
        ? overdueLeads
        : activeTab === "hot"
          ? hotLeads
          : activeTab === "converted"
            ? convertedLeads
            : activeLeads
    );

    if (dataToExport.length === 0) {
      toast.error("No leads to export");
      return;
    }

    const headers = [
      "Company",
      "Contact",
      "Phone",
      "Email",
      "Category",
      "Source",
      "Stage / Status",
      "Priority",
      "Assigned To",
      "Budget / Expected Income (INR)",
      "Net Won Revenue (INR)",
      "Gross Deal Value (INR)",
      "GST Amount (INR)",
      "Quotation Ref",
      "Next Follow-up Date",
      "Follow-up History",
      "Remarks / Notes",
      "Created Date",
    ];

    const rows = dataToExport.map((l) => {
      // Audio 7 [24:52]: Follow-ups in single cell formatted as numbered items
      const fHistory = (l.followUps || l.follow_ups || [])
        .map((f: any, idx: number) => {
          const dt = f.date || f.createdAt || "";
          const note = (f.note || f.comment || "").replace(/"/g, '""');
          const by = f.performedBy ? ` (by ${f.performedBy})` : "";
          return `${idx + 1}) [${dt}] ${note}${by}`;
        })
        .join(" | ");

      const remarksClean = (l.remarks || l.dealNote || "").replace(/"/g, '""');
      const quoteRef = l.quotation_number ? `${l.quotation_number} - ${l.quotation_title || ""}` : (l.quotation_id || "None");

      return [
        `"${(l.company || "").replace(/"/g, '""')}"`,
        `"${(l.contact || "").replace(/"/g, '""')}"`,
        `"${l.phone || ""}"`,
        `"${l.email || ""}"`,
        `"${l.category || ""}"`,
        `"${l.source || ""}"`,
        `"${l.status || l.stage || ""}"`,
        `"${l.priority || ""}"`,
        `"${Array.isArray(l.assignedTo) ? l.assignedTo.join(", ") : l.assignedTo || l.owner || ""}"`,
        `"${l.expectedIncome || l.budget || 0}"`,
        `"${l.net_amount || (l.deal_value ? l.deal_value : 0)}"`,
        `"${l.deal_value || 0}"`,
        `"${l.gst_amount || 0}"`,
        `"${quoteRef.replace(/"/g, '""')}"`,
        `"${l.nextFollowUpDate || l.nextFollowUp || ""}"`,
        `"${fHistory}"`,
        `"${remarksClean}"`,
        `"${l.date || l.createdAt || ""}"`,
      ];
    });

    const csvContent =
      "data:text/csv;charset=utf-8," +
      [headers.join(","), ...rows.map((e) => e.join(","))].join("\n");

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `sales_leads_${activeTab}_${new Date().toISOString().split("T")[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success(`Exported ${dataToExport.length} leads to CSV`);
  };

  // Target creation handler
  const handleSetTarget = async (e: React.FormEvent) => {
    e.preventDefault();
    const selectedMemberIds = targetForm.memberIds.length > 0
      ? targetForm.memberIds
      : targetForm.employeeId
        ? [targetForm.employeeId]
        : [];
    if (selectedMemberIds.length === 0 && targetForm.source === "Overall") {
      toast.error("Please select at least one salesperson or a specific Lead Source");
      return;
    }

    setIsTargetSubmitting(true);
    try {
      const selectedEmps = employees.filter((em) => selectedMemberIds.includes(em.id));
      const memberNames = selectedEmps.map((em) => em.name || `${em.firstName} ${em.lastName}`.trim()).filter(Boolean);
      const primaryEmpId = selectedMemberIds[0] || `source:${targetForm.source}`;
      const primaryEmpName = memberNames.length > 1
        ? `${memberNames[0]} +${memberNames.length - 1}`
        : memberNames[0] || (targetForm.source !== "Overall" ? `${targetForm.source} Team` : "Sales Executive");

      await api.post("/sales-targets", {
        employeeId: primaryEmpId,
        employeeName: primaryEmpName,
        memberIds: selectedMemberIds,
        memberNames,
        type: targetForm.type,
        month: targetForm.month,
        year: Number(targetForm.year),
        startDate: targetForm.type === "Custom" ? targetForm.startDate : undefined,
        endDate: targetForm.type === "Custom" ? targetForm.endDate : undefined,
        targetAmount: Number(targetForm.targetAmount),
        category: targetForm.category,
        subCategory: targetForm.subCategory || undefined,
        source: targetForm.source,
        subSource: targetForm.subSource || undefined,
        currentAchievement: 0,
        status: "Active",
      });

      toast.success("Sales target set successfully");
      await fetchTargets();
    } catch (err: any) {
      toast.error(err?.message || "Failed to set target");
    } finally {
      setIsTargetSubmitting(false);
    }
  };

  const handleDeleteTarget = async (id?: string) => {
    if (!id) return;
    try {
      await api.delete(`/sales-targets/${id}`);
      toast.success("Target deleted");
      await fetchTargets();
    } catch {
      toast.error("Failed to delete target");
    }
  };

  // Render Table Component
  const renderLeadTable = (data: Lead[], type: "overdue" | "active" | "hot" | "converted") => {
    const filtered = filterLeads(data);
    const totalLeadsCount = filtered.length;
    const totalPages = Math.max(1, Math.ceil(totalLeadsCount / pageSize));
    const validPage = Math.min(currentPage, totalPages);
    const startIndex = (validPage - 1) * pageSize;
    const endIndex = startIndex + pageSize;
    const paginatedLeads = filtered.slice(startIndex, endIndex);

    // Grouping by category on current page
    const categoriesInUse = Array.from(
      new Set(paginatedLeads.map((l) => (l.category as string) || "Others"))
    );
    categoriesInUse.sort((a, b) => (a === "Others" ? 1 : b === "Others" ? -1 : a.localeCompare(b)));

    const allFilteredIds = paginatedLeads.map((l) => l.id || l._id || "");
    const isAllSelected = allFilteredIds.length > 0 && allFilteredIds.every((id) => selectedLeads.includes(id));

    const toggleSelectAll = () => {
      if (isAllSelected) {
        setSelectedLeads((prev) => prev.filter((id) => !allFilteredIds.includes(id)));
      } else {
        setSelectedLeads((prev) => Array.from(new Set([...prev, ...allFilteredIds])));
      }
    };

    const toggleSelectRow = (id: string) => {
      setSelectedLeads((prev) =>
        prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id]
      );
    };

    const toggleCategory = (cat: string) => {
      setCollapsedCategories((prev) => ({ ...prev, [cat]: !prev[cat] }));
    };

    if (filtered.length === 0) {
      return (
        <div className="py-16 text-center text-muted-foreground bg-card rounded-2xl border border-border">
          <p className="text-sm font-semibold">No leads found in this view.</p>
          <p className="text-xs text-muted-foreground mt-1">
            Try adjusting your search filters or quick-add a new lead above.
          </p>
        </div>
      );
    }

    const renderLeadCard = (lead: Lead) => {
      const leadId = lead.id || lead._id || "";
      const isSelected = selectedLeads.includes(leadId);
      const isHot = !!lead.isHot;
      const status = lead.status || lead.stage || "Lead";
      const today = new Date().toISOString().split("T")[0] || "";
      const nextDate = lead.nextFollowUpDate || lead.nextFollowUp;
      const nextDateStr = nextDate ? nextDate.split("T")[0] || "" : "";
      const isMissed = !!nextDateStr && nextDateStr < today;
      const isDueToday = !!nextDateStr && nextDateStr === today;
      const followUpList = (lead as any).followUps || (lead as any).follow_ups || [];
      const incomeStr = lead.expectedIncome != null && lead.expectedIncome !== "" ? String(lead.expectedIncome) : "";
      const income = incomeStr
        ? incomeStr.startsWith("₹")
          ? incomeStr
          : `₹${incomeStr}`
        : lead.budget
          ? formatCurrency(lead.budget)
          : "—";
      const selectCls =
        "h-9 w-full text-xs font-semibold border border-border bg-background px-2 rounded-lg cursor-pointer outline-none text-foreground focus:ring-1 focus:ring-primary";

      return (
        <div
          key={leadId}
          className={cn(
            // Stacked when narrow, two columns from ~450px, one horizontal row from ~770px (sized by the list, not the viewport)
            "min-w-0 rounded-2xl border bg-card p-3.5 shadow-xs space-y-3 @md:space-y-0 @md:grid @md:grid-cols-2 @md:gap-x-4 @md:gap-y-3 @md:items-start @3xl:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_150px]",
            isHot ? "border-orange-500/40 bg-orange-500/5" : "border-border",
            isSelected && "ring-2 ring-emerald-500/50"
          )}
        >
          {/* Column 1: who */}
          <div className="min-w-0 space-y-3">
          {/* Header: select, name, hot, actions */}
          <div className="flex items-start gap-2.5">
            <input
              type="checkbox"
              checked={isSelected}
              onChange={() => toggleSelectRow(leadId)}
              className="mt-1 rounded border-border text-emerald-600 focus:ring-emerald-500 w-4 h-4 cursor-pointer shrink-0"
            />
            <div className="min-w-0 flex-1">
              {inlineEditing?.id === leadId && inlineEditing?.field === "company" ? (
                <Input
                  autoFocus
                  defaultValue={lead.company}
                  onBlur={(e) => handleInlineUpdate(leadId, "company", e.target.value)}
                  className="h-8 text-sm font-bold"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setSelectedLeadDrawer(lead)}
                  className="block max-w-full truncate text-left text-sm font-bold text-foreground hover:text-emerald-600"
                >
                  {lead.company || lead.contact || "Unnamed lead"}
                </button>
              )}
              <p className="truncate text-[11px] text-muted-foreground">
                {[lead.contact && lead.contact !== lead.company ? lead.contact : "", lead.city || ""]
                  .filter(Boolean)
                  .join(" · ") || (lead.date || lead.createdAt?.split("T")[0] || "")}
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleInlineUpdate(leadId, "isHot", !isHot)}
              title={isHot ? "Hot Lead! Click to unmark" : "Mark as Hot Lead"}
              className="-m-1.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg hover:bg-muted"
            >
              <Flame
                className={cn(
                  "w-4 h-4",
                  isHot ? "text-orange-500 fill-orange-500" : "text-muted-foreground/40"
                )}
              />
            </button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="-m-1.5 h-10 w-10 shrink-0 text-muted-foreground">
                  <MoreHorizontal className="w-4 h-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44 text-xs font-semibold">
                <DropdownMenuItem onClick={() => setSelectedLeadDrawer(lead)}>View Details</DropdownMenuItem>
                <DropdownMenuItem onClick={() => setInlineEditing({ id: leadId, field: "company" })}>
                  Edit Name
                </DropdownMenuItem>
                {status !== "Client Won" && (
                  <DropdownMenuItem onClick={() => setConvertingLead(lead)} className="text-emerald-600 font-bold">
                    Convert to Client 🏆
                  </DropdownMenuItem>
                )}
                <div className="h-px bg-border my-1" />
                <DropdownMenuItem onClick={() => deleteLead(leadId)} className="text-rose-600 focus:text-rose-600">
                  Delete Lead
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          {/* Contact */}
          {(lead.phone || lead.email) && (
            <div className="flex flex-wrap items-center gap-2">
              {lead.phone && (
                <>
                  <a
                    href={`tel:${lead.phone}`}
                    className="inline-flex min-h-[40px] items-center gap-1.5 px-2.5 rounded-lg bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 font-mono font-black text-sm tracking-wide border border-emerald-500/20"
                  >
                    <Phone className="w-3.5 h-3.5 text-emerald-600" />
                    {lead.phone}
                  </a>
                  <button
                    type="button"
                    onClick={(e) => handleOpenWhatsApp(lead.phone || "", e)}
                    title="Send WhatsApp message"
                    className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-emerald-600 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 dark:hover:bg-emerald-950"
                  >
                    <MessageSquare className="w-4 h-4" />
                  </button>
                </>
              )}
              {lead.email && (
                <a
                  href={`mailto:${lead.email}`}
                  className="flex min-w-0 max-w-full items-center gap-1 text-[11px] text-foreground/70 hover:text-emerald-600"
                >
                  <Mail className="w-3 h-3 shrink-0 text-muted-foreground" />
                  <span className="truncate">{lead.email}</span>
                </a>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-1">
            {Array.isArray(lead.assignedTo) && lead.assignedTo.length > 0 ? (
              lead.assignedTo.map((name: string) => (
                <Badge
                  key={name}
                  variant="secondary"
                  className="bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-semibold py-0.5 px-1.5"
                >
                  {name}
                </Badge>
              ))
            ) : lead.owner ? (
              <Badge variant="secondary" className="bg-muted text-muted-foreground text-[10px] font-medium">
                {lead.owner}
              </Badge>
            ) : (
              <span className="text-muted-foreground/60 italic text-[11px]">Unassigned</span>
            )}
          </div>
          </div>

          {/* Column 2: pipeline details */}
          <div className="min-w-0 space-y-3">
          {/* Status / Source / Category */}
          <div className="grid grid-cols-2 @3xl:grid-cols-3 gap-2">
            <div className="col-span-2 @3xl:col-span-1 space-y-1">
              <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Status</p>
              <select
                value={availableStages.includes(status) ? status : availableStages[0] || "New Lead"}
                onChange={(e) => onStatusSelect(lead, e.target.value)}
                className={cn(selectCls, "font-bold", STAGE_COLORS[status] || "")}
              >
                {availableStages.map((st) => (
                  <option key={st} value={st} className="bg-popover text-foreground font-semibold">
                    {st}{st.toLowerCase().includes("won") ? " 🏆" : ""}
                  </option>
                ))}
              </select>
              {status === "On Hold" && lead.holdResumeDate && (
                <p className="text-[10px] text-amber-600 font-bold">Resume: {lead.holdResumeDate}</p>
              )}
            </div>
            <div className="min-w-0 space-y-1">
              <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Source</p>
              <select
                value={availableSources.includes(lead.source as string) ? (lead.source as string) : "Others"}
                onChange={(e) => {
                  const newSrc = e.target.value;
                  handleInlineUpdate(leadId, "source", newSrc);
                  if ((lead as any).subSource || (lead as any).sub_source) {
                    handleInlineUpdate(leadId, "subSource", "");
                  }
                }}
                className={selectCls}
              >
                {Array.from(new Set([...availableSources, "Others"])).map((s) => (
                  <option key={s} value={s} className="bg-popover text-foreground">{s}</option>
                ))}
              </select>
              {(salesSettings?.source_sub_map?.[lead.source as string] || []).length > 0 && (
                <select
                  value={(lead as any).subSource || (lead as any).sub_source || ""}
                  onChange={(e) => handleInlineUpdate(leadId, "subSource", e.target.value)}
                  className={cn(selectCls, "mt-1 text-[11px]")}
                >
                  <option value="">Sub-Source...</option>
                  {(salesSettings?.source_sub_map?.[lead.source as string] || []).map((ss: string) => (
                    <option key={ss} value={ss} className="bg-popover text-foreground">{ss}</option>
                  ))}
                </select>
              )}
            </div>
            <div className="min-w-0 space-y-1">
              <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Category</p>
              <select
                value={availableCategories.includes(lead.category as string) ? (lead.category as string) : "Others"}
                onChange={(e) => handleInlineUpdate(leadId, "category", e.target.value)}
                className={selectCls}
              >
                {Array.from(new Set([...availableCategories, "Others"])).map((c) => (
                  <option key={c} value={c} className="bg-popover text-foreground">{c}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Income / Created / Assigned */}
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="min-w-0 rounded-xl bg-muted/30 px-2.5 py-2">
              <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Expected</p>
              {inlineEditing?.id === leadId && inlineEditing?.field === "expectedIncome" ? (
                <Input
                  autoFocus
                  defaultValue={lead.expectedIncome || String(lead.budget || "")}
                  onBlur={(e) => handleInlineUpdate(leadId, "expectedIncome", e.target.value)}
                  className="mt-0.5 h-8 text-xs font-bold"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setInlineEditing({ id: leadId, field: "expectedIncome" })}
                  className="block max-w-full truncate text-left font-bold text-foreground"
                >
                  {income}
                </button>
              )}
            </div>
            <div className="min-w-0 rounded-xl bg-muted/30 px-2.5 py-2">
              <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Created</p>
              {inlineEditing?.id === leadId && inlineEditing?.field === "date" ? (
                <Input
                  type="date"
                  autoFocus
                  defaultValue={lead.date || lead.createdAt?.split("T")[0] || today}
                  onBlur={(e) => handleInlineUpdate(leadId, "date", e.target.value)}
                  className="mt-0.5 h-8 text-xs"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setInlineEditing({ id: leadId, field: "date" })}
                  className="block max-w-full truncate text-left font-semibold text-foreground"
                >
                  {lead.date || lead.createdAt?.split("T")[0] || "—"}
                  <span className="block truncate text-[10px] font-normal text-muted-foreground">
                    {lead.createdByUserName || "Admin"}
                  </span>
                </button>
              )}
            </div>
          </div>

          {/* Remarks */}
          {inlineEditing?.id === leadId && inlineEditing?.field === "remarks" ? (
            <Input
              autoFocus
              defaultValue={lead.remarks}
              onBlur={(e) => handleInlineUpdate(leadId, "remarks", e.target.value)}
              className="h-9 text-xs"
            />
          ) : (
            <button
              type="button"
              onClick={() => setInlineEditing({ id: leadId, field: "remarks" })}
              className="block w-full rounded-lg px-2 py-1.5 text-left text-xs italic text-muted-foreground hover:bg-muted/60 line-clamp-2"
            >
              {lead.remarks ? `"${lead.remarks}"` : "Add remark"}
            </button>
          )}

          </div>

          {/* Column 3: follow-ups (full-width row in the two-column layout) */}
          <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-3 @md:col-span-2 @3xl:col-span-1 @3xl:flex-col @3xl:items-stretch @3xl:border-t-0 @3xl:pt-0">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setSelectedFollowUpLead(lead)}
              className="h-10 flex-1 min-w-[140px] @3xl:flex-none @3xl:min-w-0 text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800 gap-1.5 rounded-lg"
            >
              <MessageSquare className="w-3.5 h-3.5 shrink-0" />
              Follow-ups ({followUpList.length})
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => handleQuickCNR(lead)}
              title="Record Call Not Received & set follow-up for tomorrow"
              className="h-10 px-3 text-[11px] font-black text-amber-700 dark:text-amber-300 bg-amber-500/10 border-amber-500/30 rounded-lg"
            >
              CNR
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => handleQuickCallLater(lead)}
              title="Client Busy - Remind in 2 hours"
              className="h-10 px-3 text-[11px] font-bold text-blue-700 dark:text-blue-300 bg-blue-500/10 border-blue-500/30 rounded-lg"
            >
              Later
            </Button>
            {nextDateStr && (
              <span
                className={cn(
                  "w-full text-[10px] font-bold uppercase",
                  isMissed
                    ? "text-rose-600 dark:text-rose-400"
                    : isDueToday
                      ? "text-amber-600 dark:text-amber-400"
                      : "text-muted-foreground normal-case font-medium"
                )}
              >
                {isMissed ? `Missed (${nextDateStr})` : isDueToday ? "Due Today" : `Next: ${nextDateStr}`}
              </span>
            )}
          </div>
        </div>
      );
    };

    return (
      <div className="space-y-3">
        {/* Card view: phones, tablets and small laptops (the table needs ~1020px) */}
        <div className="xl:hidden space-y-3">
          <label className="flex items-center gap-2.5 rounded-xl border border-border bg-card px-3.5 py-2.5 text-xs font-semibold text-muted-foreground">
            <input
              type="checkbox"
              checked={isAllSelected}
              onChange={toggleSelectAll}
              className="rounded border-border text-emerald-600 focus:ring-emerald-500 w-4 h-4 cursor-pointer"
            />
            Select all ({filtered.length})
          </label>
          {categoriesInUse.map((catName) => {
            const catLeads = paginatedLeads.filter((l) => ((l.category as string) || "Others") === catName);
            if (catLeads.length === 0) return null;
            const isCollapsed = !!collapsedCategories[catName];
            return (
              <div key={catName} className="space-y-2.5">
                <button
                  type="button"
                  onClick={() => toggleCategory(catName)}
                  className="flex w-full items-center gap-2 rounded-xl bg-muted/40 px-3 py-2 text-left font-bold text-foreground/80"
                >
                  {isCollapsed ? (
                    <ChevronRight className="w-4 h-4 text-muted-foreground" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-muted-foreground" />
                  )}
                  <span className="text-xs uppercase tracking-wider">{catName}</span>
                  <Badge variant="secondary" className="text-[10px] h-5 px-2 bg-background font-bold border border-border">
                    {catLeads.length}
                  </Badge>
                </button>
                {!isCollapsed && (
                  <div className="@container space-y-3">{catLeads.map(renderLeadCard)}</div>
                )}
              </div>
            );
          })}
        </div>

        <div className="hidden xl:block overflow-x-auto rounded-2xl border border-border bg-card shadow-xs">
          <table className="w-full min-w-[1020px] text-left border-collapse text-xs">
            <thead>
              <tr className="bg-muted/50 border-b border-border text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
                <th className="w-10 px-3 py-3.5 text-center">
                  <input
                    type="checkbox"
                    checked={isAllSelected}
                    onChange={toggleSelectAll}
                    className="rounded border-border text-emerald-600 focus:ring-emerald-500 w-4 h-4 cursor-pointer"
                  />
                </th>
                <th className="w-10 px-2 py-3.5 text-center">Hot</th>
                <th className="px-4 py-3.5">Created Date</th>
                <th className="px-4 py-3.5">Contact & Company</th>
                <th className="px-4 py-3.5">Source</th>
                <th className="px-4 py-3.5">Category</th>
                <th className="px-4 py-3.5">Status</th>
                <th className="px-4 py-3.5">Assigned To</th>
                <th className="px-4 py-3.5">Expected Income</th>
                <th className="px-4 py-3.5">Remarks</th>
                <th className="px-4 py-3.5">Follow-ups</th>
                <th className="px-4 py-3.5 text-right sticky right-0 bg-muted/60 shadow-[-1px_0_0_0_rgba(0,0,0,0.05)]">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {categoriesInUse.map((catName) => {
                const catLeads = paginatedLeads.filter((l) => ((l.category as string) || "Others") === catName);
                if (catLeads.length === 0) return null;
                const isCollapsed = !!collapsedCategories[catName];

                return (
                  <React.Fragment key={catName}>
                    {/* Category Header Row */}
                    <tr
                      onClick={() => toggleCategory(catName)}
                      className="bg-muted/30 hover:bg-muted/50 cursor-pointer font-bold select-none transition-colors border-y border-border/70"
                    >
                      <td colSpan={12} className="px-4 py-2 text-foreground/80">
                        <div className="flex items-center gap-2">
                          {isCollapsed ? (
                            <ChevronRight className="w-4 h-4 text-muted-foreground" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-muted-foreground" />
                          )}
                          <span className="text-xs uppercase tracking-wider">{catName}</span>
                          <Badge variant="secondary" className="text-[10px] h-5 px-2 bg-background font-bold border border-border">
                            {catLeads.length}
                          </Badge>
                        </div>
                      </td>
                    </tr>

                    {/* Lead Rows */}
                    {!isCollapsed &&
                      catLeads.map((lead) => {
                        const leadId = lead.id || lead._id || "";
                        const isSelected = selectedLeads.includes(leadId);
                        const isHot = !!lead.isHot;
                        const status = lead.status || lead.stage || "Lead";

                        // Follow-up status check
                        const today = new Date().toISOString().split("T")[0] || "";
                        const nextDate = lead.nextFollowUpDate || lead.nextFollowUp;
                        const nextDateStr = nextDate ? nextDate.split("T")[0] || "" : "";
                        const isMissed = !!nextDateStr && nextDateStr < today;
                        const isDueToday = !!nextDateStr && nextDateStr === today;
                        const followUpList = (lead as any).followUps || (lead as any).follow_ups || [];

                        return (
                          <tr
                            key={leadId}
                            className={cn(
                              "hover:bg-muted/40 transition-colors group relative",
                              isHot ? "bg-orange-500/5" : ""
                            )}
                          >
                            {/* Checkbox */}
                            <td className="px-3 py-3 text-center">
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => toggleSelectRow(leadId)}
                                className="rounded border-border text-emerald-600 focus:ring-emerald-500 w-4 h-4 cursor-pointer"
                              />
                            </td>

                            {/* Hot toggle */}
                            <td className="px-2 py-3 text-center">
                              <button
                                type="button"
                                onClick={() => handleInlineUpdate(leadId, "isHot", !isHot)}
                                title={isHot ? "Hot Lead! Click to unmark" : "Mark as Hot Lead"}
                                className="p-1 hover:scale-110 transition-transform"
                              >
                                <Flame
                                  className={cn(
                                    "w-4 h-4",
                                    isHot
                                      ? "text-orange-500 fill-orange-500 drop-shadow-sm"
                                      : "text-muted-foreground/40 hover:text-orange-400"
                                  )}
                                />
                              </button>
                            </td>

                            {/* Created Date */}
                            <td className="px-4 py-3 whitespace-nowrap">
                              {inlineEditing?.id === leadId && inlineEditing?.field === "date" ? (
                                <Input
                                  type="date"
                                  autoFocus
                                  defaultValue={lead.date || lead.createdAt?.split("T")[0] || today}
                                  onBlur={(e) => handleInlineUpdate(leadId, "date", e.target.value)}
                                  className="h-7 text-xs w-32"
                                />
                              ) : (
                                <div
                                  onClick={() => setInlineEditing({ id: leadId, field: "date" })}
                                  className="cursor-pointer hover:bg-muted/80 rounded px-1.5 py-1 text-muted-foreground flex flex-col"
                                >
                                  <span className="font-semibold text-foreground">
                                    {lead.date || lead.createdAt?.split("T")[0] || "—"}
                                  </span>
                                  <span className="text-[10px] text-muted-foreground">
                                    {lead.createdByUserName || "Admin"}
                                  </span>
                                </div>
                              )}
                            </td>

                            {/* Contact & Company */}
                            <td className="px-4 py-3">
                              <div className="flex flex-col gap-0.5">
                                {inlineEditing?.id === leadId && inlineEditing?.field === "company" ? (
                                  <Input
                                    autoFocus
                                    defaultValue={lead.company}
                                    onBlur={(e) => handleInlineUpdate(leadId, "company", e.target.value)}
                                    className="h-7 text-xs font-bold"
                                  />
                                ) : (
                                  <span
                                    onClick={() => setSelectedLeadDrawer(lead)}
                                    title={lead.company || lead.contact}
                                    className="font-bold text-foreground hover:text-emerald-600 cursor-pointer text-[13px] flex items-center gap-1.5 max-w-[180px] truncate"
                                  >
                                    {lead.company || lead.contact}
                                    {lead.city && (
                                      <span className="text-[10px] text-muted-foreground font-normal">
                                        · {lead.city}
                                      </span>
                                    )}
                                  </span>
                                )}

                                {lead.phone && (
                                  <div className="flex items-center gap-1.5 mt-1">
                                    <a
                                      href={`tel:${lead.phone}`}
                                      title="Click to dial directly"
                                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 font-mono font-black text-sm tracking-wide transition-colors border border-emerald-500/20 shadow-xs"
                                    >
                                      <Phone className="w-3.5 h-3.5 text-emerald-600 fill-emerald-600/20" />
                                      <span>{lead.phone}</span>
                                    </a>
                                    <button
                                      type="button"
                                      onClick={(e) => handleOpenWhatsApp(lead.phone || "", e)}
                                      title="Send WhatsApp message (auto-copies phone to clipboard for new chat)"
                                      className="p-1 min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center rounded-lg text-emerald-600 hover:bg-emerald-100 dark:hover:bg-emerald-950 transition-colors border border-emerald-200"
                                    >
                                      <MessageSquare className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                )}

                                <div className="flex items-center gap-3 text-[11px] text-muted-foreground mt-0.5">
                                  {lead.contact && lead.contact !== lead.company && (
                                    <span className="font-medium text-foreground/80">{lead.contact}</span>
                                  )}
                                  {lead.email && (
                                    <a
                                      href={`mailto:${lead.email}`}
                                      title={lead.email}
                                      className="flex items-center gap-1 hover:text-emerald-600 text-foreground/70 truncate max-w-[160px]"
                                    >
                                      <Mail className="w-3 h-3 text-muted-foreground" />
                                      {lead.email}
                                    </a>
                                  )}
                                </div>
                              </div>
                            </td>

                            {/* Source Dropdown */}
                            <td className="px-4 py-3 whitespace-nowrap">
                              <div className="flex items-center gap-1.5">
                                <select
                                  value={availableSources.includes(lead.source as string) ? (lead.source as string) : "Others"}
                                  onChange={(e) => {
                                    const newSrc = e.target.value;
                                    handleInlineUpdate(leadId, "source", newSrc);
                                    if ((lead as any).subSource || (lead as any).sub_source) {
                                      handleInlineUpdate(leadId, "subSource", "");
                                    }
                                  }}
                                  className="h-7 text-xs font-semibold border border-border bg-background px-2 min-w-[110px] rounded-lg cursor-pointer outline-none text-foreground focus:ring-1 focus:ring-primary"
                                >
                                  {Array.from(new Set([...availableSources, "Others"])).map((s) => (
                                    <option key={s} value={s} className="bg-popover text-foreground">
                                      {s}
                                    </option>
                                  ))}
                                </select>
                                {(salesSettings?.source_sub_map?.[lead.source as string] || []).length > 0 && (
                                  <select
                                    value={(lead as any).subSource || (lead as any).sub_source || ""}
                                    onChange={(e) => handleInlineUpdate(leadId, "subSource", e.target.value)}
                                    className="h-7 text-[11px] font-medium border border-border bg-muted/40 px-2 min-w-[100px] rounded-lg cursor-pointer outline-none text-foreground focus:ring-1 focus:ring-primary"
                                  >
                                    <option value="">Sub-Source...</option>
                                    {(salesSettings?.source_sub_map?.[lead.source as string] || []).map((ss: string) => (
                                      <option key={ss} value={ss} className="bg-popover text-foreground">
                                        {ss}
                                      </option>
                                    ))}
                                  </select>
                                )}
                              </div>
                            </td>

                            {/* Category */}
                            <td className="px-4 py-3 whitespace-nowrap">
                              <select
                                value={availableCategories.includes(lead.category as string) ? (lead.category as string) : "Others"}
                                onChange={(e) => handleInlineUpdate(leadId, "category", e.target.value)}
                                className="h-7 text-xs font-semibold border border-border bg-background px-2 min-w-[110px] rounded-lg cursor-pointer outline-none text-foreground focus:ring-1 focus:ring-primary"
                              >
                                {Array.from(new Set([...availableCategories, "Others"])).map((c) => (
                                  <option key={c} value={c} className="bg-popover text-foreground">
                                    {c}
                                  </option>
                                ))}
                              </select>
                            </td>

                            {/* Status */}
                            <td className="px-4 py-3 whitespace-nowrap">
                              <select
                                value={availableStages.includes(status) ? status : availableStages[0] || "New Lead"}
                                onChange={(e) => onStatusSelect(lead, e.target.value)}
                                className={cn(
                                  "h-7 text-[11px] font-bold border px-2 min-w-[115px] rounded-lg cursor-pointer outline-none shadow-xs focus:ring-1 focus:ring-primary",
                                  STAGE_COLORS[status] || "bg-muted text-foreground"
                                )}
                              >
                                {availableStages.map((st) => (
                                  <option key={st} value={st} className="bg-popover text-foreground font-semibold">
                                    {st}{st.toLowerCase().includes("won") ? " 🏆" : ""}
                                  </option>
                                ))}
                              </select>
                              {status === "On Hold" && lead.holdResumeDate && (
                                <div className="text-[10px] text-amber-600 font-bold mt-1">
                                  Resume: {lead.holdResumeDate}
                                </div>
                              )}
                            </td>

                            {/* Assigned To */}
                            <td className="px-4 py-3">
                              <div className="flex flex-wrap gap-1 max-w-[160px]">
                                {Array.isArray(lead.assignedTo) && lead.assignedTo.length > 0 ? (
                                  lead.assignedTo.map((name: string) => (
                                    <Badge
                                      key={name}
                                      variant="secondary"
                                      className="bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-semibold py-0.5 px-1.5 flex items-center gap-1"
                                    >
                                      {name}
                                    </Badge>
                                  ))
                                ) : lead.owner ? (
                                  <Badge
                                    variant="secondary"
                                    className="bg-muted text-muted-foreground text-[10px] font-medium"
                                  >
                                    {lead.owner}
                                  </Badge>
                                ) : (
                                  <span className="text-muted-foreground/60 italic text-[11px]">
                                    Unassigned
                                  </span>
                                )}
                              </div>
                            </td>

                            {/* Expected Income */}
                            <td className="px-4 py-3 whitespace-nowrap">
                              {inlineEditing?.id === leadId && inlineEditing?.field === "expectedIncome" ? (
                                <Input
                                  autoFocus
                                  defaultValue={lead.expectedIncome || String(lead.budget || "")}
                                  onBlur={(e) => handleInlineUpdate(leadId, "expectedIncome", e.target.value)}
                                  className="h-7 text-xs font-bold w-24"
                                />
                              ) : (
                                <span
                                  onClick={() => setInlineEditing({ id: leadId, field: "expectedIncome" })}
                                  className="cursor-pointer font-bold text-foreground hover:bg-muted/80 rounded px-1.5 py-1"
                                >
                                  {lead.expectedIncome != null && lead.expectedIncome !== ""
                                    ? String(lead.expectedIncome).startsWith("₹")
                                      ? String(lead.expectedIncome)
                                      : `₹${lead.expectedIncome}`
                                    : lead.budget
                                      ? formatCurrency(lead.budget)
                                      : "—"}
                                </span>
                              )}
                            </td>

                            {/* Remarks */}
                            <td className="px-4 py-3">
                              {inlineEditing?.id === leadId && inlineEditing?.field === "remarks" ? (
                                <Input
                                  autoFocus
                                  defaultValue={lead.remarks}
                                  onBlur={(e) => handleInlineUpdate(leadId, "remarks", e.target.value)}
                                  className="h-7 text-xs w-36"
                                />
                              ) : (
                                <p
                                  onClick={() => setInlineEditing({ id: leadId, field: "remarks" })}
                                  title={lead.remarks}
                                  className="cursor-pointer max-w-[140px] truncate text-muted-foreground italic hover:bg-muted/80 rounded px-1.5 py-1"
                                >
                                  {lead.remarks ? `"${lead.remarks}"` : "Add remark"}
                                </p>
                              )}
                            </td>

                            {/* Follow-ups */}
                            <td className="px-4 py-3 whitespace-nowrap">
                              <div className="flex flex-col gap-1.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedFollowUpLead(lead);
                                    }}
                                    className="min-h-[44px] sm:min-h-0 sm:h-7 text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 dark:hover:bg-emerald-900 gap-1.5 transition-colors rounded-lg px-2.5 shadow-xs"
                                    title="Click to view follow-up history or add a new follow-up"
                                  >
                                    <MessageSquare className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                    <span>Follow-ups ({followUpList.length})</span>
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleQuickCNR(lead);
                                    }}
                                    title="1-Click: Record Call Not Received (CNR) & set follow-up for tomorrow"
                                    className="min-h-[44px] sm:min-h-0 sm:h-7 text-[10px] px-2 font-black text-amber-700 dark:text-amber-300 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 rounded-lg shadow-xs"
                                  >
                                    CNR
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleQuickCallLater(lead);
                                    }}
                                    title="1-Click: Client Busy - Remind in 2 hours"
                                    className="min-h-[44px] sm:min-h-0 sm:h-7 text-[10px] px-1.5 font-bold text-blue-700 dark:text-blue-300 bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/30 rounded-lg shadow-xs"
                                  >
                                    Later
                                  </Button>
                                </div>
                                {nextDateStr && (
                                  <div className="flex items-center gap-1">
                                    {isMissed ? (
                                      <span className="text-[9px] font-bold text-rose-600 dark:text-rose-400 animate-pulse uppercase bg-rose-500/10 px-1.5 py-0.5 rounded">
                                        Missed ({nextDateStr})
                                      </span>
                                    ) : isDueToday ? (
                                      <span className="text-[9px] font-bold text-amber-600 dark:text-amber-400 animate-pulse uppercase bg-amber-500/10 px-1.5 py-0.5 rounded">
                                        Due Today
                                      </span>
                                    ) : (
                                      <span className="text-[10px] text-muted-foreground font-medium">
                                        Next: {nextDateStr}
                                      </span>
                                    )}
                                  </div>
                                )}
                              </div>
                            </td>

                            {/* Row Actions */}
                            <td className="px-4 py-3 text-right sticky right-0 bg-card group-hover:bg-muted/40 transition-colors shadow-[-1px_0_0_0_rgba(0,0,0,0.05)]">
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-7 w-7 text-muted-foreground hover:text-foreground"
                                  >
                                    <MoreHorizontal className="w-4 h-4" />
                                  </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end" className="w-44 text-xs font-semibold">
                                  <DropdownMenuItem onClick={() => setSelectedLeadDrawer(lead)}>
                                    View Details
                                  </DropdownMenuItem>
                                  {status !== "Client Won" && (
                                    <DropdownMenuItem
                                      onClick={() => setConvertingLead(lead)}
                                      className="text-emerald-600 font-bold"
                                    >
                                      Convert to Client 🏆
                                    </DropdownMenuItem>
                                  )}
                                  <div className="h-px bg-border my-1" />
                                  <DropdownMenuItem
                                    onClick={() => deleteLead(leadId)}
                                    className="text-rose-600 focus:text-rose-600"
                                  >
                                    Delete Lead
                                  </DropdownMenuItem>
                                </DropdownMenuContent>
                              </DropdownMenu>
                            </td>
                          </tr>
                        );
                      })}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Pagination Bar */}
        {totalLeadsCount > 0 && (
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-4 py-3 bg-card border border-border rounded-2xl shadow-xs">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground font-medium">
              <span>
                Showing <strong className="text-foreground">{startIndex + 1}</strong> to{" "}
                <strong className="text-foreground">{Math.min(endIndex, totalLeadsCount)}</strong> of{" "}
                <strong className="text-foreground">{totalLeadsCount}</strong> leads
              </span>
              <span className="text-muted-foreground/40">•</span>
              <div className="flex items-center gap-1.5">
                <span>Per page:</span>
                <select
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setCurrentPage(1);
                  }}
                  className="h-7 text-xs font-bold rounded-lg border border-border bg-muted/40 px-2 py-0 text-foreground cursor-pointer outline-none"
                >
                  <option value={15}>15</option>
                  <option value={30}>30</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                </select>
              </div>
            </div>

            {totalPages > 1 && (
              <div className="flex flex-wrap items-center justify-center gap-1">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  disabled={validPage <= 1}
                  className="h-8 px-2.5 text-xs font-semibold rounded-lg"
                >
                  Previous
                </Button>
                <div className="flex items-center gap-1 px-1">
                  {Array.from({ length: totalPages }, (_, i) => i + 1)
                    .filter((p) => p === 1 || p === totalPages || Math.abs(p - validPage) <= 1)
                    .map((p, idx, arr) => (
                      <React.Fragment key={p}>
                        {idx > 0 && arr[idx - 1] !== p - 1 && (
                          <span className="text-xs text-muted-foreground px-1">…</span>
                        )}
                        <Button
                          variant={p === validPage ? "default" : "outline"}
                          size="sm"
                          onClick={() => setCurrentPage(p)}
                          className={cn(
                            "h-8 w-8 p-0 text-xs font-bold rounded-lg",
                            p === validPage ? "bg-primary text-primary-foreground" : "text-muted-foreground"
                          )}
                        >
                          {p}
                        </Button>
                      </React.Fragment>
                    ))}
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  disabled={validPage >= totalPages}
                  className="h-8 px-2.5 text-xs font-semibold rounded-lg"
                >
                  Next
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  // Achieved amount for a target: stored achievement or won leads in its period, whichever is higher
  const getTargetProgress = (t: (typeof targets)[number]) => {
    const memberNamesList: string[] = Array.isArray((t as any).memberNames) && (t as any).memberNames.length > 0
      ? (t as any).memberNames.map((n: string) => n.toLowerCase())
      : t.employeeName && !String(t.employeeId || "").startsWith("source:")
        ? [t.employeeName.toLowerCase()]
        : [];
    const targetSrc = ((t as any).source || "Overall").toLowerCase();
    const targetSubSrc = ((t as any).subSource || (t as any).sub_source || "").toLowerCase();
    const targetCat = (t.category || "Overall").toLowerCase();
    const targetSubCat = ((t as any).subCategory || (t as any).sub_category || "").toLowerCase();

    const dynamicAchieved = leads
      .filter((l) => {
        const isWon =
          l.status === "Client Won" ||
          l.status === "Won" ||
          l.stage === "Client Won" ||
          l.stage === "Won";
        if (!isWon) return false;

        if (targetSrc !== "overall" && (l.source || "").toLowerCase() !== targetSrc) {
          return false;
        }
        if (targetSubSrc && ((l as any).subSource || (l as any).sub_source || "").toLowerCase() !== targetSubSrc) {
          return false;
        }
        if (targetCat !== "overall" && (l.category || "Others").toLowerCase() !== targetCat) {
          return false;
        }
        if (targetSubCat && ((l as any).subCategory || (l as any).sub_category || "").toLowerCase() !== targetSubCat) {
          return false;
        }

        if (memberNamesList.length > 0) {
          const assignedArr = Array.isArray(l.assignedTo)
            ? l.assignedTo
            : [l.assignedTo || l.owner || ""];
          const matchesEmp = memberNamesList.some((empName) =>
            assignedArr.some((a: string) => String(a).toLowerCase().includes(empName)) ||
            (l.owner && String(l.owner).toLowerCase().includes(empName))
          );
          if (!matchesEmp) return false;
        }

        if (t.type === "Monthly" && t.month && t.year) {
          const closed = l.closedDate || l.date || l.createdAt;
          if (closed) {
            const d = new Date(closed);
            const monthNames = [
              "January", "February", "March", "April", "May", "June",
              "July", "August", "September", "October", "November", "December"
            ];
            if (monthNames[d.getMonth()] !== t.month || d.getFullYear() !== Number(t.year)) {
              return false;
            }
          }
        }
        return true;
      })
      .reduce((sum, l) => {
        // Audio 8 Rule: Prioritize net_amount (excluding GST), fallback to deal_value
        const val =
          Number(l.netAmount ?? l.net_amount ?? l.dealValue ?? l.deal_value ?? l.budget) ||
          parseFloat(String(l.expectedIncome || "").replace(/[^0-9.]/g, "")) ||
          0;
        return sum + val;
      }, 0);

    const achieved = t.currentAchievement
      ? Math.max(t.currentAchievement, dynamicAchieved)
      : dynamicAchieved;
    const pct = t.targetAmount > 0 ? (achieved / t.targetAmount) * 100 : 0;
    return { achieved, pct };
  };

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-black tracking-tight sm:text-3xl text-foreground">
            Sales Board
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground">
            Complete pipeline management, client conversions, follow-up reminders, and target tracking.
          </p>
        </div>
        <div className="grid grid-cols-3 items-center gap-2 sm:flex sm:shrink-0">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setIsBulkImportOpen(true)}
            className="gap-1.5 whitespace-nowrap px-2 sm:px-3 text-xs font-bold h-11 sm:h-9"
          >
            <Upload className="w-3.5 h-3.5" /> Import CSV
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={handleExportCSV}
            className="gap-1.5 whitespace-nowrap px-2 sm:px-3 text-xs font-bold h-11 sm:h-9"
          >
            <Download className="w-3.5 h-3.5" /> Export CSV
          </Button>
          <Button
            size="sm"
            onClick={() => onAction?.("Add Lead")}
            className="bg-primary hover:bg-primary/90 text-primary-foreground gap-1.5 whitespace-nowrap px-2 sm:px-3 text-xs font-bold h-11 sm:h-9 shadow-sm"
          >
            <Plus className="w-4 h-4" /> Add Lead
          </Button>
        </div>
      </div>

      {/* KPI Stats Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {stats.map((st, i) => (
          <Card key={i} className="border-border bg-card shadow-xs overflow-hidden">
            <CardContent className="p-3.5 sm:p-5 flex items-start sm:items-center justify-between gap-2">
              <div className="min-w-0 space-y-1">
                <p className="truncate text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  {st.title}
                </p>
                <p className="truncate text-lg sm:text-2xl font-black text-foreground">{st.value}</p>
                <p className="text-[10px] sm:text-[11px] font-semibold text-muted-foreground line-clamp-2">{st.sub}</p>
              </div>
              <div className={cn("hidden min-[400px]:block shrink-0 p-2.5 sm:p-3 rounded-2xl", st.bg)}>{st.icon}</div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Quick Add Bar */}
      {activeTab !== "targets" && (
        <form
          onSubmit={handleQuickAdd}
          className="bg-card p-3 rounded-2xl border border-border shadow-xs grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:flex lg:items-center lg:gap-3"
        >
          <div className="col-span-2 sm:col-span-4 lg:flex-1 lg:min-w-[200px]">
            <input
              type="text"
              placeholder="Company / Contact Name (Optional)..."
              value={quickAddName}
              onChange={(e) => setQuickAddName(e.target.value)}
              className="w-full h-11 sm:h-9 text-xs font-semibold bg-muted/40 border border-border rounded-xl px-3 py-2 outline-none focus:border-emerald-500 focus:bg-background transition-all placeholder:text-muted-foreground text-foreground"
            />
          </div>
          <div className="col-span-2 sm:col-span-1 w-full lg:w-[200px]">
            <input
              ref={phoneInputRef}
              type="tel"
              inputMode="numeric"
              pattern="[0-9]*"
              placeholder="Phone (10 digits)..."
              value={quickAddPhone}
              onChange={(e) => setQuickAddPhone(e.target.value.replace(/[^0-9]/g, "").slice(0, 12))}
              onKeyDown={(e) => { if (!/[0-9]/.test(e.key) && !["Backspace", "Delete", "ArrowLeft", "ArrowRight", "Tab", "Enter"].includes(e.key)) e.preventDefault(); }}
              className="w-full h-11 sm:h-9 text-xs font-semibold bg-muted/40 border border-border rounded-xl px-3 py-2 outline-none focus:border-emerald-500 focus:bg-background transition-all placeholder:text-muted-foreground text-foreground"
            />
          </div>
          <div className="col-span-1 w-full lg:w-[160px]">
            <Select value={quickAddCategory} onValueChange={setQuickAddCategory}>
              <SelectTrigger className="h-11 sm:h-9 text-xs font-semibold bg-muted/40 border-border">
                <SelectValue placeholder="Category" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none_selected">None (Others)</SelectItem>
                {availableCategories.map((cat) => (
                  <SelectItem key={cat} value={cat}>
                    {cat}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {quickAddSubCategories.length > 0 && (
            <div className="col-span-1 w-full lg:w-[150px]">
              <Select value={quickAddSubCategory || "__none__"} onValueChange={(v) => setQuickAddSubCategory(v === "__none__" ? "" : v)}>
                <SelectTrigger className="h-11 sm:h-9 text-xs font-medium bg-muted/40 border-border">
                  <SelectValue placeholder="Sub-Category" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">No Sub-Category</SelectItem>
                  {quickAddSubCategories.map((sc) => (
                    <SelectItem key={sc} value={sc}>{sc}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="col-span-1 w-full lg:w-[150px]">
            <Select value={quickAddSource} onValueChange={setQuickAddSource}>
              <SelectTrigger className="h-11 sm:h-9 text-xs font-semibold bg-muted/40 border-border">
                <SelectValue placeholder="Source" />
              </SelectTrigger>
              <SelectContent>
                {availableSources.map((src) => (
                  <SelectItem key={src} value={src}>
                    {src}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {quickAddSubSources.length > 0 && (
            <div className="col-span-1 w-full lg:w-[150px]">
              <Select value={quickAddSubSource || "__none__"} onValueChange={(v) => setQuickAddSubSource(v === "__none__" ? "" : v)}>
                <SelectTrigger className="h-11 sm:h-9 text-xs font-medium bg-muted/40 border-border">
                  <SelectValue placeholder="Sub-Source" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">No Sub-Source</SelectItem>
                  {quickAddSubSources.map((ss) => (
                    <SelectItem key={ss} value={ss}>{ss}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <Button
            type="submit"
            disabled={isQuickAdding || !quickAddPhone.trim()}
            className="col-span-2 sm:col-span-1 lg:shrink-0 bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-bold px-4 w-full lg:w-auto justify-center whitespace-nowrap h-11 sm:h-9 rounded-xl gap-1.5 transition-all shadow-xs"
          >
            <Plus className="w-3.5 h-3.5" />
            {isQuickAdding ? "Adding..." : "Quick Add"}
          </Button>
        </form>
      )}

      {/* Bulk Actions Banner */}
      {selectedLeads.length > 0 && (
        <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2">
            <span className="font-bold text-emerald-700 bg-emerald-100 px-2.5 py-1 rounded-full">
              {selectedLeads.length} Selected
            </span>
            <span className="hidden sm:inline text-muted-foreground">Select an operation to apply in bulk:</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              onClick={() => setIsBulkAssignOpen(true)}
              className="bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-bold h-8"
            >
              <Users className="w-3.5 h-3.5 mr-1" /> Bulk Assign
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => bulkDeleteLeads(selectedLeads)}
              className="border-rose-300 text-rose-600 hover:bg-rose-50 text-xs font-bold h-8"
            >
              <Trash2 className="w-3.5 h-3.5 mr-1" /> Delete Selected
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setSelectedLeads([])}
              className="text-xs text-muted-foreground h-8"
            >
              Deselect All
            </Button>
          </div>
        </div>
      )}

      {/* 5 Tabs & Filters */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full space-y-4">
        <div className="flex flex-col 2xl:flex-row 2xl:items-center 2xl:justify-between gap-3 bg-card p-2.5 rounded-2xl border border-border shadow-xs min-w-0">
          {/* Tab buttons */}
          <TabsList className="bg-muted/60 p-1 rounded-xl h-auto flex flex-nowrap justify-start overflow-x-auto max-w-full shrink-0 scrollbar-none">
            <TabsTrigger
              value="overdue"
              className="data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-xs px-3.5 py-1.5 text-xs font-bold rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 min-h-[44px] sm:min-h-0"
            >
              <Clock className="w-3.5 h-3.5 text-rose-500" />
              Follow-up Due ({overdueLeads.length})
            </TabsTrigger>
            <TabsTrigger
              value="active"
              className="data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-xs px-3.5 py-1.5 text-xs font-bold rounded-lg whitespace-nowrap shrink-0 min-h-[44px] sm:min-h-0"
            >
              Active Pipeline ({activeLeads.length})
            </TabsTrigger>
            <TabsTrigger
              value="hot"
              className="data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-xs px-3.5 py-1.5 text-xs font-bold rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 min-h-[44px] sm:min-h-0"
            >
              <Flame className="w-3.5 h-3.5 text-orange-500 fill-orange-500" />
              Hot Leads ({hotLeads.length})
            </TabsTrigger>
            <TabsTrigger
              value="converted"
              className="data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-xs px-3.5 py-1.5 text-xs font-bold rounded-lg whitespace-nowrap shrink-0 min-h-[44px] sm:min-h-0"
            >
              Converted Leads ({convertedLeads.length})
            </TabsTrigger>
            <TabsTrigger
              value="targets"
              className="data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-xs px-3.5 py-1.5 text-xs font-bold rounded-lg whitespace-nowrap shrink-0 min-h-[44px] sm:min-h-0"
            >
              Targets & Performance
            </TabsTrigger>
          </TabsList>

          {/* Search & Filters */}
          {activeTab !== "targets" && (
            <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
              {/* Today Quick Toggle Pill */}
              <Button
                type="button"
                size="sm"
                variant={dateFilter === "today" ? "default" : "outline"}
                onClick={() => setDateFilter((prev) => (prev === "today" ? "all" : "today"))}
                className={cn(
                  "min-h-[44px] sm:min-h-0 sm:h-9 text-xs font-bold gap-1.5 px-3 rounded-xl transition-all",
                  dateFilter === "today"
                    ? "bg-primary hover:bg-primary/90 text-primary-foreground shadow-xs"
                    : "border-border text-foreground hover:bg-muted"
                )}
                title="1-Click: Filter leads added or follow-up due today"
              >
                <Clock className="w-3.5 h-3.5" />
                Today ({todayLeadsCount})
              </Button>

              <div className="relative col-span-2 order-first sm:order-none w-full sm:w-48">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input
                  placeholder="Search leads..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="pl-9 min-h-[44px] sm:min-h-0 sm:h-9 text-xs bg-muted/30 border-border"
                />
              </div>

              <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                <SelectTrigger className="w-full sm:w-[130px] min-h-[44px] sm:min-h-0 sm:h-9 text-xs font-semibold border-border">
                  <SelectValue placeholder="Category" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Categories</SelectItem>
                  {availableCategories.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {categoryFilter !== "all" && availableFilterSubCategories.length > 0 && (
                <Select value={subCategoryFilter} onValueChange={setSubCategoryFilter}>
                  <SelectTrigger className="w-full sm:w-[140px] min-h-[44px] sm:min-h-0 sm:h-9 text-xs font-semibold border-border">
                    <SelectValue placeholder="Sub-Category" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Sub-Categories</SelectItem>
                    {availableFilterSubCategories.map((sc) => (
                      <SelectItem key={sc} value={sc}>
                        {sc}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}

              <Select value={sourceFilter} onValueChange={setSourceFilter}>
                <SelectTrigger className="w-full sm:w-[125px] min-h-[44px] sm:min-h-0 sm:h-9 text-xs font-semibold border-border">
                  <SelectValue placeholder="Source" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Sources</SelectItem>
                  {availableSources.map((s) => (
                    <SelectItem key={s} value={s}>
                      {s}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {sourceFilter !== "all" && availableFilterSubSources.length > 0 && (
                <Select value={subSourceFilter} onValueChange={setSubSourceFilter}>
                  <SelectTrigger className="w-full sm:w-[140px] min-h-[44px] sm:min-h-0 sm:h-9 text-xs font-semibold border-border">
                    <SelectValue placeholder="Sub-Source" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Sub-Sources</SelectItem>
                    {availableFilterSubSources.map((ss) => (
                      <SelectItem key={ss} value={ss}>
                        {ss}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}

              <Select value={dateFilter} onValueChange={(val: any) => setDateFilter(val)}>
                <SelectTrigger className="w-full sm:w-[115px] min-h-[44px] sm:min-h-0 sm:h-9 text-xs font-semibold border-border">
                  <SelectValue placeholder="Date Range" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Dates</SelectItem>
                  <SelectItem value="today">Today</SelectItem>
                  <SelectItem value="this_month">This Month</SelectItem>
                  <SelectItem value="last_month">Last Month</SelectItem>
                </SelectContent>
              </Select>

              {(dateFilter !== "all" || sourceFilter !== "all" || subSourceFilter !== "all" || categoryFilter !== "all" || subCategoryFilter !== "all" || employeeFilter !== "all" || searchTerm) && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setDateFilter("all");
                    setSourceFilter("all");
                    setSubSourceFilter("all");
                    setCategoryFilter("all");
                    setSubCategoryFilter("all");
                    setEmployeeFilter("all");
                    setSearchTerm("");
                  }}
                  className="min-h-[44px] sm:min-h-0 sm:h-9 px-2 text-xs text-muted-foreground hover:text-foreground"
                  title="Reset all filters"
                >
                  <RefreshCw className="w-3.5 h-3.5 mr-1" /> Reset
                </Button>
              )}
            </div>
          )}
        </div>

        {/* Tab 1: Overdue */}
        <TabsContent value="overdue" className="mt-0">
          {renderLeadTable(overdueLeads, "overdue")}
        </TabsContent>

        {/* Tab 2: Active Pipeline */}
        <TabsContent value="active" className="mt-0">
          {renderLeadTable(activeLeads, "active")}
        </TabsContent>

        {/* Tab 3: Hot Leads */}
        <TabsContent value="hot" className="mt-0">
          {renderLeadTable(hotLeads, "hot")}
        </TabsContent>

        {/* Tab 4: Converted Leads */}
        <TabsContent value="converted" className="mt-0">
          {renderLeadTable(convertedLeads, "converted")}
        </TabsContent>

        {/* Tab 5: Targets & Performance */}
        <TabsContent value="targets" className="mt-0">
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 sm:gap-6">
            {/* Set Target Form */}
            <Card className="border-border bg-card shadow-xs">
              <CardHeader className="border-b border-border pb-4">
                <CardTitle className="text-sm font-bold text-foreground">
                  Set Sales Target
                </CardTitle>
              </CardHeader>
              <CardContent className="p-4 sm:p-5 space-y-4">
                <form onSubmit={handleSetTarget} className="space-y-4">
                  <div className="space-y-1.5">
                    <Label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                      Target Type
                    </Label>
                    <Select
                      value={targetForm.type}
                      onValueChange={(val) => setTargetForm({ ...targetForm, type: val })}
                    >
                      <SelectTrigger className="text-xs h-9">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Monthly">Monthly</SelectItem>
                        <SelectItem value="Weekly">Weekly</SelectItem>
                        <SelectItem value="Custom">Custom Date Range</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center justify-between">
                      <span>Select Members / Salesperson</span>
                      {targetForm.memberIds.length > 0 && (
                        <span className="text-[10px] font-bold text-emerald-600">{targetForm.memberIds.length} Selected</span>
                      )}
                    </Label>
                    <Select
                      value={targetForm.employeeId}
                      onValueChange={(val) => setTargetForm({
                        ...targetForm,
                        employeeId: val,
                        memberIds: targetForm.memberIds.includes(val) ? targetForm.memberIds : [...targetForm.memberIds, val],
                      })}
                    >
                      <SelectTrigger className="text-xs h-9">
                        <SelectValue placeholder="Choose salesperson..." />
                      </SelectTrigger>
                      <SelectContent>
                        {employees.map((emp) => (
                          <SelectItem key={emp.id} value={emp.id}>
                            {emp.name || `${emp.firstName} ${emp.lastName}`.trim()}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {targetForm.memberIds.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-1">
                        {targetForm.memberIds.map((id) => {
                          const em = employees.find((e) => e.id === id);
                          const nm = em ? em.name || `${em.firstName} ${em.lastName}`.trim() : id;
                          return (
                            <span key={id} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-semibold">
                              {nm}
                              <button
                                type="button"
                                onClick={() => setTargetForm({ ...targetForm, memberIds: targetForm.memberIds.filter((m) => m !== id) })}
                                className="hover:text-rose-600"
                              >
                                <X className="w-2.5 h-2.5" />
                              </button>
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {targetForm.type === "Custom" ? (
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <Label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                          Start Date
                        </Label>
                        <Input
                          type="date"
                          value={targetForm.startDate}
                          onChange={(e) => setTargetForm({ ...targetForm, startDate: e.target.value })}
                          className="text-xs h-9"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                          End Date
                        </Label>
                        <Input
                          type="date"
                          value={targetForm.endDate}
                          onChange={(e) => setTargetForm({ ...targetForm, endDate: e.target.value })}
                          className="text-xs h-9"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <Label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                          Month
                        </Label>
                        <Select
                          value={targetForm.month}
                          onValueChange={(val) => setTargetForm({ ...targetForm, month: val })}
                        >
                          <SelectTrigger className="text-xs h-9">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {[
                              "January", "February", "March", "April", "May", "June",
                              "July", "August", "September", "October", "November", "December",
                            ].map((m) => (
                              <SelectItem key={m} value={m}>
                                {m}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                          Year
                        </Label>
                        <Input
                          type="number"
                          value={targetForm.year}
                          onChange={(e) => setTargetForm({ ...targetForm, year: Number(e.target.value) })}
                          className="text-xs h-9 font-bold"
                        />
                      </div>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <Label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                      Target Amount (₹)
                    </Label>
                    <Input
                      type="number"
                      placeholder="e.g. 500000"
                      value={targetForm.targetAmount}
                      onChange={(e) => setTargetForm({ ...targetForm, targetAmount: Number(e.target.value) })}
                      className="text-xs h-9 font-bold"
                      required
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <Label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                        Category
                      </Label>
                      <Select
                        value={targetForm.category}
                        onValueChange={(val) => setTargetForm({ ...targetForm, category: val, subCategory: "" })}
                      >
                        <SelectTrigger className="text-xs h-9">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="Overall">Overall</SelectItem>
                          {availableCategories.map((c) => (
                            <SelectItem key={c} value={c}>
                              {c}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                        Lead Source
                      </Label>
                      <Select
                        value={targetForm.source}
                        onValueChange={(val) => setTargetForm({ ...targetForm, source: val, subSource: "" })}
                      >
                        <SelectTrigger className="text-xs h-9">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="Overall">Overall</SelectItem>
                          {availableSources.map((s) => (
                            <SelectItem key={s} value={s}>
                              {s}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  {targetForm.category !== "Overall" && ((salesSettings?.categories || []).find((c: any) => c.name === targetForm.category)?.subCategories || []).length > 0 && (
                    <div className="space-y-1.5">
                      <Label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                        Sub-Category (Optional)
                      </Label>
                      <Select
                        value={targetForm.subCategory || "__all__"}
                        onValueChange={(val) => setTargetForm({ ...targetForm, subCategory: val === "__all__" ? "" : val })}
                      >
                        <SelectTrigger className="text-xs h-9">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__all__">All Sub-Categories</SelectItem>
                          {((salesSettings?.categories || []).find((c: any) => c.name === targetForm.category)?.subCategories || []).map((sc: string) => (
                            <SelectItem key={sc} value={sc}>
                              {sc}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}

                  {targetForm.source !== "Overall" && (salesSettings?.source_sub_map?.[targetForm.source] || []).length > 0 && (
                    <div className="space-y-1.5">
                      <Label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                        Sub-Source (Optional)
                      </Label>
                      <Select
                        value={targetForm.subSource || "__all__"}
                        onValueChange={(val) => setTargetForm({ ...targetForm, subSource: val === "__all__" ? "" : val })}
                      >
                        <SelectTrigger className="text-xs h-9">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__all__">All Sub-Sources</SelectItem>
                          {(salesSettings?.source_sub_map?.[targetForm.source] || []).map((ss) => (
                            <SelectItem key={ss} value={ss}>
                              {ss}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}

                  <Button
                    type="submit"
                    disabled={isTargetSubmitting}
                    className="w-full bg-primary hover:bg-primary/90 text-primary-foreground font-bold h-9 text-xs"
                  >
                    {isTargetSubmitting ? "Saving..." : "Set Target"}
                  </Button>
                </form>
              </CardContent>
            </Card>

            {/* Targets Performance Table */}
            <Card className="xl:col-span-2 min-w-0 border-border bg-card shadow-xs overflow-hidden">
              <CardHeader className="border-b border-border flex flex-row flex-wrap items-center justify-between gap-2 pb-4">
                <CardTitle className="text-sm font-bold text-foreground">
                  Performance & Leaderboard
                </CardTitle>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={fetchTargets}
                  className="h-8 gap-1 text-xs"
                >
                  <RefreshCw className="w-3 h-3" /> Refresh
                </Button>
              </CardHeader>
              <CardContent className="p-0">
                <div className="md:hidden divide-y divide-border/60">
                  {targets.length === 0 ? (
                    <p className="py-10 px-4 text-center text-xs text-muted-foreground italic">
                      No sales targets recorded yet. Use the form to set a target.
                    </p>
                  ) : (
                    targets.map((t, idx) => {
                      const { achieved, pct } = getTargetProgress(t);
                      return (
                        <div key={idx} className="p-4 space-y-3">
                          <div className="flex items-center gap-2.5">
                            <div className="w-9 h-9 shrink-0 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center font-bold text-xs">
                              {(t.employeeName || "SR").substring(0, 2).toUpperCase()}
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-bold text-foreground">{t.employeeName || "Sales Rep"}</p>
                              <p className="truncate text-[10px] text-muted-foreground uppercase">
                                {t.category || "Overall"} · {t.type === "Custom" ? `${t.startDate} - ${t.endDate}` : `${t.month} ${t.year}`}
                              </p>
                            </div>
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => handleDeleteTarget(t.id || t._id)}
                              className="h-10 w-10 shrink-0 text-muted-foreground hover:text-rose-600"
                            >
                              <Trash2 className="w-4 h-4" />
                            </Button>
                          </div>
                          <div className="flex items-end justify-between gap-2 text-xs">
                            <div>
                              <p className="text-[10px] font-bold uppercase text-muted-foreground">Achieved / Target</p>
                              <p className="font-bold">
                                <span className="text-emerald-600">₹{achieved.toLocaleString()}</span>
                                <span className="text-muted-foreground"> / ₹{Number(t.targetAmount || 0).toLocaleString()}</span>
                              </p>
                            </div>
                            <span className="text-base font-extrabold text-foreground">{pct.toFixed(0)}%</span>
                          </div>
                          <div className="h-2 bg-muted rounded-full overflow-hidden">
                            <div
                              className={cn("h-full rounded-full", pct >= 100 ? "bg-emerald-500" : "bg-blue-500")}
                              style={{ width: `${Math.min(pct, 100)}%` }}
                            />
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full min-w-[640px] text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-muted/50 border-b border-border text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
                        <th className="px-5 py-3.5">Salesperson</th>
                        <th className="px-4 py-3.5 text-center">Type</th>
                        <th className="px-4 py-3.5 text-center">Period</th>
                        <th className="px-4 py-3.5 text-right">Target</th>
                        <th className="px-4 py-3.5 text-right">Achieved</th>
                        <th className="px-4 py-3.5 text-right text-emerald-600">Progress</th>
                        <th className="px-4 py-3.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {targets.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-12 text-center text-muted-foreground italic">
                            No sales targets recorded yet. Use the form to set a target.
                          </td>
                        </tr>
                      ) : (
                        targets.map((t, idx) => {
                          const { achieved, pct } = getTargetProgress(t);
                          return (
                            <tr key={idx} className="hover:bg-muted/40 transition-colors">
                              <td className="px-5 py-3.5">
                                <div className="flex items-center gap-2.5">
                                  <div className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center font-bold text-xs">
                                    {(t.employeeName || "SR").substring(0, 2).toUpperCase()}
                                  </div>
                                  <div>
                                    <p className="font-bold text-foreground">
                                      {t.employeeName || "Sales Rep"}
                                      {Array.isArray((t as any).memberNames) && (t as any).memberNames.length > 0 && (
                                        <span className="ml-1.5 text-[10px] font-semibold text-emerald-600">
                                          ({(t as any).memberNames.length} {(t as any).memberNames.length === 1 ? "Member" : "Members"})
                                        </span>
                                      )}
                                    </p>
                                    <p className="text-[10px] text-muted-foreground uppercase">
                                      {t.category || "Overall"}
                                      {(t as any).source && (t as any).source !== "Overall" ? ` · ${(t as any).source}` : ""}
                                      {(t as any).subSource ? ` (${(t as any).subSource})` : ""}
                                    </p>
                                  </div>
                                </div>
                              </td>
                              <td className="px-4 py-3.5 text-center">
                                <Badge variant="secondary" className="text-[10px] font-bold">
                                  {t.type}
                                </Badge>
                              </td>
                              <td className="px-4 py-3.5 text-center text-muted-foreground">
                                {t.type === "Custom"
                                  ? `${t.startDate} - ${t.endDate}`
                                  : `${t.month} ${t.year}`}
                              </td>
                              <td className="px-4 py-3.5 text-right font-bold text-foreground">
                                ₹{Number(t.targetAmount || 0).toLocaleString()}
                              </td>
                              <td className="px-4 py-3.5 text-right font-bold text-emerald-600">
                                ₹{achieved.toLocaleString()}
                              </td>
                              <td className="px-4 py-3.5 text-right">
                                <div className="flex flex-col items-end gap-1">
                                  <span className="font-extrabold text-foreground">{pct.toFixed(0)}%</span>
                                  <div className="w-16 h-1.5 bg-muted rounded-full overflow-hidden">
                                    <div
                                      className={cn(
                                        "h-full rounded-full transition-all",
                                        pct >= 100 ? "bg-emerald-500" : "bg-blue-500"
                                      )}
                                      style={{ width: `${Math.min(pct, 100)}%` }}
                                    />
                                  </div>
                                </div>
                              </td>
                              <td className="px-4 py-3.5 text-right">
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  onClick={() => handleDeleteTarget(t.id || t._id)}
                                  className="h-7 w-7 text-muted-foreground hover:text-rose-600"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </Button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Category Targets & Source/Sub-Source Performance */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 sm:gap-6 mt-6">
            <Card className="border-border bg-card shadow-xs overflow-hidden">
              <CardHeader className="border-b border-border pb-4 flex flex-row items-center gap-2">
                <Tag className="w-4 h-4 text-emerald-600" />
                <CardTitle className="text-sm font-bold text-foreground">
                  Category Targets & Performance
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-muted/50 border-b border-border text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
                        <th className="px-4 py-3">Category</th>
                        <th className="px-3 py-3 text-right">Target</th>
                        <th className="px-3 py-3 text-right">Leads</th>
                        <th className="px-3 py-3 text-right">Won</th>
                        <th className="px-3 py-3 text-right">Revenue</th>
                        <th className="px-4 py-3 text-right">Ach %</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {categoryPerformanceList.map((cat) => (
                        <tr key={cat.name} className="hover:bg-muted/30">
                          <td className="px-4 py-3 font-bold text-foreground">{cat.name}</td>
                          <td className="px-3 py-3 text-right text-muted-foreground">
                            {cat.target > 0 ? formatCurrency(cat.target) : "—"}
                          </td>
                          <td className="px-3 py-3 text-right font-semibold">{cat.totalLeads}</td>
                          <td className="px-3 py-3 text-right font-semibold text-emerald-600">{cat.wonDeals}</td>
                          <td className="px-3 py-3 text-right font-bold">{formatCurrency(cat.revenue)}</td>
                          <td className="px-4 py-3 text-right font-bold">
                            {cat.achievementPct !== null ? `${cat.achievementPct}%` : "—"}
                          </td>
                        </tr>
                      ))}
                      {categoryPerformanceList.length === 0 && (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-muted-foreground">
                            No categories configured yet.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>

            <Card className="border-border bg-card shadow-xs overflow-hidden">
              <CardHeader className="border-b border-border pb-4 flex flex-row items-center gap-2">
                <Globe className="w-4 h-4 text-blue-600" />
                <CardTitle className="text-sm font-bold text-foreground">
                  Lead Source & Sub-Source Performance
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-muted/50 border-b border-border text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
                        <th className="px-4 py-3">Source / Sub-Source</th>
                        <th className="px-3 py-3 text-right">Target</th>
                        <th className="px-3 py-3 text-right">Members</th>
                        <th className="px-3 py-3 text-right">Leads</th>
                        <th className="px-3 py-3 text-right">Won</th>
                        <th className="px-3 py-3 text-right">Revenue</th>
                        <th className="px-4 py-3 text-right">Conv %</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {sourcePerformanceList.map((src) => (
                        <Fragment key={src.name}>
                          <tr className="hover:bg-muted/30">
                            <td className="px-4 py-3 font-bold text-foreground">{src.name}</td>
                            <td className="px-3 py-3 text-right text-muted-foreground">
                              {src.target > 0 ? formatCurrency(src.target) : "—"}
                            </td>
                            <td className="px-3 py-3 text-right font-semibold" title={src.memberNames.join(", ")}>
                              {src.memberCount}
                            </td>
                            <td className="px-3 py-3 text-right font-semibold">{src.totalLeads}</td>
                            <td className="px-3 py-3 text-right font-semibold text-emerald-600">{src.wonDeals}</td>
                            <td className="px-3 py-3 text-right font-bold">{formatCurrency(src.revenue)}</td>
                            <td className="px-4 py-3 text-right font-semibold">{src.conversionPct}%</td>
                          </tr>
                          {src.subList.map((sub) => (
                            <tr key={`${src.name}::${sub.name}`} className="bg-muted/20 text-muted-foreground">
                              <td className="px-4 py-2 pl-7 font-medium">↳ {sub.name}</td>
                              <td className="px-3 py-2 text-right">—</td>
                              <td className="px-3 py-2 text-right">—</td>
                              <td className="px-3 py-2 text-right">{sub.totalLeads}</td>
                              <td className="px-3 py-2 text-right text-emerald-600 font-medium">{sub.wonDeals}</td>
                              <td className="px-3 py-2 text-right font-semibold">{formatCurrency(sub.revenue)}</td>
                              <td className="px-4 py-2 text-right">{sub.conversionPct}%</td>
                            </tr>
                          ))}
                        </Fragment>
                      ))}
                      {sourcePerformanceList.length === 0 && (
                        <tr>
                          <td colSpan={7} className="py-8 text-center text-muted-foreground">
                            No sources configured yet.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>

      {/* Shared Follow-up Dialog Modal */}
      {selectedFollowUpLead && (
        <FollowUpDialog
          lead={selectedFollowUpLead}
          userName={currentUserName}
          open={!!selectedFollowUpLead}
          onOpenChange={(op) => {
            if (!op) setSelectedFollowUpLead(null);
          }}
        />
      )}

      {/* Convert to Client Modal */}
      <ConvertToClientModal
        lead={convertingLead}
        isOpen={convertingLead !== null}
        onClose={() => setConvertingLead(null)}
        onSuccess={() => {
          setConvertingLead(null);
          fetchLeads();
          fetchTargets();
        }}
      />

      {/* Status Change Reason Modal */}
      <StatusChangeModal
        leadId={statusChangeLeadId}
        newStatus={statusChangeNewStatus}
        isOpen={statusChangeLeadId !== null}
        onClose={() => setStatusChangeLeadId(null)}
        onSuccess={fetchLeads}
      />

      {/* Bulk Assign Modal */}
      <BulkAssignModal
        leadIds={selectedLeads}
        isOpen={isBulkAssignOpen}
        onClose={() => setIsBulkAssignOpen(false)}
        onSuccess={() => {
          setSelectedLeads([]);
          fetchLeads();
        }}
      />

      {/* Bulk Import Modal */}
      <BulkImportModal
        isOpen={isBulkImportOpen}
        onClose={() => setIsBulkImportOpen(false)}
        onSuccess={fetchLeads}
      />

      {/* Side Details Drawer */}
      <Sheet
        open={selectedLeadDrawer !== null}
        onOpenChange={(open) => !open && setSelectedLeadDrawer(null)}
      >
        <SheetContent className="w-full max-w-full sm:max-w-md p-4 sm:p-6 overflow-y-auto bg-card border-l border-border [&>button]:hidden shadow-2xl">
          <button
            onClick={() => setSelectedLeadDrawer(null)}
            className="absolute right-4 top-4 rounded-lg p-1.5 hover:bg-muted text-muted-foreground"
          >
            <X className="w-5 h-5" />
          </button>
          {selectedLeadDrawer && (
            <div className="space-y-6 pt-2">
              <div>
                <span className="text-[10px] font-bold tracking-widest text-emerald-600 uppercase bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                  {selectedLeadDrawer.status || selectedLeadDrawer.stage}
                </span>
                <h2 className="mt-2 pr-10 text-xl font-black text-foreground break-words">
                  {selectedLeadDrawer.company || selectedLeadDrawer.contact}
                </h2>
                <p className="text-xs text-muted-foreground">
                  {selectedLeadDrawer.contact} {selectedLeadDrawer.city ? `· ${selectedLeadDrawer.city}` : ""}
                </p>
              </div>

              <div className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-3">
                <div className="min-w-0 p-3 rounded-xl border border-border bg-muted/20">
                  <p className="text-[10px] font-bold uppercase text-muted-foreground">Phone</p>
                  <p className="text-xs font-bold text-foreground mt-0.5">
                    {selectedLeadDrawer.phone || "—"}
                  </p>
                </div>
                <div className="min-w-0 p-3 rounded-xl border border-border bg-muted/20">
                  <p className="text-[10px] font-bold uppercase text-muted-foreground">Email</p>
                  <p className="text-xs font-bold text-foreground mt-0.5 truncate">
                    {selectedLeadDrawer.email || "—"}
                  </p>
                </div>
                <div className="p-3 rounded-xl border border-border bg-muted/20">
                  <p className="text-[10px] font-bold uppercase text-muted-foreground">Category</p>
                  <p className="text-xs font-bold text-foreground mt-0.5">
                    {selectedLeadDrawer.category || "Others"}
                  </p>
                </div>
                <div className="p-3 rounded-xl border border-border bg-muted/20">
                  <p className="text-[10px] font-bold uppercase text-muted-foreground">Expected Revenue</p>
                  <p className="text-xs font-bold text-emerald-600 mt-0.5">
                    {selectedLeadDrawer.expectedIncome || formatCurrency(selectedLeadDrawer.budget || 0)}
                  </p>
                </div>
              </div>

              {selectedLeadDrawer.remarks && (
                <div className="p-3 rounded-xl border border-border bg-muted/20">
                  <p className="text-[10px] font-bold uppercase text-muted-foreground">Remarks</p>
                  <p className="text-xs text-foreground mt-1 whitespace-pre-wrap">
                    "{selectedLeadDrawer.remarks}"
                  </p>
                </div>
              )}

              <div className="space-y-2">
                <FollowUpDialog
                  lead={selectedLeadDrawer}
                  userName={currentUserName}
                  trigger={
                    <Button variant="outline" className="w-full text-xs font-bold h-9">
                      <MessageSquare className="w-3.5 h-3.5 mr-1 text-emerald-600" />
                      View Follow-up History ({selectedLeadDrawer.followUps?.length || 0})
                    </Button>
                  }
                />
                {selectedLeadDrawer.status !== "Client Won" && (
                  <Button
                    onClick={() => {
                      setConvertingLead(selectedLeadDrawer);
                      setSelectedLeadDrawer(null);
                    }}
                    className="w-full bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-bold h-9"
                  >
                    Convert to Official Client 🏆
                  </Button>
                )}
              </div>
            </div>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
