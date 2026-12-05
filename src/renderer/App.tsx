import React, { useState, useEffect, useRef } from 'react';
import { TitleBar } from './components/TitleBar';
import { Sidebar, NavTab } from './components/Sidebar';
import { HostList } from './components/HostManager/HostList';
import { TerminalView, TerminalSession } from './components/Terminal/TerminalView';
import { SFTPView } from './components/SFTP/SFTPView';
import { SyncView } from './components/CloudSync/SyncView';
import { SettingsView } from './components/Settings/SettingsView';
import { UpdateModal } from './components/Updater/UpdateModal';
import { QuickConnectModal } from './components/Common/QuickConnectModal';
import { AppDataPayload, CloudSyncConfig, HostConfig, HostGroup, CommandSnippet, AppSettings, UpdateInfo } from '@shared/types';

export const App: React.FC = () => {
  const [currentTab, setCurrentTab] = useState<NavTab>('hosts');
  const [appData, setAppData] = useState<AppDataPayload>({
    version: __APP_VERSION__,
    updatedAt: Date.now(),
    hosts: [],
    groups: [],
    snippets: [],
    settings: {
      theme: 'cosmo-light',
      fontSize: 14,
      fontFamily: "'JetBrains Mono', monospace",
      cursorBlink: true,
      scrollback: 5000,
    },
  });

  const [syncConfig, setSyncConfig] = useState<CloudSyncConfig>({
    workerUrl: '',
    token: '',
    autoSync: false,
  });

  const [sessions, setSessions] = useState<TerminalSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [sftpTargetHost, setSftpTargetHost] = useState<HostConfig | null>(null);

  // Track SSH close IPC listener cleanups to prevent memory leaks
  const closeCleanupsRef = useRef<Map<string, () => void>>(new Map());

  // Updater & Quick Connect State
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [isUpdateModalOpen, setIsUpdateModalOpen] = useState(false);
  const [isQuickConnectOpen, setIsQuickConnectOpen] = useState(false);

  // Global keyboard shortcuts: Ctrl+K (Quick Connect) & Ctrl+Tab / Ctrl+Shift+Tab (Terminal tab cycling)
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsQuickConnectOpen((prev) => !prev);
        return;
      }

      if (e.ctrlKey && !e.altKey && !e.metaKey && e.key === 'Tab') {
        if (currentTab === 'terminal' && sessions.length > 1) {
          e.preventDefault();
          const curIdx = sessions.findIndex((s) => s.id === activeSessionId);
          const safeIdx = curIdx >= 0 ? curIdx : 0;
          const nextIdx = e.shiftKey
            ? (safeIdx - 1 + sessions.length) % sessions.length
            : (safeIdx + 1) % sessions.length;
          setActiveSessionId(sessions[nextIdx].id);
        }
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [currentTab, sessions, activeSessionId]);

  // Load initial store data
  useEffect(() => {
    async function init() {
      try {
        const data = await window.cosmossh.store.getData();
        if (data) {
          setAppData(data);
        }
        const sync = await window.cosmossh.store.getSyncConfig();
        if (sync) {
          setSyncConfig(sync);
        }
      } catch (e) {
        console.error('Failed to load local store:', e);
      }
    }
    init();

    // Quietly check for updates in background and prompt user if a newer version is available
    const timer = setTimeout(async () => {
      try {
        const info = await window.cosmossh.updater.checkUpdate();
        if (info && info.hasUpdate) {
          setUpdateInfo(info);
          setIsUpdateModalOpen(true);
        }
      } catch {
        // ignore network error
      }
    }, 2500);

    return () => {
      clearTimeout(timer);
      closeCleanupsRef.current.forEach((cleanup) => cleanup());
      closeCleanupsRef.current.clear();
    };
  }, []);

  const openSSHConnection = async (sessionId: string, host: HostConfig) => {
    // Cleanup any previous close listener for this sessionId
    closeCleanupsRef.current.get(sessionId)?.();

    // Attach close listener BEFORE initiating connect so early disconnects are never missed
    const cleanupClose = window.cosmossh.ssh.onClose(sessionId, () => {
      setSessions((prev) =>
        prev.map((s) => (s.id === sessionId ? { ...s, connected: false, connecting: false } : s))
      );
    });
    closeCleanupsRef.current.set(sessionId, cleanupClose);

    // Wait two animation frames so TerminalView mounts xterm & attaches ssh.onData before MOTD arrives
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    );

    try {
      const res = await window.cosmossh.ssh.connect(sessionId, host, 24, 80);
      if (res.success) {
        setSessions((prev) =>
          prev.map((s) =>
            s.id === sessionId ? { ...s, connected: true, connecting: false, error: undefined } : s
          )
        );
      } else {
        setSessions((prev) =>
          prev.map((s) =>
            s.id === sessionId ? { ...s, connected: false, connecting: false, error: res.error } : s
          )
        );
      }
    } catch (err: any) {
      setSessions((prev) =>
        prev.map((s) =>
          s.id === sessionId ? { ...s, connected: false, connecting: false, error: err.message } : s
        )
      );
    }
  };

  // SSH Actions
  const handleConnectSSH = async (host: HostConfig) => {
    const hostSessions = sessions.filter((s) => s.host.id === host.id);
    const sessionCount = hostSessions.length;
    const sessionTitle = sessionCount > 0 ? `${host.name} #${sessionCount + 1}` : host.name;

    const sessionId = `ssh_${host.id}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const newSession: TerminalSession = {
      id: sessionId,
      host,
      title: sessionTitle,
      connected: false,
      connecting: true,
    };

    setSessions((prev) => [...prev, newSession]);
    setActiveSessionId(sessionId);
    setCurrentTab('terminal');

    await openSSHConnection(sessionId, host);
  };

  const handleReconnectSession = async (sessionId: string) => {
    const target = sessions.find((s) => s.id === sessionId);
    if (!target || target.connecting) return;

    // Always resolve latest saved host config so edited password/port/IP takes effect on reconnect
    const latestHost = appData.hosts.find((h) => h.id === target.host.id) || target.host;

    setSessions((prev) =>
      prev.map((s) =>
        s.id === sessionId ? { ...s, host: latestHost, connected: false, connecting: true, error: undefined } : s
      )
    );

    await openSSHConnection(sessionId, latestHost);
  };

  const handleCloseSession = async (sessionId: string) => {
    closeCleanupsRef.current.get(sessionId)?.();
    closeCleanupsRef.current.delete(sessionId);

    await window.cosmossh.ssh.disconnect(sessionId);
    setSessions((prev) => {
      const remaining = prev.filter((s) => s.id !== sessionId);
      if (activeSessionId === sessionId) {
        setActiveSessionId(remaining[remaining.length - 1]?.id || null);
      }
      return remaining;
    });
  };

  const handleOpenSFTP = (host: HostConfig) => {
    setSftpTargetHost(host);
    setCurrentTab('sftp');
  };

  // Host Store Actions
  const handleSaveHost = async (host: HostConfig) => {
    const updatedHosts = await window.cosmossh.store.saveHost(host);
    setAppData((prev) => ({ ...prev, hosts: updatedHosts }));
  };

  const handleDeleteHost = async (id: string) => {
    const updatedHosts = await window.cosmossh.store.deleteHost(id);
    setAppData((prev) => ({ ...prev, hosts: updatedHosts }));
  };

  const handleSaveGroups = async (groups: HostGroup[]) => {
    const updated = await window.cosmossh.store.setData({ groups });
    setAppData(updated);
  };

  const handleDeleteGroup = async (groupId: string) => {
    const remainingGroups = appData.groups.filter((g) => g.id !== groupId);
    const fallbackGroupId = remainingGroups[0]?.id || 'default';
    const updatedHosts = appData.hosts.map((h) =>
      h.groupId === groupId ? { ...h, groupId: fallbackGroupId } : h
    );
    const updated = await window.cosmossh.store.setData({
      groups: remainingGroups,
      hosts: updatedHosts,
    });
    setAppData(updated);
  };

  // Sync Store Actions
  const handleSaveSyncConfig = async (config: CloudSyncConfig) => {
    const saved = await window.cosmossh.store.setSyncConfig(config);
    setSyncConfig(saved);
  };

  const handleUpdateAppData = async (partial: Partial<AppDataPayload>) => {
    const updated = await window.cosmossh.store.setData(partial);
    setAppData(updated);
  };

  const handleSaveSettings = async (settings: AppSettings) => {
    const updated = await window.cosmossh.store.setData({ settings });
    setAppData(updated);
  };

  const handleSaveSnippets = async (snippets: CommandSnippet[]) => {
    const updated = await window.cosmossh.store.setData({ snippets });
    setAppData(updated);
  };

  // Sync theme attribute on document root for CSS variables
  useEffect(() => {
    const isLight = appData.settings.theme === 'cosmo-light';
    document.documentElement.dataset.theme = isLight ? 'light' : 'dark';
  }, [appData.settings.theme]);

  const handleToggleTheme = () => {
    const nextTheme = appData.settings.theme === 'cosmo-light' ? 'cosmo-dark' : 'cosmo-light';
    handleSaveSettings({ ...appData.settings, theme: nextTheme });
  };

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-cosmo-950 font-sans text-slate-100">
      {/* Sleek Custom Frameless Titlebar */}
      <TitleBar
        isLight={appData.settings.theme === 'cosmo-light'}
        onToggleTheme={handleToggleTheme}
        onOpenQuickConnect={() => setIsQuickConnectOpen(true)}
      />

      {/* Main Body Container */}
      <div className="flex-1 flex overflow-hidden">
        {/* Left Sidebar */}
        <Sidebar
          currentTab={currentTab}
          onSelectTab={setCurrentTab}
          activeSessionCount={sessions.filter((s) => s.connected).length}
          updateInfo={updateInfo}
          onOpenUpdater={() => setIsUpdateModalOpen(true)}
        />

        {/* Main Content Area */}
        <main className="flex-1 flex flex-col h-full overflow-hidden relative">
          <div className={`flex-1 flex flex-col h-full overflow-hidden ${currentTab === 'hosts' ? '' : 'hidden'}`}>
            <HostList
              hosts={appData.hosts}
              groups={appData.groups}
              onSaveHost={handleSaveHost}
              onDeleteHost={handleDeleteHost}
              onSaveGroups={handleSaveGroups}
              onDeleteGroup={handleDeleteGroup}
              onConnectSSH={handleConnectSSH}
              onOpenSFTP={handleOpenSFTP}
            />
          </div>

          <div className={`flex-1 flex flex-col h-full overflow-hidden ${currentTab === 'terminal' ? '' : 'hidden'}`}>
            <TerminalView
              isVisible={currentTab === 'terminal'}
              sessions={sessions}
              activeSessionId={activeSessionId}
              onSelectSession={setActiveSessionId}
              onCloseSession={handleCloseSession}
              onReconnectSession={handleReconnectSession}
              onNewSessionClick={() => setCurrentTab('hosts')}
              onNewSessionForHost={handleConnectSSH}
              onOpenSFTP={handleOpenSFTP}
              snippets={appData.snippets}
              onSaveSnippets={handleSaveSnippets}
              settings={appData.settings}
              onUpdateSettings={handleSaveSettings}
            />
          </div>

          <div className={`flex-1 flex flex-col h-full overflow-hidden ${currentTab === 'sftp' ? '' : 'hidden'}`}>
            <SFTPView
              isVisible={currentTab === 'sftp'}
              hosts={appData.hosts}
              initialHost={sftpTargetHost}
            />
          </div>

          <div className={`flex-1 flex flex-col h-full overflow-hidden ${currentTab === 'sync' ? '' : 'hidden'}`}>
            <SyncView
              syncConfig={syncConfig}
              onSaveSyncConfig={handleSaveSyncConfig}
              appData={appData}
              onUpdateAppData={handleUpdateAppData}
            />
          </div>

          <div className={`flex-1 flex flex-col h-full overflow-hidden ${currentTab === 'settings' ? '' : 'hidden'}`}>
            <SettingsView
              settings={appData.settings}
              onSaveSettings={handleSaveSettings}
              appData={appData}
              onImportData={handleUpdateAppData}
              onOpenUpdater={(info) => {
                if (info) setUpdateInfo(info);
                setIsUpdateModalOpen(true);
              }}
              updateInfo={updateInfo}
            />
          </div>
        </main>
      </div>

      {/* Version Updater Modal */}
      <UpdateModal
        isOpen={isUpdateModalOpen}
        onClose={() => setIsUpdateModalOpen(false)}
        updateInfo={updateInfo}
      />

      {/* Global Quick Connect Palette (Ctrl+K) */}
      <QuickConnectModal
        isOpen={isQuickConnectOpen}
        onClose={() => setIsQuickConnectOpen(false)}
        hosts={appData.hosts}
        groups={appData.groups}
        onConnectSSH={handleConnectSSH}
        onOpenSFTP={handleOpenSFTP}
      />
    </div>
  );
};

export default App;
