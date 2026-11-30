import type { InterpretTier } from "./types.js";

/**
 * Hybrid Local + Opt-In Cloud LLM provider for `@psq/interpret` (M4).
 *
 * - Zero runtime npm dependencies (uses Node 24 global `fetch`).
 * - Supports both OpenAI Chat Completions (`/v1/chat/completions`, e.g. Ollama /
 *   llama.cpp / vLLM) and Anthropic Messages (`/v1/messages`, e.g. `foreman` gateway).
 * - Respects `PSQ_LOCAL_ONLY=1` unconditionally: cloud escalation is refused.
 */

export type ProviderProtocol = "openai" | "anthropic";

export interface EndpointConfig {
  url: string;
  model: string;
  protocol: ProviderProtocol;
  apiKey?: string;
  timeoutMs: number;
}

export interface InterpretProviderConfig {
  local: EndpointConfig | null;
  cloud: EndpointConfig | null;
  localOnly: boolean;
  maxItemsPerRun: number;
}

export interface LlmRequest {
  tier: "local" | "cloud";
  system: string;
  prompt: string;
  maxTokens?: number;
}

export interface LlmProvider {
  readonly tierConfigured: InterpretTier;
  readonly cloudAllowed: boolean;
  complete(req: LlmRequest): Promise<string>;
}

function parseProtocol(raw: string | undefined, url: string): ProviderProtocol {
  if (raw === "anthropic" || raw === "openai") return raw;
  return url.includes("/messages") ? "anthropic" : "openai";
}

export function resolveInterpretConfig(env: NodeJS.ProcessEnv = process.env): InterpretProviderConfig {
  const localOnly = env["PSQ_LOCAL_ONLY"] === "1" || env["PSQ_LOCAL_ONLY"] === "true";
  const allowCloud =
    !localOnly &&
    (env["PSQ_INTERPRET_ALLOW_CLOUD"] === "1" || env["PSQ_INTERPRET_ALLOW_CLOUD"] === "true");

  const localUrl = (env["PSQ_INTERPRET_URL"] ?? "").trim();
  const localModel = (env["PSQ_INTERPRET_MODEL"] ?? "qwen2.5-coder:7b").trim();
  const local: EndpointConfig | null = localUrl
    ? {
        url: localUrl,
        model: localModel,
        protocol: parseProtocol(env["PSQ_INTERPRET_PROTOCOL"], localUrl),
        apiKey: env["PSQ_INTERPRET_API_KEY"]?.trim() || undefined,
        timeoutMs: Number(env["PSQ_INTERPRET_TIMEOUT_MS"] ?? 25_000),
      }
    : null;

  const cloudUrl = (env["PSQ_INTERPRET_CLOUD_URL"] ?? "").trim();
  const cloudModel = (env["PSQ_INTERPRET_CLOUD_MODEL"] ?? "").trim();
  const cloud: EndpointConfig | null =
    allowCloud && cloudUrl && cloudModel
      ? {
          url: cloudUrl,
          model: cloudModel,
          protocol: parseProtocol(env["PSQ_INTERPRET_CLOUD_PROTOCOL"], cloudUrl),
          apiKey: env["PSQ_INTERPRET_CLOUD_API_KEY"]?.trim() || undefined,
          timeoutMs: Number(env["PSQ_INTERPRET_CLOUD_TIMEOUT_MS"] ?? 30_000),
        }
      : null;

  const maxItemsRaw = Number(env["PSQ_INTERPRET_MAX_ITEMS"] ?? 40);
  const maxItemsPerRun = Number.isFinite(maxItemsRaw) && maxItemsRaw > 0 ? Math.min(maxItemsRaw, 200) : 40;

  return { local, cloud, localOnly, maxItemsPerRun };
}

async function callEndpoint(
  endpoint: EndpointConfig,
  req: LlmRequest,
  fetchImpl: typeof fetch,
): Promise<string> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  let body: Record<string, unknown>;

  if (endpoint.protocol === "anthropic") {
    headers["anthropic-version"] = "2023-06-01";
    if (endpoint.apiKey) headers["x-api-key"] = endpoint.apiKey;
    body = {
      model: endpoint.model,
      max_tokens: req.maxTokens ?? 320,
      temperature: 0.2,
      system: req.system,
      messages: [{ role: "user", content: req.prompt }],
    };
  } else {
    if (endpoint.apiKey) headers["authorization"] = `Bearer ${endpoint.apiKey}`;
    body = {
      model: endpoint.model,
      max_tokens: req.maxTokens ?? 320,
      temperature: 0.2,
      messages: [
        { role: "system", content: req.system },
        { role: "user", content: req.prompt },
      ],
    };
  }

  const res = await fetchImpl(endpoint.url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(endpoint.timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`LLM HTTP ${res.status}`);
  }
  const json = (await res.json()) as Record<string, unknown>;

  if (endpoint.protocol === "anthropic") {
    const content = json["content"];
    if (Array.isArray(content)) {
      const text = content
        .map((block) => (typeof block === "object" && block && "text" in block ? String((block as { text: unknown }).text) : ""))
        .join("\n")
        .trim();
      if (text) return text;
    }
    throw new Error("Anthropic response contained no text block.");
  }

  const choices = json["choices"];
  if (Array.isArray(choices) && choices.length > 0) {
    const msg = (choices[0] as { message?: { content?: unknown } })?.message?.content;
    if (typeof msg === "string" && msg.trim() !== "") return msg.trim();
  }
  throw new Error("OpenAI-compatible response contained no message content.");
}

export function createHttpProvider(
  config: InterpretProviderConfig,
  fetchImpl: typeof fetch = fetch,
): LlmProvider {
  const tierConfigured: InterpretTier = config.local
    ? "local"
    : config.cloud && !config.localOnly
      ? "cloud"
      : "deterministic";
  const cloudAllowed = Boolean(config.cloud) && !config.localOnly;

  return {
    tierConfigured,
    cloudAllowed,
    async complete(req: LlmRequest): Promise<string> {
      const target =
        req.tier === "cloud" && cloudAllowed && config.cloud
          ? config.cloud
          : config.local ?? (cloudAllowed ? config.cloud : null);
      if (!target) {
        throw new Error("No LLM interpretation endpoint configured.");
      }
      return callEndpoint(target, req, fetchImpl);
    },
  };
}
