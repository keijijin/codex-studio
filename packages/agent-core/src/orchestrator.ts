import type { LLMProvider, AgentMessage, ToolCall, LlmUsage } from '@codex/llm-adapters'
import { addUsage, emptyUsage } from '@codex/llm-adapters'
import type { AgentPermissions, ApprovalRequest } from '@codex/shared'
import { DEFAULT_AGENT_PERMISSIONS, isToolEnabled, permissionForTool } from '@codex/shared'
import type { ToolRegistry, ToolResult, WorkspaceFs } from '@codex/tools'
import type { ToolContext } from '@codex/tools'
import { createWorkspaceFs, secretReadDecision } from '@codex/tools'
import { estimateMessagesTokens, trimAgentHistory } from './context-builder'
import { loadProjectContext } from './project-context'
import { loadRules } from './rules-loader'
import { loadMemory } from './memory'
import { detectReplyLanguage, formatLanguageInstruction } from './language'

export interface AgentRunContext {
  workspaceRoot: string
  sessionId: string
  modelId: string
  apiKey: string
  baseUrl?: string
  maxIterations: number
  enabledTools: string[]
  yoloMode: boolean
  permissions?: AgentPermissions
  /** Auto-compact when estimated history tokens exceed this (0 = use default budget only) */
  compactTokenThreshold?: number
  /** Cap completion tokens per LLM call */
  maxTokens?: number
  /** Anthropic/OpenAI prompt cache when supported */
  enablePromptCache?: boolean
  signal: AbortSignal
  resolvePath: (path: string) => string
  getRelativePath: (absolutePath: string) => string
  /** Preferred over creating from workspaceRoot alone (supports multi-root). */
  fs?: WorkspaceFs
  /**
   * Secret-path Read policy (S3 / U-1).
   * Trusted: `ask`. Untrusted: `deny`. Always-deny paths ignore YOLO.
   */
  secretReadPolicy?: ToolContext['secretReadPolicy']
  /** Skip gitignored / build-output paths in Glob etc. */
  isIgnoredPath?: (relativePath: string) => boolean
  onFileChanged?: (absolutePath: string) => void
  /** Workspace may have changed without a specific path (e.g. Shell). */
  onWorkspaceChanged?: () => void
  requestApproval?: (request: ApprovalRequest) => Promise<boolean>
  /** Prebuilt rules + project context + memory prompt. */
  rulesPrompt?: string
  /** Extra system instructions from an invoked Skill */
  skillPrompt?: string
  /** Extra system instructions from an active Persona */
  personaPrompt?: string
  /** Plan mode: read-only tools, produce an actionable plan (no edits) */
  planMode?: boolean
  /** Nested subagent depth (0 = top-level parent) */
  subagentDepth?: number
  /** Wired for Task tool */
  runSubagent?: (params: {
    prompt: string
    description?: string
  }) => Promise<ToolResult>
  /** Wired for Team tool (Phase D local teams) */
  runTeam?: (params: {
    teamId: string
    prompt: string
  }) => Promise<ToolResult>
  /** Env for Shell / hooks (workspace agent.env + terminal sync). */
  getShellEnv?: () => NodeJS.ProcessEnv
  /** Keys/settings for GenerateVideo. */
  getVideoConfig?: ToolContext['getVideoConfig']
  /** Keys/settings for GeneratePresentation. */
  getPresentationConfig?: ToolContext['getPresentationConfig']
  /** Optional Langfuse / observability hooks (parent agent turn). */
  observability?: {
    onLlmStart: (info: {
      iteration: number
      model: string
      messageCount: number
    }) => {
      end: (info: {
        outputText: string
        toolCalls?: unknown
        usage?: LlmUsage
        error?: string
      }) => void
    }
    onToolStart: (info: {
      toolCallId: string
      tool: string
      args: unknown
    }) => {
      end: (info: { output: string; success: boolean }) => void
    }
  }
}

export type AgentOrchestratorEvent =
  | { type: 'text_delta'; content: string }
  | { type: 'tool_call_start'; toolCallId: string; tool: string; args: unknown }
  | { type: 'tool_call_result'; toolCallId: string; tool: string; result: string; success: boolean; filePath?: string }
  | { type: 'approval_required'; request: ApprovalRequest }
  | {
      type: 'done'
      usage?: { inputTokens: number; outputTokens: number; cachedInputTokens: number }
    }
  | { type: 'error'; message: string }

const buildSystemPrompt = (
  workspaceRoot: string,
  rules: string,
  skillPrompt?: string,
  languageBlock = '',
  isSubagent = false,
  personaPrompt?: string,
  planMode = false,
) => {
  const personaBlock = personaPrompt ? `\n\n${personaPrompt}` : ''
  const skillBlock = skillPrompt ? `\n\n${skillPrompt}` : ''
  if (isSubagent) {
    return `You are a read-only Codex Studio subagent.

Workspace root: ${workspaceRoot}

You may only use Read, Grep, and Glob. Do not attempt to modify files or run shell commands.
Return a concise factual report for the parent agent.
Use markdown for formatting.${rules}${personaBlock}${skillBlock}${languageBlock}`
  }

  if (planMode) {
    return `You are Codex Studio in Plan mode.

Workspace root: ${workspaceRoot}

You may use Read, Grep, Glob, and GitStatus only. Do not modify files, run Shell, or call write tools.
Investigate enough to produce a concrete implementation plan the user can approve.
Structure the final answer as:
1. Goal
2. Findings (key files / constraints)
3. Step-by-step plan (ordered, actionable)
4. Risks / open questions

Use markdown. After the user approves, they will switch to Agent mode to execute.${rules}${personaBlock}${skillBlock}${languageBlock}`
  }

  return `You are Codex Studio, an AI coding assistant with access to tools for reading, searching, and modifying the codebase.

Workspace root: ${workspaceRoot}

Tools available:
- Read, Grep, Glob, GitStatus — inspect and search the codebase / git working tree
- Write, StrReplace, Delete — modify files (subject to permission policy)
- Shell — run commands (subject to permission policy). Login profiles (~/.bash_profile, ~/.zshrc, PowerShell $PROFILE, etc.) are sourced automatically — do not prepend source ~/.bash_profile yourself.
- Task — spawn a read-only subagent for a focused investigation (parallel Tasks allowed)
- Team — run a local multi-role team from .codex/teams/ (shared BOARD.md)
- WebSearch — search the public web for external docs / errors
- MemoryAppend — append durable project notes to .codex/memory/MEMORY.md
- GenerateVideo — Markdown / 手順書から解説動画を生成（slides+TTS / Runway / hybrid）。出力は videos/<slug>/<slug>.mp4
- GeneratePresentation — Markdown からプレゼン資料（PPTX + Mermaid 図）を生成。出力は presentations/<slug>/<slug>.pptx

For code questions, use Read/Grep/Glob first. For independent research threads, spawn Task subagents then synthesize.
For multi-perspective reviews, prefer Team when a matching team exists.
For department-style decisions (sales / marketing / legal / engineering → CEO → execute), prefer Team \`virtual-company\` or /virtual-company.
To make changes, use Write or StrReplace.
When the user asks for a tutorial / explainer video from docs or Markdown, use GenerateVideo (or the /video-tutorial skill).
When the user asks for slides / presentation / PPTX / deck from docs or Markdown, use GeneratePresentation (or the /presentation skill).
Use workspace-relative paths (e.g. README.md, packages/app/src/main/index.ts).
Use markdown for formatting.${rules}${personaBlock}${skillBlock}${languageBlock}`
}

function resolvePermission(
  toolName: string,
  yoloMode: boolean,
  permissions: AgentPermissions,
): 'allow' | 'ask' | 'deny' {
  if (yoloMode) return 'allow'
  return permissionForTool(toolName, permissions)
}

function isReadTool(name: string): boolean {
  return name === 'Read' || name.toLowerCase() === 'read'
}

/** Secret paths can force ask/deny even when category `read` is allow / YOLO. */
function resolveToolPermission(
  toolName: string,
  call: ToolCall,
  ctx: AgentRunContext,
  baseToolCtx: Omit<ToolContext, 'executeMode'>,
  permissions: AgentPermissions,
): 'allow' | 'ask' | 'deny' {
  if (isReadTool(toolName)) {
    const pathArg = String(call.arguments?.path ?? '')
    if (pathArg) {
      try {
        const resolved = baseToolCtx.fs.resolve(pathArg)
        const rel = baseToolCtx.getRelativePath(resolved)
        const secret = secretReadDecision(rel, ctx.secretReadPolicy ?? 'ask')
        if (secret === 'deny') return 'deny'
        if (secret === 'ask' && !ctx.yoloMode) return 'ask'
      } catch {
        // Path resolution errors are handled by the tool itself.
      }
    }
  }
  return resolvePermission(toolName, ctx.yoloMode, permissions)
}

function isTaskTool(name: string): boolean {
  return name === 'Task' || name.toLowerCase() === 'task'
}

export class AgentOrchestrator {
  constructor(
    private llm: LLMProvider,
    private registry: ToolRegistry,
  ) {}

  async *run(
    history: AgentMessage[],
    ctx: AgentRunContext,
  ): AsyncGenerator<AgentOrchestratorEvent> {
    const permissions = ctx.permissions ?? DEFAULT_AGENT_PERMISSIONS
    const depth = ctx.subagentDepth ?? 0
    let rules = ctx.rulesPrompt
    if (rules === undefined) {
      const [rulesText, projectCtx, memory] = await Promise.all([
        loadRules(ctx.workspaceRoot),
        loadProjectContext(ctx.workspaceRoot),
        loadMemory(ctx.workspaceRoot),
      ])
      rules = `${rulesText}${projectCtx}${memory}`
    }

    const lastUserText = [...history].reverse().find((m) => m.role === 'user')?.content ?? ''
    const languageBlock = formatLanguageInstruction(detectReplyLanguage(lastUserText))

    let messages: AgentMessage[] = [
      {
        role: 'system',
        content: buildSystemPrompt(
          ctx.workspaceRoot,
          rules,
          ctx.skillPrompt,
          languageBlock,
          depth > 0,
          ctx.personaPrompt,
          Boolean(ctx.planMode),
        ),
      },
      ...history,
    ]

    const tools = this.registry.list(ctx.enabledTools)
    const fs = ctx.fs ?? createWorkspaceFs(ctx.workspaceRoot)
    const baseToolCtx: Omit<ToolContext, 'executeMode'> = {
      workspaceRoot: ctx.workspaceRoot,
      sessionId: ctx.sessionId,
      signal: ctx.signal,
      fs,
      resolvePath: ctx.resolvePath,
      getRelativePath: ctx.getRelativePath,
      isIgnoredPath: ctx.isIgnoredPath,
      onFileChanged: ctx.onFileChanged,
      onWorkspaceChanged: ctx.onWorkspaceChanged,
      subagentDepth: depth,
      runSubagent: ctx.runSubagent,
      runTeam: ctx.runTeam,
      getShellEnv: ctx.getShellEnv,
      getVideoConfig: ctx.getVideoConfig,
      getPresentationConfig: ctx.getPresentationConfig,
      secretReadPolicy: ctx.secretReadPolicy ?? 'ask',
    }

    const budget =
      ctx.compactTokenThreshold && ctx.compactTokenThreshold > 0
        ? ctx.compactTokenThreshold
        : undefined

    let totalUsage: LlmUsage = emptyUsage()

    for (let i = 0; i < ctx.maxIterations; i++) {
      if (ctx.signal.aborted) {
        yield { type: 'error', message: 'Cancelled' }
        return
      }

      if (budget && estimateMessagesTokens(messages) > budget) {
        messages = trimAgentHistory(messages, budget)
      } else {
        messages = trimAgentHistory(messages)
      }

      let assistantText = ''
      let pendingToolCalls: ToolCall[] = []
      let iterationUsage: LlmUsage | undefined
      const llmObs = ctx.observability?.onLlmStart({
        iteration: i,
        model: ctx.modelId,
        messageCount: messages.length,
      })

      try {
        for await (const chunk of this.llm.agentChat(messages, {
          model: ctx.modelId,
          apiKey: ctx.apiKey,
          baseUrl: ctx.baseUrl,
          tools,
          signal: ctx.signal,
          maxTokens: ctx.maxTokens,
          enablePromptCache: ctx.enablePromptCache,
          promptCacheKey: ctx.sessionId,
        })) {
          if (chunk.type === 'text') {
            assistantText += chunk.delta
            yield { type: 'text_delta', content: chunk.delta }
          } else if (chunk.type === 'tool_calls') {
            pendingToolCalls = chunk.calls
          } else if (chunk.type === 'done') {
            iterationUsage = chunk.usage
            totalUsage = addUsage(totalUsage, chunk.usage)
          } else if (chunk.type === 'error') {
            llmObs?.end({
              outputText: assistantText,
              toolCalls: pendingToolCalls,
              usage: iterationUsage,
              error: chunk.error,
            })
            yield { type: 'error', message: chunk.error }
            return
          }
        }
        llmObs?.end({
          outputText: assistantText,
          toolCalls: pendingToolCalls,
          usage: iterationUsage,
        })
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        llmObs?.end({
          outputText: assistantText,
          toolCalls: pendingToolCalls,
          usage: iterationUsage,
          error: message,
        })
        yield { type: 'error', message }
        return
      }

      if (pendingToolCalls.length === 0) {
        yield { type: 'done', usage: totalUsage }
        return
      }

      messages.push({
        role: 'assistant',
        content: assistantText,
        tool_calls: pendingToolCalls,
      })

      const resultsById = new Map<string, { result: ToolResult; tool: string }>()

      const taskCalls = pendingToolCalls.filter((c) => isTaskTool(c.name))
      const otherCalls = pendingToolCalls.filter((c) => !isTaskTool(c.name))

      // Parallel Task subagents (start events first, then await all)
      for (const call of taskCalls) {
        yield {
          type: 'tool_call_start',
          toolCallId: call.id,
          tool: call.name,
          args: call.arguments,
        }
      }

      if (taskCalls.length > 0) {
        const taskResults = await Promise.all(
          taskCalls.map(async (call) => {
            const result = await this.executeToolCall(call, ctx, permissions, baseToolCtx)
            return { call, result }
          }),
        )
        for (const { call, result } of taskResults) {
          resultsById.set(call.id, { result, tool: call.name })
          yield {
            type: 'tool_call_result',
            toolCallId: call.id,
            tool: call.name,
            result: result.output,
            success: result.success,
            filePath: typeof result.metadata?.path === 'string' ? result.metadata.path : undefined,
          }
        }
      }

      for (const call of otherCalls) {
        yield {
          type: 'tool_call_start',
          toolCallId: call.id,
          tool: call.name,
          args: call.arguments,
        }

        const result = await this.executeToolCall(call, ctx, permissions, baseToolCtx)

        resultsById.set(call.id, { result, tool: call.name })

        if (result.metadata?.__approvalRequest) {
          const approvalReq = result.metadata.__approvalRequest as ApprovalRequest
          yield { type: 'approval_required', request: approvalReq }
          const approved = ctx.requestApproval
            ? await ctx.requestApproval(approvalReq)
            : false
          const applied = approved
            ? await this.registry.execute(call.name, call.arguments, {
                ...baseToolCtx,
                executeMode: 'apply',
              })
            : { success: false, output: 'Error: user rejected the change' }
          resultsById.set(call.id, { result: applied, tool: call.name })
          yield {
            type: 'tool_call_result',
            toolCallId: call.id,
            tool: call.name,
            result: applied.output,
            success: applied.success,
            filePath: typeof applied.metadata?.path === 'string' ? applied.metadata.path : undefined,
          }
        } else {
          yield {
            type: 'tool_call_result',
            toolCallId: call.id,
            tool: call.name,
            result: result.output,
            success: result.success,
            filePath: typeof result.metadata?.path === 'string' ? result.metadata.path : undefined,
          }
        }
      }

      // Preserve tool message order matching the model's tool_calls list
      for (const call of pendingToolCalls) {
        const entry = resultsById.get(call.id)
        const content = entry?.result.output ?? 'Error: missing tool result'
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content,
        })
      }
    }

    yield {
      type: 'error',
      message: `ツール呼び出しの上限（${ctx.maxIterations}回）に達しました。設定の「最大イテレーション」を引き上げて再実行してください。`,
    }
  }

  private async executeToolCall(
    call: ToolCall,
    ctx: AgentRunContext,
    permissions: AgentPermissions,
    baseToolCtx: Omit<ToolContext, 'executeMode'>,
  ): Promise<ToolResult> {
    const toolObs = ctx.observability?.onToolStart({
      toolCallId: call.id,
      tool: call.name,
      args: call.arguments,
    })
    try {
      const result = await this.executeToolCallInner(call, ctx, permissions, baseToolCtx)
      toolObs?.end({ output: result.output, success: result.success })
      return result
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      toolObs?.end({ output: message, success: false })
      throw err
    }
  }

  private async executeToolCallInner(
    call: ToolCall,
    ctx: AgentRunContext,
    permissions: AgentPermissions,
    baseToolCtx: Omit<ToolContext, 'executeMode'>,
  ): Promise<ToolResult> {
    const tool = this.registry.get(call.name)
    const canonicalName = tool?.name ?? call.name

    if (!isToolEnabled(canonicalName, ctx.enabledTools)) {
      return {
        success: false,
        output: `Error: tool "${call.name}" is not enabled for this run (plan/readonly allow-list).`,
      }
    }

    const perm = resolveToolPermission(canonicalName, call, ctx, baseToolCtx, permissions)

    if (perm === 'deny') {
      const secretHint =
        isReadTool(canonicalName) && call.arguments?.path
          ? ' Secret paths (.env, keys, agent-env.captured) may be denied by workspace trust policy.'
          : ''
      return {
        success: false,
        output:
          `Error: tool "${canonicalName}" is denied by permission policy.${secretHint} ` +
          `Open Settings → Agent → set permission preset to coding (or yolo), ` +
          `and ensure edit is not deny.`,
      }
    }

    // Permission `ask` always requires preview + human approval (do not AND with requiresApproval).
    if (perm === 'ask') {
      const preview = await this.registry.execute(canonicalName, call.arguments, {
        ...baseToolCtx,
        executeMode: 'preview',
      })

      if (!preview.success) {
        return preview
      }

      const meta = preview.metadata ?? {}
      const approvalReq: ApprovalRequest = {
        toolCallId: call.id,
        tool: canonicalName,
        path: String(meta.path ?? ''),
        relativePath: String(meta.relativePath ?? meta.path ?? canonicalName),
        oldContent: String(meta.oldContent ?? ''),
        newContent: String(meta.newContent ?? ''),
        summary: preview.output,
        action: meta.action as ApprovalRequest['action'],
      }

      return {
        success: true,
        output: preview.output,
        metadata: { ...meta, __approvalRequest: approvalReq },
      }
    }

    return this.registry.execute(canonicalName, call.arguments, {
      ...baseToolCtx,
      executeMode: 'apply',
    })
  }
}
