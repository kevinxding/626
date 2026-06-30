import { useEffect, useState } from 'react'
import { MessagesSquare, RefreshCw, Settings } from 'lucide-react'
import {
  loadGatewayChannels,
  loadMcpServers,
  saveGatewayChannel,
  type GatewayChannelInput,
  type UiGatewayChannel,
  type UiMcpServer,
} from '../../backendApi'
import { settingsGroups } from './settingsNavigation'

const mcpServerStatusLabel = (server: UiMcpServer) => {
  if (server.status === 'configured') return 'Configured'
  if (server.status === 'missing') return 'Needs attention'
  return server.status
}

const mcpServerCommandLine = (server: UiMcpServer) =>
  [server.command, ...server.args].filter(Boolean).join(' ')

function McpSettingsContent() {
  const [servers, setServers] = useState<UiMcpServer[]>([])
  const [configPath, setConfigPath] = useState<string | undefined>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | undefined>()

  const refreshServers = () => {
    setLoading(true)
    setError(undefined)
    void loadMcpServers()
      .then((snapshot) => {
        setServers(snapshot?.servers ?? [])
        setConfigPath(snapshot?.configPath)
        if (!snapshot) {
          setError('MCP settings API is not available.')
        }
      })
      .catch((loadError) => {
        setError(loadError instanceof Error ? loadError.message : String(loadError))
        setServers([])
      })
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    let active = true

    void loadMcpServers()
      .then((snapshot) => {
        if (!active) return
        setServers(snapshot?.servers ?? [])
        setConfigPath(snapshot?.configPath)
        if (!snapshot) {
          setError('MCP settings API is not available.')
        }
      })
      .catch((loadError) => {
        if (!active) return
        setError(loadError instanceof Error ? loadError.message : String(loadError))
        setServers([])
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
    }
  }, [])

  return (
    <div className="settings-mcp-content">
      <div className="settings-mcp-header">
        <h1>MCP Servers</h1>
        <p>Real server configuration from the current workspace. Servers are connected during agent runs.</p>
        {configPath ? <div className="settings-mcp-config-path">{configPath}</div> : null}
      </div>

      <section className="settings-mcp-section" aria-label="MCP servers">
        <div className="settings-mcp-section-header">
          <h2>Servers</h2>
          <button className="settings-mcp-add" type="button" onClick={refreshServers} disabled={loading}>
            <RefreshCw size={15} />
            <span>{loading ? 'Refreshing' : 'Refresh'}</span>
          </button>
        </div>

        <div className="settings-mcp-table">
          {loading ? <div className="settings-mcp-empty">Loading MCP servers...</div> : null}
          {!loading && error ? <div className="settings-mcp-empty warning">{error}</div> : null}
          {!loading && !error && servers.length === 0 ? (
            <div className="settings-mcp-empty">No MCP servers configured.</div>
          ) : null}
          {!loading && !error
            ? servers.map((server) => (
                <div className="settings-mcp-row" key={server.id}>
                  <div className="settings-mcp-main">
                    <div className="settings-mcp-title-row">
                      <span className="settings-mcp-name">{server.name}</span>
                      <span className={`settings-mcp-status ${server.status === 'configured' ? 'ok' : 'warning'}`}>
                        {mcpServerStatusLabel(server)}
                      </span>
                    </div>
                    <div className="settings-mcp-command">{mcpServerCommandLine(server)}</div>
                    <div className="settings-mcp-meta">
                      <span>{server.messageFormat ?? 'content-length'}</span>
                      <span>{server.startupTimeoutSec ?? 10}s startup</span>
                      {server.commandCheck?.kind ? <span>{server.commandCheck.kind}</span> : null}
                      {server.entryCheck?.ok === true ? <span>entry ok</span> : null}
                      {server.entryCheck?.ok === false ? <span>entry missing</span> : null}
                    </div>
                  </div>
                  <div className="settings-mcp-row-actions">
                    <button
                      className="settings-mcp-gear"
                      type="button"
                      aria-label={`${server.name} settings`}
                      title={server.commandCheck?.message ?? server.entryCheck?.message ?? 'Configured MCP server'}
                    >
                      <Settings size={15} />
                    </button>
                    <span
                      className={`settings-mcp-switch ${server.enabled ? 'checked' : ''}`}
                      role="switch"
                      aria-checked={server.enabled}
                      aria-label={`${server.name} configured`}
                    >
                      <span />
                    </span>
                  </div>
                </div>
              ))
            : null}
        </div>
      </section>
    </div>
  )
}

type GatewayChannelFormState = {
  appId: string
  appSecret: string
  allowedUsersText: string
  allowAllUsers: boolean
  allowGroupMessages: boolean
  groupSessionsPerUser: boolean
  enabled: boolean
}

const gatewayFormFromChannel = (channel?: UiGatewayChannel): GatewayChannelFormState => ({
  appId: channel?.appId ?? '',
  appSecret: '',
  allowedUsersText: channel?.allowedUsers?.join('\n') ?? '',
  allowAllUsers: Boolean(channel?.allowAllUsers),
  allowGroupMessages: Boolean(channel?.allowGroupMessages),
  groupSessionsPerUser: channel?.groupSessionsPerUser !== false,
  enabled: channel?.enabled !== false,
})

function DeviceSyncSettingsContent() {
  const [channels, setChannels] = useState<UiGatewayChannel[]>([])
  const [form, setForm] = useState<GatewayChannelFormState>(() => gatewayFormFromChannel())
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState<string | undefined>()
  const activeChannel = channels.find((channel) => channel.id === 'feishu')

  const refreshChannels = async () => {
    const rows = (await loadGatewayChannels()) ?? []
    setChannels(rows)
    setForm(gatewayFormFromChannel(rows.find((channel) => channel.id === 'feishu')))
  }

  useEffect(() => {
    let alive = true
    setLoading(true)
    void loadGatewayChannels()
      .then((rows) => {
        if (!alive) return
        const nextRows = rows ?? []
        setChannels(nextRows)
        setForm(gatewayFormFromChannel(nextRows.find((channel) => channel.id === 'feishu')))
      })
      .catch((error) => {
        if (alive) setStatus(error instanceof Error ? error.message : String(error))
      })
      .finally(() => {
        if (alive) setLoading(false)
      })

    return () => {
      alive = false
    }
  }, [])

  const updateForm = <K extends keyof GatewayChannelFormState>(key: K, value: GatewayChannelFormState[K]) => {
    setForm((current) => ({ ...current, [key]: value }))
    setStatus(undefined)
  }

  const saveFeishu = async () => {
    if (saving) return
    if (!form.appId.trim()) {
      setStatus('Feishu App ID is required.')
      return
    }
    if (!form.appSecret.trim() && !activeChannel?.appSecretSet) {
      setStatus('Feishu App Secret is required.')
      return
    }

    const input: GatewayChannelInput = {
      id: 'feishu',
      kind: 'feishu',
      enabled: form.enabled,
      domain: 'feishu',
      appId: form.appId.trim(),
      appSecret: form.appSecret.trim(),
      allowedUsers: form.allowedUsersText,
      allowAllUsers: form.allowAllUsers,
      allowGroupMessages: form.allowGroupMessages,
      groupSessionsPerUser: form.groupSessionsPerUser,
    }

    setSaving(true)
    try {
      const saved = await saveGatewayChannel(input)
      if (!saved) {
        setStatus('Save failed. Check backend status.')
        return
      }
      setStatus('Saved. Gateway will connect automatically if it is running.')
      await refreshChannels()
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="settings-mcp-content device-sync-content">
      <div className="settings-mcp-header">
        <h1>手机到电脑</h1>
        <p>Configure a mobile chat entry point for the local Pando Agent gateway.</p>
      </div>

      <div className="device-sync-layout">
        <section className="device-sync-provider-list" aria-label="Device sync providers">
          <button className="device-sync-provider active" type="button">
            <MessagesSquare size={17} />
            <span>
              <strong>Feishu</strong>
              <small>{activeChannel?.status ?? (activeChannel?.appSecretSet ? 'configured' : 'not configured')}</small>
            </span>
          </button>
        </section>

        <section className="device-sync-form" aria-label="Feishu connection">
          <div className="device-sync-form-head">
            <div>
              <h2>Feishu connection</h2>
              <p>Use a Feishu self-built app. The gateway uses the official long-connection SDK to receive messages.</p>
            </div>
            <span className={`provider-status-pill ${activeChannel?.status === 'connected' ? 'connected' : ''}`}>
              {loading ? 'loading' : activeChannel?.status ?? 'idle'}
            </span>
          </div>

          <div className="provider-form-grid device-sync-grid">
            <label className="provider-field provider-field-wide">
              <span>App ID</span>
              <input value={form.appId} placeholder="cli_xxx" onChange={(event) => updateForm('appId', event.target.value)} />
            </label>
            <label className="provider-field provider-field-wide">
              <span>App Secret</span>
              <input
                type="password"
                value={form.appSecret}
                placeholder={activeChannel?.appSecretSet ? 'Saved. Leave blank to keep unchanged.' : 'app secret'}
                onChange={(event) => updateForm('appSecret', event.target.value)}
              />
            </label>
            <label className="provider-field provider-field-wide">
              <span>Allowed Feishu users</span>
              <textarea
                value={form.allowedUsersText}
                placeholder="open_id, user_id, or union_id. One per line."
                onChange={(event) => updateForm('allowedUsersText', event.target.value)}
              />
            </label>
          </div>

          <div className="device-sync-toggles">
            <label><input type="checkbox" checked={form.enabled} onChange={(event) => updateForm('enabled', event.target.checked)} /> Enabled</label>
            <label><input type="checkbox" checked={form.allowAllUsers} onChange={(event) => updateForm('allowAllUsers', event.target.checked)} /> Allow all users</label>
            <label><input type="checkbox" checked={form.allowGroupMessages} onChange={(event) => updateForm('allowGroupMessages', event.target.checked)} /> Allow group messages</label>
            <label><input type="checkbox" checked={form.groupSessionsPerUser} onChange={(event) => updateForm('groupSessionsPerUser', event.target.checked)} /> Group sessions per user</label>
          </div>

          {activeChannel?.error ? <div className="device-sync-status failed">{activeChannel.error}</div> : null}
          {status ? <div className="device-sync-status">{status}</div> : null}

          <div className="provider-actions-inline">
            <button className="provider-primary-action" type="button" onClick={saveFeishu} disabled={saving}>
              {saving ? 'Saving...' : 'Save and connect'}
            </button>
            <button className="provider-secondary-action" type="button" onClick={refreshChannels} disabled={loading || saving}>
              Refresh status
            </button>
          </div>
        </section>
      </div>
    </div>
  )
}

function SettingsWorkspace({ activeSetting }: { activeSetting: string }) {
  return (
    <main className="settings-workspace" aria-label="Settings">
      <section className={`settings-workspace-shell ${activeSetting === 'mcp' || activeSetting === 'device-sync' ? 'mcp-settings-shell' : ''}`}>
        {activeSetting === 'device-sync' ? (
          <DeviceSyncSettingsContent />
        ) : activeSetting === 'mcp' ? (
          <McpSettingsContent />
        ) : (
          <div className="settings-coming-soon">
            <Settings size={28} strokeWidth={1.7} />
            <h1>{settingsGroups.flatMap((group) => group.items).find((item) => item.id === activeSetting)?.label ?? 'Settings'}</h1>
            <p>This settings page is not wired yet.</p>
          </div>
        )}
      </section>
    </main>
  )
}

export { SettingsWorkspace }
