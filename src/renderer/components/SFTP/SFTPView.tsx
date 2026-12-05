import React, { useState, useEffect, useRef } from 'react';
import {
  FolderSync,
  Folder,
  File,
  ArrowUp,
  Home,
  RefreshCw,
  Upload,
  FolderPlus,
  FilePlus,
  Download,
  Edit3,
  Trash2,
  FileCode,
  Monitor,
  Columns,
  CheckCircle2,
  AlertCircle,
  Shield,
  Search,
  Eye,
  EyeOff,
  X,
  ChevronRight,
} from 'lucide-react';
import { HostConfig, SFTPFileItem, TransferQueueItem } from '@shared/types';
import { formatBytes, formatDate, formatPermissions } from '../../utils/format';
import { FileEditorModal } from './FileEditorModal';
import { ChmodModal } from './ChmodModal';
import { TransferQueue } from './TransferQueue';
import { LocalFilePane } from './LocalFilePane';
import { InputDialog, ConfirmDialog } from '../Common/DialogModal';

interface SFTPViewProps {
  isVisible: boolean;
  hosts: HostConfig[];
  initialHost?: HostConfig | null;
}

type InputDialogMode =
  | { type: 'mkdir' }
  | { type: 'newfile' }
  | { type: 'rename'; item: SFTPFileItem }
  | null;

export const SFTPView: React.FC<SFTPViewProps> = ({ isVisible, hosts, initialHost }) => {
  const [selectedHostId, setSelectedHostId] = useState<string>(initialHost?.id || hosts[0]?.id || '');
  const [currentPath, setCurrentPath] = useState<string>('/');
  const [pathInput, setPathInput] = useState<string>('/');
  const [files, setFiles] = useState<SFTPFileItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const loadedHostIdRef = useRef<string | null>(null);

  // Dual-Pane Mode
  const [isDualPane, setIsDualPane] = useState<boolean>(true);
  const [localPath, setLocalPath] = useState<string>('');
  const [localRefreshTrigger, setLocalRefreshTrigger] = useState<number>(0);
  const [specialDirs, setSpecialDirs] = useState<{ desktop: string; downloads: string; home: string }>({
    desktop: '',
    downloads: '',
    home: '',
  });

  // Drag & Drop State (Desktop Drag-in & Local Pane Drag-in)
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const dragCounter = useRef(0);

  // Custom Dialogs & Toast
  const [inputDialog, setInputDialog] = useState<InputDialogMode>(null);
  const [deletingItem, setDeletingItem] = useState<SFTPFileItem | null>(null);
  const [chmodTarget, setChmodTarget] = useState<SFTPFileItem | null>(null);
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // Remote Filter, Hidden Files & Multi-Select
  const [searchFilter, setSearchFilter] = useState('');
  const [showHidden, setShowHidden] = useState(true);
  const [selectedNames, setSelectedNames] = useState<Set<string>>(new Set());

  // Editor Modal
  const [editingFile, setEditingFile] = useState<{ path: string; content: string } | null>(null);
  const [editorLoading, setEditorLoading] = useState(false);

  // Transfer Queue
  const [transfers, setTransfers] = useState<TransferQueueItem[]>([]);
  const [isQueueOpen, setIsQueueOpen] = useState(true);

  const selectedHost = hosts.find((h) => h.id === selectedHostId) || initialHost || null;
  const sessionId = selectedHost ? `sftp_${selectedHost.id}` : '';

  const showToast = (type: 'success' | 'error', text: string) => {
    setToast({ type, text });
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, 3500);
  };

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Auto-select first host once hosts load asynchronously
  useEffect(() => {
    if (!selectedHostId && hosts.length > 0) {
      setSelectedHostId(hosts[0].id);
    }
  }, [hosts, selectedHostId]);

  useEffect(() => {
    if (initialHost) {
      setSelectedHostId(initialHost.id);
    }
  }, [initialHost]);

  useEffect(() => {
    window.cosmossh.localFs
      .getSpecialDirs()
      .then((dirs) => {
        setSpecialDirs(dirs);
        if (dirs.desktop && !localPath) {
          setLocalPath(dirs.desktop);
        }
      })
      .catch(console.error);
  }, []);

  // Load root '/' only when SFTP tab is visible and host changes (avoids unwanted SSH connection on app startup)
  useEffect(() => {
    if (!isVisible || !selectedHost) return;
    if (loadedHostIdRef.current !== selectedHost.id) {
      loadedHostIdRef.current = selectedHost.id;
      setCurrentPath('/');
      setPathInput('/');
      loadDirectory('/', selectedHost);
    }
  }, [isVisible, selectedHost?.id]);

  const loadDirectory = async (targetPath: string, hostOverride?: HostConfig) => {
    const host = hostOverride || selectedHost;
    if (!host) return;
    const sid = `sftp_${host.id}`;
    setLoading(true);
    setError(null);

    try {
      const res = await window.cosmossh.sftp.list(sid, host, targetPath);
      if (res.success && res.data) {
        setCurrentPath(res.data.path);
        setPathInput(res.data.path);
        setFiles(res.data.files);
        setSelectedNames(new Set());
      } else {
        setError(res.error || '无法读取目录');
      }
    } catch (err: any) {
      setError(err.message || '连接 SFTP 异常');
    } finally {
      setLoading(false);
    }
  };

  const handleNavigate = (newPath: string) => {
    loadDirectory(newPath);
  };

  const handleGoUp = () => {
    if (currentPath === '/' || currentPath === '') return;
    const parts = currentPath.split('/').filter(Boolean);
    parts.pop();
    const upPath = '/' + parts.join('/');
    loadDirectory(upPath);
  };

  const handleOpenFileOrDir = async (item: SFTPFileItem) => {
    const fullPath = currentPath === '/' ? `/${item.name}` : `${currentPath}/${item.name}`;

    if (item.type === 'd') {
      handleNavigate(fullPath);
    } else {
      if (!selectedHost) return;
      if (item.size > 2 * 1024 * 1024) {
        showToast('error', `文件 "${item.name}" 超过 2 MB，请直接下载到本地查看`);
        return;
      }
      setEditorLoading(true);
      try {
        const res = await window.cosmossh.sftp.readFile(sessionId, selectedHost, fullPath);
        if (res.success && res.content !== undefined) {
          setEditingFile({ path: fullPath, content: res.content });
        } else {
          showToast('error', res.error || '无法打开文件（可能是二进制文件或权限不足）');
        }
      } catch (err: any) {
        showToast('error', '读取文件失败: ' + err.message);
      } finally {
        setEditorLoading(false);
      }
    }
  };

  const handleSaveEditedFile = async (newContent: string) => {
    if (!editingFile || !selectedHost) return;
    const res = await window.cosmossh.sftp.writeFile(sessionId, selectedHost, editingFile.path, newContent);
    if (!res.success) {
      throw new Error(res.error || '保存失败');
    }
    loadDirectory(currentPath);
  };

  const uploadLocalFiles = async (filePaths: string[], targetDirPath: string = currentPath) => {
    if (!selectedHost || !filePaths || filePaths.length === 0) return;

    for (const localFilePath of filePaths) {
      const filename = localFilePath.split(/[\/\\]/).pop() || 'upload';
      const remotePath = targetDirPath === '/' ? `/${filename}` : `${targetDirPath}/${filename}`;
      const transferId = `trans_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

      const newItem: TransferQueueItem = {
        id: transferId,
        type: 'upload',
        localPath: localFilePath,
        remotePath,
        filename,
        totalSize: 100,
        transferredSize: 0,
        status: 'transferring',
      };

      setTransfers((prev) => [newItem, ...prev]);

      const cleanup = window.cosmossh.sftp.onProgress(transferId, ({ transferred, total }) => {
        setTransfers((prev) =>
          prev.map((t) => (t.id === transferId ? { ...t, transferredSize: transferred, totalSize: total } : t))
        );
      });

      try {
        const res = await window.cosmossh.sftp.upload(transferId, sessionId, selectedHost, localFilePath, remotePath);
        cleanup();
        if (res.success) {
          setTransfers((prev) =>
            prev.map((t) =>
              t.id === transferId ? { ...t, status: 'completed', transferredSize: t.totalSize } : t
            )
          );
          loadDirectory(currentPath);
        } else {
          setTransfers((prev) =>
            prev.map((t) => (t.id === transferId ? { ...t, status: 'failed', error: res.error } : t))
          );
          showToast('error', `上传失败: ${res.error}`);
        }
      } catch (err: any) {
        cleanup();
        setTransfers((prev) =>
          prev.map((t) => (t.id === transferId ? { ...t, status: 'failed', error: err.message } : t))
        );
        showToast('error', `上传异常: ${err.message}`);
      }
    }
  };

  const handleUpload = async () => {
    if (!selectedHost) return;
    const filePaths = await window.cosmossh.dialog.selectUploadFiles();
    if (filePaths && filePaths.length > 0) {
      await uploadLocalFiles(filePaths, currentPath);
    }
  };

  // Drag & Drop Handlers (Drag from Desktop/File Manager or LocalFilePane into Remote SFTP Pane)
  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter.current += 1;
    // Do not show upload overlay when dragging a remote item over itself
    if (
      e.dataTransfer.types.includes('application/cosmossh-local-item') ||
      e.dataTransfer.types.includes('Files')
    ) {
      setIsDraggingOver(true);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter.current -= 1;
    if (dragCounter.current <= 0) {
      dragCounter.current = 0;
      setIsDraggingOver(false);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter.current = 0;
    setIsDraggingOver(false);

    const localDataStr = e.dataTransfer.getData('application/cosmossh-local-item');
    if (localDataStr) {
      try {
        const localItem = JSON.parse(localDataStr);
        if (localItem.fullPath) {
          await uploadLocalFiles([localItem.fullPath], currentPath);
          return;
        }
      } catch (err) {
        console.error('Failed to parse local drag item:', err);
      }
    }

    if (!e.dataTransfer.files || e.dataTransfer.files.length === 0) return;

    const fileList = Array.from(e.dataTransfer.files);
    const localPaths: string[] = [];

    for (const file of fileList) {
      const p = window.cosmossh.getPathForFile(file);
      if (p) {
        localPaths.push(p);
      }
    }

    if (localPaths.length > 0) {
      await uploadLocalFiles(localPaths, currentPath);
    }
  };

  // Core download logic (supports both files and recursive directories)
  const handleDownload = async (item: SFTPFileItem, customLocalPath?: string, remotePathOverride?: string) => {
    if (!selectedHost) return;
    const remotePath = remotePathOverride || (currentPath === '/' ? `/${item.name}` : `${currentPath}/${item.name}`);

    let localSavePath = customLocalPath;
    if (!localSavePath) {
      const selected = await window.cosmossh.dialog.selectDownloadLocation(item.name);
      if (!selected) return;
      localSavePath = selected;
    }

    const finalLocalPath = localSavePath || '';
    if (!finalLocalPath) return;

    const transferId = `trans_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const newItem: TransferQueueItem = {
      id: transferId,
      type: 'download',
      localPath: finalLocalPath,
      remotePath,
      filename: item.name,
      totalSize: item.size || 100,
      transferredSize: 0,
      status: 'transferring',
    };

    setTransfers((prev) => [newItem, ...prev]);

    const cleanup = window.cosmossh.sftp.onProgress(transferId, ({ transferred, total }) => {
      setTransfers((prev) =>
        prev.map((t) => (t.id === transferId ? { ...t, transferredSize: transferred, totalSize: total } : t))
      );
    });

    try {
      const res = await window.cosmossh.sftp.download(transferId, sessionId, selectedHost, remotePath, finalLocalPath);
      cleanup();
      if (res.success) {
        setTransfers((prev) =>
          prev.map((t) =>
            t.id === transferId ? { ...t, status: 'completed', transferredSize: t.totalSize } : t
          )
        );
        // Automatically refresh local file pane so the newly downloaded item appears immediately
        setLocalRefreshTrigger((n) => n + 1);
        showToast('success', `已下载 "${item.name}"`);
      } else {
        setTransfers((prev) =>
          prev.map((t) => (t.id === transferId ? { ...t, status: 'failed', error: res.error } : t))
        );
        showToast('error', `下载失败: ${res.error}`);
      }
    } catch (err: any) {
      cleanup();
      setTransfers((prev) =>
        prev.map((t) => (t.id === transferId ? { ...t, status: 'failed', error: err.message } : t))
      );
      showToast('error', `下载异常: ${err.message}`);
    }
  };

  // Quick 1-click Download to Desktop
  const handleQuickDownloadToDesktop = (item: SFTPFileItem) => {
    if (!specialDirs.desktop) {
      handleDownload(item);
      return;
    }
    const isWin = specialDirs.desktop.includes('\\') || /^[a-zA-Z]:/.test(specialDirs.desktop);
    const separator = isWin ? '\\' : '/';
    const targetPath = specialDirs.desktop.endsWith(separator)
      ? `${specialDirs.desktop}${item.name}`
      : `${specialDirs.desktop}${separator}${item.name}`;
    handleDownload(item, targetPath);
  };

  // Callback when item dropped from Remote Pane into LocalFilePane
  const handleDownloadFromRemote = (
    remoteItem: { name: string; remotePath: string; isDir: boolean },
    targetLocalDir: string
  ) => {
    const isWin = targetLocalDir.includes('\\') || /^[a-zA-Z]:/.test(targetLocalDir);
    const separator = isWin ? '\\' : '/';
    const targetLocalPath = targetLocalDir.endsWith(separator)
      ? `${targetLocalDir}${remoteItem.name}`
      : `${targetLocalDir}${separator}${remoteItem.name}`;

    const matched = files.find((f) => f.name === remoteItem.name);
    const item: SFTPFileItem = matched || {
      name: remoteItem.name,
      type: remoteItem.isDir ? 'd' : '-',
      size: 0,
      modifyTime: Math.floor(Date.now() / 1000),
      accessTime: Math.floor(Date.now() / 1000),
      permissions: 0o644,
    };
    handleDownload(item, targetLocalPath, remoteItem.remotePath);
  };

  const handleConfirmDelete = async () => {
    if (!deletingItem || !selectedHost) return;
    const item = deletingItem;
    setDeletingItem(null);

    const isDir = item.type === 'd';
    const fullPath = currentPath === '/' ? `/${item.name}` : `${currentPath}/${item.name}`;
    try {
      const res = await window.cosmossh.sftp.delete(sessionId, selectedHost, fullPath, isDir);
      if (res.success) {
        loadDirectory(currentPath);
        showToast('success', `已删除 "${item.name}"`);
      } else {
        showToast('error', '删除失败: ' + res.error);
      }
    } catch (err: any) {
      showToast('error', '删除失败: ' + err.message);
    }
  };

  const visibleFiles = files.filter((item) => {
    if (!showHidden && item.name.startsWith('.')) return false;
    if (searchFilter.trim()) {
      return item.name.toLowerCase().includes(searchFilter.trim().toLowerCase());
    }
    return true;
  });

  const allVisibleSelected =
    visibleFiles.length > 0 && visibleFiles.every((f) => selectedNames.has(f.name));

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedNames(new Set());
    } else {
      setSelectedNames(new Set(visibleFiles.map((f) => f.name)));
    }
  };

  const toggleSelectOne = (name: string) => {
    setSelectedNames((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const handleChmodConfirm = async (mode: number) => {
    if (!chmodTarget || !selectedHost) return;
    const fullPath = currentPath === '/' ? `/${chmodTarget.name}` : `${currentPath}/${chmodTarget.name}`;
    const res = await window.cosmossh.sftp.chmod(sessionId, selectedHost, fullPath, mode);
    if (res.success) {
      showToast('success', `已将 "${chmodTarget.name}" 权限修改为 ${mode.toString(8).padStart(3, '0')}`);
      loadDirectory(currentPath);
    } else {
      showToast('error', '修改权限失败: ' + (res.error || '未知错误'));
    }
  };

  const handleBatchDownload = async (targetDir: string) => {
    const selectedItems = visibleFiles.filter((f) => selectedNames.has(f.name));
    if (selectedItems.length === 0 || !targetDir) return;
    const isWin = targetDir.includes('\\') || /^[a-zA-Z]:/.test(targetDir);
    const sep = isWin ? '\\' : '/';
    setSelectedNames(new Set());
    for (const item of selectedItems) {
      const targetPath = targetDir.endsWith(sep) ? `${targetDir}${item.name}` : `${targetDir}${sep}${item.name}`;
      await handleDownload(item, targetPath);
    }
  };

  const handleConfirmBatchDelete = async () => {
    if (!selectedHost) return;
    const selectedItems = visibleFiles.filter((f) => selectedNames.has(f.name));
    setBatchDeleteOpen(false);
    if (selectedItems.length === 0) return;

    let okCount = 0;
    let failCount = 0;
    for (const item of selectedItems) {
      const fullPath = currentPath === '/' ? `/${item.name}` : `${currentPath}/${item.name}`;
      try {
        const res = await window.cosmossh.sftp.delete(sessionId, selectedHost, fullPath, item.type === 'd');
        if (res.success) okCount++;
        else failCount++;
      } catch {
        failCount++;
      }
    }
    setSelectedNames(new Set());
    loadDirectory(currentPath);
    if (failCount === 0) {
      showToast('success', `已批量删除 ${okCount} 个远程项目`);
    } else {
      showToast('error', `批量删除完成：成功 ${okCount} 个，失败 ${failCount} 个`);
    }
  };

  const handleInputDialogConfirm = async (value: string) => {
    if (!inputDialog || !selectedHost) return;
    const mode = inputDialog;
    setInputDialog(null);

    if (mode.type === 'mkdir') {
      const fullPath = currentPath === '/' ? `/${value}` : `${currentPath}/${value}`;
      try {
        const res = await window.cosmossh.sftp.mkdir(sessionId, selectedHost, fullPath);
        if (res.success) {
          loadDirectory(currentPath);
          showToast('success', `已创建目录 "${value}"`);
        } else {
          showToast('error', '创建目录失败: ' + res.error);
        }
      } catch (err: any) {
        showToast('error', '创建目录失败: ' + err.message);
      }
    } else if (mode.type === 'newfile') {
      const fullPath = currentPath === '/' ? `/${value}` : `${currentPath}/${value}`;
      try {
        const res = await window.cosmossh.sftp.writeFile(sessionId, selectedHost, fullPath, '');
        if (res.success) {
          loadDirectory(currentPath);
          setEditingFile({ path: fullPath, content: '' });
        } else {
          showToast('error', '创建文件失败: ' + res.error);
        }
      } catch (err: any) {
        showToast('error', '创建文件失败: ' + err.message);
      }
    } else if (mode.type === 'rename') {
      if (value === mode.item.name) return;
      const oldPath = currentPath === '/' ? `/${mode.item.name}` : `${currentPath}/${mode.item.name}`;
      const newPath = currentPath === '/' ? `/${value}` : `${currentPath}/${value}`;
      try {
        const res = await window.cosmossh.sftp.rename(sessionId, selectedHost, oldPath, newPath);
        if (res.success) {
          loadDirectory(currentPath);
          showToast('success', `已重命名为 "${value}"`);
        } else {
          showToast('error', '重命名失败: ' + res.error);
        }
      } catch (err: any) {
        showToast('error', '重命名失败: ' + err.message);
      }
    }
  };

  return (
    <div className="flex-1 flex flex-col h-full bg-cosmo-950 overflow-hidden relative">
      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed top-12 right-6 z-50 px-4 py-2.5 rounded-xl border shadow-2xl text-xs font-medium flex items-center gap-2 backdrop-blur-md animate-in fade-in duration-150 ${
            toast.type === 'success'
              ? 'bg-cosmo-900/95 border-emerald-500/40 text-emerald-400'
              : 'bg-cosmo-900/95 border-rose-500/40 text-rose-400'
          }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{toast.text}</span>
        </div>
      )}

      {/* Top Bar: Host Selector & Dual-Pane Mode Switcher */}
      <header className="h-14 px-5 border-b border-cosmo-800 flex items-center justify-between shrink-0 bg-cosmo-900/60 backdrop-blur">
        <div className="flex items-center gap-3">
          <FolderSync className="w-5 h-5 text-cosmo-cyan" />
          <h2 className="text-sm font-bold text-slate-100">SFTP 文件传输</h2>

          {/* Host Selector */}
          <div className="ml-3 flex items-center gap-2">
            <span className="text-xs text-slate-400">目标服务器:</span>
            <select
              value={selectedHostId}
              onChange={(e) => setSelectedHostId(e.target.value)}
              className="bg-cosmo-950 border border-cosmo-700 rounded-xl px-3 py-1 text-xs text-slate-200 focus:outline-none focus:border-cosmo-cyan"
            >
              {hosts.length === 0 && <option value="">请先添加服务器</option>}
              {hosts.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name} ({h.host})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {editorLoading && (
            <span className="text-xs text-cosmo-cyan flex items-center gap-1 font-mono">
              <RefreshCw className="w-3.5 h-3.5 animate-spin" /> 正在读取文件...
            </span>
          )}

          {selectedHost && (
            <div className="flex items-center gap-2 text-xs font-mono text-slate-400">
              <span className="w-2 h-2 rounded-full bg-emerald-400" />
              <span>{selectedHost.username}@{selectedHost.host}:{selectedHost.port}</span>
            </div>
          )}

          {/* Dual-Pane / Single-Pane Toggle */}
          <button
            onClick={() => setIsDualPane(!isDualPane)}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all border shadow-sm cursor-pointer ${
              isDualPane
                ? 'bg-cosmo-cyan/15 text-cosmo-cyan border-cosmo-cyan/40 shadow-glow-cyan/10'
                : 'bg-cosmo-800 text-slate-300 border-cosmo-700 hover:bg-cosmo-750'
            }`}
            title="切换双栏传输模式 / 单栏远程模式"
          >
            <Columns className="w-3.5 h-3.5" />
            <span>{isDualPane ? '双栏模式 (开启)' : '单栏模式'}</span>
          </button>
        </div>
      </header>

      {/* Main Content Area: Dual-Pane (Left: Local, Right: Remote) */}
      <div className="flex-1 flex overflow-hidden">
        {/* Left Pane: Local PC File System */}
        {isDualPane && (
          <div className="w-1/2 min-w-[340px] flex flex-col h-full">
            <LocalFilePane
              currentPath={localPath}
              refreshTrigger={localRefreshTrigger}
              onPathChange={setLocalPath}
              onUploadToRemote={uploadLocalFiles}
              onDownloadFromRemote={handleDownloadFromRemote}
              onNotify={showToast}
            />
          </div>
        )}

        {/* Right Pane: Remote SFTP Server */}
        <div className="flex-1 flex flex-col h-full overflow-hidden bg-cosmo-950">
          {/* Remote Navigation Path & Action Bar */}
          <div className="p-2.5 bg-cosmo-900 border-b border-cosmo-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
            {/* Breadcrumb / Path Input */}
            <div className="flex items-center gap-1.5 flex-1 min-w-[260px]">
              <button
                onClick={handleGoUp}
                disabled={currentPath === '/'}
                className="p-1.5 rounded-lg bg-cosmo-800 hover:bg-cosmo-700 text-slate-300 disabled:opacity-40 transition-colors shrink-0 cursor-pointer"
                title="返回上一级"
              >
                <ArrowUp className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => handleNavigate('/')}
                className="p-1.5 rounded-lg bg-cosmo-800 hover:bg-cosmo-700 text-slate-300 transition-colors shrink-0 cursor-pointer"
                title="根目录 /"
              >
                <Home className="w-3.5 h-3.5" />
              </button>

              {/* Path Input Form */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleNavigate(pathInput);
                }}
                className="flex-1 flex items-center min-w-0"
              >
                <input
                  type="text"
                  value={pathInput}
                  onChange={(e) => setPathInput(e.target.value)}
                  className="w-full bg-cosmo-950 border border-cosmo-700 rounded-lg px-2.5 py-1 text-xs font-mono text-slate-200 focus:outline-none focus:border-cosmo-cyan truncate"
                  placeholder="/var/log..."
                />
              </form>

              <button
                onClick={() => loadDirectory(currentPath)}
                className="p-1.5 rounded-lg bg-cosmo-800 hover:bg-cosmo-700 text-slate-300 transition-colors shrink-0 cursor-pointer"
                title="刷新远程文件"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>

            {/* Action Buttons */}
            <div className="flex items-center gap-1.5">
              <button
                onClick={handleUpload}
                className="px-2.5 py-1 rounded-lg bg-cosmo-800 hover:bg-cosmo-700 text-cosmo-cyan text-xs font-semibold flex items-center gap-1 border border-cosmo-cyan/30 shadow-sm cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" /> 上传
              </button>
              <button
                onClick={() => setInputDialog({ type: 'mkdir' })}
                className="px-2 py-1 rounded-lg bg-cosmo-850 hover:bg-cosmo-750 text-slate-300 text-xs font-medium flex items-center gap-1 border border-cosmo-700 cursor-pointer"
              >
                <FolderPlus className="w-3.5 h-3.5" /> 新建文件夹
              </button>
              <button
                onClick={() => setInputDialog({ type: 'newfile' })}
                className="px-2 py-1 rounded-lg bg-cosmo-850 hover:bg-cosmo-750 text-slate-300 text-xs font-medium flex items-center gap-1 border border-cosmo-700 cursor-pointer"
              >
                <FilePlus className="w-3.5 h-3.5" /> 新建文件
              </button>
            </div>
          </div>

          {/* Clickable Remote Path Breadcrumb Strip */}
          <div className="px-3 py-1.5 bg-cosmo-950/70 border-b border-cosmo-800/80 flex items-center gap-1 overflow-x-auto text-[11px] font-mono shrink-0 select-none">
            <button
              type="button"
              onClick={() => handleNavigate('/')}
              className={`px-1.5 py-0.5 rounded-md transition-colors cursor-pointer shrink-0 ${
                currentPath === '/'
                  ? 'bg-cosmo-cyan/15 text-cosmo-cyan font-bold'
                  : 'text-slate-400 hover:text-cosmo-cyan hover:bg-cosmo-850'
              }`}
              title="根目录 /"
            >
              /
            </button>
            {currentPath
              .split('/')
              .filter(Boolean)
              .map((segment, idx, arr) => {
                const segPath = '/' + arr.slice(0, idx + 1).join('/');
                const isLast = idx === arr.length - 1;
                return (
                  <React.Fragment key={segPath}>
                    <ChevronRight className="w-3 h-3 text-slate-600 shrink-0" />
                    <button
                      type="button"
                      onClick={() => handleNavigate(segPath)}
                      className={`px-1.5 py-0.5 rounded-md transition-colors cursor-pointer shrink-0 max-w-[160px] truncate ${
                        isLast
                          ? 'bg-cosmo-cyan/15 text-cosmo-cyan font-bold'
                          : 'text-slate-300 hover:text-cosmo-cyan hover:bg-cosmo-850'
                      }`}
                      title={`跳转至 ${segPath}`}
                    >
                      {segment}
                    </button>
                  </React.Fragment>
                );
              })}
          </div>

          {/* Remote Search Filter, Hidden Files Toggle & Batch Actions Bar */}
          <div className="px-2.5 py-1.5 bg-cosmo-900/60 border-b border-cosmo-800 flex flex-wrap items-center gap-2 shrink-0">
            <div className="relative flex-1 min-w-[160px]">
              <Search className="w-3 h-3 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
                placeholder="筛选当前远程目录文件名..."
                className="w-full bg-cosmo-950 border border-cosmo-800 rounded-lg pl-7 pr-6 py-1 text-[11px] text-slate-200 placeholder-slate-500 focus:outline-none focus:border-cosmo-cyan"
              />
              {searchFilter && (
                <button
                  type="button"
                  onClick={() => setSearchFilter('')}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowHidden(!showHidden)}
              className={`px-2 py-1 rounded-lg text-[11px] font-medium flex items-center gap-1 border transition-colors shrink-0 cursor-pointer ${
                showHidden
                  ? 'bg-cosmo-cyan/10 text-cosmo-cyan border-cosmo-cyan/30'
                  : 'bg-cosmo-850 text-slate-400 border-cosmo-800 hover:text-slate-200'
              }`}
              title={showHidden ? '隐藏以 . 开头的隐藏文件' : '显示以 . 开头的隐藏文件'}
            >
              {showHidden ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
              <span>隐藏文件</span>
            </button>

            {selectedNames.size > 0 && (
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="text-[11px] font-mono text-cosmo-cyan font-semibold">
                  已选 {selectedNames.size} 项
                </span>
                {isDualPane && localPath && (
                  <button
                    type="button"
                    onClick={() => handleBatchDownload(localPath)}
                    className="px-2 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-400 border border-emerald-500/35 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                    title={`批量下载到左侧本地目录: ${localPath}`}
                  >
                    <Download className="w-3 h-3" /> 下载到左栏
                  </button>
                )}
                {specialDirs.desktop && (
                  <button
                    type="button"
                    onClick={() => handleBatchDownload(specialDirs.desktop)}
                    className="px-2 py-1 rounded-lg bg-cosmo-cyan/15 hover:bg-cosmo-cyan/25 text-cosmo-cyan border border-cosmo-cyan/35 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                    title="批量下载到桌面"
                  >
                    <Monitor className="w-3 h-3" /> 下载到桌面
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setBatchDeleteOpen(true)}
                  className="px-2 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-400 border border-rose-500/35 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" /> 批量删除
                </button>
              </div>
            )}
          </div>

          {/* File List Table */}
          <div
            className="flex-1 overflow-y-auto p-2 relative"
            onDragEnter={handleDragEnter}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
          >
            {/* Drag & Drop Visual Overlay */}
            {isDraggingOver && (
              <div className="absolute inset-2 bg-cosmo-950/90 backdrop-blur-md border-2 border-dashed border-cosmo-cyan rounded-xl flex flex-col items-center justify-center z-40 pointer-events-none shadow-glow-cyan/20 animate-in fade-in duration-150">
                <div className="w-16 h-16 rounded-2xl bg-cosmo-900 border border-cosmo-cyan/40 flex items-center justify-center text-cosmo-cyan shadow-glow-cyan/30 shadow-lg mb-3">
                  <Upload className="w-8 h-8 animate-bounce text-cosmo-cyan" />
                </div>
                <h3 className="text-base font-bold text-slate-100">松开鼠标立即上传至此远程目录</h3>
                <p className="text-xs text-cosmo-cyan font-mono mt-1.5 px-3 py-1 bg-cosmo-900/80 rounded-lg border border-cosmo-800 truncate max-w-sm">
                  {currentPath}
                </p>
                <p className="text-[11px] text-slate-400 mt-2">
                  支持从左侧本地电脑直接拖拽，或从桌面直接拖拽上传
                </p>
              </div>
            )}

            {error ? (
              <div className="h-64 flex flex-col items-center justify-center text-center p-6 bg-cosmo-900/30 rounded-2xl border border-dashed border-rose-500/30">
                <p className="text-sm font-semibold text-rose-400 mb-2">连接或读取目录失败</p>
                <p className="text-xs text-slate-500 mb-4">{error}</p>
                <button
                  onClick={() => loadDirectory(currentPath)}
                  className="px-4 py-2 rounded-xl text-xs font-medium bg-cosmo-800 hover:bg-cosmo-700 text-slate-200 cursor-pointer"
                >
                  重试
                </button>
              </div>
            ) : (
              <div className="bg-cosmo-900 rounded-xl border border-cosmo-800 overflow-hidden">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-cosmo-800 text-[10px] font-bold text-slate-400 uppercase tracking-wider bg-cosmo-850/60">
                      <th className="py-2 pl-2.5 pr-1 w-7">
                        <input
                          type="checkbox"
                          checked={allVisibleSelected}
                          onChange={toggleSelectAll}
                          className="w-3.5 h-3.5 rounded accent-cosmo-cyan cursor-pointer"
                          title="全选 / 取消全选"
                        />
                      </th>
                      <th className="py-2 px-2">文件名 (按住可拖拽至左侧下载)</th>
                      <th className="py-2 px-3 w-20">大小</th>
                      <th className="py-2 px-3 w-24">权限</th>
                      <th className="py-2 px-3 w-28">修改时间</th>
                      <th className="py-2 px-3 w-40 text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-cosmo-800/60 text-xs text-slate-300 font-mono">
                    {visibleFiles.length === 0 && !loading && (
                      <tr>
                        <td colSpan={6} className="py-10 text-center text-slate-500 font-sans text-xs">
                          {searchFilter ? '没有匹配的远程文件' : '空目录（可从左侧或桌面拖拽文件到此处上传）'}
                        </td>
                      </tr>
                    )}
                    {visibleFiles.map((item) => {
                      const isDir = item.type === 'd';
                      const isSelected = selectedNames.has(item.name);
                      return (
                        <tr
                          key={item.name}
                          draggable={true}
                          onDragStart={(e) => {
                            const remotePath = currentPath === '/' ? `/${item.name}` : `${currentPath}/${item.name}`;
                            e.dataTransfer.setData(
                              'application/cosmossh-remote-item',
                              JSON.stringify({
                                name: item.name,
                                remotePath,
                                isDir,
                              })
                            );
                            e.dataTransfer.effectAllowed = 'copy';
                          }}
                          onDragOver={(e) => {
                            if (
                              isDir &&
                              (e.dataTransfer.types.includes('application/cosmossh-local-item') ||
                                e.dataTransfer.types.includes('Files'))
                            ) {
                              e.preventDefault();
                              e.stopPropagation();
                              e.dataTransfer.dropEffect = 'copy';
                            }
                          }}
                          onDrop={async (e) => {
                            if (isDir) {
                              e.preventDefault();
                              e.stopPropagation();
                              setIsDraggingOver(false);
                              dragCounter.current = 0;
                              const targetDir = currentPath === '/' ? `/${item.name}` : `${currentPath}/${item.name}`;

                              const localDataStr = e.dataTransfer.getData('application/cosmossh-local-item');
                              if (localDataStr) {
                                try {
                                  const localItem = JSON.parse(localDataStr);
                                  if (localItem.fullPath) {
                                    await uploadLocalFiles([localItem.fullPath], targetDir);
                                    return;
                                  }
                                } catch {}
                              }

                              const fileList = Array.from(e.dataTransfer.files);
                              const localPaths = fileList.map((f) => window.cosmossh.getPathForFile(f)).filter(Boolean);
                              if (localPaths.length > 0) {
                                await uploadLocalFiles(localPaths, targetDir);
                              }
                            }
                          }}
                          onDoubleClick={() => handleOpenFileOrDir(item)}
                          className={`hover:bg-cosmo-800/50 cursor-pointer transition-colors group select-none hover:text-slate-100 ${
                            isSelected ? 'bg-cosmo-cyan/10' : ''
                          }`}
                          title={
                            isDir
                              ? '双击进入目录；按住可拖拽至左侧下载整个文件夹，也可将左侧文件拖入此文件夹上传'
                              : '按住拖动可直接拉到左侧本地目录下载，双击可在线编辑'
                          }
                        >
                          <td
                            className="py-2 pl-2.5 pr-1"
                            onClick={(e) => e.stopPropagation()}
                            onDoubleClick={(e) => e.stopPropagation()}
                          >
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleSelectOne(item.name)}
                              className="w-3.5 h-3.5 rounded accent-cosmo-cyan cursor-pointer"
                            />
                          </td>
                          <td className="py-2 px-2 flex items-center gap-2">
                            {isDir ? (
                              <Folder className="w-4 h-4 text-amber-400 shrink-0" />
                            ) : (
                              <File className="w-4 h-4 text-cosmo-cyan shrink-0" />
                            )}
                            <span className={`truncate max-w-[200px] ${isDir ? 'font-semibold text-slate-100' : 'text-slate-300'}`}>
                              {item.name}
                            </span>
                          </td>

                          <td className="py-2 px-3 text-slate-400 text-[11px]">
                            {isDir ? '-' : formatBytes(item.size)}
                          </td>

                          <td
                            className="py-2 px-3 text-slate-400 hover:text-cosmo-cyan text-[10px]"
                            onClick={(e) => {
                              e.stopPropagation();
                              setChmodTarget(item);
                            }}
                            title="点击修改文件权限 (chmod)"
                          >
                            {item.modeStr || formatPermissions(item.permissions)}
                          </td>

                          <td className="py-2 px-3 text-slate-400 text-[10px]">
                            {formatDate(item.modifyTime)}
                          </td>

                          <td className="py-2 px-3 text-right">
                            <div className="flex items-center justify-end gap-1 opacity-30 group-hover:opacity-100 transition-opacity">
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleQuickDownloadToDesktop(item);
                                }}
                                className="p-1 rounded hover:bg-cosmo-700 text-slate-300 hover:text-emerald-400 cursor-pointer"
                                title="一键快速下载到桌面"
                              >
                                <Monitor className="w-3.5 h-3.5" />
                              </button>
                              {!isDir && (
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleOpenFileOrDir(item);
                                  }}
                                  className="p-1 rounded hover:bg-cosmo-700 text-slate-300 hover:text-cosmo-cyan cursor-pointer"
                                  title="在线查看与编辑"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDownload(item);
                                }}
                                className="p-1 rounded hover:bg-cosmo-700 text-slate-300 hover:text-emerald-400 cursor-pointer"
                                title="选择目录下载"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setChmodTarget(item);
                                }}
                                className="p-1 rounded hover:bg-cosmo-700 text-slate-300 hover:text-cosmo-cyan cursor-pointer"
                                title="修改权限 (chmod)"
                              >
                                <Shield className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setInputDialog({ type: 'rename', item });
                                }}
                                className="p-1 rounded hover:bg-cosmo-700 text-slate-300 hover:text-amber-400 cursor-pointer"
                                title="重命名"
                              >
                                <FileCode className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setDeletingItem(item);
                                }}
                                className="p-1 rounded hover:bg-rose-500/20 text-rose-400 cursor-pointer"
                                title="删除"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Custom Input Dialog for Mkdir / NewFile / Rename */}
      <InputDialog
        isOpen={Boolean(inputDialog)}
        title={
          inputDialog?.type === 'mkdir'
            ? '新建远程目录'
            : inputDialog?.type === 'newfile'
            ? '新建远程文件'
            : '重命名远程项目'
        }
        description={
          inputDialog?.type === 'rename'
            ? `原名称: ${inputDialog.item.name}`
            : `当前路径: ${currentPath}`
        }
        placeholder={
          inputDialog?.type === 'mkdir'
            ? '输入新目录名称...'
            : inputDialog?.type === 'newfile'
            ? '例如: config.json 或 test.txt'
            : '输入新名称...'
        }
        defaultValue={inputDialog?.type === 'rename' ? inputDialog.item.name : ''}
        confirmText={inputDialog?.type === 'rename' ? '重命名' : '创建'}
        onConfirm={handleInputDialogConfirm}
        onCancel={() => setInputDialog(null)}
      />

      {/* Custom Confirm Dialog for Delete */}
      <ConfirmDialog
        isOpen={Boolean(deletingItem)}
        title="删除远程项目"
        message={
          deletingItem
            ? `确定要删除远程${deletingItem.type === 'd' ? '目录（含其中全部子文件）' : '文件'} "${deletingItem.name}" 吗？此操作无法撤销。`
            : ''
        }
        confirmText="确认删除"
        danger={true}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeletingItem(null)}
      />

      {/* Custom Confirm Dialog for Batch Delete */}
      <ConfirmDialog
        isOpen={batchDeleteOpen}
        title="批量删除远程项目"
        message={`确定要删除已勾选的 ${selectedNames.size} 个远程文件/目录（目录将递归清空）吗？此操作无法撤销。`}
        confirmText="确认全部删除"
        danger={true}
        onConfirm={handleConfirmBatchDelete}
        onCancel={() => setBatchDeleteOpen(false)}
      />

      {/* Visual Chmod Permission Modal */}
      <ChmodModal
        isOpen={Boolean(chmodTarget)}
        item={chmodTarget}
        fullPath={
          chmodTarget
            ? currentPath === '/'
              ? `/${chmodTarget.name}`
              : `${currentPath}/${chmodTarget.name}`
            : ''
        }
        onClose={() => setChmodTarget(null)}
        onConfirm={handleChmodConfirm}
      />

      {/* Remote File Editor Modal */}
      {editingFile && (
        <FileEditorModal
          isOpen={true}
          filePath={editingFile.path}
          initialContent={editingFile.content}
          onClose={() => setEditingFile(null)}
          onSave={handleSaveEditedFile}
        />
      )}

      {/* Transfer Queue Monitor */}
      <TransferQueue
        transfers={transfers}
        isOpen={isQueueOpen}
        onToggleOpen={() => setIsQueueOpen(!isQueueOpen)}
        onClearCompleted={() => setTransfers((prev) => prev.filter((t) => t.status !== 'completed'))}
      />
    </div>
  );
};
