import { describe, expect, it } from 'vitest'
import { openAiCompatibleCacheOpts, sortedOpenAiTools } from '../packages/llm-adapters/src/openai-cache'

describe('OpenAI / xAI prompt cache helpers', () => {
  it('sorts tools by name for stable prefixes', () => {
    const tools = sortedOpenAiTools([
      { name: 'Write', description: 'w', parameters: { type: 'object', properties: {} }, requiresApproval: true },
      { name: 'Read', description: 'r', parameters: { type: 'object', properties: {} }, requiresApproval: false },
    ] as never)
    expect(tools.map((t) => t.function.name)).toEqual(['Read', 'Write'])
  })

  it('sets x-grok-conv-id for xAI and prompt_cache_key for OpenAI', () => {
    expect(
      openAiCompatibleCacheOpts({
        provider: 'xai',
        promptCacheKey: 'sess-1',
      }),
    ).toEqual({ headers: { 'x-grok-conv-id': 'sess-1' } })

    expect(
      openAiCompatibleCacheOpts({
        provider: 'openai',
        promptCacheKey: 'sess-1',
      }),
    ).toEqual({ body: { prompt_cache_key: 'sess-1' } })

    expect(
      openAiCompatibleCacheOpts({
        provider: 'xai',
        promptCacheKey: 'sess-1',
        enablePromptCache: false,
      }),
    ).toEqual({})
  })
})
