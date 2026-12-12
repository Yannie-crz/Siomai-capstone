import { useState, useRef, useEffect, Suspense } from "react";
import { NavLink, Outlet, useNavigate, useLocation } from "react-router";
import {
  LayoutDashboard, Package, ShoppingCart, Receipt, TrendingUp,
  MapPin, Truck, FileBarChart, Settings, Bell, ChevronDown,
  LogOut, User, Menu, AlertTriangle, Shield, ShoppingBag,
  Lock, ClipboardList, X, Factory, Check,
} from "lucide-react";
import { useApp, canAccess, ADMIN_ONLY_PAGES } from "../context/AppContext";
import { LoadingScreen } from "./LoadingScreen";
import { APP_VERSION, BUILD_NUMBER } from "../version";

const ALL_NAV_ITEMS = [
  { path: "/dashboard", label: "Dashboard", icon: LayoutDashboard, roles: ["admin", "vendor"] as const },
  { path: "/production", label: "Production", icon: Factory, roles: ["admin"] as const },
  { path: "/inventory", label: "Inventory", icon: Package, roles: ["admin", "vendor"] as const },
  { path: "/sales", label: "Sales", icon: ShoppingCart, roles: ["admin", "vendor"] as const },
  { path: "/expenses", label: "Expenses", icon: Receipt, roles: ["admin", "vendor"] as const },
  { path: "/dispatch", label: "Cart Dispatch", icon: ClipboardList, roles: ["admin", "vendor"] as const },
  { path: "/forecasting", label: "Forecasting", icon: TrendingUp, roles: ["admin"] as const },
  { path: "/location", label: "Location Monitor", icon: MapPin, roles: ["admin", "vendor"] as const },
  { path: "/reports", label: "Reports", icon: FileBarChart, roles: ["admin"] as const },
  { path: "/settings", label: "Settings", icon: Settings, roles: ["admin", "vendor"] as const },
];

export function Layout() {
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    if (typeof window === "undefined") return true;
    return window.innerWidth >= 768;
  });
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [darkMode, setDarkMode] = useState(() => {
    return localStorage.getItem('darkMode') === 'true';
  });
  const navigate = useNavigate();
  const location = useLocation();
  const notifRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const { lowStockItems, todaySales, todayExpenses, currentUser, logout, isAdmin, isVendor, markAllNotificationsRead, markNotificationRead, clearAllNotifications, dismissNotification } = useApp();

  // Apply dark mode globally
  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    localStorage.setItem('darkMode', darkMode.toString());
  }, [darkMode]);

  // Listen for dark mode changes from other pages/components (custom event)
  useEffect(() => {
    const handleDarkModeChange = (e: any) => {
      setDarkMode(e.detail.isDark);
    };
    window.addEventListener('darkModeChange', handleDarkModeChange);
    return () => window.removeEventListener('darkModeChange', handleDarkModeChange);
  }, []);

  // Redirect to login if not authenticated
  useEffect(() => {
    if (!currentUser) navigate("/");
  }, [currentUser, navigate]);

  // Reset scroll position on every page navigation and close mobile drawer
  useEffect(() => {
    mainRef.current?.scrollTo(0, 0);
    if (window.innerWidth < 768) {
      setSidebarOpen(false);
    }
  }, [location.pathname]);

  const role = currentUser?.role ?? "vendor";
  const navItems = ALL_NAV_ITEMS.filter((item) => item.roles.includes(role as "admin" | "vendor"));
  const normalizedPath =
    location.pathname === "/locations"
      ? "/location"
      : location.pathname === "/dispatches"
      ? "/dispatch"
      : location.pathname;
  const currentPage = ALL_NAV_ITEMS.find((n) => n.path === normalizedPath)?.label ?? "Dashboard";
  const isCurrentPageRestricted = ADMIN_ONLY_PAGES.includes(location.pathname) && isVendor;

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) setNotifOpen(false);
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) setProfileOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const handleNavClick = () => {
    if (window.innerWidth < 768) setSidebarOpen(false);
  };

  const handleLogout = async () => {
    await logout();
    navigate("/");
  };

  const todayNetProfit = todaySales - todayExpenses;
  const { notifications } = useApp();
  const unreadCount = Math.min(9, notifications.filter((n) => !n.readAt).length);

  if (!currentUser) return null;

  return (
    <div className="flex h-screen h-[100dvh] bg-gray-50 dark:bg-slate-950 overflow-hidden relative">
      {/* Mobile Drawer Backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/40 backdrop-blur-xs z-40 md:hidden transition-opacity duration-300"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 md:static md:z-20 ${
          sidebarOpen ? "w-64 translate-x-0" : "-translate-x-full md:translate-x-0 md:w-16"
        } transition-all duration-300 bg-white dark:bg-slate-900 border-r border-gray-200 dark:border-slate-800 flex flex-col overflow-hidden flex-shrink-0`}
      >
        {/* Logo */}
        <div className="h-16 flex items-center justify-between px-4 border-b border-gray-200 dark:border-slate-800 gap-3 flex-shrink-0">
          <div className="flex items-center gap-3 overflow-hidden">
            <img src={darkMode ? "/siomai-logo-dark.png" : "/siomai-logo.png"} alt="BCD Siomai" className="w-8 h-8 flex-shrink-0 object-contain transition-all duration-200" />
            {sidebarOpen && (
              <div className="overflow-hidden">
                <p className="text-sm font-bold text-gray-900 dark:text-white whitespace-nowrap tracking-tight">BCD Siomai</p>
                <p className="text-[11px] text-gray-400 dark:text-gray-500 whitespace-nowrap">Management System</p>
              </div>
            )}
          </div>
          {sidebarOpen && (
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              className="p-1.5 rounded-md text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-slate-800 md:hidden flex-shrink-0 transition-colors"
              aria-label="Close sidebar"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Role Badge */}
        {sidebarOpen && (
          <div className="mx-3 mt-3 px-3 py-2 rounded-lg flex items-center gap-2.5 bg-gray-50 dark:bg-slate-800/50 border border-gray-200 dark:border-slate-800">
            {isAdmin
              ? <Shield className="w-3.5 h-3.5 text-orange-600 dark:text-orange-400 flex-shrink-0" />
              : <ShoppingBag className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 flex-shrink-0" />
            }
            <div className="overflow-hidden flex-1 min-w-0">
              <p className="text-xs font-semibold text-gray-800 dark:text-gray-200 truncate">
                {currentUser.name}
              </p>
              <p className="text-[11px] text-gray-500 dark:text-gray-400 truncate">
                {currentUser.title}
              </p>
            </div>
            <span className={`text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded border ${
              isAdmin
                ? "bg-orange-50 dark:bg-orange-950/40 text-orange-600 dark:text-orange-400 border-orange-200 dark:border-orange-800/50"
                : "bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 border-blue-200 dark:border-blue-800/50"
            }`}>
              {role}
            </span>
          </div>
        )}

        {/* Navigation */}
        <nav className="flex-1 overflow-y-auto py-3 px-2 space-y-0.5">
          {/* Accessible nav items */}
          {navItems.map((item) => (
            <NavLink
              key={item.path}
              to={item.path}
              onClick={handleNavClick}
              title={!sidebarOpen ? item.label : undefined}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors group relative ${
                  isActive
                    ? "bg-orange-50 dark:bg-orange-500/15 text-orange-700 dark:text-orange-300 font-semibold"
                    : "text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-slate-800/60 hover:text-gray-900 dark:hover:text-white font-medium"
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <item.icon className={`w-4 h-4 flex-shrink-0 transition-colors ${
                    isActive ? "text-orange-600 dark:text-orange-400" : "text-gray-400 dark:text-gray-500 group-hover:text-gray-700 dark:group-hover:text-gray-300"
                  }`} />
                  {sidebarOpen && <span className="whitespace-nowrap flex-1">{item.label}</span>}
                  {item.path === "/inventory" && lowStockItems.length > 0 && sidebarOpen && (
                    <span className="bg-red-500 text-white text-[11px] rounded-full px-1.5 py-0.2 min-w-[18px] text-center font-bold flex-shrink-0">
                      {lowStockItems.length}
                    </span>
                  )}
                </>
              )}
            </NavLink>
          ))}
        </nav>

        {/* Live stats (admin only in sidebar) */}
        {sidebarOpen && isAdmin && (
          <div className="mx-2 mb-2 p-3 rounded-lg border border-gray-200 dark:border-slate-800 bg-gray-50/50 dark:bg-slate-900/50">
            <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-2">Today's Overview</p>
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs">
                <span className="text-gray-500 dark:text-gray-400">Sales</span>
                <span className="font-semibold text-gray-900 dark:text-white">₱{todaySales.toLocaleString()}</span>
              </div>
              <div className="flex justify-between text-xs">
                <span className="text-gray-500 dark:text-gray-400">Expenses</span>
                <span className="font-semibold text-gray-900 dark:text-white">₱{todayExpenses.toLocaleString()}</span>
              </div>
              <div className="border-t border-gray-200 dark:border-slate-800 pt-1.5 flex justify-between text-xs">
                <span className="font-medium text-gray-600 dark:text-gray-300">Net Profit</span>
                <span className={`font-bold ${todayNetProfit >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                  {todayNetProfit >= 0 ? "+" : ""}₱{todayNetProfit.toLocaleString()}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Vendor task strip */}
        {sidebarOpen && isVendor && (
          <div className="mx-2 mb-2 p-3 rounded-lg border border-gray-200 dark:border-slate-800 bg-gray-50/50 dark:bg-slate-900/50">
            <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-1">Today's Sales</p>
            <p className="text-lg font-bold text-gray-900 dark:text-white">₱{todaySales.toLocaleString()}</p>
            <p className="text-[11px] text-gray-400 dark:text-gray-500">Active session</p>
          </div>
        )}

        {/* System Version Badge */}
        {sidebarOpen && (
          <div className="mx-2 mb-2 px-2.5 py-1.5 rounded-lg border border-gray-100 dark:border-slate-800/60 bg-gray-50/40 dark:bg-slate-900/40 flex items-center text-[10px] text-gray-400 dark:text-gray-500 font-mono select-none">
            <span className="flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              <span className="font-semibold text-gray-600 dark:text-gray-400">{APP_VERSION}</span>
            </span>
          </div>
        )}
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col overflow-hidden min-w-0 w-full">
        {/* Top Header */}
        <header className={`relative h-16 bg-white dark:bg-slate-900 border-b border-gray-200 dark:border-slate-800 flex items-center px-4 gap-4 flex-shrink-0 ${profileOpen || notifOpen ? "z-40" : "z-30"}`}>
          <button
            onClick={() => setSidebarOpen(!sidebarOpen)}
            className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-slate-800 dark:hover:bg-slate-800 text-gray-500 dark:text-gray-400 transition-colors flex-shrink-0"
          >
            <Menu className="w-5 h-5" />
          </button>

          {/* Breadcrumb */}
          <div className="flex items-center gap-2 flex-1 min-w-0">
            <img src={darkMode ? "/siomai-logo-dark.png" : "/siomai-logo.png"} alt="BCD Siomai" className="w-4 h-4 flex-shrink-0 object-contain transition-all duration-200" />
            <span className="text-xs text-gray-400 dark:text-gray-400 hidden sm:block">BCD Siomai</span>
            <span className="text-gray-300 dark:text-gray-600 dark:text-gray-400 hidden sm:block">/</span>
            <span className="text-sm font-semibold text-gray-800 dark:text-white truncate">{currentPage}</span>
            {isCurrentPageRestricted && (
              <span className="ml-1 flex items-center gap-1 text-xs text-red-500 dark:text-red-400 bg-red-50 dark:bg-red-900 px-2 py-0.5 rounded-full">
                <Lock className="w-3 h-3" /> Restricted
              </span>
            )}
          </div>

          {/* Low stock warning — admin only */}
          {isAdmin && lowStockItems.length > 0 && (
            <button
              onClick={() => navigate("/inventory")}
              className="hidden md:flex items-center gap-1.5 px-2.5 py-1 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/50 rounded-lg hover:bg-rose-100 dark:hover:bg-rose-900/30 transition-colors"
            >
              <AlertTriangle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
              <span className="text-xs text-rose-700 dark:text-rose-300 font-semibold whitespace-nowrap">{lowStockItems.length} low stock</span>
            </button>
          )}

          {/* Notifications */}
          <div className="relative flex-shrink-0" ref={notifRef}>
            <button
              onClick={() => {
                setNotifOpen(!notifOpen);
                setProfileOpen(false);
              }}
              className="p-2 rounded-lg border border-transparent hover:border-gray-200 dark:hover:border-slate-800 hover:bg-gray-100 dark:hover:bg-slate-800 text-gray-500 dark:text-gray-400 transition-colors relative"
              title="Notifications"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-[16px] bg-rose-600 text-white rounded-full flex items-center justify-center text-[10px] font-bold px-0.5">
                  {unreadCount}
                </span>
              )}
            </button>
            {notifOpen && (
              <div className="fixed left-2 right-2 top-16 w-[calc(100vw-1rem)] sm:left-auto sm:right-4 sm:w-80 sm:max-w-[24rem] bg-white dark:bg-slate-900 rounded-xl shadow-lg border border-gray-200 dark:border-slate-800 z-[9999] overflow-hidden box-border">
                <div className="px-4 py-3 border-b border-gray-200 dark:border-slate-800 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <p className="font-semibold text-gray-900 dark:text-white text-sm">Notifications</p>
                    {unreadCount > 0 && (
                      <span className="text-[11px] bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-400 font-semibold px-2 py-0.5 rounded-full">
                        {unreadCount} new
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2.5">
                    {unreadCount > 0 && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          markAllNotificationsRead();
                        }}
                        className="text-xs text-orange-600 hover:text-orange-700 dark:text-orange-400 font-semibold transition-colors"
                        title="Mark all notifications as read"
                      >
                        Mark all read
                      </button>
                    )}
                    {notifications.length > 0 && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          clearAllNotifications();
                        }}
                        className="text-xs text-gray-500 hover:text-rose-600 dark:text-gray-400 dark:hover:text-rose-400 font-medium transition-colors"
                      >
                        Clear all
                      </button>
                    )}
                  </div>
                </div>
                <div className="max-h-72 overflow-y-auto divide-y divide-gray-100 dark:divide-slate-800">
                  {notifications.length === 0 ? (
                    <div className="py-8 px-4 text-center">
                      <div className="w-10 h-10 rounded-full bg-gray-100 dark:bg-slate-800 flex items-center justify-center mx-auto mb-2 text-gray-400">
                        <Bell className="w-5 h-5" />
                      </div>
                      <p className="text-xs font-semibold text-gray-700 dark:text-gray-300">All caught up!</p>
                      <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-0.5">No active notifications</p>
                    </div>
                  ) : (
                    notifications.map((n) => {
                      const isUnread = !n.readAt;
                      return (
                        <div
                          key={n.id}
                          onClick={() => {
                            if (isUnread) markNotificationRead(n.id);
                            setNotifOpen(false);
                            if (n.text && n.text.includes("requested to update forgotten password")) {
                              navigate("/settings?tab=team");
                            } else if (n.type === "inventory" || (n.type === "danger" && n.text.includes("is low"))) {
                              navigate("/inventory");
                            } else if (n.type === "expenses") {
                              navigate("/expenses");
                            } else if (n.type === "location" || (n.text && /offline|maintenance|repair|cart/i.test(n.text))) {
                              navigate("/location");
                            } else if (n.type === "sales") {
                              navigate("/sales");
                            } else if (isAdmin && n.text && /batch|production/i.test(n.text)) {
                              navigate("/production");
                            }
                          }}
                          className={`px-4 py-3 cursor-pointer transition-colors group relative ${
                            isUnread
                              ? "bg-orange-50/40 dark:bg-slate-800/40 hover:bg-orange-50/70 dark:hover:bg-slate-800/70"
                              : "hover:bg-gray-50 dark:hover:bg-slate-800/60 opacity-80 hover:opacity-100"
                          }`}
                        >
                          <div className="flex gap-2.5 items-start">
                            <div
                              className={`mt-1.5 w-2 h-2 rounded-full flex-shrink-0 ${
                                isUnread
                                  ? (n.type === "danger"
                                      ? "bg-rose-500 ring-2 ring-rose-200 dark:ring-rose-950"
                                      : n.type === "warning"
                                      ? "bg-amber-500 ring-2 ring-amber-200 dark:ring-amber-950"
                                      : "bg-blue-500 ring-2 ring-blue-200 dark:ring-blue-950")
                                  : "bg-gray-300 dark:bg-slate-600"
                              }`}
                            />
                            <div className="flex-1 min-w-0 pr-2">
                              <p
                                className={`text-xs break-words leading-relaxed ${
                                  isUnread
                                    ? "font-semibold text-gray-900 dark:text-white"
                                    : "font-normal text-gray-600 dark:text-gray-400"
                                }`}
                              >
                                {n.text}
                              </p>
                              <div className="flex items-center gap-1.5 mt-0.5">
                                <span className="text-[11px] text-gray-400 dark:text-gray-500">
                                  {n.time ? new Date(n.time).toLocaleString() : "Just now"}
                                </span>
                                {!isUnread && (
                                  <span className="text-[10px] text-gray-400 font-medium">
                                    &bull; Read
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
                              {isUnread && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    markNotificationRead(n.id);
                                  }}
                                  className="p-1 text-gray-400 hover:text-orange-600 dark:hover:text-orange-400 transition-colors rounded"
                                  title="Mark as read"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  dismissNotification(n.id);
                                }}
                                className="p-1 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition-colors rounded"
                                title="Dismiss notification"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
                <div className="px-4 py-2 border-t border-gray-200 dark:border-slate-800 bg-gray-50/50 dark:bg-slate-900/50 flex items-center justify-between">
                  <button
                    onClick={() => {
                      setNotifOpen(false);
                      navigate("/settings?tab=notifications");
                    }}
                    className="text-xs text-gray-500 hover:text-orange-600 dark:text-gray-400 dark:hover:text-orange-400 font-medium transition-colors"
                  >
                    Notification settings
                  </button>
                  {isAdmin && (
                    <button onClick={() => { setNotifOpen(false); navigate("/inventory"); }}
                      className="text-xs text-orange-600 dark:text-orange-400 hover:text-orange-700 dark:hover:text-orange-300 font-semibold">
                      Inventory alerts →
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Profile */}
          <div className="relative flex-shrink-0" ref={profileRef}>
            <button
              onClick={() => { setProfileOpen(!profileOpen); setNotifOpen(false); }}
              className="flex items-center gap-2 px-2 py-1 rounded-lg border border-transparent hover:border-gray-200 dark:hover:border-slate-800 hover:bg-gray-100 dark:hover:bg-slate-800 transition-colors"
            >
              <div className={`w-7 h-7 rounded-md flex items-center justify-center font-bold text-xs ${isAdmin ? "bg-orange-50 dark:bg-orange-950 text-orange-600 dark:text-orange-400 border border-orange-200 dark:border-orange-900/50" : "bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-900/50"}`}>
                {currentUser.initials}
              </div>
              <div className="hidden sm:block text-left">
                <p className="text-xs font-semibold text-gray-800 dark:text-gray-200 leading-tight">{currentUser.name}</p>
                <p className="text-[10px] text-gray-400 dark:text-gray-500 leading-tight capitalize">
                  {currentUser.role}
                </p>
              </div>
              <ChevronDown className="w-3.5 h-3.5 text-gray-400 hidden sm:block" />
            </button>
            {profileOpen && (
              <div className="fixed top-16 right-4 w-56 bg-white dark:bg-slate-900 rounded-xl shadow-lg border border-gray-200 dark:border-slate-800 z-[9999] overflow-hidden">
                <div className="px-4 py-3 border-b border-gray-200 dark:border-slate-800">
                  <div className="flex items-center justify-between gap-2 mb-0.5">
                    <p className="text-sm font-semibold text-gray-900 dark:text-white truncate">{currentUser.name}</p>
                    <span className={`text-[10px] uppercase font-bold px-1.5 py-0.2 rounded border ${isAdmin ? "bg-orange-50 dark:bg-orange-950/40 text-orange-600 dark:text-orange-400 border-orange-200 dark:border-orange-800/60" : "bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 border-blue-200 dark:border-blue-800/60"}`}>
                      {currentUser.role}
                    </span>
                  </div>
                  <p className="text-xs text-gray-400 truncate">{currentUser.email}</p>
                </div>
                <button
                  onClick={() => { setProfileOpen(false); navigate("/settings?tab=profile"); }}
                  className="w-full flex items-center gap-2.5 px-4 py-2.5 hover:bg-gray-50 dark:hover:bg-slate-800 text-left text-xs font-medium text-gray-700 dark:text-gray-300 transition-colors"
                >
                  <User className="w-4 h-4 text-gray-400" />
                  <span>My Profile</span>
                </button>
                {isAdmin && (
                  <button
                    onClick={() => { setProfileOpen(false); navigate("/settings?tab=business"); }}
                    className="w-full flex items-center gap-2.5 px-4 py-2.5 hover:bg-gray-50 dark:hover:bg-slate-800 text-left text-xs font-medium text-gray-700 dark:text-gray-300 transition-colors"
                  >
                    <Settings className="w-4 h-4 text-gray-400" />
                    <span>System Settings</span>
                  </button>
                )}
                <button
                  onClick={handleLogout}
                  className="w-full flex items-center gap-2.5 px-4 py-2.5 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-left text-xs font-semibold text-rose-600 dark:text-rose-400 border-t border-gray-200 dark:border-slate-800 transition-colors"
                >
                  <LogOut className="w-4 h-4 text-rose-500" />
                  <span>Logout</span>
                </button>
              </div>
            )}
          </div>
          {/* Backdrop: covers content below the header (not the nav buttons) */}
          {(notifOpen || profileOpen) && (
            <div
              className="fixed top-16 inset-x-0 bottom-0 z-[9998]"
              onClick={() => { setNotifOpen(false); setProfileOpen(false); }}
            />
          )}
        </header>

        {/* Page Content */}
        <main ref={mainRef} className="flex-1 overflow-y-auto overflow-x-hidden min-w-0 bg-gray-50 dark:bg-slate-950">
          <Suspense fallback={<LoadingScreen message="Loading page..." />}>
            <Outlet />
          </Suspense>
        </main>
      </div>

      {/* Mobile sidebar overlay */}
      {sidebarOpen && (
        <div className="fixed inset-0 bg-black/20 dark:bg-black/40 z-30 md:hidden" onClick={() => setSidebarOpen(false)} />
      )}

    </div>
  );
}
