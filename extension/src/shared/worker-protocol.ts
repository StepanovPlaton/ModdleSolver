import type { ApiConfig, ChatMessage } from './types';
import type { ApiErrorCode } from './errors';

export type WorkerInbound =
  | {
      type: 'models' | 'chat';
      id: string;
      config: ApiConfig;
      messages?: ChatMessage[];
    }
  | { type: 'cancel'; id: string };

export interface WorkerResult {
  id: string;
  ok: boolean;
  data?: unknown;
  error?: {
    code: ApiErrorCode;
    message: string;
    status?: number;
  };
}
