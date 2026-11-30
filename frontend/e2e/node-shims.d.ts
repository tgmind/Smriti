// Minimal ambient declarations for Node 26 built-ins used in E2E helpers
// (frontend/node_modules does not install @types/node per R7 disk-space constraint)

declare module 'node:child_process' {
  export interface ChildProcess {
    pid?: number;
    stdout: NodeJS.ReadableStream | null;
    stderr: NodeJS.ReadableStream | null;
    exitCode: number | null;
    killed: boolean;
    kill(signal?: string | number): boolean;
    on(event: string, listener: (...args: any[]) => void): this;
    once(event: string, listener: (...args: any[]) => void): this;
  }
  export function spawn(
    command: string,
    args?: readonly string[],
    options?: Record<string, any>
  ): ChildProcess;
}

declare module 'node:fs' {
  export function mkdtempSync(prefix: string): string;
  export function rmSync(
    path: string,
    options?: { recursive?: boolean; force?: boolean; maxRetries?: number; retryDelay?: number }
  ): void;
  export function existsSync(path: string): boolean;
  export function readFileSync(path: string, encoding: 'utf8' | 'utf-8'): string;
  export function realpathSync(path: string): string;
}

declare module 'node:net' {
  export interface AddressInfo {
    port: number;
    family: string;
    address: string;
  }
  export interface Server {
    listen(port?: number, host?: string, cb?: () => void): this;
    address(): AddressInfo | string | null;
    close(cb?: (err?: Error) => void): this;
    on(event: string, listener: (...args: any[]) => void): this;
  }
  export function createServer(): Server;
}

declare module 'node:os' {
  export function tmpdir(): string;
}

declare module 'node:path' {
  export function join(...paths: string[]): string;
  export function resolve(...paths: string[]): string;
  export function dirname(p: string): string;
}

declare namespace NodeJS {
  interface ReadableStream {
    on(event: 'data', listener: (chunk: Buffer | string) => void): this;
    on(event: string, listener: (...args: any[]) => void): this;
  }
}

declare var process: {
  execPath: string;
  env: Record<string, string | undefined>;
  cwd(): string;
  kill(pid: number, signal?: string | number): boolean;
};

declare var Buffer: {
  from(data: string | Uint8Array, encoding?: string): Uint8Array & { toString(enc?: string): string };
  concat(list: Uint8Array[]): Uint8Array;
};
