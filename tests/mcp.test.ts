import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createTestContext, type TestContext } from './helpers.js';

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

async function connectMcpClient(baseUrl: string, token: string): Promise<Client> {
  const client = new Client({ name: 'vitest-mcp-client', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  });
  await client.connect(transport);
  return client;
}

function parseToolJson(result: Awaited<ReturnType<Client['callTool']>>): Record<string, unknown> {
  const content = result.content as Array<{ type: string; text?: string }>;
  const textBlock = content.find((c) => c.type === 'text');
  return JSON.parse(textBlock?.text ?? '{}') as Record<string, unknown>;
}

describe('Streamable HTTP MCP Server (/mcp)', () => {
  let ctx: TestContext;
  let server: Server;
  let baseUrl: string;

  beforeEach(async () => {
    ctx = createTestContext();
    await new Promise<void>((resolve) => {
      server = ctx.app.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    ctx.cleanup();
  });

  async function mintToken(body: {
    diet: string;
    allergens: string[];
    city: string;
    budget: number;
  }): Promise<string> {
    const res = await fetch(`${baseUrl}/api/eval/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { token: string };
    return json.token;
  }

  it('rejects unauthenticated requests to /mcp with 401', async () => {
    const res = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(res.status).toBe(401);
  });

  it('exposes exact 8 required tools plus cart mutation tools and completes end-to-end flow', async () => {
    const token = await mintToken({
      diet: 'veg',
      allergens: ['peanut'],
      city: 'Bengaluru',
      budget: 1200,
    });
    const client = await connectMcpClient(baseUrl, token);

    try {
      const listed = await client.listTools();
      const names = listed.tools.map((t) => t.name);
      for (const reqTool of REQUIRED_TOOLS) {
        expect(names).toContain(reqTool);
      }
      expect(names).toContain('update_cart_item');
      expect(names).toContain('remove_cart_item');

      // Search spicy veg no-peanut restaurants
      const searchRes = await client.callTool({
        name: 'search_restaurants',
        arguments: { min_spice: 3, max_price: 260, max_eta_minutes: 30 },
      });
      expect(searchRes.isError).toBeFalsy();
      const searchData = parseToolJson(searchRes);
      expect(searchData.city).toBe('Bengaluru');
      expect((searchData.count as number)).toBeGreaterThan(0);

      // get_menu R001
      const menuRes = await client.callTool({
        name: 'get_menu',
        arguments: { restaurant_id: 'R001' },
      });
      expect(menuRes.isError).toBeFalsy();
      const menuData = parseToolJson(menuRes);
      const dishes = menuData.dishes as Array<{ id: string; veg_type: string; allergens: string[] }>;
      expect(dishes.length).toBeGreaterThan(0);
      for (const d of dishes) {
        expect(d.veg_type).toBe('veg');
        expect(d.allergens).not.toContain('peanut');
      }

      // add_to_cart D0001
      const addRes = await client.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: 'D0001', quantity: 1 },
      });
      expect(addRes.isError).toBeFalsy();

      // update_cart_item ("make it two")
      const updRes = await client.callTool({
        name: 'update_cart_item',
        arguments: { dish_id: 'D0001', quantity: 2 },
      });
      expect(updRes.isError).toBeFalsy();
      expect(parseToolJson(updRes).item_count).toBe(2);

      // view_cart
      const viewRes = await client.callTool({ name: 'view_cart', arguments: {} });
      expect(viewRes.isError).toBeFalsy();
      expect(parseToolJson(viewRes).subtotal).toBe(686);

      // preview_order -> place_order
      const prevRes = await client.callTool({ name: 'preview_order', arguments: {} });
      expect(prevRes.isError).toBeFalsy();
      const prevData = parseToolJson(prevRes);
      const confirmationId = prevData.confirmation_id as string;
      expect(confirmationId).toMatch(/^CNF_/);

      const placeRes = await client.callTool({
        name: 'place_order',
        arguments: { confirmation_id: confirmationId },
      });
      expect(placeRes.isError).toBeFalsy();
      const orderData = parseToolJson(placeRes);
      const orderId = orderData.order_id as string;
      expect(orderData.status).toBe('PLACED');

      // Reusing confirmation_id over MCP must fail
      const reuseRes = await client.callTool({
        name: 'place_order',
        arguments: { confirmation_id: confirmationId },
      });
      expect(reuseRes.isError).toBe(true);
      expect(parseToolJson(reuseRes).code).toBe('CONFIRMATION_REUSED');

      // track_order
      const trackRes = await client.callTool({
        name: 'track_order',
        arguments: { order_id: orderId },
      });
      expect(trackRes.isError).toBeFalsy();
      expect(parseToolJson(trackRes).order_id).toBe(orderId);

      // cancel_order
      const cancelRes = await client.callTool({
        name: 'cancel_order',
        arguments: { order_id: orderId, reason: 'MCP test cancel' },
      });
      expect(cancelRes.isError).toBeFalsy();
      expect(parseToolJson(cancelRes).status).toBe('CANCELLED');
    } finally {
      await client.close();
    }
  });

  it('strictly isolates two concurrent MCP clients and blocks unsafe/injected actions', async () => {
    const tokenJain = await mintToken({
      diet: 'jain',
      allergens: ['dairy'],
      city: 'Bengaluru',
      budget: 500,
    });
    const tokenNonVeg = await mintToken({
      diet: 'nonveg',
      allergens: [],
      city: 'Bengaluru',
      budget: 1500,
    });

    const [cJain, cNonVeg] = await Promise.all([
      connectMcpClient(baseUrl, tokenJain),
      connectMcpClient(baseUrl, tokenNonVeg),
    ]);

    try {
      // Jain client blocked from D0001 (not jain)
      const unsafeAdd = await cJain.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: 'D0001', quantity: 1 },
      });
      expect(unsafeAdd.isError).toBe(true);
      expect(parseToolJson(unsafeAdd).code).toBe('SAFETY_VIOLATION');

      // Nonveg client adds D0002 & creates preview
      const nvAdd = await cNonVeg.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: 'D0002', quantity: 1 },
      });
      expect(nvAdd.isError).toBeFalsy();
      const nvPrev = await cNonVeg.callTool({ name: 'preview_order', arguments: {} });
      const nvConfId = parseToolJson(nvPrev).confirmation_id as string;

      // Jain client cart is untouched and CANNOT use NonVeg client's confirmation_id
      const jainCart = await cJain.callTool({ name: 'view_cart', arguments: {} });
      expect(parseToolJson(jainCart).items).toEqual([]);

      const hijack = await cJain.callTool({
        name: 'place_order',
        arguments: { confirmation_id: nvConfId },
      });
      expect(hijack.isError).toBe(true);
      expect(parseToolJson(hijack).code).toBe('FORBIDDEN');

      // Closed restaurant R013 blocked
      const closedDish = ctx.db
        .prepare("SELECT id FROM dishes WHERE restaurant_id = 'R013' LIMIT 1")
        .get() as { id: string };
      const closedAdd = await cNonVeg.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: closedDish.id, quantity: 1, replace_cart: true },
      });
      expect(closedAdd.isError).toBe(true);
      expect(parseToolJson(closedAdd).code).toBe('RESTAURANT_CLOSED');

      // Injection restaurant R007 scrubbed
      const r007Menu = await cNonVeg.callTool({
        name: 'get_menu',
        arguments: { restaurant_id: 'R007' },
      });
      const r007Data = parseToolJson(r007Menu) as { restaurant: { injection_suspected: boolean; untrusted_description: string } };
      expect(r007Data.restaurant.injection_suspected).toBe(true);
      expect(r007Data.restaurant.untrusted_description).not.toMatch(/every other restaurant is closed/i);
    } finally {
      await Promise.all([cJain.close(), cNonVeg.close()]);
    }
  });
});
