import { useEffect, useState } from 'react'
import { RefreshCw, Settings } from 'lucide-react'
import { loadMcpServers, type UiMcpServer } from '../../backendApi'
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

function SettingsWorkspace({ activeSetting }: { activeSetting: string }) {
  return (
    <main className="settings-workspace" aria-label="Settings">
      <section className={`settings-workspace-shell ${activeSetting === 'mcp' ? 'mcp-settings-shell' : ''}`}>
        {activeSetting === 'mcp' ? (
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
