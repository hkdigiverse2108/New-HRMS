import React, { useState, useEffect, useRef } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  Bot,
  Send,
  X,
  Sparkles,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  FileDown,
  Trash2,
  Loader2,
  Link2,
} from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/components/auth/AuthContext";
import { toast } from "@/lib/toast";

interface AiActionLink {
  label: string;
  url: string;
}

interface AiResultItem {
  id: string;
  type: string;
  title: string;
  subtitle?: string;
  project_name?: string;
  date?: string;
  status?: string;
  sub_category?: string;
  content_type?: string;
  assigned_to?: string;
  caption?: string;
  links: Array<{ label: string; url: string }>;
  action_url: string;
}

interface AiExportPayload {
  format?: "excel" | "pdf" | "doc" | null;
  filename: string;
  title: string;
  columns: string[];
  rows: Array<Record<string, any>>;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  summary_stats?: Record<string, any>;
  items?: AiResultItem[];
  actions?: AiActionLink[];
  export_payload?: AiExportPayload | null;
  follow_up_chips?: string[];
}

function escapeHtml(val: any): string {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatCellHtml(val: any): string {
  const escaped = escapeHtml(val);
  return escaped
    .replace(/(https?:\/\/[^\s<>"']+)/gi, '<a href="$1" target="_blank" style="color:#2563eb;text-decoration:underline;word-break:break-all;">$1</a>')
    .replace(/\n/g, "<br/>");
}

export async function exportAiData(payload: AiExportPayload, fmt: "excel" | "pdf" | "doc") {
  if (!payload || !payload.rows || payload.rows.length === 0) {
    toast.info("Export karva mate koi data nathi.");
    return;
  }

  if (fmt === "excel") {
    const XLSX = await import("xlsx");
    const ws = XLSX.utils.json_to_sheet(payload.rows, { header: payload.columns });
    ws["!cols"] = payload.columns.map((col) => {
      const lower = col.toLowerCase();
      if (lower.includes("caption") || lower.includes("description")) return { wch: 55 };
      if (lower.includes("link")) return { wch: 50 };
      if (lower.includes("title")) return { wch: 32 };
      return { wch: 20 };
    });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "HRMS_AI_Report");
    XLSX.writeFile(wb, `${payload.filename}.xlsx`);
    toast.success(`${payload.filename}.xlsx downloaded!`);
    return;
  }

  const tableRowsHtml = payload.rows
    .map(
      (row, idx) =>
        `<tr style="background:${idx % 2 === 0 ? "#ffffff" : "#f8fafc"};">` +
        payload.columns
          .map(
            (col) =>
              `<td style="border:1px solid #cbd5e1;padding:6px 8px;vertical-align:top;font-size:10px;line-height:1.4;white-space:pre-wrap;word-break:break-word;color:#0f172a;">${formatCellHtml(row[col])}</td>`
          )
          .join("") +
        "</tr>"
    )
    .join("");

  const headerHtml = payload.columns
    .map(
      (col) =>
        `<th style="border:1px solid #94a3b8;padding:7px 8px;background:#0f766e;color:#ffffff;font-size:10px;font-weight:700;text-align:left;">${escapeHtml(col)}</th>`
    )
    .join("");

  const fullHtml = `
    <div style="font-family:Arial,Helvetica,sans-serif;color:#0f172a;background:#ffffff;padding:12px;">
      <h2 style="margin:0 0 4px 0;font-size:16px;color:#0f172a;">${escapeHtml(payload.title)}</h2>
      <p style="margin:0 0 12px 0;font-size:11px;color:#64748b;">Total Records: ${payload.rows.length}</p>
      <table style="width:100%;border-collapse:collapse;table-layout:fixed;">
        <thead><tr>${headerHtml}</tr></thead>
        <tbody>${tableRowsHtml}</tbody>
      </table>
    </div>
  `;

  if (fmt === "doc") {
    const docHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(payload.title)}</title></head><body>${fullHtml}</body></html>`;
    const blob = new Blob(["\ufeff", docHtml], { type: "application/msword;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${payload.filename}.doc`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast.success(`${payload.filename}.doc downloaded!`);
    return;
  }

  // PDF Export via html2pdf.js (landscape A4 so wide caption + link columns fit cleanly)
  const container = document.createElement("div");
  container.style.cssText = "position:fixed;left:-10000px;top:0;width:1040px;background:#ffffff;z-index:-1;";
  container.innerHTML = fullHtml;
  document.body.appendChild(container);
  try {
    const html2pdfModule: any = await import("html2pdf.js");
    const html2pdf = html2pdfModule.default || html2pdfModule;
    await html2pdf()
      .set({
        margin: [8, 8, 8, 8],
        filename: `${payload.filename}.pdf`,
        image: { type: "jpeg", quality: 0.96 },
        html2canvas: {
          scale: 2,
          useCORS: true,
          logging: false,
          backgroundColor: "#ffffff",
          onclone: (clonedDoc: Document) => {
            clonedDoc.querySelectorAll('style, link[rel="stylesheet"]').forEach((el) => el.remove());
            clonedDoc.documentElement.style.setProperty("background", "#ffffff", "important");
            clonedDoc.body.style.setProperty("background", "#ffffff", "important");
          },
        },
        jsPDF: { unit: "mm", format: "a4", orientation: "landscape" },
      })
      .from(container)
      .save();
    toast.success(`${payload.filename}.pdf downloaded!`);
  } finally {
    if (container.parentNode) container.parentNode.removeChild(container);
    document.querySelectorAll(".html2pdf__container, .html2pdf__overlay").forEach((el) => el.remove());
  }
}

export const AiAssistantWidget: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [mounted, setMounted] = useState(false);
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);
  const [input, setInput] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<string[]>([
    "Aaj na mara total task ketla che?",
    "Aa week na CC Reels / Posting batav",
  ]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const scrollEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!user || !isOpen) return;
    api
      .get<{ suggestions: string[] }>("/ai/suggestions", { showLoader: false, showErrorToast: false })
      .then((res) => {
        if (res?.suggestions?.length) setSuggestions(res.suggestions);
      })
      .catch(() => {});
  }, [user, isOpen]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isSending]);

  if (!mounted || !user) return null;

  const handleRedirect = (url: string) => {
    if (!url) return;
    if (typeof window !== "undefined") {
      localStorage.setItem("activeSidebarTab", url);
      window.dispatchEvent(new CustomEvent("navigate_tab", { detail: url }));
    }
    navigate({ to: url as any });
    setIsOpen(false);
  };

  const sendMessage = async (textToSend?: string) => {
    const msg = (textToSend ?? input).trim();
    if (!msg || isSending) return;
    if (!textToSend) setInput("");

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: "user",
      text: msg,
    };
    setMessages((prev) => [...prev, userMsg]);
    setIsSending(true);

    try {
      const todayStr = new Date().toISOString().slice(0, 10);
      const res = await api.post<any>(
        "/ai/chat",
        { message: msg, session_id: sessionId, target_date: todayStr },
        { showLoader: false }
      );
      if (res?.session_id) setSessionId(res.session_id);

      const botMsg: ChatMessage = {
        id: `a_${Date.now()}`,
        role: "assistant",
        text: res?.reply || "Response ready.",
        summary_stats: res?.summary_stats,
        items: res?.items || [],
        actions: res?.actions || [],
        export_payload: res?.export_payload || null,
        follow_up_chips: res?.follow_up_chips || [],
      };
      setMessages((prev) => [...prev, botMsg]);

      if (res?.auto_download && res?.export_payload?.format) {
        await exportAiData(res.export_payload, res.export_payload.format);
      }
    } catch (err: any) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err_${Date.now()}`,
          role: "assistant",
          text: err?.message || "Sorry, AI response laavama error aavi. Fari try karo.",
        },
      ]);
    } finally {
      setIsSending(false);
    }
  };

  const handleClear = async () => {
    if (sessionId) {
      api.delete(`/ai/history/${sessionId}`, { showLoader: false, showErrorToast: false }).catch(() => {});
    }
    setMessages([]);
    setSessionId(null);
  };

  return (
    <>
      {/* Floating Bottom-Right AI Button */}
      <button
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        className="fixed bottom-5 right-5 z-[240] h-13 px-4 rounded-full bg-primary hover:bg-primary/90 text-primary-foreground shadow-2xl flex items-center gap-2 font-bold text-xs sm:text-sm transition-all hover:scale-105 cursor-pointer print:hidden"
        title="HRMS AI Assistant"
      >
        {isOpen ? <X className="w-5 h-5" /> : <Bot className="w-5 h-5" />}
        <span className="hidden sm:inline">{isOpen ? "Close AI" : "AI Assistant"}</span>
      </button>

      {/* Floating ChatGPT-style Drawer */}
      {isOpen && (
        <div className="fixed bottom-20 right-4 sm:right-5 z-[240] w-[calc(100vw-2rem)] sm:w-[440px] md:w-[500px] h-[620px] max-h-[80vh] bg-card border border-border rounded-2xl shadow-2xl flex flex-col overflow-hidden animate-in fade-in slide-in-from-bottom-4 duration-200 print:hidden">
          {/* Header */}
          <div className="px-4 py-3 border-b border-border/60 bg-primary/5 flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-primary text-primary-foreground flex items-center justify-center shadow-sm">
                <Sparkles className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-black text-foreground">HRMS AI Assistant</h3>
                <p className="text-[11px] text-muted-foreground">
                  Tasks, CC (Reels/Post), Projects • Gujlish / English
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1">
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={handleClear}
                  className="p-1.5 rounded-lg text-muted-foreground hover:text-rose-600 hover:bg-muted transition cursor-pointer"
                  title="Clear chat"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {messages.length === 0 && (
              <div className="space-y-3 py-4">
                <div className="p-3.5 rounded-2xl bg-muted/40 border border-border/50 text-xs text-foreground/90 leading-relaxed">
                  <strong>Hello!</strong> Ask anything in English, Gujarati, or Gujlish — such as today&apos;s tasks, project-wise CC Reels/Posts, date ranges, or <strong>Excel / PDF / Doc</strong> exports!
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {suggestions.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => sendMessage(s)}
                      className="px-3 py-1.5 rounded-xl bg-primary/10 hover:bg-primary/20 text-primary border border-primary/20 text-[11px] font-semibold text-left transition cursor-pointer"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex flex-col ${m.role === "user" ? "items-end" : "items-start"}`}
              >
                <div
                  className={`max-w-[92%] rounded-2xl px-3.5 py-2.5 text-xs sm:text-[13px] leading-relaxed ${
                    m.role === "user"
                      ? "bg-primary text-primary-foreground rounded-br-sm"
                      : "bg-muted/50 text-foreground border border-border/50 rounded-bl-sm space-y-2.5"
                  }`}
                >
                  <div className="whitespace-pre-wrap">{m.text.replace(/\*\*/g, "")}</div>

                  {/* Result Items */}
                  {m.items && m.items.length > 0 && (
                    <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                      {m.items.map((item) => (
                        <div
                          key={item.id}
                          className="p-2.5 rounded-xl bg-background border border-border/60 flex flex-col gap-1"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="font-bold text-xs text-foreground leading-snug">
                              {item.title}
                            </span>
                            {item.status && (
                              <span className="px-1.5 py-0.5 rounded bg-primary/10 text-primary text-[10px] font-bold shrink-0">
                                {item.status}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-muted-foreground flex flex-wrap gap-x-2">
                            {item.project_name && <span>{item.project_name}</span>}
                            {item.date && <span>• {item.date}</span>}
                            {item.subtitle && <span>• {item.subtitle}</span>}
                          </div>
                          {item.caption && (
                            <p className="text-[11px] text-foreground/80 line-clamp-2 whitespace-pre-wrap bg-muted/30 p-1.5 rounded">
                              {item.caption}
                            </p>
                          )}
                          <div className="flex flex-wrap items-center justify-between gap-1 pt-0.5">
                            <div className="flex flex-wrap gap-1.5">
                              {item.links?.map((lk, idx) => (
                                <a
                                  key={idx}
                                  href={lk.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[10px] font-semibold text-blue-600 hover:underline"
                                >
                                  <Link2 className="w-3 h-3" />
                                  {lk.label}
                                </a>
                              ))}
                            </div>
                            <button
                              type="button"
                              onClick={() => handleRedirect(item.action_url)}
                              className="inline-flex items-center gap-1 text-[10px] font-bold text-primary hover:underline cursor-pointer"
                            >
                              Open <ExternalLink className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Redirect + Export Buttons */}
                  {m.role === "assistant" && (m.actions?.length || m.export_payload) && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-border/40">
                      {m.actions?.map((act) => {
                        const isAsk = act.url.startsWith("ask:");
                        return (
                          <button
                            key={act.url + act.label}
                            type="button"
                            onClick={() => (isAsk ? sendMessage(act.url.slice(4)) : handleRedirect(act.url))}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-primary/10 hover:bg-primary/20 text-primary text-[11px] font-bold cursor-pointer"
                          >
                            {act.label} {!isAsk && <ExternalLink className="w-3 h-3" />}
                          </button>
                        );
                      })}
                      {m.export_payload && (
                        <>
                          <button
                            type="button"
                            onClick={() => exportAiData(m.export_payload!, "excel")}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 text-[11px] font-bold cursor-pointer"
                          >
                            <FileSpreadsheet className="w-3 h-3" /> Excel
                          </button>
                          <button
                            type="button"
                            onClick={() => exportAiData(m.export_payload!, "pdf")}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-700 text-[11px] font-bold cursor-pointer"
                          >
                            <FileDown className="w-3 h-3" /> PDF
                          </button>
                          <button
                            type="button"
                            onClick={() => exportAiData(m.export_payload!, "doc")}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-blue-500/10 hover:bg-blue-500/20 text-blue-700 text-[11px] font-bold cursor-pointer"
                          >
                            <FileText className="w-3 h-3" /> Doc
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}

            {isSending && (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="w-4 h-4 animate-spin text-primary" />
                <span>AI checking live data...</span>
              </div>
            )}
            <div ref={scrollEndRef} />
          </div>

          {/* Input */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage();
            }}
            className="p-3 border-t border-border/60 bg-muted/10 flex items-center gap-2 shrink-0"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Pucho... (e.g. Aaj na mara task / Aani excel aap)"
              className="flex-1 px-3.5 py-2 rounded-xl bg-background border border-border/70 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
            />
            <button
              type="submit"
              disabled={isSending || !input.trim()}
              className="p-2.5 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground disabled:opacity-50 transition cursor-pointer"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}
    </>
  );
};
