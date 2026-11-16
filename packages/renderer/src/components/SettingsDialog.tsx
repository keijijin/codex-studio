import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { API_KEY_CLEAR, API_KEY_REDACTED, DEFAULT_LLAMACPP_BASE_URL, DEFAULT_LLAMACPP_CONTEXT_SIZE, DEFAULT_LLAMACPP_MODEL, DEFAULT_OLLAMA_BASE_URL, DEFAULT_OLLAMA_CONTEXT_SIZE, DEFAULT_AGENT_PERMISSIONS, DEFAULT_COST_SETTINGS, DEFAULT_FALLBACK_CHAIN, DEFAULT_PRESENTATION_SETTINGS, DEFAULT_VIDEO_SETTINGS, PERMISSION_PROFILES, isClearApiKey, isRedactedApiKey, matchPermissionProfile, mergeApiKeyField, type AgentPermissions, type CostSettings, type LLMProviderId, type ModelCandidate, type ModelInfo, type PermissionAction, type PermissionProfile, type PresentationSettings, type PresentationThemeId, type RoutingMode, type VideoRenderMode, type VideoSettings } from '@codex/shared'
import { useAppStore } from '@renderer/store/app-store'
import { hasCodexApi } from './ErrorBoundary'
import { RulesSettings } from './RulesSettings'
import { PersonasSettings } from './PersonasSettings'
import { FeaturesSettings } from './FeaturesSettings'

const overlayStyle: CSSProperties = {
  position: 'fixed',
  inset: 0,
  zIndex: 99999,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  backgroundColor: 'rgba(0, 0, 0, 0.75)',
  padding: 16 }

const panelStyle: CSSProperties = {
  width: '100%',
  maxWidth: 560,
  maxHeight: '90vh',
  overflow: 'auto',
  backgroundColor: '#252526',
  border: '1px solid #3c3c3c',
  borderRadius: 8,
  padding: 24,
  color: '#cccccc',
  boxShadow: '0 8px 32px rgba(0,0,0,0.5)' }

const inputStyle: CSSProperties = {
  width: '100%',
  marginTop: 6,
  padding: '8px 12px',
  fontSize: 14,
  color: '#cccccc',
  backgroundColor: '#1e1e1e',
  border: '1px solid #3c3c3c',
  borderRadius: 4,
  boxSizing: 'border-box' }

const labelStyle: CSSProperties = {
  display: 'block',
  fontSize: 12,
  color: '#858585',
  marginTop: 16 }

const btnPrimary: CSSProperties = {
  padding: '8px 16px',
  fontSize: 14,
  color: '#fff',
  backgroundColor: '#0078d4',
  border: 'none',
  borderRadius: 4,
  cursor: 'pointer' }

const selectStyle: CSSProperties = {
  ...inputStyle,
  cursor: 'pointer' }

const btnSecondary: CSSProperties = {
  padding: '8px 16px',
  fontSize: 14,
  color: '#858585',
  backgroundColor: 'transparent',
  border: '1px solid #3c3c3c',
  borderRadius: 4,
  cursor: 'pointer' }

interface FetchModelsOptions {
  preferredModel?: string
  resetModel?: boolean
}

interface SettingsFormProps {
  onSaved?: () => void
  onCancel?: () => void
  compact?: boolean
}

export function SettingsForm({ onSaved, onCancel, compact }: SettingsFormProps) {
  const [tab, setTab] = useState<'models' | 'rules' | 'personas' | 'features'>('models')
  const [personaOptions, setPersonaOptions] = useState<string[]>([])
  const [openaiKey, setOpenaiKey] = useState('')
  const [anthropicKey, setAnthropicKey] = useState('')
  const [xaiKey, setXaiKey] = useState('')
  const [ollamaBaseUrl, setOllamaBaseUrl] = useState(DEFAULT_OLLAMA_BASE_URL)
  const [ollamaContextSize, setOllamaContextSize] = useState(DEFAULT_OLLAMA_CONTEXT_SIZE)
  const [llamacppBaseUrl, setLlamacppBaseUrl] = useState(DEFAULT_LLAMACPP_BASE_URL)
  const [llamacppContextSize, setLlamacppContextSize] = useState(DEFAULT_LLAMACPP_CONTEXT_SIZE)
  const [showBuildOutputs, setShowBuildOutputs] = useState(true)
  const [yoloMode, setYoloMode] = useState(false)
  const [maxIterations, setMaxIterations] = useState(100)
  const [permissions, setPermissions] = useState<AgentPermissions>({ ...DEFAULT_AGENT_PERMISSIONS })
  const [defaultPersona, setDefaultPersona] = useState('')
  const [compactTokenThreshold, setCompactTokenThreshold] = useState(40_000)
  const [autoMemory, setAutoMemory] = useState(false)
  const [maxSubagents, setMaxSubagents] = useState(3)
  const [cost, setCost] = useState<CostSettings>({ ...DEFAULT_COST_SETTINGS })
  const [video, setVideo] = useState<VideoSettings>({ ...DEFAULT_VIDEO_SETTINGS })
  const [presentation, setPresentation] = useState<PresentationSettings>({
    ...DEFAULT_PRESENTATION_SETTINGS })
  const [runwayKey, setRunwayKey] = useState('')
  const [provider, setProvider] = useState<LLMProviderId>('openai')
  const [model, setModel] = useState('gpt-4o')
  const [routingMode, setRoutingMode] = useState<RoutingMode>('fixed')
  const [fallbackChain, setFallbackChain] = useState<ModelCandidate[]>([...DEFAULT_FALLBACK_CHAIN])
  const [maxAttempts, setMaxAttempts] = useState(3)
  const [models, setModels] = useState<ModelInfo[]>([])
  const [saved, setSaved] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingModels, setLoadingModels] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const modelRef = useRef(model)
  modelRef.current = model

  const fetchModels = useCallback(async (
    p: LLMProviderId,
    oKey: string,
    aKey: string,
    ollamaUrl: string,
    xKey: string,
    options?: FetchModelsOptions & { llamacppUrl?: string },
  ) => {
    if (!hasCodexApi()) return
    setLoadingModels(true)
    setError(null)
    try {
      const current = await window.codex.settings.get()
      await window.codex.settings.set({
        models: {
          ...current.models,
          openaiApiKey: mergeApiKeyField(current.models.openaiApiKey, oKey),
          anthropicApiKey: mergeApiKeyField(current.models.anthropicApiKey, aKey),
          xaiApiKey: mergeApiKeyField(current.models.xaiApiKey, xKey),
          ollamaBaseUrl: ollamaUrl || current.models.ollamaBaseUrl,
          llamacppBaseUrl: options?.llamacppUrl || current.models.llamacppBaseUrl } })
      const list = await window.codex.models.list(p)
      setModels(list)
      if (list.length === 0) return

      const preferred = options?.preferredModel ?? modelRef.current
      if (options?.resetModel || !list.some((m) => m.id === preferred)) {
        setModel(list[0].id)
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'モデル一覧の取得に失敗しました')
    } finally {
      setLoadingModels(false)
    }
  }, [])

  useEffect(() => {
    if (!hasCodexApi()) {
      setError('IPC が利用できません。アプリを再起動してください。')
      setLoading(false)
      return
    }
    setLoading(true)
    void window.codex.settings.get()
      .then(async (settings) => {
        const p = settings.models.defaultProvider ?? 'openai'
        const oKey = settings.models.openaiApiKey ?? ''
        const aKey = settings.models.anthropicApiKey ?? ''
        const xKey = settings.models.xaiApiKey ?? ''
        const savedModel = settings.models.defaultChatModel
        const ollamaUrl = settings.models.ollamaBaseUrl ?? DEFAULT_OLLAMA_BASE_URL
        const llamacppUrl = settings.models.llamacppBaseUrl ?? DEFAULT_LLAMACPP_BASE_URL
        setProvider(p)
        setModel(savedModel)
        setRoutingMode(settings.routing?.mode ?? 'fixed')
        setFallbackChain(
          settings.routing?.fallbackChain?.length
            ? settings.routing.fallbackChain.map((c) => ({ ...c }))
            : [...DEFAULT_FALLBACK_CHAIN],
        )
        setMaxAttempts(settings.routing?.maxAttempts ?? 3)
        setOpenaiKey(oKey)
        setAnthropicKey(aKey)
        setXaiKey(xKey)
        setOllamaBaseUrl(ollamaUrl)
        setOllamaContextSize(
          settings.models.ollamaContextSize ?? DEFAULT_OLLAMA_CONTEXT_SIZE,
        )
        setLlamacppBaseUrl(llamacppUrl)
        setLlamacppContextSize(
          settings.models.llamacppContextSize ?? DEFAULT_LLAMACPP_CONTEXT_SIZE,
        )
        setShowBuildOutputs(Boolean(settings.general?.showBuildOutputs))
        setYoloMode(settings.agent.yoloMode)
        setMaxIterations(settings.agent.maxIterations)
        setPermissions({
          ...DEFAULT_AGENT_PERMISSIONS,
          ...settings.agent.permissions })
        setDefaultPersona(settings.agent.defaultPersona ?? '')
        try {
          const list = await window.codex.personas.list()
          setPersonaOptions(list.map((p) => p.name))
        } catch {
          setPersonaOptions([])
        }
        setCompactTokenThreshold(settings.agent.compactTokenThreshold ?? 40_000)
        setAutoMemory(Boolean(settings.agent.autoMemory))
        setMaxSubagents(settings.agent.maxSubagents ?? 3)
        setCost({ ...DEFAULT_COST_SETTINGS, ...settings.cost })
        setVideo({ ...DEFAULT_VIDEO_SETTINGS, ...settings.video })
        setPresentation({ ...DEFAULT_PRESENTATION_SETTINGS, ...settings.presentation })
        setRunwayKey(settings.video?.runwayApiKey ?? '')
        await fetchModels(p, oKey, aKey, ollamaUrl, xKey, {
          preferredModel: savedModel,
          llamacppUrl })
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : '設定の読み込みに失敗しました')
      })
      .finally(() => setLoading(false))
  }, [fetchModels])

  const handleProviderChange = (p: LLMProviderId) => {
    setProvider(p)
    void fetchModels(p, openaiKey, anthropicKey, ollamaBaseUrl, xaiKey, {
      resetModel: true,
      llamacppUrl: llamacppBaseUrl })
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!hasCodexApi()) return
    setError(null)
    try {
      const current = await window.codex.settings.get()
      await window.codex.settings.set({
        general: {
          ...current.general,
          showBuildOutputs },
        models: {
          defaultProvider: provider,
          openaiApiKey: openaiKey,
          anthropicApiKey: anthropicKey,
          xaiApiKey: xaiKey,
          ollamaBaseUrl,
          ollamaContextSize: Math.max(
            2048,
            Math.floor(ollamaContextSize) || DEFAULT_OLLAMA_CONTEXT_SIZE,
          ),
          llamacppBaseUrl,
          llamacppContextSize: Math.max(
            2048,
            Math.floor(llamacppContextSize) || DEFAULT_LLAMACPP_CONTEXT_SIZE,
          ),
          defaultChatModel: model,
          defaultAgentModel: model },
        routing: {
          ...current.routing,
          mode: routingMode,
          fallbackChain: fallbackChain.filter((c) => c.model.trim().length > 0),
          maxAttempts: Math.min(5, Math.max(1, Math.floor(maxAttempts) || 3)) },
        agent: {
          ...current.agent,
          yoloMode,
          maxIterations: Math.min(500, Math.max(5, Math.floor(maxIterations) || 100)),
          permissions,
          defaultPersona: defaultPersona.trim() || undefined,
          compactTokenThreshold: Math.max(0, Math.floor(compactTokenThreshold) || 0),
          autoMemory,
          maxSubagents: Math.min(8, Math.max(1, Math.floor(maxSubagents) || 3)) },
        cost: {
          ...current.cost,
          ...cost,
          maxOutputTokens: Math.min(128_000, Math.max(256, Math.floor(cost.maxOutputTokens) || 4096)),
          maxOutputTokensAgent: Math.min(
            128_000,
            Math.max(256, Math.floor(cost.maxOutputTokensAgent) || 8192),
          ),
          dailyBudgetUsd: Math.max(0, Number(cost.dailyBudgetUsd) || 0) },
        video: {
          ...current.video,
          ...video,
          runwayApiKey: runwayKey },
        presentation: {
          ...current.presentation,
          ...presentation } })
      setSaved(true)
      onSaved?.()
      setTimeout(() => setSaved(false), 2000)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '保存に失敗しました')
    }
  }

  const wrapperStyle: CSSProperties = compact
    ? { ...panelStyle, maxWidth: 560, margin: '0 auto', textAlign: 'left' }
    : panelStyle

  const tabBtn = (
    id: 'models' | 'rules' | 'personas' | 'features',
    _label: string,
  ): CSSProperties => ({
    flex: 1,
    minWidth: 72,
    padding: '8px 12px',
    fontSize: 13,
    cursor: 'pointer',
    border: '1px solid #3c3c3c',
    borderRadius: 4,
    backgroundColor: tab === id ? '#0078d4' : 'transparent',
    color: tab === id ? '#fff' : '#858585' })

  return (
    <form style={wrapperStyle} onSubmit={(e) => void handleSubmit(e)}>
      <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600, color: '#ffffff' }}>設定</h2>

      <div style={{ display: 'flex', gap: 8, marginTop: 16, flexWrap: 'wrap' }}>
        <button type="button" style={tabBtn('models', 'モデル')} onClick={() => setTab('models')}>
          モデル
        </button>
        <button type="button" style={tabBtn('rules', 'Rules')} onClick={() => setTab('rules')}>
          Rules
        </button>
        <button
          type="button"
          style={tabBtn('personas', 'Personas')}
          onClick={() => setTab('personas')}
        >
          Personas
        </button>
        <button
          type="button"
          style={tabBtn('features', '機能')}
          onClick={() => setTab('features')}
        >
          機能
        </button>
      </div>

      {tab === 'rules' ? (
        <div style={{ marginTop: 16 }}>
          <RulesSettings />
          <div style={{ marginTop: 24, display: 'flex', justifyContent: 'flex-end' }}>
            {onCancel && (
              <button type="button" style={btnSecondary} onClick={onCancel}>閉じる</button>
            )}
          </div>
        </div>
      ) : tab === 'personas' ? (
        <div style={{ marginTop: 16 }}>
          <PersonasSettings />
          <div style={{ marginTop: 24, display: 'flex', justifyContent: 'flex-end' }}>
            {onCancel && (
              <button type="button" style={btnSecondary} onClick={onCancel}>閉じる</button>
            )}
          </div>
        </div>
      ) : tab === 'features' ? (
        <div style={{ marginTop: 16 }}>
          <FeaturesSettings />
          <div style={{ marginTop: 24, display: 'flex', justifyContent: 'flex-end' }}>
            {onCancel && (
              <button type="button" style={btnSecondary} onClick={onCancel}>閉じる</button>
            )}
          </div>
        </div>
      ) : (
        <>
          <p style={{ margin: '12px 0 0', fontSize: 13, color: '#858585' }}>
            API キーとチャットモデルを設定します（キーは OS の秘密ストアに保存）
          </p>

          {error && (
            <p style={{ marginTop: 12, padding: 8, fontSize: 12, color: '#fca5a5', backgroundColor: '#450a0a', border: '1px solid #991b1b', borderRadius: 4 }}>
              {error}
            </p>
          )}

          {loading ? (
            <p style={{ marginTop: 16, fontSize: 13, color: '#858585' }}>読み込み中...</p>
          ) : (
            <>
              <label style={labelStyle} htmlFor="openai-api-key">OpenAI API Key</label>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input
                  id="openai-api-key"
                  type="password"
                  style={{ ...inputStyle, marginTop: 0, flex: 1 }}
                  placeholder={isRedactedApiKey(openaiKey) ? '設定済み（変更時のみ入力）' : 'sk-...'}
                  value={
                    isRedactedApiKey(openaiKey) || isClearApiKey(openaiKey) ? '' : openaiKey
                  }
                  onChange={(e) =>
                    setOpenaiKey(
                      e.target.value ||
                        (openaiKey && isRedactedApiKey(openaiKey) ? API_KEY_REDACTED : ''),
                    )
                  }
                  autoComplete="off"
                />
                {(isRedactedApiKey(openaiKey) || (openaiKey && !isClearApiKey(openaiKey))) && (
                  <button
                    type="button"
                    style={{ ...btnSecondary, padding: '6px 10px', fontSize: 11, whiteSpace: 'nowrap' }}
                    onClick={() => setOpenaiKey(API_KEY_CLEAR)}
                  >
                    削除
                  </button>
                )}
              </div>
              {isRedactedApiKey(openaiKey) && (
                <p style={{ margin: '4px 0 0', fontSize: 11, color: '#6e6e6e' }}>
                  キーは保存済みです。変更する場合のみ新しいキーを入力するか、「削除」で消去できます。
                </p>
              )}
              {isClearApiKey(openaiKey) && openaiKey === API_KEY_CLEAR && (
                <p style={{ margin: '4px 0 0', fontSize: 11, color: '#fbbf24' }}>
                  保存するとこのキーは削除されます。
                </p>
              )}

              <label style={labelStyle} htmlFor="anthropic-api-key">Anthropic API Key</label>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input
                  id="anthropic-api-key"
                  type="password"
                  style={{ ...inputStyle, marginTop: 0, flex: 1 }}
                  placeholder={isRedactedApiKey(anthropicKey) ? '設定済み（変更時のみ入力）' : 'sk-ant-...'}
                  value={
                    isRedactedApiKey(anthropicKey) || isClearApiKey(anthropicKey)
                      ? ''
                      : anthropicKey
                  }
                  onChange={(e) =>
                    setAnthropicKey(
                      e.target.value ||
                        (anthropicKey && isRedactedApiKey(anthropicKey) ? API_KEY_REDACTED : ''),
                    )
                  }
                  autoComplete="off"
                />
                {(isRedactedApiKey(anthropicKey) ||
                  (anthropicKey && !isClearApiKey(anthropicKey))) && (
                  <button
                    type="button"
                    style={{ ...btnSecondary, padding: '6px 10px', fontSize: 11, whiteSpace: 'nowrap' }}
                    onClick={() => setAnthropicKey(API_KEY_CLEAR)}
                  >
                    削除
                  </button>
                )}
              </div>
              {isClearApiKey(anthropicKey) && anthropicKey === API_KEY_CLEAR && (
                <p style={{ margin: '4px 0 0', fontSize: 11, color: '#fbbf24' }}>
                  保存するとこのキーは削除されます。
                </p>
              )}

              <label style={labelStyle} htmlFor="xai-api-key">xAI (Grok) API Key</label>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input
                  id="xai-api-key"
                  type="password"
                  style={{ ...inputStyle, marginTop: 0, flex: 1 }}
                  placeholder={isRedactedApiKey(xaiKey) ? '設定済み（変更時のみ入力）' : 'xai-...'}
                  value={isRedactedApiKey(xaiKey) || isClearApiKey(xaiKey) ? '' : xaiKey}
                  onChange={(e) =>
                    setXaiKey(
                      e.target.value || (xaiKey && isRedactedApiKey(xaiKey) ? API_KEY_REDACTED : ''),
                    )
                  }
                  autoComplete="off"
                />
                {(isRedactedApiKey(xaiKey) || (xaiKey && !isClearApiKey(xaiKey))) && (
                  <button
                    type="button"
                    style={{ ...btnSecondary, padding: '6px 10px', fontSize: 11, whiteSpace: 'nowrap' }}
                    onClick={() => setXaiKey(API_KEY_CLEAR)}
                  >
                    削除
                  </button>
                )}
              </div>
              {isClearApiKey(xaiKey) && xaiKey === API_KEY_CLEAR && (
                <p style={{ margin: '4px 0 0', fontSize: 11, color: '#fbbf24' }}>
                  保存するとこのキーは削除されます。
                </p>
              )}

              <label style={labelStyle} htmlFor="provider">プロバイダ</label>
              <select
                id="provider"
                style={selectStyle}
                value={provider}
                onChange={(e) => handleProviderChange(e.target.value as LLMProviderId)}
              >
                <option value="openai">OpenAI</option>
                <option value="anthropic">Anthropic</option>
                <option value="xai">xAI (Grok)</option>
                <option value="ollama">Ollama (Local)</option>
                <option value="llamacpp">llama.cpp (Local)</option>
              </select>

              {provider === 'ollama' && (
                <>
                  <label style={labelStyle} htmlFor="ollama-base-url">Ollama Base URL</label>
                  <input
                    id="ollama-base-url"
                    type="text"
                    style={inputStyle}
                    placeholder="http://localhost:11434"
                    value={ollamaBaseUrl}
                    onChange={(e) => setOllamaBaseUrl(e.target.value)}
                  />
                  <label style={labelStyle} htmlFor="ollama-context-size">
                    Context budget（num_ctx 想定値・プリフィル抑制用）
                  </label>
                  <input
                    id="ollama-context-size"
                    type="number"
                    min={2048}
                    step={1024}
                    style={inputStyle}
                    value={ollamaContextSize}
                    onChange={(e) => setOllamaContextSize(Number(e.target.value))}
                  />
                  <p style={{ margin: '6px 0 0', fontSize: 11, color: '#858585' }}>
                    ローカルはプロンプトが長いほど初速が落ちます。サーバの num_ctx に合わせてください（既定
                    {DEFAULT_OLLAMA_CONTEXT_SIZE}）。
                  </p>
                </>
              )}

              {provider === 'llamacpp' && (
                <>
                  <label style={labelStyle} htmlFor="llamacpp-base-url">llama.cpp Base URL</label>
                  <input
                    id="llamacpp-base-url"
                    type="text"
                    style={inputStyle}
                    placeholder={DEFAULT_LLAMACPP_BASE_URL}
                    value={llamacppBaseUrl}
                    onChange={(e) => setLlamacppBaseUrl(e.target.value)}
                  />
                  <label style={labelStyle} htmlFor="llamacpp-context-size">
                    Context size（llama-server の -c と同じ値）
                  </label>
                  <input
                    id="llamacpp-context-size"
                    type="number"
                    min={2048}
                    step={1024}
                    style={inputStyle}
                    value={llamacppContextSize}
                    onChange={(e) => setLlamacppContextSize(Number(e.target.value))}
                  />
                  <p style={{ margin: '6px 0 0', fontSize: 11, color: '#858585' }}>
                    llama-server の OpenAI 互換 API（例: {DEFAULT_LLAMACPP_MODEL}）。現在のサーバは
                    -c（scripts/llama-server.sh 既定 65536）。不一致だと Context size exceeded になります。
                  </p>
                </>
              )}

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 16 }}>
                <label style={{ ...labelStyle, marginTop: 0 }} htmlFor="chat-model">Chat Model</label>
                <button
                  type="button"
                  style={{ ...btnSecondary, padding: '4px 10px', fontSize: 12 }}
                  disabled={loadingModels}
                  onClick={() =>
                    void fetchModels(provider, openaiKey, anthropicKey, ollamaBaseUrl, xaiKey, {
                      llamacppUrl: llamacppBaseUrl })
                  }
                >
                  {loadingModels ? '取得中...' : 'モデル一覧を更新'}
                </button>
              </div>
              <select
                id="chat-model"
                style={selectStyle}
                value={model}
                disabled={loadingModels}
                onChange={(e) => setModel(e.target.value)}
              >
                {models.length === 0 ? (
                  <option value={model}>{model}</option>
                ) : (
                  models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name !== m.id ? `${m.name} (${m.id})` : m.id}
                    </option>
                  ))
                )}
              </select>
              <p style={{ margin: '6px 0 0', fontSize: 11, color: '#6e6e6e' }}>
                {models.length} 件のモデル · 環境変数 OPENAI_API_KEY / ANTHROPIC_API_KEY / XAI_API_KEY / OLLAMA_BASE_URL も利用可
              </p>

              <label style={labelStyle} htmlFor="routing-mode">モデルルーティング</label>
              <select
                id="routing-mode"
                style={selectStyle}
                value={routingMode}
                onChange={(e) => setRoutingMode(e.target.value as RoutingMode)}
              >
                <option value="fixed">固定（既定モデルのみ）</option>
                <option value="fallback-only">フォールバック（失敗時に切替）</option>
                <option value="auto">Auto（複雑度・トークン量で課金最適化）</option>
              </select>
              <p style={{ margin: '6px 0 0', fontSize: 11, color: '#6e6e6e' }}>
                Auto もまず設定の既定モデルを使い、失敗・未接続時だけ下のフォールバックチェーン →
                lite/standard/premium カタログの順で切替します（ツール開始後は切替しません）。
              </p>

              {routingMode !== 'fixed' && (
                <div
                  style={{
                    marginTop: 12,
                    padding: 12,
                    border: '1px solid #3c3c3c',
                    borderRadius: 6,
                    backgroundColor: '#1e1e1e' }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <span style={{ fontSize: 12, color: '#858585' }}>フォールバックチェーン</span>
                    <button
                      type="button"
                      style={{ ...btnSecondary, padding: '2px 8px', fontSize: 11 }}
                      onClick={() => setFallbackChain([...DEFAULT_FALLBACK_CHAIN])}
                    >
                      既定に戻す
                    </button>
                  </div>
                  <p style={{ margin: '6px 0 10px', fontSize: 11, color: '#6e6e6e' }}>
                    既定モデルの次に、上から順に試行します。キー未設定・未起動のプロバイダはスキップされます。
                  </p>

                  {fallbackChain.map((row, index) => (
                    <div
                      key={`fb-${index}`}
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '110px 1fr auto',
                        gap: 6,
                        marginBottom: 8,
                        alignItems: 'center' }}
                    >
                      <select
                        aria-label={`フォールバック ${index + 1} プロバイダ`}
                        style={{ ...selectStyle, marginTop: 0, fontSize: 12, padding: '6px 8px' }}
                        value={row.provider}
                        onChange={(e) => {
                          const provider = e.target.value as LLMProviderId
                          setFallbackChain((prev) =>
                            prev.map((c, i) => (i === index ? { ...c, provider } : c)),
                          )
                        }}
                      >
                        <option value="openai">OpenAI</option>
                        <option value="anthropic">Anthropic</option>
                        <option value="xai">xAI</option>
                        <option value="ollama">Ollama</option>
                        <option value="llamacpp">llama.cpp</option>
                      </select>
                      <input
                        aria-label={`フォールバック ${index + 1} モデル`}
                        type="text"
                        style={{ ...inputStyle, marginTop: 0, fontSize: 12, padding: '6px 8px' }}
                        placeholder="model id"
                        value={row.model}
                        onChange={(e) => {
                          const modelId = e.target.value
                          setFallbackChain((prev) =>
                            prev.map((c, i) => (i === index ? { ...c, model: modelId } : c)),
                          )
                        }}
                      />
                      <div style={{ display: 'flex', gap: 2 }}>
                        <button
                          type="button"
                          title="上へ"
                          disabled={index === 0}
                          style={{
                            ...btnSecondary,
                            padding: '4px 6px',
                            fontSize: 11,
                            opacity: index === 0 ? 0.4 : 1 }}
                          onClick={() => {
                            if (index === 0) return
                            setFallbackChain((prev) => {
                              const next = [...prev]
                              ;[next[index - 1], next[index]] = [next[index]!, next[index - 1]!]
                              return next
                            })
                          }}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          title="下へ"
                          disabled={index >= fallbackChain.length - 1}
                          style={{
                            ...btnSecondary,
                            padding: '4px 6px',
                            fontSize: 11,
                            opacity: index >= fallbackChain.length - 1 ? 0.4 : 1 }}
                          onClick={() => {
                            if (index >= fallbackChain.length - 1) return
                            setFallbackChain((prev) => {
                              const next = [...prev]
                              ;[next[index], next[index + 1]] = [next[index + 1]!, next[index]!]
                              return next
                            })
                          }}
                        >
                          ↓
                        </button>
                        <button
                          type="button"
                          title="削除"
                          disabled={fallbackChain.length <= 1}
                          style={{
                            ...btnSecondary,
                            padding: '4px 6px',
                            fontSize: 11,
                            color: '#f87171',
                            opacity: fallbackChain.length <= 1 ? 0.4 : 1 }}
                          onClick={() => {
                            if (fallbackChain.length <= 1) return
                            setFallbackChain((prev) => prev.filter((_, i) => i !== index))
                          }}
                        >
                          ×
                        </button>
                      </div>
                    </div>
                  ))}

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 4 }}>
                    <button
                      type="button"
                      style={{ ...btnSecondary, padding: '4px 10px', fontSize: 12 }}
                      disabled={fallbackChain.length >= 5}
                      onClick={() =>
                        setFallbackChain((prev) => [
                          ...prev,
                          { provider: 'ollama', model: 'qwen2.5-coder:14b' },
                        ])
                      }
                    >
                      + 候補を追加
                    </button>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#858585' }}>
                      最大試行
                      <input
                        type="number"
                        min={1}
                        max={5}
                        style={{
                          width: 52,
                          padding: '4px 6px',
                          fontSize: 12,
                          color: '#cccccc',
                          backgroundColor: '#252526',
                          border: '1px solid #3c3c3c',
                          borderRadius: 4 }}
                        value={maxAttempts}
                        onChange={(e) => setMaxAttempts(Number(e.target.value) || 3)}
                      />
                    </label>
                  </div>
                </div>
              )}

              <label style={{ ...labelStyle, display: 'flex', alignItems: 'center', gap: 8, marginTop: 16 }}>
                <input
                  type="checkbox"
                  checked={showBuildOutputs}
                  onChange={(e) => setShowBuildOutputs(e.target.checked)}
                />
                ビルド成果物を Explorer に表示（dist / out / release 等・浅い一覧）
              </label>
              <p style={{ margin: '4px 0 0', fontSize: 11, color: '#6e6e6e' }}>
                オン（既定）で dist などを Explorer に表示します。オフにすると索引・監視・Explorer から除外します
              </p>

              <div style={{ marginTop: 16 }}>
                <button
                  type="button"
                  style={{
                    ...inputStyle,
                    width: 'auto',
                    cursor: 'pointer',
                    padding: '6px 12px' }}
                  onClick={() => {
                    void window.codex.updater.check()
                  }}
                >
                  更新を確認…
                </button>
                <p style={{ margin: '6px 0 0', fontSize: 11, color: '#6e6e6e' }}>
                  GitHub Releases から新しいバージョンを確認します（パッケージ版のみ）
                </p>
              </div>

              <label style={labelStyle} htmlFor="max-iterations">最大イテレーション（Agent）</label>
              <input
                id="max-iterations"
                type="number"
                min={5}
                max={500}
                step={5}
                style={inputStyle}
                value={maxIterations}
                onChange={(e) => setMaxIterations(Number(e.target.value) || 100)}
              />
              <p style={{ margin: '6px 0 0', fontSize: 11, color: '#6e6e6e' }}>
                1 回の Agent 実行で許可するツール呼び出しループの上限（5〜500）
              </p>

              <p style={{ ...labelStyle, marginTop: 16, marginBottom: 8 }}>
                権限プリセット
                {(() => {
                  const matched = matchPermissionProfile(permissions, yoloMode)
                  return (
                    <span style={{ marginLeft: 8, color: matched === 'custom' ? '#fbbf24' : '#858585' }}>
                      （現在: {matched}）
                    </span>
                  )
                })()}
              </p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }} role="group" aria-label="権限プリセット">
                {(
                  [
                    ['readonly', '調査のみ'],
                    ['coding', '通常開発'],
                    ['yolo', '全自動'],
                  ] as const
                ).map(([id, label]) => {
                  const active = matchPermissionProfile(permissions, yoloMode) === id
                  return (
                    <button
                      key={id}
                      type="button"
                      style={{
                        ...btnSecondary,
                        padding: '6px 12px',
                        fontSize: 12,
                        color: active ? '#fff' : '#cccccc',
                        backgroundColor: active ? (id === 'yolo' ? '#b45309' : '#0078d4') : 'transparent',
                        borderColor: active ? 'transparent' : '#3c3c3c' }}
                      onClick={() => {
                        const preset = id as PermissionProfile
                        setPermissions({ ...PERMISSION_PROFILES[preset] })
                        setYoloMode(preset === 'yolo')
                      }}
                    >
                      {id} · {label}
                    </button>
                  )
                })}
              </div>
              <p style={{ margin: '6px 0 0', fontSize: 11, color: '#6e6e6e' }}>
                readonly = 読取のみ / coding = 編集・Shell は承認 / yolo = すべて自動（自己責任）
              </p>

              <label style={{ ...labelStyle, display: 'flex', alignItems: 'center', gap: 8, marginTop: 16 }}>
                <input
                  type="checkbox"
                  checked={yoloMode}
                  onChange={(e) => {
                    const on = e.target.checked
                    setYoloMode(on)
                    if (on) setPermissions({ ...PERMISSION_PROFILES.yolo })
                  }}
                />
                YOLO モード（Agent の書込・Shell を承認なしで実行）
              </label>
              <p style={{ margin: '4px 0 0', fontSize: 11, color: '#f87171' }}>
                有効にするとファイル変更やコマンド実行が自動適用されます。自己責任で使用してください。
              </p>

              <label style={labelStyle} htmlFor="default-persona">
                既定 Persona（任意・新セッション向け）
              </label>
              <select
                id="default-persona"
                style={selectStyle}
                value={defaultPersona}
                onChange={(e) => setDefaultPersona(e.target.value)}
              >
                <option value="">なし</option>
                {personaOptions.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
                {defaultPersona && !personaOptions.includes(defaultPersona) ? (
                  <option value={defaultPersona}>{defaultPersona}（未検出）</option>
                ) : null}
              </select>
              <p style={{ margin: '4px 0 0', fontSize: 11, color: '#6e6e6e' }}>
                セッション固定は AI パネルの Persona ピッカー、または `/persona` を使用
              </p>

              <p style={{ ...labelStyle, marginTop: 20, marginBottom: 0 }}>ツール権限（詳細・カスタム）</p>
              {([
                ['read', '読取（Read / Grep / Glob / Task）'],
                ['edit', '編集（Write / StrReplace / Delete / MemoryAppend）'],
                ['shell', 'Shell'],
                ['network', 'ネットワーク（WebSearch）'],
                ['media', 'メディア（GenerateVideo / GeneratePresentation）'],
                ['mcp', 'MCP（外部ツール mcp__*）'],
              ] as const).map(([key, label]) => (
                <label key={key} style={labelStyle} htmlFor={`perm-${key}`}>
                  {label}
                  <select
                    id={`perm-${key}`}
                    style={selectStyle}
                    value={permissions[key]}
                    disabled={yoloMode}
                    onChange={(e) =>
                      setPermissions((prev) => ({
                        ...prev,
                        [key]: e.target.value as PermissionAction }))
                    }
                  >
                    <option value="allow">allow（自動実行）</option>
                    <option value="ask">ask（承認を求める）</option>
                    <option value="deny">deny（拒否）</option>
                  </select>
                </label>
              ))}

              <label style={labelStyle} htmlFor="compact-threshold">
                Compact 閾値（推定トークン）
              </label>
              <input
                id="compact-threshold"
                type="number"
                min={0}
                step={1000}
                style={inputStyle}
                value={compactTokenThreshold}
                onChange={(e) => setCompactTokenThreshold(Number(e.target.value) || 0)}
              />
              <p style={{ margin: '6px 0 0', fontSize: 11, color: '#6e6e6e' }}>
                Agent 履歴がこの推定トークンを超えると自動 Compact。Ollama / llama.cpp では Context
                budget 側でも上限がかかり、巨大プロンプトによる初速悪化を防ぎます（推奨 6000〜12000）。
              </p>

              <p style={{ ...labelStyle, marginTop: 24, marginBottom: 0, color: '#cccccc', fontSize: 13 }}>
                動画生成（GenerateVideo）
              </p>
              <label style={{ ...labelStyle, display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  type="checkbox"
                  checked={video.enabled}
                  onChange={(e) => setVideo((v) => ({ ...v, enabled: e.target.checked }))}
                />
                動画生成を有効にする
              </label>
              <label style={labelStyle} htmlFor="video-mode">
                既定レンダーモード
              </label>
              <select
                id="video-mode"
                style={selectStyle}
                value={video.mode}
                onChange={(e) =>
                  setVideo((v) => ({ ...v, mode: e.target.value as VideoRenderMode }))
                }
              >
                <option value="hybrid">hybrid（手順=slides、概念=Runway）</option>
                <option value="slides">slides（slides+TTS のみ）</option>
                <option value="generative">generative（可能な限り Runway）</option>
              </select>
              <label style={labelStyle} htmlFor="runway-key">
                Runway API キー
              </label>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input
                  id="runway-key"
                  type="password"
                  style={{ ...inputStyle, marginTop: 0, flex: 1 }}
                  value={
                    isRedactedApiKey(runwayKey) || isClearApiKey(runwayKey) ? '' : runwayKey
                  }
                  onChange={(e) =>
                    setRunwayKey(
                      e.target.value ||
                        (runwayKey && isRedactedApiKey(runwayKey) ? API_KEY_REDACTED : ''),
                    )
                  }
                  placeholder={
                    isRedactedApiKey(runwayKey)
                      ? '設定済み（変更時のみ入力）'
                      : '未設定時は slides にフォールバック（環境変数 RUNWAYML_API_SECRET 可）'
                  }
                  autoComplete="off"
                />
                {(isRedactedApiKey(runwayKey) || (runwayKey && !isClearApiKey(runwayKey))) && (
                  <button
                    type="button"
                    style={{ ...btnSecondary, padding: '6px 10px', fontSize: 11, whiteSpace: 'nowrap' }}
                    onClick={() => setRunwayKey(API_KEY_CLEAR)}
                  >
                    削除
                  </button>
                )}
              </div>
              {isClearApiKey(runwayKey) && runwayKey === API_KEY_CLEAR && (
                <p style={{ margin: '4px 0 0', fontSize: 11, color: '#fbbf24' }}>
                  保存するとこのキーは削除されます。
                </p>
              )}
              <label style={labelStyle} htmlFor="tts-voice">
                TTS ボイス（OpenAI）
              </label>
              <input
                id="tts-voice"
                style={inputStyle}
                value={video.ttsVoice}
                onChange={(e) => setVideo((v) => ({ ...v, ttsVoice: e.target.value || 'alloy' }))}
              />
              <p style={{ margin: '6px 0 0', fontSize: 11, color: '#6e6e6e' }}>
                要: ffmpeg（PATH または FFMPEG_PATH）。Skill: /video-tutorial
              </p>

              <p style={{ ...labelStyle, marginTop: 24, marginBottom: 0, color: '#cccccc', fontSize: 13 }}>
                プレゼン生成（GeneratePresentation）
              </p>
              <label style={{ ...labelStyle, display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  type="checkbox"
                  checked={presentation.enabled}
                  onChange={(e) =>
                    setPresentation((p) => ({ ...p, enabled: e.target.checked }))
                  }
                />
                プレゼン生成を有効にする
              </label>
              <label style={labelStyle} htmlFor="presentation-theme">
                既定テーマ
              </label>
              <select
                id="presentation-theme"
                style={selectStyle}
                value={presentation.themeId}
                onChange={(e) =>
                  setPresentation((p) => ({
                    ...p,
                    themeId: e.target.value as PresentationThemeId }))
                }
              >
                <option value="midnight">midnight（ダーク・技術）</option>
                <option value="paper">paper（ライト・文書）</option>
                <option value="forest">forest（ダークグリーン）</option>
                <option value="coral">coral（ライト・提案）</option>
              </select>
              <label style={labelStyle} htmlFor="presentation-max-slides">
                最大スライド数
              </label>
              <input
                id="presentation-max-slides"
                type="number"
                min={3}
                max={40}
                style={inputStyle}
                value={presentation.maxSlides}
                onChange={(e) =>
                  setPresentation((p) => ({
                    ...p,
                    maxSlides: Number(e.target.value) || 16 }))
                }
              />
              <label style={{ ...labelStyle, display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  type="checkbox"
                  checked={presentation.includeNotes}
                  onChange={(e) =>
                    setPresentation((p) => ({ ...p, includeNotes: e.target.checked }))
                  }
                />
                話者ノートを PPTX に含める
              </label>
              <p style={{ margin: '6px 0 0', fontSize: 11, color: '#6e6e6e' }}>
                Skill: /presentation。OpenAI キー無しでも heuristic で生成可
              </p>

              <p style={{ ...labelStyle, marginTop: 24, marginBottom: 0, color: '#cccccc', fontSize: 13 }}>
                コスト制御
              </p>
              <label style={labelStyle} htmlFor="max-out-tokens">
                Ask 最大出力トークン
              </label>
              <input
                id="max-out-tokens"
                type="number"
                min={256}
                max={128000}
                step={256}
                style={inputStyle}
                value={cost.maxOutputTokens}
                onChange={(e) =>
                  setCost((c) => ({ ...c, maxOutputTokens: Number(e.target.value) || 4096 }))
                }
              />
              <label style={labelStyle} htmlFor="max-out-tokens-agent">
                Agent 最大出力トークン（各 LLM 呼び出し）
              </label>
              <input
                id="max-out-tokens-agent"
                type="number"
                min={256}
                max={128000}
                step={256}
                style={inputStyle}
                value={cost.maxOutputTokensAgent}
                onChange={(e) =>
                  setCost((c) => ({ ...c, maxOutputTokensAgent: Number(e.target.value) || 8192 }))
                }
              />
              <label style={labelStyle} htmlFor="daily-budget">
                日次予算上限（USD・0 で無制限）
              </label>
              <input
                id="daily-budget"
                type="number"
                min={0}
                step={0.5}
                style={inputStyle}
                value={cost.dailyBudgetUsd}
                onChange={(e) =>
                  setCost((c) => ({ ...c, dailyBudgetUsd: Number(e.target.value) || 0 }))
                }
              />
              <label style={{ ...labelStyle, display: 'flex', alignItems: 'center', gap: 8, marginTop: 16 }}>
                <input
                  type="checkbox"
                  checked={cost.enablePromptCache}
                  onChange={(e) => setCost((c) => ({ ...c, enablePromptCache: e.target.checked }))}
                />
                プロンプトキャッシュ（Anthropic: tools/system/履歴の安定プレフィックスを再利用）
              </label>
              <label style={{ ...labelStyle, display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  type="checkbox"
                  checked={cost.logUsage}
                  onChange={(e) => setCost((c) => ({ ...c, logUsage: e.target.checked }))}
                />
                課金・レイテンシを usage.jsonl に記録
              </label>
              <p style={{ margin: '6px 0 0', fontSize: 11, color: '#6e6e6e' }}>
                既定の日次予算は $5。超過すると送信をブロックします（推定値ベース）。
              </p>

              <label style={labelStyle} htmlFor="max-subagents">
                並列 Subagent 上限（Task）
              </label>
              <input
                id="max-subagents"
                type="number"
                min={1}
                max={8}
                step={1}
                style={inputStyle}
                value={maxSubagents}
                onChange={(e) => setMaxSubagents(Number(e.target.value) || 3)}
              />
              <p style={{ margin: '6px 0 0', fontSize: 11, color: '#6e6e6e' }}>
                同時に動かす読取専用サブエージェント数（1〜8）
              </p>

              <label style={{ ...labelStyle, display: 'flex', alignItems: 'center', gap: 8, marginTop: 16 }}>
                <input
                  type="checkbox"
                  checked={autoMemory}
                  onChange={(e) => setAutoMemory(e.target.checked)}
                />
                Auto Memory（Agent 完了後に `.codex/memory/MEMORY.md` へ要約を追記）
              </label>
              <p style={{ margin: '4px 0 0', fontSize: 11, color: '#6e6e6e' }}>
                オプトイン。次回以降のセッションで memory が system に注入されます。
              </p>
            </>
          )}

          <div style={{ marginTop: 24, display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            {onCancel && (
              <button type="button" style={btnSecondary} onClick={onCancel}>閉じる</button>
            )}
            <button type="submit" style={btnPrimary} disabled={loading}>
              {saved ? '保存しました' : '保存'}
            </button>
          </div>
        </>
      )}
    </form>
  )
}

export function SettingsDialog({
  open,
  onClose,
  onSaved }: {
  open: boolean
  onClose: () => void
  onSaved?: () => void
}) {
  if (!open) return null

  return createPortal(
    <div
      style={overlayStyle}
      role="dialog"
      aria-modal="true"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <SettingsForm onSaved={onSaved} onCancel={onClose} />
    </div>,
    document.body,
  )
}

function GearIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
    </svg>
  )
}

export function SettingsButton({
  variant = 'icon',
  className = '' }: {
  variant?: 'icon' | 'text'
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const loadSettings = useAppStore((s) => s.loadSettings)

  return (
    <>
      <button
        type="button"
        title="設定"
        aria-label="設定"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation()
          setOpen(true)
        }}
        style={
          variant === 'text'
            ? { padding: '6px 12px', fontSize: 14, color: '#cccccc', backgroundColor: 'transparent', border: '1px solid #3c3c3c', borderRadius: 4, cursor: 'pointer' }
            : { display: 'flex', alignItems: 'center', justifyContent: 'center', width: 40, height: 40, color: '#cccccc', backgroundColor: 'transparent', border: 'none', borderRadius: 4, cursor: 'pointer' }
        }
        className={className}
      >
        {variant === 'text' ? '設定' : <GearIcon />}
      </button>
      <SettingsDialog open={open} onClose={() => setOpen(false)} onSaved={() => void loadSettings()} />
    </>
  )
}

export function useSettingsDialog() {
  const [open, setOpen] = useState(false)
  const loadSettings = useAppStore((s) => s.loadSettings)
  return {
    openSettings: () => setOpen(true),
    settingsDialog: (
      <SettingsDialog open={open} onClose={() => setOpen(false)} onSaved={() => void loadSettings()} />
    ) }
}
