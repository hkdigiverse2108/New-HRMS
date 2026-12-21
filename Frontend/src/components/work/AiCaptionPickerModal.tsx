import React, { useEffect, useState } from "react";
import {
  Sparkles,
  X,
  Loader2,
  Check,
  Copy,
  FileText,
  Image as ImageIcon,
  Hash,
  AlertCircle,
} from "lucide-react";
import { api } from "@/lib/api";
import { toast } from "@/lib/toast";

export interface N8nCaptionProvider {
  provider: string;
  label: string;
  model?: string | null;
  ok: boolean;
  caption: string;
  keywords: string[];
  recommended_hashtags: string[];
  extra_hashtags: string[];
  full_text: string;
  error?: string | null;
}

interface N8nCaptionResponse {
  ok: boolean;
  input_type: string;
  providers_ok: number;
  providers: N8nCaptionProvider[];
}

interface AiCaptionPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectCaption: (captionText: string) => void;
  initialScript?: string;
  initialImageUrl?: string;
}

export const AiCaptionPickerModal: React.FC<AiCaptionPickerModalProps> = ({
  isOpen,
  onClose,
  onSelectCaption,
  initialScript = "",
  initialImageUrl = "",
}) => {
  const [mode, setMode] = useState<"script" | "image_url">(
    initialImageUrl && !initialScript ? "image_url" : "script"
  );
  const [scriptText, setScriptText] = useState(initialScript);
  const [imageUrl, setImageUrl] = useState(initialImageUrl);
  const [isGenerating, setIsGenerating] = useState(false);
  const [providers, setProviders] = useState<N8nCaptionProvider[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setScriptText(initialScript);
      setImageUrl(initialImageUrl);
      setMode(initialImageUrl && !initialScript ? "image_url" : "script");
      setErrorMsg(null);
    }
  }, [isOpen, initialScript, initialImageUrl]);

  if (!isOpen) return null;

  const handleGenerate = async () => {
    const payload: { script?: string; image_url?: string } = {};
    if (mode === "script") {
      if (!scriptText.trim()) {
        toast.error("Please enter a script or topic first");
        return;
      }
      payload.script = scriptText.trim();
    } else {
      if (!imageUrl.trim()) {
        toast.error("Please enter an image URL first");
        return;
      }
      payload.image_url = imageUrl.trim();
    }

    setIsGenerating(true);
    setErrorMsg(null);
    try {
      const res = await api.post<N8nCaptionResponse>("/social/captions/n8n-generate", payload, {
        showLoader: false,
      });
      setProviders(res?.providers || []);
      if (!res?.providers?.some((p) => p.ok)) {
        setErrorMsg("No AI provider returned a caption. Please try again.");
      }
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to generate captions");
    } finally {
      setIsGenerating(false);
    }
  };

  const handleCopy = (key: string, text: string) => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  const handlePick = (text: string, label: string) => {
    onSelectCaption(text);
    toast.success(`${label} caption selected!`);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[400] flex items-center justify-center bg-black/55 backdrop-blur-sm p-4">
      <div className="w-full max-w-5xl max-h-[90vh] flex flex-col rounded-2xl border border-border bg-background shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-border bg-gradient-to-r from-primary/10 via-background to-background">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-primary text-primary-foreground flex items-center justify-center shadow-sm">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-black text-foreground">AI Caption Generator (3 AIs)</h3>
              <p className="text-[11px] text-muted-foreground">
                Generate captions from Script or Image URL using Groq, Gemini &amp; OpenAI and select one
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Input Mode Switch */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setMode("script")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                mode === "script"
                  ? "bg-primary text-primary-foreground border-primary shadow-sm"
                  : "bg-muted/40 text-muted-foreground border-border hover:bg-muted"
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              Script / Topic
            </button>
            <button
              type="button"
              onClick={() => setMode("image_url")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                mode === "image_url"
                  ? "bg-primary text-primary-foreground border-primary shadow-sm"
                  : "bg-muted/40 text-muted-foreground border-border hover:bg-muted"
              }`}
            >
              <ImageIcon className="w-3.5 h-3.5" />
              Image URL
            </button>
          </div>

          {/* Input Box */}
          <div className="space-y-2">
            {mode === "script" ? (
              <textarea
                rows={3}
                value={scriptText}
                onChange={(e) => setScriptText(e.target.value)}
                placeholder="Paste reel script, concept, or topic here..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-muted/40 border border-border text-xs focus:outline-none focus:ring-2 focus:ring-primary/25 resize-y"
              />
            ) : (
              <input
                type="text"
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                placeholder="https://example.com/your-photo.jpg"
                className="w-full px-3.5 py-2.5 rounded-xl bg-muted/40 border border-border text-xs focus:outline-none focus:ring-2 focus:ring-primary/25"
              />
            )}

            <div className="flex items-center justify-between">
              <span className="text-[11px] text-muted-foreground">
                Returns up to 3 AI options (Groq, Gemini, OpenAI)
              </span>
              <button
                type="button"
                onClick={handleGenerate}
                disabled={isGenerating}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-bold shadow-sm hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                {isGenerating ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Generating 3 AI Captions...
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    Generate Captions
                  </>
                )}
              </button>
            </div>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-xs text-rose-600 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* 3 AI Result Cards */}
          {providers.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-1">
              {providers.map((p) => (
                <div
                  key={p.provider}
                  className={`flex flex-col rounded-2xl border p-4 space-y-3 ${
                    p.ok
                      ? "border-border bg-card shadow-sm"
                      : "border-rose-200/70 bg-rose-50/40 dark:bg-rose-950/10 opacity-80"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 border-b border-border/60 pb-2">
                    <div>
                      <div className="text-xs font-black text-foreground">{p.label}</div>
                      {p.model && (
                        <div className="text-[10px] text-muted-foreground font-mono truncate max-w-[170px]">
                          {p.model}
                        </div>
                      )}
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        p.ok ? "bg-emerald-500/10 text-emerald-600" : "bg-rose-500/10 text-rose-600"
                      }`}
                    >
                      {p.ok ? "Ready" : "Unavailable"}
                    </span>
                  </div>

                  {p.ok ? (
                    <>
                      <div className="flex-1 space-y-2.5">
                        <p className="text-xs text-foreground/90 whitespace-pre-wrap leading-relaxed bg-muted/30 rounded-xl p-2.5 border border-border/40">
                          {p.caption}
                        </p>

                        {p.recommended_hashtags.length > 0 && (
                          <div className="space-y-1">
                            <div className="flex items-center gap-1 text-[10px] font-bold text-muted-foreground uppercase">
                              <Hash className="w-3 h-3" /> Recommended Hashtags
                            </div>
                            <p className="text-[11px] text-primary font-medium leading-relaxed">
                              {p.recommended_hashtags.join(" ")}
                            </p>
                          </div>
                        )}

                        {p.keywords.length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {p.keywords.slice(0, 6).map((kw) => (
                              <span
                                key={kw}
                                className="px-1.5 py-0.5 rounded-md bg-muted text-[10px] text-muted-foreground"
                              >
                                {kw}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-col gap-1.5 pt-2 border-t border-border/60">
                        <button
                          type="button"
                          onClick={() => handlePick(p.full_text, p.label)}
                          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-primary text-primary-foreground text-[11px] font-bold hover:opacity-90 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Use Caption + Hashtags
                        </button>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => handlePick(p.caption, p.label)}
                            className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-xl bg-primary/10 text-primary hover:bg-primary/20 text-[11px] font-bold cursor-pointer"
                          >
                            Caption Only
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCopy(p.provider, p.full_text)}
                            className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-xl border border-border hover:bg-muted text-[11px] font-semibold cursor-pointer"
                          >
                            {copiedKey === p.provider ? (
                              <Check className="w-3 h-3 text-emerald-600" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                          </button>
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className="text-[11px] text-rose-600 leading-relaxed">
                      {p.error || "Provider failed to respond."}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
