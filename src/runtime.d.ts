/**
 * Minimal ambient declarations for built-in runtime modules used in zero-dependency M0.
 * Replaceable with `@types/bun` / `@types/node` if external devDependencies are later approved.
 */

declare module "node:crypto" {
  export interface Hash {
    update(data: string | Uint8Array): this;
    digest(encoding: "hex"): string;
  }
  export function createHash(algorithm: "sha256"): Hash;
}

declare module "node:fs" {
  export interface Stats {
    readonly size: number;
    readonly dev: number;
    readonly ino: number;
    isDirectory(): boolean;
    isFile(): boolean;
    isSymbolicLink(): boolean;
  }
  export function readFileSync(path: string, encoding: "utf8"): string;
  export function readFileSync(path: string): Uint8Array;
  export function readdirSync(path: string): string[];
  export interface Dirent {
    readonly name: string;
    isDirectory(): boolean;
    isFile(): boolean;
    isSymbolicLink(): boolean;
  }
  export function readdirSync(path: string, options: { withFileTypes: true }): Dirent[];
  export function appendFileSync(path: string, data: string | Uint8Array): void;
  export function cpSync(source: string, destination: string, options?: { recursive?: boolean }): void;
  export function statSync(path: string): Stats;
  export function lstatSync(path: string): Stats;
  export function realpathSync(path: string): string;
  export function readlinkSync(path: string): string;
  export function existsSync(path: string): boolean;
  export function mkdirSync(path: string, options?: { recursive?: boolean; mode?: number }): string | undefined;
  export function mkdtempSync(prefix: string): string;
  export function rmSync(path: string, options?: { recursive?: boolean; force?: boolean }): void;
  export function writeFileSync(path: string, data: string | Uint8Array, options?: { readonly flag?: string; readonly mode?: number }): void;
  export function renameSync(oldPath: string, newPath: string): void;
  export function linkSync(existingPath: string, newPath: string): void;
  export function copyFileSync(source: string, destination: string): void;
  export function unlinkSync(path: string): void;
  export function symlinkSync(target: string, path: string): void;
  export function chmodSync(path: string, mode: number): void;
  export const constants: { readonly O_RDONLY: number; readonly O_NOFOLLOW: number; readonly O_NONBLOCK: number };
  export function openSync(path: string, flags: string | number): number;
  export function fstatSync(fd: number): Stats;
  export function readSync(
    fd: number,
    buffer: Uint8Array,
    offset: number,
    length: number,
    position: number | null,
  ): number;
  export function closeSync(fd: number): void;
  export function fsyncSync(fd: number): void;
}

declare module "node:os" {
  export function homedir(): string;
  export function tmpdir(): string;
  export function platform(): string;
}

declare module "node:path" {
  export const sep: string;
  export function join(...paths: string[]): string;
  export function resolve(...paths: string[]): string;
  export function dirname(path: string): string;
  export function basename(path: string): string;
  export function relative(from: string, to: string): string;
  export function normalize(path: string): string;
  export function isAbsolute(path: string): boolean;
}

declare class TextDecoder {
  constructor(label?: string, options?: { fatal?: boolean });
  decode(input?: Uint8Array, options?: { stream?: boolean }): string;
}

declare class TextEncoder {
  encode(input?: string): Uint8Array;
}

declare class URL {
  constructor(input: string, base?: string);
  readonly href: string;
  readonly origin: string;
  readonly protocol: string;
  readonly username: string;
  readonly password: string;
  readonly host: string;
  readonly hostname: string;
  readonly port: string;
  readonly pathname: string;
  readonly search: string;
  readonly hash: string;
  toString(): string;
}

declare class Headers {
  constructor(init?: Record<string, string> | readonly (readonly [string, string])[]);
  get(name: string): string | null;
  has(name: string): boolean;
  forEach(callback: (value: string, key: string) => void): void;
}

interface ReadableStreamDefaultController<T = unknown> {
  enqueue(chunk: T): void;
  close(): void;
  error(err?: unknown): void;
}

interface ReadableStreamDefaultReadResult<T> {
  readonly done: boolean;
  readonly value?: T;
}

interface ReadableStreamDefaultReader<T = unknown> {
  read(): Promise<ReadableStreamDefaultReadResult<T>>;
  cancel(reason?: unknown): Promise<void>;
  releaseLock(): void;
}

declare class ReadableStream<T = Uint8Array> {
  constructor(underlyingSource?: {
    start?(controller: ReadableStreamDefaultController<T>): void | Promise<void>;
    pull?(controller: ReadableStreamDefaultController<T>): void | Promise<void>;
    cancel?(reason?: unknown): void | Promise<void>;
  }, strategy?: { readonly highWaterMark?: number });
  cancel(reason?: unknown): Promise<void>;
  getReader(): ReadableStreamDefaultReader<T>;
}

interface AbortSignal {
  readonly aborted: boolean;
  readonly reason?: unknown;
  addEventListener(type: "abort", listener: () => void, options?: { once?: boolean }): void;
  removeEventListener(type: "abort", listener: () => void): void;
}

declare class AbortController {
  readonly signal: AbortSignal;
  abort(reason?: unknown): void;
}

interface RequestInit {
  readonly method?: string;
  readonly headers?: Record<string, string> | Headers;
  readonly body?: string;
  readonly signal?: AbortSignal;
  readonly redirect?: "follow" | "error" | "manual";
  /** Credentials mode. Odyssey always omits credentials for outbound downloads. */
  readonly credentials?: "omit" | "same-origin" | "include";
}

declare class Response {
  constructor(
    body?: string | ReadableStream<Uint8Array> | null,
    init?: { status?: number; headers?: Record<string, string> },
  );
  readonly ok: boolean;
  readonly status: number;
  readonly statusText: string;
  readonly headers: Headers;
  readonly body: ReadableStream<Uint8Array> | null;
  text(): Promise<string>;
  json(): Promise<unknown>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

declare function fetch(input: string | URL, init?: RequestInit): Promise<Response>;
declare function setTimeout(callback: () => void, ms?: number): unknown;
declare function clearTimeout(id: unknown): void;
declare function setInterval(callback: () => void, ms?: number): unknown;
declare function clearInterval(id: unknown): void;

declare const process: {
  readonly platform: string;
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
  exitCode?: number;
  cwd(): string;
  readonly stdout: { write(chunk: string): boolean };
  readonly stderr: { write(chunk: string): boolean };
  /** One-shot signal listener (used by `odyssey mcp fixture` to stop on Ctrl-C). */
  once(event: string, listener: () => void): unknown;
};

declare namespace Bun {
  export const TOML:{parse(text:string):unknown};
  export const JSONC:{parse(text:string):unknown};
  /** Runtime version, e.g. `1.4.4`. Used only for extension runtime compatibility checks. */
  export const version: string;
  export function sleepSync(ms: number): void;
  export interface SpawnSyncOptions {
    readonly cmd: readonly string[];
    readonly cwd?: string;
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly stdout?: "pipe" | "inherit" | "ignore";
    readonly stderr?: "pipe" | "inherit" | "ignore";
  }
  export interface SpawnSyncResult {
    readonly exitCode: number;
    readonly stdout: Uint8Array;
    readonly stderr: Uint8Array;
  }
  export const secrets: {
    get(item:{service:string;name:string}):Promise<string|null>;
    set(item:{service:string;name:string;value:string;persist?:"local"}):Promise<void>;
    delete(item:{service:string;name:string}):Promise<boolean>;
  };
  export function spawn(options:SpawnSyncOptions & {stdin:"ignore";stdout:"pipe"}):
    {exited:Promise<number>;stdout:ReadableStream<Uint8Array>;kill():void};
  export function spawn(options:SpawnSyncOptions & {stdin:"pipe";stdout:"pipe";stderr:"pipe"}):
    {exited:Promise<number>;stdout:ReadableStream<Uint8Array>;stderr:ReadableStream<Uint8Array>;kill(signal:number):void;
      stdin:{write(value:string):number;flush():number|Promise<number>;end():void}};
  export function spawn(options:SpawnSyncOptions & {stdin:"pipe";stdout:"pipe"}):
    {exited:Promise<number>;stdout:ReadableStream<Uint8Array>;kill(signal:number):void;
      stdin:{write(value:string):number;flush():number|Promise<number>;end():void}};
  export function spawnSync(options: SpawnSyncOptions): SpawnSyncResult;

  /** Minimal declaration of the Bun HTTP server (loopback-only use in `src/web/server.ts`). */
  export interface BunServerRequest {
    readonly method: string;
    readonly url: string;
    readonly signal?: AbortSignal;
    readonly headers: {
      get(name: string): string | null;
      forEach(callback: (value: string, key: string) => void): void;
    };
    text(): Promise<string>;
  }
  export interface BunServeOptions {
    readonly hostname: string;
    readonly port?: number;
    readonly development?: boolean;
    readonly idleTimeout?: number;
    readonly fetch: (request: BunServerRequest) => Response | Promise<Response>;
  }
  export interface BunServer {
    readonly port: number;
    stop(): void;
  }
  export function serve(options: BunServeOptions): BunServer;
}

declare module "node:crypto" {
  export function randomUUID(): string;
  export function randomBytes(size: number): { toString(encoding: "hex"): string };
}

declare const console: {
  log(...args: unknown[]): void;
  error(...args: unknown[]): void;
  warn(...args: unknown[]): void;
};

declare module "bun:sqlite" {
  export type SQLiteParam = string | number | bigint | Uint8Array | null;
  export type SQLiteBindings =
    | Record<string, SQLiteParam>
    | readonly SQLiteParam[];

  export interface Statement<TReturn = unknown> {
    get(...params: SQLiteParam[]): TReturn | null;
    get(bindings: Record<string, SQLiteParam>): TReturn | null;
    all(...params: SQLiteParam[]): TReturn[];
    all(bindings: Record<string, SQLiteParam>): TReturn[];
    run(...params: SQLiteParam[]): { changes: number; lastInsertRowid: number | bigint };
    run(bindings: Record<string, SQLiteParam>): { changes: number; lastInsertRowid: number | bigint };
  }

  export class Database {
    constructor(
      filename?: string,
      options?: { readonly?: boolean; create?: boolean; strict?: boolean },
    );
    exec(sql: string): void;
    run(sql: string, params: readonly SQLiteParam[]): { changes: number; lastInsertRowid: number | bigint };
    run(sql: string, ...params: SQLiteParam[]): { changes: number; lastInsertRowid: number | bigint };
    query<TReturn = Record<string, unknown>>(sql: string): Statement<TReturn>;
    transaction<TArgs extends unknown[], TResult>(
      fn: (...args: TArgs) => TResult,
    ): {
      (...args: TArgs): TResult;
      immediate(...args: TArgs): TResult;
    };
    close(throwOnError?: boolean): void;
  }
}

declare module "bun:test" {
  export function describe(name: string, fn: () => void): void;
  export function describe(name: string, options: { skip: boolean }, fn: () => void): void;
  export function test(name: string, fn: () => void | Promise<void>): void;
  export function beforeEach(fn: () => void | Promise<void>): void;
  export function afterEach(fn: () => void | Promise<void>): void;

  export interface Matchers<T> {
    toBe(expected: unknown): void;
    toEqual(expected: unknown): void;
    toStrictEqual(expected: unknown): void;
    toBeNull(): void;
    toBeDefined(): void;
    toBeUndefined(): void;
    toBeTruthy(): void;
    toBeFalsy(): void;
    toContain(expected: unknown): void;
    toContainEqual(expected: unknown): void;
    toHaveLength(expected: number): void;
    toBeGreaterThan(expected: number): void;
    toBeGreaterThanOrEqual(expected: number): void;
    toBeLessThan(expected: number): void;
    toBeLessThanOrEqual(expected: number): void;
    toMatch(pattern: RegExp | string): void;
    toMatchObject(expected: unknown): void;
    toBeInstanceOf(constructor: new (...args: never[]) => unknown): void;
    toThrow(expected?: string | RegExp | (new (...args: never[]) => Error)): void;
    readonly not: Matchers<T>;
    readonly resolves: Matchers<Awaited<T>>;
    readonly rejects: Matchers<unknown>;
  }

  /** Asymmetric matchers usable inside toEqual/toMatchObject expected values. */
  export interface AsymmetricMatcher {
    readonly $$typeof: symbol;
  }

  export interface Expect {
    <T>(actual: T): Matchers<T>;
    any(constructor: new (...args: never[]) => unknown): AsymmetricMatcher;
    anything(): AsymmetricMatcher;
    objectContaining(sample: Record<string, unknown>): AsymmetricMatcher;
    stringContaining(substring: string): AsymmetricMatcher;
    arrayContaining(sample: readonly unknown[]): AsymmetricMatcher;
  }

  export const expect: Expect;
}

declare function structuredClone<T>(value: T): T;

declare module "node:buffer" {
  export interface Binary extends Uint8Array {
    toString(encoding?: "base64" | "utf8"): string;
  }
  export const Buffer: {
    from(data: string, encoding?: "base64" | "utf8"): Binary;
    byteLength(text: string): number;
  };
}
declare module "node:crypto" {
  interface PublicKey {
    readonly asymmetricKeyType: string;
    export(options: { format: "der"; type: "spki" }): import("node:buffer").Binary;
  }
  interface PrivateKey {
    readonly type: "private";
    export(options: {format:"der";type:"pkcs8"}): import("node:buffer").Binary;
  }
  export function createPrivateKey(options:{key:Uint8Array;type:"pkcs8";format:"der"}):PrivateKey;
  export function generateKeyPairSync(algorithm: "ed25519"): { publicKey: PublicKey; privateKey: PrivateKey };
  export function createPublicKey(options: { key: Uint8Array; type: "spki"; format: "der" }): PublicKey;
  export function verify(algorithm: null, data: Uint8Array, key: PublicKey, signature: Uint8Array): boolean;
  export function sign(algorithm: null, data: Uint8Array, key: PrivateKey): import("node:buffer").Binary;
}
