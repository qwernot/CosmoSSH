import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Search, Terminal, FolderSync, Server, CornerDownLeft, X } from 'lucide-react';
import { HostConfig, HostGroup } from '@shared/types';

interface QuickConnectModalProps {
  isOpen: boolean;
  onClose: () => void;
  hosts: HostConfig[];
  groups: HostGroup[];
  onConnectSSH: (host: HostConfig) => void;
  onOpenSFTP: (host: HostConfig) => void;
}

export const QuickConnectModal: React.FC<QuickConnectModalProps> = ({
  isOpen,
  onClose,
  hosts,
  groups,
  onConnectSSH,
  onOpenSFTP,
}) => {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const filteredHosts = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return hosts;
    return hosts.filter((h) => {
      const groupName = groups.find((g) => g.id === h.groupId)?.name?.toLowerCase() || '';
      return (
        h.name.toLowerCase().includes(q) ||
        h.host.toLowerCase().includes(q) ||
        h.username.toLowerCase().includes(q) ||
        groupName.includes(q) ||
        h.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [hosts, groups, query]);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [isOpen]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  if (!isOpen) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => (filteredHosts.length > 0 ? (prev + 1) % filteredHosts.length : 0));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) =>
        filteredHosts.length > 0 ? (prev - 1 + filteredHosts.length) % filteredHosts.length : 0
      );
      return;
    }
    if (e.key === 'Enter' && filteredHosts[selectedIndex]) {
      e.preventDefault();
      const host = filteredHosts[selectedIndex];
      onClose();
      if (e.shiftKey) {
        onOpenSFTP(host);
      } else {
        onConnectSSH(host);
      }
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-start justify-center pt-[12vh] p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-cosmo-900 border border-cosmo-700 rounded-2xl shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      >
        {/* Search Input Header */}
        <div className="px-4 py-3.5 border-b border-cosmo-800 flex items-center gap-3 bg-cosmo-950/60">
          <Search className="w-4 h-4 text-cosmo-cyan shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索服务器名称、IP、用户名、分组或标签..."
            className="flex-1 bg-transparent text-sm text-slate-100 placeholder-slate-500 focus:outline-none"
          />
          <kbd className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-cosmo-800 text-slate-400 border border-cosmo-700">
            ESC
          </kbd>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-cosmo-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Host Results */}
        <div className="max-h-80 overflow-y-auto p-2 space-y-1">
          {filteredHosts.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              {hosts.length === 0 ? '还没有配置服务器，请先在服务器列表中添加' : '未找到匹配的服务器'}
            </div>
          ) : (
            filteredHosts.map((host, idx) => {
              const isSelected = idx === selectedIndex;
              const group = groups.find((g) => g.id === host.groupId);
              return (
                <div
                  key={host.id}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => {
                    onClose();
                    onConnectSSH(host);
                  }}
                  className={`px-3 py-2.5 rounded-xl flex items-center justify-between gap-3 cursor-pointer transition-colors border ${
                    isSelected
                      ? 'bg-cosmo-800 border-cosmo-cyan/40'
                      : 'border-transparent hover:bg-cosmo-850'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className="w-8 h-8 rounded-lg flex items-center justify-center text-white shrink-0 shadow-sm"
                      style={{ backgroundColor: host.color || '#4facfe' }}
                    >
                      <Server className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-slate-100 truncate">{host.name}</span>
                        {group && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-cosmo-950 border border-cosmo-800 text-slate-400 shrink-0">
                            {group.name}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-slate-400 truncate">
                        {host.username}@{host.host}:{host.port || 22}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onClose();
                        onConnectSSH(host);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-cosmo-950 hover:bg-cosmo-700 text-cosmo-cyan text-[11px] font-medium flex items-center gap-1 border border-cosmo-cyan/30 cursor-pointer"
                      title="连接 SSH 终端 (Enter)"
                    >
                      <Terminal className="w-3 h-3" /> 终端
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onClose();
                        onOpenSFTP(host);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-cosmo-950 hover:bg-cosmo-700 text-slate-300 text-[11px] font-medium flex items-center gap-1 border border-cosmo-700 cursor-pointer"
                      title="打开 SFTP (Shift+Enter)"
                    >
                      <FolderSync className="w-3 h-3 text-cosmo-accent" /> SFTP
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer Hints */}
        <div className="px-4 py-2 border-t border-cosmo-800 bg-cosmo-950/50 flex items-center justify-between text-[11px] text-slate-500 font-mono">
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1">
              <CornerDownLeft className="w-3 h-3" /> Enter 连接终端
            </span>
            <span>Shift+Enter 打开 SFTP</span>
          </div>
          <span>↑↓ 选择</span>
        </div>
      </div>
    </div>
  );
};
