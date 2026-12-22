import React, { useState } from "react";
import {
  IndianRupee,
  Trash2,
  Plus,
  Pencil,
  CheckCircle2,
  X,
  Loader2,
  MessageSquare,
} from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { DatePicker } from "@/components/ui/date-picker";
import { toast } from "@/lib/toast";

export interface FinancePaymentItem {
  id: string;
  date: string;
  amount: number;
  work_from?: string | undefined;
  work_to?: string | undefined;
  next_reminder?: string | undefined;
  note?: string | undefined;
  services?: string[] | undefined;
  assigned_to?: string | undefined;
}

export interface FinancePaymentInput {
  date: string;
  amount: number;
  work_from?: string | undefined;
  work_to?: string | undefined;
  next_reminder?: string | undefined;
  note?: string | undefined;
  services?: string[] | undefined;
  assigned_to?: string | undefined;
}

interface ClientFinanceModalProps {
  isOpen: boolean;
  onClose: () => void;
  clientName: string;
  companyName?: string | undefined;
  totalBudget?: number | undefined;
  payments?: FinancePaymentItem[] | undefined;
  followups?: Array<{ id?: string; text: string; created_at?: string; user_name?: string }> | undefined;
  onSavePayment: (payment: FinancePaymentInput) => Promise<void>;
  onUpdatePayment?: ((paymentId: string, payment: FinancePaymentInput) => Promise<void>) | undefined;
  onDeletePayment?: ((paymentId: string) => Promise<void>) | undefined;
  employees?: Array<{ id: string; name: string }> | undefined;
}

const EMPTY_FORM = () => ({
  date: new Date().toISOString().split("T")[0],
  amount: "",
  work_from: "",
  work_to: "",
  next_reminder: "",
  note: "",
  services: [] as string[],
  assigned_to: "",
});

export const ClientFinanceModal: React.FC<ClientFinanceModalProps> = ({
  isOpen,
  onClose,
  clientName,
  companyName,
  totalBudget = 0,
  payments = [],
  followups = [],
  onSavePayment,
  onUpdatePayment,
  onDeletePayment,
  employees = [],
}) => {
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [serviceDraft, setServiceDraft] = useState("");
  const [formData, setFormData] = useState<{
    date: string | undefined;
    amount: string;
    work_from: string | undefined;
    work_to: string | undefined;
    next_reminder: string | undefined;
    note: string;
    services: string[];
    assigned_to: string;
  }>(EMPTY_FORM);

  const totalReceived = payments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
  const totalDue = Math.max(0, (Number(totalBudget) || 0) - totalReceived);

  const resetForm = () => {
    setFormData(EMPTY_FORM());
    setServiceDraft("");
    setEditingId(null);
    setIsFormOpen(false);
  };

  const handleAddService = () => {
    const parts = serviceDraft
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) return;
    setFormData((prev) => ({
      ...prev,
      services: Array.from(new Set([...prev.services, ...parts])),
    }));
    setServiceDraft("");
  };

  const handleStartEdit = (p: FinancePaymentItem) => {
    setEditingId(p.id);
    setFormData({
      date: p.date || new Date().toISOString().slice(0, 10),
      amount: String(p.amount || ""),
      work_from: p.work_from || "",
      work_to: p.work_to || "",
      next_reminder: p.next_reminder || "",
      note: p.note || "",
      services: Array.isArray(p.services) ? [...p.services] : [],
      assigned_to: p.assigned_to || "",
    });
    setServiceDraft("");
    setIsFormOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.amount || Number(formData.amount) <= 0) {
      toast.error("Please enter a valid payment amount");
      return;
    }

    const extraServices = serviceDraft
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const finalServices = Array.from(new Set([...formData.services, ...extraServices]));

    const payload: FinancePaymentInput = {
      date: formData.date || new Date().toISOString().slice(0, 10),
      amount: Number(formData.amount),
      work_from: formData.work_from || undefined,
      work_to: formData.work_to || undefined,
      next_reminder: formData.next_reminder || undefined,
      note: formData.note.trim() || undefined,
      services: finalServices.length > 0 ? finalServices : undefined,
      assigned_to: formData.assigned_to || undefined,
    };

    try {
      setIsSubmitting(true);
      if (editingId && onUpdatePayment) {
        await onUpdatePayment(editingId, payload);
        toast.success("Payment updated successfully!");
      } else {
        await onSavePayment(payload);
        toast.success("Payment saved successfully!");
      }
      resetForm();
    } catch (err: any) {
      toast.error(err?.message || "Failed to save payment");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!onDeletePayment) return;
    if (!window.confirm("Are you sure you want to delete this payment entry?")) return;
    try {
      setDeletingId(id);
      await onDeletePayment(id);
      if (editingId === id) resetForm();
    } catch (err: any) {
      toast.error(err?.message || "Failed to delete payment");
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="w-[calc(100vw-1rem)] sm:w-full max-w-3xl max-h-[92dvh] flex flex-col gap-0 bg-card border-border/60 rounded-2xl sm:rounded-3xl p-0 overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-4 sm:px-6 py-3 sm:py-4 pr-12 sm:pr-14 border-b border-border/50 bg-muted/20 flex flex-wrap items-center justify-between gap-x-3 gap-y-2.5 shrink-0">
          <div className="flex items-center gap-3 min-w-0 flex-1 basis-56">
            <div className="w-10 h-10 rounded-2xl bg-emerald-500/10 text-emerald-600 flex items-center justify-center font-bold shrink-0">
              <IndianRupee className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <DialogTitle className="text-sm sm:text-base font-black text-foreground leading-snug">
                Client Finance &amp; Payment Ledger
              </DialogTitle>
              <p className="text-xs text-muted-foreground break-words">
                {clientName} {companyName ? `(${companyName})` : ""}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              if (isFormOpen) {
                resetForm();
              } else {
                setEditingId(null);
                setFormData(EMPTY_FORM());
                setIsFormOpen(true);
              }
            }}
            className="px-3.5 py-2 bg-primary text-primary-foreground font-bold text-xs rounded-xl hover:bg-primary/90 transition shadow-sm flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{isFormOpen ? "Cancel" : "Add Payment"}</span>
          </button>
        </div>

        <div className="p-4 sm:p-6 space-y-4 sm:space-y-5 text-xs flex-1 min-h-0 overflow-y-auto">
          {/* Financial Summary Cards (Total Budget / Received / Due) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-2xl bg-muted/20 border border-border/50">
              <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                Total Deal / Budget
              </span>
              <h3 className="text-xl font-black text-foreground font-mono mt-0.5">
                ₹{(Number(totalBudget) || 0).toLocaleString("en-IN")}
              </h3>
            </div>
            <div className="p-3.5 rounded-2xl bg-emerald-500/5 border border-emerald-500/20">
              <span className="text-[10px] font-bold text-emerald-700 uppercase tracking-wider">
                Total Received ({payments.length})
              </span>
              <h3 className="text-xl font-black text-emerald-600 font-mono mt-0.5">
                ₹{totalReceived.toLocaleString("en-IN")}
              </h3>
            </div>
            <div className="p-3.5 rounded-2xl bg-amber-500/5 border border-amber-500/20">
              <span className="text-[10px] font-bold text-amber-700 uppercase tracking-wider">
                Pending / Due Amount
              </span>
              <h3 className="text-xl font-black text-amber-600 font-mono mt-0.5">
                ₹{totalDue.toLocaleString("en-IN")}
              </h3>
            </div>
          </div>

          {/* Add / Edit Payment Form */}
          {isFormOpen && (
            <form onSubmit={handleSubmit} className="p-4 rounded-2xl bg-muted/30 border border-border/60 space-y-3">
              <h4 className="font-bold text-foreground text-xs flex items-center gap-1.5">
                {editingId ? <Pencil className="w-3.5 h-3.5 text-primary" /> : <Plus className="w-3.5 h-3.5 text-primary" />}
                <span>{editingId ? "Edit Payment Entry" : "Log New Payment"}</span>
              </h4>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[10px] font-bold text-muted-foreground uppercase mb-1">Date *</label>
                  <DatePicker
                    value={formData.date}
                    onChange={(val) => setFormData({ ...formData, date: val })}
                    placeholder="Payment Date"
                    className="w-full h-9 rounded-xl text-xs"
                    required
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-muted-foreground uppercase mb-1">Amount (₹) *</label>
                  <input
                    type="number"
                    min="0"
                    value={formData.amount}
                    onChange={(e) => setFormData({ ...formData, amount: e.target.value })}
                    placeholder="e.g. 50000"
                    required
                    className="w-full px-3 h-9 rounded-xl border border-border/60 bg-background text-foreground text-xs font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-muted-foreground uppercase mb-1">Next Reminder</label>
                  <DatePicker
                    value={formData.next_reminder}
                    onChange={(val) => setFormData({ ...formData, next_reminder: val })}
                    placeholder="Next Reminder"
                    className="w-full h-9 rounded-xl text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-muted-foreground uppercase mb-1">Work From</label>
                  <DatePicker
                    value={formData.work_from}
                    onChange={(val) => setFormData({ ...formData, work_from: val })}
                    placeholder="From Date"
                    className="w-full h-9 rounded-xl text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-muted-foreground uppercase mb-1">Work To</label>
                  <DatePicker
                    value={formData.work_to}
                    minDate={formData.work_from}
                    onChange={(val) => setFormData({ ...formData, work_to: val })}
                    placeholder="To Date"
                    className="w-full h-9 rounded-xl text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-muted-foreground uppercase mb-1">Follow-up Owner</label>
                  <select
                    value={formData.assigned_to}
                    onChange={(e) => setFormData({ ...formData, assigned_to: e.target.value })}
                    className="w-full px-2.5 h-9 rounded-xl border border-border/60 bg-background text-foreground text-xs"
                  >
                    <option value="">Auto (Finance Team)</option>
                    {employees.map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Services Multi-Input */}
              <div className="space-y-1.5">
                <label className="block text-[10px] font-bold text-muted-foreground uppercase">
                  Services Covered (e.g. Social Media Management, Marketing)
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={serviceDraft}
                    onChange={(e) => setServiceDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleAddService();
                      }
                    }}
                    placeholder="Type service name and click + Add..."
                    className="flex-1 px-3 h-8 rounded-xl border border-border/60 bg-background text-foreground text-xs"
                  />
                  <button
                    type="button"
                    onClick={handleAddService}
                    className="px-3 h-8 rounded-xl bg-primary/10 text-primary hover:bg-primary/20 font-bold text-xs cursor-pointer"
                  >
                    + Add
                  </button>
                </div>
                {formData.services.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {formData.services.map((srv) => (
                      <span
                        key={srv}
                        className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-primary/10 text-primary border border-primary/20 text-[11px] font-semibold"
                      >
                        {srv}
                        <button
                          type="button"
                          onClick={() =>
                            setFormData((prev) => ({
                              ...prev,
                              services: prev.services.filter((s) => s !== srv),
                            }))
                          }
                          className="hover:text-rose-600 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  value={formData.note}
                  onChange={(e) => setFormData({ ...formData, note: e.target.value })}
                  placeholder="Optional payment remarks / invoice number..."
                  className="flex-1 px-3 h-9 rounded-xl border border-border/60 bg-background text-foreground text-xs"
                />
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-4 h-9 bg-primary hover:bg-primary/90 text-primary-foreground font-bold text-xs rounded-xl transition flex items-center justify-center gap-1.5 shadow-sm cursor-pointer shrink-0"
                >
                  {isSubmitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                  <span>{editingId ? "Update Payment" : "Save Payment"}</span>
                </button>
              </div>
            </form>
          )}

          {/* Payment List */}
          <div className="space-y-2 pr-1">
            {payments.length === 0 ? (
              <p className="text-center py-6 text-muted-foreground font-semibold">
                No payment entries recorded yet for this client.
              </p>
            ) : (
              payments.map((p) => (
                <div
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-2xl border border-border/40 bg-muted/20 hover:bg-muted/30 transition"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-3">
                      <span className="font-mono font-bold text-foreground">{p.date}</span>
                      <span className="font-mono font-black text-emerald-600 text-sm">
                        ₹{Number(p.amount).toLocaleString("en-IN")}
                      </span>
                    </div>
                    {p.services && p.services.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {p.services.map((s) => (
                          <span
                            key={s}
                            className="px-2 py-0.5 rounded-md bg-primary/10 text-primary text-[10px] font-bold"
                          >
                            {s}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    {(p.work_from || p.work_to) && (
                      <span className="font-semibold">
                        Work: {p.work_from || ""}{p.work_from && p.work_to ? " → " : ""}{p.work_to || ""}
                      </span>
                    )}
                    {p.next_reminder && (
                      <span className="font-bold text-amber-600 bg-amber-500/10 px-2 py-0.5 rounded-lg border border-amber-500/20">
                        Next: {p.next_reminder}
                      </span>
                    )}
                    {p.note && <span className="italic truncate max-w-[180px]" title={p.note}>&quot;{p.note}&quot;</span>}

                    {onUpdatePayment && (
                      <button
                        type="button"
                        onClick={() => handleStartEdit(p)}
                        className="p-1.5 text-muted-foreground hover:text-primary hover:bg-primary/10 rounded-lg transition cursor-pointer"
                        title="Edit Entry"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    )}

                    {onDeletePayment && (
                      <button
                        type="button"
                        onClick={() => handleDelete(p.id)}
                        disabled={deletingId === p.id}
                        className="p-1.5 text-muted-foreground hover:text-rose-600 hover:bg-rose-500/10 rounded-lg transition cursor-pointer disabled:opacity-50"
                        title="Delete Entry"
                      >
                        {deletingId === p.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Client Follow-ups Section */}
          {followups.length > 0 && (
            <div className="pt-2 border-t border-border/50 space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-muted-foreground uppercase">
                <MessageSquare className="w-3.5 h-3.5 text-primary" />
                <span>Payment &amp; Client Follow-ups ({followups.length})</span>
              </div>
              <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                {followups.map((f, idx) => (
                  <div
                    key={f.id || idx}
                    className="p-2.5 rounded-xl bg-muted/20 border border-border/40 text-[11px] flex items-center justify-between gap-2"
                  >
                    <span className="text-foreground/90">{f.text}</span>
                    {f.created_at && (
                      <span className="text-[10px] text-muted-foreground shrink-0">
                        {String(f.created_at).slice(0, 10)}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};
