import React, { useState, useEffect } from 'react';
import { X, Command, Plus, Trash2, Edit3, Check, Play } from 'lucide-react';
import { CommandSnippet } from '@shared/types';

interface SnippetManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  snippets: CommandSnippet[];
  onSaveSnippets: (snippets: CommandSnippet[]) => void;
  onRunSnippet?: (command: string) => void;
}

const CATEGORIES = ['Monitoring', 'Docker', 'Network', 'System', 'Deploy', 'Custom'];

export const SnippetManagerModal: React.FC<SnippetManagerModalProps> = ({
  isOpen,
  onClose,
  snippets,
  onSaveSnippets,
  onRunSnippet,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Custom');
  const [command, setCommand] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      resetForm();
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setCategory('Custom');
    setCommand('');
    setFormError(null);
  };

  const handleStartEdit = (snip: CommandSnippet) => {
    setEditingId(snip.id);
    setName(snip.name);
    setCategory(snip.category || 'Custom');
    setCommand(snip.command);
    setFormError(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !command.trim()) {
      setFormError('请填写命令名称和执行内容');
      return;
    }

    if (editingId) {
      const updated = snippets.map((s) =>
        s.id === editingId
          ? { ...s, name: name.trim(), category: category.trim() || 'Custom', command: command.trim() }
          : s
      );
      onSaveSnippets(updated);
    } else {
      const newSnip: CommandSnippet = {
        id: `snip_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: name.trim(),
        category: category.trim() || 'Custom',
        command: command.trim(),
      };
      onSaveSnippets([...snippets, newSnip]);
    }
    resetForm();
  };

  const handleDelete = (id: string) => {
    onSaveSnippets(snippets.filter((s) => s.id !== id));
    if (editingId === id) {
      resetForm();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl bg-cosmo-900 border border-cosmo-700 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh] animate-in fade-in zoom-in-95 duration-150"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-cosmo-800 flex items-center justify-between bg-cosmo-950/60 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-cosmo-cyan/15 border border-cosmo-cyan/30 flex items-center justify-center text-cosmo-cyan">
              <Command className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-100">常用命令片段管理 (Snippets)</h3>
              <p className="text-[11px] text-slate-400">
                自定义常用运维命令，支持随 Cloudflare E2EE 云同步自动跨设备同步
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-cosmo-800 text-slate-400 hover:text-slate-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Add / Edit Form */}
        <form onSubmit={handleSubmit} className="p-4 border-b border-cosmo-800 bg-cosmo-950/40 space-y-3 shrink-0">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-semibold text-slate-400 mb-1">命令名称 *</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：查看 Nginx 错误日志"
                className="w-full bg-cosmo-950 border border-cosmo-700 rounded-xl px-3 py-1.5 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cosmo-cyan"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-400 mb-1">分类标签</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full bg-cosmo-950 border border-cosmo-700 rounded-xl px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-cosmo-cyan"
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-400 mb-1">Shell 执行指令 *</label>
            <input
              type="text"
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              placeholder="例如：tail -n 100 /var/log/nginx/error.log"
              className="w-full bg-cosmo-950 border border-cosmo-700 rounded-xl px-3 py-1.5 text-xs font-mono text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cosmo-cyan"
            />
          </div>

          {formError && <p className="text-[11px] text-rose-400">{formError}</p>}

          <div className="flex items-center justify-end gap-2">
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="px-3 py-1.5 rounded-xl text-xs text-slate-400 hover:bg-cosmo-800 border border-cosmo-700 cursor-pointer"
              >
                取消编辑
              </button>
            )}
            <button
              type="submit"
              className="px-4 py-1.5 rounded-xl text-xs font-bold bg-gradient-to-r from-cosmo-accent to-cosmo-cyan text-cosmo-950 hover:brightness-110 flex items-center gap-1.5 cursor-pointer"
            >
              {editingId ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
              {editingId ? '保存修改' : '添加常用命令'}
            </button>
          </div>
        </form>

        {/* Snippet List */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          {snippets.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              暂无常用命令，请在上方添加第一条快捷命令
            </div>
          ) : (
            snippets.map((snip) => (
              <div
                key={snip.id}
                className={`p-3 rounded-xl border flex items-center justify-between gap-3 transition-colors ${
                  editingId === snip.id
                    ? 'bg-cosmo-800/80 border-cosmo-cyan/50'
                    : 'bg-cosmo-950/70 border-cosmo-800 hover:border-cosmo-700'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-100 truncate">{snip.name}</span>
                    {snip.category && (
                      <span className="px-1.5 py-0.5 rounded bg-cosmo-800 text-[10px] font-mono text-cosmo-cyan border border-cosmo-700/70 shrink-0">
                        {snip.category}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] font-mono text-slate-400 truncate mt-1" title={snip.command}>
                    $ {snip.command}
                  </p>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {onRunSnippet && (
                    <button
                      type="button"
                      onClick={() => {
                        onRunSnippet(snip.command);
                        onClose();
                      }}
                      className="p-1.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 cursor-pointer"
                      title="立即在当前终端执行"
                    >
                      <Play className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleStartEdit(snip)}
                    className="p-1.5 rounded-lg hover:bg-cosmo-800 text-slate-400 hover:text-cosmo-cyan cursor-pointer"
                    title="编辑命令"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(snip.id)}
                    className="p-1.5 rounded-lg hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 cursor-pointer"
                    title="删除命令"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
