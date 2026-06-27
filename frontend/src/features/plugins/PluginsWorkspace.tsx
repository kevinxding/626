import { useState } from 'react'
import { PackagePlus } from 'lucide-react'

const pluginTabs = ['Plugins', 'Skills', 'MCP']

function PluginsWorkspace() {
  const [activeTab, setActiveTab] = useState(pluginTabs[0])

  return (
    <main className="plugins-workspace" aria-label="Plugins">
      <section className="plugins-workspace-shell">
        <header className="plugins-topbar">
          <nav className="plugins-tabs" aria-label="Plugin sections">
            {pluginTabs.map((tab) => (
              <button
                className={activeTab === tab ? 'plugins-tab active' : 'plugins-tab'}
                type="button"
                onClick={() => setActiveTab(tab)}
                key={tab}
              >
                {tab}
              </button>
            ))}
          </nav>
        </header>
        <div className="plugins-coming-soon">
          <PackagePlus size={30} strokeWidth={1.7} />
          <h1>Plugin workspace</h1>
          <p>Installed plugins and skills will appear here.</p>
        </div>
      </section>
    </main>
  )
}

export { PluginsWorkspace }
