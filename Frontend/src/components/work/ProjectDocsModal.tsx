import React, { useState, useEffect, useMemo, useRef, lazy, Suspense } from "react";
import { FileText, Plus, Trash2, Edit2, Copy, Check, Save, Download, Search, Sparkles, X, BookOpen, Loader2 } from "lucide-react";
import { toast } from "@/lib/toast";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";

const DOCS_FONT_SIZES = ["10px", "12px", "14px", "16px", "18px", "20px", "24px", "28px", "32px", "36px"];

const ReactQuill = lazy<React.ComponentType<any>>(async () => {
  if (typeof window === "undefined") {
    return { default: () => null };
  }
  try {
    await import("react-quill-new/dist/quill.snow.css");
    const mod = await import("react-quill-new");
    const QuillInstance: any = mod.Quill || (mod.default as any)?.Quill;
    if (QuillInstance?.import) {
      const SizeStyle = QuillInstance.import("attributors/style/size");
      if (SizeStyle) {
        SizeStyle.whitelist = DOCS_FONT_SIZES;
        QuillInstance.register(SizeStyle, true);
      }
    }
    return { default: mod.default };
  } catch {
    return { default: () => null };
  }
});

const DOCS_QUILL_MODULES = {
  toolbar: [
    [{ header: [1, 2, 3, false] }],
    [{ size: [false, ...DOCS_FONT_SIZES] }],
    ["bold", "italic", "underline", "strike"],
    [{ color: [] }, { background: [] }],
    [{ list: "ordered" }, { list: "bullet" }, { list: "check" }],
    [{ indent: "-1" }, { indent: "+1" }],
    [{ align: [] }],
    ["blockquote", "code-block", "link"],
    ["clean"],
  ],
};

function linkifyHtml(html: string): string {
  if (!html || !/https?:\/\//i.test(html)) return html;
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<div>${html}</div>`, "text/html");
  const root = doc.body.firstElementChild;
  if (!root) return html;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  let n: Node | null = walker.nextNode();
  while (n) {
    if (!n.parentElement?.closest("a, pre, code") && /https?:\/\/[^\s<>"']+/i.test(n.nodeValue || "")) {
      textNodes.push(n as Text);
    }
    n = walker.nextNode();
  }
  const urlRe = /(https?:\/\/[^\s<>"']+)/gi;
  for (const tNode of textNodes) {
    const val = tNode.nodeValue || "";
    const parts = val.split(urlRe);
    if (parts.length <= 1) continue;
    const frag = doc.createDocumentFragment();
    parts.forEach((part, idx) => {
      if (idx % 2 === 1) {
        const a = doc.createElement("a");
        a.href = part;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.textContent = part;
        frag.appendChild(a);
      } else if (part) {
        frag.appendChild(doc.createTextNode(part));
      }
    });
    tNode.parentNode?.replaceChild(frag, tNode);
  }
  return root.innerHTML;
}

function toEditorHtml(raw: string): string {
  if (!raw) return "";
  if (/<(p|div|h[1-6]|ul|ol|li|strong|em|u|span|br|blockquote|pre|a)\b/i.test(raw)) {
    return typeof window !== "undefined" ? linkifyHtml(raw) : raw;
  }
  const html = raw
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => {
      const escaped = line
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
      if (!escaped.trim()) return "<p><br></p>";
      if (escaped.startsWith("## ")) return `<h2>${escaped.slice(3)}</h2>`;
      if (escaped.startsWith("# ")) return `<h1>${escaped.slice(2)}</h1>`;
      return `<p>${escaped}</p>`;
    })
    .join("");
  return typeof window !== "undefined" ? linkifyHtml(html) : html;
}

function htmlToPlainText(html: string): string {
  if (!html) return "";
  if (!/<[a-z][\s\S]*>/i.test(html)) return html;
  return html
    .replace(/<\/(p|div|h[1-6]|li|blockquote|pre|tr)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface DocPage {
  id: string;
  title: string;
  content: string;
  updated_at?: string | null;
  updated_by?: string | null;
}

export interface DocProjectOption {
  id: string;
  name: string;
  label?: string;
}

interface ProjectDocsModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: string;
  projectName: string;
  clientName?: string | undefined;
  projectOptions?: DocProjectOption[];
}

export const ProjectDocsModal: React.FC<ProjectDocsModalProps> = ({
  isOpen,
  onClose,
  projectId,
  projectName,
  clientName,
  projectOptions,
}) => {
  const [currentProjectId, setCurrentProjectId] = useState<string>(projectId);
  const [pages, setPages] = useState<DocPage[]>([]);
  const [activePageId, setActivePageId] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [editingTitleId, setEditingTitleId] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState("");
  const quillEditorRef = useRef<any>(null);

  // Delete page confirm modal state
  const [deleteDocConfirm, setDeleteDocConfirm] = useState<{
    isOpen: boolean;
    pageId: string;
    pageTitle: string;
  }>({
    isOpen: false,
    pageId: "",
    pageTitle: "",
  });

  // Sync currentProjectId when modal opens or external projectId changes
  useEffect(() => {
    if (isOpen && projectId) {
      setCurrentProjectId(projectId);
    }
  }, [isOpen, projectId]);

  const activeProjectOption = useMemo(() => {
    return projectOptions?.find((o) => o.id === currentProjectId) || null;
  }, [projectOptions, currentProjectId]);

  const activeProjectName = activeProjectOption?.name || projectName;

  // Load project docs from backend
  useEffect(() => {
    if (!isOpen || !currentProjectId) return;
    let alive = true;
    (async () => {
      try {
        setIsLoading(true);
        const res = await api.get<{ status: string; data: DocPage[] }>(`/projects/${currentProjectId}/docs`);
        if (alive && res?.data && Array.isArray(res.data)) {
          const normalized = res.data.map((p) => ({ ...p, content: toEditorHtml(p.content) }));
          setPages(normalized);
          setActivePageId(normalized[0]?.id || "");
        }
      } catch (err: any) {
        toast.error("Failed to load project documentation");
      } finally {
        if (alive) setIsLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [isOpen, currentProjectId]);

  const activePage = useMemo(() => {
    return pages.find((p) => p.id === activePageId) || pages[0] || null;
  }, [pages, activePageId]);

  const filteredPages = useMemo(() => {
    if (!searchQuery.trim()) return pages;
    const q = searchQuery.toLowerCase();
    return pages.filter(
      (p) => p.title.toLowerCase().includes(q) || p.content.toLowerCase().includes(q)
    );
  }, [pages, searchQuery]);

  const handleContentChange = (newContent: string) => {
    if (!activePage) return;
    setPages((prev) =>
      prev.map((p) => (p.id === activePage.id ? { ...p, content: newContent } : p))
    );
  };

  const handleSaveDocs = async () => {
    if (!currentProjectId) return;
    try {
      setIsSaving(true);
      const res = await api.put<{ status: string; data?: DocPage[] }>(`/projects/${currentProjectId}/docs`, { pages });
      if (res?.data && Array.isArray(res.data)) {
        setPages(res.data);
      }
      toast.success("Document saved successfully!");
    } catch (err: any) {
      toast.error(err?.message || "Failed to save document");
    } finally {
      setIsSaving(false);
    }
  };

  const handleAddPage = () => {
    const newId = `page_${Date.now()}`;
    const newPageTitle = `New Document ${pages.length + 1}`;
    const newPage: DocPage = {
      id: newId,
      title: newPageTitle,
      content: `<h2>${newPageTitle}</h2><p>Paste ChatGPT content, brand guidelines, or notes here...</p>`,
      updated_at: new Date().toISOString(),
      updated_by: "You",
    };
    const updated = [...pages, newPage];
    setPages(updated);
    setActivePageId(newId);
    setEditingTitleId(newId);
    setTitleDraft(newPageTitle);
  };

  const requestDeletePage = (pageId: string, pageTitle: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (pages.length <= 1) {
      toast.error("At least one document page is required");
      return;
    }
    setDeleteDocConfirm({
      isOpen: true,
      pageId,
      pageTitle,
    });
  };

  const handleRenameTitle = (pageId: string) => {
    if (!titleDraft.trim()) {
      setEditingTitleId(null);
      return;
    }
    setPages((prev) =>
      prev.map((p) => (p.id === pageId ? { ...p, title: titleDraft.trim() } : p))
    );
    setEditingTitleId(null);
  };

  const activePlainText = useMemo(
    () => htmlToPlainText(activePage?.content || ""),
    [activePage?.content]
  );

  const handleCopyContent = () => {
    if (!activePage) return;
    navigator.clipboard.writeText(activePlainText);
    setCopied(true);
    toast.success("Content copied to clipboard!");
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownloadDoc = async () => {
    if (!activePage || isDownloading) return;
    const editorEl = document.querySelector<HTMLElement>(".project-docs-quill .ql-editor");
    if (!editorEl) return;
    setIsDownloading(true);
    let container: HTMLDivElement | null = null;
    try {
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
      const SNAPSHOT_PROPS = [
        "display", "font-family", "font-size", "font-weight", "font-style", "line-height",
        "text-align", "text-decoration", "list-style-type", "padding-top", "padding-right",
        "padding-bottom", "padding-left", "margin-top", "margin-bottom", "color",
        "background-color", "border-left-width", "border-left-style", "border-left-color",
      ];

      const clone = editorEl.cloneNode(true) as HTMLElement;
      const origNodes = [editorEl, ...Array.from(editorEl.querySelectorAll("*"))];
      const cloneNodes = [clone, ...Array.from(clone.querySelectorAll("*"))];
      origNodes.forEach((origEl, idx) => {
        const cloneEl = cloneNodes[idx] as HTMLElement | undefined;
        if (!cloneEl || !cloneEl.style) return;
        const cs = window.getComputedStyle(origEl);
        for (const prop of SNAPSHOT_PROPS) {
          const v = cs.getPropertyValue(prop);
          if (!v) continue;
          const safe = UNSUPPORTED_COLOR.test(v) ? convertColors(v) : v;
          cloneEl.style.setProperty(prop, safe, "important");
        }
      });

      const wrapper = document.createElement("div");
      wrapper.className = "docs-pdf-capture";
      wrapper.style.cssText = "width:730px;background:#ffffff;color:#0f172a;padding:10px 14px;font-family:ui-sans-serif,system-ui,sans-serif;";
      const headerEl = document.createElement("div");
      headerEl.style.cssText = "border-bottom:2px solid #e2e8f0;padding-bottom:10px;margin-bottom:16px;";
      headerEl.innerHTML = `<div style="font-size:20px;font-weight:800;color:#0f172a;">${activePage.title}</div><div style="font-size:11px;color:#64748b;margin-top:4px;">${activeProjectName}</div>`;
      clone.style.setProperty("padding", "0", "important");
      clone.style.setProperty("background", "#ffffff", "important");
      wrapper.appendChild(headerEl);
      wrapper.appendChild(clone);

      container = document.createElement("div");
      container.style.cssText = "position:fixed;left:-10000px;top:0;width:730px;background:#ffffff;z-index:-1;";
      container.appendChild(wrapper);
      document.body.appendChild(container);

      const html2pdfModule: any = await import("html2pdf.js");
      const html2pdf = html2pdfModule.default || html2pdfModule;
      const fileName = `${activePage.title.replace(/[^a-zA-Z0-9_-]/g, "_")}.pdf`;

      await html2pdf()
        .set({
          margin: [10, 10, 10, 10],
          filename: fileName,
          image: { type: "jpeg", quality: 0.98 },
          html2canvas: {
            scale: 2,
            useCORS: true,
            logging: false,
            backgroundColor: "#ffffff",
            onclone: (clonedDoc: Document) => {
              clonedDoc.querySelectorAll('style, link[rel="stylesheet"]').forEach(el => el.remove());
              clonedDoc.documentElement.style.setProperty("background", "#ffffff", "important");
              clonedDoc.body.style.setProperty("background", "#ffffff", "important");
            },
          },
          jsPDF: { unit: "mm", format: "a4", orientation: "portrait" },
        })
        .from(wrapper)
        .save();
      toast.success("PDF downloaded!");
    } catch (err: any) {
      toast.error(err?.message || "Failed to download PDF");
    } finally {
      if (container && container.parentNode) container.parentNode.removeChild(container);
      document.querySelectorAll(".html2pdf__container, .html2pdf__overlay").forEach(el => el.remove());
      setIsDownloading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <>
      <div
        className="fixed inset-0 z-[280] flex items-center justify-center p-2 sm:p-4 md:p-6 animate-in fade-in duration-200"
        onClick={onClose}
      >
        <div className="absolute inset-0 bg-black/80 backdrop-blur-xs" />
        <div
          className="relative z-10 w-full max-w-5xl bg-card border border-border/80 rounded-2xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden h-[92vh] max-h-[900px] animate-in zoom-in-95 duration-200"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Modal Header */}
          <div className="flex items-center justify-between px-5 sm:px-6 py-4 border-b border-border/60 bg-muted/20 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-2xl bg-primary/10 text-primary flex items-center justify-center font-bold shrink-0 shadow-sm">
                <BookOpen className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="text-base sm:text-lg font-black tracking-tight text-foreground truncate">
                    Brand Knowledge & Project Docs
                  </h2>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-primary/10 text-primary border border-primary/20">
                    Docs
                  </span>
                </div>
                <p className="text-xs text-muted-foreground truncate">
                  {activeProjectName} {clientName ? `• ${clientName}` : ""} • USP, guidelines & strategy repository
                </p>
                {projectOptions && projectOptions.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 mt-2">
                    {projectOptions.map((opt) => {
                      const isSel = opt.id === currentProjectId;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            if (opt.id !== currentProjectId) {
                              setEditingTitleId(null);
                              setCurrentProjectId(opt.id);
                            }
                          }}
                          className={cn(
                            "px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer border",
                            isSel
                              ? "bg-primary text-primary-foreground border-primary shadow-sm"
                              : "bg-background text-foreground/80 border-border/70 hover:bg-muted"
                          )}
                        >
                          {opt.label || opt.name}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleSaveDocs}
                disabled={isSaving}
                className="px-3.5 py-1.5 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-bold transition shadow-sm flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                <span>Save</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="p-2 text-muted-foreground hover:text-foreground hover:bg-muted rounded-full transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Modal Body: Sidebar + Main Content Area */}
          <div className="flex-1 flex flex-col md:flex-row min-h-0 overflow-hidden">
            {/* Left Sidebar (Doc Pages) */}
            <div className="w-full md:w-72 bg-muted/20 border-b md:border-b-0 md:border-r border-border/60 flex flex-col shrink-0">
              {/* Search + Add Page */}
              <div className="p-3 border-b border-border/50 space-y-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Search pages..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full pl-8 pr-3 py-1.5 text-xs rounded-xl bg-background border border-border/60 focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleAddPage}
                  className="w-full py-1.5 px-3 rounded-xl border border-dashed border-primary/40 hover:border-primary bg-primary/5 hover:bg-primary/10 text-primary text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add New Page</span>
                </button>
              </div>

              {/* Pages List */}
              <div className="flex-1 overflow-y-auto p-2 space-y-1">
                {isLoading ? (
                  <div className="py-8 text-center text-xs text-muted-foreground flex items-center justify-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin text-primary" />
                    <span>Loading documentation...</span>
                  </div>
                ) : filteredPages.length === 0 ? (
                  <div className="py-8 text-center text-xs text-muted-foreground">
                    No pages found
                  </div>
                ) : (
                  filteredPages.map((page) => {
                    const isActive = activePage?.id === page.id;
                    const isEditing = editingTitleId === page.id;
                    return (
                      <div
                        key={page.id}
                        onClick={() => {
                          setActivePageId(page.id);
                          setEditingTitleId(null);
                        }}
                        className={cn(
                          "group relative flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-semibold cursor-pointer transition-all",
                          isActive
                            ? "bg-primary text-primary-foreground shadow-sm"
                            : "text-foreground hover:bg-muted/60"
                        )}
                      >
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <FileText className={cn("w-3.5 h-3.5 shrink-0", isActive ? "text-primary-foreground" : "text-primary")} />
                          {isEditing ? (
                            <input
                              type="text"
                              value={titleDraft}
                              onChange={(e) => setTitleDraft(e.target.value)}
                              onBlur={() => handleRenameTitle(page.id)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") handleRenameTitle(page.id);
                                if (e.key === "Escape") setEditingTitleId(null);
                              }}
                              autoFocus
                              onClick={(e) => e.stopPropagation()}
                              className="w-full bg-background text-foreground text-xs px-1.5 py-0.5 rounded border border-primary focus:outline-none"
                            />
                          ) : (
                            <span className="truncate">{page.title}</span>
                          )}
                        </div>

                        {/* Hover Actions */}
                        <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity ml-1 shrink-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingTitleId(page.id);
                              setTitleDraft(page.title);
                            }}
                            className={cn(
                              "p-1 rounded hover:bg-black/10 transition cursor-pointer",
                              isActive ? "text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                            )}
                            title="Rename Page"
                          >
                            <Edit2 className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => requestDeletePage(page.id, page.title, e)}
                            className={cn(
                              "p-1 rounded hover:bg-black/10 transition cursor-pointer",
                              isActive ? "text-primary-foreground" : "text-rose-500 hover:text-rose-700"
                            )}
                            title="Delete Page"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Right Main Editor Area */}
            <div className="flex-1 flex flex-col min-w-0 bg-background overflow-hidden">
              {activePage ? (
                <>
                  {/* Editor Header Bar */}
                  <div className="px-5 py-3 border-b border-border/50 bg-muted/10 flex flex-wrap items-center justify-between gap-3 shrink-0">
                    <div className="min-w-0">
                      <h3 className="text-sm font-black text-foreground truncate">
                        {activePage.title}
                      </h3>
                      <p className="text-[10px] text-muted-foreground flex items-center gap-2 mt-0.5">
                        <span>{activePlainText.length} characters</span>
                        <span>•</span>
                        <span>{activePlainText.trim().split(/\s+/).filter(Boolean).length} words</span>
                        {activePage.updated_at && (
                          <>
                            <span>•</span>
                            <span>Last edited {new Date(activePage.updated_at).toLocaleDateString()}</span>
                          </>
                        )}
                      </p>
                    </div>

                    {/* Actions */}
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleCopyContent}
                        className="px-2.5 py-1 text-xs font-semibold rounded-lg border border-border/60 hover:bg-muted text-foreground transition flex items-center gap-1.5 cursor-pointer"
                        title="Copy content for ChatGPT or client"
                      >
                        {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 text-muted-foreground" />}
                        <span>{copied ? "Copied" : "Copy Text"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleDownloadDoc}
                        disabled={isDownloading}
                        className="px-2.5 py-1 text-xs font-semibold rounded-lg border border-border/60 hover:bg-muted text-foreground transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        title="Download formatted PDF"
                      >
                        {isDownloading ? <Loader2 className="w-3.5 h-3.5 animate-spin text-primary" /> : <Download className="w-3.5 h-3.5 text-muted-foreground" />}
                        <span>{isDownloading ? "Downloading..." : "Download"}</span>
                      </button>
                    </div>
                  </div>

                  {/* Rich Text Editor (Bold, Italic, Underline, Colors, Bullet Lists, Alignment, Clickable Links, etc.) */}
                  <div
                    className="flex-1 overflow-hidden flex flex-col project-docs-quill"
                    onClick={(e) => {
                      const target = e.target as HTMLElement | null;
                      const anchor = target?.closest("a") as HTMLAnchorElement | null;
                      if (anchor && anchor.href && /^https?:\/\//i.test(anchor.href)) {
                        window.open(anchor.href, "_blank", "noopener,noreferrer");
                        return;
                      }
                      // If user clicked directly on a plain-text https:// URL, linkify & open in new tab
                      if (target?.closest(".ql-editor") && typeof window !== "undefined") {
                        const sel = window.getSelection();
                        const node = sel?.anchorNode;
                        if (node && node.nodeType === Node.TEXT_NODE) {
                          const txt = node.nodeValue || "";
                          const offset = sel?.anchorOffset ?? 0;
                          const urlRe = /https?:\/\/[^\s<>"']+/gi;
                          let m: RegExpExecArray | null;
                          while ((m = urlRe.exec(txt))) {
                            if (offset >= m.index && offset <= m.index + m[0].length) {
                              window.open(m[0], "_blank", "noopener,noreferrer");
                              break;
                            }
                          }
                        }
                      }
                    }}
                    onPaste={() => {
                      setTimeout(() => {
                        const ed = quillEditorRef.current;
                        if (!ed) return;
                        const text: string = ed.getText?.() || "";
                        const urlRe = /https?:\/\/[^\s<>"']+/gi;
                        let m: RegExpExecArray | null;
                        let changed = false;
                        while ((m = urlRe.exec(text))) {
                          const fmt = ed.getFormat?.(m.index, m[0].length);
                          if (!fmt?.link) {
                            ed.formatText?.(m.index, m[0].length, "link", m[0], "silent");
                            changed = true;
                          }
                        }
                        if (changed && ed.getHTML) {
                          handleContentChange(ed.getHTML());
                        }
                      }, 30);
                    }}
                    onKeyUp={(e) => {
                      if (e.key === " " || e.key === "Enter") {
                        const ed = quillEditorRef.current;
                        if (!ed) return;
                        const text: string = ed.getText?.() || "";
                        const urlRe = /https?:\/\/[^\s<>"']+/gi;
                        let m: RegExpExecArray | null;
                        let changed = false;
                        while ((m = urlRe.exec(text))) {
                          const fmt = ed.getFormat?.(m.index, m[0].length);
                          if (!fmt?.link) {
                            ed.formatText?.(m.index, m[0].length, "link", m[0], "silent");
                            changed = true;
                          }
                        }
                        if (changed && ed.getHTML) {
                          handleContentChange(ed.getHTML());
                        }
                      }
                    }}
                  >
                    <style>{`
                      .project-docs-quill .quill {
                        display: flex;
                        flex-direction: column;
                        height: 100%;
                        min-height: 0;
                      }
                      .project-docs-quill .ql-toolbar.ql-snow {
                        border: none !important;
                        border-bottom: 1px solid hsl(var(--border) / 0.5) !important;
                        padding: 8px 16px !important;
                        background: hsl(var(--muted) / 0.15);
                        flex-shrink: 0;
                      }
                      .project-docs-quill .ql-container.ql-snow {
                        border: none !important;
                        flex: 1;
                        overflow-y: auto;
                        font-size: 14px;
                      }
                      .project-docs-quill .ql-editor {
                        padding: 20px 24px !important;
                        min-height: 100%;
                        line-height: 1.65;
                      }
                      .project-docs-quill .ql-editor ul {
                        list-style-type: disc !important;
                        padding-left: 1.5rem !important;
                      }
                      .project-docs-quill .ql-editor ol {
                        list-style-type: decimal !important;
                        padding-left: 1.5rem !important;
                      }
                      .project-docs-quill .ql-editor a {
                        color: #2563eb !important;
                        text-decoration: underline !important;
                        font-weight: 500;
                        background-color: rgba(37, 99, 235, 0.08);
                        padding: 0 3px;
                        border-radius: 3px;
                        cursor: pointer !important;
                      }
                      .project-docs-quill .ql-editor a:hover {
                        background-color: rgba(37, 99, 235, 0.16);
                      }
                      .project-docs-quill .ql-snow .ql-picker.ql-size {
                        width: 72px;
                      }
                      .project-docs-quill .ql-snow .ql-picker.ql-size .ql-picker-label::before,
                      .project-docs-quill .ql-snow .ql-picker.ql-size .ql-picker-item::before {
                        content: "14px" !important;
                      }
                      .project-docs-quill .ql-snow .ql-picker.ql-size .ql-picker-label[data-value]::before,
                      .project-docs-quill .ql-snow .ql-picker.ql-size .ql-picker-item[data-value]::before {
                        content: attr(data-value) !important;
                      }
                      .project-docs-quill .ql-snow .ql-picker-options {
                        max-height: 220px;
                        overflow-y: auto;
                        z-index: 50;
                      }
                    `}</style>
                    <Suspense
                      fallback={
                        <div className="flex-1 flex items-center justify-center text-xs text-muted-foreground gap-2">
                          <Loader2 className="w-4 h-4 animate-spin text-primary" />
                          <span>Loading rich text editor...</span>
                        </div>
                      }
                    >
                      <ReactQuill
                        key={activePage.id}
                        theme="snow"
                        value={activePage.content}
                        onChange={(html: string, _delta: any, source: string, editor: any) => {
                          quillEditorRef.current = editor;
                          if (source === "user") {
                            handleContentChange(html);
                          }
                        }}
                        modules={DOCS_QUILL_MODULES}
                        placeholder="Write or paste your ChatGPT output, USP, competitor research, target audience, brand hooks here..."
                        className="h-full flex flex-col"
                      />
                    </Suspense>
                  </div>

                  {/* Quick Info Footer */}
                  <div className="px-5 py-2.5 border-t border-border/50 bg-muted/20 flex items-center justify-between text-[11px] text-muted-foreground shrink-0">
                    <div className="flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-primary" />
                      <span>Formatted for instant copy-pasting to ChatGPT or ad copies</span>
                    </div>
                    <div className="font-semibold text-foreground">
                      Project: <span className="text-primary">{activeProjectName}</span>
                    </div>
                  </div>
                </>
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-muted-foreground">
                  <BookOpen className="w-12 h-12 text-muted-foreground/30 mb-3" />
                  <p className="text-sm font-bold text-foreground">No Document Selected</p>
                  <p className="text-xs text-muted-foreground max-w-sm mt-1">
                    Choose a page from the sidebar or click "Add New Page" to document brand USPs, demographics, and campaign strategies.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Delete Page Confirm Modal (z-[300] so it renders above ProjectDocsModal's z-[280]) */}
      {deleteDocConfirm.isOpen && (
        <div
          className="fixed inset-0 z-[300] flex items-center justify-center p-4 animate-in fade-in duration-150"
          onClick={() => setDeleteDocConfirm((prev) => ({ ...prev, isOpen: false }))}
        >
          <div className="absolute inset-0 bg-black/60 backdrop-blur-xs" />
          <div
            className="relative z-10 w-full max-w-md bg-card border border-border rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-red-50/70 dark:bg-red-950/30 border-b border-border/60 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-full bg-red-100 dark:bg-red-900/50 text-red-600 flex items-center justify-center">
                  <Trash2 className="w-4 h-4" />
                </div>
                <h3 className="text-sm font-black text-foreground">Delete Document Page</h3>
              </div>
              <button
                type="button"
                onClick={() => setDeleteDocConfirm((prev) => ({ ...prev, isOpen: false }))}
                className="p-1 rounded-full text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
                Are you sure you want to delete <strong className="text-foreground">"{deleteDocConfirm.pageTitle}"</strong>? All guidelines, ChatGPT drafts, and notes on this page will be removed.
              </p>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setDeleteDocConfirm((prev) => ({ ...prev, isOpen: false }))}
                  className="px-4 py-1.5 rounded-xl border border-border text-xs font-bold text-foreground hover:bg-muted transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const updated = pages.filter((p) => p.id !== deleteDocConfirm.pageId);
                    setPages(updated);
                    if (activePageId === deleteDocConfirm.pageId) {
                      setActivePageId(updated[0]?.id || "");
                    }
                    setDeleteDocConfirm((prev) => ({ ...prev, isOpen: false }));
                    try {
                      if (currentProjectId) {
                        const res = await api.put<{ status: string; data?: DocPage[] }>(`/projects/${currentProjectId}/docs`, { pages: updated });
                        if (res?.data && Array.isArray(res.data)) {
                          setPages(res.data);
                        }
                      }
                      toast.success("Document page deleted");
                    } catch (err: any) {
                      toast.error(err?.message || "Deleted locally, click Save to sync");
                    }
                  }}
                  className="px-4 py-1.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold shadow-sm transition cursor-pointer"
                >
                  Delete Page
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
