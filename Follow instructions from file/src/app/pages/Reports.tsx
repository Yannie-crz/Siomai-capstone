import { useEffect, useRef, useState, useMemo } from "react";
import {
  LineChart, Line, BarChart, Bar, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, Legend, Cell,
} from "recharts";
import { FileText, Download, Calendar, TrendingUp, TrendingDown, DollarSign, Printer, ChefHat, Trophy, MapPin, Compass, Loader2, Package, Eye, EyeOff, ArrowRight, AlertTriangle } from "lucide-react";
import { Link } from "react-router";
import { toast } from "sonner";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { getQuadrantKey, getQuadrantLabel, formatQuadrantCode, resolveLocationName } from "../utils/quadrant";
import { useApp } from "../context/AppContext";
import { AccessDenied } from "../components/AccessDenied";

const API_BASE = import.meta.env.VITE_API_BASE || "http://localhost:4000";

type ReportType = "daily" | "weekly" | "monthly" | "custom";

type ConsumablesSummary = {
  dispatchCount: number;
  recordCount: number;
  totalUsedCost: number;
  totalUsedQty: number;
};

type ConsumablesByItem = {
  itemName: string;
  itemCategory?: string;
  unit: string;
  totalOut: number;
  totalReturned: number;
  totalUsed: number;
  totalUsedCost: number;
  dispatchCount: number;
};

type ConsumablesByDay = {
  date: string;
  dispatchCount: number;
  totalUsedCost: number;
  totalUsedQty: number;
};

type ConsumablesRecord = {
  dispatchId: number;
  itemId: number;
  dispatchDate: string;
  dispatchTime?: string;
  status: string;
  vendorName?: string | null;
  cartName?: string | null;
  itemName: string;
  unit: string;
  unitPrice: number;
  quantityOut: number;
  quantityReturned: number;
  quantityUsed: number;
  usedCost: number;
};

type ConsumablesReportData = {
  summary: ConsumablesSummary;
  byItem: ConsumablesByItem[];
  byDay: ConsumablesByDay[];
  records: ConsumablesRecord[];
};

const EMPTY_CONSUMABLES_REPORT: ConsumablesReportData = {
  summary: {
    dispatchCount: 0,
    recordCount: 0,
    totalUsedCost: 0,
    totalUsedQty: 0,
  },
  byItem: [],
  byDay: [],
  records: [],
};

export function Reports() {
  const [reportType, setReportType] = useState<ReportType>("daily");
  const [customStartDate, setCustomStartDate] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() - 7);
    return d.toISOString().split("T")[0];
  });
  const [customEndDate, setCustomEndDate] = useState<string>(() => new Date().toISOString().split("T")[0]);
  const printRef = useRef<HTMLDivElement>(null);
  const { sales, expenses, isAdmin, carts, locationHistory, inventory, currentUser } = useApp();
  const ownerDisplayName = currentUser?.name || "Business Owner";
  const directVendorFallback = currentUser?.name || "Direct Store Sales";
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [vendorPeriodFilter, setVendorPeriodFilter] = useState<"current" | "all">("current");
  const [consumablesReport, setConsumablesReport] = useState<ConsumablesReportData>(EMPTY_CONSUMABLES_REPORT);
  const [consumablesLoading, setConsumablesLoading] = useState(true);
  const [consumablesError, setConsumablesError] = useState<string | null>(null);
  const [users, setUsers] = useState<any[]>([]);
  const [isDark, setIsDark] = useState(false);
  const [showReportFormulas, setShowReportFormulas] = useState(false);
  const [mobileView, setMobileView] = useState<"cards" | "table">(() => {
    if (typeof window === "undefined") return "cards";
    return (localStorage.getItem("bcd_mobile_view") as "cards" | "table") || "cards";
  });

  // Performance toggles for heavy reports and historical tables
  const [showProductBreakdown, setShowProductBreakdown] = useState<boolean>(() => {
    try {
      return localStorage.getItem("reports_show_product_breakdown") !== "false";
    } catch {
      return true;
    }
  });
  const [showReportCharts, setShowReportCharts] = useState<boolean>(() => {
    try {
      return localStorage.getItem("reports_show_charts") !== "false";
    } catch {
      return true;
    }
  });
  const [showDetailedTable, setShowDetailedTable] = useState<boolean>(() => {
    try {
      return localStorage.getItem("reports_show_detailed_table") !== "false";
    } catch {
      return true;
    }
  });
  const [showConsumables, setShowConsumables] = useState<boolean>(() => {
    try {
      return localStorage.getItem("reports_show_consumables") !== "false";
    } catch {
      return true;
    }
  });

  const toggleConsumables = () => {
    setShowConsumables((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("reports_show_consumables", String(next));
      } catch {}
      return next;
    });
  };

  const toggleProductBreakdown = () => {
    setShowProductBreakdown((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("reports_show_product_breakdown", String(next));
      } catch {}
      return next;
    });
  };

  const toggleReportCharts = () => {
    setShowReportCharts((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("reports_show_charts", String(next));
      } catch {}
      return next;
    });
  };

  const toggleDetailedTable = () => {
    setShowDetailedTable((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("reports_show_detailed_table", String(next));
      } catch {}
      return next;
    });
  };

  useEffect(() => {
    if (!isAdmin) return;
    fetch(`${API_BASE}/api/users`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setUsers(Array.isArray(d) ? d : []))
      .catch(() => {});
  }, [isAdmin]);

  useEffect(() => {
    const darkMode = localStorage.getItem('darkMode') === 'true';
    setIsDark(darkMode);
    const handleDarkModeChange = (e: any) => {
      setIsDark(e.detail.isDark);
    };
    window.addEventListener('darkModeChange', handleDarkModeChange);
    return () => window.removeEventListener('darkModeChange', handleDarkModeChange);
  }, []);

  useEffect(() => {
    localStorage.setItem("bcd_mobile_view", mobileView);
  }, [mobileView]);

  useEffect(() => {
    if (!isAdmin) return;

    const controller = new AbortController();
    let mounted = true;

    const fetchConsumables = async () => {
      setConsumablesLoading(true);
      setConsumablesError(null);
      try {
        const res = await fetch(`${API_BASE}/api/reports/consumables`, {
          credentials: "include",
          signal: controller.signal,
        });

        if (!res.ok) {
          const payload = await res.json().catch(() => ({}));
          throw new Error(payload?.error || `Failed to load consumables report (${res.status})`);
        }

        const data = await res.json();
        if (mounted) {
          setConsumablesReport({
            summary: data?.summary || EMPTY_CONSUMABLES_REPORT.summary,
            byItem: Array.isArray(data?.byItem) ? data.byItem : [],
            byDay: Array.isArray(data?.byDay) ? data.byDay : [],
            records: Array.isArray(data?.records) ? data.records : [],
          });
        }
      } catch (err: any) {
        if (err?.name === "AbortError") return;
        if (mounted) {
          setConsumablesError(err?.message || "Failed to load consumables report");
          setConsumablesReport(EMPTY_CONSUMABLES_REPORT);
        }
      } finally {
        if (mounted) setConsumablesLoading(false);
      }
    };

    fetchConsumables();

    return () => {
      mounted = false;
      controller.abort();
    };
  }, [isAdmin]);

  const cleanSales = useMemo(() => {
    return sales.filter((s) => {
      const product = String(s.product || "").trim();
      const date = s.date ? new Date(s.date).getTime() : NaN;
      return Boolean(product) && Number.isFinite(date) && Number.isFinite(Number(s.total)) && Number(s.total) >= 0;
    });
  }, [sales]);

  const cleanExpenses = useMemo(() => {
    return expenses.filter((e) => {
      const date = e.date ? new Date(e.date).getTime() : NaN;
      return Number.isFinite(date) && Number.isFinite(Number(e.amount)) && Number(e.amount) >= 0;
    });
  }, [expenses]);

  // Build daily aggregates from real sales/expenses data (last 10 days)
  const getLabel = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const days = 10;
  const today = useMemo(() => new Date(), []);

  const { dayMapSales, dayMapExpenses, liveDaily } = useMemo(() => {
    const sMap: Record<string, number> = {};
    const eMap: Record<string, number> = {};
    for (let i = 0; i < cleanSales.length; i++) {
      const key = cleanSales[i].date.split('T')[0];
      sMap[key] = (sMap[key] || 0) + cleanSales[i].total;
    }
    for (let i = 0; i < cleanExpenses.length; i++) {
      const key = cleanExpenses[i].date.split('T')[0];
      eMap[key] = (eMap[key] || 0) + cleanExpenses[i].amount;
    }
    const curDate = new Date();
    const enriched = Array.from({ length: days }).map((_, i) => {
      const d = new Date(curDate);
      d.setDate(curDate.getDate() - (days - 1 - i));
      const key = d.toISOString().split("T")[0];
      return { date: getLabel(d), sales: Math.round(sMap[key] || 0), expenses: Math.round(eMap[key] || 0), label: getLabel(d) };
    });
    return { dayMapSales: sMap, dayMapExpenses: eMap, liveDaily: enriched };
  }, [cleanSales, cleanExpenses]);

  // Generate live weekly data from last 4 weeks of sales/expenses
  const liveWeekly = useMemo(() => {
    const curDate = new Date();
    return Array.from({ length: 4 }).map((_, weekIdx) => {
      let weekSales = 0;
      let weekExpenses = 0;
      for (let dayOffset = 0; dayOffset < 7; dayOffset++) {
        const d = new Date(curDate);
        d.setDate(curDate.getDate() - (3 - weekIdx) * 7 - dayOffset);
        const key = d.toISOString().split("T")[0];
        weekSales += dayMapSales[key] || 0;
        weekExpenses += dayMapExpenses[key] || 0;
      }
      return { week: `Week ${weekIdx + 1}`, sales: Math.round(weekSales), expenses: Math.round(weekExpenses), label: `Week ${weekIdx + 1}` };
    });
  }, [dayMapSales, dayMapExpenses]);

  // Generate live monthly data from last 6 months (optimized: group once)
  const liveMonthly = useMemo(() => {
    const monthlyMapSales: Record<string, number> = {};
    const monthlyMapExpenses: Record<string, number> = {};
    for (let i = 0; i < cleanSales.length; i++) {
      const sDate = new Date(cleanSales[i].date);
      const monthKey = `${sDate.getFullYear()}-${String(sDate.getMonth() + 1).padStart(2, '0')}`;
      monthlyMapSales[monthKey] = (monthlyMapSales[monthKey] || 0) + cleanSales[i].total;
    }
    for (let i = 0; i < cleanExpenses.length; i++) {
      const eDate = new Date(cleanExpenses[i].date);
      const monthKey = `${eDate.getFullYear()}-${String(eDate.getMonth() + 1).padStart(2, '0')}`;
      monthlyMapExpenses[monthKey] = (monthlyMapExpenses[monthKey] || 0) + cleanExpenses[i].amount;
    }
    const curDate = new Date();
    return Array.from({ length: 6 }).map((_, monthIdx) => {
      const targetMonth = new Date(curDate.getFullYear(), curDate.getMonth() - (5 - monthIdx), 1);
      const monthLabel = targetMonth.toLocaleDateString("en-US", { month: "short" });
      const monthKey = `${targetMonth.getFullYear()}-${String(targetMonth.getMonth() + 1).padStart(2, '0')}`;
      return { month: monthLabel, sales: Math.round(monthlyMapSales[monthKey] || 0), expenses: Math.round(monthlyMapExpenses[monthKey] || 0), label: monthLabel };
    });
  }, [cleanSales, cleanExpenses]);

  // Generate custom date range data (daily intervals between customStartDate and customEndDate)
  const liveCustom = useMemo(() => {
    if (!customStartDate || !customEndDate) return [];
    const start = new Date(customStartDate);
    const end = new Date(customEndDate);
    if (isNaN(start.getTime()) || isNaN(end.getTime()) || start > end) return [];

    const diffDays = Math.min(60, Math.max(1, Math.round((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)) + 1));
    return Array.from({ length: diffDays }).map((_, i) => {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      const key = d.toISOString().split("T")[0];
      const label = d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
      return {
        date: label,
        sales: Math.round(dayMapSales[key] || 0),
        expenses: Math.round(dayMapExpenses[key] || 0),
        label,
      };
    });
  }, [customStartDate, customEndDate, dayMapSales, dayMapExpenses]);

  const chartData =
    reportType === "daily" ? liveDaily
    : reportType === "weekly" ? liveWeekly
    : reportType === "monthly" ? liveMonthly
    : liveCustom;

  const profitTrendData = useMemo(() => {
    return chartData.map((d) => ({
      ...d,
      profit: Number(d.sales || 0) - Number(d.expenses || 0),
    }));
  }, [chartData]);

  const profitTrendMeta = useMemo(() => {
    if (!profitTrendData || profitTrendData.length === 0) {
      return { isGoingDown: false, strokeColor: "#22c55e", dotColor: "#22c55e", activeColor: "#16a34a", latest: 0, totalProfit: 0 };
    }
    const latest = profitTrendData[profitTrendData.length - 1]?.profit ?? 0;
    const first = profitTrendData[0]?.profit ?? 0;
    const prev = profitTrendData.length > 1 ? (profitTrendData[profitTrendData.length - 2]?.profit ?? 0) : first;
    const totalProfit = profitTrendData.reduce((sum, d) => sum + d.profit, 0);

    // Trending down: latest is net loss (< 0), or latest dropped compared to previous day / start, or total period in net loss
    const isGoingDown = latest < 0 || latest < prev || latest < first || totalProfit < 0;
    const strokeColor = isGoingDown ? "#ef4444" : "#22c55e";
    const dotColor = isGoingDown ? "#ef4444" : "#22c55e";
    const activeColor = isGoingDown ? "#dc2626" : "#16a34a";

    return {
      isGoingDown,
      strokeColor,
      dotColor,
      activeColor,
      latest,
      totalProfit,
    };
  }, [profitTrendData]);

  const getConsumableColor = (name: string, index: number) => {
    const n = (name || "").toLowerCase();
    if (n.includes("lpg") || n.includes("gas")) return "#f97316";
    if (n.includes("cooking oil")) return "#10b981";
    if (n.includes("engine") || n.includes("motor")) return "#6366f1";
    const colors = ["#06b6d4", "#ec4899", "#8b5cf6", "#14b8a6"];
    return colors[index % colors.length];
  };

  const { consumableByItem, consumablesByDay, cookingOilUsed, lpgUsed, engineOilUsed } = useMemo(() => {
    const normalize = (val?: string) => String(val || "").toLowerCase();
    const byItem = (consumablesReport.byItem || []).map((item) => ({
      ...item,
      totalUsedCost: Number(item.totalUsedCost || 0),
      totalUsed: Number(item.totalUsed || 0),
    })).sort((a, b) => b.totalUsedCost - a.totalUsedCost);

    const byDay = (consumablesReport.byDay || []).map((row) => ({
      ...row,
      label: new Date(row.date).toLocaleDateString("en-US", { month: "short", day: "numeric" }),
    }));

    const oil = byItem
      .filter((row) => normalize(row.itemName).includes("cooking oil"))
      .reduce((sum, row) => sum + row.totalUsed, 0);

    const lpg = byItem
      .filter((row) => {
        const key = normalize(row.itemName);
        return key.includes("lpg") || key.includes("gas");
      })
      .reduce((sum, row) => sum + row.totalUsed, 0);

    const engine = byItem
      .filter((row) => normalize(row.itemName).includes("engine") || normalize(row.itemName).includes("motor"))
      .reduce((sum, row) => sum + row.totalUsed, 0);

    return {
      consumableByItem: byItem,
      consumablesByDay: byDay,
      cookingOilUsed: oil,
      lpgUsed: lpg,
      engineOilUsed: engine,
    };
  }, [consumablesReport]);

  const isDateInPeriod = (dateStr: string) => {
    if (!dateStr) return false;
    const dIso = dateStr.split("T")[0];
    const d = new Date(dIso);
    if (isNaN(d.getTime())) return false;
    const now = new Date();

    if (reportType === "daily") {
      const minD = new Date(now);
      minD.setDate(now.getDate() - 10);
      return d >= minD && d <= now;
    }
    if (reportType === "weekly") {
      const minD = new Date(now);
      minD.setDate(now.getDate() - 28);
      return d >= minD && d <= now;
    }
    if (reportType === "monthly") {
      const minD = new Date(now.getFullYear(), now.getMonth() - 5, 1);
      return d >= minD && d <= now;
    }
    if (reportType === "custom") {
      if (!customStartDate || !customEndDate) return true;
      return dIso >= customStartDate && dIso <= customEndDate;
    }
    return true;
  };

  const periodDamageExpenses = useMemo(() => {
    return cleanExpenses.filter((e) => {
      if (!isDateInPeriod(e.date)) return false;
      const cat = (e.category || "").toLowerCase();
      const desc = (e.description || "").toLowerCase();
      return (
        cat.includes("damaged") ||
        cat.includes("expired") ||
        desc.includes("[expired]") ||
        desc.includes("[steamer overcooked]") ||
        desc.includes("[customer return]") ||
        desc.includes("[dropped / mishandled]")
      );
    });
  }, [cleanExpenses, reportType, customStartDate, customEndDate]);

  const periodDamageLoss = useMemo(() => {
    return periodDamageExpenses.reduce((sum, e) => sum + Number(e.amount || 0), 0);
  }, [periodDamageExpenses]);

  const totalSales = chartData.reduce((s, d) => s + d.sales, 0);
  const totalExpenses = chartData.reduce((s, d) => s + (d.expenses || 0), 0);
  const operatingExpenses = Math.max(0, totalExpenses - periodDamageLoss);
  const netProfit = totalSales - totalExpenses;
  const netMargin = totalSales > 0 ? ((netProfit / totalSales) * 100).toFixed(1) : "0.0";
  const marginNum = parseFloat(netMargin) || 0;
  const marginMeta = (() => {
    if (marginNum >= 50) {
      return {
        badgeText: "Healthy Margin",
        badgeClass: "bg-emerald-100 text-emerald-700 border-emerald-300 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-800",
        lightBg: "bg-emerald-50",
        darkBg: "dark:bg-slate-800",
        color: "text-emerald-600 dark:text-emerald-400",
      };
    }
    if (marginNum >= 30) {
      return {
        badgeText: "Moderate Margin",
        badgeClass: "bg-amber-100 text-amber-700 border-amber-300 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-800",
        lightBg: "bg-amber-50",
        darkBg: "dark:bg-slate-800",
        color: "text-amber-600 dark:text-amber-400",
      };
    }
    return {
      badgeText: "Low Margin",
      badgeClass: "bg-red-100 text-red-700 border-red-300 dark:bg-red-950 dark:text-red-300 dark:border-red-800",
      lightBg: "bg-red-50",
      darkBg: "dark:bg-slate-800",
      color: "text-red-600 dark:text-red-400",
    };
  })();

  // Top-Performing Vendor Leaderboard calculation (TC-0087)
  const vendorLeaderboard = useMemo(() => {
    const userMap: Record<number, string> = {};
    users.forEach((u) => {
      if (u?.id) userMap[u.id] = u.name;
    });

    const cartMap: Record<number, { name: string; vendorName?: string }> = {};
    carts.forEach((c) => {
      if (c?.id) cartMap[c.id] = { name: c.name, vendorName: c.vendorName };
    });

    const vendorStats: Record<
      string,
      { vendorId: string; name: string; cartName: string; totalRevenue: number; totalQty: number; txnCount: number }
    > = {};

    const todayIso = today.toISOString().split("T")[0];

    cleanSales.forEach((s) => {
      const sDate = s.date ? s.date.split("T")[0] : "";
      if (vendorPeriodFilter === "current") {
        const isMatch =
          reportType === "daily" ? sDate === todayIso
          : reportType === "custom" ? (sDate >= customStartDate && sDate <= customEndDate)
          : true;
        if (!isMatch) return;
      }

      const vId = s.userId ? String(s.userId) : (s.cartId ? `cart-${s.cartId}` : "direct");
      const vName = s.userId && userMap[s.userId]
        ? userMap[s.userId]
        : (s.cartId && cartMap[s.cartId]?.vendorName)
        ? cartMap[s.cartId].vendorName!
        : (s.userId ? `Vendor #${s.userId}` : directVendorFallback);

      const cartName = s.cartId && cartMap[s.cartId] ? cartMap[s.cartId].name : "Standard Cart";

      if (!vendorStats[vId]) {
        vendorStats[vId] = { vendorId: vId, name: vName, cartName, totalRevenue: 0, totalQty: 0, txnCount: 0 };
      }
      vendorStats[vId].totalRevenue += Number(s.total || 0);
      vendorStats[vId].totalQty += Number(s.quantity || 0);
      vendorStats[vId].txnCount += 1;
    });

    return Object.values(vendorStats).sort((a, b) => b.totalRevenue - a.totalRevenue);
  }, [users, carts, cleanSales, reportType, today, vendorPeriodFilter]);

  // Spatial Quadrant and Territory Revenue Aggregation
  const areaRevenueData = useMemo(() => {
    const areaStats: Record<
      string,
      { areaName: string; quadrantKey: string; revenue: number; txnCount: number; unitsSold: number; carts: Set<string> }
    > = {};

    cleanSales.forEach((s) => {
      const matchingLoc = locationHistory.find(
        (l) => l.userId === s.userId || (s.cartId && l.id === s.cartId)
      );

      let quadrantKey = matchingLoc?.quadrantKey;
      let rawLocation = matchingLoc?.location;

      const numLat = Number(matchingLoc?.lat);
      const numLng = Number(matchingLoc?.lng);
      const hasCoords = Number.isFinite(numLat) && Number.isFinite(numLng) && numLat !== 0 && numLng !== 0;

      if (!quadrantKey && hasCoords) {
        quadrantKey = getQuadrantKey(numLat, numLng);
      }

      if (quadrantKey && (quadrantKey.includes("NaN") || quadrantKey.toLowerCase().includes("offline"))) {
        quadrantKey = "";
      }

      let areaName = resolveLocationName(
        rawLocation,
        hasCoords ? numLat : undefined,
        hasCoords ? numLng : undefined,
        quadrantKey
      );

      if (!areaName || areaName.toLowerCase() === "live gps" || areaName.toLowerCase() === "unknown" || areaName.toLowerCase() === "unknown location") {
        if (quadrantKey) {
          areaName = getQuadrantLabel(quadrantKey);
        } else if (s.cartId === 2) {
          areaName = "Bacolod South";
          quadrantKey = "Q1406";
        } else if (s.cartId === 3) {
          areaName = "Talisay City Area";
          quadrantKey = "Q2007";
        } else {
          areaName = "Bacolod Central";
          quadrantKey = "Q1605";
        }
      } else if (areaName.toLowerCase() === "offline") {
        areaName = "Offline (Direct Cart Sales)";
        quadrantKey = "";
      }

      const key = areaName;
      if (!areaStats[key]) {
        areaStats[key] = {
          areaName,
          quadrantKey: quadrantKey || "",
          revenue: 0,
          txnCount: 0,
          unitsSold: 0,
          carts: new Set<string>(),
        };
      }
      areaStats[key].revenue += Number(s.total || 0);
      areaStats[key].txnCount += 1;
      areaStats[key].unitsSold += Number(s.quantity || 0);
      if (s.cartId) {
        const resolvedName = s.cartName || (carts || []).find((c: any) => Number(c.id) === Number(s.cartId) || Number(c.assignedCartId) === Number(s.cartId))?.name || `Cart #${s.cartId}`;
        areaStats[key].carts.add(resolvedName);
      }
    });

    const totalRev = Object.values(areaStats).reduce((sum, a) => sum + a.revenue, 0) || 1;

    return Object.values(areaStats)
      .map((a) => ({
        ...a,
        cartCount: Math.max(1, a.carts.size),
        percentage: ((a.revenue / totalRev) * 100).toFixed(1),
      }))
      .sort((a, b) => b.revenue - a.revenue);
  }, [cleanSales, locationHistory, carts]);

  // Product Sales & Performance Breakdown calculation (TC-0045, TC-0050)
  const productSalesBreakdown = useMemo(() => {
    const invMap: Record<string, { category: string; isActive?: boolean }> = {};
    (inventory || []).forEach((i) => {
      invMap[i.name.toLowerCase().trim()] = { category: i.category, isActive: (i as any).isActive !== false };
    });

    const map: Record<string, { name: string; category: string; unitsSold: number; txnCount: number; revenue: number; isActive: boolean }> = {};

    cleanSales.forEach((s) => {
      const pName = (s.product || "Unknown Product").trim();
      const pKey = pName.toLowerCase();
      const invInfo = invMap[pKey];
      const category = invInfo?.category || "siomai";
      const isActive = invInfo ? invInfo.isActive : false;

      if (!map[pKey]) {
        map[pKey] = {
          name: pName,
          category,
          unitsSold: 0,
          txnCount: 0,
          revenue: 0,
          isActive: isActive !== false,
        };
      }
      map[pKey].unitsSold += Number(s.quantity || 1);
      map[pKey].txnCount += 1;
      map[pKey].revenue += Number(s.total || 0);
    });

    return Object.values(map).sort((a, b) => b.revenue - a.revenue);
  }, [cleanSales, inventory]);

  // Forecasting: compare last 7 days vs previous 7 days
  const forecastMeta = useMemo(() => {
    const curDate = new Date();
    const last7 = Array.from({ length: 7 }).map((_, i) => {
      const d = new Date(curDate); d.setDate(curDate.getDate() - i);
      return dayMapSales[d.toISOString().split('T')[0]] || 0;
    }).reduce((a, b) => a + b, 0);
    const prev7 = Array.from({ length: 7 }).map((_, i) => {
      const d = new Date(curDate); d.setDate(curDate.getDate() - 7 - i);
      return dayMapSales[d.toISOString().split('T')[0]] || 0;
    }).reduce((a, b) => a + b, 0);
    const avgLast7 = last7 / 7;
    const growthPct = prev7 > 0 ? ((last7 - prev7) / prev7) * 100 : 0;
    let outcome: 'increase' | 'maintain' | 'decrease';
    let recommendation: string;
    let nextForecast: number;
    if (growthPct > 5) {
      outcome = 'increase';
      recommendation = 'Increase by 10%';
      nextForecast = avgLast7 * 1.1;
    } else if (growthPct < -5) {
      outcome = 'decrease';
      recommendation = 'Decrease';
      nextForecast = avgLast7 * 0.9;
    } else {
      outcome = 'maintain';
      recommendation = 'Maintain';
      nextForecast = avgLast7;
    }
    return { outcome, recommendation, growthPct, last7, prev7, avgLast7, nextForecast };
  }, [dayMapSales]);

  if (!isAdmin) return <AccessDenied pageName="Reports" />;

  // Print function — Opens a dedicated, modern executive printable audit view with brand logo
  const handlePrint = () => {
    const reportTitle = `BCD Siomai — ${reportType.charAt(0).toUpperCase() + reportType.slice(1)} Report`;
    const today = new Date().toLocaleDateString("en-PH", { year: "numeric", month: "long", day: "numeric" });
    const origin = window.location.origin;

    const printWindow = window.open("", "_blank", "width=1000,height=850");
    if (!printWindow) {
      toast.error("Popup blocked by browser. Please allow popups to open the printable view.");
      return;
    }

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <base href="${origin}/">
  <title>${reportTitle}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      color: #0f172a;
      background: #f8fafc;
      padding: 24px;
      font-size: 12px;
      line-height: 1.5;
      -webkit-font-smoothing: antialiased;
    }
    .no-print {
      display: flex;
      align-items: center;
      justify-content: space-between;
      background: #0f172a;
      color: #ffffff;
      padding: 12px 20px;
      margin-bottom: 24px;
      border-radius: 10px;
      box-shadow: 0 4px 16px rgba(15, 23, 42, 0.15);
      font-family: inherit;
    }
    .preview-info {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .live-dot {
      width: 10px;
      height: 10px;
      background: #22c55e;
      border-radius: 50%;
      box-shadow: 0 0 10px #22c55e;
      display: inline-block;
    }
    .preview-title {
      font-size: 13px;
      font-weight: 700;
      letter-spacing: 0.03em;
    }
    .preview-subtitle {
      font-size: 12px;
      color: #94a3b8;
    }
    .no-print-actions {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .no-print button {
      cursor: pointer;
      font-family: inherit;
      font-size: 12px;
      font-weight: 600;
      padding: 8px 18px;
      border-radius: 8px;
      transition: all 0.2s;
    }
    .btn-print {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      background: #ea580c;
      color: #ffffff;
      border: 1px solid #c2410c;
      box-shadow: 0 2px 6px rgba(234, 88, 12, 0.35);
    }
    .btn-print:hover {
      background: #c2410c;
    }
    .btn-close {
      background: #334155;
      color: #ffffff;
      border: 1px solid #475569;
    }
    .btn-close:hover {
      background: #475569;
    }
    .paper-sheet {
      background: #ffffff;
      max-width: 920px;
      margin: 0 auto;
      padding: 40px;
      border-radius: 12px;
      border: 1px solid #e2e8f0;
      box-shadow: 0 4px 24px rgba(15, 23, 42, 0.06);
    }
    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 18px;
      margin-bottom: 24px;
    }
    .header-left {
      display: flex;
      align-items: center;
      gap: 16px;
    }
    .logo-container {
      width: 68px;
      height: 68px;
      flex-shrink: 0;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 12px;
      padding: 4px;
      display: flex;
      align-items: center;
      justify-content: center;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.04);
    }
    .brand-logo {
      width: 100%;
      height: 100%;
      object-fit: contain;
      border-radius: 8px;
    }
    .brand-text {
      display: flex;
      flex-direction: column;
    }
    .company-badge {
      font-size: 11px;
      font-weight: 800;
      color: #ea580c;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      margin-bottom: 2px;
    }
    .report-title {
      font-size: 22px;
      font-weight: 800;
      color: #0f172a;
      letter-spacing: -0.02em;
      margin-bottom: 4px;
    }
    .report-meta {
      font-size: 11px;
      color: #64748b;
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .meta-item strong {
      color: #334155;
    }
    .meta-dot {
      color: #cbd5e1;
    }
    .header-right {
      text-align: right;
      flex-shrink: 0;
    }
    .doc-badge {
      display: inline-block;
      background: #f1f5f9;
      color: #0f172a;
      border: 1px solid #cbd5e1;
      padding: 6px 14px;
      border-radius: 6px;
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 0.06em;
      text-transform: uppercase;
    }
    .doc-sub {
      font-size: 10px;
      color: #64748b;
      margin-top: 4px;
      font-weight: 600;
    }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(5, 1fr);
      gap: 12px;
      margin-bottom: 28px;
    }
    .kpi-card {
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      padding: 12px 14px;
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.03);
    }
    .card-sales { border-top: 3px solid #ea580c; }
    .card-expenses { border-top: 3px solid #64748b; }
    .card-damage { border-top: 3px solid #ef4444; }
    .card-profit { border-top: 3px solid #16a34a; }
    .card-profit-loss { border-top: 3px solid #dc2626; }
    .card-margin { border-top: 3px solid #0284c7; }
    .card-margin-loss { border-top: 3px solid #dc2626; }
    .kpi-label {
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: #64748b;
      margin-bottom: 5px;
    }
    .kpi-value {
      font-size: 16px;
      font-weight: 800;
      color: #0f172a;
      font-variant-numeric: tabular-nums;
      margin-bottom: 2px;
      white-space: nowrap;
    }
    .kpi-sub {
      font-size: 9.5px;
      color: #94a3b8;
      font-weight: 500;
    }
    .text-red { color: #dc2626 !important; }
    .text-green { color: #16a34a !important; }
    .text-blue { color: #0284c7 !important; }
    .section-header {
      font-size: 12px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: #0f172a;
      border-bottom: 1.5px solid #cbd5e1;
      padding-bottom: 6px;
      margin-top: 24px;
      margin-bottom: 12px;
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .table-container {
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      overflow: hidden;
      margin-bottom: 24px;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 11.5px;
    }
    th {
      background: #f8fafc;
      color: #475569;
      font-weight: 700;
      text-transform: uppercase;
      font-size: 10px;
      letter-spacing: 0.05em;
      padding: 10px 14px;
      border-bottom: 1px solid #cbd5e1;
      text-align: left;
    }
    th.text-right, td.text-right { text-align: right; }
    th.text-center, td.text-center { text-align: center; }
    td {
      padding: 9px 14px;
      border-bottom: 1px solid #f1f5f9;
      color: #1e293b;
      font-variant-numeric: tabular-nums;
    }
    tbody tr:nth-child(even) {
      background: #fafbfc;
    }
    tbody tr:last-child td {
      border-bottom: none;
    }
    tfoot td {
      background: #f8fafc;
      font-weight: 800;
      border-top: 2px solid #0f172a;
      border-bottom: 2px solid #0f172a;
      color: #0f172a;
      padding: 11px 14px;
      font-size: 12px;
    }
    .audit-signoff {
      display: flex;
      justify-content: space-between;
      gap: 40px;
      margin-top: 36px;
      margin-bottom: 24px;
    }
    .signoff-box {
      flex: 1;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 16px 20px;
    }
    .signoff-title {
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: #64748b;
      margin-bottom: 30px;
    }
    .signoff-line {
      border-bottom: 1px solid #94a3b8;
      margin-bottom: 8px;
    }
    .signoff-name {
      font-size: 12px;
      font-weight: 700;
      color: #0f172a;
    }
    .signoff-role {
      font-size: 10.5px;
      color: #64748b;
    }
    .footer {
      margin-top: 24px;
      padding-top: 12px;
      border-top: 1px solid #e2e8f0;
      font-size: 10px;
      color: #64748b;
      display: flex;
      justify-content: space-between;
      align-items: center;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .footer-sep {
      margin: 0 8px;
      color: #cbd5e1;
    }
    @media print {
      body {
        padding: 0 !important;
        background: #ffffff !important;
        color: #000000 !important;
      }
      .no-print {
        display: none !important;
      }
      .paper-sheet {
        box-shadow: none !important;
        border: none !important;
        padding: 0 !important;
        max-width: 100% !important;
      }
      @page {
        margin: 12mm 14mm;
        size: A4 portrait;
      }
      .kpi-card {
        border: 1px solid #cbd5e1 !important;
        box-shadow: none !important;
        page-break-inside: avoid;
      }
      table, tr, td, th {
        page-break-inside: avoid;
      }
      .audit-signoff {
        page-break-inside: avoid;
      }
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
  </style>
</head>
<body>
  <div class="no-print">
    <div class="preview-info">
      <span class="live-dot"></span>
      <div>
        <div class="preview-title">PRINT PREVIEW: ${reportTitle.toUpperCase()}</div>
        <div class="preview-subtitle">Standard A4 Portrait · Ready for Physical Printing or PDF Export</div>
      </div>
    </div>
    <div class="no-print-actions">
      <button class="btn-print" onclick="window.print()">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 6 2 18 2 18 9"></polyline><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path><rect x="6" y="14" width="12" height="8"></rect></svg>
        Print Report
      </button>
      <button class="btn-close" onclick="window.close()">Close</button>
    </div>
  </div>

  <div class="paper-sheet">
    <div class="header">
      <div class="header-left">
        <div class="logo-container">
          <img 
            src="${origin}/siomai-logo.png" 
            alt="BCD Siomai Logo" 
            class="brand-logo" 
            onerror="this.onerror=null; this.src='${origin}/logo.png';" 
          />
        </div>
        <div class="brand-text">
          <div class="company-badge">BCD Siomai Management System</div>
          <h1 class="report-title">${reportTitle}</h1>
          <div class="report-meta">
            <span class="meta-item"><strong>Generated:</strong> ${today}</span>
            <span class="meta-dot">·</span>
            <span class="meta-item"><strong>Authorized Admin:</strong> ${ownerDisplayName}</span>
            <span class="meta-dot">·</span>
            <span class="meta-item"><strong>Designation:</strong> ${currentUser?.title || "Owner / Administrator"}</span>
          </div>
        </div>
      </div>
      <div class="header-right">
        <div class="doc-badge">Official Audit Report</div>
        <div class="doc-sub">Verified System Record</div>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-card card-sales">
        <div class="kpi-label">Total Sales</div>
        <div class="kpi-value">₱${totalSales.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
        <div class="kpi-sub">Gross POS Revenue</div>
      </div>
      <div class="kpi-card card-expenses">
        <div class="kpi-label">Operating Expenses</div>
        <div class="kpi-value">₱${operatingExpenses.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
        <div class="kpi-sub">Total Overheads</div>
      </div>
      <div class="kpi-card card-damage">
        <div class="kpi-label">Damaged Loss</div>
        <div class="kpi-value ${periodDamageLoss > 0 ? 'text-red' : ''}">₱${periodDamageLoss.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
        <div class="kpi-sub">Inventory Spoilage</div>
      </div>
      <div class="kpi-card ${netProfit >= 0 ? 'card-profit' : 'card-profit-loss'}">
        <div class="kpi-label">Net Profit</div>
        <div class="kpi-value ${netProfit >= 0 ? 'text-green' : 'text-red'}">
          ${netProfit > 0 ? '+' : netProfit < 0 ? '-' : ''}₱${Math.abs(netProfit).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
        </div>
        <div class="kpi-sub">Sales - Total Expenses</div>
      </div>
      <div class="kpi-card ${Number(netMargin) >= 0 ? 'card-margin' : 'card-margin-loss'}">
        <div class="kpi-label">Profit Margin</div>
        <div class="kpi-value ${Number(netMargin) >= 0 ? 'text-blue' : 'text-red'}">${netMargin}%</div>
        <div class="kpi-sub">Return on Sales</div>
      </div>
    </div>

    <div class="section-header">1. Financial Performance Breakdown</div>
    <div class="table-container">
      <table>
        <thead>
          <tr>
            <th>Period</th>
            <th class="text-right">Sales</th>
            <th class="text-right">Expenses</th>
            <th class="text-right">Net Profit</th>
            <th class="text-right">Margin</th>
          </tr>
        </thead>
        <tbody>
          ${chartData.map((row) => {
            const profit = row.sales - (row.expenses || 0);
            const margin = row.sales > 0 ? `${((profit / row.sales) * 100).toFixed(1)}%` : (row.expenses || 0) > 0 ? "—" : "0.0%";
            const profitSign = profit > 0 ? "+" : profit < 0 ? "-" : "";
            const profitColor = profit > 0 ? 'color: #16a34a;' : profit < 0 ? 'color: #dc2626;' : 'color: #64748b;';
            return `<tr>
              <td><strong>${row.label}</strong></td>
              <td class="text-right">₱${row.sales.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
              <td class="text-right">₱${(row.expenses || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
              <td class="text-right" style="font-weight: 700; ${profitColor}">
                ${profitSign}₱${Math.abs(profit).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </td>
              <td class="text-right" style="font-weight: 600;">${margin}</td>
            </tr>`;
          }).join("")}
        </tbody>
        <tfoot>
          <tr>
            <td>TOTAL SUMMARY</td>
            <td class="text-right">₱${totalSales.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
            <td class="text-right">₱${totalExpenses.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
            <td class="text-right" style="${netProfit > 0 ? 'color: #16a34a;' : netProfit < 0 ? 'color: #dc2626;' : 'color: #64748b;'}">
              ${netProfit > 0 ? "+" : netProfit < 0 ? "-" : ""}₱${Math.abs(netProfit).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </td>
            <td class="text-right">${netMargin}%</td>
          </tr>
        </tfoot>
      </table>
    </div>

    ${vendorLeaderboard.length > 0 ? `
      <div class="section-header">2. Vendor Performance Rankings</div>
      <div class="table-container">
        <table>
          <thead>
            <tr>
              <th style="width: 70px;">Rank</th>
              <th>Vendor Name</th>
              <th class="text-center">Orders</th>
              <th class="text-center">Units Sold</th>
              <th class="text-right">Revenue</th>
            </tr>
          </thead>
          <tbody>
            ${vendorLeaderboard.slice(0, 10).map((v, i) => `
              <tr>
                <td><strong>#${i + 1}</strong></td>
                <td><strong>${v.name}</strong></td>
                <td class="text-center">${v.txnCount}</td>
                <td class="text-center">${v.totalQty}</td>
                <td class="text-right" style="font-weight: 700;">₱${v.totalRevenue.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
    ` : ''}

    <div class="audit-signoff" style="justify-content: flex-end;">
      <div class="signoff-box" style="min-width: 280px;">
        <div class="signoff-title">PREPARED & CERTIFIED CORRECT BY:</div>
        <div class="signoff-line"></div>
        <div class="signoff-name">${ownerDisplayName}</div>
        <div class="signoff-role">${currentUser?.title || "Owner / General Manager"} · BCD Siomai House</div>
      </div>
    </div>

    <div class="footer">
      <div>
        <span>BCD Siomai Management System</span>
        <span class="footer-sep">·</span>
        <span>${ownerDisplayName} (${currentUser?.title || "Owner"})</span>
        <span class="footer-sep">·</span>
        <span>Official Executive Audit Copy</span>
      </div>
      <div>
        <span>Confidential</span>
      </div>
    </div>
  </div>
</body>
</html>`;

    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
    printWindow.focus();
    setTimeout(() => {
      printWindow.print();
    }, 500);
  };

  // Dedicated PDF generation and download via jsPDF + autoTable
  const handleDownloadPDF = async () => {
    setDownloadingPdf(true);
    try {
      const doc = new jsPDF({
        orientation: "portrait",
        unit: "mm",
        format: "a4",
      });

      const todayStr = new Date().toLocaleDateString("en-PH", {
        year: "numeric",
        month: "long",
        day: "numeric",
      });
      const reportTitle = `BCD Siomai — ${reportType.charAt(0).toUpperCase() + reportType.slice(1)} Performance Report`;

      // Try loading logo for PDF header
      let hasLogo = false;
      try {
        const logoImg = await new Promise<HTMLImageElement | null>((resolve) => {
          const img = new Image();
          img.crossOrigin = "anonymous";
          img.onload = () => resolve(img);
          img.onerror = () => resolve(null);
          img.src = `${window.location.origin}/logo.png`;
        });
        if (logoImg) {
          doc.addImage(logoImg, "PNG", 14, 12, 16, 17.7);
          hasLogo = true;
        }
      } catch (e) {
        hasLogo = false;
      }

      const textStartX = hasLogo ? 34 : 14;

      // Header
      doc.setFont("helvetica", "bold");
      doc.setFontSize(13);
      doc.setTextColor(15, 23, 42);
      doc.text("BCD SIOMAI MANAGEMENT SYSTEM", textStartX, 18);

      doc.setFontSize(10.5);
      doc.setTextColor(30, 41, 59);
      doc.text(reportTitle.toUpperCase(), textStartX, 24);

      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      doc.text(`GENERATED: ${todayStr.toUpperCase()} · OWNER/ADMIN: ${ownerDisplayName.toUpperCase()}`, textStartX, 29);

      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.5);
      doc.line(14, 33, 196, 33);

      // KPI Summary Cards (5 Columns)
      const boxY = 37;
      const boxW = 33.6;
      const boxH = 16;
      const gap = 3.5;

      // Card 1: Sales
      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.3);
      doc.roundedRect(14, boxY, boxW, boxH, 1.5, 1.5, "FD");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(6.5);
      doc.setTextColor(100, 116, 139);
      doc.text("TOTAL SALES", 16, boxY + 5);
      doc.setFontSize(8.5);
      doc.setTextColor(15, 23, 42);
      doc.text(`PHP ${totalSales.toLocaleString()}`, 16, boxY + 11.5);

      // Card 2: Operating Expenses
      const x2 = 14 + boxW + gap;
      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(x2, boxY, boxW, boxH, 1.5, 1.5, "FD");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(6.5);
      doc.setTextColor(100, 116, 139);
      doc.text("OPERATING EXP.", x2 + 2, boxY + 5);
      doc.setFontSize(8.5);
      doc.setTextColor(15, 23, 42);
      doc.text(`PHP ${operatingExpenses.toLocaleString()}`, x2 + 2, boxY + 11.5);

      // Card 3: Damaged Goods Loss
      const x3 = x2 + boxW + gap;
      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(x3, boxY, boxW, boxH, 1.5, 1.5, "FD");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(6.5);
      doc.setTextColor(100, 116, 139);
      doc.text("DAMAGED LOSS", x3 + 2, boxY + 5);
      doc.setFontSize(8.5);
      doc.setTextColor(185, 28, 28);
      doc.text(`PHP ${periodDamageLoss.toLocaleString()}`, x3 + 2, boxY + 11.5);

      // Card 4: Net Profit
      const x4 = x3 + boxW + gap;
      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(x4, boxY, boxW, boxH, 1.5, 1.5, "FD");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(6.5);
      doc.setTextColor(100, 116, 139);
      doc.text("NET PROFIT", x4 + 2, boxY + 5);
      doc.setFontSize(8.5);
      if (netProfit >= 0) {
        doc.setTextColor(22, 163, 74);
      } else {
        doc.setTextColor(185, 28, 28);
      }
      doc.text(`${netProfit >= 0 ? "+" : "-"}PHP ${Math.abs(netProfit).toLocaleString()}`, x4 + 2, boxY + 11.5);

      // Card 5: Margin
      const x5 = x4 + boxW + gap;
      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(x5, boxY, boxW, boxH, 1.5, 1.5, "FD");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(6.5);
      doc.setTextColor(100, 116, 139);
      doc.text("PROFIT MARGIN", x5 + 2, boxY + 5);
      doc.setFontSize(8.5);
      doc.setTextColor(2, 132, 199);
      doc.text(`${netMargin}%`, x5 + 2, boxY + 11.5);

      // Financial Breakdown Table
      doc.setFont("helvetica", "bold");
      doc.setFontSize(9.5);
      doc.setTextColor(15, 23, 42);
      doc.text("1. Financial Performance Breakdown", 14, 60);

      const tableRows = chartData.map((row) => {
        const profit = row.sales - (row.expenses || 0);
        const margin = row.sales > 0 ? `${((profit / row.sales) * 100).toFixed(1)}%` : (row.expenses || 0) > 0 ? "—" : "0.0%";
        const profitSign = profit > 0 ? "+" : profit < 0 ? "-" : "";
        return [
          row.label,
          `PHP ${row.sales.toLocaleString()}`,
          `PHP ${(row.expenses || 0).toLocaleString()}`,
          `${profitSign}PHP ${Math.abs(profit).toLocaleString()}`,
          margin,
        ];
      });

      const tableFoot = [
        [
          "TOTAL",
          `PHP ${totalSales.toLocaleString()}`,
          `PHP ${totalExpenses.toLocaleString()}`,
          `${netProfit >= 0 ? "+" : "-"}PHP ${Math.abs(netProfit).toLocaleString()}`,
          `${netMargin}%`,
        ],
      ];

      autoTable(doc, {
        startY: 64,
        head: [["Period", "Sales", "Expenses", "Net Profit", "Margin"]],
        body: tableRows,
        foot: tableFoot,
        theme: "plain",
        headStyles: {
          fillColor: [248, 250, 252],
          textColor: [71, 85, 105],
          font: "helvetica",
          fontStyle: "bold",
          fontSize: 8,
          halign: "left",
          lineWidth: { top: 0.3, bottom: 0.3 },
          lineColor: [203, 213, 225],
        },
        footStyles: {
          fillColor: [248, 250, 252],
          textColor: [15, 23, 42],
          font: "helvetica",
          fontStyle: "bold",
          fontSize: 8,
          lineWidth: { top: 0.3, bottom: 0.6 },
          lineColor: [15, 23, 42],
        },
        styles: {
          font: "helvetica",
          fontSize: 7.5,
          cellPadding: 2.5,
          textColor: [30, 41, 59],
          lineWidth: { bottom: 0.1 },
          lineColor: [226, 232, 240],
        },
        columnStyles: {
          0: { cellWidth: 50, halign: "left" },
          1: { halign: "right" },
          2: { halign: "right" },
          3: { halign: "right", fontStyle: "bold" },
          4: { halign: "right" },
        },
      });

      // Vendor Leaderboard Table (if available)
      if (vendorLeaderboard.length > 0) {
        const lastY = (doc as any).lastAutoTable?.finalY || 140;
        let startVendorY = lastY + 10;
        if (startVendorY > 230) {
          doc.addPage();
          startVendorY = 20;
        }

        doc.setFont("helvetica", "bold");
        doc.setFontSize(9.5);
        doc.setTextColor(15, 23, 42);
        doc.text("2. Vendor Performance Rankings", 14, startVendorY);

        const vendorRows = vendorLeaderboard.slice(0, 10).map((v, i) => [
          `#${i + 1}`,
          v.name,
          String(v.txnCount),
          String(v.totalQty),
          `PHP ${v.totalRevenue.toLocaleString()}`,
        ]);

        autoTable(doc, {
          startY: startVendorY + 4,
          head: [["Rank", "Vendor Name", "Orders", "Units Sold", "Total Revenue"]],
          body: vendorRows,
          theme: "plain",
          headStyles: {
            fillColor: [248, 250, 252],
            textColor: [71, 85, 105],
            font: "helvetica",
            fontStyle: "bold",
            fontSize: 8,
            lineWidth: { top: 0.3, bottom: 0.3 },
            lineColor: [203, 213, 225],
          },
          styles: {
            font: "helvetica",
            fontSize: 7.5,
            cellPadding: 2.5,
            textColor: [30, 41, 59],
            lineWidth: { bottom: 0.1 },
            lineColor: [226, 232, 240],
          },
          columnStyles: {
            0: { cellWidth: 18, halign: "center", fontStyle: "bold" },
            1: { halign: "left" },
            2: { cellWidth: 26, halign: "center" },
            3: { cellWidth: 26, halign: "center" },
            4: { halign: "right", fontStyle: "bold" },
          },
        });
      }

      // Page Footers
      const pageCount = (doc.internal as any).getNumberOfPages();
      for (let i = 1; i <= pageCount; i++) {
        doc.setPage(i);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7.5);
        doc.setTextColor(100, 116, 139);
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.3);
        doc.line(14, 285, 196, 285);
        doc.text("BCD SIOMAI MANAGEMENT SYSTEM · CONFIDENTIAL EXECUTIVE AUDIT REPORT", 14, 290);
        doc.text(`PAGE ${i} OF ${pageCount}`, 196, 290, { align: "right" });
      }

      const fileName = `BCD_Siomai_${reportType.toUpperCase()}_Report_${new Date().toISOString().split("T")[0]}.pdf`;
      doc.save(fileName);
      toast.success("PDF report generated and downloaded successfully.");
    } catch (err: any) {
      console.error("PDF generation failed:", err);
      toast.error(`Failed to generate PDF: ${err.message || "Unknown error"}`);
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleExportCSV = () => {
    const userMap: Record<number, string> = {};
    users.forEach((u) => { if (u?.id) userMap[u.id] = u.name; });

    const cartMap: Record<number, { name: string; vendorName?: string }> = {};
    carts.forEach((c) => {
      if (c?.id) cartMap[c.id] = { name: c.name, vendorName: c.vendorName };
    });

    const headers = ["Date", "Cart", "Vendor", "Amount", "Product", "Quantity", "Payment Method"];
    const rows = cleanSales.map((s) => {
      const dateStr = s.date ? s.date.replace("T", " ").slice(0, 16) : new Date().toISOString().slice(0, 16);
      const cartName = s.cartId ? (cartMap[s.cartId]?.name || `Cart #${s.cartId}`) : "Main Cart";
      const vendorName = s.userId ? (userMap[s.userId] || `Vendor #${s.userId}`) : (s.cartId && cartMap[s.cartId]?.vendorName ? cartMap[s.cartId]?.vendorName! : directVendorFallback);
      const amount = Number(s.total || 0).toFixed(2);
      const product = `"${(s.product || "").replace(/"/g, '""')}"`;
      const quantity = s.quantity || 1;
      const payment = s.paymentType || "cash";
      return [dateStr, `"${cartName}"`, `"${vendorName}"`, amount, product, quantity, payment];
    });

    const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `BCD_Siomai_Sales_Transactions_${new Date().toISOString().split("T")[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="p-4 sm:p-6 space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-xl font-bold text-gray-800 dark:text-white">Reports</h2>
          <p className="text-sm text-gray-400 dark:text-gray-500">Generate and export business performance reports</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <div className="flex items-center gap-1 bg-gray-100 dark:bg-slate-800 p-1 rounded-xl shrink-0">
            <button
              type="button"
              onClick={() => setMobileView("cards")}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                mobileView === "cards" ? "bg-white dark:bg-slate-900 text-gray-800 dark:text-white shadow" : "text-gray-500 dark:text-gray-400"
              }`}
            >
              Cards
            </button>
            <button
              type="button"
              onClick={() => setMobileView("table")}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                mobileView === "table" ? "bg-white dark:bg-slate-900 text-gray-800 dark:text-white shadow" : "text-gray-500 dark:text-gray-400"
              }`}
            >
              Table
            </button>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap sm:flex-nowrap">
            <button
              onClick={handlePrint}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-gray-700 hover:bg-gray-800 text-white text-xs font-medium transition-colors shadow-xs shrink-0"
              title="Open printable view"
            >
              <Printer className="w-4 h-4" />
              <span className="hidden sm:inline">Print</span>
            </button>
            <button
              onClick={handleDownloadPDF}
              disabled={downloadingPdf}
              className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-semibold transition-colors shadow-xs shrink-0"
              title="Download formatted executive PDF report"
            >
              {downloadingPdf ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
              <span>{downloadingPdf ? "Generating..." : "Download PDF"}</span>
            </button>
            <button
              onClick={handleExportCSV}
              className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-green-600 hover:bg-green-700 text-white text-xs font-semibold transition-colors shadow-xs shrink-0"
              title="Export detailed sales transactions with Date, Cart, Vendor, Amount"
            >
              <Download className="w-4 h-4" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>
      </div>

      {/* Report Type Tabs & Custom Calendar Filter */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="bg-white dark:bg-slate-900 rounded-xl p-1 border border-gray-200 dark:border-slate-800 grid grid-cols-4 sm:flex sm:w-fit gap-1 w-full sm:w-auto shadow-xs">
          {(["daily", "weekly", "monthly", "custom"] as ReportType[]).map((type) => (
            <button
              key={type}
              onClick={() => setReportType(type)}
              className={`flex items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-4 py-1.5 rounded-lg text-xs font-semibold capitalize transition-all ${
                reportType === type ? "bg-orange-600 text-white shadow-xs" : "text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white"
              }`}
            >
              <Calendar className="w-3.5 h-3.5 shrink-0" />
              <span>{type}</span>
            </button>
          ))}
        </div>

        {reportType === "custom" && (
          <div className="flex flex-wrap items-center gap-2 bg-white dark:bg-slate-900 px-3 py-1.5 rounded-xl border border-gray-200 dark:border-slate-800 text-xs shadow-xs animate-in fade-in duration-200">
            <span className="font-semibold text-gray-600 dark:text-gray-400">Date Range:</span>
            <input
              id="reports-input-1"
              name="reports_input_1"
              type="date"
              value={customStartDate}
              onChange={(e) => setCustomStartDate(e.target.value)}
              className="px-2 py-1 rounded-md border border-gray-300 dark:border-slate-700 bg-gray-50 dark:bg-slate-800 text-gray-800 dark:text-gray-200 text-xs focus:ring-1 focus:ring-orange-500 outline-none"
            />
            <span className="text-gray-400 font-medium">to</span>
            <input
              id="reports-input-2"
              name="reports_input_2"
              type="date"
              value={customEndDate}
              onChange={(e) => setCustomEndDate(e.target.value)}
              className="px-2 py-1 rounded-md border border-gray-300 dark:border-slate-700 bg-gray-50 dark:bg-slate-800 text-gray-800 dark:text-gray-200 text-xs focus:ring-1 focus:ring-orange-500 outline-none"
            />
            <div className="flex items-center gap-1 ml-1 pl-2 border-l border-gray-200 dark:border-slate-700">
              <button
                type="button"
                onClick={() => {
                  const d = new Date();
                  d.setDate(d.getDate() - 7);
                  setCustomStartDate(d.toISOString().split("T")[0]);
                  setCustomEndDate(new Date().toISOString().split("T")[0]);
                }}
                className="px-2 py-0.5 rounded bg-gray-100 hover:bg-gray-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-[11px] font-medium text-gray-600 dark:text-gray-300"
              >
                7D
              </button>
              <button
                type="button"
                onClick={() => {
                  const d = new Date();
                  d.setDate(d.getDate() - 30);
                  setCustomStartDate(d.toISOString().split("T")[0]);
                  setCustomEndDate(new Date().toISOString().split("T")[0]);
                }}
                className="px-2 py-0.5 rounded bg-gray-100 hover:bg-gray-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-[11px] font-medium text-gray-600 dark:text-gray-300"
              >
                30D
              </button>
              <button
                type="button"
                onClick={() => {
                  const now = new Date();
                  const firstDay = new Date(now.getFullYear(), now.getMonth(), 1);
                  setCustomStartDate(firstDay.toISOString().split("T")[0]);
                  setCustomEndDate(now.toISOString().split("T")[0]);
                }}
                className="px-2 py-0.5 rounded bg-gray-100 hover:bg-gray-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-[11px] font-medium text-gray-600 dark:text-gray-300"
              >
                This Mo.
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Summary Cards (5-Column KPI Grid with Damaged Loss) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        {[
          {
            label: "Total Sales",
            value: `₱${totalSales.toLocaleString()}`,
            sub: `${reportType} period`,
            icon: TrendingUp,
            badgeBg: "bg-orange-50 dark:bg-orange-950/60 text-orange-600 dark:text-orange-400",
          },
          {
            label: "Operating Expenses",
            value: `₱${operatingExpenses.toLocaleString()}`,
            sub: "Excl. damages",
            icon: TrendingDown,
            badgeBg: "bg-red-50 dark:bg-red-950/60 text-red-600 dark:text-red-400",
          },
          {
            label: "Damaged & Expired Loss",
            value: `₱${periodDamageLoss.toLocaleString()}`,
            sub: `${periodDamageExpenses.length} damage entries`,
            icon: AlertTriangle,
            badgeBg: "bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400",
            valColor: periodDamageLoss > 0 ? "text-rose-600 dark:text-rose-400" : "text-gray-800 dark:text-white",
          },
          {
            label: "Net Profit",
            value: `${netProfit >= 0 ? "+" : ""}₱${netProfit.toLocaleString()}`,
            sub: "Sales - OpEx - Damages",
            icon: DollarSign,
            badgeBg: netProfit >= 0 ? "bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400" : "bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400",
            valColor: netProfit >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400",
          },
          {
            label: "Net Margin",
            value: `${netMargin}%`,
            sub: "Net / Sales",
            icon: FileText,
            badgeBg: "bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400",
            badge: marginMeta.badgeText,
            badgeClass: marginMeta.badgeClass,
          },
        ].map((c: any) => (
          <div key={c.label} className="bg-white dark:bg-slate-900 rounded-xl p-4 sm:p-5 border border-gray-200 dark:border-slate-800 flex flex-col justify-between shadow-xs">
            <div className="flex items-center justify-between mb-2.5 min-h-[36px]">
              <div className={`w-9 h-9 rounded-xl flex items-center justify-center ${c.badgeBg}`}>
                <c.icon className="w-4 h-4" />
              </div>
              {c.badge ? (
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${c.badgeClass}`}>
                  {c.badge}
                </span>
              ) : (
                <span className="text-xs text-gray-400 dark:text-gray-500">{c.sub}</span>
              )}
            </div>
            <div>
              <p className={`text-xl sm:text-2xl font-bold mt-1 leading-tight tracking-tight ${c.valColor || "text-gray-800 dark:text-white"}`}>{c.value}</p>
              <p className="text-sm font-semibold text-gray-600 dark:text-gray-400 mt-0.5">{c.label}</p>
              <p className="text-xs text-gray-400 dark:text-gray-500 mt-0.5">{c.sub}</p>
            </div>
          </div>
        ))}
      </div>

      {/* Charts Header with Hide/View Toggle */}
      <div className="flex items-center justify-between">
        <div>
          <h3 className="font-semibold text-gray-800 dark:text-white text-sm">Visual Trends & Profit Analysis</h3>
          <p className="text-xs text-gray-400 dark:text-gray-500">Revenue, cost comparison, and net profit over time</p>
        </div>
        <button
          type="button"
          onClick={toggleReportCharts}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gray-100 dark:bg-slate-800 text-xs font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-slate-700 transition-colors"
          title={showReportCharts ? "Hide charts to reduce system lag" : "View charts"}
        >
          {showReportCharts ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          <span>{showReportCharts ? "Hide Charts" : "View Charts"}</span>
        </button>
      </div>

      {showReportCharts ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-white dark:bg-slate-900 rounded-xl p-5 border border-gray-200 dark:border-slate-800">
            <h3 className="font-semibold text-gray-800 dark:text-white mb-1 capitalize">{reportType} Sales vs Expenses</h3>
            <p className="text-xs text-gray-400 dark:text-gray-500 mb-4">Revenue and cost comparison</p>
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke={isDark ? "#475569" : "#f3f4f6"} />
                <XAxis dataKey="label" tick={{ fontSize: 10, fill: isDark ? "#9ca3af" : "#9ca3af" }} />
                <YAxis tick={{ fontSize: 10, fill: isDark ? "#9ca3af" : "#9ca3af" }} tickFormatter={(v) => `₱${(v / 1000).toFixed(0)}k`} />
                <Tooltip
                  contentStyle={{ borderRadius: "12px", border: "none", boxShadow: "0 4px 20px rgba(0,0,0,0.1)", fontSize: 12, backgroundColor: isDark ? "#1e293b" : "#ffffff", color: isDark ? "#f1f5f9" : "#1f2937" }}
                  formatter={(val, name) => [`₱${Number(val).toLocaleString()}`, name === "sales" ? "Sales" : "Expenses"]}
                />
                <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 11, color: isDark ? "#d1d5db" : "#000000" }} />
                <Bar dataKey="sales" fill="#f97316" radius={[6, 6, 0, 0]} name="sales" />
                <Bar dataKey="expenses" fill="#ef4444" radius={[6, 6, 0, 0]} name="expenses" />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="bg-white dark:bg-slate-900 rounded-xl p-5 border border-gray-200 dark:border-slate-800">
            <div className="flex items-center justify-between mb-1">
              <h3 className="font-semibold text-gray-800 dark:text-white">Profit Trend</h3>
              <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full inline-flex items-center gap-1 ${
                profitTrendMeta.isGoingDown
                  ? "bg-rose-50 text-rose-600 border border-rose-200 dark:bg-rose-950/60 dark:text-rose-400 dark:border-rose-900/50"
                  : "bg-emerald-50 text-emerald-600 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-400 dark:border-emerald-900/50"
              }`}>
                {profitTrendMeta.isGoingDown ? (
                  <>
                    <TrendingDown className="w-3 h-3 shrink-0" />
                    <span>Declining {profitTrendMeta.latest < 0 ? "(Loss)" : ""}</span>
                  </>
                ) : (
                  <>
                    <TrendingUp className="w-3 h-3 shrink-0" />
                    <span>Profitable</span>
                  </>
                )}
              </span>
            </div>
            <p className="text-xs text-gray-400 dark:text-gray-500 mb-4">Net profit over time</p>
            <ResponsiveContainer width="100%" height={220}>
              <LineChart data={profitTrendData}>
                <CartesianGrid strokeDasharray="3 3" stroke={isDark ? "#475569" : "#f3f4f6"} />
                <XAxis dataKey="label" tick={{ fontSize: 10, fill: isDark ? "#9ca3af" : "#9ca3af" }} />
                <YAxis tick={{ fontSize: 10, fill: isDark ? "#9ca3af" : "#9ca3af" }} tickFormatter={(v) => `₱${(v / 1000).toFixed(0)}k`} />
                <Tooltip
                  contentStyle={{ borderRadius: "12px", border: "none", boxShadow: "0 4px 20px rgba(0,0,0,0.1)", fontSize: 12, backgroundColor: isDark ? "#1e293b" : "#ffffff", color: isDark ? "#f1f5f9" : "#1f2937" }}
                  formatter={(val) => {
                    const num = Number(val);
                    return [`${num < 0 ? "-" : "+"}₱${Math.abs(num).toLocaleString()}`, num < 0 ? "Net Loss" : "Net Profit"];
                  }}
                />
                <Line
                  type="monotone"
                  dataKey="profit"
                  stroke={profitTrendMeta.strokeColor}
                  strokeWidth={2.5}
                  dot={(props: any) => {
                    const { cx, cy, payload } = props;
                    if (cx === undefined || cy === undefined) return null;
                    const isPointLoss = (payload?.profit || 0) < 0;
                    const fill = isPointLoss || profitTrendMeta.isGoingDown ? "#ef4444" : "#22c55e";
                    return (
                      <circle
                        key={`${cx}-${cy}`}
                        cx={cx}
                        cy={cy}
                        r={4}
                        fill={fill}
                        stroke={isDark ? "#0f172a" : "#ffffff"}
                        strokeWidth={1.5}
                      />
                    );
                  }}
                  activeDot={{ r: 6, fill: profitTrendMeta.activeColor }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      ) : (
        <div className="p-4 rounded-2xl bg-gray-50/70 dark:bg-slate-950/40 border border-dashed border-gray-200 dark:border-slate-800 text-center">
          <p className="text-xs text-gray-500 dark:text-gray-400 mb-2 font-medium">
            Visual sales and profit trend charts hidden to conserve browser memory
          </p>
          <button
            type="button"
            onClick={toggleReportCharts}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-white dark:bg-slate-800 text-orange-600 dark:text-orange-400 hover:bg-orange-50 dark:hover:bg-slate-700 border border-gray-200 dark:border-slate-700 shadow-xs transition-all"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>View Charts</span>
          </button>
        </div>
      )}

      {/* Product Sales & Performance Breakdown Table (TC-0045, TC-0050) */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-gray-200 dark:border-slate-800 overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 p-4 border-b border-gray-100 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Package className="w-5 h-5 text-orange-500" />
            <div>
              <h3 className="font-semibold text-gray-800 dark:text-white text-sm">
                Product Sales Breakdown & Historical Performance
              </h3>
              <p className="text-xs text-gray-400 dark:text-gray-500">
                Aggregates all product revenue across {reportType} period (including active and deactivated catalog items)
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs px-2.5 py-1 rounded-full bg-orange-50 dark:bg-orange-950/40 text-orange-600 dark:text-orange-400 font-semibold border border-orange-200 dark:border-orange-900/50">
              {productSalesBreakdown.length} Products Tracked
            </span>
            <button
              type="button"
              onClick={toggleProductBreakdown}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gray-100 dark:bg-slate-800 text-xs font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-slate-700 transition-colors"
              title={showProductBreakdown ? "Hide product table to prevent system lag" : "View product table"}
            >
              {showProductBreakdown ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span>{showProductBreakdown ? "Hide Table" : "View Table"}</span>
            </button>
          </div>
        </div>

        {!showProductBreakdown ? (
          <div className="flex flex-col items-center justify-center py-8 px-4 text-center bg-gray-50/60 dark:bg-slate-950/40">
            <p className="text-xs text-gray-500 dark:text-gray-400 mb-1 font-medium">
              Product sales breakdown table hidden to optimize performance across all {productSalesBreakdown.length} products
            </p>
            <p className="text-[11px] text-gray-400 dark:text-gray-500 mb-3">
              Historical units sold and order totals remain aggregated in memory
            </p>
            <button
              type="button"
              onClick={toggleProductBreakdown}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-white dark:bg-slate-800 text-orange-600 dark:text-orange-400 hover:bg-orange-50 dark:hover:bg-slate-700 border border-gray-200 dark:border-slate-700 shadow-xs transition-all"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>View Product Sales Table</span>
            </button>
          </div>
        ) : productSalesBreakdown.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-gray-400 dark:text-gray-500">
            No product sales data recorded yet for this period.
          </div>
        ) : (
          <div className="p-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-gray-50 dark:bg-slate-950 text-gray-500 dark:text-gray-400 uppercase font-semibold border-b border-gray-100 dark:border-slate-800">
                <tr>
                  <th className="px-4 py-3">Product Name</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3 text-center">Catalog Status</th>
                  <th className="px-4 py-3 text-center">Orders</th>
                  <th className="px-4 py-3 text-center">Units Sold</th>
                  <th className="px-4 py-3 text-right">Gross Revenue</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-slate-800">
                {productSalesBreakdown.map((prod) => (
                  <tr key={prod.name} className="hover:bg-gray-50 dark:hover:bg-slate-800/50 transition-colors">
                    <td className="px-4 py-3 font-semibold text-gray-900 dark:text-white">
                      {prod.name}
                    </td>
                    <td className="px-4 py-3 capitalize text-gray-600 dark:text-gray-400">
                      {prod.category}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        prod.isActive
                          ? "bg-green-100 dark:bg-green-950/60 text-green-700 dark:text-green-300 border border-green-200 dark:border-green-800"
                          : "bg-gray-200 dark:bg-slate-800 text-gray-600 dark:text-gray-400 border border-gray-300 dark:border-slate-700"
                      }`}>
                        {prod.isActive ? "Active" : "Inactive / Deactivated"}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center text-gray-700 dark:text-gray-300">
                      {prod.txnCount}
                    </td>
                    <td className="px-4 py-3 text-center text-gray-700 dark:text-gray-300">
                      {prod.unitsSold}
                    </td>
                    <td className="px-4 py-3 text-right font-bold text-orange-600 dark:text-orange-400">
                      ₱{prod.revenue.toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Top-Performing Food Cart Vendor Leaderboard (TC-0087) */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-gray-200 dark:border-slate-800 overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 p-4 border-b border-gray-100 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Trophy className="w-5 h-5 text-amber-500" />
            <div>
              <h3 className="font-semibold text-gray-800 dark:text-white text-sm">
                Top-Performing Food Cart Vendor Leaderboard
              </h3>
              <p className="text-xs text-gray-400 dark:text-gray-500">
                Ranked by gross sales revenue for {reportType === "daily" ? "today" : `${reportType} period`}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 bg-gray-100 dark:bg-slate-800 p-0.5 rounded-lg text-xs">
              <button
                type="button"
                onClick={() => setVendorPeriodFilter("current")}
                className={`px-2.5 py-1 rounded-md transition-colors ${vendorPeriodFilter === "current" ? "bg-white dark:bg-slate-900 text-gray-800 dark:text-white shadow-xs font-semibold" : "text-gray-500"}`}
              >
                Current Period
              </button>
              <button
                type="button"
                onClick={() => setVendorPeriodFilter("all")}
                className={`px-2.5 py-1 rounded-md transition-colors ${vendorPeriodFilter === "all" ? "bg-white dark:bg-slate-900 text-gray-800 dark:text-white shadow-xs font-semibold" : "text-gray-500"}`}
              >
                All-Time
              </button>
            </div>
            <span className="text-xs px-2.5 py-1 rounded-full bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 font-semibold border border-amber-200 dark:border-amber-900/50">
              {vendorLeaderboard.length} Active Vendors
            </span>
          </div>
        </div>

        {vendorLeaderboard.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-gray-400 dark:text-gray-500">
            No vendor sales transactions recorded for this {reportType} period yet.
          </div>
        ) : (
          <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {vendorLeaderboard.map((vendor, index) => {
              const medal = index === 0 ? "1st" : index === 1 ? "2nd" : index === 2 ? "3rd" : `#${index + 1}`;
              const rankColor = index === 0 ? "border-amber-300 bg-gradient-to-br from-amber-50/60 to-orange-50/40 dark:from-amber-950/30 dark:to-slate-900"
                : index === 1 ? "border-slate-300 bg-slate-50/60 dark:from-slate-800/40 dark:to-slate-900"
                : index === 2 ? "border-amber-700/30 bg-amber-50/20 dark:from-amber-950/10 dark:to-slate-900"
                : "border-gray-200 dark:border-slate-800 bg-white dark:bg-slate-900";
              return (
                <div key={vendor.vendorId} className={`rounded-xl border p-4 flex flex-col justify-between ${rankColor}`}>
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-base font-bold text-gray-800 dark:text-white">{medal}</span>
                    <span className="text-xs font-medium text-gray-500 dark:text-gray-400">
                      {vendor.txnCount} order{vendor.txnCount === 1 ? "" : "s"}
                    </span>
                  </div>
                  <div>
                    <h4 className="font-bold text-gray-900 dark:text-white text-base truncate">{vendor.name}</h4>
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">{vendor.totalQty} total units sold</p>
                  </div>
                  <div className="mt-3 pt-3 border-t border-gray-100 dark:border-slate-800 flex items-center justify-between">
                    <span className="text-xs font-medium text-gray-500 dark:text-gray-400">Gross Revenue</span>
                    <span className="text-base font-bold text-orange-600 dark:text-orange-400">
                      ₱{vendor.totalRevenue.toLocaleString()}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Detailed Vendor Rankings Table */}
        {vendorLeaderboard.length > 0 && (
          <div className="p-4 border-t border-gray-100 dark:border-slate-800">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-3">
              Full Vendor Sales Performance Table
            </h4>
            <div className="rounded-xl border border-gray-100 dark:border-slate-800 overflow-hidden overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-gray-50 dark:bg-slate-950 text-gray-500 dark:text-gray-400 uppercase font-semibold border-b border-gray-100 dark:border-slate-800">
                  <tr>
                    <th className="px-4 py-3">Rank</th>
                    <th className="px-4 py-3">Vendor / Operator</th>
                    <th className="px-4 py-3">Assigned Cart</th>
                    <th className="px-4 py-3 text-center">Orders</th>
                    <th className="px-4 py-3 text-center">Units Sold</th>
                    <th className="px-4 py-3 text-right">Avg Order</th>
                    <th className="px-4 py-3 text-right">Gross Sales</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-slate-800">
                  {vendorLeaderboard.map((v, i) => (
                    <tr key={v.vendorId} className="hover:bg-gray-50 dark:hover:bg-slate-800/50 transition-colors">
                      <td className="px-4 py-3 font-bold">
                        {i === 0 ? "1st" : i === 1 ? "2nd" : i === 2 ? "3rd" : `#${i + 1}`}
                      </td>
                      <td className="px-4 py-3 font-semibold text-gray-900 dark:text-white">
                        {v.name}
                      </td>
                      <td className="px-4 py-3 text-gray-500 dark:text-gray-400">
                        {v.cartName || "Main Cart"}
                      </td>
                      <td className="px-4 py-3 text-center text-gray-700 dark:text-gray-300">
                        {v.txnCount}
                      </td>
                      <td className="px-4 py-3 text-center text-gray-700 dark:text-gray-300">
                        {v.totalQty} pcs
                      </td>
                      <td className="px-4 py-3 text-right text-gray-600 dark:text-gray-400">
                        ₱{(v.totalRevenue / Math.max(1, v.txnCount)).toFixed(2)}
                      </td>
                      <td className="px-4 py-3 text-right font-bold text-orange-600 dark:text-orange-400">
                        ₱{v.totalRevenue.toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Revenue by Area & Spatial Grid Section */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-gray-200 dark:border-slate-800 overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 p-4 border-b border-gray-100 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Compass className="w-5 h-5 text-blue-500" />
            <div>
              <h3 className="font-semibold text-gray-800 dark:text-white text-sm">
                Sales Revenue by Geographic Area & Spatial Grid
              </h3>
              <p className="text-xs text-gray-400 dark:text-gray-500">
                0.01° spatial grid sales performance aggregation across fleet territories
              </p>
            </div>
          </div>
          <span className="text-xs px-2.5 py-1 rounded-full bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 font-semibold border border-blue-200 dark:border-blue-900/50">
            {areaRevenueData.length} Active Sales Territories
          </span>
        </div>

        {areaRevenueData.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-gray-400 dark:text-gray-500">
            No geographic revenue data recorded yet.
          </div>
        ) : (
          <div className="p-4 space-y-4">
            {/* Territory Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {areaRevenueData.slice(0, 4).map((area, idx) => {
                const isOffline = !area.quadrantKey || area.quadrantKey.toLowerCase().includes("offline");
                const gridBadge = isOffline ? "Offline POS" : formatQuadrantCode(area.quadrantKey);
                return (
                  <div key={area.areaName} className="rounded-xl border border-gray-100 dark:border-slate-800 bg-gray-50/50 dark:bg-slate-800/40 p-3.5 flex flex-col justify-between hover:border-blue-200 dark:hover:border-blue-900/60 transition-all shadow-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-mono font-bold text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/60 px-2.5 py-0.5 rounded border border-blue-200 dark:border-blue-900/40 whitespace-nowrap">
                        {gridBadge}
                      </span>
                      <span className="text-[11px] text-gray-400 dark:text-gray-500 font-semibold whitespace-nowrap">
                        #{idx + 1} Territory
                      </span>
                    </div>
                    <div className="my-2.5">
                      <h4 className="font-bold text-gray-800 dark:text-white text-sm truncate" title={area.areaName}>
                        {area.areaName}
                      </h4>
                      <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                        {area.txnCount} orders · {area.unitsSold} units
                      </p>
                    </div>
                    <div className="pt-2 border-t border-gray-200/60 dark:border-slate-700/60 flex items-center justify-between">
                      <span className="text-xs text-gray-500 dark:text-gray-400 font-medium">{area.percentage}% of sales</span>
                      <span className="text-sm font-bold text-orange-600 dark:text-orange-400">₱{area.revenue.toLocaleString()}</span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Territory Breakdown Table */}
            <div className="border border-gray-100 dark:border-slate-800 rounded-xl overflow-hidden overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-gray-50 dark:bg-slate-950 text-gray-500 dark:text-gray-400 uppercase font-semibold border-b border-gray-100 dark:border-slate-800">
                  <tr>
                    <th className="px-4 py-3">Area / Neighborhood</th>
                    <th className="px-4 py-3">Landmark & Grid Code</th>
                    <th className="px-4 py-3 text-center">Active Carts</th>
                    <th className="px-4 py-3 text-center">Orders</th>
                    <th className="px-4 py-3 text-center">Units Sold</th>
                    <th className="px-4 py-3 text-right">Gross Revenue</th>
                    <th className="px-4 py-3 text-right">Revenue Share</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-slate-800">
                  {areaRevenueData.map((area) => {
                    const isOffline = !area.quadrantKey || area.quadrantKey.toLowerCase().includes("offline");
                    const gridCode = isOffline ? "Direct POS (No GPS Grid)" : formatQuadrantCode(area.quadrantKey);
                    return (
                      <tr key={area.areaName} className="hover:bg-gray-50 dark:hover:bg-slate-800/50 transition-colors">
                        <td className="px-4 py-3 font-semibold text-gray-900 dark:text-white flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-orange-500 flex-shrink-0" />
                          <span>{area.areaName}</span>
                        </td>
                        <td className="px-4 py-3 font-mono text-blue-600 dark:text-blue-400 font-medium">
                          {isOffline ? (
                            <span className="text-gray-400 dark:text-gray-500 font-sans">Direct POS (Offline)</span>
                          ) : (
                            <span>{gridCode}</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-center text-gray-600 dark:text-gray-400">
                          {area.cartCount}
                        </td>
                        <td className="px-4 py-3 text-center text-gray-700 dark:text-gray-300">
                          {area.txnCount}
                        </td>
                        <td className="px-4 py-3 text-center text-gray-700 dark:text-gray-300">
                          {area.unitsSold}
                        </td>
                        <td className="px-4 py-3 text-right font-bold text-orange-600 dark:text-orange-400">
                          ₱{area.revenue.toLocaleString()}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="flex items-center justify-end gap-2">
                            <span className="font-semibold text-gray-700 dark:text-gray-300">{area.percentage}%</span>
                            <div className="w-16 h-1.5 bg-gray-100 dark:bg-slate-800 rounded-full overflow-hidden">
                              <div className="h-full bg-blue-500 rounded-full" style={{ width: `${Math.min(100, Number(area.percentage))}%` }} />
                            </div>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Consumables Report */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-gray-200 dark:border-slate-800 overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 p-4 border-b border-gray-100 dark:border-slate-800">
          <div>
            <h3 className="font-semibold text-gray-800 dark:text-white text-sm">Consumables Report (Returned Dispatches)</h3>
            <p className="text-xs text-gray-400 dark:text-gray-500">Tracks LPG, Cooking Oil, Engine Oil and other fuel consumables after return quantities are recorded</p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs px-2.5 py-1 rounded-full bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 font-semibold border border-blue-200 dark:border-blue-900/50">
              {consumablesReport.summary.dispatchCount} Dispatches
            </span>
            <button
              type="button"
              onClick={toggleConsumables}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gray-100 dark:bg-slate-800 text-xs font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-slate-700 transition-colors"
              title={showConsumables ? "Hide consumables to reduce system lag" : "View consumables"}
            >
              {showConsumables ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span>{showConsumables ? "Hide Report" : "View Report"}</span>
            </button>
          </div>
        </div>

        {!showConsumables ? (
          <div className="p-6 text-center bg-gray-50/60 dark:bg-slate-950/40">
            <div className="max-w-md mx-auto space-y-3">
              <p className="text-xs text-gray-500 dark:text-gray-400 font-medium">
                Consumables charts and record table hidden to optimize performance
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
                <span className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 font-semibold text-orange-600 dark:text-orange-400">
                  Total Cost: ₱{Number(consumablesReport.summary.totalUsedCost || 0).toLocaleString()}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-gray-600 dark:text-gray-300">
                  LPG: {lpgUsed}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-gray-600 dark:text-gray-300">
                  Cooking Oil: {cookingOilUsed} L
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-gray-600 dark:text-gray-300">
                  Engine Oil: {engineOilUsed} L
                </span>
              </div>
              <button
                type="button"
                onClick={toggleConsumables}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-white dark:bg-slate-800 text-orange-600 dark:text-orange-400 hover:bg-orange-50 dark:hover:bg-slate-700 border border-gray-200 dark:border-slate-700 shadow-xs transition-all"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>View Consumables Report</span>
              </button>
            </div>
          </div>
        ) : consumablesLoading ? (
          <div className="px-4 py-8 flex items-center justify-center gap-2.5 text-xs font-medium text-gray-500 dark:text-gray-400">
            <Loader2 className="w-4 h-4 text-orange-500 animate-spin" />
            <span>Loading consumables data...</span>
          </div>
        ) : consumablesError ? (
          <div className="px-4 py-8 text-sm text-red-600">{consumablesError}</div>
        ) : consumablesReport.byItem.length === 0 ? (
          <div className="px-4 py-8 text-sm text-gray-400 dark:text-gray-500">No consumables usage data yet. Record dispatch returns to populate this report.</div>
        ) : (
          <div className="p-4 space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className={`rounded-xl border ${isDark ? 'border-orange-900 bg-slate-800' : 'border-orange-100 bg-orange-50'} p-3`}>
                <p className={`text-xs ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>Total Used Cost</p>
                <p className={`text-xl font-bold ${isDark ? 'text-orange-400' : 'text-orange-600'}`}>₱{Number(consumablesReport.summary.totalUsedCost || 0).toLocaleString()}</p>
              </div>
              <div className={`rounded-xl border ${isDark ? 'border-blue-900 bg-slate-800' : 'border-blue-100 bg-blue-50'} p-3`}>
                <p className={`text-xs ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>LPG Used</p>
                <p className={`text-xl font-bold ${isDark ? 'text-blue-400' : 'text-blue-600'}`}>{lpgUsed.toLocaleString()}</p>
              </div>
              <div className={`rounded-xl border ${isDark ? 'border-emerald-900 bg-slate-800' : 'border-emerald-100 bg-emerald-50'} p-3`}>
                <p className={`text-xs ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>Cooking Oil Used (L)</p>
                <p className={`text-xl font-bold ${isDark ? 'text-emerald-400' : 'text-emerald-600'}`}>{cookingOilUsed.toLocaleString()}</p>
              </div>
              <div className={`rounded-xl border ${isDark ? 'border-indigo-900 bg-slate-800' : 'border-indigo-100 bg-indigo-50'} p-3`}>
                <p className={`text-xs ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>Engine Oil Used (L)</p>
                <p className={`text-xl font-bold ${isDark ? 'text-indigo-400' : 'text-indigo-600'}`}>{engineOilUsed.toLocaleString()}</p>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Left Column: Horizontal Bar Chart for Consumables */}
              <div className="rounded-xl border border-gray-100 dark:border-slate-800 p-4 bg-gray-50/50 dark:bg-slate-950/30">
                <div className="flex items-center justify-between mb-3">
                  <div>
                    <p className="text-sm font-semibold text-gray-800 dark:text-white">Used Cost by Consumable</p>
                    <p className="text-xs text-gray-400 dark:text-gray-500">Expenditure per consumable item</p>
                  </div>
                  <span className="text-[11px] text-muted-foreground font-mono bg-white dark:bg-slate-800 px-2 py-0.5 rounded border border-gray-200 dark:border-slate-700">
                    {consumableByItem.length} Items
                  </span>
                </div>
                <ResponsiveContainer width="100%" height={Math.max(180, Math.min(260, consumableByItem.length * 48))}>
                  <BarChart
                    data={consumableByItem.slice(0, 8)}
                    layout="vertical"
                    margin={{ top: 5, right: 30, left: 10, bottom: 5 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke={isDark ? "#334155" : "#e2e8f0"} horizontal={false} />
                    <XAxis
                      type="number"
                      tick={{ fontSize: 10, fill: isDark ? "#94a3b8" : "#64748b" }}
                      tickFormatter={(v) => `₱${Number(v).toLocaleString()}`}
                    />
                    <YAxis
                      type="category"
                      dataKey="itemName"
                      width={110}
                      tick={{ fontSize: 11, fill: isDark ? "#cbd5e1" : "#334155" }}
                      tickFormatter={(v) => v.length > 15 ? `${v.slice(0, 13)}...` : v}
                    />
                    <Tooltip
                      formatter={(val: any) => [`₱${Number(val).toLocaleString()}`, "Used Cost"]}
                      contentStyle={{
                        borderRadius: "12px",
                        border: "none",
                        boxShadow: "0 4px 20px rgba(0,0,0,0.1)",
                        fontSize: 12,
                        backgroundColor: isDark ? "#1e293b" : "#ffffff",
                        color: isDark ? "#f1f5f9" : "#1f2937",
                      }}
                    />
                    <Bar dataKey="totalUsedCost" radius={[0, 6, 6, 0]} barSize={20}>
                      {consumableByItem.slice(0, 8).map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={getConsumableColor(entry.itemName, index)} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>

              {/* Right Column: Daily Consumables Timeline */}
              <div className="rounded-xl border border-gray-100 dark:border-slate-800 p-4 bg-gray-50/50 dark:bg-slate-950/30">
                <div className="flex items-center justify-between mb-3">
                  <div>
                    <p className="text-sm font-semibold text-gray-800 dark:text-white">Daily Consumables Cost</p>
                    <p className="text-xs text-gray-400 dark:text-gray-500">Timeline of consumables expenditure</p>
                  </div>
                  <span className="text-[11px] text-muted-foreground font-mono bg-white dark:bg-slate-800 px-2 py-0.5 rounded border border-gray-200 dark:border-slate-700">
                    {consumablesByDay.length} Days
                  </span>
                </div>
                <ResponsiveContainer width="100%" height={Math.max(180, Math.min(260, consumableByItem.length * 48))}>
                  <LineChart data={consumablesByDay} margin={{ top: 10, right: 25, left: 10, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={isDark ? "#334155" : "#e2e8f0"} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 10, fill: isDark ? "#94a3b8" : "#64748b" }}
                      padding={{ left: 25, right: 25 }}
                    />
                    <YAxis
                      tick={{ fontSize: 10, fill: isDark ? "#94a3b8" : "#64748b" }}
                      tickFormatter={(v) => `₱${Number(v).toLocaleString()}`}
                    />
                    <Tooltip
                      formatter={(val: any) => [`₱${Number(val).toLocaleString()}`, "Used Cost"]}
                      contentStyle={{
                        borderRadius: "12px",
                        border: "none",
                        boxShadow: "0 4px 20px rgba(0,0,0,0.1)",
                        fontSize: 12,
                        backgroundColor: isDark ? "#1e293b" : "#ffffff",
                        color: isDark ? "#f1f5f9" : "#1f2937",
                      }}
                    />
                    <Line
                      type="monotone"
                      dataKey="totalUsedCost"
                      stroke="#2563eb"
                      strokeWidth={2.5}
                      dot={{ fill: "#2563eb", r: 4 }}
                      activeDot={{ r: 6, fill: "#1d4ed8" }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-gray-100 dark:border-slate-800">
              <table className="w-full min-w-[880px]">
                <thead>
                  <tr className="bg-gray-50 dark:bg-slate-950 border-b border-gray-100 dark:border-slate-800">
                    {[
                      "Date",
                      "Vendor",
                      "Cart",
                      "Item",
                      "Qty Out",
                      "Returned",
                      "Used",
                      "Unit Price",
                      "Used Cost",
                    ].map((h) => (
                      <th key={h} className="text-left px-3 py-2 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide whitespace-nowrap">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {consumablesReport.records.slice(0, 50).map((row) => (
                    <tr key={`${row.dispatchId}-${row.itemId}`} className="hover:bg-gray-50 dark:hover:bg-slate-800 dark:bg-slate-950">
                      <td className="px-3 py-2 text-sm text-gray-600 dark:text-gray-400">{new Date(row.dispatchDate).toLocaleDateString()}</td>
                      <td className="px-3 py-2 text-sm text-gray-700 dark:text-gray-300">{row.vendorName || "-"}</td>
                      <td className="px-3 py-2 text-sm text-gray-600 dark:text-gray-400">{row.cartName || "-"}</td>
                      <td className="px-3 py-2 text-sm font-medium text-gray-800 dark:text-white">{row.itemName}</td>
                      <td className="px-3 py-2 text-sm text-gray-600 dark:text-gray-400">{row.quantityOut} {row.unit}</td>
                      <td className="px-3 py-2 text-sm text-gray-600 dark:text-gray-400">{row.quantityReturned} {row.unit}</td>
                      <td className="px-3 py-2 text-sm text-blue-600 font-semibold">{row.quantityUsed} {row.unit}</td>
                      <td className="px-3 py-2 text-sm text-gray-600 dark:text-gray-400">₱{Number(row.unitPrice || 0).toLocaleString()}</td>
                      <td className="px-3 py-2 text-sm text-orange-600 font-semibold">₱{Number(row.usedCost || 0).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Damaged & Spoilage Goods Loss Breakdown */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-gray-200 dark:border-slate-800 overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 p-4 border-b border-gray-100 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 bg-rose-500 rounded-xl flex items-center justify-center">
              <AlertTriangle className="w-4 h-4 text-white" />
            </div>
            <div>
              <h3 className="font-semibold text-gray-800 dark:text-white text-sm">Damaged & Expired Goods Loss Breakdown</h3>
              <p className="text-xs text-gray-400 dark:text-gray-500">Itemized losses classified by cause (Expired, Overcooked, Customer Return, Dropped)</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs px-2.5 py-1 rounded-full bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 font-semibold border border-rose-200 dark:border-rose-900/50">
              Total Loss: ₱{periodDamageLoss.toLocaleString()} ({periodDamageExpenses.length} records)
            </span>
          </div>
        </div>

        {periodDamageExpenses.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-gray-400 dark:text-gray-500">
            No damaged, expired, or returned goods recorded for the active {reportType} period.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-gray-100 dark:border-slate-800 text-xs text-gray-400 dark:text-gray-500 bg-gray-50 dark:bg-slate-950">
                  <th className="px-4 py-3 font-semibold">Date</th>
                  <th className="px-4 py-3 font-semibold">Category</th>
                  <th className="px-4 py-3 font-semibold">Item & Classification Note</th>
                  <th className="px-4 py-3 font-semibold text-right">Loss Amount (₱)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-slate-800 text-sm">
                {periodDamageExpenses.map((e, idx) => (
                  <tr key={e.id || idx} className="hover:bg-gray-50 dark:hover:bg-slate-800/50 transition-colors">
                    <td className="px-4 py-3 text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap">
                      {e.date ? e.date.split("T")[0] : "-"}
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 mr-2">
                        {e.category}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-gray-700 dark:text-gray-300 font-medium">
                      {e.description || "Unspecified damage loss"}
                    </td>
                    <td className="px-4 py-3 text-right font-bold text-rose-600 dark:text-rose-400">
                      ₱{Number(e.amount || 0).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-gray-200 dark:border-slate-700 bg-rose-50/50 dark:bg-rose-950/20 font-semibold">
                  <td colSpan={3} className="px-4 py-3 text-sm text-gray-800 dark:text-gray-200">
                    Total Damaged & Spoilage Loss (Deducted from Net Profit)
                  </td>
                  <td className="px-4 py-3 text-right text-base text-rose-600 dark:text-rose-400 font-bold">
                    ₱{periodDamageLoss.toLocaleString()}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* Detailed Table — this div is referenced for print */}
      <div ref={printRef} className="bg-white dark:bg-slate-900 rounded-xl border border-gray-200 dark:border-slate-800 overflow-hidden">
        {/* Print header (visible on screen inside table section) */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 p-4 border-b border-gray-100 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 bg-orange-500 rounded-xl flex items-center justify-center">
              <ChefHat className="w-4 h-4 text-white" />
            </div>
            <div>
              <h3 className="font-semibold text-gray-800 dark:text-white capitalize">{reportType} Report Details</h3>
              <p className="text-xs text-gray-400 dark:text-gray-500">Generated {new Date().toLocaleDateString("en-PH")}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-gray-400 dark:text-gray-500">{chartData.length} records</span>
            <button
              type="button"
              onClick={toggleDetailedTable}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gray-100 dark:bg-slate-800 text-xs font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-slate-700 transition-colors"
              title={showDetailedTable ? "Hide detailed records table to prevent lag" : "View records"}
            >
              {showDetailedTable ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span>{showDetailedTable ? "Hide Table" : "View Table"}</span>
            </button>
          </div>
        </div>
        {!showDetailedTable ? (
          <div className="flex flex-col items-center justify-center py-8 px-4 text-center bg-gray-50/60 dark:bg-slate-950/40">
            <p className="text-xs text-gray-500 dark:text-gray-400 mb-1 font-medium">
              Detailed transaction records table hidden to optimize performance
            </p>
            <p className="text-[11px] text-gray-400 dark:text-gray-500 mb-3">
              {chartData.length} periodic summary rows aggregated and available
            </p>
            <button
              type="button"
              onClick={toggleDetailedTable}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-white dark:bg-slate-800 text-orange-600 dark:text-orange-400 hover:bg-orange-50 dark:hover:bg-slate-700 border border-gray-200 dark:border-slate-700 shadow-xs transition-all"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>View Report Details Table</span>
            </button>
          </div>
        ) : chartData.length === 0 && mobileView === "cards" ? (
          <div className="md:hidden px-4 py-8 text-center text-sm text-gray-400 dark:text-gray-500">
            No report data available yet.
          </div>
        ) : (
          <>
        {chartData.length > 0 && (
          <div className={mobileView === "cards" ? "md:hidden p-4 space-y-3" : "hidden"}>
            {chartData.map((row, idx) => {
              const profit = row.sales - (row.expenses || 0);
              const margin = row.sales > 0 ? `${((profit / row.sales) * 100).toFixed(1)}%` : (row.expenses || 0) > 0 ? "—" : "0.0%";
              const isProfit = profit >= 0;
              const profitSign = profit > 0 ? "+" : "";
              return (
                <div key={idx} className="rounded-2xl border border-gray-100 dark:border-slate-800 bg-gray-50 dark:bg-slate-950 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-gray-800 dark:text-white">{row.label}</p>
                      <p className="text-xs text-gray-400 dark:text-gray-500">{reportType} period</p>
                    </div>
                    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                      isProfit ? "bg-green-50 text-green-600" : "bg-red-50 text-red-600"
                    }`}>
                      {isProfit ? "Profitable" : "Loss"}
                    </span>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-gray-500 dark:text-gray-400">
                    <div className="rounded-lg bg-white dark:bg-slate-900 border border-gray-100 dark:border-slate-800 p-2">
                      <p className="text-[11px]">Sales</p>
                      <p className="text-sm text-orange-600 font-semibold">₱{row.sales.toLocaleString()}</p>
                    </div>
                    <div className="rounded-lg bg-white dark:bg-slate-900 border border-gray-100 dark:border-slate-800 p-2">
                      <p className="text-[11px]">Expenses</p>
                      <p className="text-sm text-red-500">₱{(row.expenses || 0).toLocaleString()}</p>
                    </div>
                    <div className="rounded-lg bg-white dark:bg-slate-900 border border-gray-100 dark:border-slate-800 p-2">
                      <p className="text-[11px]">Net Profit</p>
                      <p className={`text-sm font-semibold ${isProfit ? "text-green-600" : "text-red-600"}`}>
                        {profitSign}₱{profit.toLocaleString()}
                      </p>
                    </div>
                    <div className="rounded-lg bg-white dark:bg-slate-900 border border-gray-100 dark:border-slate-800 p-2">
                      <p className="text-[11px]">Margin</p>
                      <p className="text-sm text-gray-800 dark:text-white">{margin}</p>
                    </div>
                  </div>
                </div>
              );
            })}
            <div className={`rounded-2xl border ${isDark ? 'border-slate-700 bg-slate-800' : 'border-orange-100 bg-orange-50'} p-4`}>
              <div className="flex items-center justify-between">
                <span className={`text-sm font-semibold ${isDark ? 'text-gray-300' : 'text-gray-700'}`}>TOTAL</span>
                <span className={`text-sm font-bold ${isDark ? 'text-orange-400' : 'text-orange-600'}`}>₱{totalSales.toLocaleString()}</span>
              </div>
              <p className={`text-xs ${isDark ? 'text-gray-400' : 'text-gray-500'} mt-1`}>Net margin: {netMargin}%</p>
            </div>
          </div>
        )}
        <div className={`${mobileView === "table" ? "block" : "hidden"} md:block overflow-x-auto`}>
          <table className="w-full">
            <thead>
              <tr className="bg-gray-50 dark:bg-slate-950 border-b border-gray-100 dark:border-slate-800">
                {["Period", "Total Sales", "Total Expenses", "Net Profit", "Net Margin", "Status"].map((h) => (
                  <th key={h} className="text-left px-4 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {chartData.map((row, idx) => {
                const profit = row.sales - (row.expenses || 0);
                const margin = row.sales > 0 ? `${((profit / row.sales) * 100).toFixed(1)}%` : (row.expenses || 0) > 0 ? "—" : "0.0%";
                const isProfit = profit >= 0;
                const profitSign = profit > 0 ? "+" : "";
                const numericMargin = row.sales > 0 ? Number(((profit / row.sales) * 100).toFixed(1)) : 0;
                return (
                  <tr key={idx} className="hover:bg-gray-50 dark:hover:bg-slate-800 dark:bg-slate-950 transition-colors">
                    <td className="px-4 py-3 text-sm font-medium text-gray-800 dark:text-white">{row.label}</td>
                    <td className="px-4 py-3 text-sm text-orange-600 font-semibold">₱{row.sales.toLocaleString()}</td>
                    <td className="px-4 py-3 text-sm text-red-500">₱{(row.expenses || 0).toLocaleString()}</td>
                    <td className="px-4 py-3 text-sm font-semibold">
                      <span className={isProfit ? "text-green-600" : "text-red-600"}>
                        {profitSign}₱{profit.toLocaleString()}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <div className="flex-1 h-1.5 bg-gray-100 dark:bg-slate-800 rounded-full w-16 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${numericMargin >= 35 ? "bg-green-400" : numericMargin >= 20 ? "bg-orange-400" : "bg-red-400"}`}
                            style={{ width: `${Math.min(100, Math.max(0, numericMargin))}%` }}
                          />
                        </div>
                        <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                          numericMargin >= 30 ? (isDark ? "bg-green-900 text-green-400" : "bg-green-50 text-green-600") : (isDark ? "bg-yellow-900 text-yellow-400" : "bg-yellow-50 text-yellow-600")
                        }`}>
                          {margin}
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                        isProfit ? (isDark ? "bg-green-900 text-green-400" : "bg-green-50 text-green-600") : (isDark ? "bg-red-900 text-red-400" : "bg-red-50 text-red-600")
                      }`}>
                        {isProfit ? "Profitable" : "Loss"}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className={`${isDark ? 'bg-slate-800 border-slate-700' : 'bg-orange-50 border-orange-100'} border-t font-semibold`}>
                <td className={`px-4 py-3 text-sm ${isDark ? 'text-gray-300' : 'text-gray-700'}`}>TOTAL</td>
                <td className={`px-4 py-3 text-sm ${isDark ? 'text-orange-400' : 'text-orange-600'}`}>₱{totalSales.toLocaleString()}</td>
                <td className={`px-4 py-3 text-sm ${isDark ? 'text-red-400' : 'text-red-500'}`}>₱{totalExpenses.toLocaleString()}</td>
                <td className={`px-4 py-3 text-sm ${netProfit >= 0 ? (isDark ? 'text-green-400' : 'text-green-600') : (isDark ? 'text-red-400' : 'text-red-600')}`}>
                  {netProfit >= 0 ? "+" : ""}₱{netProfit.toLocaleString()}
                </td>
                <td className={`px-4 py-3 text-sm ${isDark ? 'text-blue-400' : 'text-blue-600'}`}>{netMargin}%</td>
                <td className={`px-4 py-3 text-sm ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
                  {chartData.filter((r) => r.sales > (r.expenses || 0)).length}/{chartData.length} profitable
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
        </>
        )}

        <div className={`px-4 py-4 ${isDark ? 'bg-slate-800 border-slate-700' : 'bg-blue-50 border-blue-100'} border-t`}>
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-center gap-2">
              <FileText className={`w-3.5 h-3.5 ${isDark ? 'text-blue-400' : 'text-blue-500'} flex-shrink-0`} />
              <p className={`text-sm font-semibold ${isDark ? 'text-blue-300' : 'text-blue-700'}`}>Reports Formula Reference</p>
            </div>
            <button
              type="button"
              onClick={() => setShowReportFormulas((prev) => !prev)}
              className={`inline-flex items-center justify-center px-3 py-2 rounded-xl text-xs font-medium transition-colors ${
                isDark ? "bg-slate-900 text-blue-300 hover:bg-slate-950" : "bg-white text-blue-700 hover:bg-blue-100"
              }`}
            >
              {showReportFormulas ? "Hide" : "Show"}
            </button>
          </div>
          {showReportFormulas && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 mt-3">
              {[
                "Data hygiene: use only valid dated rows with non-negative numeric amounts.",
                "Daily Sales(d) = sum(s.total where saleDate = d), Daily Expenses(d) = sum(e.amount where expenseDate = d)",
                "Weekly Sales = sum(last 7 daily sales), Weekly Expenses = sum(last 7 daily expenses)",
                "Monthly Sales(m) = sum(s.total where month(s.date)=m), Monthly Expenses(m) = sum(e.amount where month(e.date)=m)",
                "Total Sales = sum(row.sales), Total Expenses = sum(row.expenses)",
                "Net Profit = Total Sales - Total Expenses",
                "Net Margin(%) = (Net Profit / Total Sales) * 100",
                "Row Margin(%) = ((row.sales - row.expenses) / row.sales) * 100",
                "Consumables Used Qty = quantityOut - quantityReturned, after return quantity is recorded",
                "Consumables Used Cost = Used Qty * Unit Price",
              ].map((line, idx) => (
                <p key={idx} className={`text-xs ${isDark ? 'text-blue-300' : 'text-blue-700'} font-mono`}>{line}</p>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
