export interface Workspace {
  id: string
  rootPaths: string[]
  name: string
  openedAt: string
}

export interface FileNode {
  name: string
  path: string
  type: 'file' | 'directory'
  children?: FileNode[]
}

export interface Session {
  id: string
  workspaceId: string
  /** Absolute workspace root path — used to restore chats per folder */
  workspaceRoot?: string
  title: string
  mode: 'ask' | 'agent' | 'plan'
  modelId: string
  /** Sticky persona name for this session (Personas AI) */
  personaName?: string
  createdAt: string
  updatedAt: string
}

import type { ToolCallRecord } from './agent'
import type { TurnTrace } from './personas'

export interface Message {
  id: string
  sessionId: string
  role: 'user' | 'assistant' | 'system' | 'tool'
  content: string
  attachments?: Attachment[]
  toolCalls?: ToolCallRecord[]
  /** Turn-level metadata (persona / model / cost) */
  trace?: TurnTrace
  createdAt: string
}

export interface Attachment {
  type: 'file' | 'folder' | 'codebase' | 'selection' | 'image'
  path: string
  name: string
  content?: string
  /** MIME type for image attachments */
  mimeType?: string
}

export type LLMProviderId = 'openai' | 'anthropic' | 'ollama' | 'xai' | 'llamacpp'

export const DEFAULT_OLLAMA_BASE_URL = 'http://localhost:11434'
export const DEFAULT_LLAMACPP_BASE_URL = 'http://127.0.0.1:8080'
export const DEFAULT_LLAMACPP_MODEL = 'Qwen-AgentWorld-35B-A3B-UD-Q4_K_M.gguf'
/** Must match llama-server `-c` (scripts/llama-server.sh default). */
export const DEFAULT_LLAMACPP_CONTEXT_SIZE = 65_536
/**
 * Soft context budget for Ollama when the server does not expose `-c`.
 * Prefill dominates local latency — keep this modest unless the model is large-ctx.
 */
export const DEFAULT_OLLAMA_CONTEXT_SIZE = 16_384

export function isLocalLlmProvider(provider: LLMProviderId): boolean {
  return provider === 'ollama' || provider === 'llamacpp'
}
export const DEFAULT_XAI_BASE_URL = 'https://api.x.ai/v1'
export const DEFAULT_XAI_MODEL = 'grok-4.5'

export interface ModelInfo {
  id: string
  name: string
  provider: LLMProviderId
}

import type { AgentPermissions } from './permissions'
import { DEFAULT_AGENT_PERMISSIONS } from './permissions'
import { DEFAULT_ROUTING, type RoutingSettings } from './routing'
import {
  DEFAULT_KEYBINDINGS,
  DEFAULT_SEMANTIC_SEARCH,
  DEFAULT_TAB_COMPLETION,
  DEFAULT_LANGFUSE,
  type KeybindingMap,
  type McpServerConfig,
  type SemanticSearchSettings,
  type TabCompletionSettings,
  type LangfuseSettings,
} from './features'

export interface CostSettings {
  /** Append LLM usage lines to logs/usage.jsonl (default true) */
  logUsage: boolean
  /** Cap completion tokens per Chat turn (default 4096) */
  maxOutputTokens: number
  /** Cap completion tokens per Agent LLM call (default 8192) */
  maxOutputTokensAgent: number
  /** Soft daily spend cap in USD; 0 = unlimited (default 5) */
  dailyBudgetUsd: number
  /** Enable Anthropic/OpenAI-style prompt caching when supported (default true) */
  enablePromptCache: boolean
}

export const DEFAULT_COST_SETTINGS: CostSettings = {
  logUsage: true,
  maxOutputTokens: 4096,
  maxOutputTokensAgent: 8192,
  dailyBudgetUsd: 5,
  enablePromptCache: true,
}

export type VideoRenderMode = 'hybrid' | 'slides' | 'generative'

export interface VideoSettings {
  enabled: boolean
  mode: VideoRenderMode
  runwayApiKey?: string
  /** Runway model id (text-to-video), e.g. gen4.5 */
  runwayModel: string
  ttsProvider: 'openai' | 'none'
  ttsVoice: string
  maxShots: number
  maxGenerativeShots: number
  /** Relative to workspace root */
  outputDir: string
}

export const DEFAULT_VIDEO_SETTINGS: VideoSettings = {
  enabled: true,
  mode: 'hybrid',
  runwayModel: 'gen4.5',
  ttsProvider: 'openai',
  ttsVoice: 'alloy',
  maxShots: 12,
  maxGenerativeShots: 4,
  outputDir: 'videos',
}

export type PresentationThemeId = 'midnight' | 'paper' | 'forest' | 'coral'

export interface PresentationSettings {
  enabled: boolean
  themeId: PresentationThemeId
  maxSlides: number
  includeNotes: boolean
  /** Relative to workspace root */
  outputDir: string
}

export const DEFAULT_PRESENTATION_SETTINGS: PresentationSettings = {
  enabled: true,
  themeId: 'midnight',
  maxSlides: 16,
  includeNotes: true,
  outputDir: 'presentations',
}

export interface AppSettings {
  general: {
    theme: 'dark' | 'light' | 'system'
    language: 'ja' | 'en'
    /**
     * When false, dist/out/release 等を Explorer・索引・監視から除外。
     * When true (default), Explorer に浅い一覧で表示（深い走査・監視はしない）。
     */
    showBuildOutputs: boolean
  }
  models: {
    defaultProvider: LLMProviderId
    defaultChatModel: string
    defaultAgentModel: string
    openaiApiKey?: string
    anthropicApiKey?: string
    /** xAI (Grok) API key */
    xaiApiKey?: string
    ollamaBaseUrl?: string
    /**
     * Assumed Ollama context window for compact/prefill budgeting
     * (default 16384). Raise only if the model was started with a larger num_ctx.
     */
    ollamaContextSize?: number
    /** llama-server / llama.cpp OpenAI-compatible base (default http://127.0.0.1:8080) */
    llamacppBaseUrl?: string
    /**
     * llama-server `-c` context size. Used to cap auto-compact so we don't
     * send prompts larger than the server window (default 65536).
     */
    llamacppContextSize?: number
    /** Override xAI OpenAI-compatible base (default https://api.x.ai/v1) */
    xaiBaseUrl?: string
  }
  /** Multi-model routing (fixed | auto | fallback-only). Default: fixed. */
  routing: RoutingSettings
  agent: {
    maxIterations: number
    yoloMode: boolean
    permissions: AgentPermissions
    /** Auto-compact when estimated history tokens exceed this (0 = off) */
    compactTokenThreshold: number
    /** Append session notes to .codex/memory/MEMORY.md after Agent completes */
    autoMemory: boolean
    /** Max concurrent Task subagents (1–8) */
    maxSubagents: number
    /** Default persona name (without /persona) when invocation omits one */
    defaultPersona?: string
  }
  /** Cost controls and usage logging */
  cost: CostSettings
  /** Tutorial video generation (Runway + slides/TTS) */
  video: VideoSettings
  /** Presentation (PPTX) generation */
  presentation: PresentationSettings
  /** External MCP servers (stdio) */
  mcpServers: McpServerConfig[]
  /** Inline Tab completion */
  tabCompletion: TabCompletionSettings
  /** Embedding-based @codebase */
  semanticSearch: SemanticSearchSettings
  /** Customizable keybindings (Mod = Cmd on mac / Ctrl elsewhere) */
  keybindings: KeybindingMap
  /** Langfuse tracing (self-host localhost:3000 or Cloud) */
  langfuse: LangfuseSettings
}

export const DEFAULT_SETTINGS: AppSettings = {
  general: {
    theme: 'dark',
    language: 'ja',
    showBuildOutputs: true,
  },
  models: {
    defaultProvider: 'openai',
    defaultChatModel: 'gpt-5.4-mini',
    defaultAgentModel: 'gpt-5.4-mini',
    ollamaBaseUrl: DEFAULT_OLLAMA_BASE_URL,
    ollamaContextSize: DEFAULT_OLLAMA_CONTEXT_SIZE,
    llamacppBaseUrl: DEFAULT_LLAMACPP_BASE_URL,
    llamacppContextSize: DEFAULT_LLAMACPP_CONTEXT_SIZE,
  },
  routing: { ...DEFAULT_ROUTING, fallbackChain: [...DEFAULT_ROUTING.fallbackChain] },
  agent: {
    maxIterations: 50,
    yoloMode: false,
    permissions: { ...DEFAULT_AGENT_PERMISSIONS },
    compactTokenThreshold: 40_000,
    autoMemory: false,
    maxSubagents: 3,
  },
  cost: { ...DEFAULT_COST_SETTINGS },
  video: { ...DEFAULT_VIDEO_SETTINGS },
  presentation: { ...DEFAULT_PRESENTATION_SETTINGS },
  mcpServers: [],
  tabCompletion: { ...DEFAULT_TAB_COMPLETION },
  semanticSearch: { ...DEFAULT_SEMANTIC_SEARCH },
  keybindings: { ...DEFAULT_KEYBINDINGS },
  langfuse: { ...DEFAULT_LANGFUSE },
}

export type AgentEvent =
  | { type: 'text_delta'; content: string }
  | { type: 'tool_call_start'; tool: string; args: unknown }
  | { type: 'tool_call_result'; tool: string; result: unknown }
  | { type: 'done'; usage?: { totalTokens: number } }
  | { type: 'error'; message: string }

export interface IndexStatus {
  state: 'idle' | 'indexing' | 'ready' | 'error'
  totalFiles: number
  indexedFiles: number
  message?: string
}
