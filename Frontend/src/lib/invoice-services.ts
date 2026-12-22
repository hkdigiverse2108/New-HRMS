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

/** Exports the Services Catalog as an A4 PDF with today's date in the filename. */
export async function exportServicesCatalogPdf(services: InvoiceService[]): Promise<string> {
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, "0");
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const yyyy = now.getFullYear();
  const dateLabel = `${dd}-${mm}-${yyyy}`;
  const fileName = `Services-Rate-List-${dateLabel}.pdf`;

  const escapeHtml = (v: string) =>
    String(v || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const inr = (n: number) =>
    `₹ ${Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const rowsHtml = services
    .map(
      (s, i) => `
      <tr style="background:${i % 2 === 0 ? "#ffffff" : "#f8fafc"};">
        <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;font-weight:700;color:#0f172a;">${escapeHtml(s.description)}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;color:#475569;">${escapeHtml(s.sac || "-")}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;text-align:right;font-family:monospace;font-weight:700;color:#0f172a;">${inr(s.rate)}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;text-align:right;font-family:monospace;font-weight:700;color:#d97706;">${s.min_price ? inr(s.min_price) : "-"}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;text-align:right;font-family:monospace;font-weight:700;color:#059669;">${s.max_price ? inr(s.max_price) : "-"}</td>
      </tr>`
    )
    .join("");

  const wrapper = document.createElement("div");
  wrapper.style.cssText = "position:fixed;left:-10000px;top:0;width:190mm;background:#ffffff;padding:10mm;font-family:'Segoe UI',Arial,sans-serif;color:#0f172a;";
  wrapper.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #0f2552;padding-bottom:10px;margin-bottom:14px;">
      <div>
        <div style="font-size:18px;font-weight:900;color:#0f2552;">Services &amp; Pricing Catalog</div>
        <div style="font-size:11px;color:#64748b;margin-top:2px;">Official Service Rate, Minimum &amp; Maximum Pitch Limits</div>
      </div>
      <div style="font-size:11px;font-weight:700;color:#0f2552;background:#f1f5f9;padding:4px 10px;border-radius:6px;">
        Date: ${dateLabel}
      </div>
    </div>
    <table style="width:100%;border-collapse:collapse;font-size:11px;">
      <thead>
        <tr style="background:#0f2552;color:#ffffff;">
          <th style="padding:9px 10px;text-align:left;">Service / Description</th>
          <th style="padding:9px 10px;text-align:left;width:70px;">SAC</th>
          <th style="padding:9px 10px;text-align:right;width:105px;">Standard Rate</th>
          <th style="padding:9px 10px;text-align:right;width:105px;">Min Price</th>
          <th style="padding:9px 10px;text-align:right;width:105px;">Max Price</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  `;
  document.body.appendChild(wrapper);

  try {
    const html2pdfModule: any = await import("html2pdf.js");
    const html2pdf = html2pdfModule.default || html2pdfModule;
    await html2pdf()
      .set({
        margin: 8,
        filename: fileName,
        image: { type: "jpeg", quality: 0.98 },
        html2canvas: { scale: 2, backgroundColor: "#ffffff" },
        jsPDF: { unit: "mm", format: "a4", orientation: "portrait" },
      })
      .from(wrapper)
      .save();
    return fileName;
  } finally {
    wrapper.remove();
  }
}
