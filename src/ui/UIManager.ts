import {
  GameMode,
  HudSnapshot,
  ItemType,
  LobbyRoomAd,
  MatchSummary,
  PlayerRole,
  StageConfig,
  UpgradeId,
} from '../types/game';
import { SaveManager, UPGRADE_DEFS } from '../systems/SaveManager';

export interface UIActions {
  onSelectStage: (stageId: number) => void;
  onSelectMode: (mode: GameMode) => void;
  onStartMatch: (stageId: number, mode: GameMode) => void;
  onStep: (role: PlayerRole, action: 'straight' | 'turn') => void;
  onAttack: (role: PlayerRole) => void;
  onSwitchWeapon: (role: PlayerRole) => void;
  onUseItem: (role: PlayerRole, slot?: number) => void;
  onTogglePause: () => void;
  onReturnMenu: () => void;
  onToggleMute: () => void;
  onPurchaseUpgrade: (id: UpgradeId) => void;
  onResetSave: () => void;
  onCreateOnlineRoom: (hostName: string, stageId: number, hostRole: PlayerRole) => void;
  onCancelOnlineRoom: () => void;
  onJoinOnlineRoom: (room: LobbyRoomAd, guestName: string) => void;
}

const NICK_STORAGE_KEY = 'stepchase_nickname_v1';
const MOBILE_MEDIA_QUERY = '(max-width: 820px), (hover: none) and (pointer: coarse)';

function loadNickname(): string {
  try {
    const saved = localStorage.getItem(NICK_STORAGE_KEY);
    if (saved && saved.trim()) return saved.trim().slice(0, 14);
  } catch {
    // ignore
  }
  return `도전자${Math.floor(100 + Math.random() * 900)}`;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function itemMeta(type: ItemType | null): { icon: string; name: string } {
  if (type === 'boulder') return { icon: '🪨', name: '바위' };
  if (type === 'ice_trap') return { icon: '❄️', name: '빙판' };
  if (type === 'smoke_bomb') return { icon: '💨', name: '연막탄' };
  return { icon: '·', name: '비어있음' };
}

export class UIManager {
  private root: HTMLElement;
  private stages: StageConfig[];
  private save: SaveManager;
  private actions: UIActions;

  private screen: 'menu' | 'playing' | 'result' = 'menu';
  private shopOpen = false;
  private selectedStageId = 0;
  private selectedMode: GameMode = 'campaign_p2';
  private isMobile = false;
  private lastHud: HudSnapshot | null = null;
  private lastSummary: MatchSummary | null = null;

  // Online public lobby UI state
  private nickname = loadNickname();
  private preferredHostRole: PlayerRole = 'p2';
  private lobbyConnected = false;
  private lobbyPeerCount = 0;
  private publicRooms: LobbyRoomAd[] = [];
  private hostingRoom: LobbyRoomAd | null = null;
  private lobbyNotice: { message: string; tone: 'info' | 'warn' | 'danger' | 'success' } | null = null;

  constructor(
    root: HTMLElement,
    stages: StageConfig[],
    save: SaveManager,
    actions: UIActions
  ) {
    this.root = root;
    this.stages = stages;
    this.save = save;
    this.actions = actions;
    this.setupResponsiveWatcher();
    // Start on Stage 0 tutorial if the player hasn't completed the P2 tutorial yet
    this.selectedStageId = this.save.getData().clearedTutorials.p2 ? 1 : 0;
    this.installDelegatedEvents();
    this.render();
  }

  private setupResponsiveWatcher(): void {
    const mq = window.matchMedia(MOBILE_MEDIA_QUERY);
    const sync = (matches: boolean, shouldRender: boolean) => {
      this.isMobile = matches;
      document.documentElement.classList.toggle('is-mobile', matches);
      if (matches && this.selectedMode === 'versus_2p') {
        this.selectedMode = 'campaign_p2';
        this.actions.onSelectMode('campaign_p2');
      }
      if (shouldRender) {
        this.render();
      }
    };

    sync(mq.matches, false);
    const onChange = (e: MediaQueryListEvent) => sync(e.matches, true);
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
    } else if (typeof mq.addListener === 'function') {
      mq.addListener(onChange);
    }
  }

  showMenu(stageId?: number): void {
    if (stageId !== undefined) this.selectedStageId = stageId;
    this.screen = 'menu';
    this.lastSummary = null;
    this.render();
  }

  showPlaying(): void {
    this.screen = 'playing';
    this.shopOpen = false;
    this.lastSummary = null;
    this.render();
  }

  showResult(summary: MatchSummary): void {
    this.screen = 'result';
    this.lastSummary = summary;
    this.render();
  }

  openShop(open: boolean): void {
    this.shopOpen = open;
    this.render();
  }

  updateHud(snapshot: HudSnapshot): void {
    const pauseChanged = this.lastHud?.paused !== snapshot.paused;
    this.lastHud = snapshot;
    if (this.screen === 'playing' && !this.shopOpen && (!snapshot.paused || pauseChanged)) {
      this.render();
    }
  }

  updateLobbyState(rooms: LobbyRoomAd[], peerCount: number, connected: boolean): void {
    this.publicRooms = rooms;
    this.lobbyPeerCount = peerCount;
    this.lobbyConnected = connected;
    if (this.screen === 'menu' && this.selectedMode === 'online_p2p') {
      // Avoid stealing focus while the user is typing their nickname
      if (document.activeElement?.id === 'online-nick-input') {
        this.patchLobbyRoomsDom();
      } else {
        this.render();
      }
    }
  }

  setHostingRoom(ad: LobbyRoomAd | null): void {
    this.hostingRoom = ad;
    if (this.screen === 'menu' && this.selectedMode === 'online_p2p') {
      this.render();
    }
  }

  showLobbyNotice(message: string, tone: 'info' | 'warn' | 'danger' | 'success'): void {
    this.lobbyNotice = { message, tone };
    if (this.screen === 'menu') {
      if (document.activeElement?.id === 'online-nick-input') {
        this.patchLobbyRoomsDom();
      } else {
        this.render();
      }
    }
  }

  getSelectedStage(): StageConfig {
    return this.stages.find((s) => s.id === this.selectedStageId) ?? this.stages[0];
  }

  getSelectedMode(): GameMode {
    return this.selectedMode;
  }

  refresh(): void {
    this.render();
  }

  private patchLobbyRoomsDom(): void {
    const listWrap = this.root.querySelector<HTMLElement>('#online-room-list-wrap');
    if (listWrap) {
      listWrap.innerHTML = this.renderPublicRoomItems();
    }
    const statusDot = this.root.querySelector<HTMLElement>('#online-status-dot');
    if (statusDot) {
      statusDot.className = `lobby-dot ${this.lobbyConnected ? '' : 'connecting'}`;
      statusDot.textContent = this.lobbyConnected
        ? this.isMobile
          ? `로비 연결됨 · ${this.lobbyPeerCount}명`
          : `공개 로비 연결됨 · 접속자 ${this.lobbyPeerCount}명`
        : this.isMobile
          ? '로비 연결 중...'
          : '공개 로비 연결 중...';
    }
  }

  private render(): void {
    const prevStrip = this.root.querySelector<HTMLElement>('.m-stage-strip');
    const prevStripScrollLeft = prevStrip ? prevStrip.scrollLeft : null;
    const prevShopList = this.root.querySelector<HTMLElement>('.m-shop-list');
    const prevShopScrollTop = prevShopList ? prevShopList.scrollTop : null;

    let html = '';
    if (this.screen === 'menu') {
      html += this.isMobile ? this.renderMobileMenu() : this.renderMenu();
    } else if (this.screen === 'playing' && this.lastHud) {
      html += this.renderHud(this.lastHud);
    } else if (this.screen === 'result' && this.lastSummary) {
      if (this.lastHud) html += this.renderHud(this.lastHud);
      html += this.renderResultModal(this.lastSummary);
    }

    if (this.shopOpen) {
      html += this.isMobile ? this.renderMobileShopModal() : this.renderShopModal();
    }

    this.root.innerHTML = html;

    if (prevShopScrollTop !== null && this.shopOpen) {
      const shopList = this.root.querySelector<HTMLElement>('.m-shop-list');
      if (shopList) shopList.scrollTop = prevShopScrollTop;
    }

    if (this.screen === 'menu' && this.isMobile) {
      const strip = this.root.querySelector<HTMLElement>('.m-stage-strip');
      if (strip) {
        if (prevStripScrollLeft !== null) {
          strip.scrollLeft = prevStripScrollLeft;
        }
        const selectedChip = strip.querySelector<HTMLElement>('.m-stage-chip.selected');
        if (selectedChip) {
          const chipLeft = selectedChip.offsetLeft;
          const chipRight = chipLeft + selectedChip.offsetWidth;
          const viewLeft = strip.scrollLeft;
          const viewRight = viewLeft + strip.clientWidth;
          if (chipLeft < viewLeft + 12 || chipRight > viewRight - 12) {
            strip.scrollLeft = Math.max(
              0,
              chipLeft - (strip.clientWidth - selectedChip.offsetWidth) / 2
            );
          }
        }
      }
    }
  }

  private renderPublicRoomItems(): string {
    if (this.publicRooms.length === 0) {
      if (this.isMobile) {
        return `
          <div class="empty-rooms">
            대기 중인 공개 방이 없습니다.<br />
            아래 버튼으로 방을 만들어 바로 대전하세요!
          </div>
        `;
      }
      return `
        <div class="empty-rooms">
          현재 대기 중인 공개 방이 없습니다.<br />
          위 <strong>[➕ 공개 방 만들기]</strong>를 누르면 다른 접속자 목록에 자동으로 노출됩니다!
        </div>
      `;
    }

    return this.publicRooms
      .map((r) => {
        const st = this.stages.find((s) => s.id === r.stageId);
        const guestRoleLabel = r.hostRole === 'p2' ? '추격자(P1)' : '선두(P2)';
        const hostRoleLabel = r.hostRole === 'p2' ? '선두(P2)' : '추격자(P1)';
        return `
          <div class="room-item">
            <div class="room-item-info">
              <strong>🎮 ${escapeHtml(r.hostName)}님의 방 · STAGE ${r.stageId} (${st?.name ?? ''})</strong>
              <span>방장: ${hostRoleLabel} · 내가 <strong>${guestRoleLabel}</strong>로 참가</span>
            </div>
            <button class="join-btn" data-join-room-id="${escapeHtml(r.roomId)}">⚡ 바로 참가</button>
          </div>
        `;
      })
      .join('');
  }

  private renderOnlineLobbyPanel(stage: StageConfig): string {
    const noticeHtml = this.lobbyNotice
      ? `<div class="lobby-notice ${this.lobbyNotice.tone}">${escapeHtml(this.lobbyNotice.message)}</div>`
      : '';

    const hostingHtml = this.hostingRoom
      ? `
        <div class="hosting-banner">
          <div>
            <div style="font-size:13.5px; font-weight:900; color:#d1fae5;">📡 공개 방 대기 중 — STAGE ${this.hostingRoom.stageId}</div>
            <div style="font-size:11.5px; color:#cbd5e1; margin-top:2px;">내 역할: ${this.hostingRoom.hostRole === 'p2' ? '선두(P2)' : '추격자(P1)'} · 상대가 목록에서 클릭하면 즉시 시작됩니다!</div>
          </div>
          <button class="glass-btn" style="border-color:rgba(251,113,133,0.6); color:#fecdd3;" data-action="cancel-online-room">방 취소</button>
        </div>
      `
      : `
        <button class="cta-start" data-action="create-online-room">
          ➕ STAGE ${stage.id} 공개 방 만들기 (${this.preferredHostRole === 'p2' ? '선두 P2' : '추격자 P1'})
        </button>
      `;

    return `
      <div class="online-lobby-box">
        <div class="lobby-status-row">
          <span id="online-status-dot" class="lobby-dot ${this.lobbyConnected ? '' : 'connecting'}">
            ${this.lobbyConnected ? `공개 로비 연결됨 · 접속자 ${this.lobbyPeerCount}명` : '공개 로비 연결 중...'}
          </span>
          <span class="phase-badge">P2P · 1인 풀스크린</span>
        </div>

        ${noticeHtml}

        <div class="lobby-config-row">
          <input
            id="online-nick-input"
            class="nick-input"
            type="text"
            maxlength="14"
            value="${escapeHtml(this.nickname)}"
            placeholder="닉네임 입력"
          />
          <div class="role-toggle" title="방 생성 시 내가 맡을 역할">
            <button class="${this.preferredHostRole === 'p2' ? 'active' : ''}" data-host-role="p2">🚀 선두 P2</button>
            <button class="${this.preferredHostRole === 'p1' ? 'active' : ''}" data-host-role="p1">🔥 추격자 P1</button>
          </div>
        </div>

        ${hostingHtml}

        <div style="font-size:12px; font-weight:800; color:#cbd5e1; margin-top:2px;">
          📋 실시간 대기 중인 공개 방 (${this.publicRooms.length}개) — 클릭해서 즉시 참가
        </div>
        <div id="online-room-list-wrap" class="room-list">
          ${this.renderPublicRoomItems()}
        </div>

        <div class="controls-legend" style="margin-bottom:0;">
          <strong>온라인 조작 (1인 풀스크린):</strong>
          <kbd>D</kbd>/<kbd>→</kbd>/<kbd>Space</kbd> 오르기 ·
          <kbd>A</kbd>/<kbd>←</kbd>/<kbd>Shift</kbd> 방향 전환 ·
          <kbd>F</kbd>/<kbd>좌클릭</kbd> 요격 ·
          <kbd>Q</kbd> 무기교체 ·
          <kbd>1~3</kbd>/<kbd>R</kbd>/<kbd>우클릭</kbd> 아이템
        </div>
      </div>
    `;
  }

  private renderMobileOnlinePanel(stage: StageConfig): string {
    const noticeHtml = this.lobbyNotice
      ? `<div class="lobby-notice m-lobby-notice ${this.lobbyNotice.tone}">${escapeHtml(this.lobbyNotice.message)}</div>`
      : '';

    const actionHtml = this.hostingRoom
      ? `
        <div class="hosting-banner m-hosting-banner">
          <div>
            <div style="font-size:12.5px; font-weight:900; color:#d1fae5;">📡 STAGE ${this.hostingRoom.stageId} 대기 중 (${this.hostingRoom.hostRole === 'p2' ? '선두' : '추격자'})</div>
            <div style="font-size:11px; color:#cbd5e1;">상대가 입장하면 바로 시작됩니다</div>
          </div>
          <button class="glass-btn m-cancel-btn" data-action="cancel-online-room">취소</button>
        </div>
      `
      : `
        <button class="cta-start m-cta" data-action="create-online-room">
          ➕ STAGE ${stage.id} 방 만들기 (${this.preferredHostRole === 'p2' ? '선두' : '추격자'})
        </button>
      `;

    return `
      <div class="m-online-panel">
        <div class="lobby-status-row">
          <span id="online-status-dot" class="lobby-dot ${this.lobbyConnected ? '' : 'connecting'}">
            ${this.lobbyConnected ? `로비 연결됨 · ${this.lobbyPeerCount}명` : '로비 연결 중...'}
          </span>
          <span class="m-room-count">대기 방 ${this.publicRooms.length}</span>
        </div>

        ${noticeHtml}

        <div class="lobby-config-row">
          <input
            id="online-nick-input"
            class="nick-input m-nick-input"
            type="text"
            maxlength="14"
            value="${escapeHtml(this.nickname)}"
            placeholder="닉네임"
          />
          <div class="role-toggle m-role-toggle">
            <button class="${this.preferredHostRole === 'p2' ? 'active' : ''}" data-host-role="p2">🚀 선두</button>
            <button class="${this.preferredHostRole === 'p1' ? 'active' : ''}" data-host-role="p1">🔥 추격자</button>
          </div>
        </div>

        <div id="online-room-list-wrap" class="room-list m-room-list">
          ${this.renderPublicRoomItems()}
        </div>

        ${actionHtml}
      </div>
    `;
  }

  private renderMobileMenu(): string {
    const data = this.save.getData();
    if (this.selectedMode === 'versus_2p') {
      this.selectedMode = 'campaign_p2';
    }
    const isCampaign = this.selectedMode === 'campaign_p2' || this.selectedMode === 'campaign_p1';
    const isChaserMode = this.selectedMode === 'campaign_p1';
    const freeStagePick = this.selectedMode === 'online_p2p';

    const visibleStages = this.stages.filter((s) => (s.isTutorial ? isCampaign : true));
    if (!visibleStages.some((s) => s.id === this.selectedStageId)) {
      this.selectedStageId = visibleStages[0]?.id ?? 1;
    }
    const stage = this.getSelectedStage();
    const isTutorialSelected = Boolean(stage.isTutorial && isCampaign);

    const stageChips = visibleStages
      .map((s) => {
        const selected = s.id === this.selectedStageId;
        if (s.isTutorial) {
          const roleCleared = isChaserMode ? data.clearedTutorials.p1 : data.clearedTutorials.p2;
          return `
            <button class="m-stage-chip tutorial-card ${selected ? 'selected' : ''}" data-stage-id="${s.id}">
              <span class="m-chip-top">🎓 훈련 ${roleCleared ? '✅' : '추천'}</span>
              <span class="m-chip-name">${isChaserMode ? '추격자' : '선두'} 튜토리얼</span>
            </button>
          `;
        }

        const locked = !freeStagePick && s.id > data.unlockedStage;
        const cleared = data.clearedStages.includes(s.id);
        const badge = locked ? '🔒' : s.descender.hasBoss ? '👑' : cleared ? '✅' : '';
        return `
          <button class="m-stage-chip ${selected ? 'selected' : ''} ${locked ? 'locked' : ''}" data-stage-id="${s.id}" ${locked ? 'disabled' : ''}>
            <span class="m-chip-top">ST ${s.id} ${badge}</span>
            <span class="m-chip-name">${s.name}</span>
          </button>
        `;
      })
      .join('');

    const summaryTags: string[] = [
      `<span class="mini-tag">🪙 ${stage.rewards.baseGold}+</span>`,
      `<span class="mini-tag">💎 ${stage.rewards.baseStone}+</span>`,
    ];
    if (isTutorialSelected) {
      summaryTags.push(`<span class="mini-tag tut-rec">5단계 실전 연습</span>`);
    } else {
      if (stage.descender.hasBoss) summaryTags.push(`<span class="mini-tag boss">보스전</span>`);
      else if (stage.descender.enabled) summaryTags.push(`<span class="mini-tag">상단 몹</span>`);
      if (stage.itemsEnabled) summaryTags.push(`<span class="mini-tag">아이템</span>`);
      if (stage.chaser.enrageTriggerProgress !== null) summaryTags.push(`<span class="mini-tag">광폭화</span>`);
    }

    const bodyContent =
      this.selectedMode === 'online_p2p'
        ? this.renderMobileOnlinePanel(stage)
        : `
          <div class="m-stage-summary">
            <div class="m-summary-row">
              <strong class="m-summary-title">
                ${isTutorialSelected ? `🎓 ${isChaserMode ? '추격자' : '선두'} 훈련장` : `STAGE ${stage.id} · ${stage.name}`}
              </strong>
              <span class="m-summary-goal">🏁 ${stage.targetSteps}칸</span>
            </div>
            <div class="stage-tags">${summaryTags.join('')}</div>
          </div>

          <button class="cta-start m-cta" data-action="start-match">
            ${isTutorialSelected ? '🎓 튜토리얼 바로 시작' : `▶ STAGE ${stage.id} 시작`}
          </button>
        `;

    return `
      <div class="menu-overlay mobile-menu">
        <div class="m-top-bar">
          <div class="brand-title m-brand-title">STEP CHASE</div>
          <div class="m-top-actions">
            <div class="currency-pill m-currency currency-gold">🪙 ${data.gold.toLocaleString()}</div>
            <div class="currency-pill m-currency currency-stone">💎 ${data.stones}</div>
            <button class="glass-btn accent-shop m-top-btn" data-action="open-shop">⚒️ 강화</button>
            <button class="glass-btn m-top-btn m-icon-only" data-action="toggle-mute" aria-label="사운드 전환">${data.muted ? '🔇' : '🔊'}</button>
          </div>
        </div>

        <div class="m-dock">
          <div class="m-mode-tabs">
            <button class="m-mode-tab ${this.selectedMode === 'campaign_p2' ? 'active' : ''}" data-mode="campaign_p2">🚀 선두</button>
            <button class="m-mode-tab ${this.selectedMode === 'campaign_p1' ? 'active' : ''}" data-mode="campaign_p1">🔥 추격자</button>
            <button class="m-mode-tab ${this.selectedMode === 'online_p2p' ? 'active' : ''}" data-mode="online_p2p">🌐 온라인</button>
          </div>

          <div class="m-stage-strip">${stageChips}</div>

          ${bodyContent}
        </div>
      </div>
    `;
  }

  private renderMenu(): string {
    const data = this.save.getData();
    const isCampaign = this.selectedMode === 'campaign_p2' || this.selectedMode === 'campaign_p1';
    const isChaserMode = this.selectedMode === 'campaign_p1';
    const freeStagePick = this.selectedMode === 'versus_2p' || this.selectedMode === 'online_p2p';

    const visibleStages = this.stages.filter((s) => (s.isTutorial ? isCampaign : true));
    if (!visibleStages.some((s) => s.id === this.selectedStageId)) {
      this.selectedStageId = visibleStages[0]?.id ?? 1;
    }
    const stage = this.getSelectedStage();

    const stageCards = visibleStages
      .map((s) => {
        if (s.isTutorial) {
          const roleCleared = isChaserMode ? data.clearedTutorials.p1 : data.clearedTutorials.p2;
          const selected = s.id === this.selectedStageId;
          const tutTitle = isChaserMode ? '추격자 헌터 훈련장' : '선두 레인저 훈련장';
          return `
            <button class="stage-card tutorial-card ${selected ? 'selected' : ''}" data-stage-id="${s.id}">
              <div class="stage-num">🎓 STAGE 0 · TUTORIAL</div>
              <div class="stage-name">${tutTitle}</div>
              <div class="stage-tags">
                ${roleCleared ? `<span class="mini-tag clear">훈련 완료 ✅</span>` : `<span class="mini-tag tut-rec">입문 추천</span>`}
                <span class="mini-tag">조작·요격·아이템</span>
              </div>
            </button>
          `;
        }

        const locked = !freeStagePick && s.id > data.unlockedStage;
        const cleared = data.clearedStages.includes(s.id);
        const best = data.bestTimes[s.id];
        const selected = s.id === this.selectedStageId;
        return `
          <button class="stage-card ${selected ? 'selected' : ''} ${locked ? 'locked' : ''}" data-stage-id="${s.id}" ${locked ? 'disabled' : ''}>
            <div class="stage-num">STAGE ${s.id} ${locked ? '🔒' : ''}</div>
            <div class="stage-name">${s.name}</div>
            <div class="stage-tags">
              ${cleared ? `<span class="mini-tag clear">클리어${best ? ` ${best}s` : ''}</span>` : ''}
              ${s.descender.hasBoss ? `<span class="mini-tag boss">보스전</span>` : ''}
              ${s.descender.enabled && !s.descender.hasBoss ? `<span class="mini-tag">상단 몹</span>` : ''}
              ${s.itemsEnabled ? `<span class="mini-tag">아이템</span>` : ''}
              ${s.chaser.enrageTriggerProgress !== null ? `<span class="mini-tag">광폭화</span>` : ''}
            </div>
          </button>
        `;
      })
      .join('');

    const controlsHtml =
      this.selectedMode === 'versus_2p'
        ? `
          <div><strong>P1 (좌측 · 추격자):</strong> <kbd>D</kbd> 오르기 · <kbd>A</kbd> 방향 전환 · <kbd>W</kbd> 요격 · <kbd>Q</kbd> 무기교체 · <kbd>S</kbd> 아이템</div>
          <div><strong>P2 (우측 · 선두):</strong> <kbd>→</kbd> 오르기 · <kbd>←</kbd> 방향 전환 · <kbd>↑</kbd> 요격 · <kbd>M</kbd> 무기교체 · <kbd>↓</kbd> 아이템</div>
        `
        : `
          <div><strong>등반 조작:</strong> <kbd>D</kbd> / <kbd>→</kbd> / <kbd>Space</kbd> 오르기(직진) · <kbd>A</kbd> / <kbd>←</kbd> / <kbd>Shift</kbd> 방향 전환</div>
          <div><strong>전투·전술:</strong> <kbd>F</kbd> / <kbd>E</kbd> / <kbd>좌클릭</kbd> 원거리 요격 · <kbd>Q</kbd> 무기 전환 · <kbd>1</kbd><kbd>2</kbd><kbd>3</kbd> / <kbd>R</kbd> / <kbd>우클릭</kbd> 방해 아이템</div>
        `;

    const isTutorialSelected = Boolean(stage.isTutorial && isCampaign);
    const briefingTitle = isTutorialSelected
      ? isChaserMode
        ? '추격자(P1) 헌터 훈련장'
        : '선두(P2) 레인저 훈련장'
      : stage.name;
    const briefingSub = isTutorialSelected
      ? isChaserMode
        ? '추격자 전용 5단계 실전 튜토리얼 — 하단 몹을 방해 아이템으로 저지하고 선두(P2)를 따라잡는 법을 익힙니다.'
        : '선두 전용 5단계 실전 튜토리얼 — 기본 등반, 원거리 돌팔매/관통 화살 요격, 방해 아이템 견제를 익힙니다.'
      : stage.subtitle;
    const curriculumHtml = isTutorialSelected
      ? isChaserMode
        ? `
          <div class="curriculum-list">
            <div><strong>🎓 추격자(P1) 5단계 훈련 커리큘럼</strong></div>
            <div>1. 고속 등반 & 방향 전환 리듬 · 2. 굴러가는 바위로 하단 몹 넉백</div>
            <div>3. 빙판 함정 설치 둔화 · 4. 무기 전환 & 전방 몹 요격 · 5. 선두(P2) 제압 완주</div>
          </div>
        `
        : `
          <div class="curriculum-list">
            <div><strong>🎓 선두(P2) 5단계 훈련 커리큘럼</strong></div>
            <div>1. 기본 오르기 & 방향 전환 · 2. 돌팔매 원거리 요격</div>
            <div>3. 관통 화살 전환·일렬 요격 · 4. 바위/함정으로 추격자 견제 · 5. 정상 등정 완주</div>
          </div>
        `
      : `<div class="hint-box">💡 ${stage.tutorialHint}</div>`;

    const rightPanelContent =
      this.selectedMode === 'online_p2p'
        ? this.renderOnlineLobbyPanel(stage)
        : `
          <div class="briefing-header">
            <span class="phase-badge">${isTutorialSelected ? (isChaserMode ? 'STAGE 0 · P1 TUTORIAL' : 'STAGE 0 · P2 TUTORIAL') : stage.phaseTag}</span>
            <span style="font-size:12px; color:#fde047; font-weight:700;">보상 🪙${stage.rewards.baseGold}+ · 💎${stage.rewards.baseStone}+</span>
          </div>
          <div class="briefing-title">${briefingTitle}</div>
          <div class="briefing-sub">${briefingSub}</div>

          <div class="briefing-stats">
            <div class="stat-chip">
              <span>목표 고도</span>
              <strong>${stage.targetSteps} 계단</strong>
            </div>
            <div class="stat-chip">
              <span>하단 추격 몹</span>
              <strong>${stage.chaser.count}체 ${stage.chaser.enrageTriggerProgress !== null ? '(광폭)' : ''}</strong>
            </div>
            <div class="stat-chip">
              <span>상단 하강 몹</span>
              <strong>${isTutorialSelected ? '훈련 표적 스폰' : stage.descender.hasBoss ? '보스 + 웨이브' : stage.descender.enabled ? `HP ${stage.descender.baseHp} · ${stage.descender.waveSize}연속` : '없음'}</strong>
            </div>
          </div>

          ${curriculumHtml}
          <div class="controls-legend">${controlsHtml}</div>

          <button class="cta-start" data-action="start-match">
            ${isTutorialSelected ? `🎓 ${isChaserMode ? '추격자' : '선두'} 튜토리얼 시작하기` : `▶ STAGE ${stage.id} 출격하기`}
          </button>
        `;

    return `
      <div class="menu-overlay">
        <div class="top-bar">
          <div class="brand">
            <div class="brand-title">STEP CHASE</div>
            <div class="brand-sub">3D 멀티플레이어 무한의 계단 추격전 · 구름 위 천공 공방 레이싱</div>
          </div>
          <div class="top-actions">
            <div class="currency-pill currency-gold">🪙 ${data.gold.toLocaleString()} G</div>
            <div class="currency-pill currency-stone">💎 ${data.stones} 스톤</div>
            <button class="glass-btn accent-shop" data-action="open-shop">⚒️ 아이템 강화 상점</button>
            <button class="glass-btn" data-action="toggle-mute">${data.muted ? '🔇 음소거' : '🔊 사운드 ON'}</button>
          </div>
        </div>

        <div class="menu-main">
          <div class="panel-card">
            <div class="mode-tabs">
              <button class="mode-tab ${this.selectedMode === 'campaign_p2' ? 'active' : ''}" data-mode="campaign_p2">
                <strong>🚀 선두 도전 (P2)</strong>
                <span>정상 등정 · 요격 · 견제</span>
              </button>
              <button class="mode-tab ${this.selectedMode === 'campaign_p1' ? 'active' : ''}" data-mode="campaign_p1">
                <strong>🔥 추격자 도전 (P1)</strong>
                <span>하단 몹 회피 · 추격</span>
              </button>
              <button class="mode-tab ${this.selectedMode === 'online_p2p' ? 'active' : ''}" data-mode="online_p2p">
                <strong>🌐 온라인 2인 대전</strong>
                <span>공개 방 목록 · 클릭 참가</span>
              </button>
              <button class="mode-tab ${this.selectedMode === 'versus_2p' ? 'active' : ''}" data-mode="versus_2p">
                <strong>⚔️ 로컬 분할화면</strong>
                <span>한 PC 2인 대전</span>
              </button>
            </div>
            <div class="stage-grid">${stageCards}</div>
          </div>

          <div class="panel-card">
            ${rightPanelContent}
          </div>
        </div>
      </div>
    `;
  }

  private renderHud(h: HudSnapshot): string {
    const is2PSplit = h.mode === 'versus_2p';
    const isOnline = h.mode === 'online_p2p' && Boolean(h.onlineInfo);
    const userRole: PlayerRole = h.onlineInfo
      ? h.onlineInfo.localRole
      : h.mode === 'campaign_p1'
        ? 'p1'
        : 'p2';
    const userStep = userRole === 'p1' ? h.p1Step : h.p2Step;
    const userCombo = userRole === 'p1' ? h.p1Combo : h.p2Combo;
    const userWeapon = userRole === 'p1' ? h.p1Weapon : h.p2Weapon;
    const slingCd = userRole === 'p1' ? h.p1SlingCdRatio : h.p2SlingCdRatio;
    const piercingCd = userRole === 'p1' ? h.p1PiercingCdRatio : h.p2PiercingCdRatio;
    const userItems = userRole === 'p1' ? h.p1Items : h.p2Items;
    const itemCd = userRole === 'p1' ? h.p1ItemCdRatio : h.p2ItemCdRatio;
    const userSmoked = userRole === 'p1' ? h.p1Smoked : h.p2Smoked;
    const nextHint = userRole === 'p1' ? h.nextTurnHintP1 : h.nextTurnHintP2;

    const toPct = (step: number) =>
      Math.max(0, Math.min(100, ((step + 10) / (h.stage.targetSteps + 10)) * 100));

    const chaserMarkers = h.chaserSteps
      .map(
        (st) =>
          `<div class="gauge-marker marker-chaser ${h.chaserEnraged ? 'enraged' : ''}" style="bottom:${toPct(st)}%" title="하단 추격 몹">👹</div>`
      )
      .join('');

    const descenderMarkers = h.descenderSteps
      .map(
        (d) =>
          `<div class="gauge-marker ${d.isBoss ? 'marker-boss' : 'marker-descender'}" style="bottom:${toPct(d.step)}%">${d.isBoss ? '👑' : '▼'}</div>`
      )
      .join('');

    const trapMarkers = h.trapSteps
      .map((t) => `<div class="gauge-marker marker-trap" style="bottom:${toPct(t.step)}%"></div>`)
      .join('');

    const gapP1P2 = h.p1Alive ? Math.max(0, h.p2Step - h.p1Step) : -1;
    const topChaser = Math.max(...h.chaserSteps, -18);
    const gapChaser = Math.max(0, (h.p1Alive ? Math.min(h.p1Step, h.p2Step) : h.p2Step) - topChaser);

    const shields = Array.from({ length: h.p2MaxShieldHp }, (_, idx) =>
      idx < h.p2ShieldHp ? '🛡️' : '🖤'
    ).join('');

    const bossHtml = h.activeBoss
      ? `
        <div class="boss-bar-wrap ${h.activeBoss.charging ? 'charging' : ''}">
          <div class="boss-bar-title">
            <span>👑 ${h.activeBoss.name} ${h.activeBoss.charging ? '⚡ 돌진 주의!' : ''}</span>
            <span>HP ${h.activeBoss.hp}/${h.activeBoss.maxHp} ${h.activeBoss.shield > 0 ? `· 🛡️ ${h.activeBoss.shield}` : ''}</span>
          </div>
          ${
            h.activeBoss.maxShield > 0
              ? `<div class="bar-track" style="height:6px;"><div class="bar-fill-shield" style="width:${(h.activeBoss.shield / h.activeBoss.maxShield) * 100}%"></div></div>`
              : ''
          }
          <div class="bar-track"><div class="bar-fill-hp" style="width:${(h.activeBoss.hp / h.activeBoss.maxHp) * 100}%"></div></div>
        </div>
      `
      : '';

    const tut = h.tutorial ?? null;
    const tutInstruction = tut
      ? this.isMobile && tut.touchInstruction
        ? tut.touchInstruction
        : tut.instruction
      : '';
    const tutHint = tut
      ? this.isMobile && tut.touchHint
        ? tut.touchHint
        : tut.keyHint
      : '';
    const tutHintIcon = tut ? (this.isMobile ? (tut.stepIndex === 4 ? '🏔️' : '👆') : '⌨️') : '';
    const tutorialCardHtml = tut
      ? `
        <div class="tutorial-hud-card">
          <div class="tutorial-hud-top">
            <span class="tutorial-step-badge">🎓 ${tut.role === 'p2' ? '선두(P2)' : '추격자(P1)'} · ${tut.stepIndex + 1}/${tut.totalSteps}</span>
            <span class="tutorial-progress-pill">${escapeHtml(tut.progressText)}</span>
          </div>
          <div class="tutorial-pips">
            ${Array.from({ length: tut.totalSteps }, (_, idx) => {
              const cls = idx < tut.stepIndex ? 'done' : idx === tut.stepIndex ? 'current' : '';
              return `<div class="tutorial-pip ${cls}"></div>`;
            }).join('')}
          </div>
          <div class="tutorial-hud-title">${escapeHtml(tut.title)}</div>
          <div class="tutorial-hud-desc">${escapeHtml(tutInstruction)}</div>
          <div class="tutorial-key-row">
            <span>${tutHintIcon} ${escapeHtml(tutHint)}</span>
            ${tut.justCompletedBanner ? `<span class="tutorial-cleared-pill">${escapeHtml(tut.justCompletedBanner)}</span>` : ''}
          </div>
        </div>
      `
      : '';

    const bannerHtml =
      h.bannerText && !tut
        ? `<div class="banner-toast ${h.bannerTone}">${escapeHtml(h.bannerText)}</div>`
        : '';

    const smokeOverlay = is2PSplit
      ? `
        ${h.p1Smoked ? `<div class="smoke-curtain left-half">💨 연막 시야 차단!</div>` : ''}
        ${h.p2Smoked ? `<div class="smoke-curtain right-half">💨 연막 시야 차단!</div>` : ''}
      `
      : userSmoked
        ? `<div class="smoke-curtain">💨 연막탄 피격 — 방향 표시 차단!</div>`
        : '';

    const pauseModal =
      h.paused && !isOnline
        ? `
          <div class="modal-backdrop">
            <div class="modal-box narrow">
              <div class="modal-header">
                <div class="modal-title">⏸️ 일시정지</div>
              </div>
              <p style="font-size:13.5px; color:#cbd5e1; margin-bottom:14px;">${h.stage.phaseTag} — ${h.stage.name}</p>
              <div class="modal-actions">
                <button class="cta-start" data-action="resume">▶ 계속하기${this.isMobile ? '' : ' (ESC)'}</button>
                <button class="glass-btn" data-action="retry">🔄 스테이지 재시작</button>
                <button class="glass-btn" data-action="return-menu">🏠 메뉴로 나가기</button>
              </div>
            </div>
          </div>
        `
        : '';

    const bottomArea = is2PSplit
      ? `
        <div class="split-divider"></div>
        <div class="split-pane-hud left">
          <div class="split-badge" style="border-color:#f97316;">
            <span>🔥 P1 추격자 · ${h.p1Step}/${h.stage.targetSteps}</span>
            <span>콤보 ${h.p1Combo}</span>
            <span>${h.p1Weapon === 'piercing' ? '⚡관통' : '🪨돌팔매'}</span>
            <span>아이템: ${h.p1Items.map((it) => itemMeta(it).icon).join(' ')}</span>
          </div>
          <div class="split-badge" style="font-size:11px; color:#cbd5e1;">
            <kbd>A</kbd> 전환 · <kbd>D</kbd> 오르기 · <kbd>W</kbd> 요격 · <kbd>Q</kbd> 무기 · <kbd>S</kbd> 아이템
            ${!h.p1Smoked ? `· 다음: <strong style="color:#fb923c">${h.nextTurnHintP1 === 'turn' ? '방향 전환(A)' : '오르기(D)'}</strong>` : '· 다음: ???'}
          </div>
        </div>
        <div class="split-pane-hud right">
          <div class="split-badge" style="border-color:#38bdf8;">
            <span>🚀 P2 선두 · ${h.p2Step}/${h.stage.targetSteps}</span>
            <span>콤보 ${h.p2Combo}</span>
            <span>${shields}</span>
            <span>${h.p2Weapon === 'piercing' ? '⚡관통' : '🪨돌팔매'}</span>
            <span>아이템: ${h.p2Items.map((it) => itemMeta(it).icon).join(' ')}</span>
          </div>
          <div class="split-badge" style="font-size:11px; color:#cbd5e1;">
            <kbd>←</kbd> 전환 · <kbd>→</kbd> 오르기 · <kbd>↑</kbd> 요격 · <kbd>M</kbd> 무기 · <kbd>↓</kbd> 아이템
            ${!h.p2Smoked ? `· 다음: <strong style="color:#38bdf8">${h.nextTurnHintP2 === 'turn' ? '방향 전환(←)' : '오르기(→)'}</strong>` : '· 다음: ???'}
          </div>
        </div>
      `
      : `
        <div class="hud-bottom">
          <div class="loadout-panel">
            <button class="weapon-box ${userWeapon === 'sling' ? 'active' : ''}" data-action="switch-weapon" title="무기 전환${this.isMobile ? '' : ' (Q)'}">
              ${this.isMobile ? '' : '<span class="slot-key">Q</span>'}
              <div class="slot-icon">☄️</div>
              <div class="slot-label">돌팔매</div>
              ${slingCd > 0.01 ? `<div class="cd-mask" style="transform:scaleY(${slingCd})"></div>` : ''}
            </button>
            <button class="weapon-box ${userWeapon === 'piercing' ? 'active' : ''} ${tut?.highlight === 'weapon' ? 'tutorial-focus' : ''}" data-action="switch-weapon" title="무기 전환${this.isMobile ? '' : ' (Q)'}">
              ${this.isMobile ? '' : '<span class="slot-key">Q</span>'}
              <div class="slot-icon">⚡</div>
              <div class="slot-label">관통 화살</div>
              ${piercingCd > 0.01 ? `<div class="cd-mask" style="transform:scaleY(${piercingCd})"></div>` : ''}
            </button>
            ${userItems
              .map((it, idx) => {
                const m = itemMeta(it);
                const focusItem = Boolean(it && tut?.highlight === 'item' && idx === 0);
                return `
                  <button class="item-slot ${it ? 'ready' : ''} ${focusItem ? 'tutorial-focus' : ''}" data-use-slot="${idx}">
                    ${this.isMobile ? '' : `<span class="slot-key">${idx + 1}</span>`}
                    <div class="slot-icon">${m.icon}</div>
                    <div class="slot-label">${m.name}</div>
                    ${it && itemCd > 0.01 ? `<div class="cd-mask" style="transform:scaleY(${itemCd})"></div>` : ''}
                  </button>
                `;
              })
              .join('')}
          </div>

          <div class="action-pad">
            <button class="step-btn ${!userSmoked && nextHint === 'turn' ? 'hint-glow' : ''} ${!userSmoked && nextHint === 'turn' && tut?.highlight === 'step' ? 'tutorial-focus' : ''}" data-step-btn="turn">
              <strong>↩ 방향 전환</strong>
              ${this.isMobile ? '' : '<span>A / ← / Shift</span>'}
            </button>
            <button class="step-btn ${!userSmoked && nextHint === 'straight' ? 'hint-glow' : ''} ${!userSmoked && nextHint === 'straight' && tut?.highlight === 'step' ? 'tutorial-focus' : ''}" data-step-btn="straight">
              <strong>⬆ 오르기</strong>
              ${this.isMobile ? '' : '<span>D / → / Space</span>'}
            </button>
            <button class="step-btn fire-btn ${tut?.highlight === 'fire' ? 'tutorial-focus' : ''}" data-action="fire-weapon">
              <strong>🎯 요격</strong>
              ${this.isMobile ? '' : '<span>F / 클릭</span>'}
            </button>
          </div>
        </div>
      `;

    const onlineBadge = h.onlineInfo
      ? `
        <div class="hud-pill" style="border-color:rgba(52,211,153,0.6); color:#d1fae5;">
          🌐 ${h.onlineInfo.localRole === 'p2' ? '🚀 선두' : '🔥 추격자'} vs ${escapeHtml(h.onlineInfo.opponentName)}
          ${h.onlineInfo.pingMs !== null ? `<span class="num" style="color:#67e8f9;">${h.onlineInfo.pingMs}ms</span>` : ''}
        </div>
      `
      : '';

    return `
      <div class="hud-root">
        ${smokeOverlay}
        <div class="hud-top">
          <div class="hud-pill-group">
            ${onlineBadge}
            <div class="hud-pill">${this.isMobile ? `ST ${h.stage.id}` : `${h.stage.phaseTag} · ${h.stage.name}`}</div>
            ${
              !is2PSplit
                ? `
                  <div class="hud-pill">🏔️ ${this.isMobile ? '' : '고도 '}<span class="num">${userStep}/${h.stage.targetSteps}</span></div>
                  <div class="hud-pill combo-pill">⚡ <span class="num">${userCombo}</span></div>
                  ${h.stage.descender.enabled && userRole === 'p2' ? `<div class="hud-pill"><span class="shield-hearts">${shields}</span></div>` : ''}
                `
                : `<div class="hud-pill">⚔️ P1 vs P2 분할화면 대전</div>`
            }
            ${this.isMobile ? '' : `<div class="hud-pill">🎯 요격 <span class="num">${h.kills}</span></div>`}
            <div class="hud-pill">⏱️ <span class="num">${h.elapsedSec.toFixed(1)}s</span></div>
          </div>

          <div class="hud-pill-group pointer-auto">
            ${
              isOnline
                ? `<button class="glass-btn" data-action="return-menu">${this.isMobile ? '🚪 나가기' : '🚪 로비로 나가기'}</button>`
                : `<button class="glass-btn" data-action="toggle-pause">${this.isMobile ? '⏸️' : '⏸️ 일시정지'}</button>`
            }
          </div>
        </div>

        ${tutorialCardHtml}
        ${bossHtml}
        ${bannerHtml}

        <div class="chase-gauge ${is2PSplit ? 'centered' : ''}">
          <div class="gauge-summit">🏁 ${h.stage.targetSteps}</div>
          <div class="gauge-track">
            ${trapMarkers}
            ${chaserMarkers}
            ${descenderMarkers}
            ${h.p1Alive ? `<div class="gauge-marker marker-p1" style="bottom:${toPct(h.p1Step)}%">P1</div>` : ''}
            <div class="gauge-marker marker-p2" style="bottom:${toPct(h.p2Step)}%">P2</div>
          </div>
          <div class="gauge-gap">
            ${gapP1P2 >= 0 ? `격차 ${gapP1P2}칸` : 'P1 탈락'}<br />
            몹 -${gapChaser}칸
          </div>
        </div>

        ${bottomArea}
        ${pauseModal}
      </div>
    `;
  }

  private renderMobileShopModal(): string {
    const data = this.save.getData();
    const icons: Record<UpgradeId, string> = {
      weaponDamage: '⚔️',
      weaponFireRate: '⚡',
      sabotagePower: '🪨',
      sabotageCooldown: '⏱️',
      stumbleRecovery: '⚖️',
      itemSlots: '🎒',
    };

    const rows = UPGRADE_DEFS.map((def) => {
      const lv = data.upgrades[def.id] ?? 1;
      const isMax = lv >= def.maxLevel;
      const cost = this.save.getUpgradeCost(def.id);
      const canBuy = this.save.canAffordUpgrade(def.id);
      const pips = Array.from({ length: def.maxLevel }, (_, i) =>
        `<div class="lv-pip ${i < lv ? 'filled' : ''}"></div>`
      ).join('');
      const currentEff = def.effectLabels[lv - 1];
      const nextEff = !isMax ? def.effectLabels[lv] : null;

      return `
        <div class="m-upgrade-row ${canBuy && !isMax ? 'affordable' : ''}">
          <div class="m-upgrade-info">
            <div class="m-upgrade-head">
              <span class="m-upgrade-name">${icons[def.id]} ${def.name}</span>
              <span class="m-upgrade-lv ${isMax ? 'max' : ''}">Lv.${lv}/${def.maxLevel}</span>
            </div>
            <div class="lv-pips m-lv-pips">${pips}</div>
            <div class="m-upgrade-effect">
              <span class="m-eff-cur">${currentEff}</span>
              ${nextEff ? `<span class="m-eff-arrow">→</span><span class="m-eff-next">${nextEff}</span>` : `<span class="m-eff-max">최대</span>`}
            </div>
          </div>
          <button class="buy-btn m-buy-btn" data-upgrade-id="${def.id}" ${isMax || !canBuy ? 'disabled' : ''}>
            ${
              isMax
                ? `<span class="m-buy-label">MAX</span>`
                : `
                  <span class="m-buy-label">강화</span>
                  <span class="m-buy-cost">🪙${cost!.gold} · 💎${cost!.stones}</span>
                `
            }
          </button>
        </div>
      `;
    }).join('');

    return `
      <div class="modal-backdrop m-shop-backdrop" data-shop-backdrop="1">
        <div class="modal-box m-shop-box">
          <div class="m-shop-header">
            <div class="m-shop-title">⚒️ 강화</div>
            <div class="m-top-actions">
              <div class="currency-pill m-currency currency-gold">🪙 ${data.gold.toLocaleString()}</div>
              <div class="currency-pill m-currency currency-stone">💎 ${data.stones}</div>
              <button class="glass-btn m-top-btn m-icon-only" data-action="close-shop" aria-label="닫기">✕</button>
            </div>
          </div>

          <div class="m-shop-list">${rows}</div>

          <div class="m-shop-footer">
            <button class="m-reset-link" data-action="reset-save">진행도 초기화</button>
            <button class="glass-btn m-shop-done" data-action="close-shop">완료</button>
          </div>
        </div>
      </div>
    `;
  }

  private renderShopModal(): string {
    const data = this.save.getData();
    const catLabels: Record<string, string> = {
      weapon: '원거리 무기',
      sabotage: '방해 아이템',
      character: '캐릭터 기본기',
    };

    const cards = UPGRADE_DEFS.map((def) => {
      const lv = data.upgrades[def.id] ?? 1;
      const isMax = lv >= def.maxLevel;
      const cost = this.save.getUpgradeCost(def.id);
      const canBuy = this.save.canAffordUpgrade(def.id);
      const pips = Array.from({ length: def.maxLevel }, (_, i) =>
        `<div class="lv-pip ${i < lv ? 'filled' : ''}"></div>`
      ).join('');
      const currentEff = def.effectLabels[lv - 1];
      const nextEff = !isMax ? def.effectLabels[lv] : '최대 강화 완료';

      return `
        <div class="upgrade-card">
          <div>
            <div class="upgrade-cat">${catLabels[def.category]} · Lv.${lv}/${def.maxLevel}</div>
            <div class="upgrade-name">${def.name}</div>
            <div class="lv-pips">${pips}</div>
            <div class="upgrade-desc">${def.description}</div>
          </div>
          <div>
            <div class="upgrade-effect">현재: ${currentEff}${!isMax ? ` → ${nextEff}` : ''}</div>
            <button class="buy-btn" style="margin-top:8px;" data-upgrade-id="${def.id}" ${isMax || !canBuy ? 'disabled' : ''}>
              ${isMax ? '✨ MAX LEVEL' : `강화하기 (🪙${cost!.gold} · 💎${cost!.stones})`}
            </button>
          </div>
        </div>
      `;
    }).join('');

    return `
      <div class="modal-backdrop">
        <div class="modal-box">
          <div class="modal-header">
            <div>
              <div class="modal-title">⚒️ 천공 대장간 — 영구 강화 상점</div>
              <div style="font-size:12.5px; color:#94a3b8; margin-top:2px;">스테이지 클리어 보상으로 무기와 방해 아이템, 기본기를 영구 강화하세요 (자동 저장).</div>
            </div>
            <div class="top-actions">
              <div class="currency-pill currency-gold">🪙 ${data.gold.toLocaleString()} G</div>
              <div class="currency-pill currency-stone">💎 ${data.stones} 스톤</div>
              <button class="glass-btn" data-action="close-shop">✕ 닫기</button>
            </div>
          </div>

          <div class="upgrade-grid">${cards}</div>

          <div style="margin-top:16px; display:flex; justify-content:space-between; align-items:center;">
            <button class="glass-btn" style="font-size:12px; color:#fca5a5;" data-action="reset-save">진행도 초기화</button>
            <button class="glass-btn" data-action="close-shop">완료</button>
          </div>
        </div>
      </div>
    `;
  }

  private renderResultModal(s: MatchSummary): string {
    const isOnline = s.mode === 'online_p2p';
    const nextStage = this.stages.find((st) => st.id === s.stageId + 1);
    const canGoNext =
      !isOnline && nextStage && (s.mode === 'versus_2p' || nextStage.id <= this.save.getData().unlockedStage);

    const headline = isOnline
      ? s.won
        ? '🏆 온라인 대전 승리!'
        : '💥 온라인 대전 패배'
      : s.mode === 'versus_2p'
        ? s.winner === 'p2'
          ? '🏆 P2 (선두) 승리!'
          : '🔥 P1 (추격자) 승리!'
        : s.won
          ? '🏆 STAGE CLEAR!'
          : '💥 추격전 실패';

    return `
      <div class="modal-backdrop">
        <div class="modal-box narrow">
          <div class="result-banner">
            <div class="result-status ${s.won ? 'win' : 'lose'}">${headline}</div>
            <div style="font-size:14px; color:#e2e8f0;">${escapeHtml(s.reason)}</div>
            ${s.newlyUnlockedStage ? `<div style="margin-top:8px; color:#fde047; font-weight:800; font-size:13px;">🔓 STAGE ${s.newlyUnlockedStage} 해금 완료!</div>` : ''}
          </div>

          <div class="briefing-stats">
            <div class="stat-chip">
              <span>경기 시간</span>
              <strong>${s.elapsedSec}s</strong>
            </div>
            <div class="stat-chip">
              <span>최대 콤보</span>
              <strong>${s.maxCombo}</strong>
            </div>
            <div class="stat-chip">
              <span>상단 몹 요격</span>
              <strong>${s.kills}체</strong>
            </div>
          </div>

          <div class="reward-rows">
            <div class="reward-row"><span>기본/대전 골드</span><span>+${Math.max(0, s.goldEarned - s.distanceBonusGold - s.killBonusGold - s.timeBonusGold)} G</span></div>
            <div class="reward-row"><span>남은 거리 보너스</span><span>+${s.distanceBonusGold} G</span></div>
            <div class="reward-row"><span>몹 요격 보너스</span><span>+${s.killBonusGold} G</span></div>
            <div class="reward-row"><span>클리어 타임 보너스</span><span>+${s.timeBonusGold} G</span></div>
            <div class="reward-row total"><span>총 획득 재화</span><span>🪙 +${s.goldEarned} G · 💎 +${s.stonesEarned} 스톤</span></div>
          </div>

          <div class="modal-actions">
            ${
              isOnline
                ? `<button class="cta-start" data-action="return-menu">🌐 공개 로비로 돌아가기</button>`
                : canGoNext
                  ? `<button class="cta-start" data-action="next-stage">▶ 다음 스테이지 (STAGE ${nextStage.id})</button>`
                  : `<button class="cta-start" data-action="retry">🔄 다시 도전하기</button>`
            }
            <button class="glass-btn accent-shop" data-action="open-shop">⚒️ 아이템 강화</button>
            <button class="glass-btn" data-action="return-menu">🏠 스테이지 선택</button>
          </div>
        </div>
      </div>
    `;
  }

  private getActiveLocalRole(): PlayerRole {
    if (this.lastHud?.onlineInfo) return this.lastHud.onlineInfo.localRole;
    return this.selectedMode === 'campaign_p1' ? 'p1' : 'p2';
  }

  private installDelegatedEvents(): void {
    // Track nickname input edits without triggering re-render
    this.root.addEventListener('input', (e) => {
      const el = e.target as HTMLInputElement | null;
      if (el?.id === 'online-nick-input') {
        this.nickname = el.value.slice(0, 14);
        try {
          localStorage.setItem(NICK_STORAGE_KEY, this.nickname);
        } catch {
          // ignore
        }
      }
    });

    // Immediate zero-latency pointerdown for step & combat buttons so 20Hz HUD updates never drop taps
    this.root.addEventListener('pointerdown', (e) => {
      const target = (e.target as HTMLElement | null)?.closest<HTMLElement>(
        '[data-step-btn], [data-use-slot], [data-action="fire-weapon"], [data-action="switch-weapon"]'
      );
      if (!target) return;
      e.preventDefault();
      const role = this.getActiveLocalRole();

      if (target.dataset.stepBtn) {
        this.actions.onStep(role, target.dataset.stepBtn as 'straight' | 'turn');
        return;
      }
      if (target.dataset.useSlot !== undefined) {
        this.actions.onUseItem(role, Number(target.dataset.useSlot));
        return;
      }
      if (target.dataset.action === 'fire-weapon') {
        this.actions.onAttack(role);
        return;
      }
      if (target.dataset.action === 'switch-weapon') {
        this.actions.onSwitchWeapon(role);
      }
    });

    // Standard delegated clicks for menus, online lobby, shop, pause, and result dialogs
    this.root.addEventListener('click', (e) => {
      const rawTarget = e.target as HTMLElement | null;
      if (rawTarget?.dataset.shopBackdrop === '1') {
        this.openShop(false);
        return;
      }

      const target = rawTarget?.closest<HTMLElement>(
        '[data-stage-id], [data-mode], [data-upgrade-id], [data-host-role], [data-join-room-id], [data-action]'
      );
      if (!target) return;

      if (target.dataset.stageId && !target.hasAttribute('disabled')) {
        const id = Number(target.dataset.stageId);
        this.selectedStageId = id;
        this.actions.onSelectStage(id);
        this.render();
        return;
      }

      if (target.dataset.mode) {
        const mode = target.dataset.mode as GameMode;
        if (this.isMobile && mode === 'versus_2p') return;
        this.selectedMode = mode;
        const data = this.save.getData();
        if (mode === 'campaign_p2' && !data.clearedTutorials.p2) {
          this.selectedStageId = 0;
        } else if (mode === 'campaign_p1' && !data.clearedTutorials.p1) {
          this.selectedStageId = 0;
        } else if ((mode === 'online_p2p' || mode === 'versus_2p') && this.selectedStageId === 0) {
          this.selectedStageId = 1;
        }
        this.actions.onSelectMode(mode);
        this.render();
        return;
      }

      if (target.dataset.hostRole) {
        this.preferredHostRole = target.dataset.hostRole as PlayerRole;
        this.render();
        return;
      }

      if (target.dataset.joinRoomId) {
        const room = this.publicRooms.find((r) => r.roomId === target.dataset.joinRoomId);
        if (room) {
          this.actions.onJoinOnlineRoom(room, this.nickname);
        }
        return;
      }

      if (target.dataset.upgradeId && !target.hasAttribute('disabled')) {
        this.actions.onPurchaseUpgrade(target.dataset.upgradeId as UpgradeId);
        return;
      }

      const act = target.dataset.action;
      if (!act) return;
      switch (act) {
        case 'start-match':
          this.actions.onStartMatch(this.selectedStageId, this.selectedMode);
          break;
        case 'create-online-room':
          this.actions.onCreateOnlineRoom(this.nickname, this.selectedStageId, this.preferredHostRole);
          break;
        case 'cancel-online-room':
          this.actions.onCancelOnlineRoom();
          break;
        case 'open-shop':
          this.openShop(true);
          break;
        case 'close-shop':
          this.openShop(false);
          break;
        case 'toggle-mute':
          this.actions.onToggleMute();
          break;
        case 'toggle-pause':
        case 'resume':
          this.actions.onTogglePause();
          break;
        case 'retry':
          this.actions.onStartMatch(this.selectedStageId, this.selectedMode);
          break;
        case 'next-stage': {
          const maxId = Math.max(...this.stages.map((st) => st.id));
          this.selectedStageId = Math.min(maxId, this.selectedStageId + 1);
          this.actions.onStartMatch(this.selectedStageId, this.selectedMode);
          break;
        }
        case 'return-menu':
          this.actions.onReturnMenu();
          break;
        case 'reset-save':
          if (window.confirm('모든 골드, 강화 레벨, 스테이지 기록을 초기화할까요?')) {
            this.actions.onResetSave();
          }
          break;
      }
    });
  }
}
