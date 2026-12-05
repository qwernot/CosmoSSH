import { Client, SFTPWrapper, ConnectConfig, Stats } from 'ssh2';
import path from 'path';
import fs from 'fs';
import { HostConfig, SFTPFileItem } from '../shared/types';
import { SSHService } from './ssh-service';

interface SFTPSession {
  client: Client;
  sftp: SFTPWrapper;
  isDedicatedClient: boolean;
  currentPath: string;
  fingerprint: string;
}

const MAX_EDITABLE_FILE_BYTES = 2 * 1024 * 1024; // 2 MB

function buildHostFingerprint(hostConfig: HostConfig): string {
  return [
    hostConfig.host,
    hostConfig.port || 22,
    hostConfig.username,
    hostConfig.authType,
    hostConfig.password || '',
    hostConfig.privateKey || '',
    hostConfig.passphrase || '',
  ].join('\0');
}

export class SFTPService {
  private sessions = new Map<string, SFTPSession>();
  private pendingSessions = new Map<string, Promise<SFTPSession>>();

  constructor(private sshService: SSHService) {}

  public async getOrOpenSession(
    sessionId: string,
    hostConfig: HostConfig
  ): Promise<SFTPSession> {
    const fingerprint = buildHostFingerprint(hostConfig);
    const existing = this.sessions.get(sessionId);
    if (existing) {
      if (existing.fingerprint === fingerprint) {
        return existing;
      }
      // Host credentials/address changed: tear down stale cached SFTP session
      this.disconnect(sessionId);
    }

    const pending = this.pendingSessions.get(sessionId);
    if (pending) {
      return pending;
    }

    const connectPromise = this.openSessionInternal(sessionId, hostConfig, fingerprint).finally(() => {
      this.pendingSessions.delete(sessionId);
    });
    this.pendingSessions.set(sessionId, connectPromise);
    return connectPromise;
  }

  private openSessionInternal(
    sessionId: string,
    hostConfig: HostConfig,
    fingerprint: string
  ): Promise<SFTPSession> {
    // Check if there is an active SSH terminal client we can reuse
    const terminalClient = this.sshService.getClient(sessionId);
    if (terminalClient) {
      return new Promise((resolve, reject) => {
        terminalClient.sftp((err, sftp) => {
          if (err) return reject(err);
          const session: SFTPSession = {
            client: terminalClient,
            sftp,
            isDedicatedClient: false,
            currentPath: '.',
            fingerprint,
          };
          const evict = () => {
            if (this.sessions.get(sessionId) === session) {
              this.sessions.delete(sessionId);
            }
          };
          sftp.on('close', evict);
          (terminalClient as any).once('close', evict);
          this.sessions.set(sessionId, session);
          resolve(session);
        });
      });
    }

    // Otherwise create dedicated client
    const client = new Client();
    const config: ConnectConfig = {
      host: hostConfig.host,
      port: hostConfig.port || 22,
      username: hostConfig.username,
      readyTimeout: 20000,
      keepaliveInterval: 15000,
      keepaliveCountMax: 3,
    };

    if (hostConfig.authType === 'password') {
      config.password = hostConfig.password;
      config.tryKeyboard = true;
    } else if (hostConfig.authType === 'privateKey') {
      config.privateKey = hostConfig.privateKey;
      if (hostConfig.passphrase) {
        config.passphrase = hostConfig.passphrase;
      }
    }

    return new Promise((resolve, reject) => {
      let settled = false;

      // Support PAM / KbdInteractiveAuthentication servers when using password auth
      client.on('keyboard-interactive', (_name, _instructions, _lang, prompts, finish) => {
        if (hostConfig.authType === 'password' && hostConfig.password !== undefined) {
          finish(prompts.map(() => hostConfig.password || ''));
        } else {
          finish([]);
        }
      });

      client.on('ready', () => {
        client.sftp((err, sftp) => {
          if (err) {
            client.end();
            if (!settled) {
              settled = true;
              reject(err);
            }
            return;
          }
          const session: SFTPSession = {
            client,
            sftp,
            isDedicatedClient: true,
            currentPath: '.',
            fingerprint,
          };
          sftp.on('close', () => {
            if (this.sessions.get(sessionId) === session) {
              this.sessions.delete(sessionId);
            }
          });
          this.sessions.set(sessionId, session);
          if (!settled) {
            settled = true;
            resolve(session);
          }
        });
      });

      client.on('error', (err) => {
        if (this.sessions.get(sessionId)?.client === client) {
          this.sessions.delete(sessionId);
        }
        if (!settled) {
          settled = true;
          reject(err);
        }
      });

      client.on('close', () => {
        if (this.sessions.get(sessionId)?.client === client) {
          this.sessions.delete(sessionId);
        }
      });

      try {
        client.connect(config);
      } catch (e) {
        if (!settled) {
          settled = true;
          reject(e);
        }
      }
    });
  }

  private statRemote(sftp: SFTPWrapper, remotePath: string): Promise<Stats> {
    return new Promise((resolve, reject) => {
      sftp.stat(remotePath, (err, stats) => {
        if (err) return reject(err);
        resolve(stats);
      });
    });
  }

  private lstatRemote(sftp: SFTPWrapper, remotePath: string): Promise<Stats> {
    return new Promise((resolve, reject) => {
      sftp.lstat(remotePath, (err, stats) => {
        if (err) return reject(err);
        resolve(stats);
      });
    });
  }

  public async listDirectory(
    sessionId: string,
    hostConfig: HostConfig,
    dirPath: string
  ): Promise<{ path: string; files: SFTPFileItem[] }> {
    const session = await this.getOrOpenSession(sessionId, hostConfig);

    return new Promise((resolve, reject) => {
      // Resolve path
      session.sftp.realpath(dirPath || '.', (realErr, resolvedPath) => {
        const targetPath = realErr ? (dirPath || '/') : resolvedPath;

        session.sftp.readdir(targetPath, (err, list) => {
          if (err) return reject(err);

          session.currentPath = targetPath;

          const files: SFTPFileItem[] = list.map((item) => {
            let type: 'd' | '-' | 'l' = '-';
            const mode = item.attrs.mode;
            if ((mode & 0o170000) === 0o040000) {
              type = 'd';
            } else if ((mode & 0o170000) === 0o120000) {
              type = 'l';
            }

            return {
              name: item.filename,
              type,
              size: item.attrs.size,
              modifyTime: item.attrs.mtime,
              accessTime: item.attrs.atime,
              permissions: mode & 0o777,
              modeStr: item.longname?.split(' ')[0] || '',
            };
          });

          // Sort: directories first, then alphabetical
          files.sort((a, b) => {
            if (a.type === 'd' && b.type !== 'd') return -1;
            if (a.type !== 'd' && b.type === 'd') return 1;
            return a.name.localeCompare(b.name);
          });

          resolve({ path: targetPath, files });
        });
      });
    });
  }

  public async readFile(
    sessionId: string,
    hostConfig: HostConfig,
    filePath: string
  ): Promise<string> {
    const session = await this.getOrOpenSession(sessionId, hostConfig);

    // Guard against opening huge files in the in-app text editor
    try {
      const stats = await this.statRemote(session.sftp, filePath);
      if (stats.size > MAX_EDITABLE_FILE_BYTES) {
        const sizeMB = (stats.size / (1024 * 1024)).toFixed(2);
        throw new Error(`文件体积为 ${sizeMB} MB，超过在线编辑上限 (2 MB)，请直接下载到本地查看`);
      }
    } catch (err: any) {
      if (err?.message?.includes('超过在线编辑上限')) {
        throw err;
      }
    }

    return new Promise((resolve, reject) => {
      const stream = session.sftp.createReadStream(filePath);
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      let checkedBinary = false;

      stream.on('data', (chunk: Buffer | string) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.length;
        if (totalBytes > MAX_EDITABLE_FILE_BYTES) {
          stream.destroy();
          reject(new Error('文件体积超过在线编辑上限 (2 MB)，请直接下载到本地查看'));
          return;
        }
        if (!checkedBinary && buf.length > 0) {
          checkedBinary = true;
          const sample = buf.subarray(0, Math.min(buf.length, 4096));
          if (sample.includes(0)) {
            stream.destroy();
            reject(new Error('检测到二进制文件，暂不支持在线文本编辑，请下载到本地打开'));
            return;
          }
        }
        chunks.push(buf);
      });
      stream.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
      stream.on('error', (err: any) => reject(err));
    });
  }

  public async writeFile(
    sessionId: string,
    hostConfig: HostConfig,
    filePath: string,
    content: string
  ): Promise<void> {
    const session = await this.getOrOpenSession(sessionId, hostConfig);

    return new Promise((resolve, reject) => {
      const stream = session.sftp.createWriteStream(filePath, { encoding: 'utf-8' });
      stream.on('finish', () => resolve());
      stream.on('error', (err: any) => reject(err));
      stream.end(content);
    });
  }

  private async ensureRemoteDir(sftp: SFTPWrapper, remoteDir: string): Promise<void> {
    return new Promise((resolve) => {
      sftp.mkdir(remoteDir, () => resolve());
    });
  }

  private computeLocalTotalBytes(localPath: string): number {
    try {
      const stats = fs.lstatSync(localPath);
      if (stats.isSymbolicLink()) return 0;
      if (!stats.isDirectory()) return stats.size;
      let total = 0;
      for (const entry of fs.readdirSync(localPath)) {
        total += this.computeLocalTotalBytes(path.join(localPath, entry));
      }
      return total;
    } catch {
      return 0;
    }
  }

  private async uploadRecursive(
    sftp: SFTPWrapper,
    localPath: string,
    remotePath: string,
    tracker: { transferred: number; total: number },
    onProgress?: (transferred: number, total: number) => void
  ): Promise<void> {
    const stats = fs.lstatSync(localPath);
    if (stats.isSymbolicLink()) {
      return;
    }

    if (stats.isDirectory()) {
      await this.ensureRemoteDir(sftp, remotePath);
      const entries = fs.readdirSync(localPath);
      for (const entry of entries) {
        const subLocal = path.join(localPath, entry);
        const subRemote = remotePath.endsWith('/') ? `${remotePath}${entry}` : `${remotePath}/${entry}`;
        await this.uploadRecursive(sftp, subLocal, subRemote, tracker, onProgress);
      }
      return;
    }

    const fileSize = stats.size;
    const baseTransferred = tracker.transferred;
    await new Promise<void>((resolve, reject) => {
      sftp.fastPut(
        localPath,
        remotePath,
        {
          step: (fileTransferred) => {
            if (onProgress) {
              onProgress(baseTransferred + fileTransferred, Math.max(tracker.total, baseTransferred + fileTransferred));
            }
          },
        },
        (err) => {
          if (err) return reject(err);
          tracker.transferred = baseTransferred + fileSize;
          if (onProgress) {
            onProgress(tracker.transferred, Math.max(tracker.total, tracker.transferred));
          }
          resolve();
        }
      );
    });
  }

  public async upload(
    sessionId: string,
    hostConfig: HostConfig,
    localPath: string,
    remotePath: string,
    onProgress?: (transferred: number, total: number) => void
  ): Promise<void> {
    const session = await this.getOrOpenSession(sessionId, hostConfig);
    const total = Math.max(1, this.computeLocalTotalBytes(localPath));
    const tracker = { transferred: 0, total };
    await this.uploadRecursive(session.sftp, localPath, remotePath, tracker, onProgress);
    if (onProgress) onProgress(tracker.total, tracker.total);
  }

  private async computeRemoteTotalBytes(sftp: SFTPWrapper, remotePath: string, depth: number = 0): Promise<number> {
    if (depth > 32) return 0;
    try {
      const stats = await this.lstatRemote(sftp, remotePath);
      if (stats.isSymbolicLink()) return 0;
      if (!stats.isDirectory()) return stats.size || 0;
      const entries = await new Promise<any[]>((resolve, reject) => {
        sftp.readdir(remotePath, (err, list) => (err ? reject(err) : resolve(list)));
      });
      let total = 0;
      for (const entry of entries) {
        if (entry.filename === '.' || entry.filename === '..') continue;
        const mode = entry.attrs?.mode ?? 0;
        if ((mode & 0o170000) === 0o120000) continue; // skip symlinks to prevent loops
        if ((mode & 0o170000) === 0o040000) {
          const subRemote = remotePath.endsWith('/') ? `${remotePath}${entry.filename}` : `${remotePath}/${entry.filename}`;
          total += await this.computeRemoteTotalBytes(sftp, subRemote, depth + 1);
        } else {
          total += entry.attrs?.size || 0;
        }
      }
      return total;
    } catch {
      return 0;
    }
  }

  private async downloadRecursive(
    sftp: SFTPWrapper,
    remotePath: string,
    localPath: string,
    tracker: { transferred: number; total: number },
    onProgress?: (transferred: number, total: number) => void,
    isRoot: boolean = false
  ): Promise<void> {
    // Use lstat for child items to prevent infinite symlink loops; allow stat on explicitly selected root item
    const stats = isRoot
      ? await this.statRemote(sftp, remotePath)
      : await this.lstatRemote(sftp, remotePath);

    if (!isRoot && stats.isSymbolicLink()) {
      return;
    }

    if (stats.isDirectory()) {
      fs.mkdirSync(localPath, { recursive: true });
      const entries = await new Promise<any[]>((resolve, reject) => {
        sftp.readdir(remotePath, (err, list) => {
          if (err) return reject(err);
          resolve(list);
        });
      });

      for (const entry of entries) {
        if (entry.filename === '.' || entry.filename === '..') continue;
        const mode = entry.attrs?.mode ?? 0;
        if ((mode & 0o170000) === 0o120000) continue; // safely skip symlinks inside directory
        const subRemote = remotePath.endsWith('/') ? `${remotePath}${entry.filename}` : `${remotePath}/${entry.filename}`;
        const subLocal = path.join(localPath, entry.filename);
        await this.downloadRecursive(sftp, subRemote, subLocal, tracker, onProgress, false);
      }
      return;
    }

    const fileSize = stats.size || 0;
    const baseTransferred = tracker.transferred;
    await new Promise<void>((resolve, reject) => {
      sftp.fastGet(
        remotePath,
        localPath,
        {
          step: (fileTransferred) => {
            if (onProgress) {
              onProgress(baseTransferred + fileTransferred, Math.max(tracker.total, baseTransferred + fileTransferred));
            }
          },
        },
        (err) => {
          if (err) return reject(err);
          tracker.transferred = baseTransferred + fileSize;
          if (onProgress) {
            onProgress(tracker.transferred, Math.max(tracker.total, tracker.transferred));
          }
          resolve();
        }
      );
    });
  }

  public async download(
    sessionId: string,
    hostConfig: HostConfig,
    remotePath: string,
    localPath: string,
    onProgress?: (transferred: number, total: number) => void
  ): Promise<void> {
    const session = await this.getOrOpenSession(sessionId, hostConfig);
    const total = Math.max(1, await this.computeRemoteTotalBytes(session.sftp, remotePath));
    const tracker = { transferred: 0, total };
    await this.downloadRecursive(session.sftp, remotePath, localPath, tracker, onProgress, true);
    if (onProgress) onProgress(tracker.total, tracker.total);
  }

  private async deleteDirRecursive(sftp: SFTPWrapper, remoteDir: string): Promise<void> {
    const entries = await new Promise<any[]>((resolve, reject) => {
      sftp.readdir(remoteDir, (err, list) => {
        if (err) return reject(err);
        resolve(list);
      });
    });

    for (const entry of entries) {
      if (entry.filename === '.' || entry.filename === '..') continue;
      const childPath = remoteDir.endsWith('/') ? `${remoteDir}${entry.filename}` : `${remoteDir}/${entry.filename}`;
      // Only recurse into real directories (mode 0o040000); symlinks (0o120000) are safely unlinked without following
      const isChildDir = (entry.attrs.mode & 0o170000) === 0o040000;
      if (isChildDir) {
        await this.deleteDirRecursive(sftp, childPath);
      } else {
        await new Promise<void>((resolve, reject) => {
          sftp.unlink(childPath, (err) => (err ? reject(err) : resolve()));
        });
      }
    }

    await new Promise<void>((resolve, reject) => {
      sftp.rmdir(remoteDir, (err) => (err ? reject(err) : resolve()));
    });
  }

  public async delete(
    sessionId: string,
    hostConfig: HostConfig,
    remotePath: string,
    isDir: boolean
  ): Promise<void> {
    const session = await this.getOrOpenSession(sessionId, hostConfig);

    if (isDir) {
      await this.deleteDirRecursive(session.sftp, remotePath);
      return;
    }

    return new Promise((resolve, reject) => {
      session.sftp.unlink(remotePath, (err) => {
        if (err) return reject(err);
        resolve();
      });
    });
  }

  public async rename(
    sessionId: string,
    hostConfig: HostConfig,
    oldPath: string,
    newPath: string
  ): Promise<void> {
    const session = await this.getOrOpenSession(sessionId, hostConfig);

    return new Promise((resolve, reject) => {
      session.sftp.rename(oldPath, newPath, (err) => {
        if (err) return reject(err);
        resolve();
      });
    });
  }

  public async mkdir(
    sessionId: string,
    hostConfig: HostConfig,
    dirPath: string
  ): Promise<void> {
    const session = await this.getOrOpenSession(sessionId, hostConfig);

    return new Promise((resolve, reject) => {
      session.sftp.mkdir(dirPath, (err) => {
        if (err) return reject(err);
        resolve();
      });
    });
  }

  public async chmod(
    sessionId: string,
    hostConfig: HostConfig,
    remotePath: string,
    mode: number
  ): Promise<void> {
    const session = await this.getOrOpenSession(sessionId, hostConfig);

    return new Promise((resolve, reject) => {
      session.sftp.chmod(remotePath, mode, (err) => {
        if (err) return reject(err);
        resolve();
      });
    });
  }

  public disconnect(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (session) {
      this.sessions.delete(sessionId);
      if (session.isDedicatedClient) {
        try {
          session.client.end();
        } catch {
          // ignore
        }
      }
    }
  }

  public disconnectAll(): void {
    for (const sessionId of Array.from(this.sessions.keys())) {
      this.disconnect(sessionId);
    }
  }
}
