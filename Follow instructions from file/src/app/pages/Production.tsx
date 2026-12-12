import { useState, useMemo, useEffect } from "react";
import { Link } from "react-router";
import {
  Package, Plus, Search, X, Check, RefreshCw, Calendar, Trash2,
  Printer, Layers, Box, Sparkles, Snowflake, Thermometer,
  AlertTriangle, Clock, CheckCircle2, Copy, ShieldAlert, Archive,
  ChevronDown
} from "lucide-react";
import { useApp } from "../context/AppContext";
import type { ProductionBatch, StorageLocation } from "../context/AppContext";
import { AccessDenied } from "../components/AccessDenied";

const STORAGE_LOCATIONS: StorageLocation[] = [
  "Freezer 1 (Main Commissary)",
  "Freezer 2 (Buffer Storage)",
  "Chiller 1 (Active Prep Holding)",
  "Quarantine / Spoilage Bin",
];

const DEFAULT_SHELF_LIFE_DAYS: Record<string, number> = {
  siomai: 14,
  dimsum: 14,
  sauce: 30,
  garlic: 30,
  beverage: 2,
  gulaman: 2,
  default: 14,
};

function getShelfLifeDefault(category?: string): number {
  if (!category) return DEFAULT_SHELF_LIFE_DAYS.default;
  const cat = category.toLowerCase();
  for (const [key, days] of Object.entries(DEFAULT_SHELF_LIFE_DAYS)) {
    if (cat.includes(key)) return days;
  }
  return DEFAULT_SHELF_LIFE_DAYS.default;
}

function calculateExpiryDate(producedDate: string, days: number | string): string {
  try {
    const d = new Date(producedDate);
    if (isNaN(d.getTime())) return producedDate;
    const numDays = Number(days);
    d.setDate(d.getDate() + (Number.isFinite(numDays) && numDays >= 0 ? numDays : 0));
    return d.toISOString().split("T")[0];
  } catch (_) {
    return producedDate;
  }
}

export function getDaysRemaining(expiryDate: string): number {
  try {
    const parts = expiryDate.split("-").map(Number);
    if (parts.length === 3 && !isNaN(parts[0]) && !isNaN(parts[1]) && !isNaN(parts[2])) {
      const expMidnight = new Date(parts[0], parts[1] - 1, parts[2]).getTime();
      const now = new Date();
      const nowMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      return Math.round((expMidnight - nowMidnight) / (1000 * 60 * 60 * 24));
    }
    const now = new Date();
    const exp = new Date(expiryDate);
    return Math.ceil((exp.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
  } catch (_) {
    return 0;
  }
}

export function getNearExpiryThresholdDays(shelfLifeDays: number): number {
  const shelf = Number.isFinite(Number(shelfLifeDays)) && Number(shelfLifeDays) >= 0 ? Number(shelfLifeDays) : 14;
  if (shelf <= 1) return 0; // 0 or 1-day shelf life: only alerts on the expiration day itself (0 days remaining)
  if (shelf <= 3) return 1; // 2 to 3 days shelf life: alerts on final 1 day or expiration day
  if (shelf <= 5) return 1; // 4 to 5 days shelf life: alerts on final 1 day or expiration day
  if (shelf <= 7) return 2; // 6 to 7 days shelf life: alerts on final 2 days
  if (shelf <= 14) return 3; // 8 to 14 days shelf life: alerts on final 3 days
  return Math.min(5, Math.max(3, Math.round(shelf * 0.2))); // Longer frozen storage: alerts on final 20% (max 5 days)
}

export function isBatchNearExpiry(
  daysRemaining: number,
  shelfLifeDays: number,
  producedDate?: string
): boolean {
  if (daysRemaining < 0) return false; // Already expired

  const shelf = Number.isFinite(Number(shelfLifeDays)) && Number(shelfLifeDays) >= 0 ? Number(shelfLifeDays) : 14;
  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

  // Batches produced today (or future) with at least 1 day shelf life are fresh on production day
  if (producedDate && producedDate >= todayStr && shelf >= 1) {
    return false;
  }

  // Batches that still have 60% or more of their total shelf life remaining are considered fresh
  if (shelf > 0 && daysRemaining >= shelf * 0.6) {
    return false;
  }

  const threshold = getNearExpiryThresholdDays(shelf);
  return daysRemaining <= threshold;
}

export function Production() {
  const {
    productionBatches,
    loadingProductionBatches,
    refreshProductionBatches,
    createProductionBatch,
    updateProductionBatch,
    deleteProductionBatch,
    inventory,
    currentUser,
    isAdmin,
  } = useApp();

  // Default to cards view on mobile screens (<768px), table view on desktop
  const [mobileView, setMobileView] = useState<"cards" | "table">(() => {
    if (typeof window === "undefined") return "cards";
    const saved = localStorage.getItem("bcd_mobile_view") as "cards" | "table" | null;
    if (saved) return saved;
    return window.innerWidth < 768 ? "cards" : "table";
  });

  const [searchQuery, setSearchQuery] = useState("");
  const [locationFilter, setLocationFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [saveToast, setSaveToast] = useState<string | null>(null);

  // Modals
  const [isNewBatchOpen, setIsNewBatchOpen] = useState(false);
  const [selectedLabelBatch, setSelectedLabelBatch] = useState<ProductionBatch | null>(null);
  const [copiedBatchId, setCopiedBatchId] = useState<string | null>(null);
  const [relocatingBatch, setRelocatingBatch] = useState<ProductionBatch | null>(null);
  const [targetLocation, setTargetLocation] = useState<StorageLocation>("Freezer 1 (Main Commissary)");

  // Form State for New Batch
  const [formProductId, setFormProductId] = useState<string>("");
  const [formQty, setFormQty] = useState<number | string>(500);
  const [formProdDate, setFormProdDate] = useState<string>(() => new Date().toISOString().split("T")[0]);
  const [formProdTime, setFormProdTime] = useState<string>(() => new Date().toTimeString().slice(0, 5));
  const [formShelfLife, setFormShelfLife] = useState<number | string>(14);
  const [formLocation, setFormLocation] = useState<StorageLocation>("Freezer 1 (Main Commissary)");
  const [formNotes, setFormNotes] = useState<string>("");
  const [formAutoSync, setFormAutoSync] = useState<boolean>(true);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    localStorage.setItem("bcd_mobile_view", mobileView);
  }, [mobileView]);

  // Close modals on Escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsNewBatchOpen(false);
        setRelocatingBatch(null);
        setSelectedLabelBatch(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // Lock background scroll on body and main container when any modal is open
  useEffect(() => {
    if (isNewBatchOpen || relocatingBatch || selectedLabelBatch) {
      const originalBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      const mainEl = document.querySelector("main");
      const originalMainOverflow = mainEl ? mainEl.style.overflow : "";
      if (mainEl) mainEl.style.overflow = "hidden";

      return () => {
        document.body.style.overflow = originalBodyOverflow;
        if (mainEl) mainEl.style.overflow = originalMainOverflow;
      };
    }
  }, [isNewBatchOpen, relocatingBatch, selectedLabelBatch]);

  // Available commissary products from inventory
  const commissaryProducts = useMemo(() => {
    return inventory.filter((item) => item.isActive !== false);
  }, [inventory]);

  // Auto-initialize selected product ID if empty
  useEffect(() => {
    if (!formProductId && commissaryProducts.length > 0) {
      setFormProductId(String(commissaryProducts[0].id));
    }
  }, [commissaryProducts, formProductId]);

  // Selected product metadata in form
  const selectedProduct = useMemo(() => {
    if (!formProductId) return commissaryProducts[0] || null;
    return commissaryProducts.find((p) => String(p.id) === String(formProductId)) || null;
  }, [commissaryProducts, formProductId]);

  // When product changes, adjust default shelf life
  useEffect(() => {
    if (selectedProduct) {
      const defaultDays = getShelfLifeDefault(selectedProduct.category || selectedProduct.name);
      setFormShelfLife(defaultDays);
    }
  }, [selectedProduct]);

  // Auto-calculated sequential batch code preview
  const previewBatchNumber = useMemo(() => {
    const d = formProdDate ? new Date(formProdDate) : new Date();
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    const dateKey = `${yyyy}${mm}${dd}`;
    const prefix = `BATCH-${dateKey}-`;

    const sameDay = productionBatches.filter(
      (b) => b.batchNumber && b.batchNumber.startsWith(prefix)
    );
    let maxSeq = 0;
    for (const b of sameDay) {
      const parts = b.batchNumber.split("-");
      const seq = parseInt(parts[parts.length - 1], 10);
      if (!isNaN(seq) && seq > maxSeq) {
        maxSeq = seq;
      }
    }
    const nextSeq = String(maxSeq + 1).padStart(3, "0");
    return `${prefix}${nextSeq}`;
  }, [formProdDate, productionBatches]);

  // Dynamic preview expiry
  const previewExpiryDate = useMemo(() => {
    return calculateExpiryDate(formProdDate, formShelfLife);
  }, [formProdDate, formShelfLife]);

  // KPI Calculations
  const kpis = useMemo(() => {
    const todayStr = new Date().toISOString().split("T")[0];
    const todayBatches = productionBatches.filter((b) => b.producedDate === todayStr);
    const todayPcs = todayBatches.reduce((acc, b) => acc + (b.quantity || 0), 0);

    const isExpiredOrQuarantined = (b: ProductionBatch) => {
      const rem = getDaysRemaining(b.expiryDate);
      return (
        b.storageLocation === "Quarantine / Spoilage Bin" ||
        b.status === "Condemned" ||
        b.status === "Expired" ||
        rem < 0
      );
    };

    const activeColdBatches = productionBatches.filter((b) => !isExpiredOrQuarantined(b));
    const totalColdPcs = activeColdBatches.reduce((acc, b) => acc + (b.quantity || 0), 0);

    const nearExpiryBatches = productionBatches.filter((b) => {
      const rem = getDaysRemaining(b.expiryDate);
      return (
        rem >= 0 &&
        isBatchNearExpiry(rem, b.shelfLifeDays, b.producedDate) &&
        !isExpiredOrQuarantined(b)
      );
    });
    const nearExpiryPcs = nearExpiryBatches.reduce((acc, b) => acc + (b.quantity || 0), 0);

    const quarBatches = productionBatches.filter((b) => isExpiredOrQuarantined(b));
    const quarPcs = quarBatches.reduce((acc, b) => acc + (b.quantity || 0), 0);

    return {
      todayPcs,
      todayBatchCount: todayBatches.length,
      totalColdPcs,
      activeBatchCount: activeColdBatches.length,
      nearExpiryCount: nearExpiryBatches.length,
      nearExpiryPcs,
      quarBatchesCount: quarBatches.length,
      quarPcs,
    };
  }, [productionBatches]);

  // Filtered batches
  const filteredBatches = useMemo(() => {
    const todayStr = new Date().toISOString().split("T")[0];
    return productionBatches.filter((b) => {
      const q = searchQuery.toLowerCase().trim();
      const matchQuery =
        !q ||
        b.batchNumber.toLowerCase().includes(q) ||
        b.productName.toLowerCase().includes(q) ||
        b.preparedBy.toLowerCase().includes(q) ||
        (b.notes && b.notes.toLowerCase().includes(q));

      const rem = getDaysRemaining(b.expiryDate);
      const isExpOrQuar =
        b.storageLocation === "Quarantine / Spoilage Bin" ||
        b.status === "Condemned" ||
        b.status === "Expired" ||
        rem < 0;
      const effectiveLocation = isExpOrQuar ? "Quarantine / Spoilage Bin" : b.storageLocation;

      const matchLocation =
        locationFilter === "all" || effectiveLocation === locationFilter;

      const isNear = isBatchNearExpiry(rem, b.shelfLifeDays, b.producedDate);
      let matchStatus = true;
      if (statusFilter === "today") matchStatus = b.producedDate === todayStr;
      else if (statusFilter === "good") matchStatus = rem >= 0 && !isNear && !isExpOrQuar;
      else if (statusFilter === "near_expiry") matchStatus = rem >= 0 && isNear && !isExpOrQuar;
      else if (statusFilter === "expired") matchStatus = rem < 0 || b.status === "Expired";
      else if (statusFilter === "quarantine") matchStatus = isExpOrQuar;

      return matchQuery && matchLocation && matchStatus;
    });
  }, [productionBatches, searchQuery, locationFilter, statusFilter]);

  const showToast = (msg: string) => {
    setSaveToast(msg);
    setTimeout(() => setSaveToast(null), 3500);
  };

  const handleCopyBatch = (batchNumber: string) => {
    navigator.clipboard.writeText(batchNumber);
    setCopiedBatchId(batchNumber);
    showToast(`Batch code ${batchNumber} copied to clipboard!`);
    setTimeout(() => setCopiedBatchId(null), 2000);
  };

  const handleCreateBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formQty || Number(formQty) <= 0) {
      setFormError("Please enter a valid quantity greater than zero.");
      return;
    }
    const prod = selectedProduct || commissaryProducts[0];
    if (!prod) {
      setFormError("No product SKU available. Please create items in Inventory first.");
      return;
    }

    setSubmitting(true);
    setFormError(null);
    try {
      const created = await createProductionBatch({
        productId: prod.id,
        productName: prod.name,
        category: prod.category || "siomai",
        quantity: Number(formQty),
        unit: prod.unit || "pcs",
        producedDate: formProdDate,
        producedTime: formProdTime,
        shelfLifeDays: Number(formShelfLife) >= 0 ? Number(formShelfLife) : 0,
        storageLocation: formLocation,
        notes: formNotes,
        autoSyncInventory: formAutoSync,
      });
      setIsNewBatchOpen(false);
      setFormNotes("");
      showToast(`Batch ${created.batchNumber} logged successfully (+${Number(formQty)} ${prod.unit})!`);
    } catch (err: any) {
      setFormError(err.message || "Failed to create batch");
    } finally {
      setSubmitting(false);
    }
  };

  const handleRelocateSubmit = async () => {
    if (!relocatingBatch) return;
    const isQuar = targetLocation === "Quarantine / Spoilage Bin";
    const isExpired = getDaysRemaining(relocatingBatch.expiryDate) < 0 || relocatingBatch.status === "Expired";
    if (isExpired && !isQuar) {
      showToast("Food safety rule: Expired batches must remain in Quarantine / Spoilage Bin.");
      return;
    }
    try {
      await updateProductionBatch(relocatingBatch.id, {
        storageLocation: targetLocation,
        status: isQuar ? "Condemned" : "Stored (Good)",
      });
      showToast(`Batch ${relocatingBatch.batchNumber} relocated to ${targetLocation}`);
      setRelocatingBatch(null);
    } catch (err: any) {
      console.error("Relocation error:", err);
      showToast(err.message || "Failed to relocate batch.");
    }
  };

  const handleCondemn = async (batch: ProductionBatch) => {
    if (!window.confirm(`Move batch ${batch.batchNumber} (${batch.quantity} pcs) to Quarantine / Spoilage Bin?`)) return;
    try {
      await updateProductionBatch(batch.id, {
        storageLocation: "Quarantine / Spoilage Bin",
        status: "Condemned",
      });
      showToast(`Batch ${batch.batchNumber} segregated to Quarantine Bin`);
    } catch (err: any) {
      console.error("Condemn error:", err);
      showToast(err.message || "Failed to condemn batch.");
    }
  };

  const handleDelete = async (batch: ProductionBatch) => {
    if (!window.confirm(`Delete batch record ${batch.batchNumber}? This cannot be undone.`)) return;
    try {
      await deleteProductionBatch(batch.id);
      showToast(`Batch record ${batch.batchNumber} deleted`);
    } catch (err: any) {
      console.error("Delete error:", err);
      showToast(err.message || "Failed to delete batch.");
    }
  };

  const handlePrintLabel = () => {
    window.print();
  };

  if (!isAdmin) {
    return <AccessDenied pageName="Production" />;
  }

  return (
    <div className="p-3 sm:p-6 space-y-4 sm:space-y-6">
      {/* Toast Notification */}
      {saveToast && (
        <div className="px-3.5 py-2.5 sm:px-4 sm:py-3 rounded-xl bg-slate-900 dark:bg-slate-900 border border-slate-700 text-white text-xs sm:text-sm font-medium flex items-center justify-between shadow-lg animate-in fade-in slide-in-from-top-2">
          <div className="flex items-center gap-2">
            <Check className="w-4 h-4 text-emerald-400 shrink-0" />
            <span className="truncate">{saveToast}</span>
          </div>
          <button
            onClick={() => setSaveToast(null)}
            className="text-gray-400 hover:text-white text-xs shrink-0 ml-2"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Standard Responsive Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-gray-800 dark:text-white">Production</h2>
          <p className="text-xs sm:text-sm text-gray-400 dark:text-gray-500 mt-0.5">
            Manage commissary batch runs, cold chain storage, and shelf-life tracking
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          {/* Mobile view toggle (Cards / Table) */}
          <div className="flex items-center gap-1 bg-gray-100 dark:bg-slate-800 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => setMobileView("cards")}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                mobileView === "cards"
                  ? "bg-white dark:bg-slate-900 text-gray-800 dark:text-white shadow-xs"
                  : "text-gray-500 dark:text-gray-400"
              }`}
            >
              Cards
            </button>
            <button
              type="button"
              onClick={() => setMobileView("table")}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                mobileView === "table"
                  ? "bg-white dark:bg-slate-900 text-gray-800 dark:text-white shadow-xs"
                  : "text-gray-500 dark:text-gray-400"
              }`}
            >
              Table
            </button>
          </div>

          <button
            type="button"
            onClick={() => refreshProductionBatches()}
            disabled={loadingProductionBatches}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs sm:text-sm font-semibold border border-gray-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-slate-800 transition-colors shadow-xs"
            title="Refresh batches from server"
          >
            <RefreshCw className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${loadingProductionBatches ? "animate-spin" : ""}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setFormError(null);
              setIsNewBatchOpen(true);
            }}
            className="flex-1 sm:flex-none flex items-center justify-center gap-2 bg-orange-600 hover:bg-orange-700 text-white px-3.5 py-2 sm:px-4 sm:py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors shadow-xs"
          >
            <Plus className="w-4 h-4" />
            <span>Log Production Batch</span>
          </button>
        </div>
      </div>

      {/* Standard KPI Cards Row (Responsive Grid with Symetric 2-col Mobile Spanning) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 sm:gap-4">
        {[
          {
            id: "all",
            label: "Total Batches",
            value: productionBatches.length,
            color: "text-orange-600 dark:text-orange-400",
            activeBorder: "border-orange-500 ring-1 ring-orange-500",
            mobileSpan: "col-span-1",
          },
          {
            id: "today",
            label: "Today's Output",
            value: `${kpis.todayPcs.toLocaleString()} pcs`,
            color: "text-emerald-600 dark:text-emerald-400",
            activeBorder: "border-emerald-500 ring-1 ring-emerald-500",
            mobileSpan: "col-span-1",
          },
          {
            id: "good",
            label: "Cold Storage",
            value: `${kpis.totalColdPcs.toLocaleString()} pcs`,
            color: "text-sky-600 dark:text-sky-400",
            activeBorder: "border-sky-500 ring-1 ring-sky-500",
            mobileSpan: "col-span-1",
          },
          {
            id: "near_expiry",
            label: "Near Expiry Alert",
            value: kpis.nearExpiryCount,
            color: "text-amber-600 dark:text-amber-400",
            activeBorder: "border-amber-500 ring-1 ring-amber-500",
            mobileSpan: "col-span-1",
          },
          {
            id: "quarantine",
            label: "Quarantine Bin",
            value: kpis.quarBatchesCount,
            color: "text-rose-600 dark:text-rose-400",
            activeBorder: "border-rose-500 ring-1 ring-rose-500",
            mobileSpan: "col-span-2 sm:col-span-1", // Spans full width on 2-col mobile
          },
        ].map((s) => (
          <button
            key={s.label}
            type="button"
            onClick={() => setStatusFilter(statusFilter === s.id ? "all" : s.id)}
            className={`text-left bg-white dark:bg-slate-900 rounded-xl p-3 sm:p-4 border transition-colors cursor-pointer ${s.mobileSpan} ${
              statusFilter === s.id
                ? s.activeBorder
                : "border-gray-200 dark:border-slate-800 hover:border-gray-300 dark:hover:border-slate-700"
            }`}
          >
            <p className={`text-xl sm:text-2xl font-bold ${s.color}`}>{s.value}</p>
            <p className="text-[11px] sm:text-xs text-gray-500 dark:text-gray-400 mt-0.5">{s.label}</p>
          </button>
        ))}
      </div>

      {/* Standard Filter & Search Bar */}
      <div className="bg-white dark:bg-slate-900 rounded-xl p-3 sm:p-4 border border-gray-200 dark:border-slate-800 space-y-2.5 sm:space-y-3">
        <div className="flex flex-col sm:flex-row gap-2 sm:gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 dark:text-gray-500" />
            <input
              id="production-search"
              name="productionSearch"
              aria-label="Search production batches"
              type="text"
              placeholder="Search batch code, variety, inspector, or notes..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3.5 py-2 rounded-xl border border-gray-200 dark:border-slate-800 bg-gray-50 dark:bg-slate-950 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-orange-400"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 w-full sm:w-auto">
            <select
              id="production-location-filter"
              name="locationFilter"
              aria-label="Filter by storage location"
              value={locationFilter}
              onChange={(e) => setLocationFilter(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-slate-800 bg-gray-50 dark:bg-slate-950 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-orange-400 text-gray-700 dark:text-gray-300 font-medium"
            >
              <option value="all">All Storage Locations</option>
              {STORAGE_LOCATIONS.map((loc) => (
                <option key={loc} value={loc}>
                  {loc}
                </option>
              ))}
            </select>

            <select
              id="production-status-filter"
              name="statusFilter"
              aria-label="Filter by batch status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-slate-800 bg-gray-50 dark:bg-slate-950 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-orange-400 text-gray-700 dark:text-gray-300 font-medium"
            >
              <option value="all">All Statuses</option>
              <option value="today">Produced Today</option>
              <option value="good">Fresh & Stored</option>
              <option value="near_expiry">Near Expiry Alert</option>
              <option value="expired">Expired</option>
              <option value="quarantine">Quarantine / Condemned</option>
            </select>
          </div>
        </div>
      </div>

      {/* Main Content View (Table or Responsive Cards) */}
      {filteredBatches.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-gray-200 dark:border-slate-800 p-8 sm:p-12 text-center text-gray-400 dark:text-gray-500">
          <Box className="w-10 h-10 sm:w-12 sm:h-12 mx-auto mb-3 opacity-30 text-orange-500" />
          <p className="text-sm sm:text-base font-semibold text-gray-700 dark:text-gray-300">
            No production batches found
          </p>
          <p className="text-xs mt-1">
            Try adjusting your search query, clearing filters, or log a new commissary batch run.
          </p>
          {(searchQuery || locationFilter !== "all" || statusFilter !== "all") && (
            <button
              onClick={() => {
                setSearchQuery("");
                setLocationFilter("all");
                setStatusFilter("all");
              }}
              className="mt-4 px-3 py-1.5 text-xs font-semibold bg-gray-100 hover:bg-gray-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-gray-700 dark:text-gray-300 rounded-lg transition-colors"
            >
              Reset Filters
            </button>
          )}
        </div>
      ) : mobileView === "table" ? (
        /* TABLE VIEW */
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-gray-200 dark:border-slate-800 overflow-hidden shadow-xs">
          <div className="p-3.5 sm:p-4 border-b border-gray-200 dark:border-slate-800 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Box className="w-4 h-4 text-orange-500 shrink-0" />
              <h3 className="text-xs sm:text-sm font-bold text-gray-900 dark:text-white truncate">
                Commissary Production Batches ({filteredBatches.length})
              </h3>
            </div>
            <span className="text-[11px] sm:text-xs text-gray-400 shrink-0">
              Latest first
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm min-w-[760px]">
              <thead className="bg-gray-50/70 dark:bg-slate-800/50 text-gray-500 dark:text-gray-400 text-[11px] uppercase tracking-wider font-semibold border-b border-gray-200 dark:border-slate-800">
                <tr>
                  <th className="py-3 px-4">Batch Number</th>
                  <th className="py-3 px-4">Product Variety</th>
                  <th className="py-3 px-4">Quantity Produced</th>
                  <th className="py-3 px-4">Production Date</th>
                  <th className="py-3 px-4">Expiry & Shelf Life</th>
                  <th className="py-3 px-4">Cold Storage Location</th>
                  <th className="py-3 px-4">Freshness Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-slate-800">
                {filteredBatches.map((batch) => {
                  const daysRem = getDaysRemaining(batch.expiryDate);
                  const isNearExp =
                    isBatchNearExpiry(daysRem, batch.shelfLifeDays, batch.producedDate) &&
                    batch.status !== "Condemned";
                  const isExp = daysRem < 0 || batch.status === "Expired";
                  const isQuarantine =
                    batch.storageLocation === "Quarantine / Spoilage Bin" || batch.status === "Condemned";

                  return (
                    <tr
                      key={batch.id}
                      className="hover:bg-gray-50/60 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      {/* Batch Code */}
                      <td className="py-3.5 px-4 font-mono font-bold text-gray-900 dark:text-white">
                        <div className="flex items-center gap-1.5">
                          <span>{batch.batchNumber}</span>
                          <button
                            onClick={() => handleCopyBatch(batch.batchNumber)}
                            title="Copy Batch ID"
                            className="text-gray-400 hover:text-orange-500 transition-colors"
                          >
                            {copiedBatchId === batch.batchNumber ? (
                              <Check className="w-3.5 h-3.5 text-emerald-500" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                        {batch.notes && (
                           <p className="text-[10px] text-gray-400 font-sans font-normal truncate max-w-[160px]" title={batch.notes}>
                            {batch.notes}
                          </p>
                        )}
                      </td>

                      {/* Product Name */}
                      <td className="py-3.5 px-4 font-semibold text-gray-800 dark:text-gray-200">
                        {batch.productName}
                        <span className="block text-[10px] text-gray-400 font-normal">
                          Prep by: {batch.preparedBy}
                        </span>
                      </td>

                      {/* Quantity */}
                      <td className="py-3.5 px-4">
                        <div className="font-bold text-gray-900 dark:text-white">
                          {batch.quantity.toLocaleString()} {batch.unit}
                        </div>
                        <span className="text-[10px] text-gray-400">
                          {Math.floor(batch.quantity / 50)} packs × 50 pcs
                        </span>
                      </td>

                      {/* Production Date */}
                      <td className="py-3.5 px-4 text-gray-600 dark:text-gray-300">
                        <div>{batch.producedDate}</div>
                        <span className="text-[10px] text-gray-400">{batch.producedTime || "05:00 AM"}</span>
                      </td>

                      {/* Expiry & Countdown */}
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-gray-800 dark:text-gray-200">
                          {batch.expiryDate}
                        </div>
                        <div className="flex items-center gap-1.5 mt-0.5">
                          <span className={`text-[10px] font-bold ${
                            isExp || isQuarantine
                              ? "text-rose-600 dark:text-rose-400"
                              : isNearExp
                              ? "text-amber-600 dark:text-amber-400"
                              : "text-emerald-600 dark:text-emerald-400"
                          }`}>
                            {isExp ? "Expired" : daysRem === 0 ? "Expires today" : `${daysRem} day${daysRem === 1 ? "" : "s"} left`}
                          </span>
                          <span className="text-[10px] text-gray-400 font-normal">
                            ({batch.shelfLifeDays}d shelf life)
                          </span>
                        </div>
                      </td>

                      {/* Storage Location */}
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-1.5">
                          {batch.storageLocation.includes("Freezer") ? (
                            <Snowflake className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                          ) : batch.storageLocation.includes("Chiller") ? (
                            <Thermometer className="w-3.5 h-3.5 text-cyan-500 shrink-0" />
                          ) : (
                            <AlertTriangle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                          )}
                          <span className="font-medium text-xs text-gray-700 dark:text-gray-300">
                            {batch.storageLocation}
                          </span>
                        </div>
                      </td>

                      {/* Freshness Status Badge */}
                      <td className="py-3.5 px-4">
                        <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold ${
                          isQuarantine
                            ? "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300 border border-rose-200 dark:border-rose-900"
                            : isNearExp
                            ? "bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300 border border-amber-200 dark:border-amber-900"
                            : isExp
                            ? "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300 border border-rose-200 dark:border-rose-900"
                            : "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900"
                        }`}>
                          {isQuarantine ? (
                            <>
                              <ShieldAlert className="w-3 h-3" /> Condemned / Quarantine
                            </>
                          ) : isNearExp ? (
                            <>
                              <Clock className="w-3 h-3" /> Near Expiry
                            </>
                          ) : isExp ? (
                            <>
                              <AlertTriangle className="w-3 h-3" /> Expired
                            </>
                          ) : (
                            <>
                              <CheckCircle2 className="w-3 h-3" /> Stored (Good)
                            </>
                          )}
                        </span>
                      </td>

                      {/* Actions */}
                      <td className="py-3.5 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {/* Print Packaging Label */}
                          <button
                            onClick={() => setSelectedLabelBatch(batch)}
                            className="p-1.5 rounded-lg text-gray-500 hover:text-orange-600 hover:bg-orange-50 dark:hover:bg-slate-800 transition-colors"
                            title="Print Packaging Batch Label"
                          >
                            <Printer className="w-4 h-4" />
                          </button>

                          {/* Relocate Storage Bin */}
                          <button
                            onClick={() => {
                              setRelocatingBatch(batch);
                              setTargetLocation(batch.storageLocation);
                            }}
                            className="p-1.5 rounded-lg text-gray-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-slate-800 transition-colors"
                            title="Transfer Cold Storage Location"
                          >
                            <Layers className="w-4 h-4" />
                          </button>

                          {/* Condemn to Quarantine Bin */}
                          {!isQuarantine && (
                            <button
                              onClick={() => handleCondemn(batch)}
                              className="p-1.5 rounded-lg text-gray-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-slate-800 transition-colors"
                              title="Condemn to Quarantine Bin"
                            >
                              <Archive className="w-4 h-4" />
                            </button>
                          )}

                          {/* Delete */}
                          <button
                            onClick={() => handleDelete(batch)}
                            className="p-1.5 rounded-lg text-gray-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-slate-800 transition-colors"
                            title="Delete Batch Record"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* CARDS VIEW (DEFAULT ON MOBILE) */
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
          {filteredBatches.map((batch) => {
            const daysRem = getDaysRemaining(batch.expiryDate);
            const isNearExp =
              isBatchNearExpiry(daysRem, batch.shelfLifeDays, batch.producedDate) &&
              batch.status !== "Condemned";
            const isExp = daysRem < 0 || batch.status === "Expired";
            const isQuarantine =
              batch.storageLocation === "Quarantine / Spoilage Bin" || batch.status === "Condemned";

            return (
              <div
                key={batch.id}
                className="bg-white dark:bg-slate-900 rounded-xl p-3.5 sm:p-4 border border-gray-200 dark:border-slate-800 shadow-xs flex flex-col justify-between space-y-3.5 hover:border-gray-300 dark:hover:border-slate-700 transition-colors"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-bold text-xs sm:text-sm text-gray-900 dark:text-white truncate">
                          {batch.batchNumber}
                        </span>
                        <button
                          onClick={() => handleCopyBatch(batch.batchNumber)}
                          title="Copy Batch ID"
                          className="text-gray-400 hover:text-orange-500 transition-colors shrink-0"
                        >
                          {copiedBatchId === batch.batchNumber ? (
                            <Check className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                      <p className="text-xs sm:text-sm font-semibold text-gray-800 dark:text-gray-200 mt-1 truncate">
                        {batch.productName}
                      </p>
                      <p className="text-[10px] text-gray-400 truncate">
                        Prep by: {batch.preparedBy} • {batch.producedDate} {batch.producedTime}
                      </p>
                    </div>

                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-full text-[10px] font-bold shrink-0 ${
                      isQuarantine
                        ? "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300 border border-rose-200 dark:border-rose-900"
                        : isNearExp
                        ? "bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300 border border-amber-200 dark:border-amber-900"
                        : isExp
                        ? "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300 border border-rose-200 dark:border-rose-900"
                        : "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900"
                    }`}>
                      {isQuarantine ? "Quarantine" : isNearExp ? "Near Expiry" : isExp ? "Expired" : "Good"}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 mt-3 pt-2.5 border-t border-gray-100 dark:border-slate-800 text-xs">
                    <div>
                      <span className="text-[10px] text-gray-400 uppercase font-semibold block">Quantity</span>
                      <span className="font-bold text-gray-900 dark:text-white text-xs sm:text-sm">
                        {batch.quantity.toLocaleString()} {batch.unit}
                      </span>
                      <span className="text-[10px] text-gray-400 block truncate">
                        {Math.floor(batch.quantity / 50)} packs × 50
                      </span>
                    </div>

                    <div>
                      <span className="text-[10px] text-gray-400 uppercase font-semibold block">Expiry & Shelf</span>
                      <span className="font-semibold text-gray-800 dark:text-gray-200 block truncate">
                        {batch.expiryDate}
                      </span>
                      <span className={`text-[10px] font-bold ${
                        isExp || isQuarantine ? "text-rose-600" : isNearExp ? "text-amber-600" : "text-emerald-600"
                      }`}>
                        {isExp ? "Expired" : daysRem === 0 ? "Expires today" : `${daysRem} day${daysRem === 1 ? "" : "s"} left`}
                      </span>
                    </div>
                  </div>

                  <div className="mt-2 p-2 rounded-lg bg-gray-50 dark:bg-slate-800/60 border border-gray-100 dark:border-slate-800 flex items-center justify-between text-xs">
                    <span className="text-gray-500 text-[10px] sm:text-[11px]">Storage:</span>
                    <span className="font-semibold text-gray-800 dark:text-gray-200 flex items-center gap-1 text-[11px] sm:text-xs truncate">
                      {batch.storageLocation.includes("Freezer") ? (
                        <Snowflake className="w-3 h-3 text-blue-500 shrink-0" />
                      ) : batch.storageLocation.includes("Chiller") ? (
                        <Thermometer className="w-3 h-3 text-cyan-500 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-3 h-3 text-rose-500 shrink-0" />
                      )}
                      <span className="truncate">{batch.storageLocation}</span>
                    </span>
                  </div>
                </div>

                {/* Actions Toolbar */}
                <div className="pt-2 border-t border-gray-100 dark:border-slate-800 flex items-center justify-between">
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => setSelectedLabelBatch(batch)}
                      className="p-1.5 rounded-lg text-gray-500 hover:text-orange-600 hover:bg-orange-50 dark:hover:bg-slate-800 transition-colors"
                      title="Print Packaging Batch Label"
                    >
                      <Printer className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => {
                        setRelocatingBatch(batch);
                        setTargetLocation(batch.storageLocation);
                      }}
                      className="p-1.5 rounded-lg text-gray-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-slate-800 transition-colors"
                      title="Transfer Cold Storage Location"
                    >
                      <Layers className="w-4 h-4" />
                    </button>
                    {!isQuarantine && (
                      <button
                        onClick={() => handleCondemn(batch)}
                        className="p-1.5 rounded-lg text-gray-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-slate-800 transition-colors"
                        title="Condemn to Quarantine Bin"
                      >
                        <Archive className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                  <button
                    onClick={() => handleDelete(batch)}
                    className="p-1.5 rounded-lg text-gray-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-slate-800 transition-colors"
                    title="Delete Batch Record"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* MODAL 1: Log New Production Batch (Mobile-Optimized Responsive Dialog) */}
      {isNewBatchOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-black/75 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsNewBatchOpen(false);
          }}
        >
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-lg w-full max-h-[92vh] flex flex-col border border-gray-200 dark:border-slate-800 shadow-2xl relative overflow-hidden my-auto animate-in fade-in zoom-in-95">
            {/* Modal Header */}
            <div className="p-4 sm:p-5 border-b border-gray-100 dark:border-slate-800 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg bg-orange-100 dark:bg-orange-950/70 text-orange-600 dark:text-orange-400 flex items-center justify-center shrink-0">
                  <Box className="w-4 h-4 sm:w-5 sm:h-5" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-gray-900 dark:text-white leading-tight">
                    Log Commissary Production Batch
                  </h3>
                  <p className="text-[11px] sm:text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                    Register kitchen steam run, allocate storage, and sync inventory
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsNewBatchOpen(false)}
                className="p-1.5 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 rounded-lg hover:bg-gray-100 dark:hover:bg-slate-800 transition-colors shrink-0"
              >
                <X className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
            </div>

            {/* Modal Scrollable Body */}
            <div className="p-4 sm:p-5 overflow-y-auto overscroll-contain flex-1 space-y-3.5">
              {formError && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              {commissaryProducts.length === 0 ? (
                <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-300 text-xs space-y-2">
                  <p className="font-semibold">No inventory items found.</p>
                  <p>Please register inventory items first before logging production runs.</p>
                  <Link
                    to="/inventory"
                    className="inline-block mt-2 px-3 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-700 text-white font-semibold text-xs transition-colors"
                  >
                    Go to Inventory
                  </Link>
                </div>
              ) : (
                <form id="create-batch-form" onSubmit={handleCreateBatch} className="space-y-3.5 text-xs sm:text-sm">
                  {/* Product SKU Selector */}
                  <div>
                    <label htmlFor="production-select-1" className="block font-semibold text-gray-700 dark:text-gray-300 mb-1">
                      Product Item / Variety
                    </label>
                    <div className="relative">
                      <select
                        id="production-select-1"
                        name="production_select_1"
                        value={formProductId}
                        onChange={(e) => setFormProductId(e.target.value)}
                        className="w-full pl-3.5 pr-10 py-2.5 rounded-xl border border-gray-200 dark:border-slate-800 bg-white dark:bg-slate-800 text-gray-900 dark:text-white font-medium text-xs sm:text-sm focus:ring-2 focus:ring-orange-500 focus:outline-none appearance-none cursor-pointer"
                      >
                        {commissaryProducts.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.currentStock} {p.unit} in stock)
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="w-4 h-4 text-gray-400 pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2" />
                    </div>
                  </div>

                  {/* Auto-generated Batch Code Preview */}
                  <div className="p-3 rounded-xl bg-orange-50/70 dark:bg-slate-800/60 border border-orange-200 dark:border-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-2">
                    <div>
                      <span className="text-[10px] sm:text-[11px] font-semibold text-gray-500 dark:text-gray-400 block">
                        Auto-Generated Batch ID
                      </span>
                      <span className="font-mono font-extrabold text-xs sm:text-sm text-orange-600 dark:text-orange-400">
                        {previewBatchNumber}
                      </span>
                    </div>
                    <span className="self-start sm:self-auto text-[10px] font-bold px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 text-gray-600 dark:text-gray-300">
                      Format: BATCH-YYYYMMDD-###
                    </span>
                  </div>

                  {/* Quantity Produced & Shelf-Life (Responsive Stack on Mobile) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="block font-semibold text-gray-700 dark:text-gray-300">
                          Quantity Produced (Pieces)
                        </label>
                        <div className="flex items-center gap-1">
                          {[100, 250, 500, 1000].map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => setFormQty(preset)}
                              className={`px-1.5 py-0.5 text-[10px] font-semibold rounded border transition-colors ${
                                Number(formQty) === preset
                                  ? "bg-orange-600 text-white border-orange-600"
                                  : "bg-gray-100 dark:bg-slate-800 hover:bg-orange-50 hover:text-orange-600 dark:hover:bg-slate-700 text-gray-600 dark:text-gray-400 border-gray-200 dark:border-slate-700"
                              }`}
                            >
                              {preset}
                            </button>
                          ))}
                        </div>
                      </div>
                      <input
                        id="production-input-2"
                        name="production_input_2"
                        type="number"
                        min={1}
                        step={1}
                        placeholder="500"
                        value={formQty}
                        onFocus={(e) => e.target.select()}
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val === "") {
                            setFormQty("");
                          } else {
                            const num = parseInt(val, 10);
                            setFormQty(isNaN(num) ? "" : Math.max(0, num));
                          }
                        }}
                        onBlur={() => {
                          if (formQty === "" || isNaN(Number(formQty)) || Number(formQty) < 1) {
                            setFormQty(1);
                          }
                        }}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 dark:border-slate-800 bg-white dark:bg-slate-800 text-gray-900 dark:text-white font-bold text-xs sm:text-sm focus:ring-2 focus:ring-orange-500 focus:outline-none"
                      />
                      <span className="text-[10px] text-gray-400 block mt-1">
                        = {Math.floor((Number(formQty) || 0) / 50)} packs of 50 pcs
                      </span>
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="block font-semibold text-gray-700 dark:text-gray-300">
                          Shelf-Life Window (Days)
                        </label>
                        <div className="flex items-center gap-1">
                          {[0, 3, 7, 14, 30].map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => setFormShelfLife(preset)}
                              className={`px-1.5 py-0.5 text-[10px] font-semibold rounded border transition-colors ${
                                Number(formShelfLife) === preset
                                  ? "bg-orange-600 text-white border-orange-600"
                                  : "bg-gray-100 dark:bg-slate-800 hover:bg-orange-50 hover:text-orange-600 dark:hover:bg-slate-700 text-gray-600 dark:text-gray-400 border-gray-200 dark:border-slate-700"
                              }`}
                            >
                              {preset === 0 ? "0d (Today)" : `${preset}d`}
                            </button>
                          ))}
                        </div>
                      </div>
                      <input
                        id="production-input-3"
                        name="production_input_3"
                        type="number"
                        min={0}
                        max={365}
                        step={1}
                        placeholder="0"
                        value={formShelfLife}
                        onFocus={(e) => e.target.select()}
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val === "") {
                            setFormShelfLife("");
                          } else {
                            const num = parseInt(val, 10);
                            setFormShelfLife(isNaN(num) ? "" : Math.max(0, Math.min(365, num)));
                          }
                        }}
                        onBlur={() => {
                          if (formShelfLife === "" || isNaN(Number(formShelfLife))) {
                            setFormShelfLife(0);
                          }
                        }}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 dark:border-slate-800 bg-white dark:bg-slate-800 text-gray-900 dark:text-white font-bold text-xs sm:text-sm focus:ring-2 focus:ring-orange-500 focus:outline-none"
                      />
                      <span className="text-[10px] text-gray-400 block mt-1">
                        Fresh/Chilled: 3 days &bull; Frozen commissary: 14 days (-18°C) &bull; 0 days for same-day
                      </span>
                    </div>
                  </div>

                  {/* Production Date & Calculated Expiry (Responsive Stack on Mobile) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="production-input-4" className="block font-semibold text-gray-700 dark:text-gray-300 mb-1">
                        Production Date
                      </label>
                      <input
                        id="production-input-4"
                        name="production_input_4"
                        type="date"
                        value={formProdDate}
                        onChange={(e) => setFormProdDate(e.target.value)}
                        className="w-full px-3.5 py-2 rounded-xl border border-gray-200 dark:border-slate-800 bg-white dark:bg-slate-800 text-gray-900 dark:text-white text-xs sm:text-sm focus:ring-2 focus:ring-orange-500 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block font-semibold text-gray-700 dark:text-gray-300 mb-1">
                        Best Before / Expiry (Auto)
                      </label>
                      <div className="px-3.5 py-2 rounded-xl border border-gray-200 dark:border-slate-800 bg-gray-50 dark:bg-slate-800/40 text-gray-800 dark:text-gray-200 font-semibold text-xs sm:text-sm flex items-center h-[38px] sm:h-[42px]">
                        {previewExpiryDate}
                      </div>
                    </div>
                  </div>

                  {/* Cold Storage Location */}
                  <div>
                    <label htmlFor="production-select-5" className="block font-semibold text-gray-700 dark:text-gray-300 mb-1">
                      Initial Cold Storage Allocation
                    </label>
                    <div className="relative">
                      <select
                        id="production-select-5"
                        name="production_select_5"
                        value={formLocation}
                        onChange={(e) => setFormLocation(e.target.value as StorageLocation)}
                        className="w-full pl-3.5 pr-10 py-2.5 rounded-xl border border-gray-200 dark:border-slate-800 bg-white dark:bg-slate-800 text-gray-900 dark:text-white font-medium text-xs sm:text-sm focus:ring-2 focus:ring-orange-500 focus:outline-none appearance-none cursor-pointer"
                      >
                        {STORAGE_LOCATIONS.map((loc) => (
                          <option key={loc} value={loc}>
                            {loc}
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="w-4 h-4 text-gray-400 pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2" />
                    </div>
                  </div>

                  {/* Kitchen Notes */}
                  <div>
                    <label htmlFor="production-input-6" className="block font-semibold text-gray-700 dark:text-gray-300 mb-1">
                      Batch Notes / Steam Run Details (Optional)
                    </label>
                    <input
                      id="production-input-6"
                      name="production_input_6"
                      type="text"
                      placeholder="e.g. Standard morning steam run. Heavy garlic seasoning."
                      value={formNotes}
                      onChange={(e) => setFormNotes(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 dark:border-slate-800 bg-white dark:bg-slate-800 text-gray-900 dark:text-white text-xs sm:text-sm focus:ring-2 focus:ring-orange-500 focus:outline-none"
                    />
                  </div>

                  {/* Auto Sync Toggle */}
                  <div className="flex items-start sm:items-center gap-2.5 pt-1">
                    <input
                      type="checkbox"
                      id="auto-sync-inv"
                      checked={formAutoSync}
                      onChange={(e) => setFormAutoSync(e.target.checked)}
                      className="mt-0.5 sm:mt-0 w-4 h-4 rounded text-orange-600 focus:ring-orange-500 border-gray-300 shrink-0"
                    />
                    <label htmlFor="auto-sync-inv" className="text-xs font-semibold text-gray-700 dark:text-gray-300 cursor-pointer leading-relaxed">
                      Atomically increment Central Warehouse Inventory (+{Number(formQty) || 0} pcs)
                    </label>
                  </div>
                </form>
              )}
            </div>

            {/* Modal Footer (Thumb-friendly full-width buttons on mobile) */}
            <div className="p-3.5 sm:p-4 border-t border-gray-100 dark:border-slate-800 bg-gray-50/70 dark:bg-slate-900/70 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setIsNewBatchOpen(false)}
                className="w-full sm:w-auto px-4 py-2.5 rounded-lg border border-gray-200 dark:border-slate-800 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-slate-800 text-xs sm:text-sm font-semibold transition-colors text-center"
              >
                Cancel
              </button>
              <button
                type="submit"
                form="create-batch-form"
                disabled={submitting || commissaryProducts.length === 0}
                className="w-full sm:w-auto px-5 py-2.5 rounded-lg bg-orange-600 hover:bg-orange-700 text-white font-semibold text-xs sm:text-sm transition-colors shadow-xs disabled:opacity-50 text-center"
              >
                {submitting ? "Logging Batch..." : "Confirm & Save Batch"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: Relocate Storage Location (Mobile & Desktop Optimized) */}
      {relocatingBatch && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/75 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setRelocatingBatch(null);
          }}
        >
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-lg w-full max-h-[92vh] flex flex-col border border-gray-200 dark:border-slate-800 shadow-2xl relative overflow-hidden my-auto animate-in fade-in zoom-in-95">
            {/* Header */}
            <div className="p-4 sm:p-5 border-b border-gray-100 dark:border-slate-800 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-orange-50 dark:bg-orange-950/60 border border-orange-200 dark:border-orange-800/60 flex items-center justify-center text-orange-600 dark:text-orange-400 shrink-0">
                  <Layers className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-gray-900 dark:text-white">
                    Transfer Cold Storage Bin
                  </h3>
                  <p className="text-[11px] text-gray-500 dark:text-gray-400">
                    Reallocate commissary batch inventory facility
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRelocatingBatch(null)}
                className="p-1.5 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 rounded-lg hover:bg-gray-100 dark:hover:bg-slate-800 transition-colors shrink-0"
              >
                <X className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-4 sm:p-5 overflow-y-auto overscroll-contain flex-1 space-y-4">
              {/* Batch Context Card */}
              <div className="p-3.5 rounded-xl bg-gray-50/80 dark:bg-slate-800/60 border border-gray-200/80 dark:border-slate-700/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-xs sm:text-sm text-gray-900 dark:text-white">
                      {relocatingBatch.batchNumber}
                    </span>
                    <span className="text-[11px] font-semibold text-gray-500 dark:text-gray-400">
                      • {relocatingBatch.productName}
                    </span>
                  </div>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                    Batch Volume: <strong className="text-gray-900 dark:text-white font-bold">{relocatingBatch.quantity.toLocaleString()} {relocatingBatch.unit}</strong> ({Math.floor(relocatingBatch.quantity / 50)} packs)
                  </p>
                </div>
                <div className="flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-300 self-start sm:self-auto px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700">
                  <span className="text-[10px] uppercase font-semibold text-gray-400">Current:</span>
                  <span className="font-semibold text-gray-800 dark:text-gray-200 truncate max-w-[140px] sm:max-w-none">
                    {relocatingBatch.storageLocation}
                  </span>
                </div>
              </div>

              {/* Destination Storage Bin Section */}
              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-2">
                  Destination Storage Bin
                </label>

                {/* Interactive Facility Selection Tiles */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mb-3">
                  {STORAGE_LOCATIONS.map((loc) => {
                    const isSelected = targetLocation === loc;
                    const isCurrent = relocatingBatch.storageLocation === loc;
                    const isFreezer = loc.includes("Freezer");
                    const isChiller = loc.includes("Chiller");

                    const Icon = isFreezer ? Snowflake : isChiller ? Thermometer : ShieldAlert;
                    const iconColor = isFreezer ? "text-blue-500" : isChiller ? "text-cyan-500" : "text-rose-500";
                    const tempLabel = isFreezer ? "-18°C Deep Freeze" : isChiller ? "+2°C to +4°C Chill" : "Isolated Hold";

                    return (
                      <button
                        key={loc}
                        type="button"
                        onClick={() => setTargetLocation(loc)}
                        className={`text-left p-3 rounded-xl border transition-all flex flex-col justify-between gap-2 cursor-pointer ${
                          isSelected
                            ? "border-orange-500 bg-orange-50/70 dark:bg-orange-950/30 ring-2 ring-orange-500/20 shadow-xs"
                            : "border-gray-200 dark:border-slate-800 bg-white dark:bg-slate-850 hover:border-gray-300 dark:hover:border-slate-700 hover:bg-gray-50/50"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-1.5">
                          <div className="flex items-center gap-2 min-w-0">
                            <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                              isSelected ? "bg-orange-500 text-white" : "bg-gray-100 dark:bg-slate-800 " + iconColor
                            }`}>
                              <Icon className="w-3.5 h-3.5" />
                            </div>
                            <span className="font-semibold text-xs text-gray-900 dark:text-white truncate">
                              {loc.replace(" (Main Commissary)", "").replace(" (Buffer Storage)", "").replace(" (Active Prep Holding)", "").replace(" / Spoilage Bin", "")}
                            </span>
                          </div>
                          {isSelected && (
                            <span className="w-4 h-4 rounded-full bg-orange-500 text-white flex items-center justify-center shrink-0">
                              <Check className="w-2.5 h-2.5 stroke-[3]" />
                            </span>
                          )}
                        </div>

                        <div>
                          <p className="text-[11px] font-medium text-gray-700 dark:text-gray-300 truncate" title={loc}>
                            {loc}
                          </p>
                          <div className="flex items-center justify-between gap-1 mt-1 text-[10px]">
                            <span className="text-gray-400 font-normal">
                              {tempLabel}
                            </span>
                            {isCurrent && (
                              <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-gray-200 dark:bg-slate-700 text-gray-600 dark:text-gray-300">
                                Current
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Accessible Styled Select Dropdown (With Custom Chevron) */}
                <div className="relative">
                  <select
                    id="production-select-7"
                    name="production_select_7"
                    value={targetLocation}
                    onChange={(e) => setTargetLocation(e.target.value as StorageLocation)}
                    className="w-full pl-3.5 pr-10 py-2.5 rounded-xl border border-gray-200 dark:border-slate-800 bg-white dark:bg-slate-800 text-gray-900 dark:text-white font-medium text-xs sm:text-sm focus:ring-2 focus:ring-orange-500 focus:outline-none appearance-none cursor-pointer"
                  >
                    {STORAGE_LOCATIONS.map((loc) => (
                      <option key={loc} value={loc}>
                        {loc}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="w-4 h-4 text-gray-400 pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2" />
                </div>
              </div>

              {/* Quarantine Spoilage Warning */}
              {targetLocation === "Quarantine / Spoilage Bin" && (
                <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-800 dark:text-rose-300 text-xs leading-relaxed flex items-start gap-2.5 animate-in fade-in">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400 mt-0.5" />
                  <div>
                    <strong className="block font-semibold">Quarantine Segregation Notice:</strong>
                    <span>Moving this batch to Quarantine will immediately mark its status as <strong>Condemned</strong> and exclude its {relocatingBatch.quantity} pieces from active fleet cart sales dispatches.</span>
                  </div>
                </div>
              )}
            </div>

            {/* Footer Actions */}
            <div className="p-3.5 sm:p-4 border-t border-gray-100 dark:border-slate-800 bg-gray-50/70 dark:bg-slate-900/70 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setRelocatingBatch(null)}
                className="w-full sm:w-auto px-4 py-2.5 rounded-xl border border-gray-200 dark:border-slate-700 text-xs sm:text-sm font-semibold text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-slate-800 transition-colors text-center cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleRelocateSubmit}
                disabled={targetLocation === relocatingBatch.storageLocation}
                className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-semibold transition-colors text-center shadow-xs cursor-pointer flex items-center justify-center gap-1.5"
              >
                <Check className="w-4 h-4" />
                <span>{targetLocation === relocatingBatch.storageLocation ? "Already in this Bin" : "Update Storage Bin"}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: Printable Batch Packaging Thermal Sticker Label (Mobile-Optimized) */}
      {selectedLabelBatch && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-black/75 backdrop-blur-sm no-print-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedLabelBatch(null);
          }}
        >
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-lg w-full max-h-[92vh] flex flex-col border border-gray-200 dark:border-slate-800 shadow-2xl relative overflow-hidden my-auto animate-in fade-in zoom-in-95">
            <div className="p-4 sm:p-5 border-b border-gray-100 dark:border-slate-800 flex items-center justify-between shrink-0 no-print">
              <div className="flex items-center gap-2">
                <Printer className="w-5 h-5 text-orange-500 shrink-0" />
                <h3 className="text-sm sm:text-base font-bold text-gray-900 dark:text-white">
                  Packaging Batch Label Preview
                </h3>
              </div>
              <button
                onClick={() => setSelectedLabelBatch(null)}
                className="p-1.5 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 rounded-lg shrink-0"
              >
                <X className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
            </div>

            {/* THE THERMAL STICKER (TARGETED FOR PRINT) */}
            <div className="p-4 sm:p-5 overflow-y-auto overscroll-contain flex-1">
              <div
                id="printable-batch-label"
                className="p-4 sm:p-5 rounded-2xl border-2 border-dashed border-gray-300 dark:border-slate-700 bg-white text-black font-sans shadow-sm space-y-3 max-w-full"
              >
                {/* Sticker Header */}
                <div className="border-b-2 border-black pb-2.5 flex items-center justify-between">
                  <div>
                    <h4 className="text-xs sm:text-sm font-black tracking-tight uppercase flex items-center gap-1.5">
                      <span>BCD SIOMAI COMMISSARY</span>
                    </h4>
                    <p className="text-[9px] sm:text-[10px] text-gray-600 uppercase font-semibold">
                      Quality Assurance & Cold Chain Packaging Label
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-black text-white">
                      FROZEN -18°C
                    </span>
                  </div>
                </div>

                {/* Batch Code Box */}
                <div className="bg-gray-100 p-2 rounded-lg border border-gray-300 text-center">
                  <span className="text-[9px] sm:text-[10px] font-bold text-gray-500 uppercase tracking-widest block">
                    BATCH TRACKING CODE
                  </span>
                  <span className="text-base sm:text-lg font-mono font-black tracking-wider text-black">
                    {selectedLabelBatch.batchNumber}
                  </span>
                </div>

                {/* Product Info Grid */}
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <span className="text-[9px] sm:text-[10px] text-gray-500 font-bold block uppercase">Product SKU</span>
                    <span className="font-extrabold text-xs sm:text-sm text-black block truncate">{selectedLabelBatch.productName}</span>
                    <span className="text-[9px] sm:text-[10px] text-gray-600 uppercase">{selectedLabelBatch.category} category</span>
                  </div>
                  <div className="text-right">
                    <span className="text-[9px] sm:text-[10px] text-gray-500 font-bold block uppercase">Net Batch Quantity</span>
                    <span className="font-extrabold text-xs sm:text-sm text-black block">
                      {selectedLabelBatch.quantity.toLocaleString()} {selectedLabelBatch.unit}
                    </span>
                    <span className="text-[9px] sm:text-[10px] text-gray-600">
                      {Math.floor(selectedLabelBatch.quantity / 50)} packs × 50 pcs
                    </span>
                  </div>
                </div>

                {/* Dates & Temperatures */}
                <div className="grid grid-cols-2 gap-2 p-2 rounded-lg bg-gray-50 border border-gray-200 text-[10px] sm:text-[11px]">
                  <div>
                    <span className="text-[9px] text-gray-500 font-bold uppercase block">Manufacture Date & Time</span>
                    <span className="font-bold text-black">
                      {selectedLabelBatch.producedDate} • {selectedLabelBatch.producedTime || "05:00 AM"}
                    </span>
                  </div>
                  <div>
                    <span className="text-[9px] text-gray-500 font-bold uppercase block">Best Before / Expiry</span>
                    <span className="font-bold text-rose-700">
                      {selectedLabelBatch.expiryDate} ({selectedLabelBatch.shelfLifeDays}d)
                    </span>
                  </div>
                </div>

                {/* Storage & Inspector */}
                <div className="flex items-center justify-between text-[10px] border-t border-gray-200 pt-2 font-medium">
                  <div className="truncate mr-2">
                    <span className="text-gray-500">Facility:</span>{" "}
                    <strong className="text-black font-bold truncate">{selectedLabelBatch.storageLocation}</strong>
                  </div>
                  <div className="shrink-0 text-right">
                    <span className="text-gray-500">Inspector:</span>{" "}
                    <strong className="text-black font-bold">{selectedLabelBatch.preparedBy}</strong>
                  </div>
                </div>

                {/* Visual Maximized Code-128 Barcode (Full-Width Scanner Optimized) */}
                <div className="pt-3 border-t-2 border-black flex flex-col items-center justify-center w-full">
                  <svg
                    className="w-full h-12 sm:h-14"
                    viewBox="0 0 340 45"
                    preserveAspectRatio="none"
                    xmlns="http://www.w3.org/2000/svg"
                  >
                    <rect x="10" y="0" width="3" height="42" fill="#000" />
                    <rect x="15" y="0" width="2" height="42" fill="#000" />
                    <rect x="19" y="0" width="4" height="42" fill="#000" />
                    <rect x="25" y="0" width="2" height="42" fill="#000" />
                    <rect x="30" y="0" width="5" height="42" fill="#000" />
                    <rect x="38" y="0" width="2" height="42" fill="#000" />
                    <rect x="42" y="0" width="4" height="42" fill="#000" />
                    <rect x="48" y="0" width="3" height="42" fill="#000" />
                    <rect x="53" y="0" width="2" height="42" fill="#000" />
                    <rect x="57" y="0" width="5" height="42" fill="#000" />
                    <rect x="65" y="0" width="3" height="42" fill="#000" />
                    <rect x="70" y="0" width="2" height="42" fill="#000" />
                    <rect x="74" y="0" width="6" height="42" fill="#000" />
                    <rect x="83" y="0" width="2" height="42" fill="#000" />
                    <rect x="87" y="0" width="4" height="42" fill="#000" />
                    <rect x="93" y="0" width="2" height="42" fill="#000" />
                    <rect x="97" y="0" width="5" height="42" fill="#000" />
                    <rect x="105" y="0" width="3" height="42" fill="#000" />
                    <rect x="110" y="0" width="2" height="42" fill="#000" />
                    <rect x="114" y="0" width="5" height="42" fill="#000" />
                    <rect x="122" y="0" width="3" height="42" fill="#000" />
                    <rect x="127" y="0" width="2" height="42" fill="#000" />
                    <rect x="131" y="0" width="6" height="42" fill="#000" />
                    <rect x="140" y="0" width="2" height="42" fill="#000" />
                    <rect x="144" y="0" width="4" height="42" fill="#000" />
                    <rect x="150" y="0" width="3" height="42" fill="#000" />
                    <rect x="155" y="0" width="2" height="42" fill="#000" />
                    <rect x="159" y="0" width="5" height="42" fill="#000" />
                    <rect x="167" y="0" width="2" height="42" fill="#000" />
                    <rect x="171" y="0" width="6" height="42" fill="#000" />
                    <rect x="180" y="0" width="2" height="42" fill="#000" />
                    <rect x="184" y="0" width="4" height="42" fill="#000" />
                    <rect x="190" y="0" width="3" height="42" fill="#000" />
                    <rect x="195" y="0" width="5" height="42" fill="#000" />
                    <rect x="203" y="0" width="2" height="42" fill="#000" />
                    <rect x="207" y="0" width="4" height="42" fill="#000" />
                    <rect x="213" y="0" width="2" height="42" fill="#000" />
                    <rect x="217" y="0" width="5" height="42" fill="#000" />
                    <rect x="225" y="0" width="3" height="42" fill="#000" />
                    <rect x="230" y="0" width="2" height="42" fill="#000" />
                    <rect x="234" y="0" width="6" height="42" fill="#000" />
                    <rect x="243" y="0" width="2" height="42" fill="#000" />
                    <rect x="247" y="0" width="4" height="42" fill="#000" />
                    <rect x="253" y="0" width="3" height="42" fill="#000" />
                    <rect x="258" y="0" width="5" height="42" fill="#000" />
                    <rect x="266" y="0" width="2" height="42" fill="#000" />
                    <rect x="270" y="0" width="4" height="42" fill="#000" />
                    <rect x="276" y="0" width="2" height="42" fill="#000" />
                    <rect x="280" y="0" width="6" height="42" fill="#000" />
                    <rect x="289" y="0" width="2" height="42" fill="#000" />
                    <rect x="293" y="0" width="4" height="42" fill="#000" />
                    <rect x="299" y="0" width="3" height="42" fill="#000" />
                    <rect x="304" y="0" width="5" height="42" fill="#000" />
                    <rect x="312" y="0" width="2" height="42" fill="#000" />
                    <rect x="316" y="0" width="4" height="42" fill="#000" />
                    <rect x="322" y="0" width="3" height="42" fill="#000" />
                    <rect x="327" y="0" width="4" height="42" fill="#000" />
                  </svg>
                  <span className="text-xs sm:text-sm font-mono font-black tracking-widest text-black text-center mt-1">
                    *{selectedLabelBatch.batchNumber}*
                  </span>
                </div>
              </div>
            </div>

            {/* Print and Close Actions */}
            <div className="p-3.5 sm:p-4 border-t border-gray-100 dark:border-slate-800 bg-gray-50/70 dark:bg-slate-900/70 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2 shrink-0 no-print">
              <button
                type="button"
                onClick={() => setSelectedLabelBatch(null)}
                className="w-full sm:w-auto px-4 py-2.5 rounded-lg border border-gray-200 dark:border-slate-800 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-slate-800 text-xs sm:text-sm font-semibold transition-colors text-center"
              >
                Close Preview
              </button>
              <button
                type="button"
                onClick={handlePrintLabel}
                className="w-full sm:w-auto flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-orange-600 hover:bg-orange-700 text-white font-semibold text-xs sm:text-sm shadow-xs transition-all text-center"
              >
                <Printer className="w-4 h-4" />
                <span>Print Thermal Sticker</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Print CSS Stylesheet */}
      <style>{`
        @media print {
          body * {
            visibility: hidden !important;
          }
          #printable-batch-label, #printable-batch-label * {
            visibility: visible !important;
          }
          #printable-batch-label {
            position: fixed !important;
            left: 0 !important;
            top: 0 !important;
            width: 380px !important;
            margin: 0 !important;
            padding: 16px !important;
            border: 2px solid #000 !important;
            border-radius: 8px !important;
            background: #ffffff !important;
            color: #000000 !important;
            box-shadow: none !important;
          }
          .no-print, .no-print-backdrop {
            display: none !important;
            background: transparent !important;
          }
        }
      `}</style>
    </div>
  );
}

export default Production;
