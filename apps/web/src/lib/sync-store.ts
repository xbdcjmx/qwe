"use client";

import { create } from "zustand";
import { getWsBase } from "./api";
import { authWebSocketProtocols, getAuthSession } from "./auth-session";

type SyncEventType =
  | "state"
  | "hello"
  | "note_synced"
  | "notes_updated"
  | "job_progress"
  | "annotation_updated"
  | "meeting_collab_updated"
  | "pong";

type SyncListener = (message: Record<string, unknown>) => void;

const KNOWN_TYPES = new Set<string>([
  "state",
  "hello",
  "note_synced",
  "notes_updated",
  "job_progress",
  "annotation_updated",
  "meeting_collab_updated",
  "pong",
]);

const listeners = new Map<SyncEventType, Set<SyncListener>>();
const BACKOFF_MS = [500, 1000, 2000, 4000, 8000];
const PUBLISH_THROTTLE_MS = 150;

let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let throttleTimer: ReturnType<typeof setTimeout> | null = null;
let pendingMessage: Record<string, unknown> | null = null;
let lastSentAt = 0;
let reconnectAttempts = 0;
let manualClose = false;
let activeUser = "";
let activeDevice = "desktop";
let boundSocket: WebSocket | null = null;

/** 触发事件emit。 */
function emit(type: SyncEventType, message: Record<string, unknown>): void {
  const bucket = listeners.get(type);
  if (!bucket) return;
  for (const handler of bucket) {
    try {
      handler(message);
    } catch {
      /* 单个订阅者失败不影响其他订阅者 */
    }
  }
}

/**
 * 指数退避（exponential backoff）+ ±20% 抖动；重连成功重发 state；
 * 按消息 origin（本端 device）去重，避免回声循环。
 */
function jitter(ms: number): number {
  const factor = 0.8 + Math.random() * 0.4;
  return Math.round(ms * factor);
}

/** 处理nextbackoff。 */
function nextBackoff(attempts: number): number {
  const index = Math.min(Math.max(attempts, 0), BACKOFF_MS.length - 1);
  return jitter(BACKOFF_MS[index]);
}

interface SyncState {
  userId: string;
  connected: boolean;
  activeSessionId: string | null;
  cursorMs: number;
  device: string;
  lastEventAt: number | null;
  lastMessage: Record<string, unknown> | null;
  socket: WebSocket | null;
  syncLatencyLocalMs: number | null;
  pendingPublishAt: number | null;
  connect: (userId: string, device: string) => void;
  disconnect: () => void;
  publishState: (sessionId: string | null, cursorMs: number, device?: string) => void;
  publishNoteSynced: (sessionId: string, noteBlockId: string) => void;
  receiveLocalCursor: (cursorMs: number) => void;
  subscribe: (type: SyncEventType, handler: SyncListener) => () => void;
}

export const useSyncStore = create<SyncState>((set, get) => {
  const sendNow = (message: Record<string, unknown>) => {
    const socket = get().socket;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    try {
      socket.send(JSON.stringify(message));
    } catch {
      /* socket closing */
    }
  };

  const flushPublish = () => {
    if (!pendingMessage) return;
    if (get().socket?.readyState !== WebSocket.OPEN) return;
    const message = pendingMessage;
    pendingMessage = null;
    lastSentAt = Date.now();
    sendNow(message);
  };

  const scheduleFlush = (message: Record<string, unknown>) => {
    pendingMessage = message;
    if (throttleTimer) return;
    const wait = Math.max(0, PUBLISH_THROTTLE_MS - (Date.now() - lastSentAt));
    throttleTimer = setTimeout(() => {
      throttleTimer = null;
      flushPublish();
    }, wait);
  };

  const openSocket = () => {
    if (typeof window === "undefined") return;
    const userId = activeUser || get().userId;
    const device = activeDevice || get().device;
    if (!userId) return;
    const socket = new WebSocket(
      `${getWsBase()}/ws/sync/${encodeURIComponent(userId)}`, authWebSocketProtocols(),
    );
    boundSocket = socket;
    set({ socket, userId, device });

    socket.onopen = () => {
      reconnectAttempts = 0;
      set({ connected: true, device, userId });
      flushPublish();
    };

    socket.onmessage = (event) => {
      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(event.data) as Record<string, unknown>;
      } catch {
        return;
      }
      const type = typeof payload.type === "string" ? payload.type : "";
      if (!KNOWN_TYPES.has(type)) return;

      const fromSelf = payload.ack === true && type === "state";
      if (!fromSelf && (type === "state" || type === "hello")) {
        const state = (payload.state as Record<string, unknown> | null) || payload;
        const latency =
          get().pendingPublishAt !== null ? Date.now() - (get().pendingPublishAt as number) : null;
        set({
          activeSessionId: (state.sessionId as string | null) ?? null,
          cursorMs: Number(state.cursorMs || 0),
          lastMessage: payload,
          lastEventAt: Date.now(),
          syncLatencyLocalMs: latency,
          pendingPublishAt: null,
        });
      } else if (!fromSelf) {
        set({ lastMessage: payload, lastEventAt: Date.now() });
      }

      emit(type as SyncEventType, payload);
    };

    socket.onclose = (event) => {
      if (boundSocket !== socket) return;
      boundSocket = null;
      set({ connected: false, socket: null });
      if (manualClose || event.code === 1008 || typeof window === "undefined") return;
      const delay = nextBackoff(reconnectAttempts);
      reconnectAttempts += 1;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        if (manualClose) return;
        openSocket();
      }, delay);
    };

    socket.onerror = () => {
      set({ connected: false });
    };
  };

  return {
    userId: "",
    connected: false,
    activeSessionId: null,
    cursorMs: 0,
    device: "desktop",
    lastEventAt: null,
    lastMessage: null,
    socket: null,
    syncLatencyLocalMs: null,
    pendingPublishAt: null,

    connect: (userId: string, device: string) => {
      if (typeof window === "undefined") return;
      if (getAuthSession()?.account?.id !== userId) return;
      const existing = get().socket;
      if (
        existing &&
        existing.readyState <= WebSocket.OPEN &&
        activeUser === userId &&
        activeDevice === device
      ) {
        return;
      }
      manualClose = true;
      if (existing) {
        try {
          existing.close();
        } catch {
          /* ignore */
        }
      }
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      manualClose = false;
      activeUser = userId;
      activeDevice = device;
      reconnectAttempts = 0;
      set({ userId, device });
      openSocket();
    },

    disconnect: () => {
      manualClose = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (throttleTimer) {
        clearTimeout(throttleTimer);
        throttleTimer = null;
      }
      pendingMessage = null;
      const socket = get().socket;
      if (socket) {
        try {
          socket.close();
        } catch {
          /* ignore */
        }
      }
      boundSocket = null;
      set({ connected: false, socket: null });
    },

    publishState: (sessionId, cursorMs, device) => {
      const nextDevice = device || get().device;
      set({
        activeSessionId: sessionId,
        cursorMs,
        device: nextDevice,
        pendingPublishAt: Date.now(),
      });
      scheduleFlush({
        type: "state",
        sessionId,
        cursorMs,
        device: nextDevice,
      });
    },

    publishNoteSynced: (sessionId, noteBlockId) => {
      sendNow({ type: "note_synced", sessionId, noteBlockId });
    },

    receiveLocalCursor: (cursorMs) => set({ cursorMs }),

    subscribe: (type, handler) => {
      const bucket = listeners.get(type) ?? new Set<SyncListener>();
      bucket.add(handler);
      listeners.set(type, bucket);
      return () => {
        bucket.delete(handler);
        if (bucket.size === 0) listeners.delete(type);
      };
    },
  };
});
