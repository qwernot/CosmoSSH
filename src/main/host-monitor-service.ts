import { BrowserWindow } from 'electron';
import { SSHService } from './ssh-service';
import { HostSystemStats, ProcessInfo, DiskPartitionStats } from '../shared/types';

interface PreviousSample {
  timestamp: number;
  cpu: {
    user: number;
    nice: number;
    system: number;
    idle: number;
    iowait: number;
    irq: number;
    softirq: number;
    steal: number;
  };
  net: {
    rxBytes: number;
    txBytes: number;
  };
}

const VIRTUAL_IFACE_REGEX = /^(lo|docker\d*|veth|br-|virbr|cni|flannel|cali|tun|tap|kube|wg)/i;
const EXEC_TIMEOUT_MS = 5000;

export class HostMonitorService {
  private activeTimers = new Map<string, NodeJS.Timeout>();
  private fastFollowupTimers = new Map<string, NodeJS.Timeout>();
  private previousSamples = new Map<string, PreviousSample>();
  private isQuerying = new Set<string>();

  constructor(
    private sshService: SSHService,
    private getMainWindow: () => BrowserWindow | null
  ) {}

  public startMonitoring(sessionId: string, intervalMs: number = 2500) {
    if (this.activeTimers.has(sessionId)) {
      return;
    }

    // Run first baseline sample immediately, then a fast follow-up 700ms later
    // so CPU% and network delta rates appear in under 1 second.
    this.pollStats(sessionId).then(() => {
      if (!this.activeTimers.has(sessionId)) return;
      const fastTimer = setTimeout(() => {
        this.fastFollowupTimers.delete(sessionId);
        if (this.activeTimers.has(sessionId)) {
          this.pollStats(sessionId);
        }
      }, 700);
      this.fastFollowupTimers.set(sessionId, fastTimer);
    });

    const timer = setInterval(() => {
      this.pollStats(sessionId);
    }, intervalMs);

    this.activeTimers.set(sessionId, timer);
  }

  public stopMonitoring(sessionId: string) {
    const timer = this.activeTimers.get(sessionId);
    if (timer) {
      clearInterval(timer);
      this.activeTimers.delete(sessionId);
    }
    const fastTimer = this.fastFollowupTimers.get(sessionId);
    if (fastTimer) {
      clearTimeout(fastTimer);
      this.fastFollowupTimers.delete(sessionId);
    }
    this.previousSamples.delete(sessionId);
    this.isQuerying.delete(sessionId);
  }

  public stopAll() {
    for (const sessionId of Array.from(this.activeTimers.keys())) {
      this.stopMonitoring(sessionId);
    }
  }

  private async pollStats(sessionId: string) {
    const client = this.sshService.getClient(sessionId);
    if (!client) {
      return;
    }

    if (this.isQuerying.has(sessionId)) {
      return;
    }

    this.isQuerying.add(sessionId);

    const cmd = [
      'echo "===CPU==="',
      'cat /proc/stat 2>/dev/null | grep \'^cpu \'',
      'echo "===MEM==="',
      'cat /proc/meminfo 2>/dev/null | grep -E \'^(MemTotal|MemFree|MemAvailable|Buffers|Cached|SwapTotal|SwapFree):\'',
      'echo "===LOAD==="',
      'cat /proc/loadavg 2>/dev/null',
      'echo "===UPTIME==="',
      'cat /proc/uptime 2>/dev/null',
      'echo "===DISK==="',
      'df -Pk 2>/dev/null | tail -n +2',
      'echo "===NET==="',
      'cat /proc/net/dev 2>/dev/null',
      'echo "===TOP==="',
      '(ps -eo pid,user,%cpu,%mem,comm --sort=-%cpu 2>/dev/null | head -n 6) || (ps -o pid,user,comm 2>/dev/null | head -n 6)',
      'echo "===META==="',
      'nproc 2>/dev/null || grep -c ^processor /proc/cpuinfo 2>/dev/null || echo 0',
      'grep -m1 ^PRETTY_NAME= /etc/os-release 2>/dev/null | cut -d= -f2- | tr -d \'"\' || uname -sr',
    ].join('; ');

    try {
      const output = await new Promise<string>((resolve, reject) => {
        let settled = false;
        let activeStream: any = null;

        const timeoutHandle = setTimeout(() => {
          if (!settled) {
            settled = true;
            try {
              activeStream?.close();
            } catch {
              // ignore
            }
            reject(new Error('Monitor exec timeout'));
          }
        }, EXEC_TIMEOUT_MS);

        const finish = (err: any, result?: string) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeoutHandle);
          if (err) reject(err);
          else resolve(result || '');
        };

        client.exec(cmd, (err, stream) => {
          if (err) return finish(err);
          activeStream = stream;
          let stdout = '';
          stream.on('data', (data: Buffer) => {
            stdout += data.toString('utf-8');
          });
          stream.stderr?.on('data', () => {});
          stream.on('close', () => finish(null, stdout));
          stream.on('error', (e: any) => finish(e));
        });
      });

      const stats = this.parseOutput(sessionId, output);
      if (stats) {
        const mainWindow = this.getMainWindow();
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(`monitor:stats:${sessionId}`, stats);
        }
      }
    } catch {
      // Ignore transient errors or timeouts on command exec
    } finally {
      this.isQuerying.delete(sessionId);
    }
  }

  private parseOutput(sessionId: string, raw: string): HostSystemStats | null {
    if (!raw || !raw.includes('===CPU===')) return null;

    const sections = raw.split(/===[A-Z]+===/);
    // 1: CPU, 2: MEM, 3: LOAD, 4: UPTIME, 5: DISK, 6: NET, 7: TOP, 8: META

    const now = Date.now();
    const prev = this.previousSamples.get(sessionId);

    // 1. Parse CPU
    const cpuRaw = (sections[1] || '').trim();
    const cpuParts = cpuRaw.split(/\s+/).slice(1).map(Number);
    const currCpu = {
      user: cpuParts[0] || 0,
      nice: cpuParts[1] || 0,
      system: cpuParts[2] || 0,
      idle: cpuParts[3] || 0,
      iowait: cpuParts[4] || 0,
      irq: cpuParts[5] || 0,
      softirq: cpuParts[6] || 0,
      steal: cpuParts[7] || 0,
    };

    let cpuUsagePercent = 0;
    if (prev) {
      const prevTotal =
        prev.cpu.user +
        prev.cpu.nice +
        prev.cpu.system +
        prev.cpu.idle +
        prev.cpu.iowait +
        prev.cpu.irq +
        prev.cpu.softirq +
        prev.cpu.steal;

      const currTotal =
        currCpu.user +
        currCpu.nice +
        currCpu.system +
        currCpu.idle +
        currCpu.iowait +
        currCpu.irq +
        currCpu.softirq +
        currCpu.steal;

      const diffTotal = currTotal - prevTotal;
      const diffIdle = currCpu.idle + currCpu.iowait - (prev.cpu.idle + prev.cpu.iowait);

      if (diffTotal > 0) {
        cpuUsagePercent = Math.max(0, Math.min(100, Math.round(((diffTotal - diffIdle) / diffTotal) * 100)));
      }
    }

    // 2. Parse Memory
    const memRaw = sections[2] || '';
    const memMap: Record<string, number> = {};
    for (const line of memRaw.split('\n')) {
      const match = line.match(/^([a-zA-Z]+):\s*(\d+)/);
      if (match) {
        memMap[match[1]] = parseInt(match[2], 10) * 1024;
      }
    }

    const memTotal = memMap['MemTotal'] || 1;
    const memAvailable =
      memMap['MemAvailable'] !== undefined
        ? memMap['MemAvailable']
        : (memMap['MemFree'] || 0) + (memMap['Buffers'] || 0) + (memMap['Cached'] || 0);

    const memUsed = Math.max(0, memTotal - memAvailable);
    const memUsagePercent = Math.max(0, Math.min(100, Math.round((memUsed / memTotal) * 100)));

    const swapTotal = memMap['SwapTotal'] || 0;
    const swapFree = memMap['SwapFree'] || 0;
    const swapUsed = Math.max(0, swapTotal - swapFree);
    const swapPercent = swapTotal > 0 ? Math.round((swapUsed / swapTotal) * 100) : 0;

    // 3. Parse Load Average
    const loadRaw = (sections[3] || '').trim().split(/\s+/);
    const loadAvg: [number, number, number] = [
      parseFloat(loadRaw[0]) || 0,
      parseFloat(loadRaw[1]) || 0,
      parseFloat(loadRaw[2]) || 0,
    ];

    // 4. Parse Uptime
    const uptimeRaw = (sections[4] || '').trim().split(/\s+/);
    const uptime = Math.floor(parseFloat(uptimeRaw[0]) || 0);

    // 5. Parse Disks (all real filesystems: /, /data, /mnt, etc., filtering virtual/pseudo mounts)
    const diskLines = (sections[5] || '').trim().split('\n').filter(Boolean);
    const disks: DiskPartitionStats[] = [];
    const seenMounts = new Set<string>();
    const SKIP_FS = /^(tmpfs|devtmpfs|udev|overlay|squashfs|none|efivarfs|cgroup|proc|sysfs|devpts|mqueue|hugetlbfs|tracefs|debugfs|fusectl|securityfs|pstore|configfs|binfmt_misc)/i;
    const SKIP_MOUNT = /^(\/dev|\/proc|\/sys|\/run|\/snap|\/boot\/efi|\/var\/lib\/docker\/|\/var\/lib\/containerd\/)/i;

    for (const line of diskLines) {
      const parts = line.trim().split(/\s+/);
      if (parts.length < 6) continue;
      const filesystem = parts[0];
      const total = (parseInt(parts[1], 10) || 0) * 1024;
      const used = (parseInt(parts[2], 10) || 0) * 1024;
      const available = (parseInt(parts[3], 10) || 0) * 1024;
      const usagePercent = parseInt((parts[4] || '0').replace('%', ''), 10) || 0;
      const mount = parts.slice(5).join(' ');

      if (total <= 0) continue;
      if (SKIP_FS.test(filesystem) || (mount !== '/' && SKIP_MOUNT.test(mount))) continue;
      if (seenMounts.has(mount)) continue;
      seenMounts.add(mount);

      disks.push({ filesystem, mount, total, used, available, usagePercent });
    }

    // Sort root '/' first, then largest disks first
    disks.sort((a, b) => {
      if (a.mount === '/') return -1;
      if (b.mount === '/') return 1;
      return b.total - a.total;
    });

    const diskStats: DiskPartitionStats = disks[0] || {
      filesystem: '/',
      mount: '/',
      total: 0,
      used: 0,
      available: 0,
      usagePercent: 0,
    };

    // 6. Parse Network (exclude loopback and Docker/virtual bridge interfaces to avoid double counting)
    const netRaw = sections[6] || '';
    let physicalRx = 0;
    let physicalTx = 0;
    let fallbackRx = 0;
    let fallbackTx = 0;
    let foundPhysical = false;

    for (const line of netRaw.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || !trimmed.includes(':')) continue;
      const colonIdx = trimmed.indexOf(':');
      const iface = trimmed.slice(0, colonIdx).trim();
      const dataPart = trimmed.slice(colonIdx + 1).trim();
      if (!iface || iface === 'lo' || !dataPart) continue;

      const values = dataPart.split(/\s+/).map(Number);
      if (values.length >= 9) {
        const rx = values[0] || 0;
        const tx = values[8] || 0;
        fallbackRx += rx;
        fallbackTx += tx;
        if (!VIRTUAL_IFACE_REGEX.test(iface)) {
          foundPhysical = true;
          physicalRx += rx;
          physicalTx += tx;
        }
      }
    }

    const totalRxBytes = foundPhysical ? physicalRx : fallbackRx;
    const totalTxBytes = foundPhysical ? physicalTx : fallbackTx;

    let rxBytesPerSec = 0;
    let txBytesPerSec = 0;

    if (prev && prev.timestamp < now) {
      const deltaSec = (now - prev.timestamp) / 1000;
      if (deltaSec > 0.3) {
        rxBytesPerSec = Math.max(0, Math.round((totalRxBytes - prev.net.rxBytes) / deltaSec));
        txBytesPerSec = Math.max(0, Math.round((totalTxBytes - prev.net.txBytes) / deltaSec));
      }
    }

    // 7. Parse Top Processes
    const topRaw = sections[7] || '';
    const topProcesses: ProcessInfo[] = [];
    const topLines = topRaw.trim().split('\n').filter(Boolean);

    for (let i = 1; i < topLines.length && i <= 6; i++) {
      const parts = topLines[i].trim().split(/\s+/);
      if (parts.length >= 5) {
        const pid = parseInt(parts[0], 10) || 0;
        const user = parts[1] || '';
        const cpu = parseFloat(parts[2]) || 0;
        const mem = parseFloat(parts[3]) || 0;
        const command = parts.slice(4).join(' ');
        if (pid > 0) {
          topProcesses.push({ pid, user, cpu, mem, command });
        }
      } else if (parts.length >= 3) {
        // BusyBox ps fallback (PID USER COMMAND)
        const pid = parseInt(parts[0], 10) || 0;
        const user = parts[1] || '';
        const command = parts.slice(2).join(' ');
        if (pid > 0) {
          topProcesses.push({ pid, user, cpu: 0, mem: 0, command });
        }
      }
    }

    // 8. Parse Meta (CPU cores & OS name)
    const metaLines = (sections[8] || '').trim().split('\n').filter(Boolean);
    const cores = parseInt(metaLines[0] || '0', 10) || undefined;
    const osName = metaLines[1]?.trim() || undefined;

    // Update previous sample
    this.previousSamples.set(sessionId, {
      timestamp: now,
      cpu: currCpu,
      net: {
        rxBytes: totalRxBytes,
        txBytes: totalTxBytes,
      },
    });

    return {
      timestamp: now,
      osName,
      cpu: {
        usagePercent: cpuUsagePercent,
        cores,
      },
      memory: {
        total: memTotal,
        used: memUsed,
        free: memMap['MemFree'] || 0,
        available: memAvailable,
        usagePercent: memUsagePercent,
        swapTotal,
        swapUsed,
        swapPercent,
      },
      disk: diskStats,
      disks,
      network: {
        rxBytesPerSec,
        txBytesPerSec,
      },
      loadAvg,
      uptime,
      topProcesses,
    };
  }

  public async killProcess(sessionId: string, pid: number, force: boolean = false): Promise<{ success: boolean; error?: string }> {
    if (!Number.isInteger(pid) || pid <= 1) {
      return { success: false, error: '无效的进程 PID' };
    }
    const client = this.sshService.getClient(sessionId);
    if (!client) {
      return { success: false, error: 'SSH 会话未连接' };
    }

    const signal = force ? '-9' : '-15';
    return new Promise((resolve) => {
      client.exec(`kill ${signal} ${pid}`, (err, stream) => {
        if (err) return resolve({ success: false, error: err.message });
        let stderr = '';
        stream.stderr?.on('data', (d: Buffer) => {
          stderr += d.toString('utf-8');
        });
        stream.on('close', (code: number) => {
          if (code === 0) {
            // Trigger immediate refresh after killing process
            setTimeout(() => this.pollStats(sessionId), 400);
            resolve({ success: true });
          } else {
            resolve({ success: false, error: stderr.trim() || `结束进程失败 (exit ${code})` });
          }
        });
        stream.on('error', (e: any) => resolve({ success: false, error: e.message }));
      });
    });
  }
}
