import { describe, expect, it } from 'vitest'
import {
  splitSystemForCache,
  systemParamCached,
  toCachedAnthropicTools,
  withCacheOnLastMessage,
} from '@codex/llm-adapters'

describe('Anthropic prompt cache helpers', () => {
  it('keeps language / skill out of the cached system prefix', () => {
    const system = [
      'You are Codex Studio.',
      '',
      '## Active Persona: Reviewer',
      'Be strict.',
      '',
      '## Skill: /explain',
      'Explain clearly.',
      '',
      '## Language (必須)',
      'Reply in Japanese.',
    ].join('\n')

    const { stable, volatile } = splitSystemForCache(system)
    expect(stable).toContain('Active Persona')
    expect(stable).not.toContain('## Skill')
    expect(stable).not.toContain('## Language')
    expect(volatile).toContain('## Skill')
    expect(volatile).toContain('## Language')

    const param = systemParamCached(stable, volatile, true)
    expect(Array.isArray(param)).toBe(true)
    const blocks = param as Array<{ type: string; text: string; cache_control?: { type: string } }>
    expect(blocks[0]?.cache_control).toEqual({ type: 'ephemeral' })
    expect(blocks[0]?.text).toBe(stable)
    expect(blocks[1]?.cache_control).toBeUndefined()
    expect(blocks[1]?.text).toBe(volatile)
  })

  it('sorts tools and marks only the last with cache_control', () => {
    const tools = toCachedAnthropicTools(
      [
        {
          name: 'Write',
          description: 'w',
          parameters: { type: 'object', properties: {} },
        },
        {
          name: 'Read',
          description: 'r',
          parameters: { type: 'object', properties: {} },
        },
      ],
      true,
    )
    expect(tools.map((t) => t.name)).toEqual(['Read', 'Write'])
    expect(tools[0]?.cache_control).toBeUndefined()
    expect(tools[1]?.cache_control).toEqual({ type: 'ephemeral' })
  })

  it('marks the last message content block for multi-turn cache growth', () => {
    const marked = withCacheOnLastMessage([
      { role: 'user', content: 'hello' },
      { role: 'assistant', content: 'hi' },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: '1', content: 'ok' },
          { type: 'text', text: 'continue' },
        ],
      },
    ])
    const last = marked[2]!
    expect(Array.isArray(last.content)).toBe(true)
    const blocks = last.content as Array<{ type: string; cache_control?: { type: string } }>
    expect(blocks[0]?.cache_control).toBeUndefined()
    expect(blocks[1]?.cache_control).toEqual({ type: 'ephemeral' })
  })
})
