import type Anthropic from '@anthropic-ai/sdk'
import type {
  AgentChatOptions,
  AgentMessage,
  AgentStreamChunk,
  ChatMessage,
  ChatOptions,
  LLMProvider,
  LlmUsage,
  StreamChunk,
  ToolCall,
} from './types'
import { flattenChatContent } from './types'
import { createAnthropicClient } from './create-clients'

const EPHEMERAL: Anthropic.CacheControlEphemeral = { type: 'ephemeral' }

function toAnthropicMessages(messages: AgentMessage[]): {
  system: string
  messages: Anthropic.MessageParam[]
} {
  const system = messages.find((m) => m.role === 'system')?.content ?? ''
  const chatMessages: Anthropic.MessageParam[] = []
  const pendingToolResults: { tool_use_id: string; content: string }[] = []

  const flushToolResults = () => {
    if (pendingToolResults.length === 0) return
    chatMessages.push({
      role: 'user',
      content: pendingToolResults.map((r) => ({
        type: 'tool_result' as const,
        tool_use_id: r.tool_use_id,
        content: r.content,
      })),
    })
    pendingToolResults.length = 0
  }

  for (const m of messages) {
    if (m.role === 'system') continue

    if (m.role === 'tool') {
      pendingToolResults.push({
        tool_use_id: m.tool_call_id ?? '',
        content: m.content,
      })
      continue
    }

    flushToolResults()

    if (m.role === 'assistant' && m.tool_calls?.length) {
      const content: Anthropic.ContentBlockParam[] = []
      if (m.content) {
        content.push({ type: 'text', text: m.content })
      }
      for (const tc of m.tool_calls) {
        content.push({
          type: 'tool_use',
          id: tc.id,
          name: tc.name,
          input: tc.arguments,
        })
      }
      chatMessages.push({ role: 'assistant', content })
      continue
    }

    chatMessages.push({
      role: m.role as 'user' | 'assistant',
      content: m.content,
    })
  }

  flushToolResults()

  return { system, messages: chatMessages }
}

/**
 * Split system into a stable cached prefix and an optional volatile suffix.
 * Anything after the breakpoint (language / skill) must not sit before tools+core.
 */
export function systemParamCached(
  stable: string,
  volatile = '',
  enableCache = true,
): string | Anthropic.TextBlockParam[] | undefined {
  const core = stable.trim()
  const extra = volatile.trim()
  if (!core && !extra) return undefined
  if (!enableCache) {
    return [core, extra].filter(Boolean).join('\n\n')
  }
  const blocks: Anthropic.TextBlockParam[] = []
  if (core) {
    blocks.push({
      type: 'text',
      text: core,
      cache_control: EPHEMERAL,
    })
  }
  if (extra) {
    blocks.push({ type: 'text', text: extra })
  }
  return blocks.length ? blocks : undefined
}

type CacheableBlock = Extract<
  Anthropic.ContentBlockParam,
  { type: 'text' | 'image' | 'tool_use' | 'tool_result' | 'document' }
>

function isCacheableBlock(block: Anthropic.ContentBlockParam): block is CacheableBlock {
  return (
    block.type === 'text' ||
    block.type === 'image' ||
    block.type === 'tool_use' ||
    block.type === 'tool_result' ||
    block.type === 'document'
  )
}

/** Mark the last content block so growing multi-turn / tool-loop prefixes can hit cache. */
export function withCacheOnLastMessage(
  messages: Anthropic.MessageParam[],
): Anthropic.MessageParam[] {
  if (messages.length === 0) return messages
  const out = messages.map((m) => ({ ...m }))
  const lastIdx = out.length - 1
  const last = out[lastIdx]!
  const blocks: Anthropic.ContentBlockParam[] =
    typeof last.content === 'string'
      ? [{ type: 'text', text: last.content }]
      : Array.isArray(last.content)
        ? last.content.map((b) => ({ ...b }))
        : []
  if (blocks.length === 0) return out
  // Prefer the last cacheable block (skip thinking / redacted_thinking).
  for (let i = blocks.length - 1; i >= 0; i--) {
    const block = blocks[i]!
    if (!isCacheableBlock(block)) continue
    blocks[i] = { ...block, cache_control: EPHEMERAL }
    out[lastIdx] = { role: last.role, content: blocks } as Anthropic.MessageParam
    return out
  }
  return out
}

/** Deterministic tool order + cache breakpoint on the last tool (tools render before system). */
export function toCachedAnthropicTools(
  tools: AgentChatOptions['tools'],
  enableCache: boolean,
): Anthropic.Tool[] {
  const sorted = [...tools].sort((a, b) => a.name.localeCompare(b.name))
  return sorted.map((t, i) => {
    const tool: Anthropic.Tool = {
      name: t.name,
      description: t.description,
      input_schema: t.parameters as Anthropic.Tool.InputSchema,
    }
    if (enableCache && i === sorted.length - 1) {
      tool.cache_control = EPHEMERAL
    }
    return tool
  })
}

function visionChatMessages(messages: ChatMessage[]): Anthropic.MessageParam[] {
  return messages
    .filter((m) => m.role !== 'system')
    .map((m) => {
      const role = m.role as 'user' | 'assistant'
      if (typeof m.content === 'string') {
        return { role, content: m.content }
      }
      const parts: Anthropic.ContentBlockParam[] = []
      for (const p of m.content) {
        if (p.type === 'text') {
          parts.push({ type: 'text', text: p.text })
          continue
        }
        const url = p.image_url.url
        const match = /^data:([^;]+);base64,(.+)$/.exec(url)
        if (match) {
          parts.push({
            type: 'image',
            source: {
              type: 'base64',
              media_type: match[1] as 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp',
              data: match[2]!,
            },
          })
        } else {
          parts.push({ type: 'text', text: '[image url omitted]' })
        }
      }
      return { role, content: parts }
    })
}

/** Prefer accumulating: input from message_start, output from message_delta. */
function applyAnthropicUsageEvent(
  usage: LlmUsage,
  event: Anthropic.MessageStreamEvent,
): LlmUsage {
  if (event.type === 'message_start') {
    const u = event.message.usage
    return {
      inputTokens: u.input_tokens ?? 0,
      outputTokens: u.output_tokens ?? 0,
      cachedInputTokens: u.cache_read_input_tokens ?? 0,
    }
  }
  if (event.type === 'message_delta' && event.usage) {
    return {
      inputTokens: usage.inputTokens,
      outputTokens: event.usage.output_tokens ?? usage.outputTokens,
      cachedInputTokens: usage.cachedInputTokens,
    }
  }
  return usage
}

/**
 * Optional volatile system suffix (language / skill). Prefer keeping the
 * cached prefix byte-stable across turns.
 */
export function splitSystemForCache(system: string): { stable: string; volatile: string } {
  const markers = ['\n\n## Language', '\n\n## Skill', '\n\n## Active skill']
  let cut = -1
  for (const m of markers) {
    const idx = system.indexOf(m)
    if (idx >= 0 && (cut < 0 || idx < cut)) cut = idx
  }
  if (cut < 0) return { stable: system, volatile: '' }
  return { stable: system.slice(0, cut).trimEnd(), volatile: system.slice(cut).trim() }
}

export class AnthropicProvider implements LLMProvider {
  id = 'anthropic' as const

  async *chat(messages: ChatMessage[], options: ChatOptions): AsyncGenerator<StreamChunk> {
    const client = createAnthropicClient({ apiKey: options.apiKey })
    const systemRaw = flattenChatContent(messages.find((m) => m.role === 'system')?.content ?? '')
    const { stable, volatile } = splitSystemForCache(systemRaw)
    const enableCache = options.enablePromptCache !== false
    let chatMessages = visionChatMessages(messages)
    if (enableCache) chatMessages = withCacheOnLastMessage(chatMessages)

    try {
      const stream = await client.messages.create(
        {
          model: options.model,
          max_tokens: options.maxTokens ?? 4096,
          system: systemParamCached(stable, volatile, enableCache),
          messages: chatMessages,
          stream: true,
        },
        { signal: options.signal },
      )

      let usage: LlmUsage = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 }
      for await (const event of stream) {
        usage = applyAnthropicUsageEvent(usage, event)
        if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
          yield { type: 'text', delta: event.delta.text }
        }
      }
      yield { type: 'done', usage }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown LLM error'
      yield { type: 'error', error: options.signal?.aborted ? 'Cancelled' : message }
    }
  }

  async *agentChat(
    messages: AgentMessage[],
    options: AgentChatOptions,
  ): AsyncGenerator<AgentStreamChunk> {
    const client = createAnthropicClient({ apiKey: options.apiKey })
    const { system, messages: rawMessages } = toAnthropicMessages(messages)
    const { stable, volatile } = splitSystemForCache(system)
    const enableCache = options.enablePromptCache !== false
    const chatMessages = enableCache ? withCacheOnLastMessage(rawMessages) : rawMessages
    const tools = toCachedAnthropicTools(options.tools, enableCache)

    try {
      const stream = await client.messages.create(
        {
          model: options.model,
          max_tokens: options.maxTokens ?? 8192,
          system: systemParamCached(stable, volatile, enableCache),
          messages: chatMessages,
          tools,
          stream: true,
        },
        { signal: options.signal },
      )

      const toolUses = new Map<number, { id: string; name: string; inputJson: string }>()
      let yieldedTools = false
      let usage: LlmUsage = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 }

      for await (const event of stream) {
        usage = applyAnthropicUsageEvent(usage, event)

        if (event.type === 'content_block_start' && event.content_block.type === 'tool_use') {
          toolUses.set(event.index, {
            id: event.content_block.id,
            name: event.content_block.name,
            inputJson: '',
          })
        }

        if (event.type === 'content_block_delta') {
          if (event.delta.type === 'text_delta') {
            yield { type: 'text', delta: event.delta.text }
          }
          if (event.delta.type === 'input_json_delta') {
            const current = toolUses.get(event.index)
            if (current) {
              current.inputJson += event.delta.partial_json
            }
          }
        }

        if (event.type === 'message_delta' && event.delta.stop_reason === 'tool_use') {
          const calls: ToolCall[] = [...toolUses.values()]
            .filter((t) => t.id && t.name)
            .map((t) => ({
              id: t.id,
              name: t.name,
              arguments: parseInputJson(t.inputJson),
            }))
          if (calls.length > 0) {
            yieldedTools = true
            yield { type: 'tool_calls', calls }
          }
        }
      }

      if (!yieldedTools && toolUses.size > 0) {
        const calls: ToolCall[] = [...toolUses.values()]
          .filter((t) => t.id && t.name)
          .map((t) => ({
            id: t.id,
            name: t.name,
            arguments: parseInputJson(t.inputJson),
          }))
        yield { type: 'tool_calls', calls }
      }

      yield { type: 'done', usage }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown LLM error'
      yield { type: 'error', error: options.signal?.aborted ? 'Cancelled' : message }
    }
  }
}

function parseInputJson(raw: string): Record<string, unknown> {
  try {
    return JSON.parse(raw || '{}') as Record<string, unknown>
  } catch {
    return {}
  }
}

export const anthropicProvider = new AnthropicProvider()
