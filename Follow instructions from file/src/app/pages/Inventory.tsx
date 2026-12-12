import { useEffect, useState, useMemo } from "react";
import { useNavigate } from "react-router";
import {
  Package, Plus, Edit2, AlertTriangle, Search, X, Check, RefreshCw,
  Calendar, Eye, EyeOff, Trash2, RotateCcw, Sparkles, ShieldAlert,
  DollarSign, Receipt, ExternalLink, CheckCircle2, ArrowRight
} from "lucide-react";
import { useApp } from "../context/AppContext";
import type { InventoryItem } from "../context/AppContext";
import { getStockBarMeta, getStockStatus, getSuggestedRestockQty, isLowStockItem } from "../utils/inventory";

export type QuarantineItem = {
  id: string; // e.g. "ret-${item.id}" or "comm-${item.id}"
  itemId: number;
  item: InventoryItem;
  name: string;
  category: string;
  unit: string;
  price: number;
  sourceType: "cart_return" | "commissary_expiry";
  sourceLabel: string;
  sourceDetails: string;
  quantityAtRisk: number;
  expiryDate: string;
  expiryDays: number | null;
  status: "expired" | "urgent" | "expiring_soon";
  statusLabel: string;
  badgeStyle: string;
  potentialLoss: number;
  isLogged: boolean;
  loggedData?: {
    date: string;
    amount: number;
    qty: number;
    expenseId: number;
    description: string;
  };
};

export type FreshnessMeta = {
  label: string;
  type: 'shift-fresh' | 'shift-holding' | 'shift-expired' | 'frozen-batch' | 'general-batch';
  badgeStyle: string;
  isOver12h: boolean;
  hours: number;
  days: number;
  tooltip: string;
};

const getFreshnessMeta = (
  mfgDate: string | null | undefined,
  category?: string | null,
  isDark: boolean = false
): FreshnessMeta | null => {
  if (!mfgDate) return null;
  const isDimsum = category === "siomai" || !category;

  // If date-only string (YYYY-MM-DD), default to standard 5:00 AM morning batch preparation time
  const dateStr = mfgDate.includes('T') ? mfgDate : `${mfgDate}T05:00:00`;
  const mfgTime = new Date(dateStr).getTime();
  if (isNaN(mfgTime)) return null;

  const diffMs = Date.now() - mfgTime;
  const hours = Math.max(0, Math.floor(diffMs / (1000 * 60 * 60)));
  const days = Math.floor(hours / 24);

  // Check if prepared today (within 24h of morning prep)
  const isTodayShift = hours < 24;

  if (isDimsum) {
    if (isTodayShift) {
      if (hours < 8) {
        return {
          label: hours === 0 ? 'Fresh (<1h)' : `Fresh (${hours}h)`,
          type: 'shift-fresh',
          badgeStyle: isDark
            ? 'bg-emerald-950/60 text-emerald-300 border border-emerald-800/60'
            : 'bg-emerald-50 text-emerald-700 border border-emerald-200',
          isOver12h: false,
          hours,
          days,
          tooltip: `Today's cart shift prep: Steamed ${hours}h ago (within safe 12h holding window).`,
        };
      }
      if (hours <= 12) {
        return {
          label: `Holding (${hours}h)`,
          type: 'shift-holding',
          badgeStyle: isDark
            ? 'bg-blue-950/60 text-blue-300 border border-blue-800/60'
            : 'bg-blue-50 text-blue-700 border border-blue-200',
          isOver12h: false,
          hours,
          days,
          tooltip: `Active cart shift: ${hours}h on heated holding (safe limit: 12h max).`,
        };
      }
      return {
        label: `Past 12h (${hours}h)`,
        type: 'shift-expired',
        badgeStyle: isDark
          ? 'bg-amber-950/60 text-amber-300 border border-amber-800/60'
          : 'bg-amber-50 text-amber-700 border border-amber-200',
        isOver12h: true,
        hours,
        days,
        tooltip: `Cooked shift limit exceeded (${hours}h elapsed). Steamed dimsum must be consumed or cleared after 12 hours.`,
      };
    }

    // Previous days' commissary production batch: STORED FROZEN
    // In dimsum food operations, batches made 1-4 days ago are safe frozen storage inventory.
    return {
      label: days === 1 ? 'Frozen (1d)' : `Frozen (${days}d)`,
      type: 'frozen-batch',
      badgeStyle: isDark
        ? 'bg-slate-800 text-slate-300 border border-slate-700'
        : 'bg-slate-100 text-slate-700 border border-slate-200',
      isOver12h: false,
      hours,
      days,
      tooltip: `Commissary frozen inventory: Produced ${days} day${days > 1 ? 's' : ''} ago. Safe storage tracked by Expiration Date.`,
    };
  }

  // Non-dimsum (Sauces, supplies, packaging)
  return {
    label: days === 0 ? 'Today' : `${days}d in stock`,
    type: 'general-batch',
    badgeStyle: isDark
      ? 'bg-slate-800 text-slate-400 border border-slate-700'
      : 'bg-gray-100 text-gray-600 border border-gray-200',
    isOver12h: false,
    hours,
    days,
    tooltip: `Stock batch received/produced ${days} day${days > 1 ? 's' : ''} ago.`,
  };
};

const getCalendarDaysUntil = (dateStr: string): number => {
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const target = new Date(dateStr + 'T00:00:00');
  return Math.round((target.getTime() - todayStart.getTime()) / 86400000);
};

const getExpiryMeta = (expDate: string | null | undefined, isDark: boolean = false) => {
  if (!expDate) return null;
  const days = getCalendarDaysUntil(expDate);
  if (days < 0) {
    return {
      label: `Expired (${Math.abs(days)}d ago)`,
      days,
      level: 'expired' as const,
      badgeStyle: isDark ? 'bg-rose-950/60 text-rose-300 border border-rose-800/60' : 'bg-rose-50 text-rose-700 border border-rose-200',
      tooltip: 'Passed safe storage shelf life. Do not dispatch or sell.',
    };
  }
  if (days === 0) {
    return {
      label: 'Expires Today!',
      days,
      level: 'today' as const,
      badgeStyle: isDark ? 'bg-orange-950/60 text-orange-300 border border-orange-800/60' : 'bg-orange-50 text-orange-700 border border-orange-200',
      tooltip: 'Final day of safe storage shelf life. Prioritize immediate cart dispatch or consumption.',
    };
  }
  if (days <= 3) {
    return {
      label: `Expires in ${days}d`,
      days,
      level: 'critical' as const,
      badgeStyle: isDark ? 'bg-amber-950/60 text-amber-300 border border-amber-800/60' : 'bg-amber-50 text-amber-700 border border-amber-200',
      tooltip: `Storage shelf life ends in ${days} days. Prioritize FIFO dispatch.`,
    };
  }
  if (days <= 7) {
    return {
      label: `Expires in ${days}d`,
      days,
      level: 'soon' as const,
      badgeStyle: isDark ? 'bg-emerald-950/40 text-emerald-400 border border-emerald-800/50' : 'bg-emerald-50 text-emerald-700 border border-emerald-200',
      tooltip: `Valid commissary storage: ${days} days remaining before expiration.`,
    };
  }
  return {
    label: `Expires in ${days}d`,
    days,
    level: 'ok' as const,
    badgeStyle: isDark ? 'bg-slate-800 text-slate-300 border border-slate-700' : 'bg-gray-100 text-gray-700 border border-gray-200',
    tooltip: `Healthy storage shelf life: ${days} days remaining.`,
  };
};

const FreshnessBadge = ({
  mfgDate,
  category,
  currentStock,
  isDark,
}: {
  mfgDate?: string | null;
  category?: string | null;
  currentStock?: number;
  isDark: boolean;
}) => {
  if (currentStock === 0) return <span className={`text-xs whitespace-nowrap ${isDark ? 'text-gray-500' : 'text-gray-400'}`}>— (Depleted)</span>;
  const meta = getFreshnessMeta(mfgDate, category, isDark);
  if (!meta) return <span className={`text-xs ${isDark ? 'text-gray-600' : 'text-gray-300'}`}>—</span>;

  return (
    <span
      className={`inline-flex items-center justify-center gap-1 min-w-[100px] px-2.5 py-1 rounded-full text-xs font-medium whitespace-nowrap text-center ${meta.badgeStyle}`}
      title={meta.tooltip}
    >
      {meta.isOver12h && <AlertTriangle className="w-3 h-3 flex-shrink-0" />}
      <span>{meta.label}</span>
    </span>
  );
};

const ExpiryBadge = ({ expDate, currentStock, isDark }: { expDate?: string | null; currentStock?: number; isDark: boolean }) => {
  if (currentStock === 0) return <span className={`text-xs whitespace-nowrap ${isDark ? 'text-gray-500' : 'text-gray-400'}`}>— (Depleted)</span>;
  const meta = getExpiryMeta(expDate, isDark);
  if (!meta) return <span className={`text-xs ${isDark ? 'text-gray-600' : 'text-gray-300'}`}>—</span>;
  return (
    <span
      className={`inline-flex items-center justify-center gap-1 min-w-[100px] px-2.5 py-1 rounded-full text-xs font-medium whitespace-nowrap text-center ${meta.badgeStyle}`}
      title={meta.tooltip}
    >
      {(meta.level === 'expired' || meta.level === 'today' || meta.level === 'critical') && <AlertTriangle className="w-3 h-3 flex-shrink-0" />}
      <span>{meta.label}</span>
    </span>
  );
};

export const INVENTORY_CATEGORIES = [
  { value: "siomai", label: "Siomai (Food Item)", shortLabel: "Siomai", promoEligible: true },
  { value: "Returned Stock", label: "Returned Stock (FIFO 1st Out)", shortLabel: "Returned Stock", promoEligible: false },
  { value: "drinks", label: "Drinks & Beverages", shortLabel: "Drinks", promoEligible: false },
  { value: "add-ons", label: "Add-ons & Sides", shortLabel: "Add-ons", promoEligible: false },
  { value: "sauce", label: "Sauce & Condiments", shortLabel: "Sauces", promoEligible: false },
  { value: "supplies", label: "Supplies & Packaging", shortLabel: "Supplies", promoEligible: false },
] as const;

const getCategoryColors = (category: string, isDark: boolean): string => {
  const colorMap: Record<string, Record<string, string>> = {
    siomai: { light: "bg-orange-100 text-orange-700", dark: "bg-slate-800 text-orange-400" },
    "returned stock": { light: "bg-amber-100 text-amber-800 border border-amber-300", dark: "bg-amber-950/70 text-amber-300 border border-amber-800" },
    "Returned Stock": { light: "bg-amber-100 text-amber-800 border border-amber-300", dark: "bg-amber-950/70 text-amber-300 border border-amber-800" },
    drinks: { light: "bg-cyan-100 text-cyan-700", dark: "bg-slate-800 text-cyan-400" },
    "add-ons": { light: "bg-amber-100 text-amber-700", dark: "bg-slate-800 text-amber-400" },
    sauce: { light: "bg-red-100 text-red-700", dark: "bg-slate-800 text-red-400" },
    supplies: { light: "bg-blue-100 text-blue-700", dark: "bg-slate-800 text-blue-400" },
  };
  return colorMap[category]?.[isDark ? "dark" : "light"] || (isDark ? "bg-slate-800 text-gray-400" : "bg-gray-100 text-gray-600");
};

const StatusBadge = ({ item, isDark }: { item: InventoryItem, isDark: boolean }) => {
  const stockStatus = getStockStatus(item);
  const expiryMeta = getExpiryMeta(item.expirationDate, isDark);
  const freshnessMeta = getFreshnessMeta(item.manufacturingDate, item.category, isDark);

  // 1. Critical Food Safety: Shelf life expired
  if (expiryMeta && expiryMeta.level === 'expired') {
    return (
      <span
        className={`inline-flex items-center justify-center gap-1 min-w-[96px] px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap text-center ${
          isDark ? "bg-rose-950/70 text-rose-300 border border-rose-800/70" : "bg-red-100 text-red-700 border border-red-300"
        }`}
        title="Food safety violation: Safe shelf life has expired. Do not sell or dispatch."
      >
        <AlertTriangle className="w-3 h-3 flex-shrink-0" />
        <span>Expired</span>
      </span>
    );
  }

  // 2. Critical Food Safety: Shelf life expires today
  if (expiryMeta && expiryMeta.level === 'today') {
    return (
      <span
        className={`inline-flex items-center justify-center gap-1 min-w-[96px] px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap text-center ${
          isDark ? "bg-orange-950/70 text-orange-300 border border-orange-800/70" : "bg-orange-100 text-orange-700 border border-orange-300"
        }`}
        title="Expires today: Prioritize for immediate cart dispatch."
      >
        <AlertTriangle className="w-3 h-3 flex-shrink-0" />
        <span>Expiring Today</span>
      </span>
    );
  }

  // 3. Physical Stock: Out of Stock
  if (stockStatus === "out") {
    return (
      <span
        className={`inline-flex items-center justify-center min-w-[96px] px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap text-center ${
          isDark ? "bg-rose-950/60 text-rose-300 border border-rose-800/60" : "bg-red-50 text-red-700 border border-red-200"
        }`}
      >
        Out of Stock
      </span>
    );
  }

  // 4. Physical Stock: Low Stock
  if (stockStatus === "low") {
    return (
      <span
        className={`inline-flex items-center justify-center gap-1 min-w-[96px] px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap text-center ${
          isDark ? "bg-rose-950/60 text-rose-300 border border-rose-800/60" : "bg-red-50 text-red-600 border border-red-200"
        }`}
      >
        <AlertTriangle className="w-3 h-3 flex-shrink-0" />
        <span>Low Stock</span>
      </span>
    );
  }

  // 5. Shift Freshness Warning: Steamed dimsum past 12h holding window
  if (freshnessMeta && freshnessMeta.isOver12h && freshnessMeta.type === 'shift-expired') {
    return (
      <span
        className={`inline-flex items-center justify-center gap-1 min-w-[96px] px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap text-center ${
          isDark ? "bg-amber-950/60 text-amber-300 border border-amber-800/60" : "bg-amber-50 text-amber-700 border border-amber-200"
        }`}
        title="Shift holding alert: Prepped dimsum exceeded 12-hour safe holding limit."
      >
        <AlertTriangle className="w-3 h-3 flex-shrink-0" />
        <span>Holding Alert</span>
      </span>
    );
  }

  // 6. Physical Stock: Monitor
  if (stockStatus === "monitor") {
    return (
      <span
        className={`inline-flex items-center justify-center min-w-[96px] px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap text-center ${
          isDark ? "bg-amber-950/60 text-amber-300 border border-amber-800/60" : "bg-yellow-50 text-yellow-700 border border-yellow-200"
        }`}
      >
        Monitor
      </span>
    );
  }

  // 7. Safe and Healthy
  return (
    <span
      className={`inline-flex items-center justify-center min-w-[96px] px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap text-center ${
        isDark ? "bg-emerald-950/60 text-emerald-300 border border-emerald-800/60" : "bg-green-50 text-green-700 border border-green-200"
      }`}
    >
      Good
    </span>
  );
};

export function Inventory() {
  const navigate = useNavigate();
  const { inventory, setInventory, lowStockItems, isAdmin, isVendor, addInventory, updateInventory, deleteInventory, toggleInventoryActive, sales, addExpense, productionBatches, createProductionBatch, updateProductionBatch } = useApp();
  const [search, setSearch] = useState("");
  const [filterCategory, setFilterCategory] = useState("all");
  const [showInactive, setShowInactive] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [editValues, setEditValues] = useState<Partial<InventoryItem>>({});
  const [showAddModal, setShowAddModal] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [vendorDispatchItems, setVendorDispatchItems] = useState<any[]>([]);
  const [allDispatches, setAllDispatches] = useState<any[]>([]);
  const [isDark, setIsDark] = useState(false);
  const [mobileView, setMobileView] = useState<"cards" | "table">(() => {
    if (typeof window === "undefined") return "cards";
    return (localStorage.getItem("bcd_mobile_view") as "cards" | "table") || "cards";
  });
  const [newItem, setNewItem] = useState<Record<string, any>>({
    name: "", category: "siomai", beginningStock: "",
    currentStock: "", reorderLevel: "", unit: "pcs", price: "",
    manufacturingDate: "", expirationDate: "", releasedDate: "",
  });
  const [inspectReturnItem, setInspectReturnItem] = useState<{ item: InventoryItem; comp: any } | null>(null);
  const [itemToDispose, setItemToDispose] = useState<{
    item: InventoryItem;
    defaultQty: number;
    reason: string;
    isReturnStock: boolean;
  } | null>(null);
  const [disposeQty, setDisposeQty] = useState<number>(1);
  const [disposeReason, setDisposeReason] = useState<string>("[Expired] Passed safe commissary shelf-life date");
  const [recordLossExpense, setRecordLossExpense] = useState<boolean>(true);
  const [isDisposing, setIsDisposing] = useState(false);
  const [disposedReturns, setDisposedReturns] = useState<Record<string, number>>(() => {
    try {
      const raw = localStorage.getItem("bcd_disposed_returns");
      return raw ? JSON.parse(raw) : {};
    } catch (_) {
      return {};
    }
  });
  const [inventoryViewMode, setInventoryViewMode] = useState<"main" | "quarantine">("main");
  const [showQuarantineInfo, setShowQuarantineInfo] = useState(false);
  const [quarantineFilter, setQuarantineFilter] = useState<"all" | "unlogged" | "expired" | "returns" | "commissary">("all");
  const [quarantineSearch, setQuarantineSearch] = useState("");
  const [selectedQuarantineItem, setSelectedQuarantineItem] = useState<QuarantineItem | null>(null);
  const [expenseForm, setExpenseForm] = useState({
    date: new Date().toISOString().split("T")[0],
    quantity: 1,
    unitPrice: 0,
    amount: 0,
    category: "Damaged / Expired Goods",
    description: "",
    deductFromStock: true,
    approveQuarantineBin: true,
    notes: "",
  });
  const [isSubmittingExpense, setIsSubmittingExpense] = useState(false);
  const [loggedQuarantineExpenses, setLoggedQuarantineExpenses] = useState<
    Record<string, { date: string; amount: number; qty: number; expenseId: number; description: string }>
  >(() => {
    try {
      const raw = localStorage.getItem("bcd_logged_quarantine_expenses");
      return raw ? JSON.parse(raw) : {};
    } catch (_) {
      return {};
    }
  });

  useEffect(() => {
    const darkMode = localStorage.getItem('darkMode') === 'true';
    setIsDark(darkMode);
    const handleDarkModeChange = (e: any) => setIsDark(e.detail.isDark);
    window.addEventListener('darkModeChange', handleDarkModeChange);
    return () => window.removeEventListener('darkModeChange', handleDarkModeChange);
  }, []);

  useEffect(() => { localStorage.setItem("bcd_mobile_view", mobileView); }, [mobileView]);

  useEffect(() => {
    const apiBase = (import.meta as any).env?.VITE_API_BASE || "http://localhost:4000";
    fetch(`${apiBase}/api/dispatches`, { credentials: "include" })
      .then((r) => r.ok ? r.json() : [])
      .then((data) => {
        if (Array.isArray(data)) setAllDispatches(data);
      })
      .catch(() => setAllDispatches([]));
  }, [sales]);

  useEffect(() => {
    if (!isVendor) return;
    const apiBase = (import.meta as any).env?.VITE_API_BASE || "http://localhost:4000";
    fetch(`${apiBase}/api/dispatches/today`, { credentials: "include" })
      .then((r) => r.ok ? r.json() : null)
      .then((data) => {
        const dispatchItems = Array.isArray(data?.items)
          ? data.items
              .map((item: any, idx: number) => {
                const qtyOut = Number(item?.quantityOut || 0);
                const qtySold = Number(item?.quantitySold || 0);
                const remaining = Math.max(0, qtyOut - qtySold);
                return {
                  id: Number(item?.id || idx + 1),
                  name: String(item?.itemName || '').trim(),
                  category: typeof item?.itemCategory === "string" ? item.itemCategory : null,
                  currentStock: remaining,
                  beginningStock: qtyOut,
                  reorderLevel: 10,
                  unit: String(item?.unit || 'pcs'),
                  price: Number(item?.unitPrice || 0),
                };
              })
              .filter((item: any) => Boolean(item.name))
          : [];
        setVendorDispatchItems(dispatchItems);
      })
      .catch(() => setVendorDispatchItems([]));
  }, [isVendor, sales]);

  const displayInventory = isVendor ? vendorDispatchItems : inventory;

  const nowLocal = new Date();
  const today = `${nowLocal.getFullYear()}-${String(nowLocal.getMonth() + 1).padStart(2, '0')}-${String(nowLocal.getDate()).padStart(2, '0')}`;
  const expiringSoonCount = inventory.filter((i) => {
    if (!i.expirationDate || i.isActive === false) return false;
    const days = getCalendarDaysUntil(i.expirationDate);
    return days <= 7;
  }).length;

  // Track returned inventory from completed/reconciled cart shifts (including Vendor Name & Cart ID)
  const returnedStockMap = useMemo(() => {
    const map = new Map<string, { totalReturned: number; lastDate: string; lastCart: string; lastCartId: string; lastVendorName: string }>();
    (allDispatches || []).forEach((d: any) => {
      if (d.status === 'returned' || d.status === 'reconciled') {
        const dCartId = d.cartId != null ? String(d.cartId) : (d.cart_id != null ? String(d.cart_id) : '');
        const dCartName = d.cartName || d.cart_name || (dCartId ? `Cart #${dCartId}` : '');
        const dVendorName = d.vendorName || d.vendor_name || '';
        (d.items || []).forEach((item: any) => {
          const qty = Number(item.quantityReturned || 0);
          if (qty > 0 && item.itemName) {
            const key = String(item.itemName).trim().toLowerCase();
            const existing = map.get(key) || {
              totalReturned: 0,
              lastDate: d.dispatchDate || '',
              lastCart: dCartName,
              lastCartId: dCartId,
              lastVendorName: dVendorName,
            };
            const isNewer = Boolean(d.dispatchDate && d.dispatchDate >= existing.lastDate);
            map.set(key, {
              totalReturned: existing.totalReturned + qty,
              lastDate: isNewer ? (d.dispatchDate || existing.lastDate) : existing.lastDate,
              lastCart: (isNewer && dCartName) ? dCartName : (existing.lastCart || dCartName),
              lastCartId: (isNewer && dCartId) ? dCartId : (existing.lastCartId || dCartId),
              lastVendorName: (isNewer && dVendorName) ? dVendorName : (existing.lastVendorName || dVendorName),
            });
          }
        });
      }
    });
    return map;
  }, [allDispatches]);

  // Helper to determine active returned stock vs fresh production
  const getItemStockComposition = (item: InventoryItem) => {
    const itemKey = item.name.trim().toLowerCase();
    const ret = returnedStockMap.get(itemKey);
    const stock = Math.max(0, Number(item.currentStock || 0));
    const alreadyDisposed = disposedReturns[itemKey] || 0;
    const effectiveTotalReturned = Math.max(0, (ret?.totalReturned || 0) - alreadyDisposed);

    if (!ret || effectiveTotalReturned <= 0 || stock === 0) {
      return {
        hasReturns: false,
        returnedQty: 0,
        freshQty: stock,
        lastDate: ret?.lastDate || '',
        lastCart: ret?.lastCart || '',
        lastCartId: ret?.lastCartId || '',
        lastVendorName: ret?.lastVendorName || '',
        returnedExpiryDate: '',
        returnedExpiryDays: null as number | null,
        returnedExpiryLabel: '',
        returnedStatus: 'none' as const,
        returnedBadgeStyle: '',
      };
    }

    const returnedQty = Math.min(stock, effectiveTotalReturned);
    const freshQty = Math.max(0, stock - returnedQty);

    // Calculate returned stock safe shelf life (max 48h / 2 days from shift return date)
    let returnedExpiryDate = '';
    let returnedExpiryDays: number | null = null;
    let returnedExpiryLabel = '';
    let returnedStatus: 'fresh_return' | 'urgent_fifo' | 'expired_return' = 'urgent_fifo';
    let returnedBadgeStyle = 'bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800/60';

    if (ret.lastDate) {
      const returnDateObj = new Date(ret.lastDate + 'T00:00:00');
      // Returned heated dimsum has a strict 2-day holding limit post-shift
      returnDateObj.setDate(returnDateObj.getDate() + 2);
      returnedExpiryDate = returnDateObj.toISOString().split('T')[0];
      const diffMs = returnDateObj.getTime() - new Date(today + 'T00:00:00').getTime();
      returnedExpiryDays = Math.floor(diffMs / 86400000);

      if (returnedExpiryDays < 0) {
        returnedStatus = 'expired_return';
        returnedExpiryLabel = `Expired (${Math.abs(returnedExpiryDays)}d ago)`;
        returnedBadgeStyle = 'bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800/60';
      } else if (returnedExpiryDays === 0) {
        returnedStatus = 'urgent_fifo';
        returnedExpiryLabel = 'Expires Today!';
        returnedBadgeStyle = 'bg-orange-50 text-orange-700 border border-orange-200 dark:bg-orange-950/60 dark:text-orange-300 dark:border-orange-800/60';
      } else if (returnedExpiryDays <= 1) {
        returnedStatus = 'urgent_fifo';
        returnedExpiryLabel = `Expires in ${returnedExpiryDays}d`;
        returnedBadgeStyle = 'bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800/60';
      } else {
        returnedStatus = 'fresh_return';
        returnedExpiryLabel = `Expires in ${returnedExpiryDays}d`;
        returnedBadgeStyle = 'bg-indigo-50 text-indigo-700 border border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800/60';
      }
    }

    return {
      hasReturns: returnedQty > 0,
      returnedQty,
      freshQty,
      lastDate: ret.lastDate,
      lastCart: ret.lastCart,
      lastCartId: ret.lastCartId,
      lastVendorName: ret.lastVendorName,
      returnedExpiryDate,
      returnedExpiryDays,
      returnedExpiryLabel,
      returnedStatus,
      returnedBadgeStyle,
    };
  };

  const returnedItemsCount = displayInventory.filter((i) => {
    if ((i as InventoryItem).isActive === false) return false;
    return getItemStockComposition(i as InventoryItem).hasReturns;
  }).length;

  // Computed Quarantine & Spoilage items (strictly automated segregation, zero deletion)
  const quarantineItems = useMemo<QuarantineItem[]>(() => {
    const list: QuarantineItem[] = [];

    displayInventory.forEach((item) => {
      if ((item as InventoryItem).isActive === false) return;
      const comp = getItemStockComposition(item as InventoryItem);
      const stock = Math.max(0, Number(item.currentStock || 0));

      // 1. Returned Stock Portion (Strict 48-Hour Safe FIFO Post-Shift Policy)
      if (comp.hasReturns && comp.returnedQty > 0) {
        const isExpired = comp.returnedExpiryDays !== null && comp.returnedExpiryDays < 0;
        const isUrgent = comp.returnedExpiryDays !== null && comp.returnedExpiryDays <= 1;
        const qStatus = isExpired ? ("expired" as const) : isUrgent ? ("urgent" as const) : ("expiring_soon" as const);
        const qId = `ret-${item.id}`;
        const loggedData = loggedQuarantineExpenses[qId];

        list.push({
          id: qId,
          itemId: item.id,
          item: item as InventoryItem,
          name: item.name,
          category: item.category || "siomai",
          unit: item.unit || "pcs",
          price: Number(item.price || 0),
          sourceType: "cart_return",
          sourceLabel: "Cart Shift Return (48h Safe Holding)",
          sourceDetails: [
            comp.lastDate ? `Returned ${comp.lastDate}` : 'Returned from mobile cart shift',
            comp.lastCartId ? `Cart ID #${comp.lastCartId}${comp.lastCart ? ` (${comp.lastCart})` : ''}` : (comp.lastCart || 'Cart Shift'),
            comp.lastVendorName ? `Vendor: ${comp.lastVendorName}` : null,
          ].filter(Boolean).join(' • '),
          quantityAtRisk: comp.returnedQty,
          expiryDate: comp.returnedExpiryDate || "48h Post-Shift",
          expiryDays: comp.returnedExpiryDays,
          status: qStatus,
          statusLabel: comp.returnedExpiryLabel || '48h Holding Window',
          badgeStyle: comp.returnedBadgeStyle,
          potentialLoss: comp.returnedQty * Number(item.price || 0),
          isLogged: !!loggedData,
          loggedData,
        });
      }

      // 2. Commissary Fresh / Frozen Batch Expiring Soon (<= 7 days) or Passed Date
      if (item.expirationDate) {
        const days = getCalendarDaysUntil(item.expirationDate);

        if (days <= 7) {
          const qtyAtRisk = comp.hasReturns ? comp.freshQty : stock;
          if (qtyAtRisk > 0) {
            const isExpired = days < 0;
            const isUrgent = days <= 1;
            const qStatus = isExpired ? ("expired" as const) : isUrgent ? ("urgent" as const) : ("expiring_soon" as const);
            const qId = `comm-${item.id}`;
            const loggedData = loggedQuarantineExpenses[qId];

            const statusLabel = isExpired
              ? `Expired (${Math.abs(days)}d ago)`
              : days === 0
              ? "Expires Today!"
              : `Expires in ${days}d`;

            const badgeStyle = isExpired
              ? "bg-rose-100 text-rose-700 border-rose-300 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800"
              : isUrgent
              ? "bg-orange-100 text-orange-700 border-orange-300 dark:bg-orange-950/70 dark:text-orange-300 dark:border-orange-800"
              : "bg-amber-100 text-amber-700 border-amber-300 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800";

            list.push({
              id: qId,
              itemId: item.id,
              item: item as InventoryItem,
              name: item.name,
              category: item.category || "siomai",
              unit: item.unit || "pcs",
              price: Number(item.price || 0),
              sourceType: "commissary_expiry",
              sourceLabel: "Commissary Shelf-Life",
              sourceDetails: item.manufacturingDate
                ? `Mfg: ${item.manufacturingDate}`
                : 'Central commissary batch shelf-life',
              quantityAtRisk: qtyAtRisk,
              expiryDate: item.expirationDate,
              expiryDays: days,
              status: qStatus,
              statusLabel,
              badgeStyle,
              potentialLoss: qtyAtRisk * Number(item.price || 0),
              isLogged: !!loggedData,
              loggedData,
            });
          }
        }
      }
    });

    // 3. Expired or Quarantined Commissary Production Batches (synced from Production page)
    if (isAdmin && Array.isArray(productionBatches)) {
      productionBatches.forEach((batch) => {
        if (!batch || Number(batch.quantity || 0) <= 0) return;
        if (String(batch.notes || "").startsWith("[Approved Quarantine Bin Transfer]")) return;
        const expTime = batch.expiryDate ? new Date(batch.expiryDate + "T00:00:00").getTime() : NaN;
        const diffMs = Number.isFinite(expTime) ? expTime - new Date(today + "T00:00:00").getTime() : 0;
        const days = Number.isFinite(expTime) ? Math.floor(diffMs / 86400000) : 0;
        const isExpired = days < 0 || batch.status === "Expired";
        const isQuarBin =
          batch.storageLocation === "Quarantine / Spoilage Bin" ||
          batch.status === "Condemned";

        if (!isExpired && !isQuarBin) return;

        const matchedInv =
          inventory.find((i) => Number(i.id) === Number(batch.productId)) ||
          inventory.find((i) => i.name.toLowerCase() === String(batch.productName || "").toLowerCase());

        const unitPrice = Number(matchedInv?.price || 0);
        const qId = `prod-${batch.id}`;
        const loggedData = loggedQuarantineExpenses[qId];

        const statusLabel = isExpired
          ? `Expired (${Math.abs(days)}d ago)`
          : "Condemned / Quarantine";

        const badgeStyle =
          "bg-rose-100 text-rose-700 border-rose-300 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800";

        const fallbackItem: InventoryItem = matchedInv || {
          id: Number(batch.productId) || 0,
          name: batch.productName,
          category: batch.category || "siomai",
          beginningStock: Number(batch.quantity || 0),
          currentStock: Number(batch.quantity || 0),
          reorderLevel: 0,
          unit: batch.unit || "pcs",
          price: unitPrice,
        };

        list.push({
          id: qId,
          itemId: fallbackItem.id,
          item: fallbackItem,
          name: batch.productName,
          category: batch.category || "siomai",
          unit: batch.unit || "pcs",
          price: unitPrice,
          sourceType: "commissary_expiry",
          sourceLabel: "Production Batch (Quarantine Bin)",
          sourceDetails: `${batch.batchNumber} • ${batch.storageLocation}`,
          quantityAtRisk: Number(batch.quantity || 0),
          expiryDate: batch.expiryDate || today,
          expiryDays: days,
          status: "expired",
          statusLabel,
          badgeStyle,
          potentialLoss: Number(batch.quantity || 0) * unitPrice,
          isLogged: !!loggedData,
          loggedData,
        });
      });
    }

    return list;
  }, [displayInventory, returnedStockMap, disposedReturns, today, loggedQuarantineExpenses, isAdmin, productionBatches, inventory]);

  const totalQuarantinePieces = useMemo(() => {
    return quarantineItems.reduce((acc, q) => acc + q.quantityAtRisk, 0);
  }, [quarantineItems]);

  const totalPotentialLoss = useMemo(() => {
    return quarantineItems.reduce((acc, q) => acc + q.potentialLoss, 0);
  }, [quarantineItems]);

  const unloggedQuarantineCount = useMemo(() => {
    return quarantineItems.filter((q) => !q.isLogged).length;
  }, [quarantineItems]);

  const totalLoggedAmount = useMemo(() => {
    return quarantineItems.filter((q) => q.isLogged && q.loggedData).reduce((acc, q) => acc + (q.loggedData?.amount || 0), 0);
  }, [quarantineItems]);

  const filteredQuarantineItems = useMemo(() => {
    return quarantineItems.filter((q) => {
      const matchSearch = q.name.toLowerCase().includes(quarantineSearch.toLowerCase()) ||
        q.sourceDetails.toLowerCase().includes(quarantineSearch.toLowerCase());
      if (!matchSearch) return false;

      if (quarantineFilter === "unlogged") return !q.isLogged;
      if (quarantineFilter === "expired") return q.status === "expired";
      if (quarantineFilter === "returns") return q.sourceType === "cart_return";
      if (quarantineFilter === "commissary") return q.sourceType === "commissary_expiry";
      return true;
    });
  }, [quarantineItems, quarantineSearch, quarantineFilter]);

  const openExpenseModal = (qItem: QuarantineItem) => {
    setSelectedQuarantineItem(qItem);
    const defaultQty = qItem.quantityAtRisk;
    const defaultUnitPrice = qItem.price;
    const defaultAmount = defaultQty * defaultUnitPrice;
    const defaultDesc = `[Spoilage Write-Off] ${defaultQty} ${qItem.unit} of ${qItem.name} (${qItem.sourceLabel} - ${qItem.statusLabel})`;

    setExpenseForm({
      date: today,
      quantity: defaultQty,
      unitPrice: defaultUnitPrice,
      amount: defaultAmount,
      category: "Damaged / Expired Goods",
      description: defaultDesc,
      deductFromStock: !qItem.id.startsWith("prod-"),
      approveQuarantineBin: true,
      notes: qItem.sourceDetails,
    });
  };

  const handleOpenExpenseModalFromItem = (item: InventoryItem) => {
    const comp = getItemStockComposition(item);
    const isRet = comp.hasReturns && comp.returnedQty > 0;
    const isFreshExp = item.expirationDate && new Date(item.expirationDate + 'T00:00:00').getTime() <= new Date(today + 'T00:00:00').getTime();
    const qId = isRet ? `ret-${item.id}` : `comm-${item.id}`;
    const existingLog = loggedQuarantineExpenses[qId];

    const qItem: QuarantineItem = {
      id: qId,
      itemId: item.id,
      item,
      name: item.name,
      category: item.category || "siomai",
      unit: item.unit || "pcs",
      price: Number(item.price || 0),
      sourceType: isRet ? "cart_return" : "commissary_expiry",
      sourceLabel: isRet ? "Cart Shift Return (48h Policy)" : "Commissary Shelf-Life",
      sourceDetails: isRet ? `Returned from ${comp.lastCart || 'Cart'} on ${comp.lastDate || 'recent shift'}` : (item.manufacturingDate ? `Mfg: ${item.manufacturingDate}` : 'Central commissary batch'),
      quantityAtRisk: isRet ? comp.returnedQty : Number(item.currentStock || 0),
      expiryDate: isRet ? (comp.returnedExpiryDate || '48h Limit') : (item.expirationDate || 'N/A'),
      expiryDays: isRet ? comp.returnedExpiryDays : (item.expirationDate ? Math.floor((new Date(item.expirationDate + 'T00:00:00').getTime() - new Date(today + 'T00:00:00').getTime()) / 86400000) : null),
      status: (isRet && comp.returnedExpiryDays !== null && comp.returnedExpiryDays <= 0) || isFreshExp ? "expired" : "expiring_soon",
      statusLabel: isRet ? comp.returnedExpiryLabel : (item.expirationDate ? "Commissary batch" : "Manual review"),
      badgeStyle: "bg-amber-100 text-amber-700 border-amber-300 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800",
      potentialLoss: (isRet ? comp.returnedQty : Number(item.currentStock || 0)) * Number(item.price || 0),
      isLogged: !!existingLog,
      loggedData: existingLog,
    };

    openExpenseModal(qItem);
  };

  const handleSaveQuarantineExpense = async () => {
    if (!selectedQuarantineItem) return;
    const numQty = Number(expenseForm.quantity);
    const numAmount = Number(expenseForm.amount);
    if (numQty <= 0 || isNaN(numQty)) {
      setSaveToast("Please specify a valid write-off quantity greater than 0.");
      return;
    }
    if (numAmount <= 0 || isNaN(numAmount)) {
      setSaveToast("Please specify a valid expense amount greater than ₱0.00.");
      return;
    }

    setIsSubmittingExpense(true);
    try {
      const item = selectedQuarantineItem.item;
      const newExpenseId = Date.now();

      // 1. Submit official expense record to Expenses ledger
      await addExpense({
        id: newExpenseId,
        date: expenseForm.date || today,
        category: "Damaged / Expired Goods",
        description: expenseForm.description || `Spoilage write-off: ${numQty} ${selectedQuarantineItem.unit} of ${selectedQuarantineItem.name}`,
        amount: numAmount,
      });

      // 2. If user chose to adjust physical stock count (without deleting the product item)
      if (expenseForm.deductFromStock && numQty > 0 && item.id > 0) {
        const currentStockNum = Number(item.currentStock || 0);
        const newStock = Math.max(0, currentStockNum - numQty);
        await updateInventory(item.id, { currentStock: newStock });

        // If this was returned stock, update disposedReturns map so FIFO return count decreases
        if (selectedQuarantineItem.sourceType === "cart_return") {
          const itemKey = item.name.trim().toLowerCase();
          const updatedDisposed = {
            ...disposedReturns,
            [itemKey]: (disposedReturns[itemKey] || 0) + numQty,
          };
          setDisposedReturns(updatedDisposed);
          try {
            localStorage.setItem("bcd_disposed_returns", JSON.stringify(updatedDisposed));
          } catch (_) {}
        }
      }

      // 2b. If Admin approved moving the written-off stock into Production's Quarantine / Spoilage Bin
      let movedToQuarantineBin = false;
      if (expenseForm.approveQuarantineBin && numQty > 0) {
        try {
          if (selectedQuarantineItem.id.startsWith("prod-")) {
            const batchId = selectedQuarantineItem.id.replace(/^prod-/, "");
            await updateProductionBatch(batchId, {
              storageLocation: "Quarantine / Spoilage Bin",
              status: "Condemned",
            });
          } else {
            await createProductionBatch({
              productId: item.id,
              productName: item.name,
              category: item.category || "siomai",
              quantity: numQty,
              unit: selectedQuarantineItem.unit || "pcs",
              producedDate: expenseForm.date || today,
              producedTime: new Date().toTimeString().slice(0, 5),
              shelfLifeDays: 0,
              storageLocation: "Quarantine / Spoilage Bin",
              notes: `[Approved Quarantine Bin Transfer] ${expenseForm.description || selectedQuarantineItem.sourceDetails}`,
              autoSyncInventory: false,
            });
          }
          movedToQuarantineBin = true;
        } catch (quarErr) {
          console.warn("Quarantine Bin transfer non-fatal:", quarErr);
        }
      }

      // 3. Persist quarantine log status so the table displays audit confirmation
      const updatedLogs = {
        ...loggedQuarantineExpenses,
        [selectedQuarantineItem.id]: {
          date: expenseForm.date || today,
          amount: numAmount,
          qty: numQty,
          expenseId: newExpenseId,
          description: expenseForm.description,
        },
      };
      setLoggedQuarantineExpenses(updatedLogs);
      try {
        localStorage.setItem("bcd_logged_quarantine_expenses", JSON.stringify(updatedLogs));
      } catch (_) {}

      setSaveToast(
        movedToQuarantineBin
          ? `Recorded ₱${numAmount.toLocaleString()} to Expenses Ledger and transferred ${numQty} ${selectedQuarantineItem.unit} to Production Quarantine / Spoilage Bin.`
          : `Recorded ₱${numAmount.toLocaleString()} to Expenses Ledger under "Damaged / Expired Goods". Master item "${item.name}" preserved.`
      );
      setTimeout(() => setSaveToast(null), 5000);
      setSelectedQuarantineItem(null);
    } catch (err: any) {
      console.error("Expense logging error:", err);
      setSaveToast(`Failed to record expense: ${err.message || "Unknown error"}`);
      setTimeout(() => setSaveToast(null), 4000);
    } finally {
      setIsSubmittingExpense(false);
    }
  };

  const [filterStatus, setFilterStatus] = useState<"all" | "low_stock" | "out_of_stock" | "expiring" | "returned">("all");

  const availableCategories = useMemo(() => {
    const baseCats = INVENTORY_CATEGORIES.map((c) => c.value);
    const existingCats = displayInventory
      .map((i) => i.category || 'siomai')
      .filter(Boolean);
    return Array.from(new Set([...baseCats, ...existingCats]));
  }, [displayInventory]);

  const filtered = displayInventory.filter((i) => {
    const matchSearch = i.name.toLowerCase().includes(search.toLowerCase());
    const isReturnedSubBatch = (i.category || '').toLowerCase() === 'returned stock' ||
      i.name.toLowerCase().includes('[returned]') ||
      i.name.toLowerCase().includes('fifo 1st out');

    let matchCat = filterCategory === "all";
    if (!matchCat) {
      if (filterCategory === "Returned Stock" || filterCategory.toLowerCase() === "returned stock") {
        matchCat = isReturnedSubBatch;
      } else {
        matchCat = (i.category || '').toLowerCase() === filterCategory.toLowerCase();
      }
    }

    const matchActive = showInactive ? true : (i as InventoryItem).isActive !== false;
    
    let matchStatus = true;
    if (filterStatus === "low_stock") {
      matchStatus = isLowStockItem(i);
    } else if (filterStatus === "out_of_stock") {
      matchStatus = Number(i.currentStock) === 0;
    } else if (filterStatus === "expiring") {
      if (!i.expirationDate) matchStatus = false;
      else {
        const days = getCalendarDaysUntil(i.expirationDate);
        matchStatus = days <= 7;
      }
    } else if (filterStatus === "returned") {
      matchStatus = getItemStockComposition(i as InventoryItem).hasReturns || isReturnedSubBatch;
    }

    return matchSearch && matchCat && matchActive && matchStatus;
  });

  const [saveToast, setSaveToast] = useState<string | null>(null);

  const startEdit = (item: InventoryItem) => {
    setEditId(item.id);
    setEditValues({
      name: item.name,
      category: item.category,
      unit: item.unit,
      beginningStock: item.beginningStock,
      currentStock: item.currentStock,
      reorderLevel: item.reorderLevel,
      price: item.price,
      manufacturingDate: item.manufacturingDate ?? null,
      expirationDate: item.expirationDate ?? null,
      releasedDate: item.releasedDate ?? null,
    });
  };

  const saveEdit = async (id: number) => {
    try {
      const newName = String(editValues.name || '').trim();
      if (newName) {
        const existing = inventory.find(
          (i) => i.id !== id && i.name.trim().toLowerCase() === newName.toLowerCase()
        );
        if (existing) {
          setSaveToast(`An item named "${newName}" already exists in the inventory.`);
          setTimeout(() => setSaveToast(null), 4000);
          return;
        }
      }

      const sanitized = {
        ...editValues,
        currentStock: Number(editValues.currentStock) || 0,
        reorderLevel: Number(editValues.reorderLevel) || 0,
        price: Number(editValues.price) || 0,
      };
      await updateInventory(id, sanitized);
      setEditId(null);
      setSaveToast("Item updated successfully!");
      setTimeout(() => setSaveToast(null), 3000);
    } catch (e: any) {
      setSaveToast(e.message || "Failed to save changes.");
      setTimeout(() => setSaveToast(null), 4000);
    }
  };

  const toggleActive = (item: InventoryItem) => {
    (async () => { await toggleInventoryActive(item.id); })();
  };

  const [itemToRestock, setItemToRestock] = useState<InventoryItem | null>(null);
  const [restockQty, setRestockQty] = useState<number | string>("");
  const [isRestocking, setIsRestocking] = useState(false);
  const [updateFreshBatch, setUpdateFreshBatch] = useState<boolean>(true);
  const [restockBatchDate, setRestockBatchDate] = useState<string>("");
  const [restockExpiryDate, setRestockExpiryDate] = useState<string>("");

  const handleConfirmRestock = async () => {
    if (!itemToRestock) return;
    const added = Number(restockQty) || 0;
    if (added <= 0) {
      setSaveToast("Please enter a valid restock quantity.");
      return;
    }
    setIsRestocking(true);
    try {
      const newStock = Number(itemToRestock.currentStock || 0) + added;
      const payload: any = { currentStock: newStock };
      if (updateFreshBatch) {
        if (restockBatchDate) payload.manufacturingDate = restockBatchDate;
        if (restockExpiryDate) payload.expirationDate = restockExpiryDate;
      }
      await updateInventory(itemToRestock.id, payload);
      setSaveToast(`Restocked ${itemToRestock.name} (+${added} ${itemToRestock.unit}). New balance: ${newStock} ${itemToRestock.unit}.${updateFreshBatch ? ' Fresh batch & expiry dates updated.' : ''}`);
      setTimeout(() => setSaveToast(null), 4000);
      setItemToRestock(null);
    } catch (err: any) {
      setSaveToast(`Restock failed: ${err.message || 'Error'}`);
    } finally {
      setIsRestocking(false);
    }
  };

  const restock = (item: InventoryItem) => {
    setItemToRestock(item);
    setRestockQty("");
    setUpdateFreshBatch(true);
    setRestockBatchDate(today);
    const d = new Date();
    const shelfDays = item.category === 'siomai' ? 5 : item.category === 'drinks' || item.category === 'sauce' ? 14 : 30;
    d.setDate(d.getDate() + shelfDays);
    setRestockExpiryDate(d.toISOString().split('T')[0]);
  };

  useEffect(() => {
    if (itemToDispose) {
      setDisposeQty(Math.max(1, itemToDispose.defaultQty || 1));
      setDisposeReason(itemToDispose.reason || "[Expired] Passed safe commissary shelf-life date");
      setRecordLossExpense(true);
    }
  }, [itemToDispose]);

  const handleConfirmDisposal = async () => {
    if (!itemToDispose || disposeQty <= 0) return;
    setIsDisposing(true);
    try {
      const item = itemToDispose.item;
      const actualDeduct = Math.min(Number(item.currentStock || 0), Number(disposeQty));
      const newStock = Math.max(0, Number(item.currentStock || 0) - actualDeduct);
      await updateInventory(item.id, { currentStock: newStock });

      if (itemToDispose.isReturnStock || disposeReason.toLowerCase().includes("return")) {
        const itemKey = item.name.trim().toLowerCase();
        const updatedDisposed = {
          ...disposedReturns,
          [itemKey]: (disposedReturns[itemKey] || 0) + actualDeduct,
        };
        setDisposedReturns(updatedDisposed);
        try {
          localStorage.setItem("bcd_disposed_returns", JSON.stringify(updatedDisposed));
        } catch (_) {}
      }

      if (recordLossExpense && actualDeduct > 0) {
        const lossAmount = actualDeduct * Number(item.price || 0);
        try {
          await addExpense({
            id: Date.now(),
            date: new Date().toISOString(),
            category: "Damaged Goods",
            description: `${disposeReason} - ${item.name} (${actualDeduct} ${item.unit})`,
            amount: lossAmount,
          });
        } catch (err) {
          console.error("Failed to log disposal expense:", err);
        }
      }

      setSaveToast(`Disposed ${actualDeduct} ${item.unit} of ${item.name} (${disposeReason}).`);
      setTimeout(() => setSaveToast(null), 5000);
      setItemToDispose(null);
    } catch (err: any) {
      console.error("Disposal error:", err);
      setSaveToast("Failed to complete stock disposal. Please try again.");
      setTimeout(() => setSaveToast(null), 4000);
    } finally {
      setIsDisposing(false);
    }
  };

  const [isSubmitting, setIsSubmitting] = useState(false);

  const addItem = async () => {
    const trimmedName = String(newItem.name || '').trim();
    if (!trimmedName) {
      setAddError("Please enter an item name.");
      return;
    }

    // Check for existing duplicate item name (case-insensitive)
    const existing = inventory.find(
      (i) => i.name.trim().toLowerCase() === trimmedName.toLowerCase()
    );
    if (existing) {
      setAddError(`An item named "${trimmedName}" already exists in the inventory.`);
      return;
    }

    const payload: any = {
      name: trimmedName,
      category: newItem.category || 'siomai',
      beginningStock: Number(newItem.beginningStock) || 0,
      currentStock: Number(newItem.currentStock) || 0,
      reorderLevel: Number(newItem.reorderLevel) || 0,
      unit: newItem.unit || 'pcs',
      price: Number(newItem.price) || 0,
      manufacturingDate: newItem.manufacturingDate || null,
      expirationDate: newItem.expirationDate || null,
      releasedDate: newItem.releasedDate || null,
    };

    setIsSubmitting(true);
    try {
      const saved = await addInventory(payload);
      if (saved) {
        setShowAddModal(false);
        setAddError(null);
        setSaveToast(` "${trimmedName}" added successfully!`);
        setTimeout(() => setSaveToast(null), 3000);
        setNewItem({
          name: "", category: "siomai", beginningStock: "",
          currentStock: "", reorderLevel: "", unit: "pcs", price: "",
          manufacturingDate: "", expirationDate: "", releasedDate: ""
        });
      }
    } catch (err: any) {
      setAddError(err.message || `An item named "${trimmedName}" already exists in the inventory.`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const getSuggestion = (item: InventoryItem) => {
    if (!isLowStockItem(item)) return null;
    const suggestedOrder = getSuggestedRestockQty(item);
    if (suggestedOrder <= 0) return null;
    return `Suggest reorder: +${suggestedOrder} ${item.unit}`;
  };

  return (
    <div className="p-3 sm:p-6 space-y-4 sm:space-y-6 min-w-0 max-w-full overflow-x-hidden">
      {saveToast && (
        <div className="px-3.5 py-2.5 sm:px-4 sm:py-3 rounded-xl bg-slate-900 dark:bg-slate-900 border border-slate-700 text-white text-xs sm:text-sm font-medium flex items-center justify-between shadow-lg animate-in fade-in slide-in-from-top-2">
          <div className="flex items-center gap-2">
            <Check className="w-4 h-4 text-emerald-400 shrink-0" />
            <span className="truncate">{saveToast}</span>
          </div>
          <div className="flex items-center gap-3">
            <button onClick={() => setSaveToast(null)} className="text-gray-400 hover:text-white text-xs shrink-0">Dismiss</button>
          </div>
        </div>
      )}
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-gray-800 dark:text-white">Inventory</h2>
          <p className="text-xs sm:text-sm text-gray-400 dark:text-gray-500 mt-0.5">
            {isAdmin ? "Manage your stock levels and items" : isVendor ? "Your dispatched cart inventory" : "View current stock levels — contact admin to make changes"}
          </p>
        </div>
        {isAdmin && (
          <button
            onClick={() => {
              setAddError(null);
              setShowAddModal(true);
            }}
            className="flex w-full sm:w-auto items-center justify-center gap-2 bg-orange-600 hover:bg-orange-700 text-white px-3.5 py-2 sm:px-4 sm:py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors shadow-xs"
          >
            <Plus className="w-4 h-4" />
            Add New Item
          </button>
        )}
      </div>

      {/* Stats Row */}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2.5 sm:gap-4">
        {[
          { id: "all" as const, label: "Total Items", value: displayInventory.filter(i => (i as InventoryItem).isActive !== false).length, lightBg: "bg-white", darkBg: "bg-slate-900", color: isDark ? "text-orange-400" : "text-orange-600", activeBorder: "border-orange-500 ring-1 ring-orange-500", mobileSpan: "col-span-1" },
          { id: "low_stock" as const, label: "Low Stock", value: isVendor ? 0 : lowStockItems.length, lightBg: "bg-white", darkBg: "bg-slate-900", color: isDark ? "text-rose-400" : "text-rose-600", activeBorder: "border-rose-500 ring-1 ring-rose-500", mobileSpan: "col-span-1" },
          { id: "out_of_stock" as const, label: "Out of Stock", value: displayInventory.filter((i) => Number(i.currentStock) === 0 && (i as InventoryItem).isActive !== false).length, lightBg: "bg-white", darkBg: "bg-slate-900", color: isDark ? "text-gray-400" : "text-gray-600", activeBorder: "border-gray-500 ring-1 ring-gray-500", mobileSpan: "col-span-1" },
          { id: "expiring" as const, label: "Expiring Soon", value: expiringSoonCount, lightBg: "bg-white", darkBg: "bg-slate-900", color: isDark ? "text-amber-400" : "text-amber-600", activeBorder: "border-amber-500 ring-1 ring-amber-500", mobileSpan: "col-span-1" },
          { id: "returned" as const, label: "Returned Stock", value: returnedItemsCount, lightBg: "bg-white", darkBg: "bg-slate-900", color: isDark ? "text-indigo-400" : "text-indigo-600", activeBorder: "border-indigo-500 ring-1 ring-indigo-500", mobileSpan: "col-span-2 sm:col-span-1" },
        ].map((s) => (
          <button
            key={s.label}
            type="button"
            onClick={() => {
              if (s.id === "expiring" || s.id === "returned") {
                setInventoryViewMode("quarantine");
                setQuarantineFilter(s.id === "expiring" ? "commissary" : "returns");
              } else {
                const wasAlreadySelected = inventoryViewMode === "main" && filterStatus === s.id && s.id !== "all";
                setInventoryViewMode("main");
                setFilterStatus(wasAlreadySelected ? "all" : s.id);
              }
            }}
            className={`text-left ${isDark ? s.darkBg : s.lightBg} rounded-xl p-3 sm:p-4 border transition-colors cursor-pointer min-w-0 ${s.mobileSpan} ${
              (inventoryViewMode === "quarantine" && ((s.id === "expiring" && quarantineFilter === "commissary") || (s.id === "returned" && quarantineFilter === "returns"))) ||
              (inventoryViewMode === "main" && filterStatus === s.id)
                ? s.activeBorder
                : 'border-gray-200 dark:border-slate-800 hover:border-gray-300 dark:hover:border-slate-700'
            }`}
          >
            <p className={`text-xl sm:text-2xl font-bold ${s.color} truncate`}>{s.value}</p>
            <p className={`text-xs ${isDark ? 'text-gray-400' : 'text-gray-500'} mt-0.5 truncate`}>{s.label}</p>
          </button>
        ))}
      </div>

      {/* Primary Navigation View Switcher (Main Active Stock vs Segregated Quarantine) */}
      <div className="w-full bg-white dark:bg-slate-900 p-1.5 sm:p-2 rounded-2xl border border-gray-200 dark:border-slate-800 shadow-xs">
        <div className="grid grid-cols-2 gap-1.5 sm:gap-2 w-full">
          <button
            type="button"
            onClick={() => setInventoryViewMode("main")}
            className={`min-w-0 flex items-center justify-center gap-1.5 sm:gap-2 px-2.5 sm:px-4 py-2 sm:py-2.5 rounded-xl font-semibold text-xs sm:text-sm transition-all cursor-pointer ${
              inventoryViewMode === "main"
                ? "bg-orange-600 text-white shadow-sm shadow-orange-500/30"
                : "text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-slate-800"
            }`}
          >
            <Package className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            <span className="truncate">
              <span className="sm:hidden">Active Stock</span>
              <span className="hidden sm:inline">Active Commissary Inventory</span>
            </span>
            <span className={`px-1.5 sm:px-2 py-0.5 rounded-full text-[11px] sm:text-xs font-bold shrink-0 ${
              inventoryViewMode === "main" ? "bg-white/20 text-white" : "bg-gray-100 dark:bg-slate-800 text-gray-600 dark:text-gray-400"
            }`}>
              {displayInventory.filter(i => (i as InventoryItem).isActive !== false).length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setInventoryViewMode("quarantine")}
            className={`min-w-0 flex items-center justify-center gap-1.5 sm:gap-2 px-2.5 sm:px-4 py-2 sm:py-2.5 rounded-xl font-semibold text-xs sm:text-sm transition-all cursor-pointer relative ${
              inventoryViewMode === "quarantine"
                ? "bg-amber-600 text-white shadow-sm shadow-amber-500/30"
                : "text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40"
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-amber-500 shrink-0" />
            <span className="truncate">
              <span className="sm:hidden">Quarantine</span>
              <span className="hidden sm:inline">Quarantine &amp; Spoilage</span>
            </span>
            <span className={`px-1.5 sm:px-2 py-0.5 rounded-full text-[11px] sm:text-xs font-bold shrink-0 ${
              inventoryViewMode === "quarantine"
                ? "bg-white/20 text-white"
                : "bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-200"
            }`}>
              {quarantineItems.length}
            </span>
            {unloggedQuarantineCount > 0 && (
              <span className="w-2 h-2 sm:w-2.5 sm:h-2.5 rounded-full bg-rose-500 ring-2 ring-white dark:ring-slate-900 animate-pulse shrink-0" title={`${unloggedQuarantineCount} items need expense review`} />
            )}
          </button>
        </div>
      </div>

      {inventoryViewMode === "main" ? (
        <>
          {/* Filters */}
      <div className="bg-white dark:bg-slate-900 rounded-xl p-4 border border-gray-200 dark:border-slate-800 space-y-3">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 dark:text-gray-500" />
            <input
              id="inventory-input-1"
              name="inventory_input_1"
              type="text"
              placeholder="Search items..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-2 rounded-xl border border-gray-200 dark:border-slate-800 bg-gray-50 dark:bg-slate-950 text-sm focus:outline-none focus:ring-2 focus:ring-orange-400"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isAdmin && (
              <div className="flex items-center gap-1 bg-gray-100 dark:bg-slate-800 p-1 rounded-xl">
                <button type="button" onClick={() => setMobileView("cards")} className={`px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors ${mobileView === "cards" ? "bg-white dark:bg-slate-900 text-gray-800 dark:text-white shadow" : "text-gray-500 dark:text-gray-400"}`}>Cards</button>
                <button type="button" onClick={() => setMobileView("table")} className={`px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors ${mobileView === "table" ? "bg-white dark:bg-slate-900 text-gray-800 dark:text-white shadow" : "text-gray-500 dark:text-gray-400"}`}>Table</button>
              </div>
            )}
            {availableCategories.length > 1 ? (
              ["all", ...availableCategories].map((cat) => {
                const found = INVENTORY_CATEGORIES.find((c) => c.value === cat);
                const displayLabel = cat === "all" ? "All Categories" : (found?.shortLabel || cat);
                return (
                  <button
                    key={cat}
                    onClick={() => setFilterCategory(cat)}
                    className={`px-3 py-2 rounded-xl text-xs font-semibold transition-colors ${filterCategory === cat ? "bg-orange-600 text-white shadow-xs" : "bg-gray-100 dark:bg-slate-800 text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-slate-700"}`}
                  >
                    {displayLabel}
                  </button>
                );
              })
            ) : (
              <span className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-orange-50 dark:bg-orange-950/60 text-orange-700 dark:text-orange-400 border border-orange-200 dark:border-orange-900/50">
                Category: Siomai ({filtered.length} items)
              </span>
            )}
            {isAdmin && (
              <button
                onClick={() => setShowInactive(!showInactive)}
                className={`px-3 py-2 rounded-xl text-sm font-medium transition-colors flex items-center gap-1.5 ${showInactive ? "bg-gray-500 text-white" : "bg-gray-100 dark:bg-slate-800 text-gray-600 dark:text-gray-400 hover:bg-gray-200"}`}
              >
                {showInactive ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                {showInactive ? "Hide Inactive" : "Show Inactive"}
              </button>
            )}
          </div>
        </div>

        {/* Status Filter Chips + Clear All Button (TC-0048, TC-0051) */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-gray-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-medium text-gray-400 dark:text-gray-500 mr-1">Status:</span>
            {[
              { id: "all" as const, label: "All Statuses" },
              { id: "low_stock" as const, label: "Low Stock" },
              { id: "out_of_stock" as const, label: "Out of Stock" },
              { id: "expiring" as const, label: "Expiring Soon" },
              { id: "returned" as const, label: "Returned Stock" },
            ].map((st) => (
              <button
                key={st.id}
                onClick={() => setFilterStatus(st.id)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-all ${
                  filterStatus === st.id
                    ? "bg-gray-900 dark:bg-white text-white dark:text-gray-900 shadow-xs"
                    : "bg-gray-100 dark:bg-slate-800 text-gray-600 dark:text-gray-400 hover:bg-gray-200"
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>

          {(filterStatus !== "all" || filterCategory !== "all" || search !== "" || showInactive) && (
            <button
              onClick={() => {
                setSearch("");
                setFilterCategory("all");
                setFilterStatus("all");
                setShowInactive(false);
              }}
              className="px-2.5 py-1 rounded-lg text-xs font-semibold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 hover:bg-red-100 transition-colors flex items-center gap-1"
            >
              <X className="w-3 h-3" />
              Clear All Filters
            </button>
          )}
        </div>
      </div>

      {/* Table */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-gray-200 dark:border-slate-800 overflow-hidden">
        {filtered.length === 0 && mobileView === "cards" && (
          <div className="md:hidden px-4 py-8 text-center text-sm text-gray-400 dark:text-gray-500">No items match your filters.</div>
        )}
        {filtered.length > 0 && (
          <div className={mobileView === "cards" ? "md:hidden p-4 space-y-3" : "hidden"}>
            {filtered.map((item) => {
              const isEditing = editId === item.id;
              const suggestion = getSuggestion(item);
              const currentItem = isEditing ? { ...item, ...editValues } as InventoryItem : item;
              const stockBar = getStockBarMeta(currentItem);
              const isInactive = (item as InventoryItem).isActive === false;
              const returnedMeta = returnedStockMap.get(item.name.trim().toLowerCase());
              return (
                <div key={item.id} className={`rounded-xl border p-4 ${isInactive ? 'border-gray-200 dark:border-slate-800 opacity-60' : isLowStockItem(item) ? isDark ? "border-slate-800 bg-slate-800/50" : "border-gray-100 bg-red-50/30" : isDark ? "border-slate-800 bg-slate-950" : "border-gray-100 bg-gray-50"}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      {isEditing ? (
                        <div className="space-y-1.5 w-full">
                          <input
                            id="inventory-input-2"
                            name="inventory_input_2"
                            type="text"
                            value={editValues.name ?? item.name}
                            onChange={(e) => setEditValues({ ...editValues, name: e.target.value })}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-orange-400 bg-white dark:bg-slate-900 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-orange-400"
                            placeholder="Product name"
                          />
                          <select
                            id="inventory-select-3"
                            name="inventory_select_3"
                            value={editValues.category ?? item.category}
                            onChange={(e) => setEditValues({ ...editValues, category: e.target.value })}
                            className="text-xs px-2 py-1 rounded-lg border border-orange-300 bg-white dark:bg-slate-900"
                          >
                            {INVENTORY_CATEGORIES.map((cat) => (
                              <option key={cat.value} value={cat.value}>{cat.label}</option>
                            ))}
                          </select>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="text-sm font-semibold text-gray-800 dark:text-white truncate">{item.name}</p>
                            {((item.category || '').toLowerCase() === 'returned stock' || item.name.toLowerCase().includes('[returned]') || item.name.toLowerCase().includes('fifo 1st out')) && (
                              <span
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500 text-white shadow-xs animate-pulse"
                                title="Returned Stock sub-batch with dynamically recalculated shelf life. Priority loading for next outgoing cart!"
                              >
                                <Sparkles className="w-3 h-3 text-white" />
                                FIFO 1st Out
                              </span>
                            )}
                            {isInactive && <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${isDark ? 'bg-slate-700 text-gray-400' : 'bg-gray-200 text-gray-500'}`}>Inactive</span>}
                            {(() => {
                              const comp = getItemStockComposition(currentItem);
                              return (
                                <>
                                  {comp.hasReturns && (
                                    <button
                                      type="button"
                                      onClick={() => setInspectReturnItem({ item: currentItem, comp })}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/60 whitespace-nowrap shrink-0 hover:bg-indigo-100 transition-colors"
                                      title={`Returned from cart shift: ${comp.returnedQty} ${item.unit}${comp.lastCart ? ` from ${comp.lastCart}` : ''}${comp.lastDate ? ` on ${comp.lastDate}` : ''}. Tap to inspect returned shelf life & expiry.`}
                                    >
                                      <RotateCcw className="w-3 h-3 text-indigo-500 shrink-0" />
                                      <span>{comp.returnedQty} {item.unit} ret.</span>
                                    </button>
                                  )}
                                  {comp.hasReturns && comp.freshQty > 0 && (
                                    <span
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60 whitespace-nowrap shrink-0"
                                      title={`Fresh newly made inventory: ${comp.freshQty} ${item.unit} produced/released.`}
                                    >
                                      <Sparkles className="w-3 h-3 text-emerald-500 shrink-0" />
                                      <span>{comp.freshQty} fresh</span>
                                    </span>
                                  )}
                                </>
                              );
                            })()}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <span className={`px-2.5 py-1 rounded-full text-xs font-medium capitalize ${getCategoryColors(item.category, isDark)}`}>{item.category}</span>
                            {(() => {
                              const comp = getItemStockComposition(currentItem);
                              if (!comp.hasReturns) return null;
                              return (
                                <button
                                  type="button"
                                  onClick={() => setInspectReturnItem({ item: currentItem, comp })}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/60 hover:bg-indigo-100 transition-colors"
                                >
                                  <RotateCcw className="w-2.5 h-2.5 text-indigo-500 shrink-0" />
                                  <span>{comp.returnedQty} {item.unit} in Quarantine</span>
                                </button>
                              );
                            })()}
                          </div>
                        </>
                      )}
                      {suggestion && (
                        <p className="text-[11px] font-medium text-amber-600 dark:text-amber-400 mt-1">
                          {suggestion}
                        </p>
                      )}
                    </div>
                    <div><StatusBadge item={currentItem} isDark={isDark} /></div>
                  </div>

                  {/* Date badges — compact row */}
                  {(() => {
                    const comp = getItemStockComposition(currentItem);
                    const showFreshDates = !(comp.hasReturns && comp.freshQty === 0);
                    if (!(item.manufacturingDate || item.expirationDate || item.releasedDate || comp.hasReturns)) return null;
                    return (
                      <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[11px] text-gray-500 dark:text-gray-400">
                        {showFreshDates && item.manufacturingDate && (
                          <span className="flex items-center gap-1">
                            <span className="text-gray-400 dark:text-gray-500 font-medium">Batch</span>
                            <FreshnessBadge mfgDate={item.manufacturingDate} category={item.category} currentStock={item.currentStock} isDark={isDark} />
                          </span>
                        )}
                        {showFreshDates && item.expirationDate && (
                          <>
                            {item.manufacturingDate && <span className="text-gray-300 dark:text-gray-700">·</span>}
                            <span className="flex items-center gap-1">
                              <span className="text-gray-400 dark:text-gray-500 font-medium">Expiry</span>
                              <ExpiryBadge expDate={item.expirationDate} currentStock={item.currentStock} isDark={isDark} />
                            </span>
                          </>
                        )}
                        {item.releasedDate && (
                          <>
                            {showFreshDates && (item.manufacturingDate || item.expirationDate) && <span className="text-gray-300 dark:text-gray-700">·</span>}
                            <span>Rel: {item.releasedDate}</span>
                          </>
                        )}
                        {comp.hasReturns && (
                          <div className="w-full mt-1 flex items-center gap-1.5 flex-wrap">
                            <button
                              type="button"
                              onClick={() => setInspectReturnItem({ item: currentItem, comp })}
                              className="inline-flex items-center gap-1 text-[10px] font-semibold text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/50 px-2 py-0.5 rounded-full border border-indigo-200 dark:border-indigo-800/50"
                            >
                              <RotateCcw className="w-2.5 h-2.5" />
                              <span>
                                Ret: {comp.lastDate || 'Recent'} • {comp.lastCartId ? `Cart #${comp.lastCartId}` : (comp.lastCart || 'Cart')}{comp.lastVendorName ? ` • ${comp.lastVendorName}` : ''}
                              </span>
                            </button>
                            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${comp.returnedBadgeStyle}`}>
                              <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                              <span>Ret. Exp: {comp.returnedExpiryLabel} (FIFO 1st Out)</span>
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  <div className="mt-3 grid grid-cols-2 gap-3 text-xs text-gray-600 dark:text-gray-400">
                    <div>
                      <p className="text-[11px] text-gray-400 dark:text-gray-500">Current</p>
                      {isEditing ? (
                        <input
                          id="inventory-input-4"
                          name="inventory_input_4"
                          type="text"
                          inputMode="numeric"
                          value={editValues.currentStock === undefined || editValues.currentStock === 0 ? "" : editValues.currentStock}
                          placeholder="0"
                          onChange={(e) => setEditValues({ ...editValues, currentStock: Number(e.target.value.replace(/[^0-9]/g, '')) || 0 })}
                          className="mt-1 w-full px-2 py-1.5 rounded-lg border border-orange-300 text-sm focus:outline-none focus:ring-2 focus:ring-orange-400 font-medium"
                        />
                      ) : (
                        <div className="mt-1">
                          <span className={`text-sm font-medium ${isLowStockItem(item) ? "text-red-600" : "text-gray-800 dark:text-white"}`}>{item.currentStock}</span>
                          <div className="mt-1 h-1.5 bg-gray-100 dark:bg-slate-800 rounded-full overflow-hidden">
                            <div className={`h-full rounded-full ${stockBar.color}`} style={{ width: `${stockBar.width}%` }} />
                          </div>
                        </div>
                      )}
                    </div>
                    <div>
                      <p className="text-[11px] text-gray-400 dark:text-gray-500">Reorder</p>
                      {isEditing ? (
                        <input
                          id="inventory-input-5"
                          name="inventory_input_5"
                          type="text"
                          inputMode="numeric"
                          value={editValues.reorderLevel === undefined || editValues.reorderLevel === 0 ? "" : editValues.reorderLevel}
                          placeholder="0"
                          onChange={(e) => setEditValues({ ...editValues, reorderLevel: Number(e.target.value.replace(/[^0-9]/g, '')) || 0 })}
                          className="mt-1 w-full px-2 py-1.5 rounded-lg border border-orange-300 text-sm focus:outline-none focus:ring-2 focus:ring-orange-400 font-medium"
                        />
                      ) : (
                        <p className="mt-1 text-sm text-gray-800 dark:text-white">{item.reorderLevel}</p>
                      )}
                    </div>
                    <div>
                      <p className="text-[11px] text-gray-400 dark:text-gray-500">Beg. Stock</p>
                      <p className="mt-1 text-sm text-gray-800 dark:text-white">{item.beginningStock}</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-gray-400 dark:text-gray-500">Unit Price</p>
                      {isEditing ? (
                        <input
                          id="inventory-input-6"
                          name="inventory_input_6"
                          type="text"
                          inputMode="numeric"
                          value={editValues.price === undefined || editValues.price === 0 ? "" : editValues.price}
                          placeholder="0"
                          onChange={(e) => setEditValues({ ...editValues, price: Number(e.target.value.replace(/[^0-9.]/g, '')) || 0 })}
                          className="mt-1 w-full px-2 py-1.5 rounded-lg border border-orange-300 text-sm focus:outline-none focus:ring-2 focus:ring-orange-400 font-medium"
                        />
                      ) : (
                        <p className="mt-1 text-sm font-medium text-gray-800 dark:text-white">₱{item.price}/{item.unit}</p>
                      )}
                    </div>
                    {isEditing && (
                      <>
                        <div className="col-span-2">
                          <p className="text-[11px] text-gray-400 dark:text-gray-500">Manufacturing Date</p>
                          <input id="inventory-input-7" name="inventory_input_7" type="date" value={(editValues as any).manufacturingDate || ""} max={today} onChange={(e) => setEditValues({ ...editValues, manufacturingDate: e.target.value || null } as any)} className="mt-1 w-full px-2 py-1.5 rounded-lg border border-orange-300 text-sm focus:outline-none focus:ring-2 focus:ring-orange-400" />
                        </div>
                        <div className="col-span-2">
                          <p className="text-[11px] text-gray-400 dark:text-gray-500">Expiration / Best Before</p>
                          <input id="inventory-input-8" name="inventory_input_8" type="date" value={(editValues as any).expirationDate || ""} onChange={(e) => setEditValues({ ...editValues, expirationDate: e.target.value || null } as any)} className="mt-1 w-full px-2 py-1.5 rounded-lg border border-orange-300 text-sm focus:outline-none focus:ring-2 focus:ring-orange-400" />
                        </div>
                        <div className="col-span-2">
                          <p className="text-[11px] text-gray-400 dark:text-gray-500">Released Date</p>
                          <input id="inventory-input-9" name="inventory_input_9" type="date" value={(editValues as any).releasedDate || ""} max={today} onChange={(e) => setEditValues({ ...editValues, releasedDate: e.target.value || null } as any)} className="mt-1 w-full px-2 py-1.5 rounded-lg border border-orange-300 text-sm focus:outline-none focus:ring-2 focus:ring-orange-400" />
                        </div>
                      </>
                    )}
                  </div>

                  <div className="mt-4 space-y-2">
                    {isAdmin ? (
                      isEditing ? (
                        <div className="grid grid-cols-2 gap-2">
                          <button onClick={() => saveEdit(item.id)} className="py-2.5 rounded-xl bg-green-100 text-green-700 hover:bg-green-200 text-xs font-semibold transition-colors">Save</button>
                          <button onClick={() => setEditId(null)} className="py-2.5 rounded-xl bg-gray-100 dark:bg-slate-800 text-gray-600 dark:text-gray-400 hover:bg-gray-200 text-xs font-semibold transition-colors">Cancel</button>
                        </div>
                      ) : (
                        <>
                          {isInactive ? (
                            <button
                              onClick={() => toggleActive(item as InventoryItem)}
                              className={`w-full py-2.5 rounded-xl flex items-center justify-center gap-1.5 text-xs font-semibold transition-colors ${
                                isDark ? "bg-slate-800 text-green-400 hover:bg-slate-700" : "bg-green-50 text-green-700 hover:bg-green-100 border border-green-200"
                              }`}
                            >
                              <Eye className="w-3.5 h-3.5" /> Activate Item
                            </button>
                          ) : (
                            <>
                              {/* Primary Row: Edit, Deactivate, Restock */}
                              <div className="grid grid-cols-3 gap-2">
                                <button
                                  onClick={() => startEdit(item)}
                                  className={`py-2 px-2 rounded-xl text-center text-xs font-semibold transition-colors cursor-pointer ${
                                    isDark ? "bg-slate-800 text-orange-400 hover:bg-slate-700 border border-slate-700" : "bg-orange-50 text-orange-600 hover:bg-orange-100 border border-orange-200/60"
                                  }`}
                                >
                                  Edit
                                </button>
                                <button
                                  onClick={() => toggleActive(item as InventoryItem)}
                                  className={`py-2 px-2 rounded-xl flex items-center justify-center gap-1 text-xs font-semibold transition-colors cursor-pointer ${
                                    isDark ? "bg-slate-800 text-gray-300 hover:bg-slate-700 border border-slate-700" : "bg-gray-100 text-gray-600 hover:bg-gray-200 border border-gray-200"
                                  }`}
                                >
                                  <EyeOff className="w-3.5 h-3.5 shrink-0" />
                                  <span>Deactivate</span>
                                </button>
                                <button
                                  onClick={() => restock(item)}
                                  className={`py-2 px-2 rounded-xl text-center text-xs font-semibold transition-colors cursor-pointer ${
                                    isDark ? "bg-slate-800 text-blue-400 hover:bg-slate-700 border border-slate-700" : "bg-blue-50 text-blue-600 hover:bg-blue-100 border border-blue-200/60"
                                  }`}
                                >
                                  Restock
                                </button>
                              </div>

                              {/* Secondary Row: Full-width Spoilage / Quarantine Action */}
                              {(() => {
                                const comp = getItemStockComposition(item);
                                const isRetExpired = comp.hasReturns && comp.returnedExpiryDays !== null && comp.returnedExpiryDays <= 0;
                                const isFreshExpired = Boolean(item.expirationDate && new Date(item.expirationDate + 'T00:00:00').getTime() <= new Date(today + 'T00:00:00').getTime());
                                const isExpired = isRetExpired || isFreshExpired;

                                return (
                                  <button
                                    onClick={() => handleOpenExpenseModalFromItem(item as InventoryItem)}
                                    className={`w-full py-2 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                                      isExpired
                                        ? "bg-rose-600 hover:bg-rose-700 text-white shadow-xs"
                                        : isDark
                                        ? "bg-slate-800 hover:bg-slate-750 text-amber-300 border border-amber-800/60"
                                        : "bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200"
                                    }`}
                                    title="Segregate / Log Spoilage Expense into Financial Ledger (Audit Trail Safe)"
                                  >
                                    <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                                    <span>{isExpired ? "Write Off Expired Stock (Quarantine)" : "Quarantine / Spoilage Expense"}</span>
                                  </button>
                                );
                              })()}
                            </>
                          )}
                        </>
                      )
                    ) : (
                      <span className="text-xs text-gray-400 dark:text-gray-500 italic">Read only</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Desktop table */}
        <div className={`${mobileView === "table" ? "block" : "hidden"} md:block overflow-x-auto relative`}>
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b border-gray-100 dark:border-slate-800 bg-gray-50/90 dark:bg-slate-950">
                <th className="text-left px-3 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide whitespace-nowrap min-w-[180px]">Item Name</th>
                <th className="text-left px-2.5 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide whitespace-nowrap min-w-[105px]">Category</th>
                <th className="text-center px-2 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide whitespace-nowrap min-w-[65px]">Beg.</th>
                <th className="text-left px-2.5 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide whitespace-nowrap min-w-[85px]">Stock</th>
                <th className="text-center px-2 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide whitespace-nowrap min-w-[65px]">Reorder</th>
                <th className="text-left px-2.5 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide whitespace-nowrap min-w-[75px]">Price</th>
                <th className="text-center px-2.5 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide whitespace-nowrap min-w-[105px]" title="Commissary batch production date or 12-hour cart shift holding status">Batch / Prep</th>
                <th className="text-center px-2.5 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide whitespace-nowrap min-w-[105px]" title="Safe commissary storage shelf life expiration">Shelf Expiry</th>
                <th className="text-center px-2 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide whitespace-nowrap min-w-[80px]">Released</th>
                <th className="text-center px-2.5 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide whitespace-nowrap min-w-[95px]">Status</th>
                <th className="text-right px-3 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide whitespace-nowrap sticky right-0 z-20 bg-gray-50 dark:bg-slate-950 border-l border-gray-200 dark:border-slate-800 shadow-[-6px_0_8px_-3px_rgba(0,0,0,0.06)] dark:shadow-[-6px_0_8px_-3px_rgba(0,0,0,0.3)] min-w-[115px]">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-slate-800/60">
              {filtered.map((item) => {
                const isEditing = editId === item.id;
                const suggestion = getSuggestion(item);
                const currentItem = isEditing ? { ...item, ...editValues } as InventoryItem : item;
                const stockBar = getStockBarMeta(currentItem);
                const isInactive = (item as InventoryItem).isActive === false;
                const returnedMeta = returnedStockMap.get(item.name.trim().toLowerCase());

                return (
                  <tr key={item.id} className={`group hover:bg-gray-50/80 dark:hover:bg-slate-800/60 transition-colors ${isInactive ? 'opacity-50 dark:bg-slate-950' : isLowStockItem(item) ? isDark ? "bg-slate-800/30 dark:bg-slate-800/30" : "bg-red-50/20" : "dark:bg-slate-950"}`}>
                    <td className="px-3 py-2.5 align-middle">
                      <div className="flex items-start gap-2">
                        <div className="w-7 h-7 rounded-lg bg-orange-50 dark:bg-orange-950/50 text-orange-600 dark:text-orange-400 flex items-center justify-center shrink-0 mt-0.5 border border-orange-200/60 dark:border-orange-900/50">
                          <Package className="w-3.5 h-3.5" />
                        </div>
                        <div className="min-w-0">
                          {isEditing ? (
                            <input
                              id="inventory-input-10"
                              name="inventory_input_10"
                              type="text"
                              value={editValues.name ?? item.name}
                              onChange={(e) => setEditValues({ ...editValues, name: e.target.value })}
                              className="px-2 py-1 rounded-lg border border-orange-400 bg-white dark:bg-slate-900 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-orange-400 min-w-[130px]"
                            />
                          ) : (
                            <>
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-xs font-semibold text-gray-900 dark:text-white whitespace-nowrap">{item.name}</span>
                                {((item.category || '').toLowerCase() === 'returned stock' || item.name.toLowerCase().includes('[returned]') || item.name.toLowerCase().includes('fifo 1st out')) && (
                                  <span
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500 text-white shadow-xs animate-pulse"
                                    title="Returned Stock sub-batch with dynamically recalculated shelf life. Priority loading for next outgoing cart!"
                                  >
                                    <Sparkles className="w-2.5 h-2.5 text-white" />
                                    FIFO 1st Out
                                  </span>
                                )}
                                {isInactive && <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${isDark ? 'bg-slate-700 text-gray-400' : 'bg-gray-200 text-gray-500'}`}>Inactive</span>}
                                {(() => {
                                  const comp = getItemStockComposition(currentItem);
                                  return (
                                    <>
                                      {comp.hasReturns && (
                                        <button
                                          type="button"
                                          onClick={() => setInspectReturnItem({ item: currentItem, comp })}
                                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/60 whitespace-nowrap shrink-0 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 transition-colors cursor-pointer"
                                          title={`Returned from cart shift: ${comp.returnedQty} ${item.unit}${comp.lastCart ? ` from ${comp.lastCart}` : ''}${comp.lastDate ? ` on ${comp.lastDate}` : ''}. Click to inspect returned shelf life & expiry.`}
                                        >
                                          <RotateCcw className="w-2.5 h-2.5 text-indigo-500 shrink-0" />
                                          <span>{comp.returnedQty} {item.unit} ret.</span>
                                        </button>
                                      )}
                                      {comp.hasReturns && comp.freshQty > 0 && (
                                        <span
                                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60 whitespace-nowrap shrink-0"
                                          title={`Fresh newly made inventory: ${comp.freshQty} ${item.unit} kitchen production.`}
                                        >
                                          <Sparkles className="w-2.5 h-2.5 text-emerald-500 shrink-0" />
                                          <span>{comp.freshQty} fresh</span>
                                        </span>
                                      )}
                                    </>
                                  );
                                })()}
                              </div>
                              {suggestion && (
                                <p className="text-[10px] font-medium text-amber-600 dark:text-amber-400 mt-0.5 whitespace-nowrap">
                                  {suggestion}
                                </p>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-2.5 py-2.5 align-middle whitespace-nowrap">
                      {isEditing ? (
                        <select
                          id="inventory-select-11"
                          name="inventory_select_11"
                          value={editValues.category ?? item.category}
                          onChange={(e) => setEditValues({ ...editValues, category: e.target.value })}
                          className="text-xs px-2 py-1 rounded-lg border border-orange-300 bg-white dark:bg-slate-900"
                        >
                          {INVENTORY_CATEGORIES.map((cat) => (
                            <option key={cat.value} value={cat.value}>{cat.label}</option>
                          ))}
                        </select>
                      ) : (
                        <div className="inline-flex items-center gap-1 whitespace-nowrap">
                          <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium capitalize ${getCategoryColors(item.category, isDark)}`}>{item.category}</span>
                          {item.category === "siomai" && (
                            <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-orange-100 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300 border border-orange-200 dark:border-orange-900/50">
                              3-for-₱20
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="px-2 py-2.5 align-middle text-xs text-gray-600 dark:text-gray-400 font-mono text-center">{item.beginningStock}</td>
                    <td className="px-2.5 py-2.5 align-middle">
                      {isEditing ? (
                        <input
                          id="inventory-input-12"
                          name="inventory_input_12"
                          type="text"
                          inputMode="numeric"
                          value={editValues.currentStock === undefined || editValues.currentStock === 0 ? "" : editValues.currentStock}
                          placeholder="0"
                          onChange={(e) => setEditValues({ ...editValues, currentStock: Number(e.target.value.replace(/[^0-9]/g, '')) || 0 })}
                          className="w-16 px-1.5 py-1 rounded-lg border border-orange-300 text-xs focus:outline-none focus:ring-2 focus:ring-orange-400 font-medium"
                        />
                      ) : (
                        <div className="flex flex-col items-start min-w-[65px]">
                          <span className={`text-xs font-semibold font-mono ${isLowStockItem(item) ? "text-red-600 dark:text-red-400" : "text-gray-800 dark:text-white"}`}>{item.currentStock}</span>
                          <div className="mt-1 w-12 h-1.5 bg-gray-100 dark:bg-slate-800 rounded-full overflow-hidden">
                            <div className={`h-full rounded-full ${stockBar.color}`} style={{ width: `${stockBar.width}%` }} />
                          </div>
                          {(() => {
                            const comp = getItemStockComposition(currentItem);
                            if (!comp.hasReturns || comp.freshQty <= 0) return null;
                            return (
                              <span className="text-[9px] text-gray-400 dark:text-gray-500 font-mono tracking-tight mt-0.5 whitespace-nowrap" title={`${comp.returnedQty} returned from cart + ${comp.freshQty} fresh kitchen stock`}>
                                {comp.returnedQty}r · {comp.freshQty}f
                              </span>
                            );
                          })()}
                        </div>
                      )}
                    </td>
                    <td className="px-2 py-2.5 align-middle text-center">
                      {isEditing ? (
                        <input
                          id="inventory-input-13"
                          name="inventory_input_13"
                          type="text"
                          inputMode="numeric"
                          value={editValues.reorderLevel === undefined || editValues.reorderLevel === 0 ? "" : editValues.reorderLevel}
                          placeholder="0"
                          onChange={(e) => setEditValues({ ...editValues, reorderLevel: Number(e.target.value.replace(/[^0-9]/g, '')) || 0 })}
                          className="w-14 px-1.5 py-1 rounded-lg border border-orange-300 text-xs focus:outline-none focus:ring-2 focus:ring-orange-400 font-medium text-center"
                        />
                      ) : (
                        <span className="text-xs text-gray-600 dark:text-gray-400 font-mono">{item.reorderLevel}</span>
                      )}
                    </td>
                    <td className="px-2.5 py-2.5 align-middle whitespace-nowrap">
                      {isEditing ? (
                        <input
                          id="inventory-input-14"
                          name="inventory_input_14"
                          type="text"
                          inputMode="numeric"
                          value={editValues.price === undefined || editValues.price === 0 ? "" : editValues.price}
                          placeholder="0"
                          onChange={(e) => setEditValues({ ...editValues, price: Number(e.target.value.replace(/[^0-9.]/g, '')) || 0 })}
                          className="w-16 px-1.5 py-1 rounded-lg border border-orange-300 text-xs focus:outline-none focus:ring-2 focus:ring-orange-400 font-medium"
                        />
                      ) : (
                        <span className="text-xs text-gray-700 dark:text-gray-300 font-medium">₱{item.price}/{item.unit}</span>
                      )}
                    </td>
                    <td className="px-2.5 py-2.5 align-middle whitespace-nowrap">
                      {isEditing ? (
                        <input id="inventory-input-15" name="inventory_input_15" type="date" value={(editValues as any).manufacturingDate || ""} max={today} onChange={(e) => setEditValues({ ...editValues, manufacturingDate: e.target.value || null } as any)} className="w-32 px-1.5 py-1 rounded-lg border border-orange-300 text-xs focus:outline-none focus:ring-2 focus:ring-orange-400" />
                      ) : (
                        (() => {
                          const comp = getItemStockComposition(currentItem);
                          const showFreshDates = !(comp.hasReturns && comp.freshQty === 0);
                          return (
                            <div className="flex flex-col items-center min-w-[100px]">
                              {showFreshDates && (
                                <>
                                  {item.manufacturingDate ? (
                                    <FreshnessBadge mfgDate={item.manufacturingDate} category={item.category} currentStock={item.currentStock} isDark={isDark} />
                                  ) : (
                                    <span className={`text-xs ${isDark ? 'text-gray-600' : 'text-gray-300'}`}>—</span>
                                  )}
                                  {item.manufacturingDate && <p className="text-[10px] text-gray-400 dark:text-gray-500 mt-0.5 w-full text-center font-mono tracking-tight">{item.manufacturingDate}</p>}
                                </>
                              )}
                              {comp.hasReturns && (
                                <button
                                  type="button"
                                  onClick={() => setInspectReturnItem({ item: currentItem, comp })}
                                  className={`${showFreshDates ? 'mt-1' : ''} inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-medium bg-indigo-50/80 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200/70 dark:border-indigo-800/50 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 transition-colors cursor-pointer`}
                                  title={`Returned on ${comp.lastDate || 'Recent'} from ${comp.lastCart || 'Cart'}. Click to inspect return details.`}
                                >
                                  <RotateCcw className="w-2.5 h-2.5 text-indigo-500 shrink-0" />
                                  <span className="truncate max-w-[110px]">Ret: {comp.lastDate ? comp.lastDate.slice(5) : 'Cart'}</span>
                                </button>
                              )}
                            </div>
                          );
                        })()
                      )}
                    </td>
                    <td className="px-2.5 py-2.5 align-middle whitespace-nowrap">
                      {isEditing ? (
                        <input id="inventory-input-16" name="inventory_input_16" type="date" value={(editValues as any).expirationDate || ""} onChange={(e) => setEditValues({ ...editValues, expirationDate: e.target.value || null } as any)} className="w-32 px-1.5 py-1 rounded-lg border border-orange-300 text-xs focus:outline-none focus:ring-2 focus:ring-orange-400" />
                      ) : (
                        (() => {
                          const comp = getItemStockComposition(currentItem);
                          const showFreshDates = !(comp.hasReturns && comp.freshQty === 0);
                          return (
                            <div className="flex flex-col items-center min-w-[100px]">
                              {showFreshDates && (
                                <>
                                  {item.expirationDate ? (
                                    <ExpiryBadge expDate={item.expirationDate} currentStock={item.currentStock} isDark={isDark} />
                                  ) : (
                                    <span className={`text-xs ${isDark ? 'text-gray-600' : 'text-gray-300'}`}>—</span>
                                  )}
                                  {item.expirationDate && <p className="text-[10px] text-gray-400 dark:text-gray-500 mt-0.5 w-full text-center font-mono tracking-tight">{item.expirationDate}</p>}
                                </>
                              )}
                              {comp.hasReturns && (
                                <button
                                  type="button"
                                  onClick={() => setInspectReturnItem({ item: currentItem, comp })}
                                  className={`${showFreshDates ? 'mt-1' : ''} inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-bold ${comp.returnedBadgeStyle} hover:opacity-90 transition-opacity cursor-pointer`}
                                  title={`Returned Stock Expiry: ${comp.returnedExpiryDate || 'N/A'} (${comp.returnedExpiryLabel}). 48h safe holding limit post-shift.`}
                                >
                                  <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                                  <span>Ret: {comp.returnedExpiryLabel || '48h limit'}</span>
                                </button>
                              )}
                            </div>
                          );
                        })()
                      )}
                    </td>
                    <td className="px-2 py-2.5 align-middle text-center whitespace-nowrap">
                      {isEditing ? (
                        <input id="inventory-input-17" name="inventory_input_17" type="date" value={(editValues as any).releasedDate || ""} max={today} onChange={(e) => setEditValues({ ...editValues, releasedDate: e.target.value || null } as any)} className="w-32 px-1.5 py-1 rounded-lg border border-orange-300 text-xs focus:outline-none focus:ring-2 focus:ring-orange-400" />
                      ) : (
                        <span className={`text-[11px] font-mono ${item.releasedDate ? 'text-gray-600 dark:text-gray-400' : isDark ? 'text-gray-600' : 'text-gray-400'}`}>{item.releasedDate || '—'}</span>
                      )}
                    </td>
                    <td className="px-2.5 py-2.5 align-middle text-center whitespace-nowrap">
                      <div className="flex flex-col items-center gap-1">
                        <StatusBadge item={currentItem} isDark={isDark} />
                        {(() => {
                          const comp = getItemStockComposition(currentItem);
                          if (!comp.hasReturns) return null;
                          return (
                            <button
                              type="button"
                              onClick={() => setInspectReturnItem({ item: currentItem, comp })}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-300/80 dark:border-amber-700/60 shadow-xs hover:bg-amber-200 dark:hover:bg-amber-900/60 transition-colors cursor-pointer"
                              title="Returned inventory has priority for next cart dispatch under FIFO safety guidelines."
                            >
                              <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                              <span>FIFO 1st Out ({comp.returnedQty})</span>
                            </button>
                          );
                        })()}
                      </div>
                    </td>
                    <td className={`px-3 py-2.5 align-middle text-right whitespace-nowrap sticky right-0 z-10 border-l border-gray-200/80 dark:border-slate-800 shadow-[-6px_0_8px_-3px_rgba(0,0,0,0.06)] dark:shadow-[-6px_0_8px_-3px_rgba(0,0,0,0.3)] transition-colors ${
                      isInactive
                        ? (isDark ? "bg-slate-950" : "bg-gray-50")
                        : isLowStockItem(item)
                        ? (isDark ? "bg-slate-900 group-hover:bg-slate-800" : "bg-red-50/60 group-hover:bg-red-50")
                        : (isDark ? "bg-slate-900 group-hover:bg-slate-800" : "bg-white group-hover:bg-gray-50")
                    }`}>
                      <div className="flex items-center justify-end gap-1">
                        {isAdmin ? (
                          isEditing ? (
                            <>
                              <button onClick={() => saveEdit(item.id)} className={`p-1.5 rounded-lg ${isDark ? "bg-slate-700 text-green-400 hover:bg-slate-600" : "bg-green-100 text-green-600 hover:bg-green-200"} transition-colors`} title="Save"><Check className="w-3.5 h-3.5" /></button>
                              <button onClick={() => setEditId(null)} className={`p-1.5 rounded-lg ${isDark ? "bg-slate-700 text-gray-300 hover:bg-slate-600" : "bg-gray-100 text-gray-600 hover:bg-gray-200"} transition-colors`} title="Cancel"><X className="w-3.5 h-3.5" /></button>
                            </>
                          ) : (
                            <>
                              {!isInactive && (
                                <>
                                  <button onClick={() => startEdit(item)} className={`p-1.5 rounded-lg ${isDark ? "bg-slate-700 text-orange-400 hover:bg-slate-600" : "bg-orange-50 text-orange-500 hover:bg-orange-100"} transition-colors`} title="Edit Item"><Edit2 className="w-3.5 h-3.5" /></button>
                                  <button onClick={() => restock(item)} className={`p-1.5 rounded-lg ${isDark ? "bg-slate-700 text-blue-400 hover:bg-slate-600" : "bg-blue-50 text-blue-500 hover:bg-blue-100"} transition-colors`} title="Restock / Add Fresh Batch"><RefreshCw className="w-3.5 h-3.5" /></button>
                                  <button
                                    onClick={() => handleOpenExpenseModalFromItem(item as InventoryItem)}
                                    className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                                      (item.expirationDate && new Date(item.expirationDate + 'T00:00:00').getTime() <= new Date(today + 'T00:00:00').getTime()) ||
                                      (getItemStockComposition(item).hasReturns && getItemStockComposition(item).returnedExpiryDays !== null && getItemStockComposition(item).returnedExpiryDays! <= 0)
                                        ? "bg-rose-100 text-rose-700 hover:bg-rose-200 dark:bg-rose-950 dark:text-rose-300 dark:hover:bg-rose-900 border border-rose-300 dark:border-rose-800"
                                        : isDark ? "bg-slate-700 text-amber-400 hover:bg-slate-600" : "bg-amber-50 text-amber-600 hover:bg-amber-100 border border-amber-200"
                                    }`}
                                    title="Segregate / Log Spoilage Expense into Financial Ledger (Preserves Master Item Without Deletion)"
                                  >
                                    <ShieldAlert className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                              <button
                                onClick={() => toggleActive(item as InventoryItem)}
                                className={`p-1.5 rounded-lg transition-colors ${isInactive ? isDark ? "bg-slate-700 text-green-400 hover:bg-slate-600" : "bg-green-50 text-green-500 hover:bg-green-100" : isDark ? "bg-slate-700 text-gray-400 hover:bg-slate-600" : "bg-gray-100 text-gray-500 hover:bg-gray-200"}`}
                                title={isInactive ? "Activate Item (Show to Vendors)" : "Deactivate Item (Hide from Vendors)"}
                              >
                                {isInactive ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                              </button>
                            </>
                          )
                        ) : (
                          <span className="text-xs text-gray-300 italic">Read only</span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="px-4 py-3 border-t border-gray-100 dark:border-slate-800 bg-gray-50 dark:bg-slate-950 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <p className="text-xs text-gray-400 dark:text-gray-500">Showing {filtered.length} of {displayInventory.length} items</p>
          {!isVendor && lowStockItems.length > 0 && (
            <span className="text-xs text-red-500 font-medium flex items-center gap-1">
              <AlertTriangle className="w-3 h-3" />
              {lowStockItems.length} items need restocking
            </span>
          )}
        </div>
      </div>
        </>
      ) : (
        /* Quarantine & Spoilage Segregation Table View */
        <div className="space-y-4">
          {/* Header Bar: Minimalist with Eye Function Toggle */}
          <div className="bg-white dark:bg-slate-900 rounded-xl p-3 sm:p-4 border border-gray-200 dark:border-slate-800 shadow-xs min-w-0">
            <div className="flex items-center justify-between flex-wrap sm:flex-nowrap gap-3">
              <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
                <div className="w-8 h-8 rounded-lg bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="font-bold text-sm sm:text-base text-gray-900 dark:text-white leading-tight">
                    Quarantine &amp; Spoilage
                  </h3>
                  <p className="text-xs text-muted-foreground mt-0.5 break-words">
                    Review expiring batches and cart returns to log expense write-offs.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowQuarantineInfo(!showQuarantineInfo)}
                className={`px-3 py-1.5 rounded-xl text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer border shrink-0 ${
                  showQuarantineInfo
                    ? "bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800"
                    : "bg-gray-50 dark:bg-slate-800 text-gray-600 dark:text-gray-400 border-gray-200 dark:border-slate-700 hover:bg-gray-100 dark:hover:bg-slate-700"
                }`}
                title={showQuarantineInfo ? "Hide policy details" : "View holding policy & expense logging details"}
              >
                {showQuarantineInfo ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                <span>{showQuarantineInfo ? "Hide Details" : "View Details"}</span>
              </button>
            </div>

            {/* Collapsible Policy Info Details (Revealed only via the Eye function) */}
            {showQuarantineInfo && (
              <div className="mt-3 pt-3 border-t border-gray-100 dark:border-slate-800 text-xs text-gray-600 dark:text-gray-300">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[11px]">
                  <div className="p-2.5 rounded-lg bg-amber-50/60 dark:bg-amber-950/30 border border-amber-200/60 dark:border-amber-900/40">
                    <p className="font-semibold text-amber-900 dark:text-amber-200">Pre-Expiry Staging</p>
                    <p className="text-amber-800/80 dark:text-amber-300/80 mt-0.5">Batches within 7 days of expiration are automatically staged here.</p>
                  </div>
                  <div className="p-2.5 rounded-lg bg-indigo-50/60 dark:bg-indigo-950/30 border border-indigo-200/60 dark:border-indigo-900/40">
                    <p className="font-semibold text-indigo-900 dark:text-indigo-200">Cart Return Policy</p>
                    <p className="text-indigo-800/80 dark:text-indigo-300/80 mt-0.5">Unsold food returned from dispatches is held under the 48-hour safety limit.</p>
                  </div>
                  <div className="p-2.5 rounded-lg bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200/60 dark:border-emerald-900/40">
                    <p className="font-semibold text-emerald-900 dark:text-emerald-200">Expense Ledger Write-Off</p>
                    <p className="text-emerald-800/80 dark:text-emerald-300/80 mt-0.5">Directly logs losses to Expenses under <em>Damaged / Expired Goods</em>.</p>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Quarantine Summary Stats */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-4">
            <div className="p-3 sm:p-4 rounded-xl bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 shadow-xs min-w-0 overflow-hidden">
              <p className="text-xs text-gray-500 dark:text-gray-400 font-medium truncate">Batches in Quarantine</p>
              <p className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white mt-1 truncate">{quarantineItems.length}</p>
              <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-0.5 truncate">{totalQuarantinePieces} total pieces at risk</p>
            </div>
            <div className="p-3 sm:p-4 rounded-xl bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 shadow-xs min-w-0 overflow-hidden">
              <p className="text-xs text-gray-500 dark:text-gray-400 font-medium truncate">Total Potential Loss</p>
              <p className="text-xl sm:text-2xl font-bold text-rose-600 dark:text-rose-400 mt-1 truncate">₱{totalPotentialLoss.toLocaleString()}</p>
              <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-0.5 truncate">At retail unit valuation</p>
            </div>
            <div className="p-3 sm:p-4 rounded-xl bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 shadow-xs min-w-0 overflow-hidden">
              <p className="text-xs text-gray-500 dark:text-gray-400 font-medium truncate">Pending Owner Action</p>
              <p className="text-xl sm:text-2xl font-bold text-amber-600 dark:text-amber-400 mt-1 truncate">{unloggedQuarantineCount}</p>
              <p className="text-[11px] text-amber-700 dark:text-amber-400 mt-0.5 font-medium truncate">Unlogged batches</p>
            </div>
            <div className="p-3 sm:p-4 rounded-xl bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 shadow-xs min-w-0 overflow-hidden">
              <p className="text-xs text-gray-500 dark:text-gray-400 font-medium truncate">Logged to Expenses</p>
              <p className="text-xl sm:text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-1 truncate">₱{totalLoggedAmount.toLocaleString()}</p>
              <p className="text-[11px] text-emerald-700 dark:text-emerald-400 mt-0.5 font-medium truncate">{quarantineItems.filter(q => q.isLogged).length} recorded in ledger</p>
            </div>
          </div>

          {/* Quarantine Filters & Search */}
          <div className="bg-white dark:bg-slate-900 rounded-xl p-4 border border-gray-200 dark:border-slate-800 space-y-3">
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 dark:text-gray-500" />
                <input
                  id="inventory-input-18"
                  name="inventory_input_18"
                  type="text"
                  placeholder="Search quarantined products or batch details..."
                  value={quarantineSearch}
                  onChange={(e) => setQuarantineSearch(e.target.value)}
                  className="w-full pl-9 pr-4 py-2 rounded-xl border border-gray-200 dark:border-slate-800 bg-gray-50 dark:bg-slate-950 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { id: "all" as const, label: `All (${quarantineItems.length})` },
                  { id: "unlogged" as const, label: `Pending Action (${unloggedQuarantineCount})` },
                  { id: "expired" as const, label: `Expired / Overdue (${quarantineItems.filter(q => q.status === "expired").length})` },
                  { id: "returns" as const, label: `Cart Returns (${quarantineItems.filter(q => q.sourceType === "cart_return").length})` },
                  { id: "commissary" as const, label: `Commissary Shelf-Life (${quarantineItems.filter(q => q.sourceType === "commissary_expiry").length})` },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setQuarantineFilter(f.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                      quarantineFilter === f.id
                        ? "bg-amber-600 text-white shadow-xs"
                        : "bg-gray-100 dark:bg-slate-800 text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-slate-700"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Quarantine Items Table / Cards */}
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-gray-200 dark:border-slate-800 overflow-hidden shadow-xs">
            {filteredQuarantineItems.length === 0 ? (
              <div className="p-8 sm:p-12 text-center space-y-3">
                <div className="w-12 h-12 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto">
                  <CheckCircle2 className="w-6 h-6" />
                </div>
                <h4 className="text-base font-bold text-gray-800 dark:text-white">
                  {quarantineSearch || quarantineFilter !== "all"
                    ? "No quarantined items match your active filters."
                    : "Quarantine Staging Area is Clear!"}
                </h4>
                <p className="text-xs text-gray-400 dark:text-gray-500 max-w-md mx-auto">
                  {quarantineSearch || quarantineFilter !== "all"
                    ? "Try adjusting your search query or switching to 'All' filter."
                    : "All active commissary stock and cart returns are currently fresh and within their safe holding limits."}
                </p>
                <button
                  type="button"
                  onClick={() => setInventoryViewMode("main")}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  <Package className="w-3.5 h-3.5" />
                  <span>Return to Active Inventory</span>
                </button>
              </div>
            ) : (
              <>
                {/* Mobile Cards View */}
                <div className="md:hidden p-3 sm:p-4 space-y-3">
                  {filteredQuarantineItems.map((q) => (
                    <div
                      key={q.id}
                      className={`p-3.5 sm:p-4 rounded-xl border min-w-0 ${
                        q.isLogged
                          ? "bg-emerald-50/40 dark:bg-emerald-950/20 border-emerald-200/80 dark:border-emerald-800/50"
                          : q.status === "expired"
                          ? "bg-rose-50/40 dark:bg-rose-950/20 border-rose-200/80 dark:border-rose-800/50"
                          : "bg-amber-50/30 dark:bg-amber-950/10 border-amber-200/70 dark:border-amber-800/40"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2 min-w-0">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <p className="font-bold text-sm text-gray-900 dark:text-white truncate">{q.name}</p>
                            <span className="text-[10px] px-2 py-0.5 rounded-md bg-gray-100 dark:bg-slate-800 text-gray-600 dark:text-gray-300 font-medium shrink-0">
                              {q.category}
                            </span>
                          </div>
                          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 flex items-center gap-1 min-w-0">
                            {q.sourceType === "cart_return" ? <RotateCcw className="w-3 h-3 text-indigo-500 shrink-0" /> : <Calendar className="w-3 h-3 text-amber-500 shrink-0" />}
                            <span className="truncate">{q.sourceLabel} — {q.sourceDetails}</span>
                          </p>
                        </div>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${q.badgeStyle}`}>
                          {q.statusLabel}
                        </span>
                      </div>

                      <div className="grid grid-cols-3 gap-1.5 sm:gap-2 mt-3 pt-3 border-t border-gray-100 dark:border-slate-800 text-center">
                        <div className="bg-white dark:bg-slate-800 p-2 rounded-lg border border-gray-100 dark:border-slate-700 min-w-0 overflow-hidden">
                          <p className="text-[10px] text-gray-400 truncate">At Risk</p>
                          <p className="text-xs font-bold text-rose-600 dark:text-rose-400 font-mono mt-0.5 truncate">{q.quantityAtRisk} {q.unit}</p>
                        </div>
                        <div className="bg-white dark:bg-slate-800 p-2 rounded-lg border border-gray-100 dark:border-slate-700 min-w-0 overflow-hidden">
                          <p className="text-[10px] text-gray-400 truncate">Unit Price</p>
                          <p className="text-xs font-bold text-gray-800 dark:text-gray-200 font-mono mt-0.5 truncate">₱{q.price}</p>
                        </div>
                        <div className="bg-white dark:bg-slate-800 p-2 rounded-lg border border-gray-100 dark:border-slate-700 min-w-0 overflow-hidden">
                          <p className="text-[10px] text-gray-400 truncate">Loss</p>
                          <p className="text-xs font-bold text-rose-600 dark:text-rose-400 font-mono mt-0.5 truncate">₱{q.potentialLoss.toLocaleString()}</p>
                        </div>
                      </div>

                      <div className="mt-3 pt-2.5 border-t border-gray-100 dark:border-slate-800 flex items-center justify-between gap-2 flex-wrap">
                        {q.isLogged ? (
                          <div className="flex-1 flex items-center justify-between gap-2 flex-wrap">
                            <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Logged: ₱{q.loggedData?.amount.toLocaleString()} ({q.loggedData?.date})</span>
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => navigate('/expenses')}
                                className="text-[11px] font-medium text-emerald-600 hover:underline flex items-center gap-0.5 cursor-pointer"
                              >
                                <span>Expenses</span>
                                <ExternalLink className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => openExpenseModal(q)}
                                className="px-2 py-1 rounded-lg text-[10px] font-semibold bg-gray-100 dark:bg-slate-800 text-gray-700 dark:text-gray-300 hover:bg-gray-200 cursor-pointer"
                              >
                                Re-log
                              </button>
                            </div>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openExpenseModal(q)}
                            className="w-full py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold transition-colors flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
                          >
                            <DollarSign className="w-3.5 h-3.5" />
                            <span>Log to Expenses (₱{q.potentialLoss.toLocaleString()})</span>
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Desktop Table View */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full border-collapse">
                    <thead>
                      <tr className="border-b border-gray-100 dark:border-slate-800 bg-gray-50/90 dark:bg-slate-950 text-gray-500 dark:text-gray-400 text-xs uppercase tracking-wide">
                        <th className="text-left px-4 py-3 font-semibold min-w-[180px]">Product</th>
                        <th className="text-left px-3 py-3 font-semibold min-w-[180px]">Batch Source</th>
                        <th className="text-center px-3 py-3 font-semibold min-w-[110px]">Pieces at Risk</th>
                        <th className="text-center px-3 py-3 font-semibold min-w-[130px]">Expiry Status</th>
                        <th className="text-right px-3 py-3 font-semibold min-w-[110px]">Estimated Loss</th>
                        <th className="text-center px-4 py-3 font-semibold min-w-[170px]">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 dark:divide-slate-800 text-xs">
                      {filteredQuarantineItems.map((q) => (
                        <tr
                          key={q.id}
                          className={`transition-colors ${
                            q.isLogged
                              ? "bg-emerald-50/30 dark:bg-emerald-950/10 hover:bg-emerald-50/50"
                              : q.status === "expired"
                              ? "bg-rose-50/30 dark:bg-rose-950/10 hover:bg-rose-50/50"
                              : "hover:bg-gray-50/80 dark:hover:bg-slate-800/50"
                          }`}
                        >
                          <td className="px-4 py-3 align-middle">
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-gray-900 dark:text-white text-sm">{q.name}</span>
                              <span className="text-[10px] px-2 py-0.5 rounded-md bg-gray-100 dark:bg-slate-800 text-gray-600 dark:text-gray-300 font-medium">
                                {q.category}
                              </span>
                            </div>
                            <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-0.5">
                              Master Catalog Stock: {q.item.currentStock} {q.unit}
                            </p>
                          </td>
                          <td className="px-3 py-3 align-middle">
                            <div className="flex items-start gap-1.5">
                              {q.sourceType === "cart_return" ? (
                                <RotateCcw className="w-3.5 h-3.5 text-indigo-500 shrink-0 mt-0.5" />
                              ) : (
                                <Calendar className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                              )}
                              <div>
                                <span className="font-semibold text-gray-800 dark:text-gray-200 block">{q.sourceLabel}</span>
                                <span className="text-[11px] text-gray-500 dark:text-gray-400">{q.sourceDetails}</span>
                              </div>
                            </div>
                          </td>
                          <td className="px-3 py-3 align-middle text-center whitespace-nowrap">
                            <span className="text-sm font-bold text-rose-600 dark:text-rose-400 font-mono">
                              {q.quantityAtRisk} {q.unit}
                            </span>
                          </td>
                          <td className="px-3 py-3 align-middle text-center whitespace-nowrap">
                            <div className="flex flex-col items-center gap-1">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${q.badgeStyle}`}>
                                {q.statusLabel}
                              </span>
                              <span className="text-[10px] text-gray-400 dark:text-gray-500 font-mono">
                                Expiry: {q.expiryDate}
                              </span>
                            </div>
                          </td>
                          <td className="px-3 py-3 align-middle text-right whitespace-nowrap">
                            <span className="text-sm font-bold text-rose-600 dark:text-rose-400 font-mono">
                              ₱{q.potentialLoss.toLocaleString()}
                            </span>
                            <span className="text-[10px] text-gray-400 dark:text-gray-500 block font-mono">
                              (₱{q.price} / {q.unit})
                            </span>
                          </td>
                          <td className="px-4 py-3 align-middle text-center whitespace-nowrap">
                            {q.isLogged ? (
                              <div className="flex items-center justify-center gap-2">
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800">
                                  <CheckCircle2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                                  <span>Logged: ₱{q.loggedData?.amount.toLocaleString()}</span>
                                </span>
                                <button
                                  type="button"
                                  onClick={() => navigate('/expenses')}
                                  className="p-1 rounded-lg hover:bg-gray-100 dark:hover:bg-slate-800 text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 cursor-pointer"
                                  title="View in Expenses"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openExpenseModal(q)}
                                  className="text-[11px] text-gray-500 dark:text-gray-400 hover:underline cursor-pointer"
                                  title="Re-log or adjust recorded loss"
                                >
                                  Adjust
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => openExpenseModal(q)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs shadow-xs transition-colors cursor-pointer"
                              >
                                <DollarSign className="w-3.5 h-3.5" />
                                <span>Log to Expenses</span>
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="px-4 py-3 border-t border-gray-100 dark:border-slate-800 bg-gray-50 dark:bg-slate-950 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-gray-500 dark:text-gray-400">
                  <p>Showing {filteredQuarantineItems.length} of {quarantineItems.length} quarantined batches</p>
                  <p className="text-[11px] text-muted-foreground font-medium">
                    Batches remain safely tracked in history without deleting catalog items.
                  </p>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Add Item Modal */}
      {showAddModal && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-slate-900 rounded-xl p-6 w-full max-w-md border border-gray-200 dark:border-slate-800 shadow-lg max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-gray-900 dark:text-white">Add New Item</h3>
              <button onClick={() => setShowAddModal(false)} className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"><X className="w-4 h-4" /></button>
            </div>

            {addError && (
              <div className="mb-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 text-red-800 dark:text-red-200 text-xs flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 flex-shrink-0 text-red-500 mt-0.5" />
                <div className="flex-1">
                  <p className="font-bold text-[13px]">Item Already Existing</p>
                  <p className="font-normal mt-0.5">{addError}</p>
                </div>
              </div>
            )}

            <div className="space-y-3">
              {[
                { label: "Item Name", key: "name", type: "text", placeholder: "e.g. Pork Siomai" },
                { label: "Unit", key: "unit", type: "text", placeholder: "e.g. pcs, packs" },
                { label: "Beginning Stock", key: "beginningStock", type: "numeric", placeholder: "e.g. 200" },
                { label: "Current Stock", key: "currentStock", type: "numeric", placeholder: "e.g. 180" },
                { label: "Reorder Level", key: "reorderLevel", type: "numeric", placeholder: "e.g. 20" },
                { label: "Unit Price (₱)", key: "price", type: "numeric", placeholder: "e.g. 8" },
              ].map((field) => {
                const isNameField = field.key === "name";
                const isDuplicate = isNameField && !!newItem.name && inventory.some(i => i.name.trim().toLowerCase() === String(newItem.name).trim().toLowerCase());

                return (
                  <div key={field.key}>
                    <label htmlFor="inventory-input-19" className="text-xs font-semibold text-gray-700 dark:text-gray-300 block mb-1">{field.label}</label>
                    <input
                      id="inventory-input-19"
                      name="inventory_input_19"
                      type="text"
                      inputMode={field.type === "numeric" ? "numeric" : undefined}
                      placeholder={field.placeholder}
                      value={newItem[field.key] ?? ""}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (isNameField && addError) setAddError(null);
                        if (field.type === "numeric") {
                          const clean = field.key === "price" ? val.replace(/[^0-9.]/g, '') : val.replace(/[^0-9]/g, '');
                          setNewItem({ ...newItem, [field.key]: clean });
                        } else {
                          setNewItem({ ...newItem, [field.key]: val });
                        }
                      }}
                      className={`w-full px-3 py-2 rounded-lg border text-sm focus:outline-none focus:ring-2 bg-white dark:bg-slate-800 text-gray-900 dark:text-white transition-colors ${
                        isDuplicate 
                          ? "border-amber-400 bg-amber-50/50 dark:bg-amber-950/20 text-amber-900 dark:text-amber-200 focus:ring-amber-400" 
                          : "border-gray-200 dark:border-slate-700 focus:ring-orange-500"
                      }`}
                    />
                    {isDuplicate && (
                      <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1 font-medium flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3" />
                        Notice: An item with this name already exists in the catalog.
                      </p>
                    )}
                  </div>
                );
              })}

              <div>
                <label htmlFor="inventory-select-20" className="text-xs font-semibold text-gray-700 dark:text-gray-300 block mb-1">Category</label>
                <select
                  id="inventory-select-20"
                  name="inventory_select_20"
                  value={newItem.category || "siomai"}
                  onChange={(e) => setNewItem({ ...newItem, category: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500"
                >
                  {INVENTORY_CATEGORIES.map((cat) => (
                    <option key={cat.value} value={cat.value}>
                      {cat.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Promo Rule Applicability (TC-0050) */}
              <div className={`p-3 rounded-lg border ${newItem.category === "siomai" ? "bg-orange-50 dark:bg-orange-950/30 border-orange-200 dark:border-orange-900/50" : "bg-gray-50 dark:bg-slate-900 border-gray-200 dark:border-slate-800"}`}>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      id="promoEligibleCheckbox"
                      checked={newItem.category === "siomai"}
                      readOnly
                      disabled
                      className="w-4 h-4 text-orange-600 rounded border-gray-300 focus:ring-orange-500 cursor-not-allowed"
                    />
                    <label htmlFor="promoEligibleCheckbox" className="text-xs font-semibold text-gray-900 dark:text-white">
                      3-for-₱20 Bundle Promo
                    </label>
                  </div>
                  <span className={`text-[11px] px-2 py-0.5 rounded font-semibold border ${newItem.category === "siomai" ? "bg-orange-100 dark:bg-orange-950 text-orange-700 dark:text-orange-400 border-orange-200 dark:border-orange-800" : "bg-gray-100 dark:bg-slate-800 text-gray-600 dark:text-gray-400 border-gray-200 dark:border-slate-700"}`}>
                    {newItem.category === "siomai" ? "Eligible" : "Not Applicable"}
                  </span>
                </div>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-1.5">
                  {newItem.category === "siomai" 
                    ? "Promo rule is active: customer orders will automatically bundle 3 pieces for ₱20." 
                    : "Promo bundling is restricted strictly to food items under the Siomai category."}
                </p>
              </div>
            </div>
            <div className="flex gap-3 mt-5">
              <button onClick={() => setShowAddModal(false)} className="flex-1 py-2 rounded-lg border border-gray-200 dark:border-slate-700 text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-slate-800 transition-colors">Cancel</button>
              <button
                onClick={addItem}
                disabled={!String(newItem.name || '').trim() || isSubmitting}
                className="flex-1 py-2 rounded-lg bg-orange-600 hover:bg-orange-700 disabled:opacity-50 text-white text-sm font-medium transition-colors"
              >
                {isSubmitting ? "Adding..." : "Add Item"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Restock Modal (TC-0049) */}
      {itemToRestock && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4 animate-in fade-in">
          <div className="bg-white dark:bg-slate-900 rounded-xl p-6 w-full max-w-md border border-gray-200 dark:border-slate-800 shadow-lg">
            <div className="flex items-center justify-between pb-3 border-b border-gray-200 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800/60 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                  <RefreshCw className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-gray-900 dark:text-white">Quick Restock</h3>
                  <p className="text-xs text-gray-500 dark:text-gray-400">{itemToRestock.name}</p>
                </div>
              </div>
              <button onClick={() => setItemToRestock(null)} className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-200">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="my-4 space-y-3">
              <div className="grid grid-cols-2 gap-2 p-3 bg-gray-50 dark:bg-slate-800/50 rounded-lg border border-gray-200 dark:border-slate-700 text-xs">
                <div>
                  <span className="text-gray-500 dark:text-gray-400 text-xs">Current Stock</span>
                  <p className="text-sm font-bold text-gray-900 dark:text-white">{itemToRestock.currentStock} {itemToRestock.unit}</p>
                </div>
                <div>
                  <span className="text-gray-500 dark:text-gray-400 text-xs">Reorder Threshold</span>
                  <p className="text-sm font-bold text-gray-900 dark:text-white">{itemToRestock.reorderLevel} {itemToRestock.unit}</p>
                </div>
              </div>

              {(() => {
                const comp = getItemStockComposition(itemToRestock);
                if (!comp.hasReturns) return null;
                return (
                  <div className="p-2.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/50 text-xs text-indigo-700 dark:text-indigo-300 flex items-center justify-between">
                    <span className="flex items-center gap-1.5 font-medium">
                      <RotateCcw className="w-3.5 h-3.5 text-indigo-500" />
                      Returned Stock on Hold:
                    </span>
                    <span className="font-bold">{comp.returnedQty} {itemToRestock.unit} (Ret. Exp: {comp.returnedExpiryLabel})</span>
                  </div>
                );
              })()}

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                    Added Quantity ({itemToRestock.unit})
                  </label>
                  <div className="flex items-center gap-1">
                    {[10, 25, 50, 100].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setRestockQty((prev) => (Number(prev) || 0) + preset)}
                        className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-gray-100 dark:bg-slate-800 hover:bg-blue-50 hover:text-blue-600 dark:hover:bg-blue-950/60 dark:hover:text-blue-400 text-gray-600 dark:text-gray-400 border border-gray-200 dark:border-slate-700 transition-colors"
                      >
                        +{preset}
                      </button>
                    ))}
                    {Boolean(restockQty) && (
                      <button
                        type="button"
                        onClick={() => setRestockQty("")}
                        className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-gray-100 dark:bg-slate-800 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/60 dark:hover:text-red-400 text-gray-400 transition-colors"
                        title="Clear quantity"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                </div>
                <input
                  id="inventory-input-21"
                  name="inventory_input_21"
                  type="number"
                  min={1}
                  placeholder="Enter quantity to add (e.g. 50)..."
                  value={restockQty}
                  autoFocus
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === "") {
                      setRestockQty("");
                    } else {
                      const num = parseInt(val, 10);
                      setRestockQty(isNaN(num) ? "" : Math.max(0, num));
                    }
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-900 dark:text-white text-sm font-bold focus:ring-2 focus:ring-blue-500"
                />
              </div>

              {/* Fresh Batch & Expiration Controls */}
              <div className="pt-2 border-t border-gray-100 dark:border-slate-800 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-2 cursor-pointer text-xs font-semibold text-gray-800 dark:text-gray-200">
                    <input
                      id="inventory-input-22"
                      name="inventory_input_22"
                      type="checkbox"
                      checked={updateFreshBatch}
                      onChange={(e) => setUpdateFreshBatch(e.target.checked)}
                      className="w-4 h-4 text-blue-600 rounded border-gray-300 focus:ring-blue-500"
                    />
                    <span>Update to Fresh Batch (Today)</span>
                  </label>
                  <span className="text-[10px] text-gray-400">Sets new shelf life</span>
                </div>

                {updateFreshBatch && (
                  <div className="grid grid-cols-2 gap-2 p-2.5 bg-blue-50/60 dark:bg-blue-950/20 rounded-lg border border-blue-200/60 dark:border-blue-900/40 animate-in fade-in">
                    <div>
                      <label htmlFor="inventory-input-23" className="text-[11px] font-medium text-gray-600 dark:text-gray-300 block mb-1">
                        Batch / Prep Date
                      </label>
                      <input
                        id="inventory-input-23"
                        name="inventory_input_23"
                        type="date"
                        max={today}
                        value={restockBatchDate}
                        onChange={(e) => setRestockBatchDate(e.target.value)}
                        className="w-full px-2 py-1.5 rounded-md border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium focus:ring-2 focus:ring-blue-500 text-gray-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label htmlFor="inventory-input-24" className="text-[11px] font-medium text-gray-600 dark:text-gray-300 block mb-1">
                        Shelf Expiry Date
                      </label>
                      <input
                        id="inventory-input-24"
                        name="inventory_input_24"
                        type="date"
                        min={restockBatchDate || today}
                        value={restockExpiryDate}
                        onChange={(e) => setRestockExpiryDate(e.target.value)}
                        className="w-full px-2 py-1.5 rounded-md border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium focus:ring-2 focus:ring-blue-500 text-gray-900 dark:text-white"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="p-3 rounded-lg bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900/40 text-xs flex items-center justify-between">
                <span className="text-blue-700 dark:text-blue-300 font-medium">New Stock Balance:</span>
                <span className="text-sm font-bold text-blue-700 dark:text-blue-300">
                  {Number(itemToRestock.currentStock || 0) + (Number(restockQty) > 0 ? Number(restockQty) : 0)} {itemToRestock.unit}
                  {Number(restockQty) > 0 ? ` (+${restockQty} ${itemToRestock.unit})` : ""}
                </span>
              </div>
            </div>

            <div className="flex gap-2">
              <button
                onClick={() => setItemToRestock(null)}
                disabled={isRestocking}
                className="flex-1 py-2 rounded-lg border border-gray-200 dark:border-slate-700 text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-slate-800 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmRestock}
                disabled={isRestocking || !restockQty || Number(restockQty) <= 0}
                className="flex-1 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-medium transition-colors"
              >
                {isRestocking ? "Updating..." : "Confirm Restock"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Returned Stock Audit & Expiry Breakdown Modal */}
      {inspectReturnItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 rounded-2xl max-w-xl w-full p-6 shadow-2xl space-y-5 animate-in zoom-in-95">
            {/* Modal Header */}
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center border border-indigo-200/60 dark:border-indigo-800/60 shrink-0">
                  <RotateCcw className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-gray-900 dark:text-white flex items-center gap-2 flex-wrap">
                    <span>{inspectReturnItem.item.name}</span>
                    <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-gray-100 dark:bg-slate-800 text-gray-700 dark:text-gray-300">
                      Total: {inspectReturnItem.item.currentStock} {inspectReturnItem.item.unit}
                    </span>
                  </h3>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                    Stock composition breakdown: returned inventory holding & shelf life vs. commissary production
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInspectReturnItem(null)}
                className="p-1 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-slate-800 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Split Stock Cards */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Card 1: Returned Stock (Quarantine / FIFO) */}
              <div className="p-4 rounded-xl border border-indigo-200 dark:border-indigo-800/60 bg-indigo-50/50 dark:bg-indigo-950/30 flex flex-col justify-between space-y-3">
                <div>
                  <div className="flex items-center justify-between gap-1 flex-wrap">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-100 text-indigo-700 dark:bg-indigo-900/80 dark:text-indigo-300 border border-indigo-300 dark:border-indigo-700">
                      <RotateCcw className="w-3 h-3" /> Returned Stock
                    </span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${inspectReturnItem.comp.returnedBadgeStyle}`}>
                      {inspectReturnItem.comp.returnedExpiryLabel || '48h Holding Limit'}
                    </span>
                  </div>

                  <div className="mt-3">
                    <div className="text-2xl font-extrabold text-indigo-900 dark:text-indigo-100 font-mono">
                      {inspectReturnItem.comp.returnedQty} <span className="text-sm font-normal text-indigo-600 dark:text-indigo-400 font-sans">{inspectReturnItem.item.unit}</span>
                    </div>
                    <p className="text-xs text-indigo-700 dark:text-indigo-300 mt-0.5">
                      Shift Return from <span className="font-semibold">{inspectReturnItem.comp.lastCartId ? `Cart ID #${inspectReturnItem.comp.lastCartId}` : ''}{inspectReturnItem.comp.lastCart ? ` (${inspectReturnItem.comp.lastCart})` : 'Cart'}</span>
                      {inspectReturnItem.comp.lastVendorName ? (
                        <> • Vendor: <span className="font-semibold">{inspectReturnItem.comp.lastVendorName}</span></>
                      ) : null}
                    </p>
                  </div>

                  <div className="mt-3 pt-3 border-t border-indigo-200/60 dark:border-indigo-800/40 space-y-1.5 text-xs">
                    {inspectReturnItem.comp.lastVendorName && (
                      <div className="flex justify-between">
                        <span className="text-gray-600 dark:text-gray-400">Vendor Name:</span>
                        <span className="font-semibold text-gray-800 dark:text-gray-200">{inspectReturnItem.comp.lastVendorName}</span>
                      </div>
                    )}
                    {inspectReturnItem.comp.lastCartId && (
                      <div className="flex justify-between">
                        <span className="text-gray-600 dark:text-gray-400">Cart ID:</span>
                        <span className="font-mono font-semibold text-gray-800 dark:text-gray-200">#{inspectReturnItem.comp.lastCartId} ({inspectReturnItem.comp.lastCart || 'Cart'})</span>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <span className="text-gray-600 dark:text-gray-400">Return Date:</span>
                      <span className="font-mono font-medium text-gray-800 dark:text-gray-200">{inspectReturnItem.comp.lastDate || 'Recent'}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-600 dark:text-gray-400">Safe Expiry Date:</span>
                      <span className="font-mono font-semibold text-amber-600 dark:text-amber-400">{inspectReturnItem.comp.returnedExpiryDate || 'N/A'}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-600 dark:text-gray-400">Holding Policy:</span>
                      <span className="font-medium text-indigo-700 dark:text-indigo-300">48-Hr Safe Limit</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-600 dark:text-gray-400">Dispatch Priority:</span>
                      <span className="font-bold text-amber-700 dark:text-amber-300">FIFO 1st Out</span>
                    </div>
                  </div>
                </div>

                <div className="p-2.5 rounded-lg bg-indigo-100/70 dark:bg-indigo-900/50 text-[11px] text-indigo-800 dark:text-indigo-200 flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-indigo-600 dark:text-indigo-400" />
                  <span>
                    Heated cart stock must be dispatched to the next active cart before newly thawed or frozen batches are assigned.
                  </span>
                </div>

                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      const isPastHolding = inspectReturnItem.comp.returnedExpiryDays !== null && inspectReturnItem.comp.returnedExpiryDays <= 0;
                      setItemToDispose({
                        item: inspectReturnItem.item,
                        defaultQty: inspectReturnItem.comp.returnedQty,
                        reason: isPastHolding ? '[Expired] Exceeded 48-hour return holding limit' : '[Expired] Safe holding quality degradation',
                        isReturnStock: true,
                      });
                      setInspectReturnItem(null);
                    }}
                    className="w-full py-2 px-3 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-900/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-900/60 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
                    <span>Dispose / Discard {inspectReturnItem.comp.returnedQty} {inspectReturnItem.item.unit} Returned Stock</span>
                  </button>
                </div>
              </div>

              {/* Card 2: Fresh Commissary Kitchen Stock */}
              <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/50 dark:bg-emerald-950/30 flex flex-col justify-between space-y-3">
                <div>
                  <div className="flex items-center justify-between gap-1 flex-wrap">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-700 dark:bg-emerald-900/80 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700">
                      <Sparkles className="w-3 h-3" /> Fresh / New Batch
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200">
                      Standard Shelf Life
                    </span>
                  </div>

                  <div className="mt-3">
                    <div className="text-2xl font-extrabold text-emerald-900 dark:text-emerald-100 font-mono">
                      {inspectReturnItem.comp.freshQty} <span className="text-sm font-normal text-emerald-600 dark:text-emerald-400 font-sans">{inspectReturnItem.item.unit}</span>
                    </div>
                    <p className="text-xs text-emerald-700 dark:text-emerald-300 mt-0.5">
                      Commissary Kitchen Production
                    </p>
                  </div>

                  <div className="mt-3 pt-3 border-t border-emerald-200/60 dark:border-emerald-800/40 space-y-1.5 text-xs">
                    <div className="flex justify-between">
                      <span className="text-gray-600 dark:text-gray-400">Batch / Prep Date:</span>
                      <span className="font-mono font-medium text-gray-800 dark:text-gray-200">{inspectReturnItem.item.manufacturingDate || 'N/A'}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-600 dark:text-gray-400">Shelf Expiration:</span>
                      <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-300">{inspectReturnItem.item.expirationDate || 'N/A'}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-600 dark:text-gray-400">Storage Environment:</span>
                      <span className="font-medium text-gray-700 dark:text-gray-300">-18°C Commissary Freezer</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-600 dark:text-gray-400">Dispatch Priority:</span>
                      <span className="font-medium text-gray-600 dark:text-gray-400">Second in Queue (After Returns)</span>
                    </div>
                  </div>
                </div>

                <div className="p-2.5 rounded-lg bg-emerald-100/70 dark:bg-emerald-900/50 text-[11px] text-emerald-800 dark:text-emerald-200 flex items-start gap-1.5">
                  <Check className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
                  <span>
                    New commissary batches maintain standard freezer longevity until assigned to an active street cart.
                  </span>
                </div>
              </div>
            </div>

            {/* Modal Actions */}
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setInspectReturnItem(null)}
                className="px-4 py-2 rounded-xl border border-gray-200 dark:border-slate-700 text-xs font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  setInspectReturnItem(null);
                  navigate("/dispatch");
                }}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-xs flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <span>Go to Cart Dispatch</span>
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Dispose Expired / Damaged Stock Modal */}
      {itemToDispose && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4 animate-in fade-in">
          <div className="bg-white dark:bg-slate-900 rounded-2xl p-6 w-full max-w-md border border-gray-200 dark:border-slate-800 shadow-2xl space-y-4 animate-in zoom-in-95">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800/60 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-gray-900 dark:text-white">Dispose / Write-Off Stock</h3>
                  <p className="text-xs text-gray-500 dark:text-gray-400">{itemToDispose.item.name}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setItemToDispose(null)}
                className="p-1 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-slate-800 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              {/* Stock Info Bar */}
              <div className="grid grid-cols-2 gap-2 p-3 bg-gray-50 dark:bg-slate-800/50 rounded-xl border border-gray-200 dark:border-slate-700 text-xs">
                <div>
                  <span className="text-gray-500 dark:text-gray-400 text-[11px] block">Current Available</span>
                  <p className="text-sm font-bold text-gray-900 dark:text-white font-mono">{itemToDispose.item.currentStock} {itemToDispose.item.unit}</p>
                </div>
                <div>
                  <span className="text-gray-500 dark:text-gray-400 text-[11px] block">Item Unit Price</span>
                  <p className="text-sm font-bold text-gray-900 dark:text-white font-mono">₱{itemToDispose.item.price} / {itemToDispose.item.unit}</p>
                </div>
              </div>

              {/* Target Batch Selector & Live Remaining Preview */}
              {(() => {
                const comp = getItemStockComposition(itemToDispose.item);
                if (!comp.hasReturns) return null;
                const isTargetingReturn = itemToDispose.isReturnStock;
                const remReturn = isTargetingReturn ? Math.max(0, comp.returnedQty - Number(disposeQty || 0)) : comp.returnedQty;
                const remFresh = !isTargetingReturn ? Math.max(0, comp.freshQty - Number(disposeQty || 0)) : comp.freshQty;
                return (
                  <div className="p-3 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900/40 space-y-2">
                    <div className="flex items-center justify-between text-xs font-semibold text-blue-900 dark:text-blue-200 flex-wrap gap-1">
                      <span>Target Batch to Discard:</span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setItemToDispose({ ...itemToDispose, isReturnStock: true, defaultQty: comp.returnedQty });
                            setDisposeQty(comp.returnedQty);
                            setDisposeReason('[Expired] Exceeded 48-hour return holding limit');
                          }}
                          className={`px-2 py-0.5 rounded text-[11px] font-semibold transition-colors cursor-pointer ${
                            itemToDispose.isReturnStock ? 'bg-indigo-600 text-white' : 'bg-white dark:bg-slate-800 text-gray-700 dark:text-gray-300 border border-gray-200 dark:border-slate-700'
                          }`}
                        >
                          Returned Stock ({comp.returnedQty})
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setItemToDispose({ ...itemToDispose, isReturnStock: false, defaultQty: comp.freshQty });
                            setDisposeQty(Math.min(10, comp.freshQty));
                            setDisposeReason('[Expired] Passed safe commissary shelf-life date');
                          }}
                          className={`px-2 py-0.5 rounded text-[11px] font-semibold transition-colors cursor-pointer ${
                            !itemToDispose.isReturnStock ? 'bg-emerald-600 text-white' : 'bg-white dark:bg-slate-800 text-gray-700 dark:text-gray-300 border border-gray-200 dark:border-slate-700'
                          }`}
                        >
                          Fresh Stock ({comp.freshQty})
                        </button>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-xs pt-1 border-t border-blue-200/60 dark:border-blue-900/40">
                      <div>
                        <span className="text-[10px] text-gray-500 dark:text-gray-400 block">Fresh Stock After Disposal:</span>
                        <span className="font-bold text-emerald-600 dark:text-emerald-400">{remFresh} {itemToDispose.item.unit} (Preserved)</span>
                      </div>
                      <div>
                        <span className="text-[10px] text-gray-500 dark:text-gray-400 block">Returned Stock After Disposal:</span>
                        <span className="font-bold text-indigo-600 dark:text-indigo-400">{remReturn} {itemToDispose.item.unit}</span>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Quantity to Dispose */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                    Disposal Quantity ({itemToDispose.item.unit})
                  </label>
                  <div className="flex items-center gap-1.5">
                    {itemToDispose.defaultQty > 0 && itemToDispose.defaultQty < Number(itemToDispose.item.currentStock) && (
                      <button
                        type="button"
                        onClick={() => setDisposeQty(itemToDispose.defaultQty)}
                        className="text-[10px] text-rose-600 dark:text-rose-400 hover:underline font-semibold cursor-pointer"
                      >
                        Expired ({itemToDispose.defaultQty})
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setDisposeQty(Number(itemToDispose.item.currentStock || 0))}
                      className="text-[10px] text-gray-500 dark:text-gray-400 hover:underline cursor-pointer"
                    >
                      All ({itemToDispose.item.currentStock})
                    </button>
                  </div>
                </div>
                <input
                  id="inventory-input-25"
                  name="inventory_input_25"
                  type="number"
                  min={1}
                  max={Number(itemToDispose.item.currentStock || 1)}
                  value={disposeQty}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => setDisposeQty(Math.max(1, Math.min(Number(itemToDispose.item.currentStock || 1), parseInt(e.target.value) || 0)))}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-900 dark:text-white text-sm font-bold focus:ring-2 focus:ring-rose-500 font-mono"
                />
              </div>

              {/* Reason Selector */}
              <div>
                <label htmlFor="inventory-select-26" className="text-xs font-semibold text-gray-700 dark:text-gray-300 block mb-1">
                  Reason for Disposal / Write-Off
                </label>
                <select
                  id="inventory-select-26"
                  name="inventory_select_26"
                  value={disposeReason}
                  onChange={(e) => setDisposeReason(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-gray-900 dark:text-white focus:ring-2 focus:ring-rose-500"
                >
                  <option value="[Expired] Exceeded 48-hour return holding limit">[Expired] Exceeded 48-hour return holding limit</option>
                  <option value="[Expired] Passed safe commissary shelf-life date">[Expired] Passed safe commissary shelf-life date</option>
                  <option value="[Steamer Overcooked] Quality degradation">[Steamer Overcooked] Quality degradation</option>
                  <option value="[Dropped / Mishandled] Physical contamination or thawing damage">[Dropped / Mishandled] Physical contamination or thawing damage</option>
                  <option value="[Customer Return] Returned defective or spoiled">[Customer Return] Returned defective or spoiled</option>
                </select>
              </div>

              {/* Financial Loss Preview & Checkbox */}
              <div className="p-3 rounded-xl bg-rose-50/80 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/40 space-y-2">
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    id="inventory-input-27"
                    name="inventory_input_27"
                    type="checkbox"
                    checked={recordLossExpense}
                    onChange={(e) => setRecordLossExpense(e.target.checked)}
                    className="w-4 h-4 mt-0.5 text-rose-600 rounded border-gray-300 focus:ring-rose-500 cursor-pointer"
                  />
                  <div className="text-xs">
                    <span className="font-semibold text-rose-900 dark:text-rose-200 block">Record in Financial Spoilage Reports</span>
                    <span className="text-[11px] text-rose-700 dark:text-rose-300">
                      Logs ₱{(Number(disposeQty || 0) * Number(itemToDispose.item.price || 0)).toLocaleString()} as Damaged Goods Loss in periodic net profit accounting.
                    </span>
                  </div>
                </label>
              </div>

              {/* New Balance Preview */}
              <div className="p-2.5 rounded-lg bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-xs flex items-center justify-between">
                <span className="text-gray-600 dark:text-gray-400">Remaining Inventory Stock:</span>
                <span className="font-bold text-gray-900 dark:text-white font-mono">
                  {Math.max(0, Number(itemToDispose.item.currentStock || 0) - Number(disposeQty || 0))} {itemToDispose.item.unit}
                </span>
              </div>
            </div>

            {/* Modal Actions */}
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setItemToDispose(null)}
                disabled={isDisposing}
                className="flex-1 py-2 rounded-xl border border-gray-200 dark:border-slate-700 text-xs font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDisposal}
                disabled={isDisposing}
                className="flex-1 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{isDisposing ? "Writing off..." : "Confirm Disposal"}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Owner Expense Input Modal (Zero-Deletion Spoilage Write-Off) */}
      {selectedQuarantineItem && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center z-50 p-4 animate-in fade-in">
          <div className="bg-white dark:bg-slate-900 rounded-2xl p-6 w-full max-w-lg border border-gray-200 dark:border-slate-800 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            {/* Header */}
            <div className="flex items-center justify-between pb-3 border-b border-gray-100 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-amber-500 text-white shadow-xs">
                  <Receipt className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-base text-gray-900 dark:text-white">
                    Record Spoilage / Expired Goods in Expenses
                  </h3>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    Input official financial loss without deleting the inventory item
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedQuarantineItem(null)}
                className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Product Summary Card */}
            <div className="p-3.5 rounded-xl bg-gray-50 dark:bg-slate-800/60 border border-gray-200 dark:border-slate-700 space-y-2">
              <div className="flex items-center justify-between">
                <div>
                  <span className="font-bold text-gray-900 dark:text-white text-sm">{selectedQuarantineItem.name}</span>
                  <span className="ml-2 text-[10px] px-2 py-0.5 rounded-md bg-gray-200 dark:bg-slate-700 text-gray-700 dark:text-gray-300 font-medium">
                    {selectedQuarantineItem.category}
                  </span>
                </div>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${selectedQuarantineItem.badgeStyle}`}>
                  {selectedQuarantineItem.statusLabel}
                </span>
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Source: {selectedQuarantineItem.sourceLabel} ({selectedQuarantineItem.sourceDetails})
              </p>
              <div className="flex items-center justify-between text-xs pt-1 border-t border-gray-200 dark:border-slate-700">
                <span className="text-gray-500 dark:text-gray-400">Total in Quarantine:</span>
                <span className="font-bold text-gray-800 dark:text-white font-mono">
                  {selectedQuarantineItem.quantityAtRisk} {selectedQuarantineItem.unit}
                </span>
              </div>
            </div>

            {/* Form Fields */}
            <div className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Expense Date */}
                <div>
                  <label htmlFor="inventory-input-28" className="text-xs font-semibold text-gray-700 dark:text-gray-300 block mb-1">
                    Expense Recording Date
                  </label>
                  <input
                    id="inventory-input-28"
                    name="inventory_input_28"
                    type="date"
                    value={expenseForm.date}
                    max={today}
                    onChange={(e) => setExpenseForm({ ...expenseForm, date: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-gray-900 dark:text-white focus:ring-2 focus:ring-amber-500"
                  />
                </div>

                {/* Expense Category */}
                <div>
                  <label htmlFor="inventory-input-29" className="text-xs font-semibold text-gray-700 dark:text-gray-300 block mb-1">
                    Financial Ledger Category
                  </label>
                  <input
                    id="inventory-input-29"
                    name="inventory_input_29"
                    type="text"
                    value={expenseForm.category}
                    readOnly
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-slate-700 bg-gray-100 dark:bg-slate-800 text-xs font-semibold text-gray-700 dark:text-gray-300 cursor-not-allowed"
                  />
                  <span className="text-[10px] text-gray-400 dark:text-gray-500 mt-0.5 block">
                    Directly linked to Spoilage / Net Profit deduction
                  </span>
                </div>
              </div>

              {/* Quantity and Unit Price */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                      Quantity to Write Off ({selectedQuarantineItem.unit})
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        const maxQty = selectedQuarantineItem.quantityAtRisk;
                        const newAmt = maxQty * expenseForm.unitPrice;
                        setExpenseForm({ ...expenseForm, quantity: maxQty, amount: newAmt });
                      }}
                      className="text-[10px] text-amber-600 dark:text-amber-400 font-semibold hover:underline cursor-pointer"
                    >
                      All ({selectedQuarantineItem.quantityAtRisk})
                    </button>
                  </div>
                  <input
                    id="inventory-input-30"
                    name="inventory_input_30"
                    type="number"
                    min={1}
                    max={selectedQuarantineItem.quantityAtRisk}
                    value={expenseForm.quantity}
                    onChange={(e) => {
                      const qty = Math.max(1, Math.min(selectedQuarantineItem.quantityAtRisk, parseInt(e.target.value) || 0));
                      const autoAmt = qty * expenseForm.unitPrice;
                      setExpenseForm({ ...expenseForm, quantity: qty, amount: autoAmt });
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-bold text-gray-900 dark:text-white font-mono focus:ring-2 focus:ring-amber-500"
                  />
                </div>

                <div>
                  <label htmlFor="inventory-input-31" className="text-xs font-semibold text-gray-700 dark:text-gray-300 block mb-1">
                    Unit Cost Valuation (₱/{selectedQuarantineItem.unit})
                  </label>
                  <input
                    id="inventory-input-31"
                    name="inventory_input_31"
                    type="number"
                    step="0.25"
                    min={0}
                    value={expenseForm.unitPrice}
                    onChange={(e) => {
                      const price = Math.max(0, parseFloat(e.target.value) || 0);
                      const autoAmt = expenseForm.quantity * price;
                      setExpenseForm({ ...expenseForm, unitPrice: price, amount: autoAmt });
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-bold text-gray-900 dark:text-white font-mono focus:ring-2 focus:ring-amber-500"
                  />
                </div>
              </div>

              {/* Total Financial Loss Amount */}
              <div>
                <label htmlFor="inventory-input-32" className="text-xs font-semibold text-gray-700 dark:text-gray-300 block mb-1">
                  Total Write-Off Expense (₱)
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-bold text-gray-400">₱</span>
                  <input
                    id="inventory-input-32"
                    name="inventory_input_32"
                    type="number"
                    step="0.01"
                    min={0}
                    value={expenseForm.amount}
                    onChange={(e) => setExpenseForm({ ...expenseForm, amount: parseFloat(e.target.value) || 0 })}
                    className="w-full pl-7 pr-3 py-2 rounded-xl border border-rose-300 dark:border-rose-900/60 bg-rose-50/40 dark:bg-rose-950/20 text-rose-700 dark:text-rose-300 text-base font-bold font-mono focus:ring-2 focus:ring-rose-500"
                  />
                </div>
                <span className="text-[10px] text-gray-400 dark:text-gray-500 mt-0.5 block">
                  Auto-calculated from {expenseForm.quantity} pcs × ₱{expenseForm.unitPrice}. You may override if partial recovery or discount applies.
                </span>
              </div>

              {/* Description / Ledger Audit Note */}
              <div>
                <label htmlFor="inventory-input-33" className="text-xs font-semibold text-gray-700 dark:text-gray-300 block mb-1">
                  Expense Description & Audit Note
                </label>
                <input
                  id="inventory-input-33"
                  name="inventory_input_33"
                  type="text"
                  value={expenseForm.description}
                  onChange={(e) => setExpenseForm({ ...expenseForm, description: e.target.value })}
                  placeholder="e.g. [Spoilage] Expired return write-off"
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-gray-900 dark:text-white focus:ring-2 focus:ring-amber-500"
                />
              </div>

              {/* Stock Deduction Option */}
              <div className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/40 space-y-1.5">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    id="inventory-input-34"
                    name="inventory_input_34"
                    type="checkbox"
                    checked={expenseForm.deductFromStock}
                    onChange={(e) => setExpenseForm({ ...expenseForm, deductFromStock: e.target.checked })}
                    className="w-4 h-4 mt-0.5 text-amber-600 rounded border-gray-300 focus:ring-amber-500 cursor-pointer"
                  />
                  <div className="text-xs">
                    <span className="font-semibold text-amber-900 dark:text-amber-200 block">
                      Deduct written-off pieces ({expenseForm.quantity} {selectedQuarantineItem.unit}) from active physical stock
                    </span>
                    <span className="text-[11px] text-amber-700 dark:text-amber-300 block mt-0.5">
                      Updates physical inventory balance. Master catalog item record is <strong>NEVER deleted</strong>, maintaining 100% audit integrity.
                    </span>
                  </div>
                </label>
              </div>

              {/* Quarantine / Spoilage Bin Transfer Approval */}
              <div className="p-3 rounded-xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/40 space-y-1.5">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    id="inventory-input-35"
                    name="inventory_input_35"
                    type="checkbox"
                    checked={expenseForm.approveQuarantineBin}
                    onChange={(e) => setExpenseForm({ ...expenseForm, approveQuarantineBin: e.target.checked })}
                    className="w-4 h-4 mt-0.5 text-rose-600 rounded border-gray-300 focus:ring-rose-500 cursor-pointer"
                  />
                  <div className="text-xs">
                    <span className="font-semibold text-rose-900 dark:text-rose-200 block">
                      Approve transfer to Production Quarantine / Spoilage Bin
                    </span>
                    <span className="text-[11px] text-rose-700 dark:text-rose-300 block mt-0.5">
                      After recording the expense, officially segregate these {expenseForm.quantity} {selectedQuarantineItem.unit} into Production's <strong>Quarantine / Spoilage Bin</strong> (Condemned) for disposal tracking.
                    </span>
                  </div>
                </label>
              </div>

              {/* Remaining Stock Preview */}
              {expenseForm.deductFromStock && (
                <div className="p-2.5 rounded-lg bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-xs flex items-center justify-between">
                  <span className="text-gray-600 dark:text-gray-400">Remaining Inventory Stock:</span>
                  <span className="font-bold text-gray-900 dark:text-white font-mono">
                    {Math.max(0, Number(selectedQuarantineItem.item.currentStock || 0) - Number(expenseForm.quantity || 0))} {selectedQuarantineItem.unit}
                  </span>
                </div>
              )}
            </div>

            {/* Modal Actions */}
            <div className="flex gap-2.5 pt-2 border-t border-gray-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setSelectedQuarantineItem(null)}
                disabled={isSubmittingExpense}
                className="flex-1 py-2.5 rounded-xl border border-gray-200 dark:border-slate-700 text-xs font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveQuarantineExpense}
                disabled={isSubmittingExpense}
                className="flex-1 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold transition-colors flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
              >
                <Receipt className="w-3.5 h-3.5" />
                <span>{isSubmittingExpense ? "Recording..." : `Commit Expense (₱${Number(expenseForm.amount || 0).toLocaleString()})`}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
