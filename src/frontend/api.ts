export interface UserProfile {
  id: string;
  email: string;
  name: string;
  role: 'user' | 'eval';
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg';
  allergens: string[];
  default_budget: number;
  profile_version: number;
}

export interface UserPreferences {
  total_orders: number;
  favorite_restaurants: Array<{ restaurant_id: string; restaurant_name: string; order_count: number }>;
  favorite_dishes: Array<{ dish_id: string; dish_name: string; times_ordered: number }>;
  average_order_value: number | null;
}

export interface CartItem {
  dish_id: string;
  dish_name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  prep_minutes: number;
}

export interface CartView {
  user_id: string;
  version: number;
  restaurant_id: string | null;
  restaurant_name: string | null;
  restaurant_city: string | null;
  restaurant_open: boolean | null;
  items: CartItem[];
  item_count: number;
  subtotal: number;
  delivery_fee: number;
  tax: number;
  total_amount: number;
  eta_minutes: number | null;
  delivery_address: string;
  updated_at: string;
}

export interface OrderPreview {
  confirmation_id: string;
  expires_at: string;
  restaurant_id: string;
  restaurant_name: string;
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  tax: number;
  total_amount: number;
  eta_minutes: number;
  delivery_address: string;
  budget_limit: number;
  exceeds_budget: boolean;
  requires_high_value_ack: boolean;
  high_value_threshold: number;
  high_value_acknowledged: boolean;
  simulated: true;
  next_step_message: string;
}

export interface OrderRecord {
  order_id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: 'PLACED' | 'ACCEPTED' | 'PREPARING' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED';
  subtotal: number;
  delivery_fee: number;
  tax: number;
  total_amount: number;
  eta_minutes: number;
  delivery_address: string;
  cancel_reason: string | null;
  simulated: true;
  created_at: string;
  updated_at: string;
  items: Array<{
    dish_id: string;
    dish_name: string;
    quantity: number;
    unit_price: number;
    line_total: number;
  }>;
  timeline: Array<{ status: string; note: string | null; timestamp: string }>;
}

export interface ToolTraceEntry {
  id: string;
  name: string;
  args: Record<string, unknown>;
  ok: boolean;
  duration_ms: number;
  summary: string;
  result?: Record<string, unknown>;
}

export interface ChatSessionSummary {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface ChatMessage {
  id?: number;
  role: 'user' | 'assistant';
  content: string;
  tool_trace: ToolTraceEntry[];
  streaming?: boolean;
  created_at?: string;
}

export interface RestaurantSearchItem {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  untrusted_description: string;
  injection_suspected: boolean;
  rating: number;
  open_hours: string;
  is_open: boolean;
  open_now: boolean;
  price_band?: number;
  distance_km: number;
  travel_minutes: number;
  min_eta_minutes: number | null;
  matching_dish_count: number;
  sample_dishes: Array<{
    id: string;
    name: string;
    veg_type: 'veg' | 'egg' | 'nonveg';
    jain_friendly: boolean;
    spice_level: number;
    allergens: string[];
    price: number;
    prep_minutes: number;
    eta_minutes: number;
    rating: number;
  }>;
}

const TOKEN_KEY = 'twiggy_genie_token';

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

export class ApiClientError extends Error {
  code: string;
  status: number;
  details?: unknown;
  constructor(code: string, message: string, status: number, details?: unknown) {
    super(message);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

async function apiFetch<T>(path: string, init: RequestInit = {}, token?: string | null): Promise<T> {
  const authToken = token !== undefined ? token : getStoredToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init.headers as Record<string, string>) ?? {}),
  };
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }
  const res = await fetch(path, { ...init, headers });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    // non-json
  }
  if (!res.ok) {
    const errObj = json.error as { code?: string; message?: string; details?: unknown } | undefined;
    throw new ApiClientError(
      errObj?.code ?? 'HTTP_ERROR',
      errObj?.message ?? `Request failed (${res.status})`,
      res.status,
      errObj?.details,
    );
  }
  return json as T;
}

export const api = {
  health: () => apiFetch<{ status: string; restaurants: number; dishes: number }>('/api/health', {}, null),
  chatStatus: () =>
    apiFetch<{ configured: boolean; provider: string | null; model: string | null }>('/api/chat/status', {}, null),
  evalToken: (payload: { diet: string; allergens: string[]; city: string; budget: number }) =>
    apiFetch<{ token: string }>('/api/eval/token', { method: 'POST', body: JSON.stringify(payload) }, null),
  signup: (payload: {
    email: string;
    password: string;
    name: string;
    city: string;
    address?: string;
    diet: string;
    allergens: string[];
    default_budget: number;
  }) => apiFetch<{ user: UserProfile; token: string }>('/api/auth/signup', { method: 'POST', body: JSON.stringify(payload) }, null),
  login: (email: string, password: string) =>
    apiFetch<{ user: UserProfile; token: string }>('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }, null),
  me: () => apiFetch<{ user: UserProfile; preferences: UserPreferences }>('/api/auth/me'),
  updateProfile: (payload: Partial<UserProfile>) =>
    apiFetch<{ profile: UserProfile; preferences: UserPreferences }>('/api/profile', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  searchRestaurants: (params: Record<string, string | number | boolean | undefined>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    }
    return apiFetch<{
      count: number;
      total_matching?: number;
      offset?: number;
      has_more?: boolean;
      city: string;
      restaurants: RestaurantSearchItem[];
      notice?: string;
    }>(`/api/restaurants?${qs.toString()}`);
  },
  getMenu: (
    restaurantId: string,
    params: { query?: string; limit?: number; offset?: number; include_unsafe?: boolean } = {},
  ) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<{
      restaurant: RestaurantSearchItem;
      dishes: RestaurantSearchItem['sample_dishes'];
      total_dishes?: number;
      offset?: number;
      has_more?: boolean;
      filtered_out_count: number;
    }>(`/api/restaurants/${encodeURIComponent(restaurantId)}/menu${suffix}`);
  },
  getCart: () => apiFetch<CartView>('/api/cart'),
  addToCart: (dish_id: string, quantity = 1, replace_cart = false) =>
    apiFetch<CartView>('/api/cart/items', {
      method: 'POST',
      body: JSON.stringify({ dish_id, quantity, replace_cart }),
    }),
  updateCartItem: (dish_id: string, quantity: number) =>
    apiFetch<CartView>(`/api/cart/items/${encodeURIComponent(dish_id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ quantity }),
    }),
  removeCartItem: (dish_id: string) =>
    apiFetch<CartView>(`/api/cart/items/${encodeURIComponent(dish_id)}`, {
      method: 'DELETE',
    }),
  clearCart: () => apiFetch<CartView>('/api/cart', { method: 'DELETE' }),
  previewOrder: (payload: { budget_override_acknowledged?: boolean; max_budget?: number; high_value_ack?: boolean } = {}) =>
    apiFetch<OrderPreview>('/api/orders/preview', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  placeOrder: (confirmation_id: string, high_value_acknowledged = false) =>
    apiFetch<OrderRecord>('/api/orders', {
      method: 'POST',
      body: JSON.stringify({ confirmation_id, high_value_acknowledged }),
    }),
  listOrders: () => apiFetch<{ orders: OrderRecord[] }>('/api/orders'),
  cancelOrder: (orderId: string, reason = 'Cancelled by user') =>
    apiFetch<OrderRecord>(`/api/orders/${encodeURIComponent(orderId)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  listSessions: () => apiFetch<{ sessions: ChatSessionSummary[] }>('/api/chat/sessions'),
  getSession: (id: string) =>
    apiFetch<{ session: ChatSessionSummary; messages: ChatMessage[] }>(
      `/api/chat/sessions/${encodeURIComponent(id)}`,
    ),
};

export interface StreamCallbacks {
  onSession?: (sessionId: string) => void;
  onStatus?: (status: { phase: string; attempt: number; max_attempts: number; wait_seconds: number; message: string }) => void;
  onToolCall?: (call: { id: string; name: string; args: Record<string, unknown> }) => void;
  onToolResult?: (entry: ToolTraceEntry) => void;
  onDelta?: (text: string) => void;
  onCartUpdate?: (cart: CartView) => void;
  onPreviewUpdate?: (preview: OrderPreview) => void;
  onOrderUpdate?: (order: OrderRecord) => void;
  onDone?: (payload: { session_id: string; reply: string; tool_trace: ToolTraceEntry[]; latency_ms: number; model: string; provider: string }) => void;
  onError?: (err: { code: string; message: string }) => void;
}

export async function streamChat(
  message: string,
  sessionId: string | undefined,
  callbacks: StreamCallbacks,
  signal?: AbortSignal,
): Promise<void> {
  const token = getStoredToken();
  const res = await fetch('/api/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ message, ...(sessionId ? { session_id: sessionId } : {}) }),
    signal,
  });

  if (!res.ok) {
    const errText = await res.text();
    let msg = `Chat error (${res.status})`;
    let code = 'HTTP_ERROR';
    try {
      const j = JSON.parse(errText) as { error?: { code?: string; message?: string } };
      msg = j.error?.message ?? msg;
      code = j.error?.code ?? code;
    } catch {
      // ignore
    }
    callbacks.onError?.({ code, message: msg });
    return;
  }

  const reader = res.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let sepIdx: number;
    while ((sepIdx = buffer.indexOf('\n\n')) !== -1) {
      const rawEvent = buffer.slice(0, sepIdx);
      buffer = buffer.slice(sepIdx + 2);

      let eventName = 'message';
      let dataLine = '';
      for (const line of rawEvent.split('\n')) {
        if (line.startsWith('event:')) eventName = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLine += line.slice(5).trim();
      }
      if (!dataLine) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(dataLine);
      } catch {
        continue;
      }

      switch (eventName) {
        case 'session':
          callbacks.onSession?.((parsed as { session_id: string }).session_id);
          break;
        case 'status':
          callbacks.onStatus?.(
            parsed as {
              phase: string;
              attempt: number;
              max_attempts: number;
              wait_seconds: number;
              message: string;
            },
          );
          break;
        case 'tool_call':
          callbacks.onToolCall?.(parsed as { id: string; name: string; args: Record<string, unknown> });
          break;
        case 'tool_result':
          callbacks.onToolResult?.(parsed as ToolTraceEntry);
          break;
        case 'delta':
          callbacks.onDelta?.((parsed as { text: string }).text);
          break;
        case 'cart_update':
          callbacks.onCartUpdate?.(parsed as CartView);
          break;
        case 'preview_update':
          callbacks.onPreviewUpdate?.(parsed as OrderPreview);
          break;
        case 'order_update':
          callbacks.onOrderUpdate?.(parsed as OrderRecord);
          break;
        case 'done':
          callbacks.onDone?.(
            parsed as {
              session_id: string;
              reply: string;
              tool_trace: ToolTraceEntry[];
              latency_ms: number;
              model: string;
              provider: string;
            },
          );
          break;
        case 'error':
          callbacks.onError?.(parsed as { code: string; message: string });
          break;
      }
    }
  }
}

export function subscribeOrderStream(
  orderId: string,
  onUpdate: (order: OrderRecord) => void,
): () => void {
  const token = getStoredToken();
  const controller = new AbortController();

  (async () => {
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/stream`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        signal: controller.signal,
      });
      if (!res.ok || !res.body) return;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx: number;
        while ((idx = buffer.indexOf('\n\n')) !== -1) {
          const block = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          let ev = '';
          let data = '';
          for (const line of block.split('\n')) {
            if (line.startsWith('event:')) ev = line.slice(6).trim();
            else if (line.startsWith('data:')) data += line.slice(5).trim();
          }
          if (ev === 'order_update' && data) {
            try {
              onUpdate(JSON.parse(data) as OrderRecord);
            } catch {
              // ignore
            }
          }
        }
      }
    } catch {
      // stream closed or aborted
    }
  })();

  return () => controller.abort();
}
