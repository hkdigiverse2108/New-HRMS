import { api } from "@/lib/api";

/** A catalog service picked from the invoice "Item Description" dropdown. Rate and discounts are per unit. */
export interface InvoiceService {
  _id: string;
  description: string;
  sac: string;
  rate: number;
  /** Minimum allowed selling price */
  min_price?: number | undefined;
  /** Maximum allowed selling price */
  max_price?: number | undefined;
  /** Discount in percent */
  discount: number;
  /** Discount in rupees per unit */
  discount_amount: number;
  /** Which of the two the user typed; the other is derived from the rate */
  discount_type: "percent" | "amount";
  /** Rate after discount */
  amount: number;
  updated_at?: string;
}

export type InvoiceServiceInput = Pick<
  InvoiceService,
  "description" | "sac" | "rate" | "min_price" | "max_price" | "discount" | "discount_amount" | "discount_type"
>;

export const fetchInvoiceServices = () =>
  api.get<InvoiceService[]>("/invoice-services", { showLoader: false, showErrorToast: false });

export const createInvoiceService = (data: InvoiceServiceInput) => api.post<InvoiceService>("/invoice-services", data);

export const updateInvoiceService = (id: string, data: InvoiceServiceInput) =>
  api.put<InvoiceService>(`/invoice-services/${id}`, data);

export const deleteInvoiceService = (id: string) => api.delete(`/invoice-services/${id}`);

const round = (n: number, dp: number) => {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
};

/** Text-input state for the add/edit form. Numbers stay strings so the boxes can be empty. */
export interface ServiceFormState {
  description: string;
  sac: string;
  rate: string;
  minPrice: string;
  maxPrice: string;
  discountPercent: string;
  discountAmount: string;
  /** Which discount box was typed in last; the other one is calculated from it */
  discountType: "percent" | "amount";
}

export const EMPTY_SERVICE_FORM: ServiceFormState = {
  description: "",
  sac: "",
  rate: "",
  minPrice: "",
  maxPrice: "",
  discountPercent: "",
  discountAmount: "",
  discountType: "amount",
};

const show = (n: number) => (n ? String(n) : "");

export const formFromService = (s: InvoiceService): ServiceFormState => ({
  description: s.description,
  sac: s.sac || "",
  rate: String(s.rate),
  minPrice: show(s.min_price || 0),
  maxPrice: show(s.max_price || 0),
  discountPercent: show(s.discount),
  discountAmount: show(s.discount_amount),
  discountType: s.discount_type || "amount",
});

/** Re-derives the discount that was not typed. `type` says which one is the source of truth. */
function withDerived(form: ServiceFormState, type: "percent" | "amount"): ServiceFormState {
  const rate = parseFloat(form.rate) || 0;
  if (type === "percent") {
    const pct = Math.min(100, parseFloat(form.discountPercent) || 0);
    return { ...form, discountType: type, discountAmount: show(round((rate * pct) / 100, 2)) };
  }
  const amt = Math.min(rate, parseFloat(form.discountAmount) || 0);
  return { ...form, discountType: type, discountPercent: show(rate ? round((amt / rate) * 100, 2) : 0) };
}

export const setServiceRate = (form: ServiceFormState, rate: string) => withDerived({ ...form, rate }, form.discountType);

export const setServicePercent = (form: ServiceFormState, discountPercent: string) =>
  withDerived({ ...form, discountPercent }, "percent");

export const setServiceDiscountAmount = (form: ServiceFormState, discountAmount: string) =>
  withDerived({ ...form, discountAmount }, "amount");

export const payloadFromForm = (form: ServiceFormState): InvoiceServiceInput => ({
  description: form.description.trim(),
  sac: form.sac.trim(),
  rate: parseFloat(form.rate) || 0,
  min_price: parseFloat(form.minPrice) || 0,
  max_price: parseFloat(form.maxPrice) || 0,
  discount: parseFloat(form.discountPercent) || 0,
  discount_amount: parseFloat(form.discountAmount) || 0,
  discount_type: form.discountType,
});

/** Exports the Services Catalog as an A4 vector PDF (instant, no DOM/html2canvas hang) with today's date in the filename. */
export async function exportServicesCatalogPdf(services: InvoiceService[]): Promise<string> {
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, "0");
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const yyyy = now.getFullYear();
  const dateLabel = `${dd}-${mm}-${yyyy}`;
  const fileName = `Services-Rate-List-${dateLabel}.pdf`;

  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });

  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const marginX = 12;
  const contentW = pageW - marginX * 2; // 186mm

  const rs = (n: number) =>
    `Rs. ${Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const drawHeader = (pageNum: number) => {
    doc.setFillColor(15, 37, 82);
    doc.rect(marginX, 12, contentW, 16, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(13);
    doc.text("Services & Pricing Catalog", marginX + 4, 19.5);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.text("Official Service Rate, Minimum & Maximum Pitch Limits", marginX + 4, 24.5);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.text(`Date: ${dateLabel}`, pageW - marginX - 4, 19.5, { align: "right" });
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.text(`Page ${pageNum}`, pageW - marginX - 4, 24.5, { align: "right" });

    // Table column header
    const yHead = 32;
    doc.setFillColor(241, 245, 249);
    doc.rect(marginX, yHead, contentW, 8, "F");
    doc.setDrawColor(203, 213, 225);
    doc.line(marginX, yHead + 8, marginX + contentW, yHead + 8);
    doc.setTextColor(15, 23, 42);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.text("Service / Description", marginX + 3, yHead + 5.5);
    doc.text("SAC", marginX + 94, yHead + 5.5);
    doc.text("Standard Rate", marginX + 128, yHead + 5.5, { align: "right" });
    doc.text("Min Price", marginX + 156, yHead + 5.5, { align: "right" });
    doc.text("Max Price", marginX + contentW - 3, yHead + 5.5, { align: "right" });

    return yHead + 10;
  };

  let pageNum = 1;
  let y = drawHeader(pageNum);

  services.forEach((s, idx) => {
    const descLines = doc.splitTextToSize(String(s.description || "-"), 86) as string[];
    const rowH = Math.max(8, descLines.length * 4.5 + 3);

    if (y + rowH > pageH - 14) {
      doc.addPage();
      pageNum += 1;
      y = drawHeader(pageNum);
    }

    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(marginX, y - 2, contentW, rowH, "F");
    }

    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text(descLines, marginX + 3, y + 2.5);

    doc.setFont("helvetica", "normal");
    doc.setTextColor(71, 85, 105);
    doc.text(String(s.sac || "-"), marginX + 94, y + 2.5);

    doc.setFont("helvetica", "bold");
    doc.setTextColor(15, 23, 42);
    doc.text(rs(s.rate), marginX + 128, y + 2.5, { align: "right" });

    doc.setTextColor(180, 83, 9);
    doc.text(s.min_price ? rs(s.min_price) : "-", marginX + 156, y + 2.5, { align: "right" });

    doc.setTextColor(5, 150, 105);
    doc.text(s.max_price ? rs(s.max_price) : "-", marginX + contentW - 3, y + 2.5, { align: "right" });

    doc.setDrawColor(226, 232, 240);
    doc.line(marginX, y + rowH - 2, marginX + contentW, y + rowH - 2);
    y += rowH;
  });

  doc.save(fileName);
  return fileName;
}
