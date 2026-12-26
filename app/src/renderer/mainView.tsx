import type { Room } from "@bot-tavern/protocol";
import type { Plugin, PluginContext } from "../plugins/index.js";

export interface MainTabs {
  plugins: readonly Plugin[];
  active: Plugin | null;
  scopedToProject: boolean;
}

export function resolveMainTabs({
  projectPlugins,
  chatsPlugin,
  projectTabId,
  viewingStandaloneRoom,
  isUnassigned,
}: {
  projectPlugins: readonly Plugin[];
  chatsPlugin?: Plugin;
  projectTabId: string;
  viewingStandaloneRoom: boolean;
  isUnassigned: boolean;
}): MainTabs {
  const standaloneView = viewingStandaloneRoom || isUnassigned;
  const plugins =
    standaloneView && chatsPlugin && !projectPlugins.some((p) => p.id === "chats")
      ? [chatsPlugin, ...projectPlugins]
      : projectPlugins;
  const active = plugins.find((p) => p.id === projectTabId) ?? plugins[0] ?? null;
  return {
    plugins,
    active,
    scopedToProject: !standaloneView,
  };
}

export interface MainViewProps {
  connected: boolean;
  hasSelectedProject: boolean;
  tabs: MainTabs;
  activeGlobalPlugin: Plugin | null;
  rooms: Room[];
  buildContext(plugin: Plugin): PluginContext;
  onSelectProjectTab(pluginId: string): void;
}

export function MainView({
  connected,
  hasSelectedProject,
  tabs,
  activeGlobalPlugin,
  rooms,
  buildContext,
  onSelectProjectTab,
}: MainViewProps) {
  if (activeGlobalPlugin) {
    return <activeGlobalPlugin.Panel context={buildContext(activeGlobalPlugin)} />;
  }
  if (!hasSelectedProject && tabs.scopedToProject && tabs.plugins.length === 0) {
    return <div className="placeholder">{connected ? "Start an agent in a project directory to open a room." : "Not connected to a hub."}</div>;
  }
  const contextFor = (plugin: Plugin): PluginContext => {
    const base = buildContext(plugin);
    return tabs.scopedToProject ? base : { ...base, project: null, rooms };
  };
  return (
    <>
      {tabs.plugins.length > 0 && (
        <div className="plugin-tabs" role="tablist" aria-label="Project plugins">
          {tabs.plugins.map((p) => (
            <button
              key={p.id}
              type="button"
              role="tab"
              aria-selected={p.id === tabs.active?.id}
              className={`plugin-tab${p.id === tabs.active?.id ? " active" : ""}`}
              onClick={() => onSelectProjectTab(p.id)}
            >
              {p.title}
            </button>
          ))}
        </div>
      )}
      {tabs.active ? (
        <tabs.active.Panel context={contextFor(tabs.active)} />
      ) : (
        <div className="placeholder">Enable a plugin in Plugins to view this project.</div>
      )}
    </>
  );
}
