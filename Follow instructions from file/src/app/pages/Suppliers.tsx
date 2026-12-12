import { useEffect, useState } from "react";
import { Truck, Phone, Mail, Star, Plus, X, ChevronDown, ChevronUp, Package, AlertTriangle } from "lucide-react";
import { useApp } from "../context/AppContext";
import { AccessDenied } from "../components/AccessDenied";

type Supplier = {
  id: number; name: string; contact: string; email: string; address: string; products: string[]; priceList: Record<string, number>; lastOrderDate: string; rating: number;
};

export function Suppliers() {
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const { lowStockItems, isAdmin } = useApp();
  const [expanded, setExpanded] = useState<number | null>(null);
  const [showModal, setShowModal] = useState(false);
  const [showPO, setShowPO] = useState<Supplier | null>(null);
  const [poItems, setPoItems] = useState<{ item: string; qty: number }[]>([{ item: "", qty: 0 }]);
  const [isDark, setIsDark] = useState(false);
  const [mobileView, setMobileView] = useState<"cards" | "table">(() => {
    if (typeof window === "undefined") return "cards";
    return (localStorage.getItem("bcd_mobile_view") as "cards" | "table") || "cards";
  });

  const [form, setForm] = useState({
    name: "", contact: "", email: "", address: "", products: "", lastOrderDate: "", rating: 4.0,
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
    fetch(`${import.meta.env.VITE_API_BASE || 'http://localhost:4000'}/api/suppliers`, { credentials: 'include' })
      .then((r) => r.json())
      .then((data) => setSuppliers(Array.isArray(data) ? data : []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    localStorage.setItem("bcd_mobile_view", mobileView);
  }, [mobileView]);

  if (!isAdmin) return <AccessDenied pageName="Suppliers" />;

  const addSupplier = () => {
    const payload = {
      name: form.name,
      contact: form.contact,
      email: form.email,
      address: form.address,
      products: form.products.split(",").map((s) => s.trim()),
      priceList: {},
      lastOrderDate: form.lastOrderDate,
      rating: form.rating,
    };
    fetch(`${import.meta.env.VITE_API_BASE || 'http://localhost:4000'}/api/suppliers`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), credentials: 'include' })
      .then((r) => r.json()).then((saved) => {
        setSuppliers((prev) => [saved, ...prev]);
        setShowModal(false);
      }).catch(() => {
        // fallback local
        setSuppliers((prev) => [{ id: prev.length + 1, ...payload } as Supplier, ...prev]);
        setShowModal(false);
      });
  };

  // Find lowest price per product across suppliers
  const allProducts: Record<string, { price: number; supplier: string }[]> = {};
  suppliers.forEach((s) => {
    Object.entries(s.priceList).forEach(([product, price]) => {
      if (!allProducts[product]) allProducts[product] = [];
      allProducts[product].push({ price, supplier: s.name });
    });
  });

  return (
    <div className="p-4 sm:p-6 space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-xl font-bold text-gray-800 dark:text-white">Suppliers</h2>
          <p className="text-sm text-gray-400 dark:text-gray-500">Manage your supplier relationships and pricing</p>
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
            onClick={() => setShowModal(true)}
            className="flex items-center gap-2 bg-orange-600 hover:bg-orange-700 text-white px-4 py-2 rounded-lg text-sm font-semibold transition-colors"
          >
            <Plus className="w-4 h-4" />
            Add Supplier
          </button>
        </div>
      </div>

      {/* Low Stock Alert Banner */}
      {lowStockItems.length > 0 && (
        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 rounded-2xl p-4 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-500 dark:text-amber-400 flex-shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="text-sm font-semibold text-amber-800 dark:text-amber-200">
              {lowStockItems.length} item{lowStockItems.length > 1 ? "s" : ""} need restocking — consider creating a purchase order
            </p>
            <div className="flex flex-wrap gap-2 mt-2">
              {lowStockItems.map((item) => (
                <span key={item.id} className="px-2 py-0.5 bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800/60 text-amber-700 dark:text-amber-300 rounded-full text-xs font-medium">
                  {item.name} ({item.currentStock} left)
                </span>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { label: "Total Suppliers", value: suppliers.length, color: isDark ? "text-orange-400" : "text-orange-600", bg: isDark ? "bg-slate-900" : "bg-white" },
          { label: "Active Partners", value: suppliers.length, color: isDark ? "text-emerald-400" : "text-emerald-600", bg: isDark ? "bg-slate-900" : "bg-white" },
          { label: "Avg Rating", value: suppliers.length > 0 ? (suppliers.reduce((s, sup) => s + sup.rating, 0) / suppliers.length).toFixed(1) : "0.0", color: isDark ? "text-amber-400" : "text-amber-600", bg: isDark ? "bg-slate-900" : "bg-white" },
          { label: "Products Sourced", value: [...new Set(suppliers.flatMap((s) => s.products))].length, color: isDark ? "text-blue-400" : "text-blue-600", bg: isDark ? "bg-slate-900" : "bg-white" },
        ].map((s) => (
          <div key={s.label} className={`${s.bg} rounded-xl p-4 border border-gray-200 dark:border-slate-800`}>
            <p className={`text-2xl font-bold ${s.color}`}>{s.value}</p>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">{s.label}</p>
          </div>
        ))}
      </div>

      {/* Supplier Cards */}
      <div className="space-y-3">
        {suppliers.map((supplier) => (
          <div key={supplier.id} className="bg-white dark:bg-slate-900 rounded-xl border border-gray-200 dark:border-slate-800 overflow-hidden">
            <div className="p-5">
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className={`w-10 h-10 ${isDark ? 'bg-slate-800' : 'bg-orange-50'} rounded-lg border border-orange-200 dark:border-slate-700 flex items-center justify-center flex-shrink-0`}>
                    <Truck className={`w-6 h-6 ${isDark ? 'text-orange-400' : 'text-orange-500'}`} />
                  </div>
                  <div>
                    <h3 className="font-semibold text-gray-800 dark:text-white">{supplier.name}</h3>
                    <div className="flex items-center gap-1 mt-0.5">
                      {[...Array(5)].map((_, i) => (
                        <Star
                          key={i}
                          className={`w-3 h-3 ${i < Math.floor(supplier.rating) ? "text-yellow-400 fill-yellow-400" : "text-gray-200 fill-gray-200"}`}
                        />
                      ))}
                      <span className="text-xs text-gray-500 dark:text-gray-400 ml-1">{supplier.rating}</span>
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setShowPO(supplier)}
                    className={`px-3 py-1.5 ${isDark ? 'bg-slate-700 text-orange-400 hover:bg-slate-600' : 'bg-orange-50 text-orange-600 hover:bg-orange-100'} rounded-xl text-sm font-medium transition-colors`}
                  >
                    Create PO
                  </button>
                  <button
                    onClick={() => setExpanded(expanded === supplier.id ? null : supplier.id)}
                    className="p-1.5 rounded-xl hover:bg-gray-100 dark:hover:bg-slate-800 dark:bg-slate-800"
                  >
                    {expanded === supplier.id ? <ChevronUp className="w-4 h-4 text-gray-500 dark:text-gray-400" /> : <ChevronDown className="w-4 h-4 text-gray-500 dark:text-gray-400" />}
                  </button>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400">
                  <Phone className="w-3.5 h-3.5 text-gray-400 dark:text-gray-500" />
                  <span>{supplier.contact}</span>
                </div>
                <div className="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400">
                  <Mail className="w-3.5 h-3.5 text-gray-400 dark:text-gray-500" />
                  <span className="truncate">{supplier.email}</span>
                </div>
                <div className="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400">
                  <Package className="w-3.5 h-3.5 text-gray-400 dark:text-gray-500" />
                  <span>{supplier.products.length} products</span>
                </div>
                <div className="text-sm text-gray-500 dark:text-gray-400">
                  Last order: <span className="text-gray-700 dark:text-gray-300 font-medium">{supplier.lastOrderDate}</span>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap gap-1.5">
                {supplier.products.map((p) => (
                  <span key={p} className={`px-2 py-0.5 ${isDark ? 'bg-slate-800 text-orange-400' : 'bg-orange-50 text-orange-600'} rounded-full text-xs font-medium`}>
                    {p}
                  </span>
                ))}
              </div>
            </div>

            {/* Expanded Price List */}
            {expanded === supplier.id && Object.keys(supplier.priceList).length > 0 && (
              <div className="border-t border-gray-100 dark:border-slate-800 bg-gray-50 dark:bg-slate-950 p-4">
                <h4 className="text-sm font-semibold text-gray-700 dark:text-gray-300 mb-3">Price List</h4>
                <div className="grid grid-cols-2 gap-2">
                  {Object.entries(supplier.priceList).map(([product, price]) => {
                    const competitors = allProducts[product] || [];
                    const isLowest = competitors.length > 1 && Math.min(...competitors.map((c) => c.price)) === price;
                    return (
                      <div key={product} className={`flex items-center justify-between rounded-xl px-3 py-2 ${isLowest ? isDark ? "bg-slate-800 border border-slate-700" : "bg-green-50 border border-green-100" : isDark ? "bg-slate-900 border border-slate-700" : "bg-white border border-gray-100"}`}>
                        <span className="text-sm text-gray-600 dark:text-gray-400">{product}</span>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-gray-800 dark:text-white">₱{price}</span>
                          {isLowest && <span className="text-xs bg-green-100 text-green-700 px-1.5 py-0.5 rounded-full font-medium">Best Price</span>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Price Comparison */}
      <div className="bg-white dark:bg-slate-900 rounded-xl p-5 border border-gray-200 dark:border-slate-800">
        <h3 className="font-semibold text-gray-800 dark:text-white mb-4">Price Comparison</h3>
        {Object.keys(allProducts).length === 0 && mobileView === "cards" && (
          <div className="md:hidden px-4 py-8 text-center text-sm text-gray-400 dark:text-gray-500">
            No price list data yet.
          </div>
        )}
        {Object.keys(allProducts).length > 0 && (
          <div className={mobileView === "cards" ? "md:hidden space-y-3" : "hidden"}>
            {Object.entries(allProducts).map(([product, prices]) => {
              const minPrice = Math.min(...prices.map((p) => p.price));
              return (
                <div key={product} className="rounded-2xl border border-gray-100 dark:border-slate-800 bg-gray-50 dark:bg-slate-950 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-sm font-semibold text-gray-800 dark:text-white">{product}</p>
                    <span className="text-xs text-gray-400 dark:text-gray-500">Best: ₱{minPrice}</span>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-gray-600 dark:text-gray-400">
                    {suppliers.map((s) => {
                      const price = s.priceList[product];
                      return (
                        <div key={s.id} className="rounded-lg bg-white dark:bg-slate-900 border border-gray-100 dark:border-slate-800 p-2">
                          <p className="text-[11px] text-gray-400 dark:text-gray-500 truncate">{s.name.split(" ")[0]}</p>
                          {price !== undefined ? (
                            <p className={`text-sm font-semibold ${price === minPrice ? "text-green-600" : "text-gray-800 dark:text-white"}`}>
                              ₱{price} {price === minPrice && <span className="text-xs"></span>}
                            </p>
                          ) : (
                            <p className="text-sm text-gray-300">—</p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <div className={`${mobileView === "table" ? "block" : "hidden"} md:block overflow-x-auto`}>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-100 dark:border-slate-800">
                <th className="text-left py-2 px-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase">Product</th>
                {suppliers.map((s) => (
                  <th key={s.id} className="text-left py-2 px-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase whitespace-nowrap">{s.name.split(" ")[0]}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Object.entries(allProducts).map(([product, prices]) => {
                const minPrice = Math.min(...prices.map((p) => p.price));
                return (
                  <tr key={product} className="border-b border-gray-50 hover:bg-gray-50 dark:hover:bg-slate-800 dark:bg-slate-950">
                    <td className="py-2.5 px-3 text-gray-700 dark:text-gray-300 font-medium text-xs">{product}</td>
                    {suppliers.map((s) => {
                      const price = s.priceList[product];
                      return (
                        <td key={s.id} className="py-2.5 px-3">
                          {price !== undefined ? (
                            <span className={`font-medium ${price === minPrice ? "text-green-600" : "text-gray-600 dark:text-gray-400"}`}>
                              ₱{price} {price === minPrice && <span className="text-xs"></span>}
                            </span>
                          ) : (
                            <span className="text-gray-300">—</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add Supplier Modal */}
      {showModal && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-slate-900 rounded-xl p-6 w-full max-w-md border border-gray-200 dark:border-slate-800 shadow-lg">
            <div className="flex items-center justify-between mb-5">
              <h3 className="font-bold text-gray-900 dark:text-white">Add Supplier</h3>
              <button onClick={() => setShowModal(false)} className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-200">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3">
              {[
                { label: "Supplier Name", key: "name", type: "text" },
                { label: "Contact Number", key: "contact", type: "text" },
                { label: "Email", key: "email", type: "email" },
                { label: "Address", key: "address", type: "text" },
                { label: "Products (comma separated)", key: "products", type: "text" },
                { label: "Last Order Date", key: "lastOrderDate", type: "date" },
              ].map((f) => (
                <div key={f.key}>
                  <label htmlFor="suppliers-input-1" className="text-xs font-semibold text-gray-700 dark:text-gray-300 block mb-1">{f.label}</label>
                  <input
                    id="suppliers-input-1"
                    name="suppliers_input_1"
                    type={f.type}
                    value={(form as Record<string, string | number>)[f.key] as string}
                    onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500"
                  />
                </div>
              ))}
            </div>
            <div className="flex gap-3 mt-5">
              <button onClick={() => setShowModal(false)} className="flex-1 py-2 rounded-lg border border-gray-200 dark:border-slate-700 text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-slate-800 transition-colors">Cancel</button>
              <button onClick={addSupplier} className="flex-1 py-2 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-sm font-medium transition-colors">Add Supplier</button>
            </div>
          </div>
        </div>
      )}

      {/* Purchase Order Modal */}
      {showPO && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-slate-900 rounded-xl p-6 w-full max-w-md border border-gray-200 dark:border-slate-800 shadow-lg max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-5">
              <h3 className="font-bold text-gray-900 dark:text-white">Purchase Order — {showPO.name}</h3>
              <button onClick={() => setShowPO(null)} className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-200">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="rounded-lg p-3 mb-4 text-sm bg-orange-50 dark:bg-orange-950/60 border border-orange-200 dark:border-orange-800/60 text-orange-900 dark:text-orange-300">
              <p className="font-semibold text-xs">{showPO.name}</p>
              <p className="text-xs text-orange-700 dark:text-orange-400 mt-0.5">{showPO.address} · {showPO.contact}</p>
            </div>
            <div className="space-y-2 mb-4">
              {poItems.map((item, idx) => (
                <div key={idx} className="flex gap-2">
                  <select
                    id="suppliers-select-2"
                    name="suppliers_select_2"
                    value={item.item}
                    onChange={(e) => { const n = [...poItems]; n[idx].item = e.target.value; setPoItems(n); }}
                    className="flex-1 px-3 py-2 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500"
                  >
                    <option value="">Select product</option>
                    {showPO.products.map((p) => <option key={p} value={p}>{p}</option>)}
                  </select>
                  <input
                    id="suppliers-input-3"
                    name="suppliers_input_3"
                    type="text"
                    inputMode="numeric"
                    placeholder="Qty"
                    value={item.qty || ""}
                    onChange={(e) => { const n = [...poItems]; n[idx].qty = Number(e.target.value.replace(/[^0-9]/g, '')) || 0; setPoItems(n); }}
                    className="w-20 px-3 py-2 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-medium text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500"
                  />
                  {poItems.length > 1 && (
                    <button onClick={() => setPoItems(poItems.filter((_, i) => i !== idx))} className="p-2 text-gray-400 dark:text-gray-500 hover:text-red-500">
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>
            <button onClick={() => setPoItems([...poItems, { item: "", qty: 0 }])} className="w-full py-2 rounded-lg border border-dashed border-gray-300 dark:border-slate-700 text-xs font-semibold text-gray-600 dark:text-gray-400 hover:border-orange-500 hover:text-orange-600 mb-4 transition-colors">
              + Add Item
            </button>
            <div className="flex gap-3">
              <button onClick={() => setShowPO(null)} className="flex-1 py-2 rounded-lg border border-gray-200 dark:border-slate-700 text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-slate-800 transition-colors">Cancel</button>
              <button onClick={() => { alert("Purchase Order submitted!"); setShowPO(null); }} className="flex-1 py-2 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-sm font-medium transition-colors">
                Submit PO
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}