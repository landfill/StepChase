import {
  joinRoom,
  type MessageAction,
  type RequestAction,
  type Room,
  type TurnServerConfig,
  type UserState,
} from 'trystero';
import {
  LobbyRoomAd,
  MatchSummary,
  NetStateSnapshot,
  OnlineMatchContext,
  PlayerRole,
  RemoteActionPayload,
} from '../types/game';

// 원본 배포본과 함께 쓰는 공개 로비. 메시지·규칙을 바꿀 때 두 저장소를 함께 맞춘다.
const APP_ID = 'stepchase-online-p2p-v1';
const PUBLIC_LOBBY_ROOM = 'stepchase-public-lobby-v1';
const TURN_API_ENDPOINT = '/api/turn';
const TURN_FETCH_TIMEOUT_MS = 4500;
const TURN_CACHE_MAX_AGE_MS = 6 * 60 * 60 * 1000; // 6 hours

interface TurnApiResponse {
  configured?: boolean;
  turnServers?: TurnServerConfig[];
  ttl?: number;
}

interface RawRoomAd {
  roomId: string;
  hostName: string;
  stageId: number;
  hostRole: PlayerRole;
  status: 'waiting' | 'full';
  createdAt: number;
}

interface JoinRequest {
  roomId: string;
  guestName: string;
}

interface JoinResponse {
  ok: boolean;
  reason?: 'already_joined' | 'not_found';
  message?: string;
  matchRoomId?: string;
  stageId?: number;
  guestRole?: PlayerRole;
  hostName?: string;
}

const isRole = (value: unknown): value is PlayerRole => value === 'p1' || value === 'p2';
const isStageId = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

export interface NetworkCallbacks {
  onLobbyUpdated: (rooms: LobbyRoomAd[], peerCount: number, connected: boolean) => void;
  onNotice: (message: string, tone: 'info' | 'warn' | 'danger' | 'success') => void;
  onHostingChanged: (hosting: LobbyRoomAd | null) => void;
  onMatchReady: (ctx: OnlineMatchContext) => void;
  onRemoteAction: (action: RemoteActionPayload) => void;
  onStateSnapshot: (snapshot: NetStateSnapshot) => void;
  onRemoteMatchEnd: (summary: MatchSummary) => void;
  onOpponentDisconnected: (reason: string) => void;
  onPingUpdate: (pingMs: number) => void;
}

/**
 * Serverless WebRTC P2P Lobby & Match Manager using Trystero.
 * - Public lobby automatically advertises waiting rooms via distributed UserState
 * - First-come-first-served Host RPC lock rejects duplicate joiners and removes full rooms
 * - Dedicated 2-player WebRTC match room handles low-latency gameplay sync
 */
export class NetworkManager {
  private callbacks: NetworkCallbacks;
  private disposed = false;
  private turnRequest: AbortController | null = null;

  // Lobby room state
  private lobbyRoom: Room | null = null;
  private lobbyConnectPromise: Promise<void> | null = null;
  private lobbyConnected = false;
  private selfLobbyPeerId = '';
  private roomAdState: UserState<RawRoomAd | null> | null = null;
  private joinRpc: RequestAction<JoinRequest, JoinResponse> | null = null;
  private discoveredRooms = new Map<string, LobbyRoomAd>(); // keyed by hostPeerId
  private hostedAd: LobbyRoomAd | null = null;
  private joiningInFlight = false;

  // Dynamic Cloudflare TURN relay config cache
  private turnConfig: TurnServerConfig[] = [];
  private turnConfigExpiresAt = 0;
  private turnFetchPromise: Promise<TurnServerConfig[]> | null = null;

  // Dedicated 1:1 Match room state
  private matchRoom: Room | null = null;
  private activeMatch: OnlineMatchContext | null = null;
  private opponentPeerId: string | null = null;
  private inputAction: MessageAction<RemoteActionPayload> | null = null;
  private stateAction: MessageAction<NetStateSnapshot> | null = null;
  private endAction: MessageAction<MatchSummary> | null = null;
  private pingTimer: number | null = null;
  private connectTimeout: number | null = null;

  constructor(callbacks: NetworkCallbacks) {
    this.callbacks = callbacks;
  }

  private async loadTurnConfig(): Promise<TurnServerConfig[]> {
    if (this.turnConfig.length > 0 && Date.now() < this.turnConfigExpiresAt) {
      return this.turnConfig;
    }
    if (this.turnFetchPromise) {
      return this.turnFetchPromise;
    }

    this.turnFetchPromise = (async () => {
      const controller = (this.turnRequest = new AbortController());
      const timer = window.setTimeout(() => controller.abort(), TURN_FETCH_TIMEOUT_MS);
      try {
        const res = await fetch(TURN_API_ENDPOINT, {
          method: 'GET',
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!res.ok) return this.turnConfig;
        const data = (await res.json()) as TurnApiResponse;
        if (Array.isArray(data.turnServers) && data.turnServers.length > 0) {
          this.turnConfig = data.turnServers;
          const ttlMs = typeof data.ttl === 'number' && data.ttl > 0 ? data.ttl * 500 : TURN_CACHE_MAX_AGE_MS;
          this.turnConfigExpiresAt = Date.now() + Math.min(ttlMs, TURN_CACHE_MAX_AGE_MS);
        }
      } catch {
        // Fallback silently to STUN-only when /api/turn is unavailable (e.g., local vite dev)
      } finally {
        window.clearTimeout(timer);
        this.turnRequest = null;
        this.turnFetchPromise = null;
      }
      return this.turnConfig;
    })();

    return this.turnFetchPromise;
  }

  async connectLobby(): Promise<void> {
    if (this.disposed) return;
    if (this.lobbyRoom) {
      this.emitLobby();
      return;
    }
    if (this.lobbyConnectPromise) {
      return this.lobbyConnectPromise;
    }

    if (typeof window !== 'undefined' && !window.crypto?.subtle) {
      this.callbacks.onNotice(
        '보안 연결(HTTPS) 환경에서만 온라인 로비에 접속할 수 있습니다.',
        'danger'
      );
      return;
    }

    this.lobbyConnectPromise = this.connectLobbyInternal();
    try {
      await this.lobbyConnectPromise;
    } finally {
      this.lobbyConnectPromise = null;
    }
  }

  private async connectLobbyInternal(): Promise<void> {
    const turnConfig = await this.loadTurnConfig();
    if (this.disposed) return;
    if (this.lobbyRoom) {
      this.emitLobby();
      return;
    }

    const room = joinRoom(
      {
        appId: APP_ID,
        identity: 'none',
        relayConfig: { warnOnRelayFailure: false },
        ...(turnConfig.length > 0 ? { turnConfig } : {}),
      },
      PUBLIC_LOBBY_ROOM
    );
    this.lobbyRoom = room;

    room.onError((err) => {
      if (this.lobbyRoom !== room) return;
      if (err.code === 'relay-failed') {
        this.callbacks.onNotice('공용 릴레이 연결이 불안정합니다. 잠시 후 다시 시도해 주세요.', 'warn');
      } else if (err.code === 'peer-connect-failed' && !err.turnConfigured) {
        this.callbacks.onNotice(
          '다른 네트워크 기기와 P2P 연결이 차단되었습니다. TURN 중계 설정을 확인해 주세요.',
          'warn'
        );
      }
    });

    const adState = room.makeUserState<RawRoomAd | null>('room-ad', null);
    this.roomAdState = adState;

    const joinRpc = room.makeAction<JoinRequest, JoinResponse>('join-req', { kind: 'request' });
    this.joinRpc = joinRpc;

    room.onPeerJoin(() => {
      this.emitLobby();
    });

    room.onPeerLeave(({ peerId }) => {
      this.discoveredRooms.delete(peerId);
      this.emitLobby();
    });

    // Receive live room advertisements & automatic removals across the public lobby
    adState.onChange(
      (value, ctx) => {
        if (this.lobbyRoom !== room || ctx.self) return;
        if (!value || ctx.removed || !ctx.online || value.status !== 'waiting' ||
          typeof value.roomId !== 'string' || typeof value.hostName !== 'string' ||
          !isStageId(value.stageId) || !isRole(value.hostRole) || !Number.isFinite(value.createdAt)) {
          this.discoveredRooms.delete(ctx.peerId);
        } else {
          this.discoveredRooms.set(ctx.peerId, {
            roomId: value.roomId,
            hostPeerId: ctx.peerId,
            hostName: value.hostName.slice(0, 14),
            stageId: value.stageId,
            hostRole: value.hostRole,
            status: value.status,
            createdAt: value.createdAt,
          });
        }
        this.emitLobby();
      },
      { replay: true }
    );

    // Host-side atomic first-come-first-served join lock
    joinRpc.onRequest(async (req) => {
      if (!req || !this.hostedAd || this.hostedAd.roomId !== req.roomId) {
        return {
          ok: false,
          reason: 'not_found',
          message: '방이 이미 종료되었거나 찾을 수 없습니다.',
        };
      }
      if (this.hostedAd.status !== 'waiting') {
        return {
          ok: false,
          reason: 'already_joined',
          message: '이미 다른 사용자가 참가하여 대전이 시작된 방입니다.',
        };
      }

      // Lock immediately BEFORE any await so concurrent clicks get rejected cleanly!
      this.hostedAd = { ...this.hostedAd, status: 'full' };
      const lockedRoom = this.hostedAd;
      const guestRole: PlayerRole = lockedRoom.hostRole === 'p2' ? 'p1' : 'p2';

      // Broadcast removal from public lobby immediately
      this.callbacks.onHostingChanged(null);
      adState.clear().catch(() => {});

      const matchCtx: OnlineMatchContext = {
        isHost: true,
        localRole: lockedRoom.hostRole,
        stageId: lockedRoom.stageId,
        opponentName: (typeof req.guestName === 'string' && req.guestName.slice(0, 14)) || '도전자',
        roomId: lockedRoom.roomId,
      };

      // Open dedicated 1:1 WebRTC match room
      this.enterMatchRoom(matchCtx);

      return {
        ok: true,
        matchRoomId: lockedRoom.roomId,
        stageId: lockedRoom.stageId,
        guestRole,
        hostName: lockedRoom.hostName,
      };
    });

    try {
      await room.ready;
      const self = await room.getSelf();
      if (this.lobbyRoom !== room) return;
      this.selfLobbyPeerId = self.peerId;
      this.lobbyConnected = true;
      this.emitLobby();
    } catch {
      if (!this.disposed) this.callbacks.onNotice('공용 로비 연결에 지연이 발생했습니다. 잠시 후 다시 시도해 주세요.', 'warn');
    }
  }

  async createPublicRoom(hostName: string, stageId: number, hostRole: PlayerRole): Promise<void> {
    if (this.disposed || this.hostedAd || this.activeMatch || this.joiningInFlight) return;
    if (!this.lobbyRoom) {
      await this.connectLobby();
    }
    if (!this.roomAdState || !this.lobbyConnected) return;

    const code = Math.random().toString(36).slice(2, 8).toUpperCase();
    const roomId = `match-${code}-${Date.now().toString(36)}`;
    const ad: LobbyRoomAd = {
      roomId,
      hostPeerId: this.selfLobbyPeerId,
      hostName: hostName.trim() || '방장',
      stageId,
      hostRole,
      status: 'waiting',
      createdAt: Date.now(),
    };
    this.hostedAd = ad;

    try {
      await this.roomAdState.set({
        roomId: ad.roomId,
        hostName: ad.hostName,
        stageId: ad.stageId,
        hostRole: ad.hostRole,
        status: 'waiting',
        createdAt: ad.createdAt,
      });
    } catch {
      if (this.hostedAd === ad) this.hostedAd = null;
      if (!this.disposed) this.callbacks.onNotice('방을 만들지 못했습니다. 다시 시도해 주세요.', 'warn');
      return;
    }
    if (this.hostedAd !== ad || this.disposed) return;

    this.callbacks.onHostingChanged(ad);
    this.callbacks.onNotice(
      `공개 방 생성 완료! 다른 플레이어가 목록에서 클릭하면 자동으로 대전이 시작됩니다.`,
      'success'
    );
  }

  async cancelHostedRoom(): Promise<void> {
    this.hostedAd = null;
    if (this.roomAdState) {
      await this.roomAdState.clear().catch(() => {});
    }
    if (!this.disposed) this.callbacks.onHostingChanged(null);
  }

  async joinPublicRoom(roomAd: LobbyRoomAd, guestName: string): Promise<void> {
    if (this.disposed || this.joiningInFlight || this.activeMatch) return;
    if (!this.joinRpc || !this.lobbyRoom) {
      this.callbacks.onNotice('로비 연결이 아직 준비되지 않았습니다.', 'warn');
      return;
    }

    const joinRpc = this.joinRpc;
    this.joiningInFlight = true;
    this.callbacks.onNotice(`${roomAd.hostName}님의 방에 참가 요청 중...`, 'info');

    try {
      if (this.hostedAd) await this.cancelHostedRoom();
      if (this.disposed) return;
      const res = await joinRpc.request(
        {
          roomId: roomAd.roomId,
          guestName: guestName.trim() || '도전자',
        },
        {
          target: roomAd.hostPeerId,
          timeoutMs: 5500,
        }
      );
      if (this.disposed) return;

      if (!res?.ok || typeof res.matchRoomId !== 'string' || !isRole(res.guestRole)) {
        // Remove full/closed room from local list immediately and notify user
        this.discoveredRooms.delete(roomAd.hostPeerId);
        this.emitLobby();
        this.callbacks.onNotice(
          typeof res?.message === 'string' ? res.message : '이미 다른 사용자가 참가한 방입니다. 목록에서 제거되었습니다.',
          'warn'
        );
        return;
      }

      // Accepted! Remove from list and connect to dedicated 1:1 P2P match room
      this.discoveredRooms.delete(roomAd.hostPeerId);
      this.emitLobby();

      const matchCtx: OnlineMatchContext = {
        isHost: false,
        localRole: res.guestRole,
        stageId: isStageId(res.stageId) ? res.stageId : roomAd.stageId,
        opponentName: typeof res.hostName === 'string' ? res.hostName.slice(0, 14) : roomAd.hostName,
        roomId: res.matchRoomId,
      };
      this.enterMatchRoom(matchCtx);
    } catch {
      // Host disconnected or already closed the room -> remove & inform cleanly
      this.discoveredRooms.delete(roomAd.hostPeerId);
      this.emitLobby();
      if (!this.disposed) this.callbacks.onNotice(
        '이미 다른 사용자가 참가했거나 방장이 방을 나갔습니다. 목록에서 제거되었습니다.',
        'warn'
      );
    } finally {
      this.joiningInFlight = false;
    }
  }

  private enterMatchRoom(ctx: OnlineMatchContext): void {
    if (this.disposed) return;
    this.leaveMatch();
    this.activeMatch = ctx;
    this.opponentPeerId = null;

    const room = joinRoom(
      {
        appId: APP_ID,
        identity: 'none',
        maxUsers: 2,
        relayConfig: { warnOnRelayFailure: false },
        ...(this.turnConfig.length > 0 ? { turnConfig: this.turnConfig } : {}),
      },
      ctx.roomId
    );
    this.matchRoom = room;

    room.onError((err) => {
      if (this.matchRoom === room && err.code === 'peer-connect-failed' && this.activeMatch && !this.opponentPeerId) {
        this.callbacks.onNotice(
          '상대와 P2P 연결을 재시도 중입니다. 방화벽/통신망 상태에 따라 몇 초 걸릴 수 있습니다.',
          'warn'
        );
      }
    });

    this.inputAction = room.makeAction<RemoteActionPayload>('p-input');
    this.stateAction = room.makeAction<NetStateSnapshot>('g-state');
    this.endAction = room.makeAction<MatchSummary>('g-end');

    this.inputAction.onMessage((payload, { peerId }) => {
      if (this.matchRoom === room && this.activeMatch?.isHost && peerId === this.opponentPeerId) {
        this.callbacks.onRemoteAction(payload);
      }
    });

    this.stateAction.onMessage((snapshot, { peerId }) => {
      if (this.matchRoom === room && this.activeMatch && !this.activeMatch.isHost && peerId === this.opponentPeerId) {
        this.callbacks.onStateSnapshot(snapshot);
      }
    });

    this.endAction.onMessage((summary, { peerId }) => {
      if (this.matchRoom === room && this.activeMatch && !this.activeMatch.isHost && peerId === this.opponentPeerId) {
        this.callbacks.onRemoteMatchEnd(summary);
      }
    });

    room.onPeerJoin(({ peerId }) => {
      if (this.matchRoom !== room || this.opponentPeerId) return;
      this.opponentPeerId = peerId;
      if (this.connectTimeout !== null) {
        window.clearTimeout(this.connectTimeout);
        this.connectTimeout = null;
      }
      this.callbacks.onNotice(`${ctx.opponentName}님과 P2P 연결 완료! 대전을 시작합니다.`, 'success');
      this.callbacks.onMatchReady(ctx);
      this.startPingLoop();
    });

    room.onPeerLeave(({ peerId }) => {
      if (this.matchRoom === room && peerId === this.opponentPeerId && this.activeMatch) {
        this.opponentPeerId = null;
        this.stopPingLoop();
        this.callbacks.onOpponentDisconnected('상대 플레이어의 연결이 끊어졌습니다.');
      }
    });

    // Guard against NAT / firewall connection hang
    this.connectTimeout = window.setTimeout(() => {
      if (!this.opponentPeerId && this.activeMatch) {
        this.leaveMatch();
        this.callbacks.onOpponentDisconnected(
          'P2P 직접 연결 시간이 초과되었습니다. 네트워크(방화벽) 환경을 확인 후 다시 시도해 주세요.'
        );
      }
    }, 15000);
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    this.pingTimer = window.setInterval(async () => {
      const { matchRoom, opponentPeerId } = this;
      if (!matchRoom || !opponentPeerId) return;
      try {
        const ms = await matchRoom.ping(opponentPeerId);
        if (this.matchRoom === matchRoom && Number.isFinite(ms)) {
          this.callbacks.onPingUpdate(Math.round(ms));
        }
      } catch {
        // ignore transient ping error
      }
    }, 2200);
  }

  private stopPingLoop(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  sendGuestAction(action: RemoteActionPayload): void {
    if (!this.inputAction || !this.opponentPeerId) return;
    this.inputAction.send(action, { target: this.opponentPeerId }).catch(() => {});
  }

  sendStateSnapshot(snapshot: NetStateSnapshot): void {
    if (!this.stateAction || !this.opponentPeerId) return;
    this.stateAction.send(snapshot, { target: this.opponentPeerId }).catch(() => {});
  }

  sendMatchEnd(summary: MatchSummary): void {
    if (!this.endAction || !this.opponentPeerId) return;
    this.endAction.send(summary, { target: this.opponentPeerId }).catch(() => {});
  }

  leaveMatch(): Promise<void> {
    this.stopPingLoop();
    if (this.connectTimeout !== null) {
      window.clearTimeout(this.connectTimeout);
      this.connectTimeout = null;
    }
    this.hostedAd = null;
    this.activeMatch = null;
    this.opponentPeerId = null;
    this.inputAction = null;
    this.stateAction = null;
    this.endAction = null;
    const room = this.matchRoom;
    this.matchRoom = null;
    if (!this.disposed) this.callbacks.onHostingChanged(null);
    return room?.leave().catch(() => {}) ?? Promise.resolve();
  }

  private emitLobby(): void {
    if (this.disposed) return;
    const rooms = Array.from(this.discoveredRooms.values())
      .filter((r) => r.status === 'waiting')
      .sort((a, b) => b.createdAt - a.createdAt);
    const peerCount = this.lobbyRoom ? Object.keys(this.lobbyRoom.getPeers()).length + 1 : 0;
    this.callbacks.onLobbyUpdated(rooms, peerCount, this.lobbyConnected);
  }

  dispose(): Promise<void> {
    this.disposed = true;
    this.turnRequest?.abort();
    const lobby = this.lobbyRoom;
    this.lobbyRoom = null;
    this.lobbyConnected = false;
    this.roomAdState = null;
    this.joinRpc = null;
    this.discoveredRooms.clear();
    return Promise.all([this.leaveMatch(), lobby?.leave().catch(() => {})]).then(() => {});
  }
}
