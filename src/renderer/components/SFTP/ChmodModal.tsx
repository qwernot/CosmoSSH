import React, { useState, useEffect } from 'react';
import { X, Shield, Check } from 'lucide-react';
import { SFTPFileItem } from '@shared/types';

interface ChmodModalProps {
  isOpen: boolean;
  item: SFTPFileItem | null;
  fullPath: string;
  onClose: () => void;
  onConfirm: (mode: number) => Promise<void>;
}

const PRESETS = [
  { label: '644 (普通文件)', octal: '644' },
  { label: '755 (可执行/目录)', octal: '755' },
  { label: '600 (私钥/仅属主)', octal: '600' },
  { label: '777 (完全开放)', octal: '777' },
];

const formatSymbolic = (mode: number) => {
  const bits = [0o400, 0o200, 0o100, 0o040, 0o020, 0o010, 0o004, 0o002, 0o001];
  const chars = ['r', 'w', 'x', 'r', 'w', 'x', 'r', 'w', 'x'];
  return bits.map((b, i) => ((mode & b) ? chars[i] : '-')).join('');
};

export const ChmodModal: React.FC<ChmodModalProps> = ({
  isOpen,
  item,
  fullPath,
  onClose,
  onConfirm,
}) => {
  const [mode, setMode] = useState<number>(0o644);
  const [octalText, setOctalText] = useState<string>('644');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (isOpen && item) {
      const m = (item.permissions ?? 0o644) & 0o777;
      setMode(m);
      setOctalText(m.toString(8).padStart(3, '0'));
      setSaving(false);
    }
  }, [isOpen, item]);

  if (!isOpen || !item) return null;

  const toggleBit = (bit: number) => {
    const next = mode ^ bit;
    setMode(next);
    setOctalText(next.toString(8).padStart(3, '0'));
  };

  const handleOctalChange = (val: string) => {
    const cleaned = val.replace(/[^0-7]/g, '').slice(0, 3);
    setOctalText(cleaned);
    if (cleaned.length === 3) {
      setMode(parseInt(cleaned, 8));
    }
  };

  const applyPreset = (octal: string) => {
    setOctalText(octal);
    setMode(parseInt(octal, 8));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (octalText.length !== 3) return;
    setSaving(true);
    try {
      await onConfirm(parseInt(octalText, 8));
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const groups = [
    { name: '所有者 (Owner)', r: 0o400, w: 0o200, x: 0o100 },
    { name: '用户组 (Group)', r: 0o040, w: 0o020, x: 0o010 },
    { name: '其他人 (Other)', r: 0o004, w: 0o002, x: 0o001 },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-cosmo-900 border border-cosmo-700 rounded-2xl shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150"
      >
        <div className="px-5 py-4 border-b border-cosmo-800 flex items-center justify-between bg-cosmo-950/60">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-cosmo-cyan/15 border border-cosmo-cyan/30 flex items-center justify-center text-cosmo-cyan shrink-0">
              <Shield className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-100">修改文件权限 (chmod)</h3>
              <p className="text-[11px] font-mono text-slate-400 truncate" title={fullPath}>
                {fullPath}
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

        <div className="p-5 space-y-4">
          {/* Matrix Table */}
          <div className="bg-cosmo-950 border border-cosmo-800 rounded-xl overflow-hidden">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-cosmo-800 bg-cosmo-900/60 text-slate-400 text-[11px]">
                  <th className="py-2 px-3 text-left font-semibold">角色</th>
                  <th className="py-2 px-3 text-center font-semibold">读取 (R=4)</th>
                  <th className="py-2 px-3 text-center font-semibold">写入 (W=2)</th>
                  <th className="py-2 px-3 text-center font-semibold">执行 (X=1)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-cosmo-800/60">
                {groups.map((g) => (
                  <tr key={g.name} className="text-slate-200">
                    <td className="py-2.5 px-3 font-medium">{g.name}</td>
                    {[g.r, g.w, g.x].map((bit) => (
                      <td key={bit} className="py-2.5 px-3 text-center">
                        <input
                          type="checkbox"
                          checked={Boolean(mode & bit)}
                          onChange={() => toggleBit(bit)}
                          className="w-4 h-4 rounded accent-cosmo-cyan cursor-pointer"
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Octal Input & Symbolic Preview */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                八进制权限值 (000 - 777)
              </label>
              <input
                type="text"
                value={octalText}
                onChange={(e) => handleOctalChange(e.target.value)}
                maxLength={3}
                className="w-full bg-cosmo-950 border border-cosmo-700 rounded-xl px-3 py-2 text-sm font-mono font-bold text-cosmo-cyan tracking-widest focus:outline-none focus:border-cosmo-cyan"
                placeholder="755"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                符号权限预览
              </label>
              <div className="w-full bg-cosmo-950 border border-cosmo-800 rounded-xl px-3 py-2 text-sm font-mono text-slate-200 tracking-wider">
                {item.type === 'd' ? 'd' : '-'}{formatSymbolic(mode)}
              </div>
            </div>
          </div>

          {/* Quick Presets */}
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map((p) => (
              <button
                key={p.octal}
                type="button"
                onClick={() => applyPreset(p.octal)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-mono border transition-colors cursor-pointer ${
                  octalText === p.octal
                    ? 'bg-cosmo-cyan/15 text-cosmo-cyan border-cosmo-cyan/40 font-semibold'
                    : 'bg-cosmo-850 hover:bg-cosmo-800 text-slate-300 border-cosmo-700'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="px-5 py-3.5 bg-cosmo-950/60 border-t border-cosmo-800 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl text-xs font-medium text-slate-300 hover:bg-cosmo-800 border border-cosmo-700 cursor-pointer"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={saving || octalText.length !== 3}
            className="px-4 py-1.5 rounded-xl text-xs font-bold bg-gradient-to-r from-cosmo-accent to-cosmo-cyan text-cosmo-950 hover:brightness-110 disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
          >
            <Check className="w-3.5 h-3.5" />
            {saving ? '应用中...' : `应用权限 (${octalText || '---'})`}
          </button>
        </div>
      </form>
    </div>
  );
};
