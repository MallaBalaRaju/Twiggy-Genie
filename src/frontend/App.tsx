import React, { useEffect, useRef, useState } from 'react';
import {
  Flame,
  LogOut,
  MessageSquarePlus,
  Send,
  ShoppingBag,
  Sparkles,
  User,
  Compass,
  Package,
  AlertCircle,
  X,
  Activity,
  ChevronDown,
  MessageSquare,
} from 'lucide-react';
import {
  api,
  getStoredToken,
  setStoredToken,
  streamChat,
  type CartView,
  type ChatMessage,
  type ChatSessionSummary,
  type OrderPreview,
  type OrderRecord,
  type ToolTraceEntry,
  type UserPreferences,
  type UserProfile,
} from './api';
import { AuthModal } from './components/AuthModal';
import { ProfileDrawer } from './components/ProfileDrawer';
import { ToolTrace } from './components/ToolTrace';
import { MarkdownMessage } from './components/MarkdownMessage';
import { RestaurantCards, extractRestaurantsFromTrace } from './components/RestaurantCards';
import { RestaurantMenuDrawer } from './components/RestaurantMenuDrawer';
import { CartPanel } from './components/CartPanel';
import { OrdersPanel } from './components/OrdersPanel';
import { ExplorePanel } from './components/ExplorePanel';

const TOOL_PROGRESS_LABELS: Record<string, string> = {
  search_restaurants: 'Searching restaurants matching your profile...',
  get_menu: 'Checking menu & dietary preferences...',
  add_to_cart: 'Adding dish to your cart...',
  update_cart_item: 'Updating cart quantity...',
  remove_cart_item: 'Removing dish from cart...',
  view_cart: 'Checking your cart totals...',
  preview_order: 'Reviewing totals & safety rules...',
  place_order: 'Placing your simulated order...',
  track_order: 'Checking live order status...',
  cancel_order: 'Updating order cancellation...',
};

/** Local IST time-of-day meal suggestions — zero external API calls. */
export function getTimeOfDayPrompts(budget: number, now: Date = new Date()): {
  label: string;
  prompts: string[];
} {
  const istHour = Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      hour12: false,
    }).format(now),
  ) % 24;

  const cap = Math.min(350, Math.max(150, budget));
  if (istHour >= 6 && istHour < 11) {
    return {
      label: 'Morning picks',
      prompts: [
        `Find a quick South Indian breakfast under ₹${cap}`,
        `Light meal under ₹${cap} in 30 minutes`,
        'Kuch mild breakfast batao nearby',
        'Find me a high-rated restaurant nearby',
      ],
    };
  }
  if (istHour >= 11 && istHour < 16) {
    return {
      label: 'Lunch picks',
      prompts: [
        `Find a spicy lunch under ₹${cap} arriving in 30 minutes`,
        `Suggest a light Jain lunch under ₹${Math.min(400, Math.max(200, budget))}`,
        'Kuch spicy aur quick lunch batao under ₹300',
        'Find me a high-rated restaurant nearby',
      ],
    };
  }
  if (istHour >= 16 && istHour < 19) {
    return {
      label: 'Evening snacks',
      prompts: [
        `Street food or a snack under ₹${Math.min(250, cap)}`,
        'Something sweet under ₹200',
        'Kuch spicy street food batao under ₹250',
        'Find me a high-rated restaurant nearby',
      ],
    };
  }
  return {
    label: istHour >= 22 || istHour < 6 ? 'Late-night picks' : 'Dinner picks',
    prompts: [
      `Find a spicy dinner under ₹${cap} arriving in 30 minutes`,
      `Suggest a high-rated meal under ₹${Math.min(450, Math.max(250, budget))}`,
      'Kuch tasty aur quick dinner batao under ₹350',
      'Find me a high-rated restaurant nearby',
    ],
  };
}

export function App() {
  const [booting, setBooting] = useState(true);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [preferences, setPreferences] = useState<UserPreferences | null>(null);
  const [llmStatus, setLlmStatus] = useState<{ configured: boolean; provider: string | null; model: string | null } | null>(null);

  const [cart, setCart] = useState<CartView | null>(null);
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [sessions, setSessions] = useState<ChatSessionSummary[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | undefined>(undefined);
  const [messages, setMessages] = useState<ChatMessage[]>([]);

  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [progressLabel, setProgressLabel] = useState<string | null>(null);
  const [waitStatus, setWaitStatus] = useState<string | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);

  const [rightTab, setRightTab] = useState<'cart' | 'orders' | 'explore'>('cart');
  const [mobileView, setMobileView] = useState<'chat' | 'side'>('chat');
  const [profileOpen, setProfileOpen] = useState(false);
  const [menuRestaurantId, setMenuRestaurantId] = useState<string | null>(null);
  const [showEvalTrace, setShowEvalTrace] = useState(false);
  const [chatsMenuOpen, setChatsMenuOpen] = useState(false);

  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  async function hydrateWorkspace() {
    const [meRes, cartRes, ordRes, sessRes, statusRes] = await Promise.all([
      api.me(),
      api.getCart(),
      api.listOrders(),
      api.listSessions(),
      api.chatStatus(),
    ]);
    setProfile(meRes.user);
    setPreferences(meRes.preferences);
    setCart(cartRes);
    setOrders(ordRes.orders);
    setSessions(sessRes.sessions);
    setLlmStatus(statusRes);
  }

  useEffect(() => {
    const existing = getStoredToken();
    if (!existing) {
      api.chatStatus().then(setLlmStatus).catch(() => {});
      setBooting(false);
      return;
    }
    hydrateWorkspace()
      .catch(() => setStoredToken(null))
      .finally(() => setBooting(false));
  }, []);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streaming]);

  async function openSession(sessionId: string) {
    setActiveSessionId(sessionId);
    setChatError(null);
    const data = await api.getSession(sessionId);
    setMessages(data.messages);
  }

  function startNewChat() {
    setActiveSessionId(undefined);
    setMessages([]);
    setPreview(null);
    setChatError(null);
  }

  async function handleSend(textOverride?: string) {
    const message = (textOverride ?? input).trim();
    if (!message || streaming) return;
    setInput('');
    setChatError(null);
    setProgressLabel('Understanding your request...');
    setMobileView('chat');
    setStreaming(true);

    const userMsg: ChatMessage = { role: 'user', content: message, tool_trace: [] };
    const assistantDraft: ChatMessage = { role: 'assistant', content: '', tool_trace: [], streaming: true };
    setMessages((prev) => [...prev, userMsg, assistantDraft]);

    const liveTrace: ToolTraceEntry[] = [];
    let liveText = '';

    await streamChat(message, activeSessionId, {
      onSession: (sid) => {
        setActiveSessionId(sid);
      },
      onStatus: (st) => {
        setWaitStatus(st.message);
      },
      onToolCall: (call) => {
        setProgressLabel(TOOL_PROGRESS_LABELS[call.name] ?? 'Working on your request...');
      },
      onToolResult: (entry) => {
        setWaitStatus(null);
        liveTrace.push(entry);
        setMessages((prev) => {
          const next = [...prev];
          next[next.length - 1] = {
            ...next[next.length - 1],
            tool_trace: [...liveTrace],
          };
          return next;
        });
      },
      onDelta: (chunk) => {
        setWaitStatus(null);
        setProgressLabel(null);
        liveText += chunk;
        setMessages((prev) => {
          const next = [...prev];
          next[next.length - 1] = {
            ...next[next.length - 1],
            content: liveText,
          };
          return next;
        });
      },
      onCartUpdate: (c) => setCart(c),
      onPreviewUpdate: (p) => {
        setPreview(p);
        setRightTab('cart');
      },
      onOrderUpdate: (ord) => {
        setOrders((prev) => {
          const exists = prev.some((o) => o.order_id === ord.order_id);
          return exists
            ? prev.map((o) => (o.order_id === ord.order_id ? ord : o))
            : [ord, ...prev];
        });
        if (ord.status === 'PLACED') {
          setPreview(null);
          setRightTab('orders');
        }
      },
      onDone: async (payload) => {
        setWaitStatus(null);
        setProgressLabel(null);
        setMessages((prev) => {
          const next = [...prev];
          next[next.length - 1] = {
            role: 'assistant',
            content: payload.reply,
            tool_trace: payload.tool_trace,
            streaming: false,
          };
          return next;
        });
        setActiveSessionId(payload.session_id);
        api.listSessions().then((r) => setSessions(r.sessions)).catch(() => {});
        api.me().then((r) => setPreferences(r.preferences)).catch(() => {});
      },
      onError: (err) => {
        setWaitStatus(null);
        setProgressLabel(null);
        setChatError(err.message);
        setMessages((prev) => {
          const next = [...prev];
          if (next[next.length - 1]?.streaming && !next[next.length - 1]?.content) {
            next.pop();
          } else {
            next[next.length - 1] = { ...next[next.length - 1], streaming: false };
          }
          return next;
        });
      },
    });

    setStreaming(false);
  }

  function handleLogout() {
    setStoredToken(null);
    setProfile(null);
    setCart(null);
    setOrders([]);
    setPreview(null);
    setMessages([]);
    setSessions([]);
    setActiveSessionId(undefined);
  }

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-cream text-ink-muted text-sm">
        Loading Twiggy Genie...
      </div>
    );
  }

  if (!profile) {
    return (
      <AuthModal
        onAuthenticated={async (user) => {
          setProfile(user);
          await hydrateWorkspace();
        }}
      />
    );
  }

  const cartCount = cart?.item_count ?? 0;

  return (
    <div className="h-dvh flex flex-col bg-cream overflow-hidden min-w-0">
      {/* Top header */}
      <header className="min-h-15 shrink-0 bg-white border-b border-stone-line px-2 sm:px-4 py-2 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-spice text-white flex items-center justify-center shrink-0">
            <Flame className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-col sm:flex-row sm:items-center sm:gap-2 leading-tight">
              <span className="font-extrabold text-sm whitespace-nowrap">Twiggy Genie</span>
              <span className="inline-flex w-fit items-center gap-1 text-[9.5px] sm:text-[10px] font-semibold px-1.5 sm:px-2 py-0.5 rounded-full bg-cream border border-stone-line text-ink-muted shrink-0">
                <Sparkles className="w-2.5 h-2.5 text-spice" aria-hidden="true" /> Simulated
              </span>
            </div>
            {llmStatus && !llmStatus.configured && (
              <div className="text-[11px] text-ink-muted truncate">
                AI chat not configured (Explore, Cart & MCP active)
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setShowEvalTrace((v) => !v)}
            aria-pressed={showEvalTrace}
            title="Toggle sanitized evaluator trace (tool name, status, latency only)"
            className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-spice/40 ${
              showEvalTrace
                ? 'bg-spice-soft border-spice/40 text-spice-dark'
                : 'bg-white border-stone-line text-ink-muted hover:text-ink hover:bg-cream'
            }`}
          >
            <Activity className="w-3.5 h-3.5" aria-hidden="true" />
            Eval Trace
          </button>

          <button
            type="button"
            onClick={() => setProfileOpen(true)}
            className="inline-flex items-center gap-2 px-2 sm:px-3 py-1.5 rounded-xl bg-cream hover:bg-cream-deep border border-stone-line text-xs font-medium"
          >
            <User className="w-3.5 h-3.5 text-spice" />
            <span className="hidden sm:inline font-semibold">{profile.city}</span>
            <span className="px-1.5 py-0.5 rounded-md bg-cardamom-soft text-cardamom font-semibold capitalize text-[11px]">
              {profile.diet}
            </span>
            {profile.allergens.length > 0 && (
              <span className="hidden xl:inline max-w-40 [overflow-wrap:anywhere] px-1.5 py-0.5 rounded-md bg-red-50 text-red-700 text-[11px] font-medium">
                No {Array.from(new Set(profile.allergens.map((a) => a.trim().toLowerCase().replace(/_/g, ' ')))).join(', ')}
              </span>
            )}
            <span className="font-mono text-[11px] text-ink-muted">₹{profile.default_budget}</span>
          </button>

          <button
            type="button"
            onClick={handleLogout}
            aria-label="Sign out"
            className="p-2 rounded-xl hover:bg-cream text-ink-muted"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Mobile switcher */}
      <div className="lg:hidden flex border-b border-stone-line bg-white text-xs font-semibold">
        <button
          type="button"
          onClick={() => setMobileView('chat')}
          className={`flex-1 py-2.5 ${mobileView === 'chat' ? 'text-spice border-b-2 border-spice' : 'text-ink-muted'}`}
        >
          Genie Chat
        </button>
        <button
          type="button"
          onClick={() => setMobileView('side')}
          className={`flex-1 py-2.5 ${mobileView === 'side' ? 'text-spice border-b-2 border-spice' : 'text-ink-muted'}`}
        >
          Cart ({cartCount}) · Orders · Explore
        </button>
      </div>

      {/* Main split workspace */}
      <div className="flex-1 flex min-h-0 min-w-0">
        {/* Left: Genie Chat */}
        <main className={`${mobileView === 'side' ? 'hidden lg:flex' : 'flex'} flex-1 flex-col min-w-0 bg-cream`}>
          {/* Clean conversation switcher bar (dropdown avoids crowding) */}
          <div className="px-4 py-2 border-b border-stone-line/80 flex items-center justify-between gap-2 bg-white/80">
            <div className="flex items-center gap-2 min-w-0 relative">
              <button
                type="button"
                onClick={startNewChat}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-spice-soft text-spice-dark text-xs font-semibold shrink-0 hover:bg-spice/15 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-spice/40"
              >
                <MessageSquarePlus className="w-3.5 h-3.5" aria-hidden="true" />
                New chat
              </button>

              {sessions.length > 0 && (
                <div className="relative min-w-0">
                  <button
                    type="button"
                    onClick={() => setChatsMenuOpen((v) => !v)}
                    aria-expanded={chatsMenuOpen}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-stone-line bg-white hover:bg-cream text-xs font-medium text-ink max-w-full w-full sm:max-w-[260px] min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-spice/40"
                  >
                    <MessageSquare className="w-3.5 h-3.5 text-ink-muted shrink-0" aria-hidden="true" />
                    <span className="truncate">
                      {sessions.find((s) => s.id === activeSessionId)?.title ?? 'Past chats'}
                    </span>
                    <ChevronDown className="w-3.5 h-3.5 text-ink-muted shrink-0" aria-hidden="true" />
                  </button>
                  {chatsMenuOpen && (
                    <div
                      className="absolute left-0 top-full mt-1.5 w-64 max-w-[calc(100vw-2rem)] max-h-72 overflow-y-auto rounded-2xl bg-white border border-stone-line shadow-lg z-30 p-1.5 scrollbar-thin"
                      role="menu"
                    >
                      {sessions.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            openSession(s.id);
                            setChatsMenuOpen(false);
                          }}
                          className={`w-full text-left px-3 py-2 rounded-xl text-xs truncate transition-colors ${
                            activeSessionId === s.id
                              ? 'bg-spice-soft text-spice-dark font-semibold'
                              : 'text-ink hover:bg-cream'
                          }`}
                        >
                          {s.title}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowEvalTrace((v) => !v)}
              aria-pressed={showEvalTrace}
              className={`sm:hidden inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold shrink-0 border ${
                showEvalTrace
                  ? 'bg-spice-soft border-spice/40 text-spice-dark'
                  : 'bg-white border-stone-line text-ink-muted'
              }`}
            >
              <Activity className="w-3 h-3" aria-hidden="true" /> Trace
            </button>
          </div>

          {/* Messages */}
          <div className="flex-1 min-w-0 overflow-y-auto px-2 sm:px-6 py-5 space-y-4 scrollbar-thin">
            {messages.length === 0 ? (() => {
              const tod = getTimeOfDayPrompts(profile.default_budget);
              const dedupAl = Array.from(
                new Set(profile.allergens.map((a) => a.trim().toLowerCase().replace(/_/g, ' '))),
              );
              return (
                <div className="max-w-xl mx-auto pt-6 sm:pt-10 text-center space-y-5">
                  <div className="inline-flex w-12 h-12 rounded-2xl bg-spice-soft border border-spice/15 text-spice items-center justify-center">
                    <Sparkles className="w-6 h-6" aria-hidden="true" />
                  </div>
                  <div className="space-y-2">
                    <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight text-ink">
                      What are you craving in {profile.city}?
                    </h2>
                    <p className="text-sm text-ink-muted leading-relaxed">
                      Order in English or Hinglish. Results match your <strong>{profile.diet}</strong> profile
                      {dedupAl.length > 0 ? ` and exclude listed ${dedupAl.join(', ')}` : ''}.
                      Kitchen cross-contact is not tracked.
                    </p>
                  </div>
                  <div className="space-y-2 text-left">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted px-1">
                      {tod.label}
                    </div>
                    <div className="grid sm:grid-cols-2 gap-2.5">
                      {tod.prompts.map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => handleSend(p)}
                          className="p-3.5 rounded-2xl bg-white border border-stone-line hover:border-spice/60 hover:shadow-[0_4px_12px_rgba(217,93,36,0.08)] text-[13px] font-medium text-ink transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-spice/40"
                        >
                          “{p}”
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              );
            })() : (
              <div className="max-w-3xl mx-auto space-y-4">
                {messages.map((m, idx) => {
                  const matchedCards =
                    m.role === 'assistant' ? extractRestaurantsFromTrace(m.tool_trace) : [];
                  const cardNames = matchedCards.map((c) => c.restaurant.name);
                  const hasCards = matchedCards.length > 0;
                  return (
                    <div key={idx} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                      <div
                        className={`rounded-2xl min-w-0 px-3 sm:px-4 py-3.5 text-sm leading-relaxed [overflow-wrap:anywhere] ${
                          m.role === 'user'
                            ? 'max-w-[85%] bg-[#1F1A17] text-white shadow-xs'
                            : 'w-full max-w-full bg-white border border-stone-line text-ink shadow-[0_1px_3px_rgba(28,25,23,0.04)]'
                        }`}
                      >
                        {m.role === 'user' ? (
                          <div className="whitespace-pre-wrap">{m.content}</div>
                        ) : m.content ? (
                          <MarkdownMessage
                            content={m.content}
                            stripTables={hasCards}
                            dedupeRestaurantNames={cardNames}
                          />
                        ) : m.streaming ? (
                          <div className="flex items-center gap-2 text-ink-muted text-xs py-1" aria-live="polite">
                            <Sparkles className="w-3.5 h-3.5 text-spice animate-pulse" aria-hidden="true" />
                            <span>{progressLabel ?? 'Searching restaurants and checking preferences...'}</span>
                          </div>
                        ) : null}
                        {m.role === 'assistant' && m.tool_trace.length > 0 && (
                          <>
                            <RestaurantCards
                              trace={m.tool_trace}
                              onExploreMenu={(rid) => setMenuRestaurantId(rid)}
                            />
                            {showEvalTrace && <ToolTrace trace={m.tool_trace} />}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
                <div ref={scrollEndRef} />
              </div>
            )}
          </div>

          {waitStatus && (
            <div
              role="status"
              aria-live="polite"
              className="mx-4 sm:mx-6 mb-2 px-3.5 py-2.5 rounded-xl bg-spice-soft border border-spice/30 text-xs text-spice-dark flex items-center gap-2"
            >
              <Sparkles className="w-4 h-4 shrink-0 animate-pulse" />
              <span>{waitStatus}</span>
            </div>
          )}

          {chatError && (
            <div
              role="alert"
              className="mx-4 sm:mx-6 mb-2 px-3.5 py-2.5 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-900 flex items-start justify-between gap-2"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{chatError}</span>
              </div>
              <button
                type="button"
                onClick={() => setChatError(null)}
                aria-label="Dismiss error"
                className="p-0.5 rounded hover:bg-amber-200/50 text-amber-800 shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSend();
            }}
            className="p-3 sm:p-4 border-t border-stone-line bg-white"
          >
            <div className="max-w-2xl mx-auto flex gap-2">
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                disabled={streaming}
                placeholder='Ask Genie e.g. "spicy veg under ₹300"...'
                className="flex-1 min-w-0 px-3 sm:px-4 py-3 text-sm rounded-2xl border border-stone-line bg-cream/60 focus:bg-white focus:outline-none focus:ring-2 focus:ring-spice/30 focus:border-spice disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={streaming || !input.trim()}
                aria-label="Send message"
                className="shrink-0 px-3 sm:px-4 py-3 rounded-2xl bg-spice hover:bg-spice-dark text-white font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <Send className="w-4 h-4" />
              </button>
            </div>
          </form>
        </main>

        {/* Right: Cart / Orders / Explore */}
        <aside
          className={`${
            mobileView === 'chat' ? 'hidden lg:flex' : 'flex'
          } w-full lg:w-[360px] xl:w-[420px] shrink-0 flex-col bg-white border-l border-stone-line min-h-0`}
        >
          <div className="grid grid-cols-3 border-b border-stone-line text-xs font-semibold">
            {(
              [
                ['cart', `Cart${cartCount ? ` (${cartCount})` : ''}`, ShoppingBag],
                ['orders', `Orders${orders.length ? ` (${orders.length})` : ''}`, Package],
                ['explore', 'Explore', Compass],
              ] as const
            ).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                onClick={() => setRightTab(key)}
                className={`py-3 flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
                  rightTab === key
                    ? 'border-spice text-spice'
                    : 'border-transparent text-ink-muted hover:text-ink'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
              </button>
            ))}
          </div>

          <div className="flex-1 min-h-0">
            {rightTab === 'cart' && (
              <CartPanel
                cart={cart}
                profile={profile}
                preview={preview}
                onCartChange={setCart}
                onPreviewChange={setPreview}
                onOrderPlaced={(order) => {
                  setOrders((prev) => [order, ...prev]);
                  setRightTab('orders');
                  api.me().then((r) => setPreferences(r.preferences)).catch(() => {});
                }}
                onBrowseExplore={() => setRightTab('explore')}
                onQuickPrompt={(prompt) => handleSend(prompt)}
              />
            )}
            {rightTab === 'orders' && (
              <OrdersPanel orders={orders} preferences={preferences} onOrdersChange={setOrders} />
            )}
            {rightTab === 'explore' && (
              <ExplorePanel
                profile={profile}
                onCartChange={(c) => {
                  setCart(c);
                  setPreview(null);
                  setRightTab('cart');
                }}
                onExploreMenu={(rid) => setMenuRestaurantId(rid)}
              />
            )}
          </div>
        </aside>
      </div>

      {menuRestaurantId && (
        <RestaurantMenuDrawer
          restaurantId={menuRestaurantId}
          profile={profile}
          cart={cart}
          onClose={() => setMenuRestaurantId(null)}
          onCartChange={(c) => {
            setCart(c);
            setPreview(null);
            setRightTab('cart');
            setMobileView('side');
          }}
        />
      )}

      {profileOpen && (
        <ProfileDrawer
          profile={profile}
          onClose={() => setProfileOpen(false)}
          onUpdated={(next) => {
            setProfile(next);
            setPreview(null); // profile update invalidates confirmations
            api.getCart().then(setCart).catch(() => {});
          }}
        />
      )}
    </div>
  );
}
