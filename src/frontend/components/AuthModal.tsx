import React, { useState } from 'react';
import { Flame, ShieldCheck, Sparkles } from 'lucide-react';
import { api, setStoredToken, type UserProfile } from '../api';
import { normalizeBudgetDraft, validateBudgetDraft } from './budgetInput';

const CITIES = ['Bengaluru', 'Chennai', 'Delhi', 'Hyderabad', 'Mumbai', 'Pune'];
const DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'] as const;
const ALLERGENS = ['dairy', 'egg', 'gluten', 'peanut', 'shellfish', 'soy', 'tree_nut'];

interface Props {
  onAuthenticated: (user: UserProfile) => void;
}

export function AuthModal({ onAuthenticated }: Props) {
  const [mode, setMode] = useState<'login' | 'signup' | 'demo'>('demo');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [city, setCity] = useState('Bengaluru');
  const [address, setAddress] = useState('Indiranagar, Bengaluru');
  const [diet, setDiet] = useState<(typeof DIETS)[number]>('veg');
  const [allergens, setAllergens] = useState<string[]>(['peanut']);
  const [budgetDraft, setBudgetDraft] = useState('500');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleAllergen = (tag: string) => {
    setAllergens((prev) => (prev.includes(tag) ? prev.filter((a) => a !== tag) : [...prev, tag]));
  };

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    let numericBudget = 500;
    if (mode === 'signup' || mode === 'demo') {
      const parsedBudget = validateBudgetDraft(budgetDraft);
      if ('error' in parsedBudget) {
        setError(parsedBudget.error);
        return;
      }
      numericBudget = parsedBudget.value;
    }
    setLoading(true);
    try {
      if (mode === 'login') {
        const res = await api.login(email, password);
        setStoredToken(res.token);
        onAuthenticated(res.user);
      } else if (mode === 'signup') {
        const res = await api.signup({
          email,
          password,
          name,
          city,
          address: address || `${city} City Center`,
          diet,
          allergens,
          default_budget: numericBudget,
        });
        setStoredToken(res.token);
        onAuthenticated(res.user);
      } else {
        const res = await api.evalToken({
          city,
          diet,
          allergens,
          budget: numericBudget,
        });
        setStoredToken(res.token);
        const me = await api.me();
        onAuthenticated(me.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-4 sm:p-6 bg-cream">
      <div className="w-full max-w-4xl grid md:grid-cols-5 bg-white rounded-3xl border border-stone-line shadow-sm overflow-hidden">
        {/* Left brand panel */}
        <div className="md:col-span-2 bg-[#1F1A17] text-[#FAF7F2] p-4 sm:p-9 flex flex-col justify-between">
          <div>
            <div className="inline-flex items-center gap-2 text-xs font-medium tracking-wide uppercase px-3 py-1 rounded-full bg-white/10 text-[#FDBA8C]">
              <Sparkles className="w-3.5 h-3.5" />
              Simulated Ordering
            </div>
            <h1 className="mt-5 text-2xl sm:text-3xl font-extrabold tracking-tight leading-tight flex items-center gap-2">
              <span className="inline-flex w-9 h-9 rounded-xl bg-spice items-center justify-center">
                <Flame className="w-5 h-5 text-white" />
              </span>
              Twiggy Genie
            </h1>
            <p className="mt-3 text-sm text-[#D6CBC0] leading-relaxed">
              Natural-language food ordering powered by real tool calling and a Streamable HTTP MCP server. Browse 120 restaurants and 3,000 dishes across 6 cities.
            </p>
          </div>

          <div className="mt-8 space-y-3 text-xs text-[#D6CBC0]">
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-[#6EE7B7] shrink-0 mt-0.5" />
              <span>Hard backend guardrails for Jain/Veg/Egg diets, allergens, budget, and &gt;₹2,000 double confirmation.</span>
            </div>
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-[#6EE7B7] shrink-0 mt-0.5" />
              <span>Prompt-injection isolation & single-use atomic confirmation IDs. No real payments or orders.</span>
            </div>
          </div>
        </div>

        {/* Right auth form */}
        <div className="md:col-span-3 p-4 sm:p-9">
          <div className="flex gap-1 p-1 bg-cream rounded-xl border border-stone-line mb-6" role="tablist">
            {(
              [
                ['demo', 'Quick Sandbox'],
                ['login', 'Sign In'],
                ['signup', 'Create Account'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={mode === key}
                onClick={() => {
                  setMode(key);
                  setError(null);
                }}
                className={`flex-1 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors ${
                  mode === key
                    ? 'bg-white text-ink shadow-xs border border-stone-line'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'signup' && (
              <div>
                <label className="block text-xs font-semibold text-ink-muted mb-1">Full name</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Aarav Mehta"
                  className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-stone-line focus:outline-none focus:ring-2 focus:ring-spice/30 focus:border-spice"
                />
              </div>
            )}

            {(mode === 'login' || mode === 'signup') && (
              <>
                <div>
                  <label className="block text-xs font-semibold text-ink-muted mb-1">Email</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-stone-line focus:outline-none focus:ring-2 focus:ring-spice/30 focus:border-spice"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-ink-muted mb-1">
                    Password {mode === 'signup' && <span className="font-normal">(min 8 chars)</span>}
                  </label>
                  <input
                    type="password"
                    required
                    minLength={mode === 'signup' ? 8 : 1}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-stone-line focus:outline-none focus:ring-2 focus:ring-spice/30 focus:border-spice"
                  />
                </div>
              </>
            )}

            {(mode === 'demo' || mode === 'signup') && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-ink-muted mb-1">City</label>
                    <select
                      value={city}
                      onChange={(e) => {
                        setCity(e.target.value);
                        setAddress(`${e.target.value} City Center`);
                      }}
                      className="w-full px-3 py-2.5 text-sm rounded-xl border border-stone-line bg-white focus:outline-none focus:ring-2 focus:ring-spice/30 focus:border-spice"
                    >
                      {CITIES.map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="auth-default-budget" className="block text-xs font-semibold text-ink-muted mb-1">
                      Default Budget (₹)
                    </label>
                    <input
                      id="auth-default-budget"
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

                {mode === 'signup' && (
                  <div>
                    <label className="block text-xs font-semibold text-ink-muted mb-1">Delivery address</label>
                    <input
                      required
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-stone-line focus:outline-none focus:ring-2 focus:ring-spice/30 focus:border-spice"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-ink-muted mb-1.5">Diet restriction</label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {DIETS.map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setDiet(d)}
                        className={`py-2 text-xs font-semibold rounded-xl border capitalize transition-colors ${
                          diet === d
                            ? 'bg-cardamom-soft border-cardamom text-cardamom'
                            : 'bg-white border-stone-line text-ink-muted hover:border-ink/40'
                        }`}
                      >
                        {d}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-ink-muted mb-1.5">Dataset allergens to exclude</label>
                  <div className="flex flex-wrap gap-1.5">
                    {ALLERGENS.map((a) => {
                      const active = allergens.includes(a);
                      return (
                        <button
                          key={a}
                          type="button"
                          onClick={() => toggleAllergen(a)}
                          className={`px-3 py-1.5 text-xs font-medium rounded-full border transition-colors ${
                            active
                              ? 'bg-red-50 border-red-400 text-red-700'
                              : 'bg-white border-stone-line text-ink-muted hover:border-ink/40'
                          }`}
                        >
                          {active ? `No ${a.replace('_', ' ')}` : a.replace('_', ' ')}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            {mode === 'demo' && (
              <p className="text-xs text-ink-muted bg-cream rounded-xl px-3.5 py-2.5 border border-stone-line">
                Try the app instantly without creating an account. Your sandbox is separate from other users.
              </p>
            )}

            {error && (
              <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5" role="alert">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-xl bg-spice hover:bg-spice-dark text-white font-semibold text-sm transition-colors disabled:opacity-60"
            >
              {loading
                ? 'Setting up your kitchen...'
                : mode === 'demo'
                  ? 'Start Ordering Sandbox'
                  : mode === 'login'
                    ? 'Sign In'
                    : 'Create Account & Start'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
