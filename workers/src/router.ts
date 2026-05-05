import type { Provider } from './providers';
import { calculateCost, calculateSavings, getRoutingOrderForTask, getAvailableProviders, getOpenRouterPaidProviders } from './providers';
import type { CorvynConfig } from './config';
import { hasQuota, hasRpmQuota, hasTpmQuota, incrementQuota, recordRequest, checkBudget } from './quota';
import { classifyTask } from './classifier';
import type { CurrencyInfo } from './currency';
import { formatCost } from './currency';

interface ParsedRequest {
  messages: unknown[];
  tools: unknown[] | undefined;
  temperature: number | undefined;
  maxTokens: number | undefined;
  stream: boolean;
  rawInput: string;
  modelHint: string;
  system: string | undefined;
}

function extractRawInput(messages: unknown[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (typeof msg !== 'object' || msg === null) continue;
    const m = msg as Record<string, unknown>;
    if (m.role !== 'user') continue;
    if (typeof m.content === 'string' && m.content.length > 0) return m.content.substring(0, 200);
    if (Array.isArray(m.content)) {
      for (const block of m.content) {
        if (typeof block === 'object' && block !== null && (block as Record<string, unknown>).type === 'text') {
          const text = (block as Record<string, unknown>).text;
          if (typeof text === 'string') return text.substring(0, 200);
        }
      }
    }
  }
  return '';
}

function parseOpenAIRequest(body: Record<string, unknown>): ParsedRequest {
  const messages = (body.messages ?? []) as unknown[];
  return {
    messages,
    tools: Array.isArray(body.tools) && body.tools.length > 0 ? (body.tools as unknown[]) : undefined,
    temperature: body.temperature as number | undefined,
    maxTokens: body.max_tokens as number | undefined,
    stream: (body.stream as boolean) ?? true,
    rawInput: extractRawInput(messages),
    modelHint: (body.model as string) ?? 'unknown',
    system: undefined,
  };
}

function parseAnthropicRequest(body: Record<string, unknown>): ParsedRequest {
  const rawMessages = (body.messages ?? []) as unknown[];
  const messages: unknown[] = [];
  let system: string | undefined;

  if (typeof body.system === 'string' && body.system.length > 0) {
    system = body.system;
    messages.push({ role: 'system', content: body.system });
  } else if (Array.isArray(body.system)) {
    const parts = (body.system as Array<Record<string, unknown>>)
      .filter((b) => typeof b.text === 'string')
      .map((b) => b.text as string);
    if (parts.length > 0) { system = parts.join('\n'); messages.push({ role: 'system', content: system }); }
  }

  for (const raw of rawMessages) {
    const msg = raw as Record<string, unknown>;
    const role = msg.role as string;
    if (role === 'assistant' && Array.isArray(msg.content)) {
      const textParts: string[] = [];
      const toolCalls: unknown[] = [];
      for (const block of msg.content as Array<Record<string, unknown>>) {
        if (block.type === 'text' && typeof block.text === 'string') textParts.push(block.text);
        else if (block.type === 'tool_use') {
          const rawInput = block.input ?? {};
          toolCalls.push({ id: block.id, type: 'function', function: { name: block.name, arguments: typeof rawInput === 'string' ? rawInput : JSON.stringify(rawInput) } });
        }
      }
      const converted: Record<string, unknown> = { role: 'assistant', content: textParts.join('') || null };
      if (toolCalls.length > 0) converted.tool_calls = toolCalls;
      messages.push(converted);
    } else if (role === 'user' && Array.isArray(msg.content)) {
      const hasToolResult = (msg.content as Array<Record<string, unknown>>).some((b) => b.type === 'tool_result');
      if (hasToolResult) {
        for (const block of msg.content as Array<Record<string, unknown>>) {
          if (block.type === 'tool_result') {
            messages.push({ role: 'tool', tool_call_id: block.tool_use_id, content: typeof block.content === 'string' ? block.content : JSON.stringify(block.content ?? '') });
          }
        }
      } else {
        messages.push(msg);
      }
    } else {
      messages.push(msg);
    }
  }

  const tools = Array.isArray(body.tools) && body.tools.length > 0
    ? (body.tools as Array<Record<string, unknown>>).map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } }))
    : undefined;

  return {
    messages, tools,
    temperature: body.temperature as number | undefined,
    maxTokens: body.max_tokens as number | undefined,
    stream: true,
    rawInput: extractRawInput(messages),
    modelHint: (body.model as string) ?? 'unknown',
    system,
  };
}

interface StreamCtx {
  db: D1Database;
  provider: Provider;
  taskCategory: string;
  currency: CurrencyInfo;
  startTime: number;
}

function createSSEProxy(upstream: ReadableStream<Uint8Array>, ctx: StreamCtx): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  let buf = '';
  let controllerRef!: ReadableStreamDefaultController<Uint8Array>;

  const stream = new ReadableStream<Uint8Array>({ start(c) { controllerRef = c; } });

  (async () => {
    const reader = upstream.getReader();
    let closed = false;
    const close = () => {
      if (closed) return; closed = true;
      try { controllerRef.enqueue(enc.encode('data: [DONE]\n\n')); } catch {}
      try { controllerRef.close(); } catch {}
    };

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const line of lines) {
          const t = line.trim();
          if (t === '' || t.startsWith(':') || !t.startsWith('data: ')) continue;
          const payload = t.slice(6).trim();
          if (payload === '[DONE]') { close(); return; }
          try {
            const chunk = JSON.parse(payload) as Record<string, unknown>;
            const choices = chunk.choices as Array<Record<string, unknown>> | undefined;
            if (choices) {
              for (const c of choices) {
                const d = c.delta as Record<string, unknown> | undefined;
                if (d) delete d.reasoning_details;
                delete c.native_finish_reason;
              }
            }
            delete chunk.provider;

            const u = chunk.usage as Record<string, unknown> | undefined;
            if (u && typeof u.prompt_tokens === 'number') {
              const tokIn = (u.prompt_tokens as number) ?? 0;
              const tokOut = (u.completion_tokens as number) ?? 0;
              const orCost = (u.cost as number) ?? 0;
              const costUsd = orCost > 0 ? orCost : calculateCost(ctx.provider.name, tokIn, tokOut);
              const savedUsd = calculateSavings(costUsd, tokIn, tokOut);
              const latency = Date.now() - ctx.startTime;
              const tierLabel = ctx.provider.tier === 'free' ? 'FREE'
                : ctx.provider.tier === 'local' ? 'LOCAL'
                : ctx.provider.tier === 'openrouter' ? (ctx.provider.modelId.endsWith(':free') ? 'FREE' : 'PAID')
                : 'PAID';
              console.log(`[CORVYN] ✓ ${ctx.provider.name}(${tierLabel}) ${ctx.provider.modelId} | ${tokIn}in/${tokOut}out | ${formatCost(costUsd, ctx.currency)} cost, ${formatCost(savedUsd, ctx.currency)} saved | ${(latency / 1000).toFixed(1)}s`);
              recordRequest(ctx.db, {
                timestamp: new Date().toISOString(),
                taskCategory: ctx.taskCategory,
                providerUsed: ctx.provider.name,
                modelUsed: ctx.provider.modelId,
                providerTier: ctx.provider.tier,
                tokensInput: tokIn, tokensOutput: tokOut,
                costUsd, costLocal: costUsd * ctx.currency.rate,
                savedUsd, currencyCode: ctx.currency.code,
                latencyMs: latency,
              }).catch(() => {});
            }

            if (!closed) controllerRef.enqueue(enc.encode(`data: ${JSON.stringify(chunk)}\n\n`));
          } catch {}
        }
      }
    } catch (err) {
      console.error(`[CORVYN] Stream error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      try { reader.releaseLock(); } catch {}
    }
    close();
  })();

  return stream;
}

function convertOpenAIToAnthropicStream(body: ReadableStream<Uint8Array>, modelId: string): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const msgId = `msg_corvyn_${Date.now()}`;
  let buf = '';
  let textBlockOpen = false;
  let blockIdx = 0;
  const activeToolBlocks = new Map<number, { anthropicIdx: number; id: string; name: string }>();

  return new ReadableStream({
    async start(controller) {
      controller.enqueue(enc.encode(`event: message_start\ndata: ${JSON.stringify({ type: 'message_start', message: { id: msgId, type: 'message', role: 'assistant', model: modelId, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 } } })}\n\n`));
      const reader = body.getReader();
      let stopReason = 'end_turn';
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const lines = buf.split('\n');
          buf = lines.pop() ?? '';
          for (const line of lines) {
            if (!line.startsWith('data: ')) continue;
            const data = line.slice(6).trim();
            if (data === '[DONE]') continue;
            try {
              const chunk = JSON.parse(data) as Record<string, unknown>;
              const choices = chunk.choices as Array<Record<string, unknown>> | undefined;
              if (!choices?.[0]) continue;
              const choice = choices[0];
              const delta = choice.delta as Record<string, unknown> | undefined;
              const finishReason = choice.finish_reason as string | null | undefined;

              if (delta) {
                if (typeof delta.content === 'string' && delta.content.length > 0) {
                  if (!textBlockOpen) {
                    textBlockOpen = true;
                    controller.enqueue(enc.encode(`event: content_block_start\ndata: ${JSON.stringify({ type: 'content_block_start', index: blockIdx, content_block: { type: 'text', text: '' } })}\n\n`));
                  }
                  controller.enqueue(enc.encode(`event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', index: blockIdx, delta: { type: 'text_delta', text: delta.content } })}\n\n`));
                }
                if (Array.isArray(delta.tool_calls)) {
                  for (const tc of delta.tool_calls as Array<Record<string, unknown>>) {
                    const tcIdx = (tc.index as number) ?? 0;
                    const fn = tc.function as Record<string, unknown> | undefined;
                    if (tc.id && fn?.name) {
                      if (textBlockOpen) {
                        controller.enqueue(enc.encode(`event: content_block_stop\ndata: ${JSON.stringify({ type: 'content_block_stop', index: blockIdx })}\n\n`));
                        blockIdx++; textBlockOpen = false;
                      }
                      const toolBlockIdx = blockIdx;
                      activeToolBlocks.set(tcIdx, { anthropicIdx: toolBlockIdx, id: tc.id as string, name: fn.name as string });
                      controller.enqueue(enc.encode(`event: content_block_start\ndata: ${JSON.stringify({ type: 'content_block_start', index: toolBlockIdx, content_block: { type: 'tool_use', id: tc.id, name: fn.name, input: {} } })}\n\n`));
                      blockIdx++;
                      if (typeof fn.arguments === 'string' && fn.arguments.length > 0) {
                        controller.enqueue(enc.encode(`event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', index: toolBlockIdx, delta: { type: 'input_json_delta', partial_json: fn.arguments } })}\n\n`));
                      }
                    } else if (fn && typeof fn.arguments === 'string' && fn.arguments.length > 0) {
                      const active = activeToolBlocks.get(tcIdx);
                      if (active) {
                        controller.enqueue(enc.encode(`event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', index: active.anthropicIdx, delta: { type: 'input_json_delta', partial_json: fn.arguments } })}\n\n`));
                      }
                    }
                  }
                }
              }
              if (finishReason === 'tool_calls') stopReason = 'tool_use';
              else if (finishReason === 'stop') stopReason = 'end_turn';
            } catch {}
          }
        }
      } finally { reader.releaseLock(); }

      if (textBlockOpen) controller.enqueue(enc.encode(`event: content_block_stop\ndata: ${JSON.stringify({ type: 'content_block_stop', index: blockIdx })}\n\n`));
      for (const [, tb] of activeToolBlocks) controller.enqueue(enc.encode(`event: content_block_stop\ndata: ${JSON.stringify({ type: 'content_block_stop', index: tb.anthropicIdx })}\n\n`));
      controller.enqueue(enc.encode(`event: message_delta\ndata: ${JSON.stringify({ type: 'message_delta', delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 0 } })}\n\n`));
      controller.enqueue(enc.encode(`event: message_stop\ndata: ${JSON.stringify({ type: 'message_stop' })}\n\n`));
      controller.close();
    },
  });
}

async function tryProvider(provider: Provider, parsed: ParsedRequest, format: 'openai' | 'anthropic', ctx: StreamCtx): Promise<Response> {
  const url = `${provider.baseUrl}/chat/completions`;
  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...(provider.headers ?? {}) };
  if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;

  const isKimiModel = provider.modelId.startsWith('kimi-');
  const cleanedMessages = (parsed.messages as Array<Record<string, unknown>>).map((msg) => {
    if (typeof msg !== 'object' || msg === null) return msg;
    if (isKimiModel) { const { reasoning: _r, ...rest } = msg; return rest; }
    const { reasoning_content: _rc, reasoning: _r, ...rest } = msg;
    return rest;
  });

  const tools = parsed.tools
    ? isKimiModel
      ? (parsed.tools as Array<Record<string, unknown>>).map((tool) => {
          const fn = tool.function as Record<string, unknown> | undefined;
          return fn && tool.type === 'function' ? { ...tool, function: { ...fn, strict: false } } : tool;
        })
      : parsed.tools
    : undefined;

  const bodyPayload: Record<string, unknown> = { model: provider.modelId, messages: cleanedMessages, stream: true };
  if (tools) bodyPayload.tools = tools;
  if (parsed.temperature !== undefined) bodyPayload.temperature = parsed.temperature;
  if (parsed.maxTokens !== undefined) bodyPayload.max_tokens = parsed.maxTokens;

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 30_000);
  let upstream: Response;
  try {
    upstream = await fetch(url, { method: 'POST', headers, body: JSON.stringify(bodyPayload), signal: ac.signal });
  } finally {
    clearTimeout(timer);
  }

  if (!upstream.ok) {
    const errText = await upstream.text().catch(() => '');
    console.error(`[CORVYN] ✗ ${provider.name} (${provider.modelId}) HTTP ${upstream.status}: ${errText}`);
    throw new Error(`${provider.name} ${upstream.status}: ${errText}`);
  }
  if (!upstream.body) throw new Error(`${provider.name}: no body`);

  const responseStream = format === 'openai'
    ? createSSEProxy(upstream.body, ctx)
    : convertOpenAIToAnthropicStream(upstream.body, provider.modelId);

  return new Response(responseStream, {
    headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' },
  });
}

type RoutingMode = 'auto' | 'free' | 'paid';

function detectMode(hint: string): RoutingMode {
  const h = hint.toLowerCase().replace('corvyn/', '').replace('openai/', '');
  if (h === 'free' || h === 'free-only') return 'free';
  if (h === 'paid' || h === 'paid-only') return 'paid';
  return 'auto';
}

function logErr(p: Provider, e: unknown): void {
  const msg = e instanceof Error ? e.message : String(e);
  console.error(`[CORVYN] ✗ ${p.name} (${p.modelId}): ${msg}${msg.includes('429') || msg.toLowerCase().includes('rate') ? ' [rate-limited]' : ''}`);
}

function err503(config: CorvynConfig): Response {
  const names = getAvailableProviders(config).map((p) => p.name).join(', ') || 'none';
  return new Response(
    JSON.stringify({ error: { message: `All providers exhausted. Configured: ${names}`, type: 'service_unavailable' } }),
    { status: 503, headers: { 'Content-Type': 'application/json' } },
  );
}

export async function routeRequest(
  db: D1Database,
  body: Record<string, unknown>,
  format: 'openai' | 'anthropic',
  config: CorvynConfig,
  currency: CurrencyInfo,
): Promise<Response> {
  const parsed = format === 'openai' ? parseOpenAIRequest(body) : parseAnthropicRequest(body);
  const mode = detectMode(parsed.modelHint);
  const task = classifyTask(parsed.rawInput);
  const t0 = Date.now();
  const tried = new Set<string>();

  console.log(`[CORVYN] Mode: ${mode} | Task: ${task} | "${parsed.rawInput.substring(0, 50)}"`);

  const budget = await checkBudget(db, config.budget.daily, config.budget.weekly, config.budget.monthly);

  if (budget.blocked && mode === 'paid') {
    const reason = budget.dailyExceeded ? 'daily' : budget.weeklyExceeded ? 'weekly' : 'monthly';
    return new Response(
      JSON.stringify({ error: { message: `Budget exceeded: ${reason} limit. Use corvyn/free or wait for reset.`, type: 'budget_exceeded' } }),
      { status: 429, headers: { 'Content-Type': 'application/json' } },
    );
  }

  const ctx = (p: Provider): StreamCtx => ({ db, provider: p, taskCategory: task, currency, startTime: t0 });

  if (mode === 'paid') {
    const allProviders = getRoutingOrderForTask(task, config);
    const isFree = (p: Provider) => p.tier === 'free' || (p.tier === 'openrouter' && p.modelId.endsWith(':free'));
    const paid = allProviders.filter((p) => !isFree(p));
    const extra = [
      ...getOpenRouterPaidProviders(config, task),
      ...getAvailableProviders(config).filter((p) => p.tier === 'paid'),
    ];
    for (const p of extra) {
      if (!paid.some((x) => `${x.name}:${x.modelId}` === `${p.name}:${p.modelId}`)) paid.push(p);
    }
    for (const p of paid) {
      tried.add(`${p.name}:${p.modelId}`);
      try { return await tryProvider(p, parsed, format, ctx(p)); } catch (e) { logErr(p, e); }
    }
    return err503(config);
  }

  const providers = getRoutingOrderForTask(task, config);
  for (const p of providers) {
    if (p.tier === 'free') {
      try { if (!(await hasQuota(db, p))) { console.log(`[CORVYN] ⊘ ${p.name} — quota`); continue; } } catch { continue; }
      if (p.rpm !== undefined && !(await hasRpmQuota(db, p, p.rpm))) { console.log(`[CORVYN] ⊘ ${p.name} — RPM`); continue; }
      if (p.tpm !== undefined && !(await hasTpmQuota(db, p, p.tpm))) { console.log(`[CORVYN] ⊘ ${p.name} — TPM`); continue; }
    }
    tried.add(`${p.name}:${p.modelId}`);
    try {
      const res = await tryProvider(p, parsed, format, ctx(p));
      await incrementQuota(db, p);
      return res;
    } catch (e) { logErr(p, e); }
  }

  if (mode === 'free') {
    return new Response(
      JSON.stringify({ error: { message: 'All free providers exhausted.', type: 'service_unavailable' } }),
      { status: 503, headers: { 'Content-Type': 'application/json' } },
    );
  }

  if (!budget.blocked) {
    const paidFallbacks = [
      ...getOpenRouterPaidProviders(config, task).filter((p) => !tried.has(`${p.name}:${p.modelId}`)),
      ...getAvailableProviders(config).filter((p) => p.tier === 'paid' && !tried.has(`${p.name}:${p.modelId}`)),
    ];
    for (const p of paidFallbacks) {
      tried.add(`${p.name}:${p.modelId}`);
      try { return await tryProvider(p, parsed, format, ctx(p)); } catch (e) { logErr(p, e); }
    }
  }

  return err503(config);
}
