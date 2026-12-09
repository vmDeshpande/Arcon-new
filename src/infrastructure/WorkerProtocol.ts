export interface WorkerRequest {
  protocolVersion: number;
  requestId: string;
  type: string;
  timestamp: number;
  payload: unknown;
}

export interface WorkerResponse {
  protocolVersion: number;
  requestId: string;
  type: string;
  timestamp: number;
  success: boolean;
  payload?: unknown;
  error?: string | null;
}