import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { WorkerEnv } from './config';
import { buildConfigFromEnv } from './config';
import { getCurrency } from './currency';
import { routeRequest } from './router';

const app = new Hono<{ Bindings: WorkerEnv }>();

app.use('*', cors());

app.get('/health', (c) =>
  c.json({ status: 'ok', service: 'corvyn', version: '0.1.0', runtime: 'cloudflare-workers' })
);

app.get('/v1/models', (c) =>
  c.json({
    object: 'list',
    data: [
      { id: 'corvyn/auto', object: 'model', owned_by: 'corvyn' },
      { id: 'corvyn/free', object: 'model', owned_by: 'corvyn' },
      { id: 'corvyn/paid', object: 'model', owned_by: 'corvyn' },
      { id: 'openai/auto', object: 'model', owned_by: 'corvyn' },
      { id: 'openai/free', object: 'model', owned_by: 'corvyn' },
      { id: 'openai/paid', object: 'model', owned_by: 'corvyn' },
    ],
  })
);

app.post('/v1/chat/completions', async (c) => {
  try {
    const config = buildConfigFromEnv(c.env);
    const currency = await getCurrency(c.env.DB, config);
    const body = (await c.req.json()) as Record<string, unknown>;
    return routeRequest(c.env.DB, body, 'openai', config, currency);
  } catch (error) {
    return c.json({ error: { message: `Bad request: ${String(error)}`, type: 'invalid_request_error' } }, 400);
  }
});

app.post('/v1/messages', async (c) => {
  try {
    const config = buildConfigFromEnv(c.env);
    const currency = await getCurrency(c.env.DB, config);
    const body = (await c.req.json()) as Record<string, unknown>;
    return routeRequest(c.env.DB, body, 'anthropic', config, currency);
  } catch (error) {
    return c.json({ error: { message: `Bad request: ${String(error)}`, type: 'invalid_request_error' } }, 400);
  }
});

app.post('/v1/completions', async (c) => {
  try {
    const config = buildConfigFromEnv(c.env);
    const currency = await getCurrency(c.env.DB, config);
    const body = (await c.req.json()) as Record<string, unknown>;
    const prompt = (body.prompt as string) ?? '';
    const converted: Record<string, unknown> = { ...body, messages: [{ role: 'user', content: prompt }] };
    delete converted.prompt;
    return routeRequest(c.env.DB, converted, 'openai', config, currency);
  } catch (error) {
    return c.json({ error: { message: `Bad request: ${String(error)}`, type: 'invalid_request_error' } }, 400);
  }
});

app.notFound((c) =>
  c.json({ error: { message: 'Not found', type: 'not_found_error' } }, 404)
);

app.onError((error, c) => {
  console.error('Server error:', error);
  return c.json({ error: { message: 'Internal server error', type: 'server_error' } }, 500);
});

export default app;
