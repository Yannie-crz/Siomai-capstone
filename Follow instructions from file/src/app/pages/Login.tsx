import { useState, useEffect } from "react";
import { useNavigate } from "react-router";
import { Eye, EyeOff, Lock, Mail, Shield, ShoppingCart, CheckCircle, Loader2, AlertTriangle, X, Sun, Moon, ShieldAlert, Clock } from "lucide-react";
import { useApp } from "../context/AppContext";
import { APP_VERSION, BUILD_NUMBER } from "../version";

const API_BASE = import.meta.env.VITE_API_BASE || "http://localhost:4000";

const ROLE_INFO = {
  admin: {
    label: "Owner / Admin",
    color: "orange",
    icon: Shield,
    features: [
      "Full dashboard with P&L & analytics",
      "Inventory management (add, edit, restock)",
      "Sales recording & history",
      "Expenses with full financial summary",
      "Forecasting & demand prediction",
      "Location monitoring & analytics",
      "Food cart fleet management & tracking",
      "Reports with PDF & CSV export",
      "System settings & configuration",
    ],
  },
  vendor: {
    label: "Cart Vendor",
    color: "blue",
    icon: ShoppingCart,
    features: [
      "Simplified sales dashboard",
      "Record daily transactions",
      "View inventory stock levels",
      "Log deployment expenses",
      "Check-in current cart location",
      "Update personal profile",
    ],
  },
};

export function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [sessionExpired, setSessionExpired] = useState(false);
  const [selectedDemo, setSelectedDemo] = useState<"admin" | "vendor" | null>(null);
  const [isDark, setIsDark] = useState(() => {
    if (typeof window === "undefined") return false;
    return localStorage.getItem('darkMode') === 'true';
  });
  const [forgotModalOpen, setForgotModalOpen] = useState(false);
  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotError, setForgotError] = useState("");
  const [forgotSuccess, setForgotSuccess] = useState("");
  const [lockoutSeconds, setLockoutSeconds] = useState<number>(() => {
    if (typeof window === "undefined") return 0;
    try {
      const stored = sessionStorage.getItem("bcd_login_locked_until");
      if (stored) {
        const diff = Math.ceil((Number(stored) - Date.now()) / 1000);
        if (diff > 0) return diff;
        sessionStorage.removeItem("bcd_login_locked_until");
      }
    } catch (_) {}
    return 0;
  });
  const navigate = useNavigate();
  const { login } = useApp();
  const fillDemo = (_role: "admin" | "vendor") => {};

  useEffect(() => {
    if (lockoutSeconds <= 0) {
      sessionStorage.removeItem("bcd_login_locked_until");
      return;
    }
    const timer = setInterval(() => {
      setLockoutSeconds((prev) => {
        if (prev <= 1) {
          sessionStorage.removeItem("bcd_login_locked_until");
          clearInterval(timer);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [lockoutSeconds]);

  const formatTimer = (totalSeconds: number) => {
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!forgotEmail) return;
    setForgotLoading(true);
    setForgotError("");
    setForgotSuccess("");
    try {
      const res = await fetch(`${API_BASE}/api/password-reset-request`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: forgotEmail.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setForgotError(data.error || "Failed to submit request.");
      } else {
        setForgotSuccess(data.message || `Password reset request submitted for ${data.userName}. The administrator has been notified.`);
      }
    } catch (err) {
      setForgotError("Network error. Please try again.");
    } finally {
      setForgotLoading(false);
    }
  };

  useEffect(() => {
    if (typeof window !== "undefined") {
      const urlParams = new URLSearchParams(window.location.search);
      const isExpired = urlParams.get("expired") === "true" || sessionStorage.getItem("session_expired") === "true";
      if (isExpired) {
        setSessionExpired(true);
        sessionStorage.removeItem("session_expired");
        try {
          window.history.replaceState({}, document.title, window.location.pathname);
        } catch (e) {}
      }
    }
  }, []);

  useEffect(() => {
    const applyTheme = (dark: boolean) => {
      setIsDark(dark);
      if (dark) {
        document.documentElement.classList.add('dark');
      } else {
        document.documentElement.classList.remove('dark');
      }
    };
    const saved = localStorage.getItem('darkMode') === 'true';
    applyTheme(saved);

    const handleStorageChange = () => {
      const cur = localStorage.getItem('darkMode') === 'true';
      applyTheme(cur);
    };
    const handleDarkModeChange = (e: any) => {
      if (e?.detail?.isDark !== undefined) {
        applyTheme(e.detail.isDark);
      } else {
        handleStorageChange();
      }
    };
    window.addEventListener('storage', handleStorageChange);
    window.addEventListener('darkModeChange', handleDarkModeChange);
    return () => {
      window.removeEventListener('storage', handleStorageChange);
      window.removeEventListener('darkModeChange', handleDarkModeChange);
    };
  }, []);

  const toggleDarkMode = () => {
    const next = !isDark;
    setIsDark(next);
    if (next) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    localStorage.setItem('darkMode', String(next));
    window.dispatchEvent(new CustomEvent('darkModeChange', { detail: { isDark: next } }));
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lockoutSeconds > 0) return;
    setError("");
    setLoading(true);
    await new Promise((r) => setTimeout(r, 900));
    try {
      const user = await login(email, password);
      if (user) {
        sessionStorage.removeItem("bcd_login_locked_until");
        navigate("/dashboard");
      } else {
        setError("Invalid email or password. Please check your credentials and try again.");
      }
    } catch (err: any) {
      const msg = err?.message || "Invalid email or password. Please check your credentials and try again.";
      setError(msg);
      if (err?.locked || err?.status === 429 || err?.retryAfter) {
        const secs = Number(err.retryAfter) || 60;
        setLockoutSeconds(secs);
        const lockUntil = Date.now() + (secs * 1000);
        sessionStorage.setItem("bcd_login_locked_until", String(lockUntil));
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-slate-950 flex items-center justify-center p-4 transition-colors relative overflow-hidden">
      {/* Dynamic Background Image Layers with Smooth Cross-Fade Transition */}
      <div
        className={`fixed inset-0 bg-cover bg-center bg-no-repeat transition-opacity duration-700 pointer-events-none ${
          isDark ? "opacity-0" : "opacity-100"
        }`}
        style={{ backgroundImage: "url('/login-bg-light.jpg')" }}
        aria-hidden="true"
      />
      <div
        className={`fixed inset-0 bg-cover bg-center bg-no-repeat transition-opacity duration-700 pointer-events-none ${
          isDark ? "opacity-100" : "opacity-0"
        }`}
        style={{ backgroundImage: "url('/login-bg-dark.jpg')" }}
        aria-hidden="true"
      />

      {/* Subtle Ambient Overlay for optimal contrast */}
      <div
        className="fixed inset-0 pointer-events-none bg-white/10 dark:bg-black/30 transition-colors duration-700"
        aria-hidden="true"
      />

      {/* Theme Toggle Button */}
      <div className="fixed top-4 right-4 z-50">
        <button
          type="button"
          onClick={toggleDarkMode}
          className="p-2.5 rounded-xl border border-gray-200/80 dark:border-slate-800/80 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md text-gray-600 dark:text-gray-300 hover:bg-white dark:hover:bg-slate-800 shadow-md hover:shadow-lg transition-all cursor-pointer"
          title={isDark ? "Switch to Light Mode" : "Switch to Dark Mode"}
          aria-label={isDark ? "Switch to Light Mode" : "Switch to Dark Mode"}
        >
          {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-700" />}
        </button>
      </div>

      <div className="relative z-10 w-full max-w-md my-auto">
        {/* Logo */}
        <div className="text-center mb-6">
          <div className="w-20 h-20 mx-auto mb-3 rounded-2xl bg-white/95 dark:bg-slate-900/95 border border-gray-200/90 dark:border-slate-800/90 p-2 shadow-lg backdrop-blur-md flex items-center justify-center transition-colors">
            <img 
              src={isDark ? "/siomai-logo-dark.png" : "/siomai-logo.png"} 
              alt="BCD Siomai" 
              className="w-full h-full object-contain rounded-xl transition-all duration-300" 
            />
          </div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white tracking-tight drop-shadow-xs">BCD Siomai</h1>
          <p className="text-gray-600 dark:text-gray-300 text-sm font-medium drop-shadow-xs mt-1">Food Cart Management System</p>
        </div>

        <div className="bg-white/95 dark:bg-slate-900/90 backdrop-blur-md rounded-2xl p-8 border border-gray-200/90 dark:border-slate-800/90 shadow-2xl transition-colors">
          <div className="flex items-center justify-between mb-6">
            <div>
              <h2 className="text-lg font-semibold text-gray-900 dark:text-white">Log-In</h2>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                {selectedDemo ? `Logging in as ${ROLE_INFO[selectedDemo].label}` : "Enter your credentials to continue"}
              </p>
            </div>
            {selectedDemo && (
              <span className={`flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-md border ${
                selectedDemo === "admin" 
                  ? "bg-orange-50 dark:bg-orange-950/60 text-orange-700 dark:text-orange-400 border-orange-200 dark:border-orange-800/60" 
                  : "bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400 border-blue-200 dark:border-blue-800/60"
              }`}>
                {selectedDemo === "admin" ? <Shield className="w-3.5 h-3.5" /> : <ShoppingCart className="w-3.5 h-3.5" />}
                {ROLE_INFO[selectedDemo].label}
              </span>
            )}
          </div>

          {sessionExpired && (
            <div className="mb-4 px-4 py-3 bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800/60 text-amber-900 dark:text-amber-200 rounded-lg text-sm flex items-center justify-between">
              <div className="flex items-center gap-2 font-medium">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>Your session has expired due to 5 minutes of inactivity. Please log in again.</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSessionExpired(false);
                  sessionStorage.removeItem("session_expired");
                }}
                className="text-amber-700 dark:text-amber-300 hover:text-amber-900 ml-2"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {lockoutSeconds > 0 ? (
            <div className="mb-4 p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-red-700 dark:text-red-400 text-sm flex items-start gap-3 animate-in fade-in">
              <ShieldAlert className="w-5 h-5 text-red-500 shrink-0 mt-0.5" />
              <div className="flex-1">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-red-900 dark:text-red-300">Security Lockout Active</span>
                  <span className="inline-flex items-center gap-1 font-mono font-bold text-xs bg-red-100 dark:bg-red-950/80 text-red-800 dark:text-red-300 px-2 py-0.5 rounded border border-red-300 dark:border-red-800">
                    <Clock className="w-3 h-3" />
                    {formatTimer(lockoutSeconds)}
                  </span>
                </div>
                <p className="text-xs text-red-800/90 dark:text-red-300/90 mt-1">
                  Too many consecutive failed login attempts. To protect this account against brute-force attacks, logins have been temporarily locked. Please wait for the cooldown timer to expire.
                </p>
              </div>
            </div>
          ) : error ? (
            <div className="mb-4 px-4 py-3 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-300 rounded-lg text-sm">
              {error}
            </div>
          ) : null}

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label htmlFor="login-email" className="text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1.5 block">Email Address</label>
              <div className="relative">
                <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                <input
                  id="login-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={lockoutSeconds > 0 || loading}
                  className="w-full pl-10 pr-4 py-2.5 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-transparent transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                  required
                />
              </div>
            </div>

            <div>
              <label htmlFor="login-password" className="text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1.5 block">Password</label>
              <div className="relative">
                <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                <input
                  id="login-password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={lockoutSeconds > 0 || loading}
                  className="w-full pl-10 pr-10 py-2.5 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-transparent transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading || !email || !password || lockoutSeconds > 0}
              aria-busy={loading}
              className="w-full py-2.5 bg-orange-600 hover:bg-orange-700 text-white rounded-lg font-medium text-sm transition-colors disabled:opacity-60 disabled:cursor-not-allowed mt-2"
            >
              {loading ? (
                <span className="flex items-center justify-center gap-2 font-semibold">
                  <Loader2 className="w-4 h-4 animate-spin text-white" />
                  Logging in...
                </span>
              ) : lockoutSeconds > 0 ? (
                <span className="flex items-center justify-center gap-2 font-semibold text-white/95">
                  <Lock className="w-4 h-4" />
                  Temporarily Locked ({formatTimer(lockoutSeconds)})
                </span>
              ) : (
                "Log-In"
              )}
            </button>

            <div className="text-center mt-3">
              <button
                type="button"
                onClick={() => {
                  setForgotModalOpen(true);
                  setForgotError("");
                  setForgotSuccess("");
                  if (email) setForgotEmail(email);
                }}
                className="text-xs text-orange-600 dark:text-orange-400 hover:text-orange-700 font-medium"
              >
                Forgot password?
              </button>
            </div>
          </form>
        </div>

        <p className="text-center text-xs text-gray-400 dark:text-gray-500 mt-5 flex items-center justify-center gap-2">
          <span>© 2026 BCD Siomai · All rights reserved</span>
          <span>·</span>
          <span className="font-mono font-medium text-gray-500 dark:text-gray-400">{APP_VERSION}</span>
        </p>
      </div>

      {/* Forgot Password Modal */}
      {forgotModalOpen && (
        <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 text-gray-900 dark:text-white rounded-2xl p-6 shadow-2xl relative">
            <div className="flex items-center justify-between pb-4 border-b border-gray-200 dark:border-slate-800 mb-4">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-orange-50 dark:bg-orange-950/60 border border-orange-200 dark:border-orange-800/60 flex items-center justify-center text-orange-600 dark:text-orange-400">
                  <Lock className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-sm">Forgot Password?</h3>
                  <p className="text-xs text-gray-500 dark:text-gray-400">Request password reset from Admin</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setForgotModalOpen(false)}
                className="p-1 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {forgotSuccess ? (
              <div className="space-y-4 py-2">
                <div className="p-4 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200 flex items-start gap-3 text-sm">
                  <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-sm">Request Sent to Admin!</p>
                    <p className="text-xs mt-1 text-emerald-700 dark:text-emerald-300 leading-relaxed">
                      {forgotSuccess}
                    </p>
                    <p className="text-xs mt-2 text-gray-500 dark:text-gray-400">
                      An alert has been dispatched to your system administrator. Once your administrator sets your new password, you will be able to log in immediately.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setForgotModalOpen(false)}
                  className="w-full py-2 bg-gray-100 dark:bg-slate-800 text-gray-700 dark:text-gray-200 rounded-lg font-medium text-sm hover:bg-gray-200 dark:hover:bg-slate-700 transition-colors"
                >
                  Close
                </button>
              </div>
            ) : (
              <form onSubmit={handleForgotSubmit} className="space-y-4">
                <p className="text-xs text-gray-500 dark:text-gray-400 leading-relaxed">
                  Enter your registered vendor email address below. A real-time notification will be sent directly to the Owner / Admin dashboard so they can update your password for you.
                </p>

                {forgotError && (
                  <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-300 text-xs">
                    {forgotError}
                  </div>
                )}

                <div>
                  <label htmlFor="forgot-email" className="text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1 block">
                    Vendor Email Address
                  </label>
                  <div className="relative">
                    <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                    <input
                      id="forgot-email"
                      name="forgotEmail"
                      type="email"
                      autoComplete="email"
                      value={forgotEmail}
                      onChange={(e) => setForgotEmail(e.target.value)}
                      placeholder="e.g. vendor@example.com"
                      className="w-full pl-10 pr-4 py-2 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500"
                      required
                    />
                  </div>
                </div>

                <div className="flex gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setForgotModalOpen(false)}
                    className="flex-1 py-2 border border-gray-200 dark:border-slate-700 rounded-lg text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-slate-800 transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={forgotLoading || !forgotEmail}
                    className="flex-1 py-2 bg-orange-600 hover:bg-orange-700 disabled:opacity-60 text-white rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2"
                  >
                    {forgotLoading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Submitting...
                      </>
                    ) : (
                      "Notify Admin"
                    )}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
