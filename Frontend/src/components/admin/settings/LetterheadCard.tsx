import React, { useState, useEffect, useRef } from "react";
import { FileText, Upload, Trash2, Loader2, Image as ImageIcon, FolderOpen } from "lucide-react";
import { cn } from "@/lib/utils";
import { api } from "@/lib/api";
import { toast } from "@/lib/toast";
import { getMediaUrl } from "@/lib/config";
import { ImageLibraryModal } from "@/components/common/ImageLibraryModal";
import { useAuth } from "@/components/auth/AuthContext";

export function LetterheadCard({ className }: { className?: string }) {
  const { user } = useAuth();
  const isAdmin = ["admin", "superadmin", "subadmin"].includes((user?.role || "").toLowerCase());
  const [letterheadUrl, setLetterheadUrl] = useState<string | null>(null);
  const [localPreviewUrl, setLocalPreviewUrl] = useState<string | null>(null);
  const [cacheBust, setCacheBust] = useState<number>(() => Date.now());
  const [isLoading, setIsLoading] = useState(true);
  const [isUploading, setIsUploading] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isLibraryOpen, setIsLibraryOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const openFilePicker = () => {
    if (isUploading) return;
    fileInputRef.current?.click();
  };

  // Fetch current letterhead URL on mount
  useEffect(() => {
    const fetchLetterhead = async () => {
      try {
        setIsLoading(true);
        const res = await api.get<any>("/settings", {
          showLoader: false,
          showErrorToast: false,
        });
        if (res?.letterhead_url) {
          setLetterheadUrl(res.letterhead_url);
          setCacheBust(Date.now());
        }
      } catch (err) {
        console.warn("Failed to fetch letterhead from /settings", err);
      } finally {
        setIsLoading(false);
      }
    };
    fetchLetterhead();
  }, []);

  const getFullImageUrl = (url: string | null) => {
    if (!url) return "";
    if (url.startsWith("data:") || url.startsWith("blob:")) return url;
    const full = getMediaUrl(url);
    if (!full) return "";
    const sep = full.includes("?") ? "&" : "?";
    return `${full}${sep}v=${cacheBust}`;
  };

  // Select letterhead from existing uploaded images
  const handleSelectFromLibrary = async (selectedUrl: string) => {
    try {
      setIsUploading(true);
      await api.put("/settings", { letterhead_url: selectedUrl });
      setLetterheadUrl(selectedUrl);
      setCacheBust(Date.now());
      window.dispatchEvent(new Event("letterhead-updated"));
      toast.success("Letterhead updated from uploads!");
    } catch (err: any) {
      console.error("Failed to select letterhead from uploads:", err);
      toast.error(err?.message || "Failed to update letterhead");
    } finally {
      setIsUploading(false);
    }
  };

  // Upload letterhead using POST /settings/letterhead (key: 'file')
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      toast.error("Please select a valid image file (PNG / JPG / WEBP)");
      e.target.value = "";
      return;
    }

    const tempBlobUrl = URL.createObjectURL(file);
    setLocalPreviewUrl(tempBlobUrl);

    try {
      setIsUploading(true);
      const fd = new FormData();
      fd.append("file", file);

      const res = await api.post<any>("/settings/letterhead", fd);
      const updatedUrl = res?.letterhead_url || null;
      if (updatedUrl) {
        setLetterheadUrl(updatedUrl);
        setCacheBust(Date.now());
        window.dispatchEvent(new Event("letterhead-updated"));
        toast.success("Letterhead updated successfully!");
      } else {
        // Fallback re-fetch from /settings
        const fresh = await api.get<any>("/settings", { showLoader: false, showErrorToast: false });
        if (fresh?.letterhead_url) {
          setLetterheadUrl(fresh.letterhead_url);
          setCacheBust(Date.now());
          window.dispatchEvent(new Event("letterhead-updated"));
        }
        toast.success("Letterhead updated!");
      }
    } catch (err: any) {
      console.error("Letterhead upload error:", err);
      toast.error(err?.message || "Failed to upload letterhead");
    } finally {
      setLocalPreviewUrl(null);
      URL.revokeObjectURL(tempBlobUrl);
      setIsUploading(false);
      e.target.value = "";
    }
  };

  // Remove letterhead via PUT /settings
  const handleRemoveLetterhead = async () => {
    try {
      setIsDeleting(true);
      await api.put("/settings", { letterhead_url: null });
      setLetterheadUrl(null);
      toast.success("Letterhead removed successfully");
    } catch (err: any) {
      console.error("Failed to remove letterhead:", err);
      toast.error(err?.message || "Failed to remove letterhead");
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div
      className={cn(
        "bg-card border border-border/50 rounded-2xl sm:rounded-3xl p-4 sm:p-8 shadow-sm flex flex-col min-w-0 max-w-full space-y-5",
        className
      )}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 mb-1">
            <FileText className="w-5 h-5 text-primary" />
            <h3 className="text-xl font-black text-foreground">
              Company Letterhead
            </h3>
          </div>
          <p className="text-xs sm:text-sm text-muted-foreground font-medium">
            Upload the official company letterhead header image (e.g. header.png) used when generating official documents and letters.
          </p>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={handleFileUpload}
          className="hidden"
          disabled={isUploading}
        />

        <div className="flex flex-wrap items-center gap-2.5">
          {isAdmin && (
            <button
              type="button"
              onClick={() => setIsLibraryOpen(true)}
              disabled={isUploading}
              className="inline-flex items-center gap-1.5 bg-background hover:bg-muted text-foreground/85 hover:text-foreground px-3.5 py-2 rounded-xl text-sm font-semibold border border-border shadow-2xs transition-colors cursor-pointer disabled:opacity-60"
              title="Choose from previously uploaded images"
            >
              <FolderOpen className="w-4 h-4 text-primary" />
              <span>Choose from Uploads</span>
            </button>
          )}

          <button
            type="button"
            onClick={openFilePicker}
            disabled={isUploading}
            className="inline-flex items-center gap-2 bg-primary text-primary-foreground px-4 py-2 rounded-xl text-sm font-bold shadow-md hover:bg-primary/90 transition-colors cursor-pointer disabled:opacity-60"
          >
            {isUploading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Upload className="w-4 h-4" />
            )}
            <span>{isUploading ? "Uploading..." : letterheadUrl ? "Change Letterhead" : "Upload Letterhead"}</span>
          </button>

          {letterheadUrl && (
            <button
              type="button"
              onClick={handleRemoveLetterhead}
              disabled={isDeleting}
              className="p-2 border border-destructive/30 hover:bg-destructive/10 text-destructive rounded-xl transition-colors cursor-pointer"
              title="Remove Letterhead"
            >
              {isDeleting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Trash2 className="w-4 h-4" />
              )}
            </button>
          )}
        </div>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-10 text-muted-foreground gap-2">
          <Loader2 className="w-5 h-5 animate-spin text-primary" />
          <span className="text-sm font-semibold">Loading letterhead...</span>
        </div>
      ) : (localPreviewUrl || letterheadUrl) ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
              Active Letterhead Header Preview
            </div>
            <button
              type="button"
              onClick={openFilePicker}
              disabled={isUploading}
              className="inline-flex items-center gap-1.5 border border-border bg-background hover:bg-muted/50 text-foreground px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer disabled:opacity-60"
            >
              <Upload className="w-3.5 h-3.5 text-primary" />
              <span>Choose New Image</span>
            </button>
          </div>
          <div
            onClick={openFilePicker}
            title="Click to choose a new letterhead image"
            className="w-full border border-border/70 rounded-2xl bg-muted/20 overflow-hidden p-2 flex items-center justify-center shadow-inner cursor-pointer hover:border-primary/40 transition-colors"
          >
            <img
              src={localPreviewUrl || getFullImageUrl(letterheadUrl)}
              alt="Company Letterhead"
              className="w-full max-h-48 object-contain rounded-xl bg-white shadow-sm"
            />
          </div>
        </div>
      ) : (
        <div className="border border-dashed border-border/80 rounded-2xl p-8 flex flex-col items-center justify-center text-center bg-muted/10 space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-primary/10 text-primary flex items-center justify-center">
            <ImageIcon className="w-6 h-6" />
          </div>
          <div>
            <h4 className="text-sm font-bold text-foreground">No Letterhead Uploaded</h4>
            <p className="text-xs text-muted-foreground mt-0.5">
              Upload a top header banner image (PNG/JPG) to use on official documents.
            </p>
          </div>
          <button
            type="button"
            onClick={openFilePicker}
            disabled={isUploading}
            className="mt-2 inline-flex items-center gap-2 border border-border bg-background hover:bg-muted/50 text-foreground px-4 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer disabled:opacity-60"
          >
            <Upload className="w-3.5 h-3.5 text-primary" />
            <span>Choose Image File</span>
          </button>
        </div>
      )}

      <ImageLibraryModal
        isOpen={isLibraryOpen}
        onClose={() => setIsLibraryOpen(false)}
        onSelect={handleSelectFromLibrary}
        currentValue={letterheadUrl}
        defaultFolder="settings"
        title="Choose Company Letterhead"
      />
    </div>
  );
}
