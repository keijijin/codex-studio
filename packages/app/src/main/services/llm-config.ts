import {
  DEFAULT_LLAMACPP_BASE_URL,
  DEFAULT_LLAMACPP_CONTEXT_SIZE,
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_OLLAMA_CONTEXT_SIZE,
  DEFAULT_XAI_BASE_URL,
  isLocalLlmProvider,
  migrateModelId,
  normalizeRoutingSettings,
  type AppSettings,
  type LLMProviderId,
  type ModelCandidate,
  type RoutingSettings,
} from '@codex/shared'
import {
  decideRouting,
  getProviderForModel,
  providerDisplayName,
  type RoutingDecision,
} from '@codex/llm-adapters'
import {
  getCachedOllamaAvailability,
  markOllamaAvailability,
  probeOllamaAvailable,
} from './ollama-availability'
import {
  getCachedLlamacppAvailability,
  markLlamacppAvailability,
  probeLlamacppAvailable,
} from './llamacpp-availability'
import { modelCatalogService } from './model-catalog-service'

export interface LlmRuntimeConfig {
  provider: LLMProviderId
  apiKey: string
  baseUrl?: string
  model: string
  displayName: string
}

export function resolveProvider(settings: AppSettings): LLMProviderId {
  return settings.models.defaultProvider ?? getProviderForModel(settings.models.defaultChatModel)
}

export function getApiKeyForProvider(
  provider: LLMProviderId,
  models: AppSettings['models'],
): string | undefined {
  if (provider === 'ollama') {
    return 'ollama'
  }
  if (provider === 'llamacpp') {
    return 'llamacpp'
  }
  if (provider === 'anthropic') {
    return models.anthropicApiKey || process.env.ANTHROPIC_API_KEY
  }
  if (provider === 'xai') {
    return models.xaiApiKey || process.env.XAI_API_KEY
  }
  return models.openaiApiKey || process.env.OPENAI_API_KEY
}

export function getRoutingSettings(settings: AppSettings): RoutingSettings {
  return normalizeRoutingSettings(settings.routing)
}

export function getPrimaryCandidate(
  settings: AppSettings,
  mode: 'chat' | 'agent' = 'chat',
): ModelCandidate {
  const provider = resolveProvider(settings)
  const model = mode === 'agent'
    ? settings.models.defaultAgentModel || settings.models.defaultChatModel
    : settings.models.defaultChatModel
  return { provider, model: migrateModelId(model) }
}

export function runtimeFromCandidate(
  candidate: ModelCandidate,
  settings: AppSettings,
): LlmRuntimeConfig {
  const apiKey = getApiKeyForProvider(candidate.provider, settings.models)
  const baseUrl =
    candidate.provider === 'ollama'
      ? modelsOllamaBaseUrl(settings.models)
      : candidate.provider === 'llamacpp'
        ? modelsLlamacppBaseUrl(settings.models)
        : candidate.provider === 'xai'
          ? modelsXaiBaseUrl(settings.models)
          : undefined
  return {
    provider: candidate.provider,
    apiKey: apiKey ?? '',
    baseUrl,
    model: migrateModelId(candidate.model),
    displayName: providerDisplayName(candidate.provider),
  }
}

export function modelsOllamaBaseUrl(models: AppSettings['models']): string {
  return models.ollamaBaseUrl || process.env.OLLAMA_BASE_URL || DEFAULT_OLLAMA_BASE_URL
}

export function modelsLlamacppBaseUrl(models: AppSettings['models']): string {
  return (
    models.llamacppBaseUrl ||
    process.env.LLAMACPP_BASE_URL ||
    process.env.LLAMA_CPP_BASE_URL ||
    DEFAULT_LLAMACPP_BASE_URL
  )
}

export function modelsLlamacppContextSize(models: AppSettings['models']): number {
  const raw =
    models.llamacppContextSize ||
    Number(process.env.LLAMACPP_CONTEXT_SIZE) ||
    DEFAULT_LLAMACPP_CONTEXT_SIZE
  if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_LLAMACPP_CONTEXT_SIZE
  return Math.floor(raw)
}

export function modelsOllamaContextSize(models: AppSettings['models']): number {
  const raw =
    models.ollamaContextSize ||
    Number(process.env.OLLAMA_CONTEXT_SIZE) ||
    DEFAULT_OLLAMA_CONTEXT_SIZE
  if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_OLLAMA_CONTEXT_SIZE
  return Math.floor(raw)
}

/** Prompt-side token budget for local servers (prefill-bound). */
export function localPromptTokenCap(
  settings: AppSettings,
  provider: LLMProviderId,
  mode: 'chat' | 'agent' = 'chat',
): number {
  if (!isLocalLlmProvider(provider)) return 0
  const ctx =
    provider === 'llamacpp'
      ? modelsLlamacppContextSize(settings.models)
      : modelsOllamaContextSize(settings.models)
  // Keep history reserve in sync with the local output clamp.
  // Agent needs extra headroom for tool JSON schemas (not in history estimates).
  const maxOut = effectiveMaxOutputTokens(settings, provider, mode)
  const fill = mode === 'agent' ? 0.5 : 0.65
  const toolReserve = mode === 'agent' ? 4_096 : 512
  return Math.max(2_048, Math.floor(ctx * fill) - maxOut - toolReserve)
}

/**
 * Effective history budget for Ask/Agent.
 * Local providers (Ollama / llama.cpp) are always capped below the assumed
 * context window so huge Compact 閾値 values cannot dominate prefill latency.
 */
export function effectiveCompactTokenBudget(
  settings: AppSettings,
  provider: LLMProviderId,
  mode: 'chat' | 'agent' = 'chat',
): number {
  const configured = settings.agent.compactTokenThreshold
  const localCap = localPromptTokenCap(settings, provider, mode)

  if (!configured || configured <= 0) {
    // "Compact off" still must not send 100k-token histories to local models.
    return localCap
  }
  if (!localCap) return configured
  return Math.min(configured, localCap)
}

/** Cap completion tokens for local providers (long decode is very slow). */
export function effectiveMaxOutputTokens(
  settings: AppSettings,
  provider: LLMProviderId,
  mode: 'chat' | 'agent' = 'chat',
): number {
  const configured =
    mode === 'agent'
      ? settings.cost?.maxOutputTokensAgent ?? 8192
      : settings.cost?.maxOutputTokens ?? 4096
  if (!isLocalLlmProvider(provider)) return configured
  // AgentWorld / deepseek-reasoning often spends hundreds of tokens on
  // reasoning_content before the final answer — keep headroom above chat.
  return Math.min(configured, mode === 'agent' ? 4096 : 1024)
}

/** Local GPUs usually have one slot — avoid parallel subagents by default. */
export function effectiveMaxSubagents(
  settings: AppSettings,
  provider: LLMProviderId,
): number {
  const configured = settings.agent.maxSubagents ?? 3
  if (!isLocalLlmProvider(provider)) return configured
  return Math.min(configured, 1)
}

export function modelsXaiBaseUrl(models: AppSettings['models']): string {
  return models.xaiBaseUrl || process.env.XAI_BASE_URL || DEFAULT_XAI_BASE_URL
}

/**
 * Sync availability: cloud providers need keys; Ollama uses probe cache.
 * Unknown Ollama status is treated as unavailable so we don't prefer a dead local server.
 */
export function isCandidateAvailable(
  candidate: ModelCandidate,
  settings: AppSettings,
): boolean {
  if (candidate.provider === 'ollama') {
    const cached = getCachedOllamaAvailability(modelsOllamaBaseUrl(settings.models))
    return cached === true
  }
  if (candidate.provider === 'llamacpp') {
    const cached = getCachedLlamacppAvailability(modelsLlamacppBaseUrl(settings.models))
    return cached === true
  }
  return Boolean(getApiKeyForProvider(candidate.provider, settings.models))
}

export async function isCandidateAvailableAsync(
  candidate: ModelCandidate,
  settings: AppSettings,
): Promise<boolean> {
  if (candidate.provider === 'ollama') {
    return probeOllamaAvailable(modelsOllamaBaseUrl(settings.models))
  }
  if (candidate.provider === 'llamacpp') {
    return probeLlamacppAvailable(modelsLlamacppBaseUrl(settings.models))
  }
  return Boolean(getApiKeyForProvider(candidate.provider, settings.models))
}

export interface ResolveRoutingOptions {
  runMode: 'chat' | 'agent'
  prompt?: string
  isTeam?: boolean
  /** Override settings.routing.mode (e.g. CLI --routing). */
  modeOverride?: RoutingSettings['mode']
}

function decideWithAvailability(
  settings: AppSettings,
  options: ResolveRoutingOptions,
  isAvailable: (c: ModelCandidate) => boolean,
): RoutingDecision {
  const routing = getRoutingSettings(settings)
  const primary = getPrimaryCandidate(settings, options.runMode)
  return decideRouting({
    mode: options.modeOverride ?? routing.mode,
    primary,
    fallbackChain: routing.fallbackChain,
    profiles: routing.profiles,
    maxAttempts: routing.maxAttempts,
    isAvailable,
    prompt: options.prompt,
    runMode: options.runMode,
    isTeam: options.isTeam,
    catalog: modelCatalogService.getForRouting(settings),
  })
}

/** Sync routing using Ollama cache only (may skip Ollama until probed). */
export function resolveRoutingDecision(
  settings: AppSettings,
  options: ResolveRoutingOptions,
): RoutingDecision {
  return decideWithAvailability(settings, options, (c) => isCandidateAvailable(c, settings))
}

/** Probe Ollama when needed, then build the routing queue. */
export async function resolveRoutingDecisionAsync(
  settings: AppSettings,
  options: ResolveRoutingOptions,
): Promise<RoutingDecision> {
  const routing = getRoutingSettings(settings)
  const primary = getPrimaryCandidate(settings, options.runMode)
  const maybeNeedsOllama =
    primary.provider === 'ollama' ||
    routing.fallbackChain.some((c) => c.provider === 'ollama') ||
    routing.mode === 'auto'

  if (maybeNeedsOllama) {
    await probeOllamaAvailable(modelsOllamaBaseUrl(settings.models))
  }

  const maybeNeedsLlamacpp =
    primary.provider === 'llamacpp' ||
    routing.fallbackChain.some((c) => c.provider === 'llamacpp')

  if (maybeNeedsLlamacpp) {
    await probeLlamacppAvailable(modelsLlamacppBaseUrl(settings.models))
  }

  // Ensure catalog is reasonably fresh for Auto cost routing
  if ((options.modeOverride ?? routing.mode) === 'auto') {
    await modelCatalogService.refresh(settings).catch(() => undefined)
  }

  return decideWithAvailability(settings, options, (c) => isCandidateAvailable(c, settings))
}

export function getLlmRuntimeConfig(settings: AppSettings, mode: 'chat' | 'agent' = 'chat'): LlmRuntimeConfig {
  const decision = resolveRoutingDecision(settings, { runMode: mode })
  return runtimeFromCandidate(decision.selected, settings)
}

export function missingApiKeyMessage(provider: LLMProviderId): string {
  if (provider === 'ollama') {
    return 'Ollama に接続できません。Ollama が起動しているか、設定の Base URL を確認してください。'
  }
  if (provider === 'llamacpp') {
    return 'llama.cpp (llama-server) に接続できません。起動中か、設定の Base URL（既定 http://127.0.0.1:8080）を確認してください。'
  }
  return `${providerDisplayName(provider)} API キーが設定されていません。設定画面から登録してください。`
}

/** Map low-level SDK errors (e.g. "Connection error.") to actionable messages. */
export function formatLlmConnectionError(
  provider: LLMProviderId,
  error: unknown,
): string {
  const raw = error instanceof Error ? error.message : String(error ?? '')
  const message = raw.trim() || 'Unknown LLM error'
  const isConnection =
    /connection error/i.test(message) ||
    /fetch failed/i.test(message) ||
    /ECONNREFUSED/i.test(message) ||
    /ENOTFOUND/i.test(message) ||
    /certificate/i.test(message) ||
    /UNABLE_TO_VERIFY/i.test(message) ||
    /network/i.test(message) ||
    /接続できません/i.test(message) ||
    /への接続に失敗/i.test(message)

  if (!isConnection) return message

  if (provider === 'ollama') {
    return missingApiKeyMessage('ollama')
  }
  if (provider === 'llamacpp') {
    return missingApiKeyMessage('llamacpp')
  }

  return (
    `${providerDisplayName(provider)} への接続に失敗しました。` +
    `ネットワーク / プロキシ / TLS 証明書、および API キーを確認してください。` +
    ` (詳細: ${message})`
  )
}

/** After a live connection failure, avoid retrying that endpoint immediately. */
export function noteProviderConnectionFailure(
  provider: LLMProviderId,
  settings: AppSettings,
): void {
  if (provider === 'ollama') {
    markOllamaAvailability(modelsOllamaBaseUrl(settings.models), false)
  }
  if (provider === 'llamacpp') {
    markLlamacppAvailability(modelsLlamacppBaseUrl(settings.models), false)
  }
}
