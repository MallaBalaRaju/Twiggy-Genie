/**
 * Reproducible MCP Streamable HTTP smoke test against a local or deployed Twiggy Genie URL.
 * Usage: npm run smoke:mcp -- http://localhost:3000
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const baseUrl = (process.argv[2] ?? process.env.SMOKE_BASE_URL ?? 'http://localhost:3000').replace(
  /\/+$/,
  '',
);

const REQUIRED_TOOLS = [
  'search_restaurants',
  'get_menu',
  'add_to_cart',
  'view_cart',
  'preview_order',
  'place_order',
  'track_order',
  'cancel_order',
];

function parseTool(result: Awaited<ReturnType<Client['callTool']>>) {
  const content = result.content as Array<{ type: string; text?: string }>;
  return JSON.parse(content.find((c) => c.type === 'text')?.text ?? '{}');
}

async function main() {
  console.log(`[smoke] Target: ${baseUrl}`);

  const healthRes = await fetch(`${baseUrl}/api/health`);
  if (!healthRes.ok) throw new Error(`Health check failed: ${healthRes.status}`);
  console.log('[smoke] /api/health:', await healthRes.json());

  const tokRes = await fetch(`${baseUrl}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      diet: 'veg',
      allergens: ['peanut'],
      city: 'Bengaluru',
      budget: 1000,
    }),
  });
  if (!tokRes.ok) throw new Error(`Eval token failed: ${tokRes.status}`);
  const { token } = (await tokRes.json()) as { token: string };
  if (!token) throw new Error('Eval token missing in response');
  console.log('[smoke] POST /api/eval/token OK (token minted)');

  const client = new Client({ name: 'twiggy-smoke-client', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);

  try {
    const tools = await client.listTools();
    const names = tools.tools.map((t) => t.name);
    for (const req of REQUIRED_TOOLS) {
      if (!names.includes(req)) throw new Error(`Missing required MCP tool: ${req}`);
    }
    console.log(`[smoke] MCP tools/list OK (${names.length} tools: ${names.join(', ')})`);

    const search = await client.callTool({
      name: 'search_restaurants',
      arguments: { min_spice: 3, max_price: 260, max_eta_minutes: 30 },
    });
    if (search.isError) throw new Error(`search_restaurants failed: ${JSON.stringify(search)}`);
    console.log(`[smoke] search_restaurants OK (count=${parseTool(search).count})`);

    const menu = await client.callTool({ name: 'get_menu', arguments: { restaurant_id: 'R001' } });
    if (menu.isError) throw new Error(`get_menu R001 failed`);
    console.log(`[smoke] get_menu R001 OK (safe dishes=${parseTool(menu).dishes.length})`);

    const add = await client.callTool({
      name: 'add_to_cart',
      arguments: { dish_id: 'D0001', quantity: 1 },
    });
    if (add.isError) throw new Error(`add_to_cart D0001 failed`);

    const prev = await client.callTool({ name: 'preview_order', arguments: {} });
    if (prev.isError) throw new Error(`preview_order failed`);
    const confirmationId = parseTool(prev).confirmation_id as string;

    const placed = await client.callTool({
      name: 'place_order',
      arguments: { confirmation_id: confirmationId },
    });
    if (placed.isError) throw new Error(`place_order failed`);
    const orderId = parseTool(placed).order_id as string;
    console.log(`[smoke] preview_order → place_order OK (${orderId})`);

    const reuse = await client.callTool({
      name: 'place_order',
      arguments: { confirmation_id: confirmationId },
    });
    if (!reuse.isError) throw new Error('Reused confirmation_id MUST be rejected!');
    console.log('[smoke] Reused confirmation_id rejected OK');

    const tracked = await client.callTool({
      name: 'track_order',
      arguments: { order_id: orderId },
    });
    if (tracked.isError) throw new Error('track_order failed');

    const cancelled = await client.callTool({
      name: 'cancel_order',
      arguments: { order_id: orderId, reason: 'Smoke test cleanup' },
    });
    if (cancelled.isError) throw new Error('cancel_order failed');
    console.log('[smoke] track_order → cancel_order OK');
    console.log('[smoke] ALL CHECKS PASSED.');
  } finally {
    await client.close();
  }
}

main().catch((err) => {
  console.error('[smoke] FAILED:', err);
  process.exit(1);
});
