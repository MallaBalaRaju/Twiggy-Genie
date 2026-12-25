import React, { useState } from 'react';
import { X } from 'lucide-react';
import { api, type UserProfile } from '../api';
import { normalizeBudgetDraft, validateBudgetDraft } from './budgetInput';

const CITIES = ['Bengaluru', 'Chennai', 'Delhi', 'Hyderabad', 'Mumbai', 'Pune'];
const DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'] as const;
const ALLERGENS = ['dairy', 'egg', 'gluten', 'peanut', 'shellfish', 'soy', 'tree_nut'];

interface Props {
  profile: UserProfile;
  onClose: () => void;
  onUpdated: (profile: UserProfile) => void;
}

export function ProfileDrawer({ profile, onClose, onUpdated }: Props) {
  const [name, setName] = useState(profile.name);
  const [city, setCity] = useState(profile.city);
  const [address, setAddress] = useState(profile.address);
  const [diet, setDiet] = useState(profile.diet);
  const [allergens, setAllergens] = useState<string[]>(profile.allergens);
  const [customAllergen, setCustomAllergen] = useState('');
  const [budgetDraft, setBudgetDraft] = useState(String(profile.default_budget));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const addCustom = () => {
    const cleaned = customAllergen.trim().toLowerCase();
    if (cleaned && !allergens.includes(cleaned)) {
      setAllergens([...allergens, cleaned]);
    }
    setCustomAllergen('');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedBudget = validateBudgetDraft(budgetDraft);
    if ('error' in parsedBudget) {
      setError(parsedBudget.error);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await api.updateProfile({
        name,
        city,
        address,
        diet,
        allergens,
        default_budget: parsedBudget.value,
      });
      onUpdated(res.profile);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save profile.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30 backdrop-blur-[1px]">
      <div className="w-full max-w-md bg-white h-full shadow-2xl border-l border-stone-line flex flex-col">
        <div className="px-6 py-4 border-b border-stone-line flex items-center justify-between">
          <div>
            <h2 className="font-bold text-base">Dietary Profile & Delivery</h2>
            <p className="text-xs text-ink-muted">Enforced across both Genie chat and external /mcp tools.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close profile drawer"
            className="p-2 rounded-lg hover:bg-cream text-ink-muted"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="flex-1 overflow-y-auto p-6 space-y-5 scrollbar-thin">
          <div>
            <label className="block text-xs font-semibold text-ink-muted mb-1">Display name</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-stone-line"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-ink-muted mb-1">City</label>
              <select
                value={city}
                onChange={(e) => {
                  setCity(e.target.value);
                  setAddress(`${e.target.value} City Center`);
                }}
                className="w-full px-3 py-2.5 text-sm rounded-xl border border-stone-line bg-white"
              >
                {CITIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="profile-budget" className="block text-xs font-semibold text-ink-muted mb-1">
                Budget (₹)
              </label>
              <input
                id="profile-budget"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                value={budgetDraft}
                onChange={(e) => {
                  setBudgetDraft(normalizeBudgetDraft(e.target.value));
                  if (error) setError(null);
                }}
                placeholder="500"
                className="w-full px-3 py-2.5 text-sm font-mono rounded-xl border border-stone-line focus:outline-none focus:ring-2 focus:ring-spice/30 focus:border-spice"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-ink-muted mb-1">Delivery address</label>
            <input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-stone-line"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-ink-muted mb-1.5">Dietary rule</label>
            <div className="grid grid-cols-2 gap-2">
              {DIETS.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDiet(d)}
                  className={`py-2.5 px-3 text-xs font-semibold rounded-xl border capitalize ${
                    diet === d
                      ? 'bg-cardamom-soft border-cardamom text-cardamom'
                      : 'bg-white border-stone-line text-ink-muted'
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-ink-muted mb-1.5">Restricted allergens</label>
            <div className="flex flex-wrap gap-1.5 mb-2.5">
              {Array.from(new Set([...ALLERGENS, ...allergens])).map((a) => {
                const active = allergens.includes(a);
                return (
                  <button
                    key={a}
                    type="button"
                    onClick={() => toggleAllergen(a)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-full border ${
                      active
                        ? 'bg-red-50 border-red-400 text-red-700'
                        : 'bg-white border-stone-line text-ink-muted'
                    }`}
                  >
                    {active ? `No ${a.replace('_', ' ')}` : a.replace('_', ' ')}
                  </button>
                );
              })}
            </div>
            <div className="flex gap-2">
              <input
                value={customAllergen}
                onChange={(e) => setCustomAllergen(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addCustom();
                  }
                }}
                placeholder="Add custom (e.g. fish, sesame)"
                className="flex-1 px-3 py-2 text-xs rounded-xl border border-stone-line"
              />
              <button
                type="button"
                onClick={addCustom}
                className="px-3 py-2 text-xs font-semibold rounded-xl bg-cream border border-stone-line hover:bg-cream-deep"
              >
                Add
              </button>
            </div>
          </div>

          <div className="text-xs text-ink-muted bg-cream rounded-xl px-3.5 py-2.5 border border-stone-line">
            Saving profile changes automatically invalidates any pending order confirmations.
          </div>

          {error && (
            <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2" role="alert">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={saving}
            className="w-full py-3 rounded-xl bg-spice hover:bg-spice-dark text-white font-semibold text-sm disabled:opacity-60"
          >
            {saving ? 'Saving...' : 'Save Profile Changes'}
          </button>
        </form>
      </div>
    </div>
  );
}
