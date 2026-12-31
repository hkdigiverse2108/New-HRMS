import { useState, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { ArrowLeft, Download, Send, Printer, User, FileText, Sparkles, Settings2, Loader2 } from "lucide-react";
import { formatDate } from "@/lib/utils";
import { SearchableSelect } from "@/components/ui/select";
import { DatePicker } from "@/components/ui/date-picker";
import { api } from "@/lib/api";
import { toast } from "@/lib/toast";
import { getApiUrl } from "@/lib/config";

interface EmployeeItem {
  id: string;
  name: string;
  role: string;
  department: string;
  joiningDate: string;
  salary?: string;
  email?: string;
  empCode?: string;
  phone?: string;
  address?: string;
  workLocation?: string;
  reportingManager?: string;
}

interface TemplateItem {
  id: string;
  name: string;
  category: string;
  content: string;
}

interface LetterheadConfig {
  enabled: boolean;
  companyName: string;
  tagline: string;
  logoUrl: string;
  headerImageUrl: string;
}

const DEFAULT_LETTERHEAD: LetterheadConfig = {
  enabled: true,
  companyName: "HariKrushn DigiVerse LLP",
  tagline: "Innovate • Transform • Grow",
  logoUrl: "",
  headerImageUrl: "",
};

// ─── A4 PAGINATION CONSTANTS & HELPERS (matched 1:1 with DocumentTemplates) ─
const A4_PAGE1_CONTENT_PX = 840;
const A4_PAGE_N_CONTENT_PX = 840;
const LINE_HEIGHT_PX = 19.5;

function estimateBlockHeight(html: string): number {
  const text = html.replace(/<[^>]*>/g, "");
  const lines = Math.max(1, Math.ceil(text.length / 84));
  const isTable = html.includes("<table");
  const isHeading = /<h[1-3]/i.test(html);
  const isList = /<[uo]l/i.test(html);
  const listItems = (html.match(/<li/gi) || []).length;

  if (isTable) {
    const rows = (html.match(/<tr/gi) || []).length || 1;
    return rows * 28 + 16;
  }
  if (isList) return listItems * LINE_HEIGHT_PX + 8;
  if (isHeading) return LINE_HEIGHT_PX * lines * 1.5 + 8;
  return lines * LINE_HEIGHT_PX + 6;
}

function hasVisibleContent(html: string): boolean {
  if (!html) return false;
  if (/<(img|table|hr)\b/i.test(html)) return true;
  const text = html
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/\u200B/g, "")
    .trim();
  return text.length > 0;
}

function parseHtmlToBlocks(html: string): string[] {
  if (!html || !html.trim()) return [];
  const blocks: string[] = [];

  let normalizedHtml = html
    .replace(/(?:<br\s*\/?>[\s]*){2,}/gi, "</p><p>")
    .replace(/\r?\n\r?\n/g, "</p><p>");

  if (
    !normalizedHtml.trim().startsWith("<p") &&
    !normalizedHtml.trim().startsWith("<h") &&
    !normalizedHtml.trim().startsWith("<ul") &&
    !normalizedHtml.trim().startsWith("<ol") &&
    !normalizedHtml.trim().startsWith("<table") &&
    !normalizedHtml.trim().startsWith("<div")
  ) {
    normalizedHtml = `<p>${normalizedHtml}</p>`;
  }

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(`<div>${normalizedHtml}</div>`, "text/html");
    const container = doc.body.firstElementChild;
    if (container && container.childNodes.length > 0) {
      for (const node of Array.from(container.childNodes)) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          const el = node as HTMLElement;
          const outer = el.outerHTML.trim();
          if (outer) blocks.push(outer);
        } else {
          const txt = (node.textContent || "").trim();
          if (txt) blocks.push(`<p>${txt}</p>`);
        }
      }
    }
  } catch (e) {
    if (html.trim()) blocks.push(html.trim());
  }
  return blocks;
}

function distributeBlocksToPages(blocks: string[]): string[] {
  if (blocks.length === 0) return [""];
  const trimmedBlocks = [...blocks];
  while (trimmedBlocks.length > 1 && !hasVisibleContent(trimmedBlocks[trimmedBlocks.length - 1] ?? "")) {
    trimmedBlocks.pop();
  }
  const pages: string[] = [];
  let pageHtml = "";
  let usedPx = 0;
  let maxPx = A4_PAGE1_CONTENT_PX;

  for (const block of trimmedBlocks) {
    const h = estimateBlockHeight(block);
    if (pageHtml && usedPx + h > maxPx && hasVisibleContent(block)) {
      pages.push(pageHtml);
      pageHtml = block;
      usedPx = h;
      maxPx = A4_PAGE_N_CONTENT_PX;
    } else {
      pageHtml += block;
      usedPx += h;
    }
  }
  if (pageHtml.trim() && (pages.length === 0 || hasVisibleContent(pageHtml))) {
    pages.push(pageHtml);
  }
  while (pages.length > 1 && !hasVisibleContent(pages[pages.length - 1] ?? "")) {
    pages.pop();
  }
  return pages.length > 0 ? pages : [""];
}

/** Shrinks the fixed-size A4 pages to the available width (via the --a4-scale CSS variable) so they never overflow small screens. */
const A4_WIDTH_PX = 794;
function A4Fit({ children, className }: { children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const cs = getComputedStyle(el);
      const inner = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      setScale(Math.min(1, inner / A4_WIDTH_PX));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref} className={className} style={{ "--a4-scale": scale } as React.CSSProperties}>
      {children}
    </div>
  );
}

export function DocumentGenerator({ onBack, activeTabPath }: { onBack?: () => void; activeTabPath?: string }) {
  const [employees, setEmployees] = useState<EmployeeItem[]>([]);
  const [templates, setTemplates] = useState<TemplateItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const [selectedEmpId, setSelectedEmpId] = useState("manual");
  const [selectedTempId, setSelectedTempId] = useState("");
  const [isExporting, setIsExporting] = useState(false);
  const [isSending, setIsSending] = useState(false);

  const [customVars, setCustomVars] = useState<Record<string, string>>({});
  const [userCustomKeys, setUserCustomKeys] = useState<string[]>([]);
  const [newCustomKey, setNewCustomKey] = useState("");
  const [newCustomValue, setNewCustomValue] = useState("");
  const [showAddCustomField, setShowAddCustomField] = useState(false);
  const [customBlankHtml, setCustomBlankHtml] = useState<string>("");
  const customBlankRef = useRef<HTMLDivElement | null>(null);
  const OTHER_BLANK_ID = "__other_blank__";

  // Per-generation content override for any template (never modifies saved DB template)
  const [isEditingContent, setIsEditingContent] = useState(false);
  const [customEditedHtml, setCustomEditedHtml] = useState<string | null>(null);
  const templateEditorRef = useRef<HTMLDivElement | null>(null);
  const blankSyncTimerRef = useRef<any>(null);

  useEffect(() => {
    setIsEditingContent(false);
    setCustomEditedHtml(null);
  }, [selectedTempId]);

  // Letterhead State
  const [letterhead, setLetterhead] = useState<LetterheadConfig>(() => {
    if (typeof window !== "undefined") {
      const stored = localStorage.getItem("document_letterhead_config");
      if (stored) {
        try { return JSON.parse(stored); } catch (e) { }
      }
    }
    return DEFAULT_LETTERHEAD;
  });

  const settingsLetterheadRef = useRef<string>("");

  useEffect(() => {
    const handleSync = () => {
      if (typeof window !== "undefined") {
        const stored = localStorage.getItem("document_letterhead_config");
        if (stored) {
          try {
            const parsed = JSON.parse(stored);
            // Keep the Admin Settings letterhead if one was loaded
            setLetterhead((prev) => ({ ...parsed, headerImageUrl: settingsLetterheadRef.current || parsed.headerImageUrl }));
          } catch (e) { }
        }
      }
    };
    handleSync();
    window.addEventListener("storage", handleSync);
    window.addEventListener("focus", handleSync);
    return () => {
      window.removeEventListener("storage", handleSync);
      window.removeEventListener("focus", handleSync);
    };
  }, []);

  // Company letterhead uploaded in Admin Settings takes priority over the local default
  useEffect(() => {
    const loadSettingsLetterhead = async () => {
      try {
        const res = await api.get<any>("/settings", { showLoader: false, showErrorToast: false });
        const url: string | null = res?.letterhead_url || null;
        if (!url) return;
        const full = /^(https?:|data:)/.test(url)
          ? url
          : `${getApiUrl().replace(/\/+$/, "")}${url.startsWith("/") ? "" : "/"}${url}`;
        settingsLetterheadRef.current = full;
        setLetterhead((prev) => ({ ...prev, enabled: true, headerImageUrl: full }));
      } catch (e) {
        console.warn("Failed to load company letterhead from settings", e);
      }
    };
    loadSettingsLetterhead();
  }, []);

  // Fetch templates and employees from backend API
  useEffect(() => {
    const fetchData = async () => {
      setIsLoading(true);
      try {
        const [tempRes, empRes] = await Promise.all([
          api.get("/document-templates", { showLoader: false, showErrorToast: false }).catch(() => []),
          api.get("/employees?limit=1000", { showLoader: false, showErrorToast: false }).catch(() => [])
        ]);

        // Process templates
        const rawTemplates = Array.isArray(tempRes) ? tempRes : tempRes?.items || tempRes?.data || [];
        const mappedTemplates: TemplateItem[] = rawTemplates.map((t: any) => ({
          id: String(t._id || t.id),
          name: t.template_name || t.name || "Untitled Template",
          category: t.category || "General",
          content: t.content || "",
        }));
        setTemplates(mappedTemplates);

        // Process employees (only active & non-deleted)
        const rawEmps = Array.isArray(empRes) ? empRes : empRes?.items || empRes?.data || [];
        const activeEmps = rawEmps.filter((e: any) => 
          !e.work_details?.is_block && 
          !e.work_details?.is_delete && 
          !e.is_deleted && 
          e.work_details?.status !== "Inactive"
        );
        const empNameById = new Map<string, string>();
        activeEmps.forEach((e: any) => {
          const p = e.personal_info || {};
          const fullName = [p.first_name, p.middle_name, p.last_name].filter(Boolean).join(" ")
            || [e.first_name, e.last_name].filter(Boolean).join(" ")
            || e.name
            || p.email_address
            || e.email
            || "";
          const idKey = String(e._id || e.id || e.employee_id || "");
          if (idKey && fullName) empNameById.set(idKey, fullName);
        });
        const mappedEmps: EmployeeItem[] = activeEmps.map((e: any) => {
          const p = e.personal_info || {};
          const w = e.work_details || {};
          const c = e.compensation || {};
          const empCode = e.employee_id || e.emp_code || w.employee_id || "";
          const fullName = [p.first_name, p.middle_name, p.last_name].filter(Boolean).join(" ")
            || [e.first_name, e.last_name].filter(Boolean).join(" ")
            || e.name
            || p.email_address
            || e.email
            || "Unnamed Employee";

          const roleName = w.designation || e.designation || w.system_role || e.role || "Employee";
          const rawReportsTo = String(w.reports_to || e.reports_to || "").trim();
          const reportingManagerName = rawReportsTo ? (empNameById.get(rawReportsTo) || rawReportsTo) : "";

          return {
            id: String(e._id || e.id || e.employee_id),
            empCode: empCode,
            name: fullName,
            role: roleName,
            department: w.department || e.department || "General",
            joiningDate: w.joining_date || e.joining_date || new Date().toISOString().split("T")[0],
            salary: c.ctc || c.monthly_salary || e.salary || "",
            email: p.email_address || e.email || "",
            phone: p.phone_number || e.phone || "",
            address: p.current_address || p.permanent_address || e.address || "",
            workLocation: w.work_location || e.work_location || "Head Office",
            reportingManager: reportingManagerName,
          };
        });
        setEmployees(mappedEmps);

        // Auto select first template if available
        if (mappedTemplates.length > 0 && !selectedTempId && mappedTemplates[0]) {
          setSelectedTempId(mappedTemplates[0].id);
        }
      } catch (err: any) {
        console.error("Failed to load Document Generator data:", err);
        toast.error("Failed to load templates or employee list");
      } finally {
        setIsLoading(false);
      }
    };

    fetchData();
  }, []);

  // Auto select template & employee from URL parameters (e.g. when coming from Letter Requests)
  useEffect(() => {
    let searchStr = "";
    if (activeTabPath && activeTabPath.includes("?")) {
      searchStr = activeTabPath.slice(activeTabPath.indexOf("?"));
    } else if (typeof window !== "undefined" && window.location.search) {
      searchStr = window.location.search;
    }

    if (!searchStr) return;

    const searchParams = new URLSearchParams(searchStr);
    const paramEmpId = searchParams.get("empId");
    const paramTempId = searchParams.get("tempId");
    const paramLetterType = searchParams.get("letterType");

    if (paramEmpId && employees.length > 0) {
      const qEmp = paramEmpId.toLowerCase().trim();
      const matchedEmp = employees.find((e) => {
        const eId = (e.id || "").toLowerCase().trim();
        const eCode = (e.empCode || "").toLowerCase().trim();
        const eName = (e.name || "").toLowerCase().trim();
        return eId === qEmp || eCode === qEmp || (qEmp.length > 2 && eName.includes(qEmp));
      });
      if (matchedEmp) {
        setSelectedEmpId(matchedEmp.id);
      }
    }

    if (paramTempId && templates.some((t) => t.id === paramTempId)) {
      setSelectedTempId(paramTempId);
    } else if (paramLetterType && templates.length > 0) {
      const q = paramLetterType.toLowerCase().trim();
      const matchedTemp = templates.find((t) => {
        const tName = (t.name || "").toLowerCase().trim();
        return tName === q || tName.includes(q) || q.includes(tName);
      });
      if (matchedTemp) {
        setSelectedTempId(matchedTemp.id);
      }
    }
  }, [employees, templates, activeTabPath]);

  const selectedEmp = useMemo(() => employees.find((e) => e.id === selectedEmpId), [employees, selectedEmpId]);
  const selectedTemp = useMemo(() => {
    if (selectedTempId === OTHER_BLANK_ID) {
      return {
        id: OTHER_BLANK_ID,
        name: "Other (Blank Letterhead — Custom Paste)",
        category: "Custom",
        content: customBlankHtml,
      } as TemplateItem;
    }
    return templates.find((t) => t.id === selectedTempId);
  }, [templates, selectedTempId, customBlankHtml]);

  // Helper to fetch or resolve variable value (with smart normalization)
  const getVarValue = (varKey: string) => {
    if (customVars[varKey] !== undefined) return customVars[varKey];

    if (selectedEmpId !== "manual" && selectedEmp) {
      const norm = varKey.toLowerCase().replace(/[\s_-]+/g, "");
      if (["employeename", "candidatename", "name", "empname", "emp_name", "employee", "candidate", "fullname", "full_name"].includes(norm)) return selectedEmp.name;
      if (["employeecode", "empcode", "code", "employeeid", "empid"].includes(norm)) return selectedEmp.empCode || selectedEmp.id;
      if (["designation", "role", "position"].includes(norm)) return selectedEmp.role;
      if (["department", "dept"].includes(norm)) return selectedEmp.department;
      if (["joiningdate", "dateofjoining", "doj"].includes(norm)) return selectedEmp.joiningDate;
      if (["salary", "monthlysalary", "ctc"].includes(norm)) return selectedEmp.salary;
      if (["email", "emailaddress"].includes(norm)) return selectedEmp.email || "";
      if (["phone", "phonenumber", "mobile"].includes(norm)) return selectedEmp.phone || "";
      if (["address", "currentaddress", "permanentaddress"].includes(norm)) return selectedEmp.address || "";
      if (["worklocation", "location", "office"].includes(norm)) return selectedEmp.workLocation || "Head Office";
      if (["reportingmanager", "reportsto", "manager", "managername"].includes(norm)) return selectedEmp.reportingManager || "";
      if (["signature", "employeesignature", "emp_signature", "signatorysignature", "signatory_signature"].includes(norm)) {
        const sig = (selectedEmp as any).signature || (selectedEmp as any).signature_url || (typeof window !== "undefined" ? localStorage.getItem(`user_signature_${selectedEmp.id}`) : "") || "";
        if (sig) {
          return `<img src="${sig}" alt="Signature" style="max-height: 48px; width: auto; object-fit: contain; display: inline-block; vertical-align: middle; margin-top: 4px;" />`;
        }
      }
    }

    const normKey = varKey.toLowerCase().replace(/[\s_-]+/g, "");
    if (["companyname", "company"].includes(normKey)) return letterhead.companyName || "HariKrushn DigiVerse LLP";
    if (["date", "today", "issuedate", "letterdate"].includes(normKey)) return new Date().toISOString().split("T")[0];

    return "";
  };

  // Populate customVars automatically when employee or template is selected
  useEffect(() => {
    if (!selectedTemp?.content) return;
    const matches = selectedTemp.content.match(/{{([a-zA-Z0-9_]+)}}/g);
    if (!matches) return;
    const extracted: string[] = Array.from(new Set(matches.map((m: string) => m.replace(/[{}]/g, "").trim())));

    const nextVars: Record<string, string> = {};
    const today = new Date().toISOString().split("T")[0];

    extracted.forEach((key) => {
      const norm = key.toLowerCase().replace(/[\s_-]+/g, "");
      if (selectedEmpId !== "manual" && selectedEmp) {
        if (["employeename", "candidatename", "name", "empname", "emp_name", "employee", "candidate", "fullname", "full_name"].includes(norm)) {
          nextVars[key] = selectedEmp.name;
        } else if (["employeecode", "empcode", "code", "employeeid", "empid"].includes(norm)) {
          nextVars[key] = selectedEmp.empCode || selectedEmp.id;
        } else if (["designation", "role", "position"].includes(norm)) {
          nextVars[key] = selectedEmp.role;
        } else if (["department", "dept"].includes(norm)) {
          nextVars[key] = selectedEmp.department;
        } else if (["joiningdate", "dateofjoining", "doj"].includes(norm)) {
          nextVars[key] = selectedEmp.joiningDate;
        } else if (["salary", "monthlysalary", "ctc"].includes(norm)) {
          nextVars[key] = selectedEmp.salary || "";
        } else if (["email", "emailaddress"].includes(norm)) {
          nextVars[key] = selectedEmp.email || "";
        } else if (["phone", "phonenumber", "mobile"].includes(norm)) {
          nextVars[key] = selectedEmp.phone || "";
        } else if (["address", "currentaddress", "permanentaddress"].includes(norm)) {
          nextVars[key] = selectedEmp.address || "";
        } else if (["worklocation", "location", "office"].includes(norm)) {
          nextVars[key] = selectedEmp.workLocation || "Head Office";
        } else if (["reportingmanager", "reportsto", "manager", "managername"].includes(norm)) {
          nextVars[key] = selectedEmp.reportingManager || "";
        }
      }

      if (["companyname", "company"].includes(norm)) {
        nextVars[key] = letterhead.companyName || "HariKrushn DigiVerse LLP";
      }
      if (["date", "today", "issuedate", "letterdate"].includes(norm)) {
        nextVars[key] = today || "";
      }
    });

    setCustomVars((prev) => {
      const isSame = Object.keys(nextVars).every((k) => prev[k] === nextVars[k]);
      if (isSame && Object.keys(prev).length === Object.keys(nextVars).length) {
        return prev;
      }
      return { ...nextVars, ...prev };
    });
  }, [selectedEmpId, selectedEmp, selectedTempId, letterhead.companyName]);

  const isDateField = (key: string): boolean => {
    const norm = key.toLowerCase().replace(/[\s_-]+/g, "");
    return norm.includes("date") || norm === "doj" || norm === "today" || norm === "effectivefrom" || norm === "validtill";
  };

  const formatDateDDMMYYYY = (val: string): string => {
    if (!val) return "";
    const trimmed = val.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return formatDate(trimmed);
    }
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
      return formatDate(trimmed.slice(0, 10));
    }
    return trimmed;
  };

  // Extract variables dynamically ONLY from active content (hides fields whose lines were removed in Edit Content)
  const templatePlaceholders = useMemo(() => {
    if (!selectedTemp?.content) return userCustomKeys;
    const matches = selectedTemp.content.match(/{{([a-zA-Z0-9_]+)}}/g);
    let extracted: string[] = matches
      ? Array.from(new Set(matches.map((m: string) => m.replace(/[{}]/g, "").trim())))
      : [];

    if (customEditedHtml !== null && selectedTempId !== OTHER_BLANK_ID) {
      const plain = customEditedHtml.replace(/<[^>]*>/g, " ");
      extracted = extracted.filter((k) => {
        if (customEditedHtml.includes(`{{${k}}}`) || plain.includes(`[${k}]`)) return true;
        const val = getVarValue(k);
        if (val && plain.includes(isDateField(k) ? formatDateDDMMYYYY(val) : val)) return true;
        return false;
      });
    }

    return Array.from(new Set([...extracted, ...userCustomKeys]));
  }, [selectedTemp, userCustomKeys, customEditedHtml, selectedTempId, customVars, selectedEmp]);

  const formatValueForDateInput = (val: string): string => {
    if (!val) return "";
    const trimmed = val.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    if (/^\d{2}-\d{2}-\d{4}$/.test(trimmed)) {
      const [d, m, y] = trimmed.split("-");
      return `${y}-${m}-${d}`;
    }
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
      return trimmed.slice(0, 10);
    }
    return "";
  };

  const previewContent = useMemo(() => {
    const baseContent =
      customEditedHtml !== null && selectedTempId !== OTHER_BLANK_ID
        ? customEditedHtml
        : selectedTemp?.content || "";
    if (!baseContent) return "";
    let content = baseContent;

    // Replace {{key}} placeholders
    content = content.replace(/{{([^}]+)}}/g, (_match: string, rawKey: string) => {
      const key = rawKey.trim();
      const val = getVarValue(key);
      if (val !== undefined && val !== "") {
        return isDateField(key) ? formatDateDDMMYYYY(val) : val;
      }
      return `[${key}]`;
    });

    // Also replace [key] placeholders in edited content if user fills sidebar fields after editing
    if (customEditedHtml !== null && selectedTempId !== OTHER_BLANK_ID) {
      content = content.replace(/\[([a-zA-Z0-9_]+)\]/g, (full: string, rawKey: string) => {
        const key = rawKey.trim();
        const val = getVarValue(key);
        if (val !== undefined && val !== "") {
          return isDateField(key) ? formatDateDDMMYYYY(val) : val;
        }
        return full;
      });
    }

    // Format page breaks cleanly for preview
    content = content.replace(
      /(<hr\s*class="[^"]*page-break[^"]*"[^>]*>|<div\s*class="[^"]*page-break[^"]*"[^>]*><\/div>|<!--\s*pagebreak\s*-->|{{page_break}})/gi,
      `<div class="page-break my-8 py-4 border-t-2 border-dashed border-slate-300 relative flex items-center justify-center text-center select-none"><span class="bg-slate-100 text-slate-500 font-mono text-[10px] uppercase font-bold px-3 py-1 rounded-full border border-slate-300 shadow-xs flex items-center gap-1.5"><svg class="w-3 h-3 text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg> A4 Page Break (Next Page)</span></div>`
    );

    return content;
  }, [selectedTemp, customVars, selectedEmpId, selectedEmp, customEditedHtml, selectedTempId]);

  const handleVarChange = (key: string, val: string) => {
    setCustomVars((prev) => ({ ...prev, [key]: val }));
  };

  const handleAddCustomField = () => {
    if (!newCustomKey.trim()) return;
    const cleanKey = newCustomKey.trim().replace(/\s+/g, "_");
    setUserCustomKeys((prev) => Array.from(new Set([...prev, cleanKey])));
    setCustomVars((prev) => ({ ...prev, [cleanKey]: newCustomValue.trim() }));
    setNewCustomKey("");
    setNewCustomValue("");
    setShowAddCustomField(false);
    toast.success(`Field "{{${cleanKey}}}" added!`);
  };

  const pageSections = useMemo(() => {
    if (!previewContent) return [""];

    // 1. Check for explicit page break markers first
    if (/(?:<hr\s*class="[^"]*page-break[^"]*"[^>]*>|<div\s*class="[^"]*page-break[^"]*"[^>]*><\/div>|<!--\s*pagebreak\s*-->|{{page_break}}|<p[^>]*style="[^"]*page-break-before:\s*always[^"]*"[^>]*>)/gi.test(previewContent)) {
      const explicitPages = previewContent
        .split(/(?:<hr\s*class="[^"]*page-break[^"]*"[^>]*>|<div\s*class="[^"]*page-break[^"]*"[^>]*><\/div>|<!--\s*pagebreak\s*-->|{{page_break}}|<p[^>]*style="[^"]*page-break-before:\s*always[^"]*"[^>]*>)/gi)
        .map((p) => p.trim())
        .filter(Boolean);
      if (explicitPages.length > 1) {
        return explicitPages;
      }
    }

    // 2. Auto-paginate based on pixel height estimation matching DocumentTemplates
    const blocks = parseHtmlToBlocks(previewContent);
    return distributeBlocksToPages(blocks);
  }, [previewContent]);

  const commitInlineEditIfOpen = async (): Promise<boolean> => {
    if (isEditingContent && templateEditorRef.current) {
      setCustomEditedHtml(templateEditorRef.current.innerHTML);
      setIsEditingContent(false);
      await new Promise((r) => setTimeout(r, 90));
      return true;
    }
    return false;
  };

  const handlePrint = async () => {
    if (!selectedTemp) return;
    await commitInlineEditIfOpen();
    const printWindow = window.open("", "_blank");
    if (!printWindow) return;

    let letterheadHTML = "";
    if (letterhead.enabled) {
      if (letterhead.headerImageUrl) {
        letterheadHTML = `
          <div style="width: 100%; margin: 0 0 16px 0; padding: 0; overflow: hidden; background: #ffffff;">
            <img src="${letterhead.headerImageUrl}" style="width: 100%; max-width: 100%; height: auto; display: block;" />
          </div>
        `;
      } else {
        letterheadHTML = `
          <div style="position: relative; width: 100%; margin: 0 0 20px 0; padding: 12px 32px; border-bottom: 1px solid #e2e8f0; display: flex; align-items: center; justify-content: space-between; box-sizing: border-box; background: #ffffff;">
            <div style="display: flex; align-items: center; gap: 14px;">
              ${letterhead.logoUrl
            ? `<img src="${letterhead.logoUrl}" style="height: 44px; width: auto; display: block;" />`
            : `<div style="width: 44px; height: 44px; border-radius: 12px; background: #0f2552; color: white; display: flex; align-items: center; justify-content: center; font-weight: 900; font-size: 18px;">${letterhead.companyName ? letterhead.companyName.charAt(0) : "HK"}</div>`
          }
              <div>
                <div style="font-size: 20px; font-weight: 900; color: #0f2552; line-height: 1.15;">${letterhead.companyName || "HariKrushn DigiVerse LLP"}</div>
                <div style="font-size: 12px; font-weight: 700; color: #16a34a; margin-top: 3px;"><span style="color: #0f2552;">|</span> ${letterhead.tagline || "Innovate • Transform • Grow"}</div>
              </div>
            </div>
          </div>
        `;
      }
    }

    const printablePagesHTML = pageSections.map((sectionHtml) => {
      const cleanSection = sectionHtml
        .replace(/class="bg-primary\/15[^"]*"/g, 'style="font-weight: bold; color: #0284c7;"')
        .replace(/class="bg-rose-500\/15[^"]*"/g, 'style="font-weight: bold; color: #e11d48;"');

      return `
        <div class="print-page">
          ${letterheadHTML}
          <div class="print-body">
            <div class="document-preview-body">
              ${cleanSection}
            </div>
          </div>
        </div>
      `;
    }).join("");

    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>${selectedTemp.name} - ${selectedEmp?.name || customVars["employee_name"] || customVars["candidate_name"] || "Document"}</title>
          <style>
            @page {
              size: A4 portrait;
              margin: 0;
            }
            * {
              box-sizing: border-box;
            }
            html, body {
              font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
              margin: 0;
              padding: 0;
              color: #1e293b;
              line-height: 1.48;
              font-size: 10pt;
              background: #f1f5f9;
              -webkit-print-color-adjust: exact;
              print-color-adjust: exact;
            }
            .content {
              width: 100%;
              margin: 0 auto;
            }
            .print-page {
              width: 210mm;
              min-height: 296mm;
              margin: 12px auto;
              background: #ffffff;
              overflow: hidden;
            }
            .print-body {
              padding: 0.75rem 2rem 1.5rem 2rem;
            }
            .document-preview-body {
              font-size: 10pt;
              line-height: 1.4;
              color: #1e293b;
              padding: 0.75rem 1rem;
              text-align: left;
              word-break: break-word;
            }
            .document-preview-body p {
              margin-top: 0.2rem;
              margin-bottom: 0.35rem;
              line-height: 1.4;
              font-size: 10pt;
              color: #1e293b;
            }
            .document-preview-body > p:first-child strong:only-child {
              display: block;
              font-size: 12.5pt;
              letter-spacing: 0.03em;
              color: #0f172a;
              margin-bottom: 0.35rem;
            }
            .document-preview-body p:empty {
              margin-bottom: 0.15rem;
              min-height: 1.4em;
            }
            .document-preview-body h1 {
              font-size: 1.3rem; font-weight: 800;
              margin: 0.75rem 0 0.35rem; color: #0f172a; line-height: 1.3;
              page-break-after: avoid; break-after: avoid;
            }
            .document-preview-body h2 {
              font-size: 1.1rem; font-weight: 800;
              margin: 0.65rem 0 0.3rem; color: #0f172a; line-height: 1.35;
              page-break-after: avoid; break-after: avoid;
            }
            .document-preview-body h3 {
              font-size: 0.95rem; font-weight: 700;
              margin: 0.55rem 0 0.25rem; color: #0f172a; line-height: 1.4;
              page-break-after: avoid; break-after: avoid;
            }
            .document-preview-body ul {
              list-style-type: disc;
              margin: 0.25rem 0 0.45rem;
              padding-left: 1.5rem;
            }
            .document-preview-body ol {
              list-style-type: decimal;
              margin: 0.25rem 0 0.45rem;
              padding-left: 1.5rem;
            }
            .document-preview-body li {
              display: list-item;
              margin-bottom: 0.18rem;
              font-size: 10pt;
              line-height: 1.45;
            }
            .document-preview-body a {
              color: #0284c7;
              text-decoration: underline;
            }
            .document-preview-body strong, .document-preview-body b {
              font-weight: 700;
              color: #0f172a;
            }
            .document-preview-body table {
              width: 100%;
              border-collapse: collapse;
              margin: 0.5rem 0;
              font-size: 9pt;
            }
            .document-preview-body td, .document-preview-body th {
              border: 1px solid #cbd5e1;
              padding: 0.25rem 0.5rem;
              text-align: left;
            }
            .document-preview-body th {
              background: #f1f5f9;
              font-weight: 700;
            }
            .page-break {
              page-break-before: always !important;
              break-before: page !important;
              clear: both;
              height: 0;
              margin: 0;
              padding: 0;
              border: none;
            }
            .page-break span {
              display: none !important;
            }
            @media print {
              html, body {
                width: 210mm;
                margin: 0 !important;
                padding: 0 !important;
                background: #ffffff !important;
              }
              .print-page {
                width: 210mm;
                min-height: 296mm;
                margin: 0 !important;
                page-break-after: always;
                break-after: page;
              }
              .print-page:last-child {
                page-break-after: auto;
                break-after: auto;
              }
            }
          </style>
        </head>
        <body>
          <div class="content">
            ${printablePagesHTML}
          </div>
          <script>
            (function() {
              function triggerPrint() {
                window.focus();
                window.print();
              }
              var imgs = Array.prototype.slice.call(document.images || []);
              if (imgs.length === 0) {
                setTimeout(triggerPrint, 150);
              } else {
                var loaded = 0;
                var done = false;
                function check() {
                  if (done) return;
                  loaded++;
                  if (loaded >= imgs.length) {
                    done = true;
                    setTimeout(triggerPrint, 100);
                  }
                }
                imgs.forEach(function(img) {
                  if (img.complete) check();
                  else {
                    img.addEventListener('load', check);
                    img.addEventListener('error', check);
                  }
                });
                setTimeout(function() {
                  if (!done) { done = true; triggerPrint(); }
                }, 2000);
              }
              window.onafterprint = function() { window.close(); };
            })();
          </script>
        </body>
      </html>
    `);
    printWindow.document.close();
  };

  const handleExportPDF = async () => {
    if (!selectedTemp || isExporting) return;
    setIsExporting(true);
    await commitInlineEditIfOpen();

    const cleanName = (s: string) => s.replace(/[\\/:*?"<>|_]+/g, " ").replace(/\s+/g, " ").trim();
    const docName = cleanName(selectedTemp.name);
    const rawEmpName =
      selectedEmp?.name ||
      customVars["employee_name"] ||
      customVars["candidate_name"] ||
      customVars["client_name"] ||
      "";
    const empNameStr = rawEmpName ? cleanName(rawEmpName) : "Document";
    const fileName = `${docName} - ${empNameStr}.pdf`;

    const originalBodyStyle = document.body.style.cssText;
    const originalHtmlStyle = document.documentElement.style.cssText;
    const scrollX = window.scrollX;
    const scrollY = window.scrollY;

    let container: HTMLDivElement | null = null;

    // html2canvas can't read modern CSS colors (Tailwind v4 uses oklch). Instead of stripping the
    // styles (which made the PDF look different from the preview), each such color is converted to rgba.
    const colorCanvas = document.createElement("canvas");
    colorCanvas.width = colorCanvas.height = 1;
    const colorCtx = colorCanvas.getContext("2d", { willReadFrequently: true });
    const colorCache = new Map<string, string>();
    const toRgba = (cssColor: string) => {
      const cached = colorCache.get(cssColor);
      if (cached) return cached;
      let out = "rgba(0, 0, 0, 0)";
      if (colorCtx) {
        colorCtx.clearRect(0, 0, 1, 1);
        colorCtx.fillStyle = "rgba(0, 0, 0, 0)";
        colorCtx.fillStyle = cssColor;
        colorCtx.fillRect(0, 0, 1, 1);
        const [r = 0, g = 0, b = 0, a = 0] = colorCtx.getImageData(0, 0, 1, 1).data;
        out = `rgba(${r}, ${g}, ${b}, ${+(a / 255).toFixed(3)})`;
      }
      colorCache.set(cssColor, out);
      return out;
    };
    const UNSUPPORTED_COLOR = /\b(oklch|oklab|lch|lab|color-mix|color)\(/i;
    // Replace every unsupported color function inside a value (e.g. inside box-shadow or gradients)
    const convertColors = (value: string) => {
      let result = "";
      let i = 0;
      const re = /\b(oklch|oklab|lch|lab|color-mix|color)\(/gi;
      let m: RegExpExecArray | null;
      while ((m = re.exec(value))) {
        let depth = 0;
        let end = m.index + m[0].length - 1;
        for (; end < value.length; end++) {
          if (value[end] === "(") depth++;
          else if (value[end] === ")" && --depth === 0) break;
        }
        result += value.slice(i, m.index) + toRgba(value.slice(m.index, end + 1));
        i = end + 1;
        re.lastIndex = i;
      }
      return result + value.slice(i);
    };
    const COLOR_PROPS = [
      "color", "background-color", "background-image",
      "border-top-color", "border-right-color", "border-bottom-color", "border-left-color",
      "outline-color", "text-decoration-color", "text-shadow", "box-shadow", "-webkit-text-stroke-color",
    ];
    const inlineSafeColors = (el: Element, view: Window) => {
      const cs = view.getComputedStyle(el);
      const style = (el as HTMLElement).style;
      if (!style) return;
      for (const prop of COLOR_PROPS) {
        const v = cs.getPropertyValue(prop);
        if (v && UNSUPPORTED_COLOR.test(v)) style.setProperty(prop, convertColors(v), "important");
      }
    };

    const waitForImages = (root: HTMLElement) =>
      Promise.all(
        Array.from(root.querySelectorAll("img")).map(async (img) => {
          const src = img.getAttribute("src") || "";
          if (src && !src.startsWith("data:") && !src.startsWith("blob:")) {
            try {
              const resp = await fetch(src, { mode: "cors", cache: "no-store" });
              if (resp.ok) {
                const blob = await resp.blob();
                const dataUrl = await new Promise<string>((resolve, reject) => {
                  const reader = new FileReader();
                  reader.onload = () => resolve(String(reader.result || ""));
                  reader.onerror = () => reject(new Error("read error"));
                  reader.readAsDataURL(blob);
                });
                if (dataUrl) {
                  img.removeAttribute("crossorigin");
                  img.src = dataUrl;
                }
              }
            } catch {
              // Fall back to existing src if fetch is blocked
            }
          }
          await new Promise((resolve) => {
            if (img.complete && img.naturalHeight !== 0) {
              resolve(true);
            } else {
              img.onload = () => resolve(true);
              img.onerror = () => resolve(true);
              setTimeout(() => resolve(true), 1500);
            }
          });
        })
      );

    try {
      // The exact A4 pages shown in the Live Preview: the PDF is a picture of these
      const previewPages = Array.from(document.querySelectorAll<HTMLDivElement>(".a4-page-card"));
      if (previewPages.length === 0) {
        throw new Error("Preview is not ready yet");
      }

      container = document.createElement("div");
      container.id = "pdf-export-container";
      // Off-screen but laid out with the same app styles as the preview
      container.style.cssText = "position: fixed; left: -10000px; top: 0; width: 210mm;";
      document.body.appendChild(container);

      const pages = previewPages.map((card) => {
        const page = card.cloneNode(true) as HTMLDivElement;
        // Paper look only (rounded corners, shadow) is removed; the border stays as transparent so
        // the content keeps the exact same width as on screen.
        page.style.setProperty("border-radius", "0", "important");
        page.style.setProperty("zoom", "1", "important");
        page.style.setProperty("box-shadow", "none", "important");
        page.style.setProperty("border", "none", "important");
        page.style.setProperty("margin", "0", "important");
        // A hair under A4 (297mm) so html2pdf never spills a sheet onto a second page;
        // the last 1mm of the preview card is bottom padding only.
        page.style.setProperty("height", "296mm", "important");
        page.style.setProperty("min-height", "296mm", "important");
        page.style.setProperty("max-height", "296mm", "important");
        container!.appendChild(page);
        return page;
      });
      await waitForImages(container);

      // Lock every image's rendered pixel dimensions at 210mm scale so html2canvas never
      // renders high-DPI letterhead banners zoomed-in or cropped at their naturalWidth.
      container.querySelectorAll("img").forEach((img) => {
        const parentW = img.parentElement?.clientWidth || container?.clientWidth || 794;
        const w = img.clientWidth > 0 && img.clientWidth <= parentW ? img.clientWidth : parentW;
        const ratio = img.naturalWidth > 0 && img.naturalHeight > 0 ? img.naturalHeight / img.naturalWidth : 0;
        img.style.setProperty("width", `${w}px`, "important");
        img.style.setProperty("max-width", "100%", "important");
        img.style.setProperty("object-fit", "contain", "important");
        if (ratio > 0) {
          const h = Math.round(w * ratio);
          img.style.setProperty("height", `${h}px`, "important");
          img.setAttribute("width", String(Math.round(w)));
          img.setAttribute("height", String(h));
        } else {
          img.style.setProperty("height", "auto", "important");
        }
      });

      const html2pdfModule: any = await import("html2pdf.js");
      const html2pdf = html2pdfModule.default || html2pdfModule;

      const opt = {
        margin: 0,
        filename: fileName,
        image: { type: "jpeg" as const, quality: 0.98 },
        html2canvas: {
          scale: 2,
          useCORS: true,
          logging: false,
          allowTaint: true,
          scrollX: 0,
          scrollY: 0,
          backgroundColor: "#ffffff",
          onclone: (clonedDoc: Document) => {
            const view = clonedDoc.defaultView || window;
            // html2canvas also reads the page background of <html> and <body>
            clonedDoc.documentElement.style.setProperty("background", "#ffffff", "important");
            clonedDoc.body.style.setProperty("background", "#ffffff", "important");
            const targets = clonedDoc.querySelectorAll(".html2pdf__overlay, .html2pdf__overlay *");
            targets.forEach((el) => inlineSafeColors(el, view));
          },
        },
        jsPDF: { unit: "mm", format: "a4", orientation: "portrait" as const },
      };

      // One preview page = one A4 sheet (no slicing, so nothing is cut or shifted)
      let worker = html2pdf().set(opt).from(pages[0]).toPdf();
      for (const page of pages.slice(1)) {
        worker = worker
          .get("pdf")
          .then((pdf: any) => {
            pdf.addPage();
          })
          .from(page)
          .toContainer()
          .toCanvas()
          .toPdf();
      }
      await worker.save();
      toast.success(`PDF "${fileName}" downloaded successfully!`);
    } catch (err: any) {
      console.error("PDF export error:", err);
      toast.error(`PDF export error: ${err?.message || "Failed to generate PDF download"}`);
    } finally {
      if (container && container.parentNode) {
        container.parentNode.removeChild(container);
      }
      document.querySelectorAll(".html2pdf__container, .html2pdf__overlay").forEach((el) => el.remove());
      document.body.style.cssText = originalBodyStyle;
      document.documentElement.style.cssText = originalHtmlStyle;
      window.scrollTo(scrollX, scrollY);
      setIsExporting(false);
    }
  };

  const handleSendForSignature = async () => {
    if (!selectedTemp) {
      toast.error("Please select a document template first");
      return;
    }

    if (selectedEmpId === "manual" || !selectedEmp) {
      toast.error("Please select a target Employee before sending for signature");
      return;
    }

    setIsSending(true);
    try {
      let genDocId = null;
      let pdfUrl = null;

      try {
        const genRes = await api.post(
          "/generated-documents/generate",
          {
            template_id: selectedTemp.id,
            employee_id: selectedEmp.id,
            variables: customVars,
          },
          { showLoader: false, showErrorToast: false }
        );

        if (genRes && (genRes.id || genRes._id)) {
          genDocId = String(genRes.id || genRes._id);
          pdfUrl = genRes.pdf_url || `/generated-documents/${genDocId}/pdf`;
        }
      } catch (e) {
        console.warn("Generating doc record before signature failed:", e);
      }

      await api.post("/letter-requests", {
        employee_id: selectedEmp.id,
        template_id: selectedTemp.id,
        letter_type: selectedTemp.name,
        reason: `Official ${selectedTemp.name} sent for signature`,
        needed_by_date: new Date().toISOString().split("T")[0],
        status: "Sent",
        generated_document_id: genDocId,
        pdf_url: pdfUrl,
        content: previewContent,
      });

      toast.success(`Document "${selectedTemp.name}" sent for signature to ${selectedEmp.name}!`);
    } catch (err: any) {
      console.error("Failed to send document for signature:", err);
      toast.error(err?.message || "Failed to send document for signature");
    } finally {
      setIsSending(false);
    }
  };

  const renderLetterheadHeader = () => {
    if (!letterhead.enabled) return null;
    if (letterhead.headerImageUrl) {
      return (
        <div className="relative w-full overflow-hidden bg-white select-none shrink-0 mb-4" style={{ width: "100%", maxWidth: "100%" }}>
          <img
            src={letterhead.headerImageUrl}
            alt="Letterhead Header"
            className="w-full h-auto block"
            style={{ width: "100%", maxWidth: "100%", height: "auto", display: "block" }}
          />
        </div>
      );
    }
    return (
      <div className="relative w-full overflow-hidden bg-white select-none shrink-0 mb-5 border-b border-slate-200/60">
        <div className="flex items-center justify-between min-h-[80px] px-6 sm:px-8 py-2">
          <div className="flex items-center gap-4 z-10">
            {letterhead.logoUrl ? (
              <img src={letterhead.logoUrl} alt="Logo" className="h-10 sm:h-12 w-auto object-contain" />
            ) : (
              <div className="w-10 h-10 rounded-xl bg-[#0f2552] text-white flex items-center justify-center font-black text-lg shadow-md">
                {(letterhead.companyName || "H").charAt(0)}
              </div>
            )}
            <div>
              <h2 className="text-lg sm:text-xl font-black text-[#0f2552] tracking-tight leading-tight">
                {letterhead.companyName || "HariKrushn DigiVerse LLP"}
              </h2>
              <p className="text-xs font-bold text-emerald-600 flex items-center gap-1.5 mt-0.5">
                <span className="text-[#0f2552]">|</span> {letterhead.tagline || "Innovate • Transform • Grow"}
              </p>
            </div>
          </div>
          <div className="absolute right-0 top-0 h-full w-[45%] pointer-events-none overflow-hidden hidden sm:block">
            <svg viewBox="0 0 350 100" preserveAspectRatio="none" className="h-full w-full">
              <path d="M 100,0 C 180,30 250,70 350,100 L 350,0 Z" fill="#0f2552" />
              <path d="M 210,100 C 260,75 300,40 350,0 L 350,100 Z" fill="#6bb82d" />
            </svg>
          </div>
        </div>
      </div>
    );
  };

  const employeeOptions = useMemo(() => {
    return [
      { label: "👤 Manual Entry / New Candidate", value: "manual" },
      ...employees.map((emp) => ({
        label: `${emp.name} (${emp.empCode || emp.role || "EMP"})`,
        value: emp.id,
      })),
    ];
  }, [employees]);

  return (
    <div className="flex flex-col h-full min-h-[85vh] animate-in fade-in duration-500">
      <style>{`
        .document-preview-body {
          font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif !important;
          font-size: 10pt !important;
          line-height: 1.4 !important;
          color: #1e293b !important;
          padding: 0.75rem 1rem !important;
          text-align: left !important;
        }
        .document-preview-body p {
          margin-top: 0.2rem !important;
          margin-bottom: 0.35rem !important;
          line-height: 1.4 !important;
          font-size: 10pt !important;
          color: #1e293b !important;
        }
        .document-preview-body > p:first-child strong:only-child {
          display: block !important;
          font-size: 12.5pt !important;
          letter-spacing: 0.03em !important;
          color: #0f172a !important;
          margin-bottom: 0.35rem !important;
        }
        .document-preview-body p:empty {
          margin-bottom: 0.15rem !important;
          min-height: 1.4em !important;
        }
        .document-preview-body h1 {
          font-size: 1.3rem !important; font-weight: 800 !important;
          margin: 0.75rem 0 0.35rem !important; color: #0f172a !important; line-height: 1.3 !important;
        }
        .document-preview-body h2 {
          font-size: 1.1rem !important; font-weight: 800 !important;
          margin: 0.65rem 0 0.3rem !important; color: #0f172a !important; line-height: 1.35 !important;
        }
        .document-preview-body h3 {
          font-size: 0.95rem !important; font-weight: 700 !important;
          margin: 0.55rem 0 0.25rem !important; color: #0f172a !important; line-height: 1.4 !important;
        }
        .document-preview-body ul {
          list-style-type: disc !important;
          margin: 0.25rem 0 0.45rem !important;
          padding-left: 1.5rem !important;
        }
        .document-preview-body ol {
          list-style-type: decimal !important;
          margin: 0.25rem 0 0.45rem !important;
          padding-left: 1.5rem !important;
        }
        .document-preview-body li {
          display: list-item !important;
          margin-bottom: 0.18rem !important;
          font-size: 10pt !important;
          line-height: 1.45 !important;
        }
        .document-preview-body li[data-list="bullet"] {
          list-style-type: disc !important;
        }
        .document-preview-body li[data-list="ordered"] {
          list-style-type: decimal !important;
        }
        .document-preview-body a {
          color: #0284c7 !important; text-decoration: underline !important;
        }
        .document-preview-body strong, .document-preview-body b {
          font-weight: 700 !important; color: #0f172a !important;
        }
        .document-preview-body table {
          width: 100% !important; border-collapse: collapse !important; margin: 0.5rem 0 !important; font-size: 9pt !important;
        }
        .document-preview-body td, .document-preview-body th {
          border: 1px solid #cbd5e1 !important; padding: 0.25rem 0.5rem !important; text-align: left !important;
        }
        .document-preview-body th {
          background: #f1f5f9 !important; font-weight: 700 !important;
        }

        .var-pill-sample {
          display: inline; background-color: rgba(209, 250, 229, 0.9); color: #065f46;
          font-weight: 600; padding: 0.1rem 0.35rem; border-radius: 0.25rem;
          border: 1px solid rgba(110, 231, 183, 0.6); font-size: 0.85em;
        }
        .dark .var-pill-sample { background-color: rgba(6,78,59,0.6); color: #6ee7b7; border-color: rgba(16,185,129,0.4); }

        /* A4 Paper Page */
        .a4-page-card {
          width: 210mm;
          max-width: 210mm;
          min-height: 297mm;
          height: 297mm;
          max-height: 297mm;
          background: white;
          border-radius: 1rem;
          border: 1px solid #e2e8f0;
          box-shadow: 0 20px 60px -10px rgba(0,0,0,0.18), 0 4px 16px -4px rgba(0,0,0,0.08);
          display: flex;
          flex-direction: column;
          overflow: hidden !important;
          position: relative;
          flex-shrink: 0;
          page-break-after: always;
          margin-left: auto;
          margin-right: auto;
          zoom: var(--a4-scale, 1);
        }
        .a4-page-card:hover { box-shadow: 0 24px 70px -10px rgba(16,185,129,0.15), 0 4px 16px -4px rgba(0,0,0,0.08); }
        .a4-page-content {
          flex: 1;
          display: flex;
          flex-direction: column;
          overflow: hidden !important;
          min-height: 0;
        }
        .a4-editable-area {
          flex: 1;
          padding: 0.75rem 2rem 1.5rem 2rem;
          overflow: hidden !important;
          display: flex;
          flex-direction: column;
        }
        .a4-page-footer {
          padding: 0.5rem 2rem;
          background: #f8fafc;
          border-top: 1px solid #f1f5f9;
          display: flex;
          align-items: center;
          justify-content: space-between;
          font-size: 0.65rem;
          color: #94a3b8;
          font-family: monospace;
          flex-shrink: 0;
        }
      `}</style>
      {/* Header */}
      <div className="flex flex-col 2xl:flex-row gap-3 sm:gap-4 items-stretch 2xl:items-center justify-between pb-4 sm:pb-6 mb-4 sm:mb-6 border-b border-border/50">
        <div className="flex items-center gap-3 sm:gap-4 min-w-0">
          {onBack && (
            <button
              onClick={onBack}
              className="p-2.5 min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 inline-flex items-center justify-center bg-card border border-border/50 rounded-xl hover:bg-muted/50 transition-colors shadow-sm shrink-0"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          )}
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-black tracking-tight text-foreground flex items-center gap-2">
              <Sparkles className="w-5 h-5 sm:w-6 sm:h-6 text-primary shrink-0" />
              Document Generator
            </h1>
            <p className="text-muted-foreground text-xs sm:text-sm font-medium">Create and preview dynamic document templates</p>
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 2xl:flex 2xl:items-center gap-2 sm:gap-3 shrink-0">
          <button
            onClick={handlePrint}
            disabled={!selectedTemp}
            className="px-3 sm:px-4 py-2.5 min-h-[44px] sm:min-h-0 justify-center whitespace-nowrap bg-card border border-border/50 text-foreground font-bold rounded-xl hover:bg-muted/50 transition-colors flex items-center gap-2 shadow-sm disabled:opacity-50"
          >
            <Printer className="w-4 h-4" />
            Print
          </button>
          <button
            onClick={handleExportPDF}
            disabled={!selectedTemp || isExporting}
            className="px-3 sm:px-4 py-2.5 min-h-[44px] sm:min-h-0 justify-center whitespace-nowrap bg-card border border-border/50 text-foreground font-bold rounded-xl hover:bg-muted/50 transition-colors flex items-center gap-2 shadow-sm disabled:opacity-50"
          >
            {isExporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            {isExporting ? "Exporting..." : "Export PDF"}
          </button>
          <button
            onClick={handleSendForSignature}
            disabled={!selectedTemp || isSending}
            className="px-5 py-2.5 min-h-[44px] sm:min-h-0 col-span-2 sm:col-span-1 justify-center whitespace-nowrap bg-primary text-primary-foreground hover:bg-primary/90 font-bold rounded-xl transition-colors flex items-center gap-2 shadow-sm disabled:opacity-50"
          >
            {isSending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            {isSending ? "Sending..." : "Send for Signature"}
          </button>
        </div>
      </div>

      {/* Main Workspace */}
      <div className="flex flex-col xl:flex-row gap-4 sm:gap-8 h-full flex-grow min-w-0">
        {/* Left Panel: Configuration */}
        <div className="w-full xl:w-[380px] 2xl:w-[420px] flex flex-col gap-4 sm:gap-6 shrink-0 min-w-0">
          {/* Target Selection */}
          <div className="bg-card border border-border/50 p-4 sm:p-5 rounded-2xl shadow-sm space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-bold flex items-center gap-2 text-foreground">
                <User className="w-4 h-4 text-primary" />
                Target Employee / Candidate
              </h3>
              {selectedEmpId === "manual" ? (
                <span className="text-[10px] uppercase tracking-wider font-bold bg-emerald-500/10 text-emerald-600 px-2 py-0.5 rounded-full border border-emerald-500/20">
                  Manual Entry
                </span>
              ) : (
                <span className="text-[10px] uppercase tracking-wider font-bold bg-primary/10 text-primary px-2 py-0.5 rounded-full border border-primary/20">
                  Auto Filled
                </span>
              )}
            </div>
            {isLoading ? (
              <div className="flex items-center gap-2 py-2 text-sm text-muted-foreground">
                <Loader2 className="w-4 h-4 animate-spin text-primary" />
                Loading employees...
              </div>
            ) : (
              <SearchableSelect
                value={selectedEmpId}
                onChange={(val) => setSelectedEmpId(val)}
                options={employeeOptions}
                placeholder="Select Employee or Manual Entry..."
                className="w-full h-[40px] px-4 bg-background border border-border/50 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/20 transition-all text-sm font-medium"
              />
            )}

            <h3 className="font-bold flex items-center gap-2 text-foreground pt-2">
              <FileText className="w-4 h-4 text-primary" />
              Document Template
            </h3>
            {isLoading ? (
              <div className="flex items-center gap-2 py-2 text-sm text-muted-foreground">
                <Loader2 className="w-4 h-4 animate-spin text-primary" />
                Loading templates...
              </div>
            ) : (
              <SearchableSelect
                value={selectedTempId}
                onChange={(val) => setSelectedTempId(val)}
                options={[
                  { label: "Other / Blank Letterhead (Custom Paste)", value: OTHER_BLANK_ID },
                  ...templates.map((tmp) => ({ label: `${tmp.name} (${tmp.category})`, value: tmp.id })),
                ]}
                placeholder="Select Template..."
                className="w-full h-[40px] px-4 bg-background border border-border/50 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/20 transition-all text-sm font-medium"
              />
            )}
          </div>

          {/* Dynamic Variables Form */}
          {selectedTemp && (
            <div className="bg-card border border-border/50 p-4 sm:p-5 rounded-2xl shadow-sm flex-grow flex flex-col gap-4 min-h-0">
              <div className="flex items-center justify-between border-b border-border/50 pb-3">
                <div>
                  <h3 className="font-bold flex items-center gap-2 text-foreground">
                    <Settings2 className="w-4 h-4 text-primary" />
                    Template Fields & Data
                  </h3>
                  <p className="text-[11px] text-muted-foreground">Values auto-fill from employee or enter manually.</p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddCustomField(!showAddCustomField)}
                  className="px-2.5 py-1 text-xs font-bold bg-primary/10 text-primary hover:bg-primary/20 rounded-lg transition-colors flex items-center gap-1"
                >
                  + Add Field
                </button>
              </div>

              {/* Add Custom Field Form */}
              {showAddCustomField && (
                <div className="p-3 bg-muted/40 border border-border/50 rounded-xl space-y-2 animate-in fade-in duration-200">
                  <div className="text-xs font-bold text-foreground">Add Custom Variable</div>
                  <input
                    type="text"
                    placeholder="Field Name e.g. probation_period"
                    value={newCustomKey}
                    onChange={(e) => setNewCustomKey(e.target.value)}
                    className="w-full px-3 py-1.5 bg-background border border-border/50 rounded-lg text-xs outline-none font-medium"
                  />
                  <input
                    type="text"
                    placeholder="Field Value e.g. 6 Months"
                    value={newCustomValue}
                    onChange={(e) => setNewCustomValue(e.target.value)}
                    className="w-full px-3 py-1.5 bg-background border border-border/50 rounded-lg text-xs outline-none font-medium"
                  />
                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setShowAddCustomField(false)}
                      className="px-3 py-1 text-xs font-medium text-muted-foreground hover:bg-muted rounded-md"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleAddCustomField}
                      className="px-3 py-1 text-xs font-bold bg-primary text-primary-foreground rounded-md shadow-xs"
                    >
                      Add Variable
                    </button>
                  </div>
                </div>
              )}

              {selectedTempId === OTHER_BLANK_ID ? (
                <div className="space-y-2.5 flex-1 flex flex-col min-h-0">
                  <div className="flex flex-wrap items-center justify-between gap-1.5 pb-1.5 border-b border-border/40">
                    <div className="flex items-center gap-1">
                      <button type="button" onClick={() => document.execCommand("bold")} className="px-2 py-1 rounded-md border border-border/50 bg-muted/40 hover:bg-muted text-xs font-black cursor-pointer" title="Bold">B</button>
                      <button type="button" onClick={() => document.execCommand("italic")} className="px-2 py-1 rounded-md border border-border/50 bg-muted/40 hover:bg-muted text-xs italic font-semibold cursor-pointer" title="Italic">I</button>
                      <button type="button" onClick={() => document.execCommand("underline")} className="px-2 py-1 rounded-md border border-border/50 bg-muted/40 hover:bg-muted text-xs underline font-semibold cursor-pointer" title="Underline">U</button>
                      <button type="button" onClick={() => document.execCommand("insertUnorderedList")} className="px-2 py-1 rounded-md border border-border/50 bg-muted/40 hover:bg-muted text-xs font-semibold cursor-pointer" title="Bullet List">• List</button>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setCustomBlankHtml("");
                        if (customBlankRef.current) customBlankRef.current.innerHTML = "";
                      }}
                      className="px-2 py-1 rounded-md text-[11px] font-bold text-rose-600 hover:bg-rose-500/10 cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                  <div
                    ref={customBlankRef}
                    contentEditable
                    suppressContentEditableWarning
                    onInput={(e) => {
                      const html = (e.currentTarget as HTMLDivElement).innerHTML;
                      if (blankSyncTimerRef.current) clearTimeout(blankSyncTimerRef.current);
                      blankSyncTimerRef.current = setTimeout(() => setCustomBlankHtml(html), 200);
                    }}
                    onBlur={(e) => {
                      if (blankSyncTimerRef.current) clearTimeout(blankSyncTimerRef.current);
                      setCustomBlankHtml((e.currentTarget as HTMLDivElement).innerHTML);
                    }}
                    onPaste={(e) => {
                      const html = e.clipboardData.getData("text/html");
                      if (!html) return;
                      e.preventDefault();
                      const parser = new DOMParser();
                      const doc = parser.parseFromString(html, "text/html");
                      doc.body.querySelectorAll("*").forEach((node) => {
                        const el = node as HTMLElement;
                        if (el.style) {
                          el.style.backgroundColor = "";
                          el.style.background = "";
                          el.style.color = "";
                        }
                        el.removeAttribute("class");
                      });
                      document.execCommand("insertHTML", false, doc.body.innerHTML);
                      if (customBlankRef.current) {
                        setCustomBlankHtml(customBlankRef.current.innerHTML);
                      }
                    }}
                    data-placeholder="Paste ChatGPT / Docs content here (Ctrl+V). Bold & formatting are preserved..."
                    className="flex-1 min-h-[260px] max-h-[600px] overflow-y-auto p-3.5 rounded-xl border border-border/60 bg-background text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-primary/25 empty:before:content-[attr(data-placeholder)] empty:before:text-muted-foreground/60"
                  />
                </div>
              ) : (
              <div className="space-y-3.5 flex-1 min-h-0 overflow-y-auto xl:max-h-[820px] pr-2 custom-scrollbar">
                {templatePlaceholders.map((varKey) => {
                  const currentVal = getVarValue(varKey);
                  const isAutoFilled = selectedEmpId !== "manual" && Boolean(selectedEmp) && Boolean(currentVal);
                  const isDateType = isDateField(varKey);

                  const fieldLabel = varKey
                    .replace(/([A-Z])/g, " $1")
                    .replace(/_/g, " ")
                    .replace(/^./, (str) => str.toUpperCase());

                  return (
                    <div key={varKey} className="space-y-1">
                      <label className="text-xs font-bold text-muted-foreground tracking-wider flex items-center justify-between">
                        <span className="capitalize">{fieldLabel}</span>
                        {isAutoFilled ? (
                          <span className="text-[10px] lowercase font-medium bg-emerald-500/10 text-emerald-600 px-1.5 py-0.5 rounded border border-emerald-500/20">
                            auto-filled
                          </span>
                        ) : (
                          <span className="text-[10px] lowercase font-medium bg-muted px-1.5 py-0.5 rounded text-muted-foreground">
                            {isDateType ? "date picker (dd-mm-yyyy)" : "editable"}
                          </span>
                        )}
                      </label>
                      {isDateType ? (
                        <DatePicker
                          value={formatValueForDateInput(currentVal || "")}
                          onChange={(val) => handleVarChange(varKey, val)}
                          displayFormat="dd-MM-yyyy"
                          placeholder={`Select ${fieldLabel}...`}
                          className="w-full h-[40px] px-3.5 bg-background border border-border/50 rounded-xl text-sm font-medium"
                        />
                      ) : (
                        <input
                          type="text"
                          value={currentVal || ""}
                          onChange={(e) => handleVarChange(varKey, e.target.value)}
                          placeholder={`Enter ${fieldLabel}...`}
                          className="w-full px-3.5 py-2 bg-background border border-border/50 rounded-xl text-sm focus:ring-2 focus:ring-primary/20 outline-none font-medium transition-all"
                        />
                      )}
                    </div>
                  );
                })}
              </div>
              )}
            </div>
          )}
        </div>

        {/* Right Panel: Live Preview (A4 Paper Sheet View) */}
        <div className="flex-grow bg-slate-100 dark:bg-slate-900/60 border border-border/50 rounded-3xl p-2 sm:p-6 flex flex-col min-h-[360px] sm:min-h-[700px] min-w-0">
          <div className="flex flex-wrap justify-between items-center gap-2 mb-3 px-2">
            <div className="flex items-center gap-2">
              <h3 className="font-bold text-muted-foreground uppercase tracking-wider text-xs">Live Preview (A4 Page Sheet)</h3>
              <span className="text-[10px] font-mono font-bold bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300 px-2 py-0.5 rounded border border-slate-300/50">
                A4 • ~{pageSections.length} {pageSections.length === 1 ? "Page" : "Pages"}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {selectedTemp && selectedTempId !== OTHER_BLANK_ID && (
                <>
                  {customEditedHtml !== null && (
                    <button
                      type="button"
                      onClick={() => {
                        setCustomEditedHtml(null);
                        setIsEditingContent(false);
                        toast.success("Reset to original template");
                      }}
                      className="px-2.5 py-1 text-xs font-bold rounded-md border border-border bg-background hover:bg-muted text-muted-foreground cursor-pointer transition-colors"
                    >
                      Reset to Template
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (isEditingContent) {
                        if (templateEditorRef.current) {
                          setCustomEditedHtml(templateEditorRef.current.innerHTML);
                        }
                        setIsEditingContent(false);
                      } else {
                        if (customEditedHtml === null) {
                          setCustomEditedHtml(previewContent);
                        }
                        setIsEditingContent(true);
                      }
                    }}
                    className={`px-3 py-1 text-xs font-bold rounded-md border cursor-pointer transition-colors ${
                      isEditingContent
                        ? "bg-primary text-primary-foreground border-primary"
                        : "bg-background hover:bg-muted text-foreground border-border"
                    }`}
                  >
                    {isEditingContent ? "Done Editing (Preview)" : "Edit Content"}
                  </button>
                </>
              )}
              <span className="flex items-center gap-2 text-xs font-bold text-emerald-600 bg-emerald-500/10 px-2.5 py-1 rounded-md">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" /> Real-time A4 View
              </span>
            </div>
          </div>

          {!selectedTemp ? (
            <div className="flex-grow flex flex-col items-center justify-center text-center p-8 bg-card border border-dashed border-border/50 rounded-2xl">
              <FileText className="w-12 h-12 text-muted-foreground/30 mb-4" />
              <h4 className="text-lg font-bold text-foreground mb-1">No Template Selected</h4>
              <p className="text-sm text-muted-foreground max-w-sm">
                Select an employee or Manual Entry and a document template to view the live preview.
              </p>
            </div>
          ) : isEditingContent && selectedTempId !== OTHER_BLANK_ID ? (
            <div className="flex-grow flex flex-col bg-card border border-border rounded-2xl overflow-hidden shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-muted/40 border-b border-border/60">
                <div className="flex items-center gap-1.5">
                  <button type="button" onClick={() => document.execCommand("bold")} className="px-2.5 py-1 rounded-md border border-border/60 bg-background hover:bg-muted text-xs font-black cursor-pointer" title="Bold">B</button>
                  <button type="button" onClick={() => document.execCommand("italic")} className="px-2.5 py-1 rounded-md border border-border/60 bg-background hover:bg-muted text-xs italic font-semibold cursor-pointer" title="Italic">I</button>
                  <button type="button" onClick={() => document.execCommand("underline")} className="px-2.5 py-1 rounded-md border border-border/60 bg-background hover:bg-muted text-xs underline font-semibold cursor-pointer" title="Underline">U</button>
                  <button type="button" onClick={() => document.execCommand("insertUnorderedList")} className="px-2.5 py-1 rounded-md border border-border/60 bg-background hover:bg-muted text-xs font-semibold cursor-pointer" title="Bullet List">• List</button>
                </div>
                <span className="text-[11px] font-medium text-muted-foreground">
                  Edit lines for this download only (saved template will not change)
                </span>
              </div>
              <div
                ref={(el) => {
                  templateEditorRef.current = el;
                  if (el && el.dataset["initialized"] !== "1") {
                    el.innerHTML = customEditedHtml ?? previewContent;
                    el.dataset["initialized"] = "1";
                  }
                }}
                contentEditable
                suppressContentEditableWarning
                onPaste={(e) => {
                  const html = e.clipboardData.getData("text/html");
                  if (!html) return;
                  e.preventDefault();
                  const parser = new DOMParser();
                  const doc = parser.parseFromString(html, "text/html");
                  doc.body.querySelectorAll("*").forEach((node) => {
                    const el = node as HTMLElement;
                    if (el.style) {
                      el.style.backgroundColor = "";
                      el.style.background = "";
                      el.style.color = "";
                    }
                    el.removeAttribute("class");
                  });
                  document.execCommand("insertHTML", false, doc.body.innerHTML);
                }}
                className="document-preview-body flex-1 p-6 overflow-y-auto bg-white text-slate-900 focus:outline-none min-h-[520px]"
              />
            </div>
          ) : (
            <A4Fit className="flex-grow p-1 sm:p-4 flex flex-col items-center space-y-4 sm:space-y-6">
              {pageSections.map((pageHtml, pageIndex) => (
                <div key={pageIndex} className="a4-page-card">
                  <div className="a4-page-content">
                    {renderLetterheadHeader()}
                    <div className="a4-editable-area">
                      <div
                        className="document-preview-body text-slate-800 font-normal text-[10pt] leading-[1.4] break-words flex-1"
                        dangerouslySetInnerHTML={{ __html: pageHtml }}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </A4Fit>
          )}
        </div>
      </div>
    </div>
  );
}

