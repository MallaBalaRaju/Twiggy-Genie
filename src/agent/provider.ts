import { GoogleGenAI, type Content, type Part } from '@google/genai';
import OpenAI from 'openai';
import { AppError } from '../domain/errors.js';
import type { ToolDefinition } from './tools.js';
import {
  estimateTokensFromChars,
  executeWithRateLimitRetry,
  sharedLlmRateLimiter,
  type LlmRateLimiter,
} from './rateLimiter.js';

export type ProviderName = 'gemini' | 'groq' | 'openrouter';

export interface LlmToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface LlmMessage {
  role: 'user' | 'assistant' | 'tool';
  text?: string;
  toolCalls?: LlmToolCall[];
  toolCallId?: string;
  toolName?: string;
  toolResult?: Record<string, unknown>;
}

export interface LlmTurnResult {
  text: string;
  toolCalls: LlmToolCall[];
  usage: {
    inputTokens: number;
    outputTokens: number;
  };
  provider: ProviderName;
  model: string;
}

export interface LlmRetryWaitEvent {
  attempt: number;
  maxAttempts: number;
  waitMs: number;
  reason: 'rate_limit' | 'tpm_window' | 'queue_pace';
  message: string;
}

export interface LlmGenerateParams {
  systemPrompt: string;
  messages: LlmMessage[];
  tools: ToolDefinition[];
  maxOutputTokens?: number;
  onTextDelta?: (chunk: string) => void;
  onRetryWait?: (info: LlmRetryWaitEvent) => void;
}

export interface LlmProvider {
  readonly name: ProviderName;
  readonly model: string;
  generate(params: LlmGenerateParams): Promise<LlmTurnResult>;
}

export function getMaxOutputTokens(override?: number): number {
  if (override !== undefined && Number.isFinite(override) && override > 0) return Math.floor(override);
  const raw = Number(process.env.LLM_MAX_OUTPUT_TOKENS);
  return Number.isFinite(raw) && raw >= 64 && raw <= 4096 ? Math.floor(raw) : 700;
}

function estimatePayloadTokens(params: LlmGenerateParams, maxOutputTokens: number): number {
  const chars =
    params.systemPrompt.length +
    JSON.stringify(params.tools).length +
    JSON.stringify(params.messages).length;
  // Estimate prompt tokens + realistic completion reserve (capped at half maxOutputTokens for TPM pacing)
  return estimateTokensFromChars(chars) + Math.min(maxOutputTokens, 350);
}

class GeminiProvider implements LlmProvider {
  public readonly name: ProviderName = 'gemini';
  public readonly model: string;
  private readonly ai: GoogleGenAI;
  private readonly limiter: LlmRateLimiter;

  constructor(apiKey: string, model: string, limiter: LlmRateLimiter = sharedLlmRateLimiter) {
    this.ai = new GoogleGenAI({ apiKey });
    this.model = model;
    this.limiter = limiter;
  }

  async generate(params: LlmGenerateParams): Promise<LlmTurnResult> {
    const maxOutputTokens = getMaxOutputTokens(params.maxOutputTokens);
    const estimatedTokens = estimatePayloadTokens(params, maxOutputTokens);

    return executeWithRateLimitRetry(
      async () => {
        const contents: Content[] = [];
        for (const msg of params.messages) {
          if (msg.role === 'user') {
            contents.push({ role: 'user', parts: [{ text: msg.text ?? '' }] });
          } else if (msg.role === 'assistant') {
            const parts: Part[] = [];
            if (msg.text) parts.push({ text: msg.text });
            for (const tc of msg.toolCalls ?? []) {
              parts.push({ functionCall: { name: tc.name, args: tc.args, id: tc.id } });
            }
            contents.push({ role: 'model', parts });
          } else if (msg.role === 'tool') {
            contents.push({
              role: 'user',
              parts: [
                {
                  functionResponse: {
                    name: msg.toolName ?? 'unknown',
                    id: msg.toolCallId,
                    response: msg.toolResult ?? {},
                  },
                },
              ],
            });
          }
        }

        const functionDeclarations = params.tools.map((t) => ({
          name: t.name,
          description: t.description,
          parametersJsonSchema: t.parameters,
        }));

        const stream = await this.ai.models.generateContentStream({
          model: this.model,
          contents,
          config: {
            systemInstruction: params.systemPrompt,
            temperature: 0.2,
            maxOutputTokens,
            tools: [{ functionDeclarations }],
          },
        });

        let fullText = '';
        const toolCalls: LlmToolCall[] = [];
        let inputTokens = 0;
        let outputTokens = 0;
        let callCounter = 0;

        for await (const chunk of stream) {
          if (chunk.text) {
            fullText += chunk.text;
            params.onTextDelta?.(chunk.text);
          }
          if (chunk.functionCalls && chunk.functionCalls.length > 0) {
            for (const fc of chunk.functionCalls) {
              callCounter += 1;
              toolCalls.push({
                id: fc.id ?? `call_${Date.now()}_${callCounter}`,
                name: fc.name ?? '',
                args: (fc.args as Record<string, unknown> | undefined) ?? {},
              });
            }
          }
          if (chunk.usageMetadata) {
            inputTokens = Math.max(inputTokens, chunk.usageMetadata.promptTokenCount ?? 0);
            outputTokens = Math.max(outputTokens, chunk.usageMetadata.candidatesTokenCount ?? 0);
          }
        }

        this.limiter.recordActualTokens(estimatedTokens, inputTokens + outputTokens);
        return {
          text: fullText,
          toolCalls,
          usage: { inputTokens, outputTokens },
          provider: this.name,
          model: this.model,
        };
      },
      {
        limiter: this.limiter,
        estimatedTokens,
        onRetryWait: params.onRetryWait,
      },
    );
  }
}

class OpenAiCompatibleProvider implements LlmProvider {
  public readonly name: ProviderName;
  public readonly model: string;
  private readonly client: OpenAI;
  private readonly limiter: LlmRateLimiter;

  constructor(
    name: ProviderName,
    apiKey: string,
    model: string,
    baseURL: string,
    limiter: LlmRateLimiter = sharedLlmRateLimiter,
  ) {
    this.name = name;
    this.model = model;
    this.limiter = limiter;
    this.client = new OpenAI({
      apiKey,
      baseURL,
      // Disable SDK's blind internal retry so our shared rate limiter & Retry-After queue own all retries
      maxRetries: 0,
      defaultHeaders:
        name === 'openrouter'
          ? {
              'HTTP-Referer': process.env.PUBLIC_BASE_URL ?? 'http://localhost:3000',
              'X-Title': 'Twiggy Genie',
            }
          : undefined,
    });
  }

  async generate(params: LlmGenerateParams): Promise<LlmTurnResult> {
    const maxOutputTokens = getMaxOutputTokens(params.maxOutputTokens);
    const estimatedTokens = estimatePayloadTokens(params, maxOutputTokens);

    return executeWithRateLimitRetry(
      async () => {
        const oaiMessages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
          { role: 'system', content: params.systemPrompt },
        ];

        for (const msg of params.messages) {
          if (msg.role === 'user') {
            oaiMessages.push({ role: 'user', content: msg.text ?? '' });
          } else if (msg.role === 'assistant') {
            oaiMessages.push({
              role: 'assistant',
              content: msg.text || null,
              ...(msg.toolCalls && msg.toolCalls.length > 0
                ? {
                    tool_calls: msg.toolCalls.map((tc) => ({
                      id: tc.id,
                      type: 'function' as const,
                      function: {
                        name: tc.name,
                        arguments: JSON.stringify(tc.args ?? {}),
                      },
                    })),
                  }
                : {}),
            });
          } else if (msg.role === 'tool') {
            oaiMessages.push({
              role: 'tool',
              tool_call_id: msg.toolCallId ?? 'unknown',
              content: JSON.stringify(msg.toolResult ?? {}),
            });
          }
        }

        const oaiTools: OpenAI.Chat.Completions.ChatCompletionTool[] = params.tools.map((t) => ({
          type: 'function',
          function: {
            name: t.name,
            description: t.description,
            parameters: t.parameters,
          },
        }));

        const stream = await this.client.chat.completions.create({
          model: this.model,
          messages: oaiMessages,
          tools: oaiTools,
          tool_choice: 'auto',
          temperature: 0.2,
          max_tokens: maxOutputTokens,
          stream: true,
          stream_options: { include_usage: true },
        });

        let fullText = '';
        const tcMap = new Map<number, { id: string; name: string; argsBuf: string }>();
        let inputTokens = 0;
        let outputTokens = 0;

        for await (const chunk of stream) {
          const choice = chunk.choices?.[0];
          if (choice?.delta?.content) {
            fullText += choice.delta.content;
            params.onTextDelta?.(choice.delta.content);
          }
          if (choice?.delta?.tool_calls) {
            for (const tc of choice.delta.tool_calls) {
              const entry = tcMap.get(tc.index) ?? {
                id: tc.id ?? `call_${Date.now()}_${tc.index}`,
                name: '',
                argsBuf: '',
              };
              if (tc.id) entry.id = tc.id;
              if (tc.function?.name) entry.name += tc.function.name;
              if (tc.function?.arguments) entry.argsBuf += tc.function.arguments;
              tcMap.set(tc.index, entry);
            }
          }
          if (chunk.usage) {
            inputTokens = chunk.usage.prompt_tokens ?? inputTokens;
            outputTokens = chunk.usage.completion_tokens ?? outputTokens;
          }
        }

        const toolCalls: LlmToolCall[] = [...tcMap.values()].map((e) => {
          let args: Record<string, unknown> = {};
          try {
            args = e.argsBuf.trim() ? (JSON.parse(e.argsBuf) as Record<string, unknown>) : {};
          } catch {
            args = {};
          }
          return { id: e.id, name: e.name, args };
        });

        this.limiter.recordActualTokens(estimatedTokens, inputTokens + outputTokens);
        return {
          text: fullText,
          toolCalls,
          usage: { inputTokens, outputTokens },
          provider: this.name,
          model: this.model,
        };
      },
      {
        limiter: this.limiter,
        estimatedTokens,
        onRetryWait: params.onRetryWait,
      },
    );
  }
}

export function getConfiguredProviderStatus(): {
  configured: boolean;
  provider: ProviderName | null;
  model: string | null;
} {
  const preferred = process.env.LLM_PROVIDER?.trim().toLowerCase() as ProviderName | undefined;
  const hasGemini = Boolean(process.env.GEMINI_API_KEY?.trim());
  const hasGroq = Boolean(process.env.GROQ_API_KEY?.trim());
  const hasOpenRouter = Boolean(process.env.OPENROUTER_API_KEY?.trim());

  if (preferred === 'gemini' && hasGemini) {
    return { configured: true, provider: 'gemini', model: process.env.LLM_MODEL || 'gemini-2.5-flash' };
  }
  if (preferred === 'groq' && hasGroq) {
    return {
      configured: true,
      provider: 'groq',
      model: process.env.GROQ_MODEL || process.env.LLM_MODEL || 'openai/gpt-oss-120b',
    };
  }
  if (preferred === 'openrouter' && hasOpenRouter) {
    return {
      configured: true,
      provider: 'openrouter',
      model: process.env.OPENROUTER_MODEL || process.env.LLM_MODEL || 'openai/gpt-4o-mini',
    };
  }

  if (hasGemini) {
    return { configured: true, provider: 'gemini', model: process.env.LLM_MODEL || 'gemini-2.5-flash' };
  }
  if (hasGroq) {
    return { configured: true, provider: 'groq', model: process.env.GROQ_MODEL || 'openai/gpt-oss-120b' };
  }
  if (hasOpenRouter) {
    return { configured: true, provider: 'openrouter', model: process.env.OPENROUTER_MODEL || 'openai/gpt-4o-mini' };
  }
  return { configured: false, provider: null, model: null };
}

export function createLlmProvider(): LlmProvider {
  const status = getConfiguredProviderStatus();
  if (!status.configured || !status.provider || !status.model) {
    throw new AppError(
      'LLM_NOT_CONFIGURED',
      'No LLM API key is configured on the server. Set GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY in .env to enable Genie chat.',
      503,
    );
  }
  switch (status.provider) {
    case 'gemini':
      return new GeminiProvider(process.env.GEMINI_API_KEY!.trim(), status.model);
    case 'groq':
      return new OpenAiCompatibleProvider(
        'groq',
        process.env.GROQ_API_KEY!.trim(),
        status.model,
        'https://api.groq.com/openai/v1',
      );
    case 'openrouter':
      return new OpenAiCompatibleProvider(
        'openrouter',
        process.env.OPENROUTER_API_KEY!.trim(),
        status.model,
        'https://openrouter.ai/api/v1',
      );
  }
}
