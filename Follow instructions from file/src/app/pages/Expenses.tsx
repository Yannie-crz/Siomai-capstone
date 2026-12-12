import { useEffect, useState } from "react";
import { Plus, Trash2, X, TrendingDown, TrendingUp, DollarSign, CalendarDays, AlertTriangle, CheckCircle2, MapPin, RotateCcw, Filter } from "lucide-react";
import { useApp, DEFAULT_EXPENSE_CATEGORIES } from "../context/AppContext";

const DEFAULT_CATEGORIES = DEFAULT_EXPENSE_CATEGORIES;

const categoryColors: Record<string, string> = {
  Ingredients: "bg-orange-100 text-orange-700 dark:bg-orange-950/60 dark:text-orange-300",
  "LPG & Fuel": "bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300",
  Transportation: "bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300",
  "Rent/Space": "bg-purple-100 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300",
  "Space / Rent": "bg-purple-100 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300",
  "Ice & Utilities": "bg-cyan-100 text-cyan-700 dark:bg-cyan-950/60 dark:text-cyan-300",
  Packaging: "bg-gray-100 dark:bg-slate-800 text-gray-700 dark:text-gray-300",
  Salaries: "bg-green-100 text-green-700 dark:bg-green-950/60 dark:text-green-300",
  "Damaged / Expired Goods": "bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300",
  "Damaged / Dropped Goods": "bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300",
  Other: "bg-yellow-100 text-yellow-700 dark:bg-yellow-950/60 dark:text-yellow-300",
};

const getTodayDateString = () => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
};

const dateOnly = (value?: string) => {
  if (!value) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const d = new Date(value);
  if (isNaN(d.getTime())) return (value || '').split('T')[0].split(' ')[0] || '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const TODAY = getTodayDateString();

const OWNER_ONLY_CATEGORIES = [
  "Space / Rent",
  "Rent/Space",
  "Salaries",
];

export function Expenses() {
  const {
    expenses,
    sales,
    addExpense,
    deleteExpense,
    todaySales,
    isAdmin,
    isVendor,
    currentUser,
    expenseCategories,
    updateExpenseCategories,
  } = useApp();
  const [showModal, setShowModal] = useState(false);
  const defaultCategory = isVendor ? "Ice & Utilities" : "Ingredients";
  const [form, setForm] = useState({ date: TODAY, category: defaultCategory, description: "", amount: "" });
  const [amountError, setAmountError] = useState<string | null>(null);
  const [selectedPeriod, setSelectedPeriod] = useState<"this-month" | "today" | "last-month" | "all" | "custom">("this-month");
  const [filterDate, setFilterDate] = useState("");
  const [pnlView, setPnlView] = useState<"month" | "today">("month");
  const [isDark, setIsDark] = useState(false);
  const [activeCartId, setActiveCartId] = useState<number | null>(null);
  const [activeCartName, setActiveCartName] = useState<string | null>(null);
  const [dispatchArea, setDispatchArea] = useState<string | null>(null);
  const [expenseSuccessToast, setExpenseSuccessToast] = useState<{ description: string; amount: number; category: string } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Period / Month Date Calculations (Month-to-Date cycles automatically reset on the 1st of every month)
  const currentMonthStr = TODAY.slice(0, 7);
  const currentMonthDate = new Date();
  const currentMonthName = currentMonthDate.toLocaleDateString("en-US", { month: "short", year: "numeric" });
  const currentMonthFullName = currentMonthDate.toLocaleDateString("en-US", { month: "long", year: "numeric" });

  const lastMonthDate = new Date(currentMonthDate.getFullYear(), currentMonthDate.getMonth() - 1, 1);
  const lastMonthStr = `${lastMonthDate.getFullYear()}-${String(lastMonthDate.getMonth() + 1).padStart(2, "0")}`;
  const lastMonthName = lastMonthDate.toLocaleDateString("en-US", { month: "short", year: "numeric" });
  const lastMonthFullName = lastMonthDate.toLocaleDateString("en-US", { month: "long", year: "numeric" });

  const categories = expenseCategories && expenseCategories.length > 0 ? expenseCategories : DEFAULT_CATEGORIES;
  const [isManagingTags, setIsManagingTags] = useState(false);
  const [showNewTagInput, setShowNewTagInput] = useState(false);
  const [newTagText, setNewTagText] = useState("");
  const [mobileView, setMobileView] = useState<"cards" | "table">(() => {
    if (typeof window === "undefined") return "cards";
    return (localStorage.getItem("bcd_mobile_view") as "cards" | "table") || "cards";
  });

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
    if (!isVendor) return;
    fetch(`${import.meta.env.VITE_API_BASE || "http://localhost:4000"}/api/dispatches/today`, { credentials: "include" })
      .then((r) => r.ok ? r.json() : null)
      .then((data) => {
        setActiveCartId(data?.cartId ?? null);
        setActiveCartName(data?.cartName ?? null);
        setDispatchArea(data?.notes ?? null);
      })
      .catch(() => {
        setActiveCartId(null);
        setActiveCartName(null);
        setDispatchArea(null);
      });
  }, [isVendor]);

  const cartLabel = activeCartName
    ? (activeCartName.startsWith("Cart") ? activeCartName : `Cart ${activeCartName}`)
    : (activeCartId ? `Cart #${activeCartId}` : null);

  const visibleExpenses = isAdmin
    ? expenses
    : expenses.filter((e) => {
        if (OWNER_ONLY_CATEGORIES.includes(e.category)) return false;
        if (currentUser?.name && e.description.includes(currentUser.name)) return true;
        if (cartLabel && e.description.includes(cartLabel)) return true;
        if ((e as any).userId && Number((e as any).userId) === Number(currentUser?.id)) return true;
        return !e.description.startsWith("[");
      });

  const totalExpenses = visibleExpenses.reduce((s, e) => s + e.amount, 0);
  const effectiveTodayExpenses = visibleExpenses
    .filter((e) => dateOnly(e.date) === TODAY)
    .reduce((s, e) => s + e.amount, 0);
  const thisMonthExpenses = visibleExpenses
    .filter((e) => dateOnly(e.date).startsWith(currentMonthStr))
    .reduce((s, e) => s + e.amount, 0);
  const lastMonthExpenses = visibleExpenses
    .filter((e) => dateOnly(e.date).startsWith(lastMonthStr))
    .reduce((s, e) => s + e.amount, 0);

  // Month-to-date sales and net profit
  const thisMonthSales = (sales || [])
    .filter((s) => dateOnly(s.date).startsWith(currentMonthStr))
    .reduce((sum, s) => sum + (Number(s.total) || 0), 0);
  const thisMonthNetProfit = thisMonthSales - thisMonthExpenses;
  const netProfit = todaySales - effectiveTodayExpenses;

  // Filtered by selected period (This Month defaults, resets automatically on 1st of each month)
  const filtered = visibleExpenses.filter((e) => {
    if (selectedPeriod === "today") {
      return dateOnly(e.date) === TODAY;
    }
    if (selectedPeriod === "this-month") {
      return dateOnly(e.date).startsWith(currentMonthStr);
    }
    if (selectedPeriod === "last-month") {
      return dateOnly(e.date).startsWith(lastMonthStr);
    }
    if (selectedPeriod === "all") {
      return true;
    }
    return !filterDate || dateOnly(e.date) === filterDate;
  });

  const availableCategories = isVendor
    ? categories.filter((c) => !OWNER_ONLY_CATEGORIES.includes(c))
    : categories;

  const getExpensePlaceholder = (category: string) => {
    switch (category) {
      case "Ingredients":
        return "e.g. Pork ingredients from market, commissary supplies";
      case "Ice & Utilities":
        return "e.g. Tube ice for siomai cooler, mineral water";
      case "LPG & Fuel":
        return "e.g. 11kg LPG tank refill, lighter fluid";
      case "Transportation":
        return "e.g. Tricycle fare to route spot, jeepney fare";
      case "Packaging":
        return "e.g. Extra paper plates, toothpicks, sauce cups";
      case "Damaged / Dropped Goods":
      case "Damaged / Expired Goods":
        return "e.g. Dropped food, spoiled or expired items";
      case "Other":
        return "e.g. Vendor cart cleaning supplies, miscellaneous";
      default:
        return "e.g. Describe expense or purchase details";
    }
  };

  const handleOpenModal = () => {
    setForm({
      date: TODAY,
      category: isVendor ? "Ice & Utilities" : "Ingredients",
      description: "",
      amount: "",
    });
    setAmountError(null);
    setShowModal(true);
  };

  const handleAdd = async () => {
    const numAmount = Number(form.amount);
    if (!form.description.trim() || !form.amount || isNaN(numAmount) || numAmount <= 0) {
      setAmountError("Amount must be greater than ₱0.00");
      return;
    }
    setIsSubmitting(true);
    try {
      const vendorTag = cartLabel && currentUser?.name
        ? `[${cartLabel} • Vendor: ${currentUser.name}]`
        : currentUser?.name
        ? `[Vendor: ${currentUser.name}]`
        : cartLabel
        ? `[${cartLabel}]`
        : "";
      const finalDescription = isVendor && vendorTag
        ? `${vendorTag} ${form.description.trim()}`
        : form.description.trim();

      await addExpense({
        id: Date.now(),
        date: form.date,
        category: form.category,
        description: finalDescription,
        amount: numAmount,
        userId: currentUser?.id,
        cartId: activeCartId,
      } as any);

      setExpenseSuccessToast({
        description: form.description.trim(),
        amount: numAmount,
        category: form.category,
      });

      setForm({ date: TODAY, category: isVendor ? "Ice & Utilities" : "Ingredients", description: "", amount: "" });
      setAmountError(null);
      setShowModal(false);
    } catch (err) {
      setAmountError("Failed to save expense. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteExpense = (id: number, desc?: string, amount?: number) => {
    const label = desc ? `"${desc}" (₱${amount || 0})` : "this expense";
    if (window.confirm(`Delete ${label}? Daily shift totals and net profit will immediately recalculate.`)) {
      deleteExpense(id);
    }
  };

  const handleAddNewCategory = async () => {
    const trimmed = newTagText.trim();
    if (!trimmed) return;
    if (categories.includes(trimmed)) {
      setForm({ ...form, category: trimmed });
      setShowNewTagInput(false);
      setNewTagText("");
      return;
    }
    const updated = [...categories, trimmed];
    setForm({ ...form, category: trimmed });
    setShowNewTagInput(false);
    setNewTagText("");
    await updateExpenseCategories(updated);
  };

  const handleDeleteCategory = async (catToDelete: string) => {
    if (categories.length <= 2) return;
    const updated = categories.filter((c) => c !== catToDelete);
    if (form.category === catToDelete) {
      setForm({ ...form, category: updated[0] || "Other" });
    }
    await updateExpenseCategories(updated);
  };

  const handleResetCategories = async () => {
    await updateExpenseCategories(DEFAULT_CATEGORIES);
  };

  // Category breakdown uses visible active and recorded categories for the filtered period
  const categorySource = filtered.length > 0 ? filtered : visibleExpenses;
  const periodTotal = categorySource.reduce((s, e) => s + e.amount, 0);
  const allKnownCategories = Array.from(new Set([...availableCategories, ...visibleExpenses.map((e) => e.category || "Other")]));
  const byCategory = allKnownCategories.map((cat) => ({
    cat,
    total: categorySource.filter((e) => e.category === cat).reduce((s, e) => s + e.amount, 0),
  })).filter((c) => c.total > 0);

  return (
    <div className="p-4 sm:p-6 space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-xl font-bold text-gray-800 dark:text-white">Expenses</h2>
          <p className="text-sm text-gray-400 dark:text-gray-500">Track and manage your operational costs</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 bg-gray-100 dark:bg-slate-800 p-1 rounded-xl">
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
          <button
            onClick={handleOpenModal}
            className="flex items-center gap-2 bg-orange-600 hover:bg-orange-700 text-white px-4 py-2 rounded-lg text-sm font-semibold transition-colors"
          >
            <Plus className="w-4 h-4" />
            Record Expense
          </button>
        </div>
      </div>

      {/* Active Shift / Appointed Cart Notice (Vendor View) */}
      {isVendor && activeCartId && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/40 p-3 text-xs text-amber-900 dark:text-amber-200 flex items-center justify-between gap-2 shadow-xs">
          <div className="flex items-center gap-2.5 min-w-0">
            <MapPin className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <div className="min-w-0">
              <p className="font-bold text-amber-950 dark:text-amber-100">
                Active Shift: {cartLabel}
              </p>
              <p className="text-[11px] text-amber-800 dark:text-amber-300 mt-0.5">
                Log street operational expenses (ice, LPG, fare) for this cart shift
              </p>
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-amber-200 text-amber-900 dark:bg-amber-900 dark:text-amber-100 border border-amber-300 dark:border-amber-700 shrink-0">
            {cartLabel}
          </span>
        </div>
      )}

      {/* Expense Success Notification */}
      {expenseSuccessToast && (
        <div className="rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50/80 dark:bg-emerald-950/40 p-3 text-xs text-emerald-900 dark:text-emerald-200 flex items-center justify-between gap-2 shadow-xs animate-in fade-in slide-in-from-top-1">
          <div className="flex items-center gap-2.5 min-w-0">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <div className="min-w-0">
              <p className="font-bold text-emerald-950 dark:text-emerald-100">
                Expense Recorded Successfully • ₱{expenseSuccessToast.amount.toLocaleString()}
              </p>
              <p className="text-[11px] text-emerald-700 dark:text-emerald-300 mt-0.5">
                {expenseSuccessToast.description} ({expenseSuccessToast.category})
              </p>
            </div>
          </div>
          <button
            onClick={() => setExpenseSuccessToast(null)}
            className="text-emerald-700 dark:text-emerald-300 hover:text-emerald-950 dark:hover:text-white p-1 rounded-lg hover:bg-emerald-200/50 dark:hover:bg-emerald-800/50 transition-colors shrink-0"
            aria-label="Close notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Summary Cards */}
      <div className={`grid grid-cols-1 sm:grid-cols-2 ${isAdmin ? "lg:grid-cols-4" : "lg:grid-cols-3"} gap-4`}>
        {/* Card 1: Today's Shift Expenses */}
        <div className="bg-white dark:bg-slate-900 rounded-xl p-4 sm:p-5 border border-gray-200 dark:border-slate-800 flex flex-col justify-between">
          <div className="flex items-center justify-between mb-2.5 min-h-[36px]">
            <div className="w-9 h-9 rounded-lg flex items-center justify-center bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-900/50">
              <TrendingDown className="w-4 h-4" />
            </div>
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-900/60">
              Today
            </span>
          </div>
          <div>
            <p className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white mt-1 leading-tight tracking-tight">₱{effectiveTodayExpenses.toLocaleString()}</p>
            <p className="text-sm font-semibold text-gray-700 dark:text-gray-300 mt-0.5">{isAdmin ? "Today's Expenses" : "Shift Expenses (Today)"}</p>
            <p className="text-xs text-gray-400 dark:text-gray-500 mt-0.5">Resets daily at midnight</p>
          </div>
        </div>

        {/* Card 2: This Month's Expenses (Month-to-Date / MTD - Automatic Monthly Reset) */}
        <div className="bg-white dark:bg-slate-900 rounded-xl p-4 sm:p-5 border border-purple-200/80 dark:border-purple-900/60 flex flex-col justify-between">
          <div className="flex items-center justify-between mb-2.5 min-h-[36px]">
            <div className="w-9 h-9 rounded-lg flex items-center justify-center bg-purple-50 dark:bg-purple-950/60 text-purple-600 dark:text-purple-400 border border-purple-200 dark:border-purple-900/50">
              <CalendarDays className="w-4 h-4" />
            </div>
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded border bg-purple-50 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300 border-purple-200 dark:border-purple-800/60">
              <RotateCcw className="w-3 h-3" />
              Monthly (MTD)
            </span>
          </div>
          <div>
            <p className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white mt-1 leading-tight tracking-tight">₱{thisMonthExpenses.toLocaleString()}</p>
            <p className="text-sm font-semibold text-gray-700 dark:text-gray-300 mt-0.5">This Month ({currentMonthName})</p>
            <p className="text-xs text-purple-600 dark:text-purple-400 mt-0.5 font-medium">Resets on 1st of every month</p>
          </div>
        </div>

        {isAdmin ? (
          <>
            {/* Card 3: Month Net Profit (MTD) */}
            <div className="bg-white dark:bg-slate-900 rounded-xl p-4 sm:p-5 border border-gray-200 dark:border-slate-800 flex flex-col justify-between">
              <div className="flex items-center justify-between mb-2.5 min-h-[36px]">
                <div className={`w-9 h-9 rounded-lg flex items-center justify-center ${thisMonthNetProfit >= 0 ? "bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-900/50" : "bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-900/50"}`}>
                  <TrendingUp className="w-4 h-4" />
                </div>
                <span className={`inline-flex items-center text-[11px] font-semibold px-2 py-0.5 rounded border ${
                  thisMonthNetProfit >= 0 
                    ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800/60" 
                    : "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-400 border-rose-200 dark:border-rose-800/60"
                }`}>
                  {thisMonthNetProfit >= 0 ? "Profitable" : "Deficit"}
                </span>
              </div>
              <div>
                <p className={`text-xl sm:text-2xl font-bold mt-1 leading-tight tracking-tight ${thisMonthNetProfit >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                  {thisMonthNetProfit >= 0 ? "+" : ""}₱{thisMonthNetProfit.toLocaleString()}
                </p>
                <p className="text-sm font-semibold text-gray-700 dark:text-gray-300 mt-0.5">Month Net Profit (MTD)</p>
                <p className="text-xs text-gray-400 dark:text-gray-500 mt-0.5">Sales ₱{thisMonthSales.toLocaleString()} − Exp ₱{thisMonthExpenses.toLocaleString()}</p>
              </div>
            </div>

            {/* Card 4: Permanent Historical Audit Ledger */}
            <div className="bg-white dark:bg-slate-900 rounded-xl p-4 sm:p-5 border border-gray-200 dark:border-slate-800 flex flex-col justify-between">
              <div className="flex items-center justify-between mb-2.5 min-h-[36px]">
                <div className="w-9 h-9 rounded-lg flex items-center justify-center bg-orange-50 dark:bg-orange-950/60 text-orange-600 dark:text-orange-400 border border-orange-200 dark:border-orange-900/50">
                  <DollarSign className="w-4 h-4" />
                </div>
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-orange-50 dark:bg-orange-950/60 text-orange-700 dark:text-orange-400 border border-orange-200 dark:border-orange-900/60">
                  Audit Ledger
                </span>
              </div>
              <div>
                <p className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white mt-1 leading-tight tracking-tight">₱{totalExpenses.toLocaleString()}</p>
                <p className="text-sm font-semibold text-gray-700 dark:text-gray-300 mt-0.5">All-Time Total</p>
                <p className="text-xs text-gray-400 dark:text-gray-500 mt-0.5">{visibleExpenses.length} historical records preserved</p>
              </div>
            </div>
          </>
        ) : (
          <>
            {/* Vendor Card 3: Shift Net Cash */}
            <div className="bg-white dark:bg-slate-900 rounded-xl p-4 sm:p-5 border border-gray-200 dark:border-slate-800 flex flex-col justify-between">
              <div className="flex items-center justify-between mb-2.5 min-h-[36px]">
                <div className={`w-9 h-9 rounded-lg flex items-center justify-center ${netProfit >= 0 ? "bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-900/50" : "bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-900/50"}`}>
                  <TrendingUp className="w-4 h-4" />
                </div>
                <span className={`inline-flex items-center text-[11px] font-semibold px-2 py-0.5 rounded border ${
                  netProfit >= 0 
                    ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800/60" 
                    : "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-400 border-rose-200 dark:border-rose-800/60"
                }`}>
                  {netProfit >= 0 ? "Net Positive" : "Deficit"}
                </span>
              </div>
              <div>
                <p className={`text-xl sm:text-2xl font-bold mt-1 leading-tight tracking-tight ${netProfit >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                  {netProfit >= 0 ? "+" : ""}₱{netProfit.toLocaleString()}
                </p>
                <p className="text-sm font-semibold text-gray-700 dark:text-gray-300 mt-0.5">Shift Net Cash</p>
                <p className="text-xs text-gray-400 dark:text-gray-500 mt-0.5">Cart Sales ₱{todaySales.toLocaleString()} − Expenses ₱{effectiveTodayExpenses.toLocaleString()}</p>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Period Filter Bar & Lifecycle Info Notice */}
      <div className="space-y-3">
        <div className="bg-white dark:bg-slate-900 rounded-xl p-3 border border-gray-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 shadow-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-semibold text-gray-500 dark:text-gray-400 flex items-center gap-1.5 mr-1">
              <Filter className="w-3.5 h-3.5 text-gray-400" />
              Period:
            </span>
            <button
              type="button"
              onClick={() => { setSelectedPeriod("this-month"); setFilterDate(""); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 ${
                selectedPeriod === "this-month" && !filterDate
                  ? "bg-orange-600 text-white shadow-xs"
                  : "bg-gray-100 dark:bg-slate-800 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-slate-700"
              }`}
            >
              <CalendarDays className="w-3.5 h-3.5" />
              This Month ({currentMonthName})
            </button>
            <button
              type="button"
              onClick={() => { setSelectedPeriod("today"); setFilterDate(""); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                selectedPeriod === "today" && !filterDate
                  ? "bg-orange-600 text-white shadow-xs"
                  : "bg-gray-100 dark:bg-slate-800 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-slate-700"
              }`}
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => { setSelectedPeriod("last-month"); setFilterDate(""); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                selectedPeriod === "last-month" && !filterDate
                  ? "bg-orange-600 text-white shadow-xs"
                  : "bg-gray-100 dark:bg-slate-800 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-slate-700"
              }`}
            >
              Last Month ({lastMonthName})
            </button>
            <button
              type="button"
              onClick={() => { setSelectedPeriod("all"); setFilterDate(""); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                selectedPeriod === "all" && !filterDate
                  ? "bg-orange-600 text-white shadow-xs"
                  : "bg-gray-100 dark:bg-slate-800 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-slate-700"
              }`}
            >
              All-Time Ledger
            </button>
          </div>

          {/* Specific Date Filter */}
          <div className="flex items-center gap-2">
            <label htmlFor="expenses-input-1" className="text-xs text-gray-400 dark:text-gray-500 font-medium">Specific date:</label>
            <input
              id="expenses-input-1"
              name="expenses_input_1"
              type="date"
              value={filterDate}
              onChange={(e) => {
                setFilterDate(e.target.value);
                if (e.target.value) {
                  setSelectedPeriod("custom");
                } else {
                  setSelectedPeriod("this-month");
                }
              }}
              className="px-2.5 py-1 rounded-lg border border-gray-200 dark:border-slate-800 bg-gray-50 dark:bg-slate-950 text-xs focus:outline-none focus:ring-2 focus:ring-orange-400"
            />
            {filterDate && (
              <button
                type="button"
                onClick={() => { setFilterDate(""); setSelectedPeriod("this-month"); }}
                className="text-xs text-gray-400 dark:text-gray-500 hover:text-red-500 p-1"
                title="Clear date filter"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Monthly Reset Accounting Info Notice */}
        <div className="rounded-xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/30 p-2.5 sm:p-3 text-xs text-blue-900 dark:text-blue-200 flex items-center justify-between gap-2 shadow-xs">
          <div className="flex items-center gap-2.5 min-w-0">
            <RotateCcw className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <p className="text-xs text-blue-900 dark:text-blue-200 leading-relaxed">
              <span className="font-bold">Monthly Reset Cycle:</span> Operating expenses count on a Month-to-Date (MTD) basis and automatically reset on the 1st of every month. All past records remain permanently archived in the All-Time Ledger for financial audits and reporting.
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Expense Records Table */}
        <div className="lg:col-span-2 bg-white dark:bg-slate-900 rounded-xl border border-gray-200 dark:border-slate-800 overflow-hidden">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 p-4 border-b border-gray-100 dark:border-slate-800">
            <div>
              <h3 className="font-semibold text-gray-800 dark:text-white">
                {selectedPeriod === "this-month" && !filterDate ? `Expense Records — ${currentMonthFullName}` :
                 selectedPeriod === "today" && !filterDate ? "Today's Expense Records" :
                 selectedPeriod === "last-month" && !filterDate ? `Expense Records — ${lastMonthFullName}` :
                 selectedPeriod === "all" && !filterDate ? "All Historical Expense Records" :
                 filterDate ? `Expense Records — ${filterDate}` :
                 "Expense Records"}
              </h3>
              <p className="text-xs text-gray-400 dark:text-gray-500 mt-0.5">
                Showing {filtered.length} {filtered.length === 1 ? "record" : "records"} • Total: ₱{filtered.reduce((s, e) => s + e.amount, 0).toLocaleString()}
              </p>
            </div>
            <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-gray-100 dark:bg-slate-800 text-gray-600 dark:text-gray-400 shrink-0 self-start sm:self-center">
              {selectedPeriod === "this-month" && !filterDate ? `MTD (${currentMonthName})` :
               selectedPeriod === "today" && !filterDate ? "Today" :
               selectedPeriod === "last-month" && !filterDate ? `Closed (${lastMonthName})` :
               selectedPeriod === "all" && !filterDate ? "Full Ledger" :
               "Filtered"}
            </span>
          </div>
          {filtered.length === 0 && mobileView === "cards" && (
            <div className="md:hidden px-4 py-8 text-center text-sm text-gray-400 dark:text-gray-500">
              No expense records found.
            </div>
          )}
          {filtered.length > 0 && (
            <div className={mobileView === "cards" ? "md:hidden p-4 space-y-3" : "hidden"}>
              {filtered.map((e) => (
                <div key={e.id} className="rounded-2xl border border-gray-100 dark:border-slate-800 bg-gray-50 dark:bg-slate-950 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-gray-800 dark:text-white truncate" title={e.description}>{e.description}</p>
                      <p className="text-xs text-gray-400 dark:text-gray-500">{e.date.split("T")[0]}</p>
                      {e.date.split("T")[0] === TODAY && (
                        <span className="inline-block mt-1 text-[11px] bg-orange-100 text-orange-600 px-2 py-0.5 rounded-full">Today</span>
                      )}
                    </div>
                    <p className="text-sm font-bold text-red-600 flex-shrink-0">₱{e.amount.toLocaleString()}</p>
                  </div>
                  <div className="mt-3 flex items-center justify-between gap-2">
                    <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap ${categoryColors[e.category] || "bg-gray-100 dark:bg-slate-800 text-gray-600 dark:text-gray-400"}`}>
                      {e.category}
                    </span>
                    {isAdmin && (
                      <button
                        onClick={() => handleDeleteExpense(e.id, e.description, e.amount)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-red-200 text-red-600 hover:bg-red-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete
                      </button>
                    )}
                  </div>
                </div>
              ))}
              <div className="rounded-2xl border border-red-100 bg-red-50 p-4">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-gray-700 dark:text-gray-300">Total</span>
                  <span className="text-sm font-bold text-red-600">
                    ₱{filtered.reduce((s, e) => s + e.amount, 0).toLocaleString()}
                  </span>
                </div>
              </div>
            </div>
          )}
          <div className={`${mobileView === "table" ? "block" : "hidden"} md:block overflow-x-auto`}>
            <table className="w-full text-left border-collapse min-w-[620px]">
              <thead>
                <tr className="bg-gray-50 dark:bg-slate-950 border-b border-gray-100 dark:border-slate-800">
                  <th className="w-32 px-4 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide whitespace-nowrap">
                    Date
                  </th>
                  <th className="w-56 px-4 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide whitespace-nowrap">
                    Category
                  </th>
                  <th className="min-w-[180px] px-4 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide">
                    Description
                  </th>
                  <th className="w-28 px-4 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide whitespace-nowrap text-right">
                    Amount
                  </th>
                  <th className="w-12 px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50 dark:divide-slate-800">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center text-sm text-gray-400 dark:text-gray-500">
                      No expense records found.
                    </td>
                  </tr>
                ) : (
                  filtered.map((e) => (
                    <tr key={e.id} className={`hover:bg-gray-50/70 dark:hover:bg-slate-800/60 dark:bg-slate-950 transition-colors ${dateOnly(e.date) === TODAY ? "bg-orange-50/20" : ""}`}>
                      <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-300 whitespace-nowrap">
                        <span className="font-mono text-xs">{dateOnly(e.date)}</span>
                        {dateOnly(e.date) === TODAY && (
                          <span className="ml-2 inline-flex items-center text-[10px] font-semibold bg-orange-100 text-orange-700 dark:bg-orange-950/60 dark:text-orange-400 border border-orange-200 dark:border-orange-800/50 px-1.5 py-0.5 rounded-full whitespace-nowrap font-sans">
                            Today
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap ${categoryColors[e.category] || "bg-gray-100 dark:bg-slate-800 text-gray-600 dark:text-gray-400"}`}>
                          {e.category}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-sm text-gray-700 dark:text-gray-300 min-w-[180px]">
                        <span className="line-clamp-2" title={e.description}>{e.description}</span>
                      </td>
                      <td className="px-4 py-3 text-sm font-bold text-red-600 dark:text-red-400 whitespace-nowrap text-right font-mono">
                        ₱{e.amount.toLocaleString()}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {isAdmin && (
                          <button
                            onClick={() => handleDeleteExpense(e.id, e.description, e.amount)}
                            className="p-1.5 rounded-lg text-gray-400 dark:text-gray-500 hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-950/50 dark:hover:text-red-400 transition-colors"
                            title="Delete expense"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {filtered.length > 0 && (
                <tfoot>
                  <tr className="bg-red-50/70 dark:bg-red-950/20 border-t border-red-100 dark:border-red-900/40">
                    <td colSpan={3} className="px-4 py-3 text-sm font-bold text-gray-800 dark:text-gray-200 whitespace-nowrap">
                      Total
                    </td>
                    <td className="px-4 py-3 text-sm font-bold text-red-600 dark:text-red-400 whitespace-nowrap text-right font-mono">
                      ₱{filtered.reduce((s, e) => s + e.amount, 0).toLocaleString()}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>

        {/* Right Column — P&L Summary only for admin */}
        <div className="space-y-4">
          {/* Category Breakdown */}
          <div className="bg-white dark:bg-slate-900 rounded-xl p-5 border border-gray-200 dark:border-slate-800">
            <h3 className="font-semibold text-gray-800 dark:text-white mb-4">
              By Category ({selectedPeriod === "this-month" && !filterDate ? currentMonthName : selectedPeriod === "today" && !filterDate ? "Today" : selectedPeriod === "last-month" && !filterDate ? lastMonthName : selectedPeriod === "all" && !filterDate ? "All-Time" : "Filtered"})
            </h3>
            {byCategory.length === 0 ? (
              <p className="text-sm text-gray-400 dark:text-gray-500 text-center py-4">No data yet</p>
            ) : (
              <div className="space-y-3">
                {byCategory.sort((a, b) => b.total - a.total).map(({ cat, total }) => {
                  const pct = periodTotal > 0 ? Math.round((total / periodTotal) * 100) : 0;
                  return (
                    <div key={cat}>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="text-sm text-gray-600 dark:text-gray-400 truncate">{cat}</span>
                        <span className="text-sm font-medium text-gray-800 dark:text-white flex-shrink-0">₱{total.toLocaleString()}</span>
                      </div>
                      <div className="h-2 bg-gray-100 dark:bg-slate-800 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-orange-500 dark:bg-orange-400 rounded-full transition-all duration-500"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <p className="text-xs text-gray-400 dark:text-gray-500 mt-0.5">{pct}% of period total</p>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Net Summary — admin only */}
          {isAdmin && (
            <div className="bg-white dark:bg-slate-900 rounded-xl p-5 border border-gray-200 dark:border-slate-800">
              <div className="flex items-center justify-between mb-4 pb-3 border-b border-gray-200 dark:border-slate-800">
                <div className="flex items-center gap-2">
                  <h4 className="font-semibold text-gray-800 dark:text-white text-sm sm:text-base">
                    {pnlView === "month" ? "Month P&L" : "Today P&L"}
                  </h4>
                  <div className="flex items-center bg-gray-100 dark:bg-slate-800 rounded-lg p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setPnlView("month")}
                      className={`px-2 py-0.5 rounded font-medium transition-colors ${
                        pnlView === "month" ? "bg-white dark:bg-slate-900 text-gray-900 dark:text-white shadow-xs" : "text-gray-500 dark:text-gray-400"
                      }`}
                    >
                      Month
                    </button>
                    <button
                      type="button"
                      onClick={() => setPnlView("today")}
                      className={`px-2 py-0.5 rounded font-medium transition-colors ${
                        pnlView === "today" ? "bg-white dark:bg-slate-900 text-gray-900 dark:text-white shadow-xs" : "text-gray-500 dark:text-gray-400"
                      }`}
                    >
                      Today
                    </button>
                  </div>
                </div>
                <span className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${
                  (pnlView === "month" ? thisMonthNetProfit : netProfit) >= 0 
                    ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800/60" 
                    : "bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-400 border-rose-200 dark:border-rose-800/60"
                }`}>
                  {(pnlView === "month" ? thisMonthNetProfit : netProfit) >= 0 ? "Profitable" : "Deficit"}
                </span>
              </div>
              <div className="space-y-3">
                <div className="flex justify-between items-center text-sm">
                  <span className="text-gray-500 dark:text-gray-400">
                    {pnlView === "month" ? `Gross Sales (${currentMonthName})` : "Gross Sales (Today)"}
                  </span>
                  <span className="font-semibold text-gray-800 dark:text-white">
                    ₱{(pnlView === "month" ? thisMonthSales : todaySales).toLocaleString()}
                  </span>
                </div>
                <div className="flex justify-between items-center text-sm">
                  <span className="text-gray-500 dark:text-gray-400">
                    {pnlView === "month" ? "Total Expenses (MTD)" : "Total Expenses (Today)"}
                  </span>
                  <span className="font-semibold text-rose-600 dark:text-rose-400">
                    − ₱{(pnlView === "month" ? thisMonthExpenses : effectiveTodayExpenses).toLocaleString()}
                  </span>
                </div>
                <div className="h-px bg-gray-100 dark:bg-slate-800 my-2" />
                <div className="flex justify-between items-center">
                  <span className="font-semibold text-gray-800 dark:text-white">
                    {pnlView === "month" ? "Month Net Profit" : "Net Profit"}
                  </span>
                  <span className={`font-bold text-lg ${(pnlView === "month" ? thisMonthNetProfit : netProfit) >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                    {(pnlView === "month" ? thisMonthNetProfit : netProfit) >= 0 ? "+" : ""}₱{(pnlView === "month" ? thisMonthNetProfit : netProfit).toLocaleString()}
                  </span>
                </div>
                {(pnlView === "month" ? thisMonthNetProfit : netProfit) < 0 && (
                  <div className="flex items-center gap-1.5 p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 text-xs border border-rose-100 dark:border-rose-900/50 mt-1">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>Operating at a loss for this period. Review expenses.</span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Add Expense Modal */}
      {showModal && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-slate-900 rounded-xl p-6 w-full max-w-md border border-gray-200 dark:border-slate-800 shadow-lg">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="font-bold text-gray-900 dark:text-white">
                  Record Expense
                </h3>
                {isVendor && cartLabel && (
                  <p className="text-xs text-orange-600 dark:text-orange-400 mt-0.5 font-medium">
                    {cartLabel} • {currentUser?.name || "Assigned Vendor"}
                  </p>
                )}
              </div>
              <button onClick={() => setShowModal(false)} className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-200">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label htmlFor="expenses-input-2" className="text-xs font-semibold text-gray-700 dark:text-gray-300 block mb-1">Date</label>
                <input
                  id="expenses-input-2"
                  name="expenses_input_2" type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500" />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                    Expense Category / Tag
                  </label>
                  {isAdmin && (
                    <div className="flex items-center gap-2">
                      {isManagingTags && (
                        <button
                          type="button"
                          onClick={handleResetCategories}
                          className="text-[11px] text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
                          title="Reset to default category tags"
                        >
                          Reset Defaults
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setIsManagingTags(!isManagingTags);
                          setShowNewTagInput(false);
                        }}
                        className="text-[11px] text-orange-600 dark:text-orange-400 hover:underline font-medium"
                      >
                        {isManagingTags ? "Done" : "Manage Tags"}
                      </button>
                    </div>
                  )}
                </div>

                {/* Dropdown Selector for Fast and Accurate Choice */}
                <select
                  id="expenses-select-3"
                  name="expenses_select_3"
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
                  className="w-full px-3 py-2 mb-2 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-medium text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500 shadow-xs"
                >
                  {availableCategories.map((c) => (
                    <option key={c} value={c}>
                      {c === "Damaged / Expired Goods" ? "Damaged / Dropped Goods" : c}
                    </option>
                  ))}
                </select>

                {/* Interactive Category Tag Pills */}
                <div className="space-y-1">
                  <p className="text-[11px] text-gray-400 dark:text-gray-500 font-medium">Quick Category Tags:</p>
                  <div className="flex flex-wrap gap-1.5 items-center">
                    {availableCategories.map((c) => (
                      <div key={c} className="inline-flex items-center group">
                        <button
                          type="button"
                          onClick={() => setForm({ ...form, category: c })}
                          className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                            form.category === c 
                              ? "bg-orange-600 text-white shadow-xs font-semibold ring-2 ring-orange-400/40" 
                              : "bg-gray-100 dark:bg-slate-800 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-slate-700"
                          }`}
                        >
                          {c === "Damaged / Expired Goods" ? "Damaged / Dropped Goods" : c}
                        </button>
                        {isAdmin && isManagingTags && (
                          <button
                            type="button"
                            onClick={() => handleDeleteCategory(c)}
                            className="ml-0.5 p-0.5 rounded-full hover:bg-rose-100 dark:hover:bg-rose-900/50 text-rose-500 transition-colors"
                            title={`Remove "${c}" tag`}
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    ))}

                    {/* Add New Tag - Admin only */}
                    {isAdmin && (
                      showNewTagInput ? (
                        <div className="flex items-center gap-1 bg-white dark:bg-slate-800 p-0.5 rounded-md border border-orange-500 shadow-xs animate-in fade-in">
                          <input
                            id="expenses-input-4"
                            name="expenses_input_4"
                            type="text"
                            placeholder="Tag name..."
                            value={newTagText}
                            onChange={(e) => setNewTagText(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                handleAddNewCategory();
                              } else if (e.key === "Escape") {
                                setShowNewTagInput(false);
                                setNewTagText("");
                              }
                            }}
                            className="px-2 py-0.5 text-xs bg-transparent text-gray-800 dark:text-gray-200 w-28 focus:outline-none"
                            autoFocus
                          />
                          <button
                            type="button"
                            onClick={handleAddNewCategory}
                            className="px-2 py-0.5 bg-orange-600 hover:bg-orange-700 text-white rounded text-[11px] font-medium"
                          >
                            Add
                          </button>
                          <button
                            type="button"
                            onClick={() => { setShowNewTagInput(false); setNewTagText(""); }}
                            className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 p-0.5"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setShowNewTagInput(true)}
                          className="px-2 py-1 rounded-md text-xs font-medium border border-dashed border-gray-300 dark:border-slate-700 text-gray-500 dark:text-gray-400 hover:border-orange-500 hover:text-orange-600 dark:hover:text-orange-400 flex items-center gap-1 transition-colors"
                          title="Add a custom category tag"
                        >
                          <Plus className="w-3 h-3" />
                          <span>New Tag</span>
                        </button>
                      )
                    )}
                  </div>
                </div>
              </div>

              <div>
                <label htmlFor="expenses-input-5" className="text-xs font-semibold text-gray-700 dark:text-gray-300 block mb-1">Description</label>
                <input
                  id="expenses-input-5"
                  name="expenses_input_5"
                  type="text"
                  placeholder={getExpensePlaceholder(form.category)}
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500"
                />
              </div>
              <div>
                <label htmlFor="expenses-input-6" className="text-xs font-semibold text-gray-700 dark:text-gray-300 block mb-1">Amount (₱)</label>
                <input
                  id="expenses-input-6"
                  name="expenses_input_6"
                  type="text"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={form.amount}
                  onKeyDown={(e) => {
                    if (
                      ["Backspace", "Tab", "Enter", "Delete", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(e.key) ||
                      e.ctrlKey || e.metaKey
                    ) {
                      return;
                    }
                    if (e.key === "." && !form.amount.includes(".")) {
                      return;
                    }
                    if (!/^[0-9]$/.test(e.key)) {
                      e.preventDefault();
                    }
                  }}
                  onChange={(e) => {
                    let clean = e.target.value.replace(/[^0-9.]/g, '');
                    const parts = clean.split('.');
                    if (parts.length > 2) {
                      clean = parts[0] + '.' + parts.slice(1).join('');
                    }
                    if (parts.length === 2 && parts[1].length > 2) {
                      clean = parts[0] + '.' + parts[1].slice(0, 2);
                    }
                    setForm({ ...form, amount: clean });
                    if (clean !== "") {
                      const num = Number(clean);
                      if (isNaN(num) || num <= 0) {
                        setAmountError("Amount must be greater than ₱0.00");
                      } else {
                        setAmountError(null);
                      }
                    } else {
                      setAmountError(null);
                    }
                  }}
                  className={`w-full px-3 py-2 rounded-lg border bg-white dark:bg-slate-800 text-sm font-medium text-gray-900 dark:text-white focus:outline-none focus:ring-2 ${
                    amountError || (form.amount !== "" && Number(form.amount) <= 0)
                      ? "border-red-500 focus:ring-red-400"
                      : "border-gray-200 dark:border-slate-700 focus:ring-orange-500"
                  }`}
                />
                {(amountError || (form.amount !== "" && Number(form.amount) <= 0)) && (
                  <p className="text-xs text-red-500 font-medium mt-1">
                    Amount must be greater than ₱0.00
                  </p>
                )}
              </div>
            </div>
            <div className="flex gap-3 mt-5">
              <button onClick={() => { setShowModal(false); setAmountError(null); }} className="flex-1 py-2 rounded-lg border border-gray-200 dark:border-slate-700 text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-slate-800 transition-colors">
                Cancel
              </button>
              <button
                onClick={handleAdd}
                disabled={isSubmitting || !form.description.trim() || !form.amount || Number(form.amount) <= 0 || isNaN(Number(form.amount))}
                className="flex-1 py-2 rounded-lg bg-orange-600 hover:bg-orange-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-medium transition-colors flex items-center justify-center gap-1.5"
              >
                {isSubmitting ? "Saving..." : "Save Expense"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}