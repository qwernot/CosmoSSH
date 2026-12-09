import { Client, ClientChannel, ConnectConfig } from 'ssh2';
import { HostConfig } from '../shared/types';

interface SSHSession {
  client: Client;
  channel?: ClientChannel;
  hostConfig: HostConfig;
  rows: number;
  cols: number;
}

export class SSHService {
  private sessions = new Map<string, SSHSession>();
  private pendingSizes = new Map<string, { rows: number; cols: number }>();

  public connect(
    sessionId: string,
    hostConfig: HostConfig,
    rows: number,
    cols: number,
    onData: (data: string) => void,
    onClose: (hadError: boolean) => void,
    onError: (err: Error) => void
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      // Disconnect existing session safely before establishing a new one
      const pending = this.pendingSizes.get(sessionId);
      const effectiveRows = pending?.rows || rows || 24;
      const effectiveCols = pending?.cols || cols || 80;
      this.disconnect(sessionId);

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
        if (!hostConfig.privateKey) {
          return reject(new Error('Private key is required'));
        }
        config.privateKey = hostConfig.privateKey;
        if (hostConfig.passphrase) {
          config.passphrase = hostConfig.passphrase;
        }
      }

      let isResolved = false;
      let closeNotified = false;

      const emitCloseOnce = (hadError: boolean) => {
        // Guard against stale disconnect events from a replaced session deleting the new session
        if (this.sessions.get(sessionId)?.client === client) {
          this.sessions.delete(sessionId);
        }
        if (!closeNotified) {
          closeNotified = true;
          onClose(hadError);
        }
      };

      // Support PAM / KbdInteractiveAuthentication servers when using password auth
      client.on('keyboard-interactive', (_name, _instructions, _lang, prompts, finish) => {
        if (hostConfig.authType === 'password' && hostConfig.password !== undefined) {
          finish(prompts.map(() => hostConfig.password || ''));
        } else {
          finish([]);
        }
      });

      client.on('ready', () => {
        const currentSession = this.sessions.get(sessionId);
        const initialRows = currentSession?.rows || rows || 24;
        const initialCols = currentSession?.cols || cols || 80;
        client.shell(
          {
            term: 'xterm-256color',
            rows: initialRows,
            cols: initialCols,
          },
          (err, stream) => {
            if (err) {
              if (!isResolved) {
                isResolved = true;
                reject(err);
              }
              onError(err);
              return;
            }

            const session = this.sessions.get(sessionId);
            if (session && session.client === client) {
              session.channel = stream;
              // Sync again if resize arrived while shell channel was opening
              if (session.rows !== initialRows || session.cols !== initialCols) {
                try {
                  stream.setWindow(session.rows, session.cols, 0, 0);
                } catch {
                  // ignore
                }
              }
            }

            stream.on('data', (data: Buffer) => {
              onData(data.toString('utf-8'));
            });

            stream.stderr?.on('data', (data: Buffer) => {
              onData(data.toString('utf-8'));
            });

            stream.on('close', () => {
              emitCloseOnce(false);
            });

            if (!isResolved) {
              isResolved = true;
              resolve();
            }
          }
        );
      });

      client.on('error', (err) => {
        if (!isResolved) {
          isResolved = true;
          reject(err);
        }
        onError(err);
      });

      (client as any).on('close', (hadError?: boolean) => {
        emitCloseOnce(Boolean(hadError));
      });

      this.sessions.set(sessionId, {
        client,
        hostConfig,
        rows: effectiveRows,
        cols: effectiveCols,
      });

      try {
        client.connect(config);
      } catch (err: any) {
        if (this.sessions.get(sessionId)?.client === client) {
          this.sessions.delete(sessionId);
        }
        reject(err);
      }
    });
  }

  public write(sessionId: string, data: string): boolean {
    const session = this.sessions.get(sessionId);
    if (session && session.channel) {
      session.channel.write(data);
      return true;
    }
    return false;
  }

  public resize(sessionId: string, rows: number, cols: number): boolean {
    if (rows <= 0 || cols <= 0) {
      return false;
    }
    this.pendingSizes.set(sessionId, { rows, cols });
    const session = this.sessions.get(sessionId);
    if (!session) {
      return true;
    }
    session.rows = rows;
    session.cols = cols;
    if (session.channel) {
      try {
        session.channel.setWindow(rows, cols, 0, 0);
        return true;
      } catch {
        return false;
      }
    }
    return true;
  }

  public disconnect(sessionId: string): void {
    this.pendingSizes.delete(sessionId);
    const session = this.sessions.get(sessionId);
    if (session) {
      // Remove first so any synchronous or async close callback sees this session as already replaced/removed
      this.sessions.delete(sessionId);
      try {
        if (session.channel) {
          session.channel.close();
        }
        session.client.end();
      } catch {
        // ignore error on close
      }
    }
  }

  public disconnectAll(): void {
    for (const sessionId of Array.from(this.sessions.keys())) {
      this.disconnect(sessionId);
    }
  }

  public getClient(sessionId: string): Client | undefined {
    return this.sessions.get(sessionId)?.client;
  }
}
