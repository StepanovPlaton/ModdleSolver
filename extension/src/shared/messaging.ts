import type { ApiConfig, ChatMessage, ExtractedQuestion, SolveResult } from './types';
import type { PublicSettings } from './settings';

export type BackgroundRequest =
  | SettingsSnapshotRequest
  | ModelsRequest
  | ChatRequest
  | SyncContentScriptsRequest
  | SolveRequest
  | CancelSolveRequest;

export interface SettingsSnapshotRequest {
  target: 'background';
  type: 'settings:snapshot';
}

export interface SettingsSnapshotResponse {
  settings: PublicSettings;
  hasKey: boolean;
}

export interface ModelsRequest {
  target: 'background';
  type: 'api:models';
  apiKey?: string;
  baseUrl?: string;
}

export interface ModelsResponse {
  models: string[];
}

export interface ChatRequest {
  target: 'background';
  type: 'api:chat';
  messages: ChatMessage[];
  model?: string;
  timeoutMs?: number;
}

export interface ChatResponse {
  content: string;
}

export interface SyncContentScriptsRequest {
  target: 'background';
  type: 'content-scripts:sync';
}

export interface SolveRequest {
  target: 'background';
  type: 'solve';
  requestId: string;
  question: ExtractedQuestion;
  regenerate?: boolean;
}

export interface CancelSolveRequest {
  target: 'background';
  type: 'solve:cancel';
  requestId: string;
}

export interface SolveBroadcast {
  target: 'content';
  type: 'solve:update';
  requestId: string;
  questionKey: string;
  state: 'queued' | 'requesting' | 'done' | 'error' | 'canceled';
  result?: SolveResult;
  error?: string;
}

export type OffscreenRequestType = 'api:models' | 'api:chat';

export interface OffscreenApiRequest {
  target: 'offscreen';
  type: OffscreenRequestType;
  requestId: string;
  config: ApiConfig;
  messages?: ChatMessage[];
}

export interface OffscreenCancelRequest {
  target: 'offscreen';
  type: 'api:cancel';
  requestId: string;
}

export type OffscreenRequest = OffscreenApiRequest | OffscreenCancelRequest;

export interface OffscreenSuccess {
  ok: true;
  data: unknown;
}

export interface OffscreenFailure {
  ok: false;
  error: {
    code: string;
    message: string;
    status?: number;
  };
}

export type OffscreenResult = OffscreenSuccess | OffscreenFailure;

export function isOffscreenRequest(message: unknown): message is OffscreenRequest {
  return (
    typeof message === 'object' &&
    message !== null &&
    (message as { target?: unknown }).target === 'offscreen'
  );
}

export function isSolveBroadcast(message: unknown): message is SolveBroadcast {
  return (
    typeof message === 'object' &&
    message !== null &&
    (message as { target?: unknown }).target === 'content' &&
    (message as { type?: unknown }).type === 'solve:update'
  );
}

export function isBackgroundRequest(message: unknown): message is BackgroundRequest {
  return (
    typeof message === 'object' &&
    message !== null &&
    (message as { target?: unknown }).target === 'background'
  );
}
