import {
  GameMode,
  LobbyRoomAd,
  HudSnapshot,
  ItemType,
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
  private focusRoot: HTMLElement;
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
    actions: UIActions,
    signal?: AbortSignal,
  ) {
    this.root = root;
    this.stages = stages;
    this.save = save;
    this.actions = actions;
    this.focusRoot = root.closest<HTMLElement>('.stepchase') ?? root;
    this.isMobile = this.focusRoot.classList.contains('is-mobile');
    // Start on Stage 0 tutorial if the player hasn't completed the P2 tutorial yet
    this.selectedStageId = this.save.getData().clearedTutorials.p2 ? 1 : 0;
    this.installDelegatedEvents(signal);
    this.render();
  }

  setMobile(mobile: boolean): void {
    if (this.isMobile === mobile) return;
    this.isMobile = mobile;
    if (this.screen === 'menu') this.normalizeMenuSelection();
    this.render();
  }

  private normalizeMenuSelection(): void {
    // Resizing a running split match must not change its controls, retry or result.
    if (this.isMobile && this.selectedMode === 'versus_2p') {
      this.selectMode('campaign_p2');
    } else if (this.selectedMode === 'online_p2p' || this.selectedMode === 'versus_2p') {
      this.selectedStageId = Math.max(1, this.selectedStageId);
    }
  }

  private selectMode(mode: GameMode): void {
    this.selectedMode = mode;
    const data = this.save.getData();
    if (mode === 'online_p2p' || mode === 'versus_2p') this.selectedStageId = Math.max(1, this.selectedStageId);
    else if (!data.clearedTutorials[mode === 'campaign_p1' ? 'p1' : 'p2']) this.selectedStageId = 0;
    else this.selectedStageId = Math.min(this.selectedStageId, data.unlockedStage);
    this.actions.onSelectStage(this.selectedStageId);
    this.actions.onSelectMode(mode);
  }

  showMenu(stageId?: number): void {
    if (stageId !== undefined) this.selectedStageId = stageId;
    this.screen = 'menu';
    this.shopOpen = false;
    this.normalizeMenuSelection();
    this.lastHud = null;
    this.lastSummary = null;
    this.render();
  }

  showPlaying(): void {
    this.screen = 'playing';
    this.lobbyNotice = null;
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
    const previous = this.lastHud;
    const layoutChanged = !previous || previous.paused !== snapshot.paused ||
      previous.stage.id !== snapshot.stage.id || previous.mode !== snapshot.mode ||
      previous.onlineInfo?.localRole !== snapshot.onlineInfo?.localRole ||
      previous.p1Items.length !== snapshot.p1Items.length || previous.p2Items.length !== snapshot.p2Items.length;
    this.lastHud = snapshot;
    if (this.screen !== 'playing' || this.shopOpen) return;
    if (layoutChanged || !this.root.querySelector('.hud-root')) this.render();
    else if (!snapshot.paused) this.patchHud(snapshot);
  }

  updateLobbyState(rooms: LobbyRoomAd[], peerCount: number, connected: boolean): void {
    this.publicRooms = rooms.filter(room => this.stages.some(stage => !stage.isTutorial && stage.id === room.stageId));
    this.lobbyPeerCount = peerCount;
    this.lobbyConnected = connected;
    this.patchLobbyRoomsDom();
  }

  setHostingRoom(ad: LobbyRoomAd | null): void {
    if (!ad && this.hostingRoom && this.lobbyNotice?.tone === 'success') this.lobbyNotice = null;
    this.hostingRoom = ad;
    if (ad) {
      this.selectedStageId = ad.stageId;
      this.preferredHostRole = ad.hostRole;
    }
    if (this.screen === 'menu' && this.selectedMode === 'online_p2p') this.render();
  }

  showLobbyNotice(message: string, tone: 'info' | 'warn' | 'danger' | 'success'): void {
    this.lobbyNotice = { message, tone };
    this.patchLobbyRoomsDom();
  }

  resetLobby(): void {
    this.publicRooms = [];
    this.lobbyConnected = false;
    this.lobbyPeerCount = 0;
    this.hostingRoom = null;
    this.lobbyNotice = null;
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

  // Peer arrivals and notices should not interrupt a nickname edit, scroll or tap.
  private patchLobbyRoomsDom(): void {
    if (this.screen !== 'menu' || this.selectedMode !== 'online_p2p') return;
    const list = this.root.querySelector<HTMLElement>('#online-room-list-wrap');
    if (!list) return;

    const items = this.renderPublicRoomItems();
    if (this.fragments.get(list) !== items) {
      this.fragments.set(list, items);
      list.innerHTML = items;
    }
    const createRoom = this.root.querySelector<HTMLButtonElement>('[data-action="create-online-room"]');
    if (createRoom) createRoom.disabled = !this.lobbyConnected;
    const count = this.root.querySelector<HTMLElement>('[data-room-count]')!;
    count.textContent = `대기 방 ${this.publicRooms.length}`;
    const status = this.root.querySelector<HTMLElement>('#online-status-dot')!;
    status.classList.toggle('connecting', !this.lobbyConnected);
    const label = this.isMobile ? '로비' : '공개 로비';
    status.textContent = this.lobbyConnected
      ? `${label} 연결됨 · ${this.isMobile ? '' : '접속자 '}${this.lobbyPeerCount}명`
      : `${label} 연결 중...`;
    const notice = this.root.querySelector<HTMLElement>('.lobby-notice')!;
    notice.hidden = !this.lobbyNotice || (!!this.hostingRoom && this.lobbyNotice.tone === 'success');
    notice.className = `lobby-notice ${this.lobbyNotice?.tone ?? ''}`;
    const message = this.lobbyNotice?.message ?? '';
    if (notice.textContent !== message) notice.textContent = message;
  }

  private render(): void {
    const menuScroll = this.root.querySelector<HTMLElement>('.menu-overlay')?.scrollTop;
    const prevStrip = this.root.querySelector<HTMLElement>('.m-stage-strip');
    const prevStripScrollLeft = prevStrip ? prevStrip.scrollLeft : null;
    const prevShopList = this.root.querySelector<HTMLElement>('.m-shop-list');
    const prevShopScrollTop = prevShopList ? prevShopList.scrollTop : null;

    let html = '';
    if (this.screen === 'menu') {
      html += this.renderMenu();
    } else if (this.screen === 'playing' && this.lastHud) {
      html += this.renderHud(this.lastHud);
    } else if (this.screen === 'result' && this.lastSummary) {
      if (this.lastHud) html += this.renderHud(this.lastHud);
      html += this.renderResultModal(this.lastSummary);
    }

    if (this.shopOpen) {
      html += this.isMobile ? this.renderMobileShopModal() : this.renderShopModal();
    }

    const active = this.root.ownerDocument.activeElement;
    const focused = active instanceof HTMLButtonElement && this.root.contains(active) ? active : null;
    this.root.innerHTML = html;
    if (this.screen === 'menu') {
      this.patchLobbyRoomsDom();
      if (menuScroll) this.root.querySelector<HTMLElement>('.menu-overlay')!.scrollTop = menuScroll;
    }
    if (this.lastHud && this.screen !== 'menu') this.patchHud(this.lastHud);
    if (focused) {
      const attrs = Array.from(focused.attributes).filter(({ name }) => name.startsWith('data-'));
      const replacement = attrs.length
        ? this.root.querySelector<HTMLElement>('button' + attrs.map(({ name, value }) => `[${name}="${CSS.escape(value)}"]`).join(''))
        : null;
      (replacement ?? this.focusRoot).focus({ preventScroll: true });
    }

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
    if (!this.publicRooms.length) {
      const empty = this.hostingRoom ? '다른 플레이어의 대기 방이 없습니다.' : '아직 대기 중인 공개 방이 없습니다.';
      return `<div class="empty-rooms">${empty}</div>`;
    }
    return this.publicRooms.map(room => {
      const stage = this.stages.find(s => s.id === room.stageId)!;
      const guest = room.hostRole === 'p2' ? '추격자(P1)' : '선두(P2)';
      const host = room.hostRole === 'p2' ? '선두(P2)' : '추격자(P1)';
      return `
        <div class="room-item">
          <div class="room-item-info">
            <strong>${escapeHtml(room.hostName)}님의 방</strong>
            <span>STAGE ${stage.id} · ${stage.name}</span>
            <span>방장 ${host} · 내 역할 ${guest}</span>
          </div>
          <button class="join-btn" data-join-room-id="${escapeHtml(room.roomId)}">바로 참가</button>
        </div>`;
    }).join('');
  }

  private renderOnlineLobbyPanel(stage: StageConfig, controls: string): string {
    const mobile = this.isMobile;
    const roleLabel = (role: PlayerRole) => role === 'p2'
      ? (mobile ? '선두' : '선두 P2') : (mobile ? '추격자' : '추격자 P1');
    const config = this.hostingRoom ? '' : `
      <div class="lobby-config-row">
        <input id="online-nick-input" class="nick-input" type="text" maxlength="14"
          value="${escapeHtml(this.nickname)}" aria-label="닉네임" placeholder="닉네임" />
        <div class="role-toggle" role="group" aria-label="방을 만들 때 맡을 역할">
          ${(['p2', 'p1'] as const).map(role => `
            <button class="${this.preferredHostRole === role ? 'active' : ''}" data-host-role="${role}"
              aria-pressed="${this.preferredHostRole === role}">${roleLabel(role)}</button>`).join('')}
        </div>
      </div>`;
    const action = this.hostingRoom ? `
      <div class="hosting-banner" role="status">
        <div>
          <strong>STAGE ${this.hostingRoom.stageId} 대기 중 · ${roleLabel(this.hostingRoom.hostRole)}</strong>
          <span>상대가 입장하면 바로 시작됩니다.</span>
        </div>
        <button class="glass-btn" data-action="cancel-online-room">${mobile ? '취소' : '방 취소'}</button>
      </div>` : `
      <button class="cta-start" data-action="create-online-room" disabled>
        STAGE ${stage.id} ${mobile ? '' : '공개 '}방 만들기 (${roleLabel(this.preferredHostRole)})
      </button>`;
    return `
      <div class="online-lobby-box ${mobile ? 'm-online-panel' : ''}">
        <div class="lobby-status-row">
          <span id="online-status-dot" class="lobby-dot"></span>
          <span class="m-room-count" data-room-count></span>
        </div>
        <div class="lobby-notice" role="status" hidden></div>
        ${config}
        ${mobile ? '' : action}
        <div id="online-room-list-wrap" class="room-list ${mobile ? 'm-room-list' : ''}"></div>
        ${mobile ? action : controls}
      </div>`;
  }

  private renderMenu(): string {
    const data = this.save.getData();
    const online = this.selectedMode === 'online_p2p';
    const split = this.selectedMode === 'versus_2p';
    const freeStagePick = online || split;
    const chasing = this.selectedMode === 'campaign_p1';
    const stage = this.getSelectedStage();
    const trained = data.clearedTutorials[chasing ? 'p1' : 'p2'];
    const modes = [
      ['campaign_p2', '선두', 'P2'],
      ['campaign_p1', '추격자', 'P1'],
      ['online_p2p', '온라인', '1 VS 1'],
      ...(this.isMobile ? [] : [['versus_2p', '로컬', '2P']]),
    ].map(([mode, title, subtitle]) => `
      <button class="mode-tab ${mode === this.selectedMode ? 'active' : ''}" data-mode="${mode}" aria-pressed="${mode === this.selectedMode}">
        ${title}<small>${subtitle}</small>
      </button>`).join('');

    const cards = this.stages.filter(s => !freeStagePick || !s.isTutorial).map(s => {
      const locked = !freeStagePick && s.id > data.unlockedStage;
      const selected = s.id === stage.id;
      const cleared = s.isTutorial ? trained : data.clearedStages.includes(s.id);
      const badge = locked ? '<span class="stage-lock" aria-label="잠김"></span>'
        : cleared ? '<span class="stage-clear" aria-label="완료">✓</span>' : '';
      const title = s.isTutorial ? (chasing ? '추격 훈련' : '선두 훈련') : s.name;
      return `
        <button class="stage-card m-stage-chip ${selected ? 'selected' : ''}" data-stage-id="${s.id}"
          aria-pressed="${selected}" ${locked || (online && this.hostingRoom && !selected) ? 'disabled' : ''}>
          <span class="stage-num">${s.isTutorial ? 'TRAINING' : 'STAGE ' + String(s.id).padStart(2, '0')}${badge}</span>
          <span class="stage-name">${title}</span>
        </button>`;
    }).join('');
    const objective = split
      ? '한 키보드로 겨루세요. P1은 선두를 잡고, P2는 정상에 오르세요.'
      : chasing ? '적에게 잡히기 전에 선두를 따라잡으세요.' : '추격자를 따돌리고 정상까지 오르세요.';
    const mission = stage.isTutorial
      ? '다섯 단계로 오르기와 전투를 익힙니다.'
      : this.isMobile || split ? stage.subtitle.split(' — ').pop() : stage.tutorialHint;
    const best = data.bestTimes[stage.id];
    const action = stage.isTutorial
      ? `${chasing ? '추격자' : '선두'} 튜토리얼 시작`
      : `STAGE ${stage.id} 시작`;
    const controls = split ? `
      <div class="split-controls">
        ${this.renderSplitKeys('p1')}
        ${this.renderSplitKeys('p2')}
      </div>` : `
      <div class="race-keys">
        <span><kbd>A</kbd> 방향 전환</span><span><kbd>D</kbd> 오르기</span>
        <span><kbd>F</kbd> 요격</span><span><kbd>Q</kbd> 무기 교체</span><span><kbd>1–3</kbd> 아이템</span>
      </div>`;
    const briefing = online
      ? this.renderOnlineLobbyPanel(stage, controls)
      : `
        <div class="mission">
          <div class="mission-heading">
            <strong>${stage.isTutorial ? (chasing ? '추격자 훈련장' : '선두 훈련장') : stage.name}</strong>
            <span>${stage.targetSteps}칸${best ? ` · 최고 기록 ${best}초` : ''}</span>
          </div>
          <p>${objective} <span>${mission}</span></p>
          <div class="mission-rewards">
            ${split ? '왼쪽 화면은 P1, 오른쪽 화면은 P2입니다.' : `기본 보상 <b>${stage.rewards.baseGold} G</b> <b>${stage.rewards.baseStone} 스톤</b>`}
            ${stage.descender.hasBoss ? '<em>보스전</em>' : ''}
          </div>
        </div>
        ${this.isMobile ? '' : controls}
        <button class="cta-start" data-action="start-match">${action} <span aria-hidden="true">▶</span></button>`;

    return `
      <div class="menu-overlay ${this.isMobile ? 'mobile-menu' : ''} ${online ? 'is-online' : ''}">
        <div class="top-bar">
          <h1 class="brand-title"><span>STEP</span> CHASE</h1>
          <div class="top-actions">
            <div class="currency-pill currency-gold">${data.gold.toLocaleString()} G</div>
            <div class="currency-pill currency-stone">${data.stones} 스톤</div>
            <button class="glass-btn accent-shop" data-action="open-shop">${this.isMobile ? '강화' : '강화 상점'}</button>
            <button class="glass-btn audio-toggle" data-action="toggle-mute" aria-label="사운드 전환" aria-pressed="${!data.muted}">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M3 9h4l5-4v14l-5-4H3zM${data.muted ? '16 9l6 6m0-6-6 6' : '16 9q3 3 0 6m3-9q6 6 0 12'}"/>
              </svg>
            </button>
          </div>
        </div>
        <div class="start-panel">
          <div class="mode-tabs">${modes}</div>
          <div class="stage-grid ${this.isMobile ? 'm-stage-strip' : ''}">${cards}</div>
          ${briefing}
        </div>
      </div>`;
  }

  private renderSplitKeys(role: PlayerRole): string {
    const keys = role === 'p1' ? ['A', 'D', 'W', 'Q', 'S'] : ['←', '→', '↑', 'M', '↓'];
    const labels = ['전환', '오르기', '요격', '무기', '아이템'];
    return `
      <div class="race-keys ${role}">
        <strong>${role === 'p1' ? 'P1 추격자' : 'P2 선두'}</strong>
        ${keys.map((key, i) => `<span><kbd>${key}</kbd> ${labels[i]}</span>`).join('')}
      </div>`;
  }

  private renderSplitPane(role: PlayerRole): string {
    return `
      <div class="split-pane-hud ${role === 'p1' ? 'left' : 'right'}" data-player="${role}">
        <div class="split-badge" data-stats></div>
        ${this.renderSplitKeys(role)}
      </div>`;
  }

  /** Match controls stay mounted while the clock, steps and cooldowns change. */
  private renderHud(h: HudSnapshot): string {
    const split = h.mode === 'versus_2p';
    const role: PlayerRole = h.onlineInfo?.localRole ?? (h.mode === 'campaign_p1' ? 'p1' : 'p2');
    const items = role === 'p1' ? h.p1Items : h.p2Items;
    const pause = h.paused && !h.onlineInfo;
    const control = (key: string, icon: string, label: string, attributes: string) => `
      <button ${attributes}>
        ${this.isMobile ? '' : `<span class="slot-key">${key}</span>`}
        <span class="slot-icon" aria-hidden="true">${icon}</span><span class="slot-label">${label}</span>
        <span class="cd-mask" hidden></span>
      </button>`;
    return `
      <div class="hud-root" data-role="${split ? 'split' : role}">
        ${split ? `
          <div class="split-divider"></div>
          <div class="smoke-curtain left-half" hidden>연막탄 · 방향 표시 차단</div>
          <div class="smoke-curtain right-half" hidden>연막탄 · 방향 표시 차단</div>`
          : '<div class="smoke-curtain" hidden>연막탄 · 방향 표시 차단</div>'}
        <div class="hud-top">
          <div class="hud-pill-group">
            <div class="hud-pill stage-pill">${this.isMobile ? `ST ${h.stage.id}` : `STAGE ${h.stage.id} · ${h.stage.isTutorial ? '훈련장' : h.stage.name}`}</div>
            ${split ? '<div class="hud-pill">P1 vs P2 · 분할 화면</div>' : `
              <div class="hud-pill altitude">${this.isMobile ? '▲' : '고도'} <span class="num"></span></div>
              <div class="hud-pill combo-pill"><span class="num"></span> 콤보</div>
              ${h.stage.descender.enabled && role === 'p2' ? '<div class="hud-pill shield-hearts"></div>' : ''}
            `}
            ${this.isMobile ? '' : '<div class="hud-pill kills">요격 <span class="num"></span></div>'}
            <div class="hud-pill clock"><span class="num"></span></div>
            ${h.onlineInfo ? '<div class="hud-pill network"></div>' : ''}
          </div>
          <div class="hud-pill-group pointer-auto">
            ${h.onlineInfo
              ? '<button class="glass-btn" data-action="leave-match">로비로</button>'
              : `<button class="glass-btn" data-action="toggle-pause" aria-label="일시정지" title="일시정지 (P / Esc)">Ⅱ${this.isMobile ? '' : ' 일시정지'}</button>`}
          </div>
        </div>
        <div data-hud="tutorial"></div>
        <div data-hud="boss"></div>
        <div data-hud="banner"></div>
        <div class="chase-gauge ${split ? 'centered' : ''}">
          <div class="gauge-summit">⚑ ${h.stage.targetSteps}</div>
          <div class="gauge-track"></div>
          <div class="gauge-gap"></div>
        </div>
        ${split ? this.renderSplitPane('p1') + this.renderSplitPane('p2') : `
        <div class="hud-bottom">
          <div class="loadout-panel">
            ${control('Q', '☄️', '돌팔매', 'class="weapon-box" data-action="switch-weapon" data-weapon="sling"')}
            ${control('Q', '⚡', '관통 화살', 'class="weapon-box" data-action="switch-weapon" data-weapon="piercing"')}
            ${items.map((_, i) => control(String(i+1), '·', '비어있음', `class="item-slot" data-use-slot="${i}"`)).join('')}
          </div>
          <div class="action-pad">
            <div class="route" data-hud="route"></div>
            <button class="step-btn" data-step-btn="turn"><strong>↶ 방향 전환</strong>${this.isMobile ? '' : '<span>A / ← / Shift</span>'}</button>
            <button class="step-btn" data-step-btn="straight"><strong>↑ 오르기</strong>${this.isMobile ? '' : '<span>D / → / Space</span>'}</button>
            <button class="step-btn fire-btn" data-action="fire-weapon"><strong>◎ 요격</strong>${this.isMobile ? '' : '<span>F / 클릭</span>'}</button>
          </div>
        </div>`}
        ${pause ? `
          <div class="modal-backdrop">
            <div class="modal-box narrow" role="dialog" aria-label="일시정지">
              <div class="modal-header"><div class="modal-title">일시정지</div></div>
              <p>${h.stage.phaseTag} · ${h.stage.name}</p>
              <div class="modal-actions">
                <button class="cta-start" data-action="resume">계속하기</button>
                <button class="glass-btn" data-action="retry">스테이지 재시작</button>
                <button class="glass-btn" data-action="return-menu">메뉴로 나가기</button>
              </div>
            </div>
          </div>` : ''}
      </div>`;
  }

  private splitStats(h: HudSnapshot, role: PlayerRole): string {
    const p1 = role === 'p1';
    const step = p1 ? h.p1Step : h.p2Step;
    const items = p1 ? h.p1Items : h.p2Items;
    const weapon = p1 ? h.p1Weapon : h.p2Weapon;
    const smoked = p1 ? h.p1Smoked : h.p2Smoked;
    const stunned = p1 ? h.p1Stunned : h.p2Stunned;
    const slowed = p1 ? h.p1Slowed : h.p2Slowed;
    const turn = (p1 ? h.nextTurnHintP1 : h.nextTurnHintP2) === 'turn';
    const next = turn ? `↶ 전환 (${p1 ? 'A' : '←'})` : `↑ 오르기 (${p1 ? 'D' : '→'})`;
    return `
      <span>${step}/${h.stage.targetSteps}칸</span>
      <span>${p1 ? h.p1Combo : h.p2Combo} 콤보</span>
      ${!p1 && h.stage.descender.enabled ? `<span>🛡️ ${h.p2ShieldHp}/${h.p2MaxShieldHp}</span>` : ''}
      <span>${weapon === 'piercing' ? '관통 화살' : '돌팔매'}</span>
      <span>아이템 ${items.map(it => itemMeta(it).icon).join(' ')}</span>
      <strong>${smoked ? '연막' : `${stunned ? '휘청!' : slowed ? '빙판' : '다음'} ${next}`}</strong>`;
  }

  private readonly fragments = new WeakMap<HTMLElement, string>();

  private patchHud(h: HudSnapshot): void {
    const hud = this.root.querySelector<HTMLElement>('.hud-root');
    if (!hud) return;
    const get = (selector: string) => hud.querySelector<HTMLElement>(selector)!;
    const text = (el: HTMLElement, value: string) => {
      if (el.textContent !== value) el.textContent = value;
    };
    const section = (selector: string, html: string) => {
      const el = get(selector);
      if (this.fragments.get(el) === html) return;
      this.fragments.set(el, html);
      el.innerHTML = html;
    };
    const chasing = hud.dataset.role === 'p1';
    const step = chasing ? h.p1Step : h.p2Step;
    const weapon = chasing ? h.p1Weapon : h.p2Weapon;
    const smoked = chasing ? h.p1Smoked : h.p2Smoked;
    const stunned = chasing ? h.p1Stunned : h.p2Stunned;
    const slowed = chasing ? h.p1Slowed : h.p2Slowed;
    const hint = chasing ? h.nextTurnHintP1 : h.nextTurnHintP2;
    const tut = h.tutorial;
    const shooting = tut?.highlight === 'fire';
    const highlightRoute = !tut || tut.highlight === 'step';
    const correction = tut?.missedStep && highlightRoute && !smoked
      ? hint === 'turn' ? '길이 꺾였어요. 방향 전환을 눌러 보세요.' : '이번 칸은 직진이에요. 오르기를 눌러 보세요.'
      : '';
    const split = h.mode === 'versus_2p';
    if (split) {
      get('.smoke-curtain.left-half').hidden = !h.p1Smoked;
      get('.smoke-curtain.right-half').hidden = !h.p2Smoked;
      section('[data-player="p1"] [data-stats]', this.splitStats(h, 'p1'));
      section('[data-player="p2"] [data-stats]', this.splitStats(h, 'p2'));
    } else {
      get('.smoke-curtain').hidden = !smoked;
      text(get('.altitude .num'), `${step}/${h.stage.targetSteps}`);
      text(get('.combo-pill .num'), String(chasing ? h.p1Combo : h.p2Combo));
    }
    text(get('.clock .num'), h.elapsedSec.toFixed(1) + 's');
    if (!this.isMobile) text(get('.kills .num'), String(h.kills));
    if (!split && h.stage.descender.enabled && !chasing) {
      text(get('.shield-hearts'), `🛡️ ${h.p2ShieldHp}/${h.p2MaxShieldHp}`);
    }
    if (h.onlineInfo) {
      const { opponentName, pingMs } = h.onlineInfo;
      text(get('.network'), `${chasing ? '추격자' : '선두'} vs ${opponentName}${pingMs === null ? '' : ' · ' + pingMs + 'ms'}`);
    }
    section('[data-hud="tutorial"]', tut ? `
      <div class="tutorial-hud-card">
        <div class="tutorial-hud-top">
          <span class="tutorial-step-badge">${chasing ? '추격자 P1' : '선두 P2'} · ${tut.stepIndex + 1}/${tut.totalSteps}</span>
          <span class="tutorial-progress-pill">${escapeHtml(tut.progressText)}</span>
        </div>
        <div class="tutorial-pips">
          ${Array.from({length: tut.totalSteps}, (_, i) => `<div class="tutorial-pip ${i < tut.stepIndex ? 'done' : i === tut.stepIndex ? 'current' : ''}"></div>`).join('')}
        </div>
        <div class="tutorial-hud-title">${escapeHtml(tut.title)}</div>
        ${tut.justCompletedBanner ? `<span class="sr" role="status">${escapeHtml(tut.justCompletedBanner)}</span>` : ''}
        <div class="tutorial-hud-desc"${correction ? ' role="status"' : ''}>${escapeHtml(correction || (this.isMobile && tut.touchInstruction ? tut.touchInstruction : tut.instruction))}</div>
        ${this.isMobile ? '' : `<div class="tutorial-key-row">${escapeHtml(tut.keyHint)}</div>`}
      </div>` : '');
    const boss = h.activeBoss;
    section('[data-hud="boss"]', boss ? `
      <div class="boss-bar-wrap ${boss.charging ? 'charging' : ''}">
        <div class="boss-bar-title">
          <span>${escapeHtml(boss.name)} ${boss.charging ? '⚡ 돌진 주의!' : ''}</span>
          <span>HP ${boss.hp}/${boss.maxHp} ${boss.shield > 0 ? `· 🛡️ ${boss.shield}` : ''}</span>
        </div>
        ${boss.maxShield > 0 ? `<div class="bar-track"><div class="bar-fill-shield" style="width:${100 * boss.shield / boss.maxShield}%"></div></div>` : ''}
        <div class="bar-track"><div class="bar-fill-hp" style="width:${100 * boss.hp / boss.maxHp}%"></div></div>
      </div>` : '');
    section('[data-hud="banner"]', h.bannerText && !tut
      ? `<div class="banner-toast ${h.bannerTone}">${escapeHtml(h.bannerText)}</div>` : '');
    const marker = (type: string, position: number, label: string) => {
      const pct = Math.max(0, Math.min(100, (position + 10) / (h.stage.targetSteps + 10) * 100));
      return `<div class="gauge-marker marker-${type}" style="bottom:${pct}%">${label}</div>`;
    };
    section('.gauge-track', [
      ...h.trapSteps.map(t => marker('trap', t.step, '')),
      ...h.chaserSteps.map(st => marker(h.chaserEnraged ? 'chaser enraged' : 'chaser', st, '▼')),
      ...h.descenderSteps.map(d => d.isBoss ? marker('boss', d.step, '♛') : marker('descender', d.step, '▼')),
      h.p1Alive ? marker('p1', h.p1Step, 'P1') : '', marker('p2', h.p2Step, 'P2'),
    ].join(''));
    const gap = Math.max(0, h.p2Step - h.p1Step);
    const nearestStep = split && h.p1Alive ? Math.min(h.p1Step, h.p2Step) : step;
    const mobGap = Math.max(0, nearestStep - Math.max(-18, ...h.chaserSteps));
    section('.gauge-gap', `${h.p1Alive ? `격차 ${gap}칸` : 'P1 탈락'}<br>적 -${mobGap}칸`);

    if (split) return;

    // 캠페인에서는 보이는 세 계단을 미리 읽는다. 연막·온라인의 방향 제한은 그대로 둔다.
    const route = h.route ?? [hint];
    const routeKeys = route.map((turn, i) => {
      const key = turn === 'turn' ? '↶' : '↑';
      return `<b class="${turn}">${key}${this.isMobile || i > 0 ? '' : turn === 'turn' ? ' A' : ' D'}</b>`;
    }).join('');
    const status = stunned ? '휘청!' : slowed ? '빙판' : '다음';
    section('[data-hud="route"]', smoked || !highlightRoute ? '' : `<span class="${stunned ? 'stunned' : ''}">${status}</span>${routeKeys}`);
    for (const action of ['straight', 'turn']) {
      const btn = get(`[data-step-btn="${action}"]`);
      btn.classList.toggle('hint-glow', !smoked && highlightRoute && hint === action);
      btn.classList.toggle('tutorial-focus', !smoked && hint === action && tut?.highlight === 'step');
    }
    const cooldown = (btn: HTMLElement, ratio: number) => {
      const mask = btn.querySelector<HTMLElement>('.cd-mask')!;
      mask.hidden = ratio <= 0.01;
      if (!mask.hidden) mask.style.transform = `scaleY(${ratio})`;
    };
    const sling = chasing ? h.p1SlingCdRatio : h.p2SlingCdRatio;
    const piercing = chasing ? h.p1PiercingCdRatio : h.p2PiercingCdRatio;
    for (const name of ['sling', 'piercing']) {
      const btn = get(`[data-weapon="${name}"]`);
      btn.classList.toggle('active', weapon === name);
      if (btn.getAttribute('aria-pressed') !== String(weapon === name)) btn.setAttribute('aria-pressed', String(weapon === name));
      btn.classList.toggle('tutorial-focus', name === 'piercing' && tut?.highlight === 'weapon');
      cooldown(btn, name === 'sling' ? sling : piercing);
    }
    const fire = get('[data-action="fire-weapon"]');
    const reloading = (weapon === 'sling' ? sling : piercing) > 0.01;
    fire.classList.toggle('tutorial-focus', shooting && !reloading);
    fire.classList.toggle('reloading', reloading);
    text(fire.querySelector('strong')!, reloading ? '재장전' : '◎ 요격');
    const items = chasing ? h.p1Items : h.p2Items;
    items.forEach((it, i) => {
      const btn = get(`[data-use-slot="${i}"]`);
      const meta = itemMeta(it);
      text(btn.querySelector('.slot-icon')!, meta.icon);
      text(btn.querySelector('.slot-label')!, meta.name);
      btn.classList.toggle('ready', !!it);
      btn.classList.toggle('tutorial-focus', !!it && i === 0 && tut?.highlight === 'item');
      cooldown(btn, !it ? 0 : chasing ? h.p1ItemCdRatio : h.p2ItemCdRatio);
    });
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
    const nextStage = this.stages.find((st) => st.id === s.stageId + 1);
    const isOnline = s.mode === 'online_p2p';
    const split = s.mode === 'versus_2p';
    const canGoNext = !isOnline && nextStage && (split || nextStage.id <= this.save.getData().unlockedStage);
    const headline = split
      ? (s.winner === 'p2' ? '🏆 P2 선두 승리!' : '🏆 P1 추격자 승리!')
      : isOnline ? (s.won ? '🏆 온라인 대전 승리!' : '💥 온라인 대전 패배')
      : (s.won ? '🏆 STAGE CLEAR!' : '💥 추격전 실패');

    return `
      <div class="modal-backdrop">
        <div class="modal-box narrow">
          <div class="result-banner">
            <div class="result-status ${split || s.won ? 'win' : 'lose'}">${headline}</div>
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
            <div class="reward-row"><span>기본 골드</span><span>+${Math.max(0, s.goldEarned - s.distanceBonusGold - s.killBonusGold - s.timeBonusGold)} G</span></div>
            <div class="reward-row"><span>남은 거리 보너스</span><span>+${s.distanceBonusGold} G</span></div>
            <div class="reward-row"><span>몹 요격 보너스</span><span>+${s.killBonusGold} G</span></div>
            <div class="reward-row"><span>클리어 타임 보너스</span><span>+${s.timeBonusGold} G</span></div>
            <div class="reward-row total"><span>총 획득 재화</span><span>🪙 +${s.goldEarned} G · 💎 +${s.stonesEarned} 스톤</span></div>
          </div>

          <div class="modal-actions">
            ${
              isOnline
                ? '<button class="cta-start" data-action="return-menu">공개 로비로 돌아가기</button>'
                : canGoNext
                  ? `<button class="cta-start" data-action="next-stage">▶ 다음 스테이지 (STAGE ${nextStage.id})</button>`
                  : `<button class="cta-start" data-action="retry">🔄 다시 도전하기</button>`
            }
            <button class="glass-btn accent-shop" data-action="open-shop">⚒️ 아이템 강화</button>
            ${isOnline ? '' : '<button class="glass-btn" data-action="return-menu">🏠 스테이지 선택</button>'}
          </div>
        </div>
      </div>
    `;
  }

  private getActiveLocalRole(): PlayerRole {
    return this.lastHud?.onlineInfo?.localRole ?? (this.selectedMode === 'campaign_p1' ? 'p1' : 'p2');
  }

  private installDelegatedEvents(signal?: AbortSignal): void {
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
    }, { signal });

    // 터치는 누르는 순간, 키보드 버튼은 click으로 처리한다.
    this.root.addEventListener('pointerdown', (event) => {
      if (event.button === 0 && this.handleControl(event.target as Element)) event.preventDefault();
    }, { signal });

    // Menus, shop, pause and result dialogs
    this.root.addEventListener('click', (e) => {
      const rawTarget = e.target as HTMLElement | null;
      if (e.detail === 0 && rawTarget && this.handleControl(rawTarget)) return;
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
        const mode = target.dataset.mode;
        if (mode !== 'campaign_p2' && mode !== 'campaign_p1' && mode !== 'online_p2p' && mode !== 'versus_2p') return;
        if (mode === 'versus_2p' && this.isMobile) return;
        this.selectMode(mode);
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
        case 'retry':
          if (this.selectedMode !== 'online_p2p') this.actions.onStartMatch(this.selectedStageId, this.selectedMode);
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
        case 'resume':
          this.actions.onTogglePause();
          break;
        case 'next-stage': {
          if (this.selectedMode === 'online_p2p') break;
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
    }, { signal });
  }

  private handleControl(element: Element): boolean {
    const button = element.closest<HTMLButtonElement>(
      '[data-step-btn], [data-use-slot], [data-action="fire-weapon"], [data-action="switch-weapon"], [data-action="toggle-pause"], [data-action="leave-match"]',
    );
    if (!button) return false;
    const { stepBtn, useSlot, action } = button.dataset;
    const role = this.getActiveLocalRole();
    if (stepBtn === 'straight' || stepBtn === 'turn') this.actions.onStep(role, stepBtn);
    else if (useSlot !== undefined) this.actions.onUseItem(role, Number(useSlot));
    else if (action === 'fire-weapon') this.actions.onAttack(role);
    else if (action === 'switch-weapon') {
      if (button.getAttribute('aria-pressed') !== 'true') this.actions.onSwitchWeapon(role);
    }
    else if (action === 'toggle-pause') this.actions.onTogglePause();
    else if (action === 'leave-match') this.actions.onReturnMenu();
    return true;
  }
}
