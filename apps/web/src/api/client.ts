import { ApiError, apiErrorFromResponse, networkApiError } from './errors.js';
import { logError } from '../lib/logError.js';
import { beginActivity } from '../lib/activity.js';
import { exportJsonFile } from '../tauri.js';
import type { NatsSettings } from '../tauri.js';

export { ApiError, errorMessage, errorTechnicalSummary } from './errors.js';

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: 'OWNER' | 'ADMIN' | 'OPERATOR' | 'VIEWER';
  allowedPages?: string[];
}

const API_KEY_STORAGE_KEY = 'printops-api-key';

export function getApiKey(): string {
  const stored = storageGet(API_KEY_STORAGE_KEY);
  if (stored !== null && stored.trim() !== '') {
    return stored.trim();
  }
  return (import.meta.env.VITE_API_KEY as string | undefined) ??
         (import.meta.env.DEV
           ? (import.meta.env.VITE_DEV_API_KEY as string | undefined) ?? 'printops-dev-apikey-2026'
           : '');
}

export function saveApiKey(key: string): void {
  if (key.trim()) {
    storageSet(API_KEY_STORAGE_KEY, key.trim());
  } else {
    storageRemove(API_KEY_STORAGE_KEY);
  }
}

/**
 * `localStorage` is not guaranteed: it throws in private-mode/partitioned
 * contexts and does not exist at all outside a browser (SSR-style rendering,
 * tests). Guard both directions in one place.
 */
function storageGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // storage unavailable — the session simply does not survive a reload
  }
}

function storageRemove(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // storage unavailable
  }
}

function token(): string {
  return storageGet('token') ?? '';
}

/** Whether this browser has a human dashboard session worth restoring. */
export function hasSessionToken(): boolean {
  return token() !== '';
}

/** Session-expiry notification. Only 401 unwinds the session; 403 does not. */
type UnauthorizedListener = () => void;
const unauthorizedListeners = new Set<UnauthorizedListener>();

export function onUnauthorized(listener: UnauthorizedListener): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

function notifyUnauthorized(): void {
  storageRemove('token');
  for (const listener of [...unauthorizedListeners]) {
    try {
      listener();
    } catch {
      // a broken listener must not swallow the session reset for the others
    }
  }
}

function authHeaders(hasBody: boolean): HeadersInit {
  const authToken = token();
  const apiKey = getApiKey();
  const headers: Record<string, string> = {};
  if (hasBody) headers['Content-Type'] = 'application/json';
  if (authToken) headers.Authorization = `Bearer ${authToken}`;
  if (apiKey) headers['X-Api-Key'] = apiKey;
  return headers;
}

// API base — empty string means same-origin relative (dev Vite proxy or prod .exe)
export function apiBase(): string {
  if (import.meta.env.VITE_API_BASE) return import.meta.env.VITE_API_BASE as string;
  return '';
}

/** The bundled entry screen must work before the local HTTP service starts. */
export function desktopBootstrapOrigin(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  const { protocol, hostname } = window.location;
  return protocol === 'tauri:' || hostname === 'tauri.localhost'
    ? 'http://127.0.0.1:31415'
    : undefined;
}

export interface NatsRuntimeStatus {
  enabled: boolean; state: string; connected: boolean; intakeReady: boolean; callbackPublishReady: boolean; streamReady: boolean; consumerReady: boolean; clientId?: string; subject?: string; stream?: string; durable?: string; server?: string; lastConnectedAt?: string; lastDisconnectedAt?: string; lastAttemptAt?: string; nextRetryAt?: string; lastErrorCode?: string; lastErrorStage?: string; lastErrorMessage?: string;
}

export function getNatsRuntimeStatus(): Promise<NatsRuntimeStatus> { return apiFetch<NatsRuntimeStatus>('/v1/print-flow/nats-status'); }
export function testNatsConnection(): Promise<{ ok: boolean; stage: string; code?: string; message: string; durationMs: number }> { return apiFetch('/v1/print-flow/nats-test', { method: 'POST' }); }

/** Where the API took the settings from: a saved file, the environment, or neither. */
export type ApiNatsSettingsSource = 'file' | 'env' | 'default';

export interface ApiNatsSettingsView {
  settings: NatsSettings;
  source: ApiNatsSettingsSource;
}

export interface ApiNatsSettingsApplied extends ApiNatsSettingsView {
  status: NatsRuntimeStatus;
}

/**
 * The server build's own NATS settings endpoints. The desktop shell answers
 * these too (it runs the same API), which is why the dashboard prefers them and
 * keeps the Tauri bridge only as a fallback — see `src/natsSettings.ts`.
 */
export function fetchNatsSettings(): Promise<ApiNatsSettingsView> { return apiFetch<ApiNatsSettingsView>('/v1/print-flow/nats-settings'); }

/** Persists and applies settings without restarting the API process. */
export function updateNatsSettings(settings: NatsSettings): Promise<ApiNatsSettingsApplied> {
  return apiFetch<ApiNatsSettingsApplied>('/v1/print-flow/nats-settings', {
    method: 'PUT',
    body: JSON.stringify(settings),
  });
}

export interface RuntimeArchitecture {
  runtimeMode: 'packaged-windows-desktop' | 'linux-server' | 'server';
  executor: {
    owner: 'api-local-worker' | 'external-runner';
    mode: 'typescript-windows-spooler' | 'typescript-cups' | 'external-runner';
    enabled: boolean;
  };
  discovery: {
    owner: 'go-runner';
    mode: 'windows-installed-printers' | 'platform-configured';
    jobsEnabled: boolean;
  };
  invariant: { ok: true; code: 'SINGLE_EXECUTOR' };
  supportedProductionProtocols: string[];
  deferredProtocols: string[];
}

export function getRuntimeArchitecture(): Promise<RuntimeArchitecture> {
  return apiFetch<RuntimeArchitecture>('/v1/print-flow/runtime-architecture');
}

export type ReadinessState = 'READY' | 'DEGRADED' | 'NOT_CONFIGURED' | 'UNAVAILABLE';
export interface ReadinessComponent {
  state: ReadinessState;
  message: string;
  action?: string;
  details?: Record<string, unknown>;
}
export interface ReadinessSnapshot {
  contractVersion: 1;
  applicationVersion: string;
  status: 'READY' | 'DEGRADED';
  ota: {
    contract: 'printops-ota-v1';
    status: 'READY' | 'NOT_READY';
    requiredComponents: {
      localApi: ReadinessComponent;
      database: ReadinessComponent;
      localPrintWorker: ReadinessComponent;
    };
  };
  checkedAt: string;
  components: Record<string, ReadinessComponent>;
}

export function getReadiness(): Promise<ReadinessSnapshot> {
  return apiFetch<ReadinessSnapshot>('/v1/system/readiness');
}

export async function openEventsStream(signal: AbortSignal): Promise<Response> {
  const headers = new Headers(authHeaders(false));
  headers.set('Accept', 'text/event-stream');
  const res = await fetch(apiUrl('/v1/events/stream'), {
    method: 'GET',
    headers,
    signal,
    cache: 'no-store',
  });
  if (res.status === 401) notifyUnauthorized();
  return res;
}

export function healthUrl(): string {
  return (desktopBootstrapOrigin() ?? apiBase()) + '/api/health';
}

function apiUrl(path: string): string {
  // Keep every dashboard request below /api. Several SPA routes intentionally
  // share names with the internal resources (/jobs, /printers, /runners); root
  // API URLs make a browser refresh hit Fastify instead of React and return a
  // raw JWT 401 because a document navigation has no Authorization header.
  return apiBase() + '/api' + path;
}

async function authenticatedResponse(path: string, init: RequestInit, scope: string): Promise<Response> {
  const headers = new Headers(authHeaders(init.body != null));
  new Headers(init.headers).forEach((value, key) => headers.set(key, value));
  const url = apiUrl(path);
  // Every mutating request lights the global activity bar and flashes its
  // outcome; plain reads are tracked by the poll controller instead.
  const method = (init.method ?? 'GET').toUpperCase();
  const endActivity = method === 'GET' || method === 'HEAD' ? null : beginActivity('mutate');

  let res: Response;
  try {
    res = await fetch(url, { ...init, headers });
  } catch (cause) {
    endActivity?.('error');
    const error = networkApiError(path, cause);
    logError(scope, error);
    throw error;
  }

  if (!res.ok) {
    endActivity?.('error');
    const error = await apiErrorFromResponse(res, path);
    logError(scope, error);
    if (res.status === 401) notifyUnauthorized();
    throw error;
  }

  endActivity?.('success');
  return res;
}

export interface UploadProgress {
  /** Bytes sent so far. */
  loaded: number;
  /** Total request bytes. */
  total: number;
  /** `uploading` while bytes leave the browser, `processing` once all are sent
   *  and the server is still verifying/storing before it answers. */
  phase: 'uploading' | 'processing';
}

/**
 * JSON request with real upload progress. `fetch` cannot report request-body
 * progress, so large artifacts (app installers) go through XHR here. Auth,
 * error mapping and the activity bar behave exactly like apiFetch.
 */
export function apiUpload<T>(
  path: string,
  body: unknown,
  onProgress?: (progress: UploadProgress) => void,
  options: { method?: string } = {},
): Promise<T> {
  const method = options.method ?? 'POST';
  const payload = JSON.stringify(body);
  const endActivity = beginActivity('mutate');

  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, apiUrl(path));
    new Headers(authHeaders(true)).forEach((value, key) => xhr.setRequestHeader(key, value));

    xhr.upload.onprogress = (event) => {
      const total = event.lengthComputable && event.total > 0 ? event.total : payload.length;
      onProgress?.({ loaded: event.loaded, total, phase: event.loaded >= total ? 'processing' : 'uploading' });
    };
    xhr.upload.onload = () => {
      onProgress?.({ loaded: payload.length, total: payload.length, phase: 'processing' });
    };

    const fail = (error: ApiError) => {
      endActivity('error');
      logError('apiUpload', error);
      reject(error);
    };

    xhr.onerror = () => fail(networkApiError(path, new Error('Upload failed')));
    xhr.onabort = () => fail(networkApiError(path, new Error('Upload cancelled')));
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) {
        const res = new Response(xhr.responseText || null, {
          status: xhr.status,
          statusText: xhr.statusText,
          headers: { 'Content-Type': xhr.getResponseHeader('Content-Type') ?? 'application/json' },
        });
        void apiErrorFromResponse(res, path).then((error) => {
          if (xhr.status === 401) notifyUnauthorized();
          fail(error);
        });
        return;
      }
      endActivity('success');
      try {
        resolve((xhr.responseText ? JSON.parse(xhr.responseText) : undefined) as T);
      } catch (cause) {
        reject(new ApiError({ status: xhr.status, path, message: 'The server returned a malformed response.', code: 'INVALID_JSON', cause }));
      }
    };

    onProgress?.({ loaded: 0, total: payload.length, phase: 'uploading' });
    xhr.send(payload);
  });
}

/**
 * Reads a File as base64 (without the data: prefix) and reports read
 * progress, so a large installer does not look frozen while it loads.
 */
export function readFileBase64(file: File, onProgress?: (fraction: number) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress?.(event.loaded / event.total);
    };
    reader.onload = () => {
      onProgress?.(1);
      const result = typeof reader.result === 'string' ? reader.result : '';
      resolve(result.split(',')[1] ?? result);
    };
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

/** A DELETE command has no response-body contract, even when called via apiFetch. */
type DeleteRequestInit = RequestInit & { method: 'DELETE' | 'delete' | 'Delete' };

function isDeleteRequest(init: RequestInit): boolean {
  return init.method?.toUpperCase() === 'DELETE';
}

/**
 * Performs an authenticated API call.
 *
 * JSON remains mandatory for normal data requests. DELETE is deliberately
 * treated as an explicit command response: APIs commonly return 204 or an empty
 * 200 after a successful deletion, and attempting `res.json()` made the UI show
 * `INVALID_JSON` after the record had already been deleted. The overload keeps
 * DELETE call sites typed as Promise<void> while preserving strict JSON handling
 * for GET/POST/PUT requests.
 */
export function apiFetch(path: string, init: DeleteRequestInit): Promise<void>;
export function apiFetch<T>(path: string, init?: RequestInit): Promise<T>;
export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T | void> {
  const res = await authenticatedResponse(path, init, 'apiFetch');

  if (isDeleteRequest(init)) {
    // Drain any compatibility body without making it part of the frontend
    // contract. This accepts both 204 and empty/non-empty 200 responses.
    await res.text();
    return;
  }

  try {
    return (await res.json()) as T;
  } catch (cause) {
    const error = new ApiError({
      status: res.status,
      path,
      message: 'The server returned a malformed response.',
      code: 'INVALID_JSON',
      cause,
    });
    logError('apiFetch', error);
    throw error;
  }
}

/**
 * Explicit success-without-data variant for non-DELETE commands whose response
 * body is not part of the frontend contract. It accepts 204 and empty 200
 * responses, and also drains a body when a server returns one for backward
 * compatibility.
 */
export async function apiFetchVoid(path: string, init: RequestInit = {}): Promise<void> {
  const res = await authenticatedResponse(path, init, 'apiFetchVoid');
  await res.text();
}

export async function login(email: string, password: string): Promise<SessionUser> {
  const url = apiBase() + '/api/auth/login';
  const path = '/auth/login';

  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
  } catch (cause) {
    const error = networkApiError(path, cause);
    logError('login', error);
    throw error;
  }

  if (!res.ok) {
    const parsed = await apiErrorFromResponse(res, path);
    const error =
      res.status === 401
        ? new ApiError({
            status: parsed.status,
            path,
            message: 'Invalid email or password',
            code: parsed.code,
            traceId: parsed.traceId,
          })
        : parsed;
    logError('login', error);
    throw error;
  }

  const data = await res.json() as { token: string; user: SessionUser };
  storageSet('token', data.token);
  return data.user;
}

export async function recoverPassword(email: string, recoveryCode: string, newPassword: string): Promise<{ recoveryCode: string }> {
  const path = '/auth/forgot-password';
  let res: Response;
  try {
    res = await fetch(apiBase() + '/api' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, recoveryCode, newPassword }),
    });
  } catch (cause) {
    const error = networkApiError(path, cause);
    logError('recoverPassword', error);
    throw error;
  }

  if (!res.ok) throw await apiErrorFromResponse(res, path);
  return await res.json() as { recoveryCode: string };
}

export async function issuePasswordRecoveryCode(): Promise<{ recoveryCode: string }> {
  const result = await apiFetch<{ recoveryCode: string }>('/auth/recovery-code', { method: 'POST' });
  if (!result) throw new Error('The server did not return a recovery code.');
  return result;
}

export type BootstrapState = 'READY' | 'REQUIRED_NEW' | 'MIGRATION_REQUIRED';
export interface BootstrapInfo { state: BootstrapState; ownerEmailHints: string[] }

export async function getBootstrapState(): Promise<BootstrapInfo> {
  const res = await fetch(apiBase() + '/api/auth/bootstrap');
  if (!res.ok) throw await apiErrorFromResponse(res, '/auth/bootstrap');
  const data = (await res.json()) as { state: BootstrapState; ownerEmailHints?: string[] };
  return { state: data.state, ownerEmailHints: data.ownerEmailHints ?? [] };
}

export async function bootstrapOwner(input: {
  name: string;
  email: string;
  password: string;
  passwordConfirmation: string;
  authorizationEmail?: string;
  authorizationPassword?: string;
}): Promise<{ user: SessionUser; recoveryCode: string }> {
  const path = '/auth/bootstrap';
  const res = await fetch(apiBase() + '/api' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw await apiErrorFromResponse(res, path);
  const data = await res.json() as { token: string; user: SessionUser; recoveryCode: string };
  storageSet('token', data.token);
  return { user: data.user, recoveryCode: data.recoveryCode };
}

export async function getCurrentUser(): Promise<SessionUser> {
  return apiFetch<SessionUser>('/me');
}

export function logout(): void {
  storageRemove('token');
}

/** Resolves to the saved path/name, or null if the user cancelled the save dialog. */
export async function apiDownload(path: string, filename: string): Promise<string | null> {
  const authToken = token();
  const apiKey = getApiKey();
  const a = document.createElement('a');
  a.href = apiUrl(path);
  a.download = filename;
  a.setAttribute('data-auth', authToken);
  // Trigger via fetch + blob to attach auth header
  const headers: Record<string, string> = {};
  if (authToken) headers.Authorization = `Bearer ${authToken}`;
  if (apiKey) headers['X-Api-Key'] = apiKey;
  let res: Response;
  try {
    res = await fetch(apiUrl(path), { headers: Object.keys(headers).length ? headers : undefined });
  } catch (cause) {
    const error = networkApiError(path, cause);
    logError('apiDownload', error);
    throw error;
  }
  if (!res.ok) {
    const error = await apiErrorFromResponse(res, path);
    logError('apiDownload', error);
    throw error;
  }
  // The desktop webview ignores blob `<a download>` clicks, so text exports go
  // through the shared save path (native Save dialog in Tauri, picker/blob in browsers).
  // shortcut: binary files (.db backup) keep the blob link because write_export_file
  // only takes strings; add a bytes command if desktop backups must download too.
  if (!filename.endsWith('.db')) {
    const result = await exportJsonFile(filename, await res.text());
    if (result.cancelled) return null;
    if (!result.success) throw new Error(result.message ?? 'Export failed');
    return result.path ?? filename;
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return filename;
}

export function getDownloadUrl(path: string): string {
  const authToken = token();
  const apiKey = getApiKey();
  const separator = path.includes('?') ? '&' : '?';
  let url = apiUrl(path);
  if (authToken) {
    url += `${separator}token=${encodeURIComponent(authToken)}`;
  } else if (apiKey) {
    url += `${separator}apiKey=${encodeURIComponent(apiKey)}`;
  }
  return url;
}

export function triggerDirectDownload(path: string, filename?: string): void {
  const url = getDownloadUrl(path);
  const a = document.createElement('a');
  a.href = url;
  if (filename) a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}
/** Safely read a File as a base64 data URI string. */
export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('FileReader did not return a string'));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}
