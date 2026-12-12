import { useState, useEffect } from "react";
import { useSearchParams } from "react-router";
import { User, Bell, Shield, Store, Save, Eye, EyeOff, Lock, Moon, Sun, UserPlus, Trash2, RotateCcw, Plus, KeyRound, CheckCircle, Loader2, AlertCircle, X, Volume2, VolumeX, Sparkles, Tag, Percent } from "lucide-react";
import { toast } from "sonner";
import { useApp } from "../context/AppContext";
import { APP_VERSION, BUILD_NUMBER } from "../version";

const API_BASE = import.meta.env.VITE_API_BASE || 'http://localhost:4000';

export function Settings() {
  const { currentUser, isAdmin, isVendor, updateUserProfile, passwordResetRequests, refreshPasswordResetRequests, notificationPreferences, updateNotificationPreferences, addNotification, promoSettings, updatePromoSettings } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();

  const resolveTab = (param: string | null) => {
    if (param === "system" || param === "business") {
      return isAdmin ? "business" : "profile";
    }
    if (param === "team") {
      return isAdmin ? "team" : "profile";
    }
    if (param && ["profile", "notifications", "security"].includes(param)) {
      return param;
    }
    return "profile";
  };

  const [activeTab, setActiveTab] = useState(() => resolveTab(searchParams.get("tab")));

  useEffect(() => {
    const param = searchParams.get("tab");
    if (param) {
      setActiveTab(resolveTab(param));
    }
  }, [searchParams, isAdmin]);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isDark, setIsDark] = useState(false);

  const [team, setTeam] = useState<any[]>([]);
  const [deletingVendorId, setDeletingVendorId] = useState<number | null>(null);
  const [lastDeletedVendor, setLastDeletedVendor] = useState<any | null>(null);
  const [isUndoingVendor, setIsUndoingVendor] = useState(false);

  // Admin vendor password reset state
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [selectedVendorToReset, setSelectedVendorToReset] = useState<any | null>(null);
  const [vendorNewPassword, setVendorNewPassword] = useState("vendor123");
  const [showVendorNewPassword, setShowVendorNewPassword] = useState(false);
  const [resetLoading, setResetLoading] = useState(false);
  const [resetSuccess, setResetSuccess] = useState("");
  const [resetError, setResetError] = useState("");

  const handleAdminResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedVendorToReset) return;
    if (vendorNewPassword.length < 6) {
      setResetError("Password too short: must be at least 6 characters");
      return;
    }
    if (!/\d/.test(vendorNewPassword)) {
      setResetError("Password must contain at least one number (e.g. 123)");
      return;
    }
    setResetLoading(true);
    setResetError("");
    setResetSuccess("");
    try {
      const res = await fetch(`${API_BASE}/api/users/${selectedVendorToReset.id}/admin-reset-password`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newPassword: vendorNewPassword }),
        credentials: 'include',
      });
      const data = await res.json();
      if (!res.ok) {
        setResetError(data.error || "Failed to update password");
      } else {
        setResetSuccess(`Password for ${selectedVendorToReset.name} updated to "${vendorNewPassword}"!`);
        refreshPasswordResetRequests?.();
        setTimeout(() => {
          setResetModalOpen(false);
          setResetSuccess("");
        }, 1800);
      }
    } catch (err) {
      setResetError("Network error. Please try again.");
    } finally {
      setResetLoading(false);
    }
  };

  useEffect(() => {
    const darkMode = localStorage.getItem('darkMode') === 'true';
    setIsDark(darkMode);
    const handleStorageChange = () => {
      setIsDark(localStorage.getItem('darkMode') === 'true');
    };
    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    fetch(`${API_BASE}/api/users`, { credentials: 'include' })
      .then((r) => r.ok ? r.json() : [])
      .then((data) => setTeam(Array.isArray(data) ? data : []))
      .catch(() => {});
  }, [isAdmin]);

  const getDarkMode = () => localStorage.getItem('darkMode') === 'true';

  const toggleDarkMode = () => {
    const newState = !getDarkMode();
    localStorage.setItem('darkMode', newState.toString());
    if (newState) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    // Update local state immediately
    setIsDark(newState);
    // Dispatch custom event so all pages/listeners know immediately
    window.dispatchEvent(new CustomEvent('darkModeChange', { detail: { isDark: newState } }));
  };

  const [profile, setProfile] = useState({
    name: currentUser?.name ?? "",
    email: currentUser?.email ?? "",
    phone: currentUser?.phone ?? "",
    role: currentUser?.title ?? "",
  });

  useEffect(() => {
    setProfile({
      name: currentUser?.name ?? "",
      email: currentUser?.email ?? "",
      phone: currentUser?.phone ?? "",
      role: currentUser?.title ?? "",
    });
  }, [currentUser?.name, currentUser?.email, currentUser?.phone, currentUser?.title]);

  const [business, setBusiness] = useState({
    name: "",
    address: "",
    dailyTarget: 0,
  });

  const defaultNotifications = {
    lowStock: true,
    dailySummary: true,
    salesTarget: true,
    expenseReminder: false,
    weeklyReport: true,
    soundEnabled: true,
  };
  const [notifications, setNotifications] = useState(defaultNotifications);
  const [notifLoading, setNotifLoading] = useState(false);
  const [savingNotifs, setSavingNotifs] = useState(false);
  const [notifSavedSuccess, setNotifSavedSuccess] = useState(false);
  const [businessLoading, setBusinessLoading] = useState(false);

  useEffect(() => {
    if (notificationPreferences) {
      setNotifications((prev) => ({ ...prev, ...notificationPreferences }));
    }
  }, [notificationPreferences]);

  useEffect(() => {
    if (!isAdmin) return;
    setBusinessLoading(true);
    fetch(`${API_BASE}/api/business-settings`, { credentials: 'include' })
      .then((r) => r.ok ? r.json() : null)
      .then((data) => {
        if (!data) return;
        setBusiness({
          name: data.name || "",
          address: data.address || "",
          dailyTarget: Number(data.daily_target || 0),
        });
      })
      .finally(() => setBusinessLoading(false));
  }, [isAdmin]);

  useEffect(() => {
    if (!currentUser) return;
    setNotifLoading(true);
    fetch(`${API_BASE}/api/notification-preferences`, { credentials: 'include' })
      .then((r) => r.ok ? r.json() : null)
      .then((data) => {
        setNotifications((prev) => ({ ...prev, ...(data || {}) }));
      })
      .finally(() => setNotifLoading(false));
  }, [currentUser?.id]);

  const [password, setPassword] = useState({ current: "", newPass: "", confirm: "" });

  const [newVendor, setNewVendor] = useState({ name: "", email: "", phone: "", password: "", passwordConfirm: "" });
  const [vendorError, setVendorError] = useState("");
  const [vendorSuccess, setVendorSuccess] = useState("");
  const [creatingVendor, setCreatingVendor] = useState(false);

  const [cartUnits, setCartUnits] = useState<Array<{ id: number; name: string }>>([]);
  const [cartCountToAdd, setCartCountToAdd] = useState(1);
  const [cartNameToAdd, setCartNameToAdd] = useState("");
  const [cartError, setCartError] = useState("");
  const [cartSuccess, setCartSuccess] = useState("");
  const [deletingCartId, setDeletingCartId] = useState<number | null>(null);

  // Manageable Bundle & Promo State
  const [promoForm, setPromoForm] = useState(() => ({
    enabled: promoSettings?.enabled !== false,
    bundleQty: promoSettings?.bundleQty || 3,
    bundlePrice: promoSettings?.bundlePrice || 20,
    promoName: promoSettings?.promoName || "3 for ₱20 Promo",
    eligibleCategory: promoSettings?.eligibleCategory || "siomai",
  }));
  const [savingPromo, setSavingPromo] = useState(false);
  const [promoSuccess, setPromoSuccess] = useState("");
  const [promoError, setPromoError] = useState("");

  useEffect(() => {
    if (promoSettings) {
      setPromoForm({
        enabled: promoSettings.enabled !== false,
        bundleQty: promoSettings.bundleQty || 3,
        bundlePrice: promoSettings.bundlePrice || 20,
        promoName: promoSettings.promoName || "3 for ₱20 Promo",
        eligibleCategory: promoSettings.eligibleCategory || "siomai",
      });
    }
  }, [promoSettings]);

  const handleSavePromoSettings = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!isAdmin) return;
    setSavingPromo(true);
    setPromoError("");
    setPromoSuccess("");
    try {
      const qtyNum = Math.max(1, parseInt(String(promoForm.bundleQty), 10) || 1);
      const priceNum = Math.max(0, parseFloat(String(promoForm.bundlePrice)) || 0);

      await updatePromoSettings({
        enabled: promoForm.enabled,
        bundleQty: qtyNum,
        bundlePrice: priceNum,
        promoName: promoForm.promoName.trim() || `${qtyNum} for ₱${priceNum} Promo`,
        eligibleCategory: promoForm.eligibleCategory.trim().toLowerCase() || "siomai",
      });
      setPromoSuccess("Promotional bundle rules successfully updated and broadcast to all live cart POS terminals!");
      toast.success("Promo settings updated successfully!");
      setTimeout(() => setPromoSuccess(""), 4500);
    } catch (err: any) {
      setPromoError(err?.message || "Failed to update promo settings");
      toast.error(err?.message || "Failed to update promo settings");
    } finally {
      setSavingPromo(false);
    }
  };

  useEffect(() => {
    if (!isAdmin) return;
    fetch(`${API_BASE}/api/cart-units`, { credentials: 'include' })
      .then((r) => r.ok ? r.json() : [])
      .then((data) => setCartUnits(data || []))
      .catch(() => {});
  }, [isAdmin]);

  // Save profile to server and update AppContext in real-time
  const handleSaveProfile = async () => {
    setSaveError("");
    try {
      const payload: { name?: string; email?: string; phone?: string } = {
        phone: profile.phone,
      };
      // Admin accounts can update their full name and email; vendor accounts have fixed credentials
      if (!isVendor) {
        payload.name = profile.name;
        payload.email = profile.email;
      }
      const updatedUser = await updateUserProfile(payload);
      setProfile({
        name: updatedUser.name,
        email: updatedUser.email,
        phone: updatedUser.phone || "",
        role: updatedUser.title || profile.role,
      });
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (e: any) {
      setSaveError(e?.message || 'Failed to save profile');
    }
  };

  // Save password to server
  const handleSavePassword = async () => {
    setSaveError("");
    if (password.newPass !== password.confirm) {
      setSaveError("New passwords do not match");
      return;
    }
    if (!password.current || !password.newPass) {
      setSaveError("Please fill all password fields");
      return;
    }
    if (password.newPass.length < 6) {
      setSaveError("Password too short: must be at least 6 characters");
      return;
    }
    if (!/\d/.test(password.newPass)) {
      setSaveError("Password must contain at least one number (e.g. 123)");
      return;
    }
    if (!/[a-zA-Z]/.test(password.newPass)) {
      setSaveError("Password must contain at least one letter");
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/api/users/${currentUser?.id}/password`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword: password.current, newPassword: password.newPass }),
        credentials: 'include',
      });
      if (!res.ok) {
        const data = await res.json();
        setSaveError(data.error || 'Failed to update password');
        return;
      }
      setPassword({ current: "", newPass: "", confirm: "" });
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (e) {
      setSaveError('Network error');
    }
  };

  const handleSaveNotifications = async () => {
    if (!currentUser) return;
    setSavingNotifs(true);
    setSaveError("");
    try {
      await updateNotificationPreferences(notifications);
      setNotifSavedSuccess(true);
      toast.success("Notification preferences saved successfully!");
      setTimeout(() => setNotifSavedSuccess(false), 3000);
    } catch (e: any) {
      toast.error(e?.message || "Failed to save preferences");
      setSaveError(e?.message || "Failed to save preferences");
    } finally {
      setSavingNotifs(false);
    }
  };

  const handleSaveBusiness = async () => {
    if (!isAdmin) return;
    setSaveError("");
    try {
      const res = await fetch(`${API_BASE}/api/business-settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          name: business.name,
          address: business.address,
          dailyTarget: business.dailyTarget,
        }),
      });
      if (!res.ok) {
        const data = await res.json();
        setSaveError(data.error || 'Failed to save business settings');
        return;
      }
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (e) {
      setSaveError('Network error');
    }
  };

  const handleCreateVendor = async () => {
    setVendorError("");
    setVendorSuccess("");

    const name = newVendor.name.trim();
    const email = newVendor.email.trim().toLowerCase();
    const phone = newVendor.phone.trim();
    const passwordValue = newVendor.password;

    if (!name || !email || !passwordValue) {
      setVendorError("Please fill all required fields");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setVendorError("Enter a valid email address");
      return;
    }
    if (passwordValue.length < 6) {
      setVendorError("Password too short: must be at least 6 characters");
      return;
    }
    if (!/\d/.test(passwordValue)) {
      setVendorError("Password must contain at least one number (e.g. vendor123)");
      return;
    }
    if (passwordValue !== newVendor.passwordConfirm) {
      setVendorError("Passwords do not match");
      return;
    }
    
    try {
      setCreatingVendor(true);
      const res = await fetch(`${API_BASE}/api/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          email,
          phone,
          password: passwordValue,
          role: 'vendor'
        }),
        credentials: 'include',
      });
      
      if (!res.ok) {
        const data = await res.json();
        setVendorError(data.error || 'Failed to create vendor');
        return;
      }
      
      const created = await res.json();
      setVendorSuccess(`Vendor "${created.name}" created successfully!`);
      setNewVendor({ name: "", email: "", phone: "", password: "", passwordConfirm: "" });
      // Optimistically update the team list so the new vendor appears immediately
      setTeam((prev) => Array.isArray(prev) ? [created, ...prev] : [created]);
      
      setTimeout(() => {
        setVendorSuccess("");
        fetch(`${API_BASE}/api/users`, { credentials: 'include' })
          .then((r) => r.ok ? r.json() : [])
          .then((data) => setTeam(Array.isArray(data) ? data : []))
          .catch(() => {});
      }, 2000);
    } catch (e) {
      setVendorError('Network error');
    } finally {
      setCreatingVendor(false);
    }
  };

  const handleDeleteVendor = async (vendor: any) => {
    setVendorError("");
    setVendorSuccess("");

    const confirmed = window.confirm(`Delete vendor "${vendor.name}"? This will permanently delete the vendor account and all of their recorded sales and dispatches.`);
    if (!confirmed) return;

    try {
      setDeletingVendorId(vendor.id);
      const res = await fetch(`${API_BASE}/api/users/${vendor.id}`, {
        method: 'DELETE',
        credentials: 'include',
      });
      if (!res.ok) {
        const data = await res.json();
        setVendorError(data.error || 'Failed to delete vendor');
        return;
      }
      setLastDeletedVendor(vendor);
      setVendorSuccess(`Vendor "${vendor.name}" was deleted.`);
      setTeam((prev) => Array.isArray(prev) ? prev.filter((u) => u.id !== vendor.id) : []);
    } catch (e) {
      setVendorError('Network error');
    } finally {
      setDeletingVendorId(null);
    }
  };

  const handleUndoVendor = async () => {
    if (!lastDeletedVendor) return;
    setIsUndoingVendor(true);
    setVendorError("");
    try {
      const res = await fetch(`${API_BASE}/api/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: lastDeletedVendor.name,
          email: lastDeletedVendor.email,
          phone: lastDeletedVendor.phone || "",
          password: "Vendor123!",
          role: 'vendor',
        }),
        credentials: 'include',
      });
      if (!res.ok) {
        const data = await res.json();
        setVendorError(data.error || 'Failed to restore vendor account');
        return;
      }
      const restored = await res.json();
      setTeam((prev) => Array.isArray(prev) ? [restored, ...prev] : [restored]);
      setVendorSuccess(`Restored vendor "${lastDeletedVendor.name}" successfully! (Login password set to: Vendor123!)`);
      setLastDeletedVendor(null);
      setTimeout(() => setVendorSuccess(""), 6000);
    } catch (e) {
      setVendorError('Network error during undo recovery');
    } finally {
      setIsUndoingVendor(false);
    }
  };

  const handleAddCarts = async () => {
    setCartError("");
    setCartSuccess("");
    const trimmedName = cartNameToAdd.trim();
    const count = Number(cartCountToAdd || 0);
    if (!trimmedName && (!Number.isFinite(count) || count < 1 || count > 50)) {
      setCartError("Enter a cart name/code (e.g. Cart-00) or number between 1 and 50");
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/api/cart-units`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(trimmedName ? { name: trimmedName, count: 1 } : { count }),
      });
      const data = await res.json();
      if (!res.ok) {
        setCartError(data.error || "Failed to add carts");
        return;
      }
      const created = Array.isArray(data) ? data : [data];
      setCartUnits((prev) => [...prev, ...created]);
      setCartSuccess(trimmedName ? `Added ${trimmedName} successfully` : `Added ${created.length} cart(s)`);
      setCartNameToAdd("");
      setCartCountToAdd(1);
    } catch {
      setCartError("Network error adding cart unit");
    }
  };

  const [lastDeletedCart, setLastDeletedCart] = useState<any | null>(null);
  const [isUndoingCart, setIsUndoingCart] = useState(false);

  const handleDeleteCart = async (cart: any) => {
    setCartError("");
    setCartSuccess("");
    const confirmed = window.confirm(
      `Delete "${cart.name}"?\n\nWARNING & CONSEQUENCES:\n- Deleting this cart permanently removes its profile and active vendor pairing.\n- If this cart was dispatched in the past, historical reports will preserve sales records, but the cart unit itself cannot be reassigned.\n\nAre you sure you want to proceed?`
    );
    if (!confirmed) {
      return;
    }
    setDeletingCartId(cart.id);
    try {
      const res = await fetch(`${API_BASE}/api/cart-units/${cart.id}`, {
        method: "DELETE",
        credentials: "include",
      });
      const data = await res.json();
      if (!res.ok) {
        setCartError(data.error || `Cart ${cart.name} is currently assigned to an active dispatch and cannot be deleted.`);
        return;
      }
      setLastDeletedCart(cart);
      setCartUnits((prev) => prev.filter((c) => c.id !== cart.id));
      setCartSuccess(`Successfully deleted ${cart.name}. Click Undo Recovery if this was a mistake.`);
    } catch {
      setCartError("Network error while attempting to delete cart unit.");
    } finally {
      setDeletingCartId(null);
    }
  };

  const handleUndoCart = async () => {
    if (!lastDeletedCart) return;
    setIsUndoingCart(true);
    setCartError("");
    try {
      const res = await fetch(`${API_BASE}/api/cart-units`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: lastDeletedCart.name,
          location: lastDeletedCart.location || "Bacolod Central",
          vendorId: lastDeletedCart.vendorId || null,
        }),
        credentials: 'include',
      });
      if (!res.ok) {
        const data = await res.json();
        setCartError(data.error || 'Failed to restore cart unit');
        return;
      }
      const restored = await res.json();
      setCartUnits((prev) => [...prev, restored]);
      setCartSuccess(`Restored "${lastDeletedCart.name}" successfully!`);
      setLastDeletedCart(null);
      setTimeout(() => setCartSuccess(""), 6000);
    } catch {
      setCartError('Network error while attempting to restore cart.');
    } finally {
      setIsUndoingCart(false);
    }
  };

  // Tabs available to each role
  const allTabs = [
    { id: "profile", label: "Profile", icon: User, roles: ["admin", "vendor"] },
    { id: "team", label: "Team", icon: UserPlus, roles: ["admin"] },
    { id: "business", label: "System Settings", icon: Store, roles: ["admin"] },
    { id: "notifications", label: "Notifications", icon: Bell, roles: ["admin", "vendor"] },
    { id: "security", label: "Security", icon: Shield, roles: ["admin", "vendor"] },
  ];
  const tabs = allTabs.filter((t) => t.roles.includes(currentUser?.role ?? "vendor"));
  const vendorAccounts = Array.isArray(team) ? team.filter((u: any) => u.role === 'vendor') : [];

  return (
    <div className={`p-4 sm:p-6 space-y-6 ${isDark ? 'bg-slate-950 min-h-screen' : ''}`}>
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h2 className={`text-xl font-bold ${isDark ? 'text-white' : 'text-gray-800'}`}>
              {activeTab === "profile" && "My Profile"}
              {activeTab === "business" && "System Settings"}
              {activeTab === "team" && "Team Management"}
              {activeTab === "notifications" && "Notification Preferences"}
              {activeTab === "security" && "Security Settings"}
            </h2>
            <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${isDark ? 'bg-slate-800 text-slate-400 border border-slate-700' : 'bg-gray-100 text-gray-500 border border-gray-200'}`}>
              Settings
            </span>
          </div>
          <p className={`text-sm ${isDark ? 'text-gray-400' : 'text-gray-400'}`}>
            {activeTab === "profile" && (isAdmin ? "Manage your personal profile, credentials, and theme" : "Your personal profile and preferences")}
            {activeTab === "business" && "Configure business details and food cart fleet units"}
            {activeTab === "team" && "Manage vendor team accounts and password reset requests"}
            {activeTab === "notifications" && "Configure real-time system alerts and notification preferences"}
            {activeTab === "security" && "Security monitoring, session credentials, and access rules"}
          </p>
        </div>
      </div>

      <div className="flex flex-col lg:flex-row gap-6">
        {/* Sidebar */}
        <div className="w-full lg:w-52 flex-shrink-0">
          <div className={`${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-gray-100'} rounded-2xl shadow-sm border p-2 flex flex-row lg:flex-col gap-1 overflow-x-auto`}>
            {tabs.map((tab) => (
              <button
                key={tab.id}
                onClick={() => {
                  setActiveTab(tab.id);
                  setSearchParams({ tab: tab.id }, { replace: true });
                }}
                className={`flex items-center gap-2 sm:gap-3 px-3 py-2 sm:py-2.5 rounded-xl text-xs sm:text-sm font-medium transition-all shrink-0 lg:shrink lg:flex-none ${
                  activeTab === tab.id
                    ? isDark ? "bg-orange-600 text-orange-50" : "bg-orange-50 text-orange-600"
                    : isDark ? "text-gray-400 hover:bg-slate-800" : "text-gray-500 hover:bg-gray-50"
                }`}
              >
                <tab.icon className={`w-4 h-4 shrink-0 ${activeTab === tab.id ? (isDark ? "text-orange-300" : "text-orange-500") : (isDark ? "text-gray-500" : "text-gray-400")}`} />
                <span className="whitespace-nowrap">{tab.label}</span>
              </button>
            ))}

            {/* Admin-only tabs hidden for vendors */}
          </div>
        </div>

        {/* Content */}
        <div className="flex-1">
          {saved && (
            <div className={`mb-4 px-4 py-3 ${isDark ? 'bg-green-900 border-green-700 text-green-200' : 'bg-green-50 border-green-200 text-green-700'} border rounded-2xl flex items-center gap-2 text-sm font-medium`}>
              Settings saved successfully!
            </div>
          )}

          {saveError && (
            <div className={`mb-4 px-4 py-3 ${isDark ? 'bg-red-900 border-red-700 text-red-200' : 'bg-red-50 border-red-200 text-red-700'} border rounded-2xl flex items-center gap-2 text-sm font-medium`}>
              {saveError}
            </div>
          )}

          {/* Profile Tab */}
          {activeTab === "profile" && (
            <div className={`${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-gray-100'} rounded-2xl p-4 sm:p-6 shadow-sm border space-y-5`}>
              <div className={`flex items-center gap-4 pb-5 border-b ${isDark ? 'border-slate-800' : 'border-gray-100'}`}>
                <div className={`w-16 h-16 rounded-2xl flex items-center justify-center ${isAdmin ? (isDark ? "bg-orange-600" : "bg-orange-100") : (isDark ? "bg-blue-700" : "bg-blue-100")}`}>
                  <span className={`text-2xl font-bold ${isAdmin ? (isDark ? "text-orange-100" : "text-orange-600") : (isDark ? "text-blue-200" : "text-blue-600")}`}>
                    {currentUser?.initials}
                  </span>
                </div>
                <div>
                  <h3 className={`font-semibold ${isDark ? 'text-white' : 'text-gray-800'}`}>{currentUser?.name}</h3>
                  <span className={`text-xs px-2.5 py-1 rounded-full font-medium ${isAdmin ? (isDark ? "bg-orange-700 text-orange-100" : "bg-orange-100 text-orange-700") : (isDark ? "bg-blue-700 text-blue-200" : "bg-blue-100 text-blue-700")}`}>
                    {currentUser?.title}
                  </span>
                </div>
              </div>
              {/* Vendor Account Fixed Credentials Notice */}
              {isVendor && (
                <div className={`p-4 rounded-xl border flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs ${
                  isDark ? 'bg-slate-800/70 border-slate-700 text-slate-300' : 'bg-orange-50/80 border-orange-200 text-orange-950'
                }`}>
                  <div className="flex items-start sm:items-center gap-2.5">
                    <Lock className="w-4 h-4 text-orange-500 shrink-0 mt-0.5 sm:mt-0" />
                    <span>
                      Vendor accounts are managed by Administrator. Your <strong>Login Email</strong> and <strong>Name</strong> are fixed. To update your password, switch to the <strong>Security</strong> tab.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab("security");
                      setSearchParams({ tab: "security" }, { replace: true });
                    }}
                    className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                      isDark ? 'bg-orange-600 hover:bg-orange-700 text-white' : 'bg-orange-500 hover:bg-orange-600 text-white'
                    } transition-colors flex items-center gap-1.5 shadow-sm`}
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>Change Password</span>
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {[
                  { 
                    label: "Full Name", 
                    key: "name" as const, 
                    type: "text", 
                    disabled: isVendor,
                    helpText: isVendor ? "Account name is assigned by Administrator" : undefined,
                  },
                  { 
                    label: "Email Address", 
                    key: "email" as const, 
                    type: "email", 
                    disabled: isVendor,
                    helpText: isVendor ? "Login email is fixed. Contact Admin to change." : undefined,
                  },
                  { 
                    label: "Phone Number", 
                    key: "phone" as const, 
                    type: "tel",
                    helpText: isVendor ? "Direct contact number for cart shift coordination" : undefined,
                  },
                  { 
                    label: "Role", 
                    key: "role" as const, 
                    type: "text", 
                    disabled: true,
                    helpText: undefined,
                  },
                ].map((f) => (
                  <div key={f.key}>
                    <div className="flex items-center justify-between mb-1">
                      <label className={`text-sm font-medium ${isDark ? 'text-gray-400' : 'text-gray-600'}`}>{f.label}</label>
                      {f.disabled && (
                        <span className="text-[11px] text-gray-400 dark:text-gray-500 flex items-center gap-1 font-medium">
                          <Lock className="w-3 h-3 text-gray-400 dark:text-gray-500" /> Fixed
                        </span>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        id="settings-input-1"
                        name="settings_input_1"
                        type={f.type}
                        value={profile[f.key]}
                        disabled={f.disabled}
                        onChange={(e) => setProfile({ ...profile, [f.key]: e.target.value })}
                        className={`w-full px-3 py-2.5 rounded-xl border ${
                          f.disabled
                            ? isDark ? 'border-slate-800 bg-slate-800/40 text-gray-400 cursor-not-allowed select-none' : 'border-gray-200 bg-gray-100 text-gray-500 cursor-not-allowed select-none'
                            : isDark ? 'border-slate-800 bg-slate-800 text-white' : 'border-gray-200 bg-gray-50 text-gray-800'
                        } text-sm focus:outline-none focus:ring-2 ${isDark ? 'focus:ring-orange-500' : 'focus:ring-orange-400'} ${f.disabled ? 'pr-9' : ''}`}
                      />
                      {f.disabled && (
                        <Lock className="w-3.5 h-3.5 text-gray-400 dark:text-gray-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      )}
                    </div>
                    {f.helpText && (
                      <p className={`text-[11px] mt-1 ${isDark ? 'text-gray-500' : 'text-gray-400'}`}>{f.helpText}</p>
                    )}
                  </div>
                ))}
              </div>
              <div className={`pt-4 border-t ${isDark ? 'border-slate-800' : 'border-gray-100'}`}>
                <h4 className={`text-sm font-semibold ${isDark ? 'text-gray-300' : 'text-gray-700'} mb-3`}>Preferences</h4>
                <div className={`flex items-center justify-between gap-4 py-3.5 border-b ${isDark ? 'border-slate-800' : 'border-gray-50'}`}>
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                      getDarkMode() ? 'bg-orange-500/15 text-orange-400 border border-orange-500/30' : 'bg-amber-50 text-amber-500 border border-amber-200/60'
                    }`}>
                      {getDarkMode() ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
                    </div>
                    <div>
                      <p className={`text-sm font-semibold ${isDark ? 'text-gray-200' : 'text-gray-800'}`}>Dark Mode</p>
                      <p className={`text-xs ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>Easy on the eyes for night usage</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={Boolean(getDarkMode())}
                    onClick={toggleDarkMode}
                    aria-label="Toggle dark mode"
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-orange-500 focus:ring-offset-2 ${
                      getDarkMode() ? "bg-orange-600" : (isDark ? "bg-slate-700" : "bg-gray-200")
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out ${
                        getDarkMode() ? "translate-x-5" : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>
              </div>

              <button onClick={handleSaveProfile}
                className={`flex items-center justify-center gap-2 px-5 py-2.5 ${isDark ? 'bg-orange-600 hover:bg-orange-700' : 'bg-orange-500 hover:bg-orange-600'} text-white rounded-xl text-sm font-semibold transition-colors w-full sm:w-auto shadow-sm`}>
                <Save className="w-4 h-4" /> Save Changes
              </button>
            </div>
          )}

          {/* Team Tab — Admin only */}
          {activeTab === "team" && isAdmin && (
            <div className={`${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-gray-100'} rounded-2xl p-4 sm:p-6 shadow-sm border space-y-5`}>
              <div className={`flex items-center gap-3 pb-4 border-b ${isDark ? 'border-slate-800' : 'border-gray-100'}`}>
                <div className={`w-10 h-10 ${isDark ? 'bg-orange-600' : 'bg-orange-500'} rounded-xl flex items-center justify-center`}>
                  <UserPlus className="w-5 h-5 text-white" />
                </div>
                <div>
                  <h3 className={`font-semibold ${isDark ? 'text-white' : 'text-gray-800'}`}>Manage Vendors</h3>
                  <p className={`text-sm ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>Create and manage vendor login accounts</p>
                </div>
              </div>

              {vendorSuccess && (
                <div className={`px-4 py-3 ${isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-slate-900 border-slate-800 text-white'} border rounded-2xl flex items-center justify-between gap-3 text-sm font-medium shadow-md`}>
                  <div className="flex items-center gap-2">
                    <span className="text-emerald-400 font-bold"></span>
                    <span>{vendorSuccess}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    {lastDeletedVendor && (
                      <button
                        onClick={handleUndoVendor}
                        disabled={isUndoingVendor}
                        className="px-3 py-1 bg-orange-500 hover:bg-orange-600 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-50"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        {isUndoingVendor ? "Restoring..." : "Undo Recovery"}
                      </button>
                    )}
                    <button onClick={() => { setVendorSuccess(""); setLastDeletedVendor(null); }} className="text-gray-400 hover:text-white text-xs">Dismiss</button>
                  </div>
                </div>
              )}

              {vendorError && (
                <div className={`px-4 py-3 ${isDark ? 'bg-red-900 border-red-700 text-red-200' : 'bg-red-50 border-red-200 text-red-700'} border rounded-2xl flex items-center gap-2 text-sm font-medium`}>
                  {vendorError}
                </div>
              )}

              <div className={`space-y-4 pb-4 border-b ${isDark ? 'border-slate-800' : 'border-gray-100'}`}>
                <h4 className={`font-semibold ${isDark ? 'text-gray-300' : 'text-gray-700'} text-sm`}>Add New Vendor Account</h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <input
                    id="settings-input-2"
                    name="settings_input_2"
                    type="text"
                    placeholder="Vendor Name"
                    value={newVendor.name}
                    onChange={(e) => setNewVendor({ ...newVendor, name: e.target.value })}
                    className={`px-3 py-2.5 rounded-xl border ${isDark ? 'border-slate-800 bg-slate-800 text-white placeholder-gray-400' : 'border-gray-200 bg-gray-50 text-gray-800'} text-sm focus:outline-none focus:ring-2 focus:ring-orange-500`}
                  />
                  <input
                    id="settings-input-3"
                    name="settings_input_3"
                    type="email"
                    placeholder="Email Address"
                    value={newVendor.email}
                    onChange={(e) => setNewVendor({ ...newVendor, email: e.target.value })}
                    className={`px-3 py-2.5 rounded-xl border ${isDark ? 'border-slate-800 bg-slate-800 text-white placeholder-gray-400' : 'border-gray-200 bg-gray-50 text-gray-800'} text-sm focus:outline-none focus:ring-2 focus:ring-orange-500`}
                  />
                  <input
                    id="settings-input-4"
                    name="settings_input_4"
                    type="tel"
                    placeholder="Phone Number (optional)"
                    value={newVendor.phone}
                    onChange={(e) => setNewVendor({ ...newVendor, phone: e.target.value })}
                    className={`px-3 py-2.5 rounded-xl border ${isDark ? 'border-slate-800 bg-slate-800 text-white placeholder-gray-400' : 'border-gray-200 bg-gray-50 text-gray-800'} text-sm focus:outline-none focus:ring-2 focus:ring-orange-500`}
                  />
                  <div className="md:col-span-2 p-3 rounded-xl border border-orange-200 dark:border-orange-800/60 bg-orange-50/60 dark:bg-orange-950/40 text-xs text-gray-700 dark:text-gray-300 space-y-1">
                    <span className="font-semibold text-orange-700 dark:text-orange-400 flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5 text-orange-500" />
                      Password should consist of:
                    </span>
                    <p className="text-[11px] text-gray-600 dark:text-gray-400">
                      Minimum 6 characters (8+ recommended) and at least one number (0–9).
                    </p>
                  </div>
                  <div>
                    <input
                      id="settings-input-5"
                      name="settings_input_5"
                      type="password"
                      placeholder="Password (min 6 characters)"
                      value={newVendor.password}
                      onChange={(e) => setNewVendor({ ...newVendor, password: e.target.value })}
                      className={`w-full px-3 py-2.5 rounded-xl border ${
                        newVendor.password.length > 0 && newVendor.password.length < 6
                          ? 'border-rose-400 dark:border-rose-500'
                          : isDark ? 'border-slate-800 bg-slate-800 text-white placeholder-gray-400' : 'border-gray-200 bg-gray-50 text-gray-800'
                      } text-sm focus:outline-none focus:ring-2 focus:ring-orange-500`}
                    />
                    {newVendor.password.length > 0 && newVendor.password.length < 6 && (
                      <p className="text-xs text-rose-500 dark:text-rose-400 mt-1 flex items-center gap-1 font-medium animate-in fade-in">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>Password too short (minimum 6 characters required)</span>
                      </p>
                    )}
                    {newVendor.password.length >= 6 && !/\d/.test(newVendor.password) && (
                      <p className="text-xs text-amber-600 dark:text-amber-400 mt-1 flex items-center gap-1 font-medium animate-in fade-in">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>Password must contain at least one number</span>
                      </p>
                    )}
                  </div>
                  <div>
                    <input
                      id="settings-input-6"
                      name="settings_input_6"
                      type="password"
                      placeholder="Confirm Password"
                      value={newVendor.passwordConfirm}
                      onChange={(e) => setNewVendor({ ...newVendor, passwordConfirm: e.target.value })}
                      className={`w-full px-3 py-2.5 rounded-xl border ${
                        newVendor.passwordConfirm.length > 0 && newVendor.password !== newVendor.passwordConfirm
                          ? 'border-rose-400 dark:border-rose-500'
                          : isDark ? 'border-slate-800 bg-slate-800 text-white placeholder-gray-400' : 'border-gray-200 bg-gray-50 text-gray-800'
                      } text-sm focus:outline-none focus:ring-2 focus:ring-orange-500`}
                    />
                    {newVendor.passwordConfirm.length > 0 && newVendor.password !== newVendor.passwordConfirm && (
                      <p className="text-xs text-rose-500 dark:text-rose-400 mt-1 flex items-center gap-1 font-medium animate-in fade-in">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>Passwords do not match</span>
                      </p>
                    )}
                  </div>
                </div>
                <button
                  onClick={handleCreateVendor}
                  disabled={creatingVendor}
                  className={`flex items-center gap-2 px-5 py-2.5 ${isDark ? 'bg-orange-600 hover:bg-orange-700' : 'bg-orange-500 hover:bg-orange-600'} text-white rounded-xl text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60`}
                >
                  <UserPlus className="w-4 h-4" /> {creatingVendor ? "Creating..." : "Create Vendor Account"}
                </button>
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <h4 className={`font-semibold ${isDark ? 'text-gray-300' : 'text-gray-700'} text-sm`}>Existing Vendors</h4>
                  <span className={`text-xs px-2 py-1 rounded-full ${isDark ? 'bg-slate-800 text-gray-300' : 'bg-gray-100 text-gray-600'}`}>{vendorAccounts.length} vendor{vendorAccounts.length === 1 ? "" : "s"}</span>
                </div>
                {vendorAccounts.length === 0 ? (
                  <p className={`text-sm ${isDark ? 'text-gray-500' : 'text-gray-400'}`}>No vendor accounts yet</p>
                ) : (
                  <div className="space-y-2 max-h-96 overflow-y-auto">
                    {vendorAccounts.map((vendor: any) => {
                      const hasResetRequest = passwordResetRequests?.some((r: any) => Number(r.userId) === Number(vendor.id));
                      return (
                        <div key={vendor.id} className={`flex items-center justify-between p-3 ${hasResetRequest ? (isDark ? 'bg-amber-950/30 border-amber-800' : 'bg-amber-50/70 border-amber-200') : isDark ? 'bg-slate-800 border-slate-800' : 'bg-gray-50 border-gray-100'} rounded-xl border transition-all`}>
                          <div className="flex items-center gap-3 min-w-0">
                            <div className={`w-8 h-8 ${isDark ? 'bg-orange-900' : 'bg-orange-100'} rounded-lg flex items-center justify-center shrink-0`}>
                              <span className={`text-xs font-bold ${isDark ? 'text-orange-300' : 'text-orange-600'}`}>{vendor.initials}</span>
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <p className={`text-sm font-medium ${isDark ? 'text-white' : 'text-gray-800'}`}>{vendor.name}</p>
                                {hasResetRequest && (
                                  <span className="text-[10px] px-2 py-0.5 bg-amber-100 dark:bg-amber-900/80 text-amber-800 dark:text-amber-200 border border-amber-300 dark:border-amber-700 rounded-full font-bold animate-pulse flex items-center gap-1">
                                    <Lock className="w-2.5 h-2.5 text-amber-600 dark:text-amber-400" /> Reset Requested
                                  </span>
                                )}
                              </div>
                              <p className={`text-xs ${isDark ? 'text-gray-400' : 'text-gray-500'} truncate`}>{vendor.email}</p>
                              {vendor.phone && <p className={`text-xs ${isDark ? 'text-gray-500' : 'text-gray-400'}`}>{vendor.phone}</p>}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0 ml-2">
                            <span className={`text-xs px-2 py-1 ${isDark ? 'bg-orange-900 text-orange-300' : 'bg-orange-50 text-orange-600'} rounded-full font-medium hidden sm:inline`}>Vendor</span>
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedVendorToReset(vendor);
                                setVendorNewPassword("vendor123");
                                setResetError("");
                                setResetSuccess("");
                                setResetModalOpen(true);
                              }}
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                                hasResetRequest
                                  ? 'bg-amber-500 hover:bg-amber-600 text-white border-amber-600 shadow-sm'
                                  : isDark
                                    ? 'border-slate-700 text-orange-400 hover:bg-slate-700'
                                    : 'border-orange-200 text-orange-600 hover:bg-orange-50'
                              }`}
                              title="Reset vendor account password"
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                              <span className="hidden sm:inline">Reset Password</span>
                              <span className="sm:hidden">Reset</span>
                            </button>
                            <button
                              onClick={() => handleDeleteVendor(vendor)}
                              disabled={deletingVendorId === vendor.id}
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg ${isDark ? 'border-red-700 text-red-400 hover:bg-red-900' : 'border-red-200 text-red-600 hover:bg-red-50'} border disabled:opacity-60 disabled:cursor-not-allowed`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span className="hidden sm:inline">{deletingVendorId === vendor.id ? 'Deleting...' : 'Delete'}</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Business Tab — Admin only */}
          {activeTab === "business" && isAdmin && (
            <div className={`${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-gray-100'} rounded-2xl p-4 sm:p-6 shadow-sm border space-y-5`}>
              <div className={`flex items-center justify-between gap-3 pb-4 border-b ${isDark ? 'border-slate-800' : 'border-gray-100'}`}>
                <div className="flex items-center gap-3 min-w-0">
                  <img src={isDark ? "/siomai-logo-dark.png" : "/siomai-logo.png"} alt="BCD Siomai" className="w-10 h-10 object-contain transition-all duration-200" />
                  <div>
                    <h3 className={`font-semibold ${isDark ? 'text-white' : 'text-gray-800'}`}>System & Business Configuration</h3>
                    <p className={`text-xs ${isDark ? 'text-gray-500' : 'text-gray-400'}`}>Manage business details and cart fleet units</p>
                  </div>
                </div>
                <div className="hidden sm:flex items-center gap-1.5 font-mono text-xs px-2.5 py-1 rounded-full border border-gray-200 dark:border-slate-800 bg-gray-50 dark:bg-slate-800/60 shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  <span className="font-semibold text-gray-700 dark:text-gray-300">{APP_VERSION}</span>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {[
                  { label: "Business Name", key: "name" as const },
                  { label: "Operating Address", key: "address" as const },
                ].map((f) => (
                  <div key={f.key}>
                    <label htmlFor="settings-input-7" className={`text-sm font-medium ${isDark ? 'text-gray-400' : 'text-gray-600'} block mb-1`}>{f.label}</label>
                    <input
                      id="settings-input-7"
                      name="settings_input_7"
                      type="text"
                      value={business[f.key]}
                      onChange={(e) => setBusiness({ ...business, [f.key]: e.target.value })}
                      disabled={businessLoading}
                      className={`w-full px-3 py-2.5 rounded-xl border ${isDark ? 'border-slate-800 bg-slate-800 text-white' : 'border-gray-200 bg-gray-50 text-gray-800'} text-sm focus:outline-none focus:ring-2 ${isDark ? 'focus:ring-orange-500' : 'focus:ring-orange-400'}`}
                    />
                  </div>
                ))}
              </div>

              <div className={`pt-4 border-t ${isDark ? 'border-slate-800' : 'border-gray-100'} space-y-3`}>
                <div className="flex items-center justify-between">
                  <h4 className={`text-sm font-semibold ${isDark ? 'text-gray-300' : 'text-gray-700'}`}>Cart Units</h4>
                  <span className={`text-xs ${isDark ? 'text-gray-500' : 'text-gray-400'}`}>{cartUnits.length} total</span>
                </div>

                {cartSuccess && (
                  <div
                    data-testid="cart-success-banner"
                    role="status"
                    className={`px-3 py-2 ${isDark ? 'bg-green-900 border-green-700 text-green-200' : 'bg-green-50 border-green-200 text-green-700'} border rounded-xl text-xs flex items-center justify-between gap-2`}
                  >
                    <span>{cartSuccess}</span>
                    {lastDeletedCart && (
                      <button
                        type="button"
                        onClick={handleUndoCart}
                        disabled={isUndoingCart}
                        data-testid="btn-undo-delete-cart"
                        className="font-semibold underline hover:no-underline text-xs shrink-0 cursor-pointer disabled:opacity-50"
                      >
                        {isUndoingCart ? "Restoring..." : "Undo Recovery"}
                      </button>
                    )}
                  </div>
                )}
                {cartError && (
                  <div
                    data-testid="cart-error-banner"
                    role="alert"
                    className={`px-3 py-2 ${isDark ? 'bg-red-900 border-red-700 text-red-200' : 'bg-red-50 border-red-200 text-red-700'} border rounded-xl text-xs`}
                  >
                    {cartError}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                  <div className="sm:col-span-6">
                    <label htmlFor="settings-input-8" className={`text-xs font-medium ${isDark ? 'text-gray-400' : 'text-gray-600'} block mb-1`}>
                      Cart Code / Name (e.g. Cart-00)
                    </label>
                    <input
                      id="settings-input-8"
                      name="settings_input_8"
                      type="text"
                      value={cartNameToAdd}
                      placeholder="e.g. Cart-00, CART-06"
                      onChange={(e) => setCartNameToAdd(e.target.value)}
                      className={`w-full px-3 py-2.5 rounded-xl border ${isDark ? 'border-slate-800 bg-slate-800 text-white' : 'border-gray-200 bg-gray-50 text-gray-800'} text-sm font-medium focus:outline-none focus:ring-2 ${isDark ? 'focus:ring-orange-500' : 'focus:ring-orange-400'}`}
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label htmlFor="settings-input-9" className={`text-xs font-medium ${isDark ? 'text-gray-400' : 'text-gray-600'} block mb-1`}>
                      Batch Qty
                    </label>
                    <input
                      id="settings-input-9"
                      name="settings_input_9"
                      type="text"
                      inputMode="numeric"
                      value={cartCountToAdd === 0 ? "" : cartCountToAdd}
                      placeholder="1"
                      disabled={Boolean(cartNameToAdd.trim())}
                      onChange={(e) => setCartCountToAdd(Math.min(50, Math.max(0, Number(e.target.value.replace(/[^0-9]/g, '')) || 0)))}
                      className={`w-full px-3 py-2.5 rounded-xl border ${isDark ? 'border-slate-800 bg-slate-800 text-white' : 'border-gray-200 bg-gray-50 text-gray-800'} text-sm font-medium focus:outline-none focus:ring-2 ${isDark ? 'focus:ring-orange-500' : 'focus:ring-orange-400'} ${cartNameToAdd.trim() ? 'opacity-50 cursor-not-allowed' : ''}`}
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <button
                      type="button"
                      onClick={handleAddCarts}
                      data-testid="btn-add-cart"
                      className={`w-full flex items-center justify-center gap-1.5 px-4 py-2.5 ${isDark ? 'bg-orange-600 hover:bg-orange-700' : 'bg-orange-500 hover:bg-orange-600'} text-white rounded-xl text-sm font-medium transition-colors shadow-sm`}
                    >
                      <Plus className="w-4 h-4" /> Add Cart
                    </button>
                  </div>
                </div>

                {cartUnits.length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 gap-2 pt-2">
                    {cartUnits.map((c) => (
                      <div
                        key={c.id}
                        data-testid={`cart-chip-${c.id}`}
                        className={`group flex items-center justify-between gap-1.5 px-3 py-2 ${
                          isDark ? 'bg-slate-850 border-slate-700/80 text-gray-200' : 'bg-gray-50 border-gray-200 text-gray-700'
                        } border rounded-xl text-xs font-semibold shadow-xs transition-all hover:border-orange-300 dark:hover:border-orange-500 hover:bg-white dark:hover:bg-slate-800`}
                      >
                        <span className="select-none truncate" title={c.name}>{c.name}</span>
                        <button
                          type="button"
                          onClick={() => handleDeleteCart(c)}
                          disabled={deletingCartId === c.id}
                          title={`Delete ${c.name}`}
                          aria-label={`Delete ${c.name}`}
                          data-testid={`btn-delete-cart-${c.id}`}
                          className="p-1 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/60 text-gray-400 hover:text-red-600 dark:hover:text-red-400 transition-colors disabled:opacity-50 shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <button onClick={handleSaveBusiness}
                className={`flex items-center justify-center gap-2 px-5 py-2.5 ${isDark ? 'bg-orange-600 hover:bg-orange-700' : 'bg-orange-500 hover:bg-orange-600'} text-white rounded-xl text-sm font-semibold transition-colors w-full sm:w-auto shadow-sm`}>
                <Save className="w-4 h-4" /> Save Business & Cart Changes
              </button>

              {/* Manageable Bundles & Promos Section */}
              <div className={`mt-8 pt-6 border-t ${isDark ? 'border-slate-800' : 'border-gray-200'} space-y-4`}>
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-2">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-orange-100 dark:bg-orange-950/60 flex items-center justify-center text-orange-600 dark:text-orange-400">
                      <Tag className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className={`text-base font-bold ${isDark ? 'text-white' : 'text-gray-800'}`}>
                        Promotional Bundle & Discount Rules
                      </h4>
                      <p className={`text-xs ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
                        Manageable POS bundle pricing for food carts
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`text-xs px-2.5 py-1 rounded-full font-bold flex items-center gap-1.5 ${
                      promoForm.enabled
                        ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800'
                        : 'bg-gray-100 dark:bg-slate-800 text-gray-500 dark:text-gray-400 border border-gray-200 dark:border-slate-700'
                    }`}>
                      <span className={`w-2 h-2 rounded-full ${promoForm.enabled ? 'bg-emerald-500 animate-pulse' : 'bg-gray-400'}`}></span>
                      {promoForm.enabled ? 'Promo Active on POS' : 'Promo Disabled'}
                    </span>
                  </div>
                </div>

                {promoSuccess && (
                  <div className={`p-3 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
                    isDark ? 'bg-emerald-950/40 border-emerald-800 text-emerald-300' : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  }`}>
                    <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>{promoSuccess}</span>
                  </div>
                )}
                {promoError && (
                  <div className={`p-3 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
                    isDark ? 'bg-red-950/40 border-red-800 text-red-300' : 'bg-red-50 border-red-200 text-red-800'
                  }`}>
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                    <span>{promoError}</span>
                  </div>
                )}

                <div className={`p-4 rounded-xl border ${isDark ? 'bg-slate-950/50 border-slate-800' : 'bg-gray-50/70 border-gray-200'} space-y-4`}>
                  <div className="flex items-center justify-between pb-3 border-b border-gray-200 dark:border-slate-800">
                    <div>
                      <p className={`text-sm font-semibold ${isDark ? 'text-gray-200' : 'text-gray-700'}`}>
                        Enable Automatic Bundle Discount
                      </p>
                      <p className={`text-xs ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
                        When enabled, POS will bundle eligible siomai pieces together automatically during checkout.
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={Boolean(promoForm.enabled)}
                      aria-label="Enable Automatic Bundle Discount"
                      onClick={() => setPromoForm((prev) => ({ ...prev, enabled: !prev.enabled }))}
                      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-orange-500 focus:ring-offset-2 ${
                        promoForm.enabled ? 'bg-orange-600' : 'bg-gray-300 dark:bg-slate-700'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out ${
                          promoForm.enabled ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
                    <div>
                      <label htmlFor="settings-input-10" className={`text-xs font-semibold ${isDark ? 'text-gray-300' : 'text-gray-600'} block mb-1`}>
                        Bundle Display Name
                      </label>
                      <input
                        id="settings-input-10"
                        name="settings_input_10"
                        type="text"
                        value={promoForm.promoName}
                        onChange={(e) => setPromoForm({ ...promoForm, promoName: e.target.value })}
                        placeholder="e.g. 3 for ₱20 Promo"
                        className={`w-full px-3 py-2 rounded-xl border ${
                          isDark ? 'border-slate-800 bg-slate-900 text-white' : 'border-gray-200 bg-white text-gray-800'
                        } text-sm focus:outline-none focus:ring-2 focus:ring-orange-400 font-medium`}
                      />
                    </div>
                    <div>
                      <label htmlFor="settings-input-11" className={`text-xs font-semibold ${isDark ? 'text-gray-300' : 'text-gray-600'} block mb-1`}>
                        Bundle Quantity (Pieces)
                      </label>
                      <input
                        id="settings-input-11"
                        name="settings_input_11"
                        type="number"
                        min={1}
                        max={50}
                        value={promoForm.bundleQty}
                        onChange={(e) => setPromoForm({ ...promoForm, bundleQty: Math.max(1, parseInt(e.target.value, 10) || 1) })}
                        className={`w-full px-3 py-2 rounded-xl border ${
                          isDark ? 'border-slate-800 bg-slate-900 text-white' : 'border-gray-200 bg-white text-gray-800'
                        } text-sm focus:outline-none focus:ring-2 focus:ring-orange-400 font-bold`}
                      />
                    </div>
                    <div>
                      <label htmlFor="settings-input-12" className={`text-xs font-semibold ${isDark ? 'text-gray-300' : 'text-gray-600'} block mb-1`}>
                        Bundle Price (₱)
                      </label>
                      <input
                        id="settings-input-12"
                        name="settings_input_12"
                        type="number"
                        min={0}
                        step="any"
                        value={promoForm.bundlePrice}
                        onChange={(e) => setPromoForm({ ...promoForm, bundlePrice: Math.max(0, parseFloat(e.target.value) || 0) })}
                        className={`w-full px-3 py-2 rounded-xl border ${
                          isDark ? 'border-slate-800 bg-slate-900 text-white' : 'border-gray-200 bg-white text-gray-800'
                        } text-sm focus:outline-none focus:ring-2 focus:ring-orange-400 font-bold`}
                      />
                    </div>
                    <div>
                      <label htmlFor="settings-input-13" className={`text-xs font-semibold ${isDark ? 'text-gray-300' : 'text-gray-600'} block mb-1`}>
                        Eligible Category
                      </label>
                      <input
                        id="settings-input-13"
                        name="settings_input_13"
                        type="text"
                        value={promoForm.eligibleCategory}
                        onChange={(e) => setPromoForm({ ...promoForm, eligibleCategory: e.target.value })}
                        placeholder="siomai"
                        className={`w-full px-3 py-2 rounded-xl border ${
                          isDark ? 'border-slate-800 bg-slate-900 text-white' : 'border-gray-200 bg-white text-gray-800'
                        } text-sm focus:outline-none focus:ring-2 focus:ring-orange-400 font-medium`}
                      />
                    </div>
                  </div>

                  {/* Live Interactive Pricing Preview & Math Audit */}
                  <div className={`p-3 rounded-xl border ${
                    isDark ? 'bg-slate-900 border-slate-800' : 'bg-orange-50/60 border-orange-200/70'
                  } text-xs space-y-1.5`}>
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-orange-600 dark:text-orange-400 flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5" />
                        Live Pricing Math Simulation:
                      </span>
                      <span className="font-semibold text-gray-500 dark:text-gray-400 text-[11px]">
                        Formula: <code>Math.floor(qty / {promoForm.bundleQty}) × ₱{promoForm.bundlePrice} + (qty % {promoForm.bundleQty}) × unitPrice</code>
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 text-gray-600 dark:text-gray-300">
                      <div className="p-2 rounded-lg bg-white/70 dark:bg-slate-800/70 border border-gray-100 dark:border-slate-700">
                        <p className="text-[11px] font-semibold text-gray-400">Order: 1 pc @ ₱8</p>
                        <p className="font-bold text-sm text-gray-800 dark:text-white">₱8.00</p>
                        <p className="text-[10px] text-gray-400">Below bundle threshold</p>
                      </div>
                      <div className="p-2 rounded-lg bg-white/70 dark:bg-slate-800/70 border border-gray-100 dark:border-slate-700">
                        <p className="text-[11px] font-semibold text-gray-400">Order: {promoForm.bundleQty} pcs (1 bundle)</p>
                        <p className="font-bold text-sm text-emerald-600 dark:text-emerald-400">
                          {promoForm.enabled ? `₱${promoForm.bundlePrice}.00` : `₱${promoForm.bundleQty * 8}.00 (No promo)`}
                        </p>
                        <p className="text-[10px] text-emerald-600 dark:text-emerald-400">
                          {promoForm.enabled ? `Saves ₱${Math.max(0, promoForm.bundleQty * 8 - promoForm.bundlePrice)}.00 vs ₱${promoForm.bundleQty * 8}.00` : 'Regular rate'}
                        </p>
                      </div>
                      <div className="p-2 rounded-lg bg-white/70 dark:bg-slate-800/70 border border-gray-100 dark:border-slate-700">
                        <p className="text-[11px] font-semibold text-gray-400">Order: 7 pcs @ ₱8</p>
                        <p className="font-bold text-sm text-orange-600 dark:text-orange-400">
                          {(() => {
                            if (!promoForm.enabled) return '₱56.00';
                            const b = Math.floor(7 / promoForm.bundleQty);
                            const r = 7 % promoForm.bundleQty;
                            return `₱${(b * promoForm.bundlePrice + r * 8).toFixed(2)}`;
                          })()}
                        </p>
                        <p className="text-[10px] text-gray-500">
                          {promoForm.enabled
                            ? `${Math.floor(7 / promoForm.bundleQty)} bundle${Math.floor(7 / promoForm.bundleQty) > 1 ? 's' : ''} + ${7 % promoForm.bundleQty} single pc`
                            : 'Standard per-piece'}
                        </p>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleSavePromoSettings}
                    disabled={savingPromo}
                    className={`flex items-center justify-center gap-2 px-5 py-2.5 ${
                      isDark ? 'bg-orange-600 hover:bg-orange-700' : 'bg-orange-500 hover:bg-orange-600'
                    } text-white rounded-xl text-sm font-semibold transition-colors shadow-sm disabled:opacity-50`}
                  >
                    {savingPromo ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                    <span>{savingPromo ? "Saving & Broadcasting..." : "Save Promo Rules & Broadcast to Carts"}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Notifications Tab */}
          {activeTab === "notifications" && (
            <div className={`${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-gray-100'} rounded-2xl p-4 sm:p-6 shadow-sm border space-y-5`}>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-4 border-b border-gray-100 dark:border-slate-800">
                <div>
                  <h3 className={`text-base font-bold ${isDark ? 'text-white' : 'text-gray-900'}`}>Alert Channels & Chimes</h3>
                  <p className={`text-xs ${isDark ? 'text-gray-400' : 'text-gray-500'} mt-0.5`}>Configure real-time audio chimes, low-stock triggers, and automated shift audit alerts</p>
                </div>
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800/60 shrink-0 self-start sm:self-center shadow-xs">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                  <span className="text-xs text-emerald-700 dark:text-emerald-400 font-semibold">Live Operational</span>
                </div>
              </div>

              <div className="divide-y divide-gray-100 dark:divide-slate-800">
                {[
                  { key: "lowStock" as const, label: "Low Stock Alerts", desc: "Get notified when warehouse or cart stock falls below safe limits", roles: ["admin", "vendor"] },
                  { key: "dailySummary" as const, label: "Daily Summary Digest", desc: "End-of-day sales, expenses, and net profit performance digest", roles: ["admin"] },
                  { key: "expenseReminder" as const, label: "Expense Entry Reminders", desc: "Remind vendors and management to record daily shift operating expenses", roles: ["admin", "vendor"] },
                  { key: "weeklyReport" as const, label: "Weekly Performance Reports", desc: "Periodic summaries of cart fleet sales and inventory turnover", roles: ["admin"] },
                  { key: "soundEnabled" as const, label: "Real-Time Audio Chime", desc: "Play subtle auditory alert chimes when new notifications arrive", roles: ["admin", "vendor"] },
                ].filter((n) => n.roles.includes(currentUser?.role ?? "vendor")).map((n) => {
                  const isEnabled = Boolean(notifications[n.key]);
                  return (
                    <div
                      key={n.key}
                      className={`flex items-center justify-between gap-4 py-3.5 px-2 -mx-2 rounded-xl transition-colors ${
                        isDark ? 'hover:bg-slate-800/40' : 'hover:bg-gray-50/70'
                      }`}
                    >
                      <div className="flex items-start sm:items-center gap-3.5 min-w-0 flex-1">
                        <div
                          className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 transition-colors ${
                            isEnabled
                              ? (isDark ? 'bg-orange-500/15 text-orange-400 border border-orange-500/30' : 'bg-orange-50 text-orange-600 border border-orange-200/60')
                              : (isDark ? 'bg-slate-800 text-slate-400 border border-slate-700' : 'bg-gray-100 text-gray-400 border border-gray-200/50')
                          }`}
                        >
                          {n.key === "soundEnabled" ? (
                            isEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />
                          ) : (
                            <Bell className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className={`text-sm font-semibold truncate ${isDark ? 'text-gray-200' : 'text-gray-800'}`}>
                            {n.label}
                          </p>
                          <p className={`text-xs ${isDark ? 'text-gray-400' : 'text-gray-500'} leading-relaxed`}>
                            {n.desc}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={isEnabled}
                        aria-label={`Toggle ${n.label}`}
                        onClick={() => setNotifications({ ...notifications, [n.key]: !notifications[n.key] })}
                        disabled={savingNotifs}
                        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-orange-500 focus:ring-offset-2 ${
                          isEnabled
                            ? (isDark ? "bg-orange-600" : "bg-orange-500")
                            : (isDark ? "bg-slate-700" : "bg-gray-200")
                        } disabled:opacity-50`}
                      >
                        <span
                          aria-hidden="true"
                          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out ${
                            isEnabled ? "translate-x-5" : "translate-x-0"
                          }`}
                        />
                      </button>
                    </div>
                  );
                })}
              </div>

              <div className="pt-4 border-t border-gray-100 dark:border-slate-800 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                <div className="grid grid-cols-1 sm:flex sm:items-center gap-2.5 w-full sm:w-auto">
                  <button
                    type="button"
                    onClick={handleSaveNotifications}
                    disabled={savingNotifs}
                    className={`inline-flex items-center justify-center gap-2 px-5 py-2.5 ${
                      isDark ? 'bg-orange-600 hover:bg-orange-700' : 'bg-orange-500 hover:bg-orange-600'
                    } text-white rounded-xl text-sm font-semibold transition-colors disabled:opacity-50 shadow-sm cursor-pointer`}
                  >
                    {savingNotifs ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                    <span className="whitespace-nowrap">{savingNotifs ? "Saving..." : "Save Preferences"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      addNotification({
                        id: `test-notif-${Date.now()}`,
                        type: "success",
                        text: "Test Notification: System alert channels and audio chime are operational!"
                      });
                      toast.success("Test notification sent! Check the bell icon at the top header.");
                    }}
                    className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border text-sm font-semibold transition-colors cursor-pointer ${
                      isDark
                        ? "border-slate-700 bg-slate-800/80 hover:bg-slate-700 text-slate-200"
                        : "border-gray-200 bg-white hover:bg-gray-50 text-gray-700 shadow-xs"
                    }`}
                  >
                    <Sparkles className="w-4 h-4 text-orange-500" />
                    <span className="whitespace-nowrap">Send Test Alert</span>
                  </button>
                </div>

                {notifSavedSuccess && (
                  <div className="inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2 rounded-xl border border-emerald-200 dark:border-emerald-800/80 shrink-0 self-center sm:self-auto animate-in fade-in">
                    <CheckCircle className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    <span>Preferences Saved</span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Security Tab */}
          {activeTab === "security" && (
            <div className={`${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-gray-100'} rounded-2xl p-4 sm:p-6 shadow-sm border space-y-5`}>
              <h3 className={`font-semibold ${isDark ? 'text-white border-slate-800' : 'text-gray-800 border-gray-100'} pb-3 border-b`}>Security Settings</h3>

              {/* Password Requirement Notice */}
              <div className={`p-4 rounded-xl border ${isDark ? 'bg-slate-800/70 border-slate-700' : 'bg-orange-50/70 border-orange-200/80'} text-xs space-y-2`}>
                <div className="flex items-center gap-2 font-semibold text-orange-700 dark:text-orange-400">
                  <KeyRound className="w-4 h-4 shrink-0 text-orange-500" />
                  <span>Password should consist of:</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                  <div className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] transition-all ${
                    password.newPass.length >= 6 
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 font-semibold' 
                      : isDark ? 'bg-slate-900/60 border-slate-700 text-gray-400' : 'bg-white/80 border-gray-200 text-gray-600'
                  }`}>
                    <span className="text-xs">{password.newPass.length >= 6 ? "✓" : "○"}</span>
                    <span>Min. 6 characters</span>
                  </div>
                  <div className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] transition-all ${
                    /\d/.test(password.newPass) 
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 font-semibold' 
                      : isDark ? 'bg-slate-900/60 border-slate-700 text-gray-400' : 'bg-white/80 border-gray-200 text-gray-600'
                  }`}>
                    <span className="text-xs">{/\d/.test(password.newPass) ? "✓" : "○"}</span>
                    <span>At least 1 number (0–9)</span>
                  </div>
                  <div className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] transition-all ${
                    /[a-zA-Z]/.test(password.newPass) 
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 font-semibold' 
                      : isDark ? 'bg-slate-900/60 border-slate-700 text-gray-400' : 'bg-white/80 border-gray-200 text-gray-600'
                  }`}>
                    <span className="text-xs">{/[a-zA-Z]/.test(password.newPass) ? "✓" : "○"}</span>
                    <span>At least 1 letter (a–z)</span>
                  </div>
                </div>
              </div>

              <div className="space-y-4">
                <div>
                  <label htmlFor="settings-input-14" className={`text-sm font-medium ${isDark ? 'text-gray-400' : 'text-gray-600'} block mb-1`}>Current Password</label>
                  <input
                    id="settings-input-14"
                    name="settings_input_14" type="password" placeholder="Enter current password"
                    value={password.current}
                    onChange={(e) => setPassword({ ...password, current: e.target.value })}
                    className={`w-full px-3 py-2.5 rounded-xl border ${isDark ? 'border-slate-800 bg-slate-800 text-white placeholder-gray-400' : 'border-gray-200 bg-gray-50 text-gray-800'} text-sm focus:outline-none focus:ring-2 ${isDark ? 'focus:ring-orange-500' : 'focus:ring-orange-400'}`} />
                </div>
                <div>
                  <label htmlFor="settings-input-15" className={`text-sm font-medium ${isDark ? 'text-gray-400' : 'text-gray-600'} block mb-1`}>New Password</label>
                  <div className="relative">
                    <input
                      id="settings-input-15"
                      name="settings_input_15" type={showPassword ? "text" : "password"} placeholder="Enter new password (min 6 characters)"
                      value={password.newPass}
                      onChange={(e) => setPassword({ ...password, newPass: e.target.value })}
                      className={`w-full px-3 py-2.5 pr-10 rounded-xl border ${
                        password.newPass.length > 0 && password.newPass.length < 6
                          ? 'border-rose-400 dark:border-rose-500/80 focus:ring-rose-500'
                          : isDark ? 'border-slate-800 bg-slate-800 text-white placeholder-gray-400' : 'border-gray-200 bg-gray-50 text-gray-800'
                      } text-sm focus:outline-none focus:ring-2 ${isDark ? 'focus:ring-orange-500' : 'focus:ring-orange-400'}`} />
                    <button type="button" onClick={() => setShowPassword(!showPassword)}
                      className={`absolute right-3 top-1/2 -translate-y-1/2 ${isDark ? 'text-gray-500 hover:text-gray-400' : 'text-gray-400 hover:text-gray-600'}`}>
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>

                  {/* Real-time Dynamic Notices for New Password */}
                  {password.newPass.length > 0 && password.newPass.length < 6 && (
                    <p className="text-xs text-rose-500 dark:text-rose-400 mt-1.5 flex items-center gap-1.5 font-medium animate-in fade-in">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>Password too short — must be at least 6 characters</span>
                    </p>
                  )}
                  {password.newPass.length >= 6 && !/\d/.test(password.newPass) && (
                    <p className="text-xs text-amber-600 dark:text-amber-400 mt-1.5 flex items-center gap-1.5 font-medium animate-in fade-in">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>Password must contain at least one number (e.g. 123)</span>
                    </p>
                  )}
                  {password.newPass.length >= 6 && !/[a-zA-Z]/.test(password.newPass) && (
                    <p className="text-xs text-amber-600 dark:text-amber-400 mt-1.5 flex items-center gap-1.5 font-medium animate-in fade-in">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>Password must contain at least one letter</span>
                    </p>
                  )}
                  {password.newPass.length >= 6 && /\d/.test(password.newPass) && /[a-zA-Z]/.test(password.newPass) && (
                    <p className="text-xs text-emerald-600 dark:text-emerald-400 mt-1.5 flex items-center gap-1.5 font-medium animate-in fade-in">
                      <CheckCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>Password meets all security requirements</span>
                    </p>
                  )}
                </div>
                <div>
                  <label htmlFor="settings-input-16" className={`text-sm font-medium ${isDark ? 'text-gray-400' : 'text-gray-600'} block mb-1`}>Confirm New Password</label>
                  <input
                    id="settings-input-16"
                    name="settings_input_16" type="password" placeholder="Confirm new password"
                    value={password.confirm}
                    onChange={(e) => setPassword({ ...password, confirm: e.target.value })}
                    className={`w-full px-3 py-2.5 rounded-xl border ${
                      password.confirm.length > 0 && password.newPass !== password.confirm
                        ? 'border-rose-400 dark:border-rose-500/80 focus:ring-rose-500'
                        : isDark ? 'border-slate-800 bg-slate-800 text-white placeholder-gray-400' : 'border-gray-200 bg-gray-50 text-gray-800'
                    } text-sm focus:outline-none focus:ring-2 ${isDark ? 'focus:ring-orange-500' : 'focus:ring-orange-400'}`} />

                  {password.confirm.length > 0 && password.newPass !== password.confirm && (
                    <p className="text-xs text-rose-500 dark:text-rose-400 mt-1.5 flex items-center gap-1.5 font-medium animate-in fade-in">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>Passwords do not match</span>
                    </p>
                  )}
                  {password.confirm.length > 0 && password.newPass === password.confirm && password.newPass.length >= 6 && (
                    <p className="text-xs text-emerald-600 dark:text-emerald-400 mt-1.5 flex items-center gap-1.5 font-medium animate-in fade-in">
                      <CheckCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>Passwords match</span>
                    </p>
                  )}
                </div>
              </div>
              <button onClick={handleSavePassword}
                className={`flex items-center justify-center gap-2 px-5 py-2.5 ${isDark ? 'bg-orange-600 hover:bg-orange-700' : 'bg-orange-500 hover:bg-orange-600'} text-white rounded-xl text-sm font-semibold transition-colors cursor-pointer w-full sm:w-auto shadow-sm`}>
                <Save className="w-4 h-4" /> Update Password
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Admin Reset Vendor Password Modal */}
      {resetModalOpen && selectedVendorToReset && (
        <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm animate-in fade-in">
          <div className={`w-full max-w-md ${isDark ? 'bg-slate-900 border-slate-800 text-white' : 'bg-white border-gray-200 text-gray-800'} rounded-xl p-6 border shadow-lg relative`}>
            <div className="flex items-center justify-between pb-4 border-b border-gray-200 dark:border-slate-800 mb-4">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-orange-50 dark:bg-orange-950/60 border border-orange-200 dark:border-orange-800/60 flex items-center justify-center text-orange-600 dark:text-orange-400">
                  <KeyRound className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-gray-900 dark:text-white">Reset Vendor Password</h3>
                  <p className="text-xs text-gray-500 dark:text-gray-400">Set a new login password for this vendor</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setResetModalOpen(false)}
                className="p-1 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Vendor Profile Info Card */}
            <div className={`p-3 rounded-lg ${isDark ? 'bg-slate-800/60 border-slate-700' : 'bg-gray-50 border-gray-200'} border mb-4 flex items-center gap-3`}>
              <div className={`w-9 h-9 ${isDark ? 'bg-orange-950 text-orange-300' : 'bg-orange-100 text-orange-700'} rounded-lg flex items-center justify-center font-bold text-xs`}>
                {selectedVendorToReset.initials || "V"}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-gray-900 dark:text-white truncate">{selectedVendorToReset.name}</p>
                <p className="text-xs text-gray-500 dark:text-gray-400 truncate">{selectedVendorToReset.email}</p>
              </div>
              <span className="text-[11px] px-2 py-0.5 bg-orange-50 dark:bg-orange-950/60 border border-orange-200 dark:border-orange-800/60 text-orange-700 dark:text-orange-400 rounded-md font-semibold">
                Vendor
              </span>
            </div>

            {passwordResetRequests?.some((r: any) => Number(r.userId) === Number(selectedVendorToReset.id)) && (
              <div className="mb-4 p-3 rounded-lg bg-amber-50 dark:bg-amber-950/80 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200 text-xs flex items-center gap-2">
                <Lock className="w-4 h-4 text-amber-600 shrink-0" />
                <span>This vendor requested a forgotten password update. Updating will resolve the pending alert.</span>
              </div>
            )}

            {resetSuccess && (
              <div className="mb-4 p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-xs flex items-center gap-2 font-medium">
                <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{resetSuccess}</span>
              </div>
            )}

            {resetError && (
              <div className="mb-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900 text-red-600 dark:text-red-300 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-red-500 shrink-0" />
                <span>{resetError}</span>
              </div>
            )}

            <form onSubmit={handleAdminResetPassword} className="space-y-4">
              {/* Notice of requirements */}
              <div className="p-3 rounded-lg border border-orange-200 dark:border-orange-800/60 bg-orange-50/60 dark:bg-orange-950/40 text-xs text-gray-700 dark:text-gray-300 space-y-1.5">
                <span className="font-semibold text-orange-700 dark:text-orange-400 flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-orange-500" />
                  Password should consist of:
                </span>
                <div className="flex flex-wrap gap-2 text-[11px] text-gray-600 dark:text-gray-300">
                  <span className={`px-2 py-0.5 rounded-md border flex items-center gap-1 ${
                    vendorNewPassword.length >= 6 
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 font-medium' 
                      : 'bg-white dark:bg-slate-800 border-gray-200 dark:border-slate-700 text-gray-500'
                  }`}>
                    {vendorNewPassword.length >= 6 ? "✓" : "○"} Min. 6 characters
                  </span>
                  <span className={`px-2 py-0.5 rounded-md border flex items-center gap-1 ${
                    /\d/.test(vendorNewPassword) 
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 font-medium' 
                      : 'bg-white dark:bg-slate-800 border-gray-200 dark:border-slate-700 text-gray-500'
                  }`}>
                    {/\d/.test(vendorNewPassword) ? "✓" : "○"} At least 1 number
                  </span>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                    New Password
                  </label>
                  <button
                    type="button"
                    onClick={() => setVendorNewPassword("vendor123")}
                    className="text-[11px] text-orange-600 dark:text-orange-400 hover:text-orange-700 font-medium cursor-pointer"
                  >
                    Use default: vendor123
                  </button>
                </div>
                <div className="relative">
                  <input
                    id="settings-input-17"
                    name="settings_input_17"
                    type={showVendorNewPassword ? "text" : "password"}
                    value={vendorNewPassword}
                    onChange={(e) => setVendorNewPassword(e.target.value)}
                    placeholder="Enter new password (min 6 chars)"
                    className={`w-full pl-3 pr-10 py-2 rounded-lg border ${
                      vendorNewPassword.length > 0 && vendorNewPassword.length < 6
                        ? 'border-rose-400 dark:border-rose-500'
                        : 'border-gray-200 dark:border-slate-700'
                    } bg-white dark:bg-slate-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500`}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowVendorNewPassword(!showVendorNewPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                  >
                    {showVendorNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>

                {/* Real-time Dynamic Notices */}
                {vendorNewPassword.length > 0 && vendorNewPassword.length < 6 && (
                  <p className="text-[11px] text-rose-500 dark:text-rose-400 mt-1 flex items-center gap-1 font-medium animate-in fade-in">
                    <AlertCircle className="w-3 h-3 shrink-0" />
                    <span>Password too short — minimum 6 characters required</span>
                  </p>
                )}
                {vendorNewPassword.length >= 6 && !/\d/.test(vendorNewPassword) && (
                  <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1 flex items-center gap-1 font-medium animate-in fade-in">
                    <AlertCircle className="w-3 h-3 shrink-0" />
                    <span>Password must contain at least one number</span>
                  </p>
                )}
                {vendorNewPassword.length >= 6 && /\d/.test(vendorNewPassword) && (
                  <p className="text-[11px] text-emerald-600 dark:text-emerald-400 mt-1 flex items-center gap-1 font-medium animate-in fade-in">
                    <CheckCircle className="w-3 h-3 shrink-0" />
                    <span>Password meets requirements. Provide this password to the vendor.</span>
                  </p>
                )}
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setResetModalOpen(false)}
                  className="flex-1 py-2 border border-gray-200 dark:border-slate-700 rounded-lg text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-slate-800 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={resetLoading || vendorNewPassword.length < 6}
                  className="flex-1 py-2 bg-orange-600 hover:bg-orange-700 disabled:opacity-60 text-white rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2"
                >
                  {resetLoading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    "Save Password"
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
