import type { ToolDefinition } from '@codex/tools'

/** Stable tool order improves automatic prompt-cache prefix matches. */
export function sortedOpenAiTools(tools: ToolDefinition[]) {
  return [...tools]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((t) => ({
      type: 'function' as const,
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      },
    }))
}

/**
 * OpenAI: optional prompt_cache_key for sticky routing (typed loosely for SDK lag).
 * xAI: x-grok-conv-id header for same-server cache affinity.
 */
export function openAiCompatibleCacheOpts(options: {
  promptCacheKey?: string
  enablePromptCache?: boolean
  provider: 'openai' | 'xai'
}): {
  body?: Record<string, string>
  headers?: Record<string, string>
} {
  if (options.enablePromptCache === false) return {}
  const key = options.promptCacheKey?.trim()
  if (!key) return {}
  if (options.provider === 'xai') {
    return { headers: { 'x-grok-conv-id': key } }
  }
  return { body: { prompt_cache_key: key } }
}
