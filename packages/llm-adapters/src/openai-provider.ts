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
import type OpenAI from 'openai'
import { parseToolArguments } from './types'
import { toOpenAIMessages } from './openai-messages'
import { createOpenAIClient } from './create-clients'
import { usageFromOpenAIChunk } from './usage-utils'
import { openAiMaxOutputParams } from './openai-params'
import { openAiCompatibleCacheOpts, sortedOpenAiTools } from './openai-cache'

export class OpenAIProvider implements LLMProvider {
  id = 'openai' as const

  async *chat(messages: ChatMessage[], options: ChatOptions): AsyncGenerator<StreamChunk> {
    const client = createOpenAIClient({ apiKey: options.apiKey })
    const cache = openAiCompatibleCacheOpts({
      promptCacheKey: options.promptCacheKey,
      enablePromptCache: options.enablePromptCache,
      provider: 'openai',
    })

    try {
      const mapped: OpenAI.Chat.ChatCompletionMessageParam[] = messages.map((m) => {
        if (m.role === 'system') {
          return {
            role: 'system',
            content:
              typeof m.content === 'string'
                ? m.content
                : m.content.map((p) => (p.type === 'text' ? p.text : '')).join('\n'),
          }
        }
        if (m.role === 'assistant') {
          return {
            role: 'assistant',
            content:
              typeof m.content === 'string'
                ? m.content
                : m.content.map((p) => (p.type === 'text' ? p.text : '')).join('\n'),
          }
        }
        return {
          role: 'user',
          content: m.content,
        }
      })
      const stream = await client.chat.completions.create(
        {
          model: options.model,
          messages: mapped,
          stream: true,
          stream_options: { include_usage: true },
          ...openAiMaxOutputParams(options.maxTokens),
          ...(cache.body ?? {}),
        } as OpenAI.Chat.ChatCompletionCreateParamsStreaming,
        { signal: options.signal, headers: cache.headers },
      )

      let usage: LlmUsage | undefined
      for await (const chunk of stream) {
        const delta = chunk.choices[0]?.delta?.content
        if (delta) yield { type: 'text', delta }
        const chunkUsage = usageFromOpenAIChunk(chunk)
        if (chunkUsage) usage = chunkUsage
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
    const client = createOpenAIClient({ apiKey: options.apiKey })
    const cache = openAiCompatibleCacheOpts({
      promptCacheKey: options.promptCacheKey,
      enablePromptCache: options.enablePromptCache,
      provider: 'openai',
    })

    try {
      const stream = await client.chat.completions.create(
        {
          model: options.model,
          messages: toOpenAIMessages(messages),
          tools: sortedOpenAiTools(options.tools),
          tool_choice: 'auto',
          stream: true,
          stream_options: { include_usage: true },
          ...openAiMaxOutputParams(options.maxTokens),
          ...(cache.body ?? {}),
        } as OpenAI.Chat.ChatCompletionCreateParamsStreaming,
        { signal: options.signal, headers: cache.headers },
      )

      const pending: Record<number, { id: string; name: string; arguments: string }> = {}
      let yieldedTools = false
      let usage: LlmUsage | undefined

      for await (const chunk of stream) {
        const choice = chunk.choices[0]
        const delta = choice?.delta
        const chunkUsage = usageFromOpenAIChunk(chunk)
        if (chunkUsage) usage = chunkUsage

        if (delta?.content) {
          yield { type: 'text', delta: delta.content }
        }

        if (delta?.tool_calls) {
          for (const tc of delta.tool_calls) {
            const idx = tc.index ?? 0
            if (!pending[idx]) {
              pending[idx] = { id: '', name: '', arguments: '' }
            }
            if (tc.id) pending[idx].id = tc.id
            if (tc.function?.name) pending[idx].name = tc.function.name
            if (tc.function?.arguments) pending[idx].arguments += tc.function.arguments
          }
        }

        if (choice?.finish_reason === 'tool_calls') {
          const calls: ToolCall[] = Object.values(pending)
            .filter((p) => p.id && p.name)
            .map((p) => ({
              id: p.id,
              name: p.name,
              arguments: parseToolArguments(p.arguments),
            }))
          if (calls.length > 0) {
            yieldedTools = true
            yield { type: 'tool_calls', calls }
          }
        }
      }

      if (!yieldedTools && Object.keys(pending).length > 0) {
        const calls: ToolCall[] = Object.values(pending)
          .filter((p) => p.id && p.name)
          .map((p) => ({
            id: p.id,
            name: p.name,
            arguments: parseToolArguments(p.arguments),
          }))
        if (calls.length > 0) {
          yield { type: 'tool_calls', calls }
        }
      }

      yield { type: 'done', usage }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown LLM error'
      yield { type: 'error', error: options.signal?.aborted ? 'Cancelled' : message }
    }
  }
}

export const openaiProvider = new OpenAIProvider()
