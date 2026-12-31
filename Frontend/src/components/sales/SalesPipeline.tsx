import { useEffect, useMemo, useState } from "react";
import { Plus, LayoutGrid, Table2, Clock, FileText, Upload, X, ExternalLink, Loader2, ArrowUpRight } from "lucide-react";
import { SearchInput } from "@/components/common/SearchInput";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { api } from "@/lib/api";
import { formatCurrency, type Lead } from "./sales-data";
import { useSales } from "./SalesContext";
import { SearchableSelect } from "@/components/ui/select";
import { useSortableData } from "@/hooks/useSortableData";
import { SortableHeader } from "@/components/ui/sortable-header";

/* ─── Kanban Card ──────────────────────────────────────────────────────── */

function leadAmount(l: any): number {
  if (Number(l.budget)) return Number(l.budget);
  const ei = parseFloat(String(l.expectedIncome ?? l.expected_income ?? "").replace(/[^0-9.]/g, ""));
  if (ei) return ei;
  if (Number(l.dealValue ?? l.deal_value)) return Number(l.dealValue ?? l.deal_value);
  return 0;
}

function DealCard({
  lead,
  onOpenQuotation,
  onOpenLeadInLeads,
}: {
  lead: any;
  onOpenQuotation: (lead: any) => void;
  onOpenLeadInLeads?: (leadId: string) => void;
}) {
  const qNum = lead.quotationTitle || lead.quotation_title;
  const lid = lead.id || lead._id || "";
  return (
    <div
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("leadId", lid);
        e.dataTransfer.effectAllowed = "move";
      }}
      className="cursor-grab active:cursor-grabbing rounded-xl border border-border bg-white p-3 shadow-sm transition-all hover:border-emerald-300 hover:shadow-md"
    >
      <div className="flex items-start justify-between gap-1.5">
        <p className="text-sm font-semibold leading-snug truncate min-w-0" title={lead.company}>{lead.company}</p>
        {onOpenLeadInLeads && lid && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenLeadInLeads(lid);
            }}
            title="Open in Leads (View Follow-ups)"
            className="shrink-0 p-1 rounded-md text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors cursor-pointer"
          >
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
      <p className="mt-0.5 text-[11px] text-muted-foreground truncate">{lead.contact} · {lead.city || ""}</p>
      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground truncate min-w-0">{lead.owner || ""}</span>
        <span className="text-xs font-bold text-emerald-700">{formatCurrency(leadAmount(lead))}</span>
      </div>
      <div className="mt-2 pt-2 border-t border-border/40 flex items-center justify-between gap-1.5">
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onOpenQuotation(lead); }}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-primary/10 hover:bg-primary/20 text-primary text-[10px] font-bold cursor-pointer truncate max-w-[160px]"
          title={qNum ? `Linked: ${qNum}` : "Link or Create Quotation"}
        >
          <FileText className="w-2.5 h-2.5 shrink-0" />
          <span className="truncate">{qNum || "Link Quotation"}</span>
        </button>
        {(lead.paymentScreenshot || lead.payment_screenshot) && (
          <span className="text-[10px] font-bold text-emerald-600 bg-emerald-500/10 px-1.5 py-0.5 rounded">Paid Proof ✓</span>
        )}
      </div>
    </div>
  );
}

/* ─── Kanban Column ────────────────────────────────────────────────────── */

function KanbanColumn({ stage, color, items, onDropCard, onOpenQuotation, onOpenLeadInLeads }: { stage: string; color: string; items: Lead[]; onDropCard: (id: string, stage: string) => void; onOpenQuotation: (lead: any) => void; onOpenLeadInLeads?: (leadId: string) => void }) {
  const total = items.reduce((s, l) => s + leadAmount(l), 0);
  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
      }}
      onDrop={(e) => {
        e.preventDefault();
        const leadId = e.dataTransfer.getData("leadId");
        if (leadId) {
          onDropCard(leadId, stage);
        }
      }}
      className="flex w-[260px] shrink-0 flex-col rounded-2xl border border-border bg-muted/30 transition-colors hover:bg-muted/50"
    >
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: color }} />
        <span className="text-sm font-bold">{stage}</span>
        <span className="ml-auto rounded-full bg-muted px-2 py-0.5 text-[10px] font-bold">{items.length}</span>
      </div>
      <div className="flex-1 space-y-2 overflow-y-auto p-3" style={{ maxHeight: "calc(100dvh - 320px)" }}>
        {items.map((lead: any) => (
          <DealCard
            key={lead.id || lead._id}
            lead={lead}
            onOpenQuotation={onOpenQuotation}
            {...(onOpenLeadInLeads ? { onOpenLeadInLeads } : {})}
          />
        ))}
        {items.length === 0 && (
          <p className="py-6 text-center text-xs text-muted-foreground">No deals</p>
        )}
      </div>
      <div className="border-t border-border px-4 py-2">
        <p className="text-[10px] font-bold uppercase text-muted-foreground">
          Total: {formatCurrency(total)}
        </p>
      </div>
    </div>
  );
}

/* ─── Table View ───────────────────────────────────────────────────────── */

function TableView({ data, onStageChange, activeStages }: { data: Lead[]; onStageChange: (id: string, stage: string) => void; activeStages: string[] }) {
  const { stages } = useSales();
  const stageColor: Record<string, string> = {
    "New Lead": "bg-primary/10 text-primary",
    Contacted: "bg-violet-100 text-violet-700",
    Meeting: "bg-blue-100 text-blue-700",
    Demo: "bg-cyan-100 text-cyan-700",
    Proposal: "bg-amber-100 text-amber-700",
    Negotiation: "bg-orange-100 text-orange-700",
    Won: "bg-emerald-100 text-emerald-700",
    Lost: "bg-rose-100 text-rose-700",
  };

  const { items: sortedData, requestSort, sortConfig } = useSortableData(data);

  return (
    <div className="overflow-x-auto min-w-0 rounded-2xl border border-border">
      <table className="w-full text-sm min-w-[700px]">
        <thead>
          <tr className="border-b border-border bg-muted/50 text-xs font-bold uppercase tracking-wider text-muted-foreground">
            <SortableHeader label="Company" sortKey="company" currentSort={sortConfig} onSort={requestSort} className="px-4 py-3" />
            <SortableHeader label="Contact" sortKey="contact" currentSort={sortConfig} onSort={requestSort} className="px-4 py-3" />
            <SortableHeader label="Stage" sortKey="stage" currentSort={sortConfig} onSort={requestSort} className="px-4 py-3" />
            <SortableHeader label="Owner" sortKey="owner" currentSort={sortConfig} onSort={requestSort} className="px-4 py-3" />
            <SortableHeader label="Budget" sortKey="budget" currentSort={sortConfig} onSort={requestSort} className="px-4 py-3 text-right" />
            <SortableHeader label="AI Score" sortKey="aiScore" currentSort={sortConfig} onSort={requestSort} className="px-4 py-3 text-center" />
          </tr>
        </thead>
        <tbody>
          {sortedData.map((lead) => (
            <tr key={lead.id} className="border-b border-border transition-colors hover:bg-accent/50">
              <td className="px-4 py-3 font-medium">{lead.company}</td>
              <td className="px-4 py-3 text-muted-foreground">{lead.contact} · {lead.city || ""}</td>
              <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                <SearchableSelect
                  value={lead.stage || "New Lead"}
                  onChange={(val) => onStageChange(lead.id, val)}
                  options={Array.from(new Set([...stages, lead.stage || "New Lead"])).map((s) => ({ label: s, value: s }))}
                  className={cn(
                    "w-[120px] h-[30px] px-2 text-[10px] font-semibold",
                    stageColor[lead.stage || "New Lead"] || "bg-emerald-100 text-emerald-700"
                  )}
                />
              </td>
              <td className="px-4 py-3 text-muted-foreground">{lead.owner || ""}</td>
              <td className="px-4 py-3 text-right font-semibold">{formatCurrency(leadAmount(lead))}</td>
              <td className="px-4 py-3 text-center">
                <span className={cn(
                  "inline-flex h-7 w-7 items-center justify-center rounded-full text-[11px] font-bold",
                  (lead.aiScore ?? 0) >= 80 ? "bg-emerald-100 text-emerald-700" : (lead.aiScore ?? 0) >= 50 ? "bg-amber-100 text-amber-700" : "bg-rose-100 text-rose-700",
                )}>
                  {lead.aiScore ?? "—"}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TimelineView({ data }: { data: Lead[] }) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const sorted = useMemo(
    () => [...data].sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || "")),
    [data]
  );

  const getHistory = (lead: any) => lead.stage_history || lead.stageHistory || [];
  const getFollowUps = (lead: any) => lead.followUps || lead.follow_ups || [];

  return (
    <div className="space-y-2">
      {sorted.slice(0, 50).map((lead: any) => {
        const lid = lead.id || lead._id;
        const history = getHistory(lead);
        const fus = getFollowUps(lead);
        const isOpen = expandedId === lid;
        return (
          <div key={lid} className="rounded-xl border border-border bg-background overflow-hidden">
            <button onClick={() => setExpandedId(isOpen ? null : lid)} className="w-full flex items-center gap-3 p-3.5 text-left hover:bg-muted/40 transition-colors">
              <div className="h-8 w-8 rounded-full bg-emerald-100 text-emerald-700 grid place-items-center text-xs font-black shrink-0">
                {(lead.company || lead.contact || "L").slice(0, 1).toUpperCase()}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold truncate">{lead.company || lead.contact} <span className="text-[11px] font-semibold text-muted-foreground">· {lead.contact !== lead.company ? lead.contact : ""} {lead.phone ? `· ${lead.phone}` : ""}</span></p>
                <p className="text-[11px] text-muted-foreground">Current: <span className="font-bold text-foreground">{lead.stage || lead.status}</span> · {history.length} shifts · {fus.length} follow-ups · Owner: {lead.owner || "—"}</p>
              </div>
              <span className="text-[11px] font-bold text-emerald-700 shrink-0">{isOpen ? "Hide ▲" : "History ▼"}</span>
            </button>
            {isOpen && (
              <div className="border-t border-border bg-muted/20 p-4">
                <div className="space-y-0">
                  {history.length === 0 && (
                    <p className="text-xs text-muted-foreground italic pb-3">Created in {lead.stage || lead.status} on {lead.createdAt || lead.date || "—"}</p>
                  )}
                  {history.map((h: any, i: number) => (
                    <div key={i} className="flex gap-3">
                      <div className="flex flex-col items-center">
                        <div className={cn("h-3 w-3 rounded-full mt-1", i === history.length - 1 ? "bg-emerald-500" : "bg-blue-400")} />
                        {i < history.length - 1 + fus.length && <div className="w-px flex-1 bg-border min-h-[14px]" />}
                      </div>
                      <div className="pb-4">
                        <p className="text-[11px] text-muted-foreground">{h.changed_at ? String(h.changed_at).slice(0, 16).replace("T", " ") : "—"} · by {h.changed_by || "System"}</p>
                        <p className="mt-0.5 text-[13px] font-semibold">
                          {h.from_stage ? <><span className="text-muted-foreground line-through">{h.from_stage}</span><span className="mx-1.5 text-emerald-600">→</span></> : <span className="text-[10px] font-bold uppercase text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded mr-1.5">Created</span>}
                          <span className="text-foreground">{h.to_stage}</span>
                        </p>
                        {h.reason && <p className="text-[11px] text-muted-foreground italic">Reason: {h.reason}</p>}
                      </div>
                    </div>
                  ))}
                  {fus.map((f: any, i: number) => (
                    <div key={`fu-${i}`} className="flex gap-3">
                      <div className="flex flex-col items-center">
                        <div className="h-2.5 w-2.5 rounded-full bg-amber-400 mt-1" />
                        {i < fus.length - 1 && <div className="w-px flex-1 bg-border min-h-[12px]" />}
                      </div>
                      <div className="pb-3">
                        <p className="text-[11px] text-muted-foreground">{String(f.date || "").slice(0, 16).replace("T", " ")} · {f.action_type || f.actionType || "Follow-up"} · by {f.performedBy || lead.owner || "Rep"}</p>
                        <p className="text-xs">💬 {f.note}</p>
                        {(f.nextFollowUpDate || f.next_follow_up_date) && <p className="text-[11px] text-emerald-700 font-semibold">Next: {String(f.nextFollowUpDate || f.next_follow_up_date).slice(0, 16).replace("T", " ")}</p>}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        );
      })}
      {sorted.length === 0 && <p className="py-8 text-center text-xs text-muted-foreground">No leads for selected filters.</p>}
    </div>
  );
}

/* ─── Main Pipeline Component ──────────────────────────────────────────── */

export function SalesPipeline({
  onAction,
  setActive,
  onOpenLeadInLeads,
}: {
  onAction?: (action: string) => void;
  setActive?: (path: string) => void;
  onOpenLeadInLeads?: (leadId: string) => void;
}) {
  const { leads, stages, updateLead, salesSettings } = useSales();
  const [view, setView] = useState<"kanban" | "table" | "timeline">("kanban");
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [subCategoryFilter, setSubCategoryFilter] = useState("all");
  const [sourceFilter, setSourceFilter] = useState("all");
  const [subSourceFilter, setSubSourceFilter] = useState("all");
  const [dateFilter, setDateFilter] = useState<"all" | "today" | "this_month" | "last_month">("all");
  const [quoteModalLead, setQuoteModalLead] = useState<any | null>(null);
  const [quotations, setQuotations] = useState<any[]>([]);
  const [loadingQuotes, setLoadingQuotes] = useState(false);
  const [quoteSearch, setQuoteSearch] = useState("");
  const [wonUploadState, setWonUploadState] = useState<{ leadId: string; stage: string; company: string } | null>(null);
  const [wonScreenshotUrl, setWonScreenshotUrl] = useState("");
  const [uploadingShot, setUploadingShot] = useState(false);

  const openQuotationModal = async (lead: any) => {
    setQuoteModalLead(lead);
    setQuoteSearch("");
    setLoadingQuotes(true);
    try {
      const res: any = await api.get("/quotations?limit=100", { showLoader: false, showErrorToast: false });
      const list = Array.isArray(res) ? res : (res?.data || []);
      setQuotations(list);
    } catch {
      setQuotations([]);
    } finally {
      setLoadingQuotes(false);
    }
  };

  const handleLinkQuotation = async (q: any) => {
    if (!quoteModalLead) return;
    const lid = quoteModalLead.id || quoteModalLead._id;
    const qVal = Number(q.grand_total ?? q.total_amount ?? q.total ?? 0);
    const qTitle = `${q.quotation_number || "Quotation"} (${q.client_name || ""})`.trim();
    await updateLead(lid, {
      quotationId: String(q.id || q._id),
      quotationTitle: qTitle,
      quotationValue: qVal,
      dealValue: qVal || undefined,
      expectedIncome: qVal || undefined,
    } as any);
    toast.success(`Linked ${q.quotation_number || "Quotation"} (₹${qVal.toLocaleString("en-IN")})`);
    setQuoteModalLead(null);
  };

  const availableCategories = useMemo(() => {
    const fromSettings = (salesSettings?.categories || []).map((c: any) => c.name).filter(Boolean);
    return fromSettings.length > 0 ? fromSettings : Array.from(new Set(leads.map((l: any) => l.category || "Others")));
  }, [salesSettings, leads]);
  const availableSources = useMemo(() => {
    const fromSettings = salesSettings?.sources || [];
    return fromSettings.length > 0 ? fromSettings : Array.from(new Set(leads.map((l: any) => l.source || "Others")));
  }, [salesSettings, leads]);

  const availableFilterSubCategories = useMemo(() => {
    if (categoryFilter === "all") return [];
    return (salesSettings?.categories || []).find((c: any) => c.name === categoryFilter)?.subCategories || [];
  }, [salesSettings, categoryFilter]);

  const availableFilterSubSources = useMemo(() => {
    if (sourceFilter === "all") return [];
    return salesSettings?.source_sub_map?.[sourceFilter] || [];
  }, [salesSettings, sourceFilter]);

  useEffect(() => {
    setSubCategoryFilter("all");
  }, [categoryFilter]);

  useEffect(() => {
    setSubSourceFilter("all");
  }, [sourceFilter]);

  const handleStageChange = async (id: string, newStage: string) => {
    const leadObj: any = leads.find((l: any) => (l.id || l._id) === id);
    if (newStage.toLowerCase().includes("won") && !leadObj?.paymentScreenshot && !leadObj?.payment_screenshot) {
      setWonScreenshotUrl("");
      setWonUploadState({ leadId: id, stage: newStage, company: leadObj?.company || "Client" });
      return;
    }
    const updated = await updateLead(id, { stage: newStage, status: newStage } as any);
    if (updated) {
      toast.success("Stage updated", { description: `Lead moved to ${newStage}` });
    } else {
      toast.error("Failed to move stage");
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const todayStr = new Date().toISOString().split("T")[0] || "";
    const thisMonth = todayStr.slice(0, 7);
    const d = new Date(); d.setMonth(d.getMonth() - 1);
    const prevMonth = (d.toISOString().split("T")[0] || "").slice(0, 7);
    return leads.filter((l: any) => {
      if (q && !((l.company || "").toLowerCase().includes(q) || (l.contact || "").toLowerCase().includes(q) || (l.owner || "").toLowerCase().includes(q) || (l.phone || "").includes(q))) return false;
      if (categoryFilter !== "all" && (l.category || "Others") !== categoryFilter) return false;
      if (subCategoryFilter !== "all" && (l.subCategory || l.sub_category || "") !== subCategoryFilter) return false;
      if (sourceFilter !== "all" && String(l.source || "").toLowerCase() !== String(sourceFilter).toLowerCase()) return false;
      if (subSourceFilter !== "all" && String(l.subSource || l.sub_source || "").toLowerCase() !== String(subSourceFilter).toLowerCase()) return false;
      if (dateFilter !== "all") {
        const lDate = (l.date || (l.createdAt ? String(l.createdAt).split("T")[0] : "") || "") as string;
        if (dateFilter === "today" && lDate !== todayStr) return false;
        if (dateFilter === "this_month" && !lDate.startsWith(thisMonth)) return false;
        if (dateFilter === "last_month" && !lDate.startsWith(prevMonth)) return false;
      }
      return true;
    });
  }, [search, leads, categoryFilter, subCategoryFilter, sourceFilter, subSourceFilter, dateFilter]);

  // Active stages = settings order; resolve aliases (Lost <-> Client Lost, Won <-> Client Won) so lost/won leads never fall back to New Lead
  const activeStages = useMemo(() => {
    const list = stages.filter(Boolean);
    if (!list.some((s) => s.toLowerCase().includes("lost"))) list.push("Client Lost");
    return list;
  }, [stages]);

  const grouped = useMemo(() => {
    const map: Record<string, Lead[]> = {};
    for (const s of activeStages) map[s] = [];
    const fallback = activeStages[0] || "New Lead";
    const resolveStageKey = (rawStage: string): string => {
      if (!rawStage) return fallback;
      const exact = activeStages.find((s) => s === rawStage);
      if (exact) return exact;
      const low = rawStage.trim().toLowerCase();
      const ci = activeStages.find((s) => s.trim().toLowerCase() === low);
      if (ci) return ci;
      if (low.includes("lost")) {
        return activeStages.find((s) => s.toLowerCase().includes("lost")) || fallback;
      }
      if (low.includes("won")) {
        return activeStages.find((s) => s.toLowerCase().includes("won")) || fallback;
      }
      return fallback;
    };
    for (const l of filtered) {
      const raw = (l.stage || l.status || "").trim();
      const key = resolveStageKey(raw);
      if (!map[key]) {
        map[key] = [];
      }
      map[key]!.push(l);
    }
    return map;
  }, [filtered, activeStages]);

  const totalValue = filtered.reduce((s, l) => s + leadAmount(l), 0);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-black tracking-tight sm:text-3xl">Sales Pipeline</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {filtered.length} open opportunities · {formatCurrency(totalValue)} weighted pipeline value
        </p>
      </div>

      {/* Toolbar — search, filters, view toggle and Add Deal in one row (wraps on small screens) */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-full sm:w-auto sm:min-w-[200px] sm:flex-1 [&_input]:h-11 sm:[&_input]:h-10">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="Search deals…"
            containerClassName="sm:w-full md:w-full"
            className="w-full bg-background border-border shadow-none"
          />
        </div>

        <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} className="h-11 w-[calc(33.333%-0.34rem)] min-w-0 truncate sm:h-10 sm:w-auto sm:min-w-[130px] text-xs font-semibold border border-border rounded-xl px-2 sm:px-3 bg-background cursor-pointer">
          <option value="all">All Categories</option>
          {availableCategories.map((c: string) => <option key={c} value={c}>{c}</option>)}
        </select>
        {categoryFilter !== "all" && availableFilterSubCategories.length > 0 && (
          <select value={subCategoryFilter} onChange={(e) => setSubCategoryFilter(e.target.value)} className="h-11 w-[calc(33.333%-0.34rem)] min-w-0 truncate sm:h-10 sm:w-auto sm:min-w-[140px] text-xs font-semibold border border-border rounded-xl px-2 sm:px-3 bg-background cursor-pointer">
            <option value="all">All Sub-Categories</option>
            {availableFilterSubCategories.map((sc: string) => <option key={sc} value={sc}>{sc}</option>)}
          </select>
        )}
        <select value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)} className="h-11 w-[calc(33.333%-0.34rem)] min-w-0 truncate sm:h-10 sm:w-auto sm:min-w-[130px] text-xs font-semibold border border-border rounded-xl px-2 sm:px-3 bg-background cursor-pointer">
          <option value="all">All Sources</option>
          {availableSources.map((s: string) => <option key={s} value={s}>{s}</option>)}
        </select>
        {sourceFilter !== "all" && availableFilterSubSources.length > 0 && (
          <select value={subSourceFilter} onChange={(e) => setSubSourceFilter(e.target.value)} className="h-11 w-[calc(33.333%-0.34rem)] min-w-0 truncate sm:h-10 sm:w-auto sm:min-w-[140px] text-xs font-semibold border border-border rounded-xl px-2 sm:px-3 bg-background cursor-pointer">
            <option value="all">All Sub-Sources</option>
            {availableFilterSubSources.map((ss: string) => <option key={ss} value={ss}>{ss}</option>)}
          </select>
        )}
        <select value={dateFilter} onChange={(e) => setDateFilter(e.target.value as any)} className="h-11 w-[calc(33.333%-0.34rem)] min-w-0 truncate sm:h-10 sm:w-auto sm:min-w-[130px] text-xs font-semibold border border-border rounded-xl px-2 sm:px-3 bg-background cursor-pointer">
          <option value="all">All Dates</option>
          <option value="today">Today</option>
          <option value="this_month">This Month</option>
          <option value="last_month">Last Month</option>
        </select>
        {(categoryFilter !== "all" || subCategoryFilter !== "all" || sourceFilter !== "all" || subSourceFilter !== "all" || dateFilter !== "all") && (
          <button onClick={() => { setCategoryFilter("all"); setSubCategoryFilter("all"); setSourceFilter("all"); setSubSourceFilter("all"); setDateFilter("all"); }} className="h-11 sm:h-10 px-4 text-xs font-bold rounded-xl border border-border bg-muted/50 hover:bg-muted">Clear</button>
        )}

        <div className="flex w-full items-center gap-2 sm:w-auto">
          <div className="flex h-11 min-w-0 flex-1 items-center rounded-xl border border-border bg-muted/40 p-0.5 sm:h-10 sm:flex-none">
            {([
              ["kanban", LayoutGrid, "Kanban"],
              ["table", Table2, "Table"],
              ["timeline", Clock, "Timeline"],
            ] as const).map(([v, Icon, label]) => (
              <button
                key={v}
                onClick={() => setView(v)}
                className={cn(
                  "flex h-full flex-1 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition-colors whitespace-nowrap sm:flex-none sm:px-3",
                  view === v ? "bg-white text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" /> {label}
              </button>
            ))}
          </div>

          <button onClick={() => onAction?.("Add Lead")} className="flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 sm:h-10">
            <Plus className="h-4 w-4" /> Add Deal
          </button>
        </div>
      </div>

      {/* Content */}
      {view === "kanban" && (
        <div className="flex gap-4 overflow-x-auto pb-4 scrollbar-hide touch-pan-x min-w-0">
          {activeStages.map((stage) => {
            // Pick color dynamically if not in original pipelineStages
            const predefinedColor = ["#6366f1", "#8b5cf6", "#3b82f6", "#06b6d4", "#f59e0b", "#f97316", "#10b981", "#f43f5e"];
            const color = predefinedColor[activeStages.indexOf(stage) % predefinedColor.length] || "#6366f1";
            return (
              <KanbanColumn
                key={stage}
                stage={stage}
                color={color}
                items={grouped[stage] || []}
                onDropCard={handleStageChange}
                onOpenQuotation={openQuotationModal}
                {...(onOpenLeadInLeads ? { onOpenLeadInLeads } : {})}
              />
            );
          })}
        </div>
      )}

      {view === "table" && <TableView data={filtered} onStageChange={handleStageChange} activeStages={activeStages} />}

      {view === "timeline" && (
        <div className="rounded-2xl border border-border bg-card p-6">
          <TimelineView data={filtered} />
        </div>
      )}

      {/* Quotation Linker / Redirect Modal */}
      {quoteModalLead && (
        <div className="fixed inset-0 z-[400] flex items-center justify-center bg-black/55 backdrop-blur-sm p-4">
          <div className="w-full max-w-xl rounded-2xl border border-border bg-background shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-border bg-muted/20">
              <div>
                <h3 className="text-sm font-black text-foreground">Link / Create Quotation</h3>
                <p className="text-[11px] text-muted-foreground">{quoteModalLead.company}</p>
              </div>
              <button type="button" onClick={() => setQuoteModalLead(null)} className="p-1.5 rounded-lg hover:bg-muted cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={quoteSearch}
                  onChange={(e) => setQuoteSearch(e.target.value)}
                  placeholder="Search quotation number or client..."
                  className="flex-1 px-3 h-9 rounded-xl border border-border bg-muted/30 text-xs"
                />
                <button
                  type="button"
                  onClick={() => {
                    const company = quoteModalLead.company || "";
                    const phone = quoteModalLead.phone || "";
                    setQuoteModalLead(null);
                    const targetPath = `/invoice/quotation?create=1&client=${encodeURIComponent(company)}&phone=${encodeURIComponent(phone)}`;
                    if (setActive) {
                      setActive(targetPath);
                    } else {
                      window.dispatchEvent(new CustomEvent("navigate_tab", { detail: targetPath }));
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 h-9 rounded-xl bg-primary text-primary-foreground text-xs font-bold cursor-pointer shrink-0"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> Create / Open Quotations
                </button>
              </div>
              <div className="max-h-72 overflow-y-auto space-y-2">
                {loadingQuotes ? (
                  <p className="text-center py-6 text-xs text-muted-foreground">Loading quotations...</p>
                ) : quotations.filter((q) => {
                  const s = quoteSearch.trim().toLowerCase();
                  if (!s) return true;
                  return String(q.quotation_number || "").toLowerCase().includes(s) || String(q.client_name || "").toLowerCase().includes(s);
                }).length === 0 ? (
                  <p className="text-center py-6 text-xs text-muted-foreground">No quotations found.</p>
                ) : (
                  quotations
                    .filter((q) => {
                      const s = quoteSearch.trim().toLowerCase();
                      if (!s) return true;
                      return String(q.quotation_number || "").toLowerCase().includes(s) || String(q.client_name || "").toLowerCase().includes(s);
                    })
                    .map((q) => (
                      <div key={q.id || q._id} className="flex items-center justify-between gap-3 p-3 rounded-xl border border-border/60 bg-muted/20 hover:bg-muted/40">
                        <div>
                          <div className="text-xs font-bold text-foreground">{q.quotation_number || "Quotation"} • {q.client_name || "-"}</div>
                          <div className="text-[11px] text-muted-foreground">Status: {q.status || "Draft"} • ₹{Number(q.grand_total ?? q.total_amount ?? 0).toLocaleString("en-IN")}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleLinkQuotation(q)}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
                        >
                          Select
                        </button>
                      </div>
                    ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Mandatory Payment Screenshot Modal when moving to Won */}
      {wonUploadState && (
        <div className="fixed inset-0 z-[400] flex items-center justify-center bg-black/55 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl border border-border bg-background shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-border bg-emerald-500/10">
              <div>
                <h3 className="text-sm font-black text-foreground">Payment Screenshot Required</h3>
                <p className="text-[11px] text-muted-foreground">Upload payment proof before marking {wonUploadState.company} as {wonUploadState.stage}</p>
              </div>
              <button type="button" onClick={() => setWonUploadState(null)} className="p-1.5 rounded-lg hover:bg-muted cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <label className="flex flex-col items-center justify-center gap-2 p-5 rounded-2xl border-2 border-dashed border-border hover:border-primary/50 bg-muted/20 cursor-pointer">
                {uploadingShot ? <Loader2 className="w-6 h-6 animate-spin text-primary" /> : <Upload className="w-6 h-6 text-primary" />}
                <span className="text-xs font-bold text-foreground">
                  {wonScreenshotUrl ? "Screenshot uploaded ✓ (Click to replace)" : "Click to upload payment screenshot"}
                </span>
                <input
                  type="file"
                  accept="image/*,.pdf"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    setUploadingShot(true);
                    try {
                      const fd = new FormData();
                      fd.append("file", f);
                      const res: any = await api.post("/chat/upload", fd);
                      if (res?.url) {
                        setWonScreenshotUrl(res.url);
                        toast.success("Payment screenshot uploaded!");
                      }
                    } catch (err: any) {
                      toast.error(err?.message || "Upload failed");
                    } finally {
                      setUploadingShot(false);
                    }
                  }}
                />
              </label>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setWonUploadState(null)} className="px-4 py-2 rounded-xl border border-border text-xs font-bold cursor-pointer">Cancel</button>
                <button
                  type="button"
                  disabled={!wonScreenshotUrl || uploadingShot}
                  onClick={async () => {
                    const updated = await updateLead(wonUploadState.leadId, {
                      stage: wonUploadState.stage,
                      status: wonUploadState.stage,
                      paymentScreenshot: wonScreenshotUrl,
                    } as any);
                    if (updated) {
                      toast.success(`Marked ${wonUploadState.company} as ${wonUploadState.stage} with payment proof!`);
                    }
                    setWonUploadState(null);
                  }}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
                >
                  Confirm &amp; Mark Won
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
