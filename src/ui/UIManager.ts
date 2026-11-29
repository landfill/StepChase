import {
  GameMode,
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
  private selectedStageId = 1;
  private selectedMode: GameMode = 'campaign_p2';
  private lastHud: HudSnapshot | null = null;
  private lastSummary: MatchSummary | null = null;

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
    this.installDelegatedEvents();
    this.render();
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
    if (this.screen === 'playing' && (!this.shopOpen && (!snapshot.paused || pauseChanged))) {
      this.render();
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

  private render(): void {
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
      html += this.renderShopModal();
    }

    this.root.innerHTML = html;
  }

  private renderMenu(): string {
    const data = this.save.getData();
    const stage = this.getSelectedStage();
    const isVersus = this.selectedMode === 'versus_2p';

    const stageCards = this.stages
      .map((s) => {
        const locked = !isVersus && s.id > data.unlockedStage;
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
                <strong>🚀 선두 도전 (P2 vs AI)</strong>
                <span>정상 등정 · 상단 몹 요격 · 하단 견제</span>
              </button>
              <button class="mode-tab ${this.selectedMode === 'campaign_p1' ? 'active' : ''}" data-mode="campaign_p1">
                <strong>🔥 추격자 도전 (P1 vs AI)</strong>
                <span>하단 몹 회피 · 선두 따라잡기</span>
              </button>
              <button class="mode-tab ${this.selectedMode === 'versus_2p' ? 'active' : ''}" data-mode="versus_2p">
                <strong>⚔️ 로컬 2인 대전 (분할화면)</strong>
                <span>P1 추격자 vs P2 선두 실시간 공방</span>
              </button>
            </div>
            <div class="stage-grid">${stageCards}</div>
          </div>

          <div class="panel-card">
            <div class="briefing-header">
              <span class="phase-badge">${stage.phaseTag}</span>
              <span style="font-size:12px; color:#fde047; font-weight:700;">보상 🪙${stage.rewards.baseGold}+ · 💎${stage.rewards.baseStone}+</span>
            </div>
            <div class="briefing-title">${stage.name}</div>
            <div class="briefing-sub">${stage.subtitle}</div>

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
                <strong>${stage.descender.hasBoss ? '보스 + 웨이브' : stage.descender.enabled ? `HP ${stage.descender.baseHp} · ${stage.descender.waveSize}연속` : '없음'}</strong>
              </div>
            </div>

            <div class="hint-box">💡 ${stage.tutorialHint}</div>
            <div class="controls-legend">${controlsHtml}</div>

            <button class="cta-start" data-action="start-match">
              ▶ STAGE ${stage.id} 출격하기
            </button>
          </div>
        </div>
      </div>
    `;
  }

  private renderHud(h: HudSnapshot): string {
    const is2P = h.mode === 'versus_2p';
    const userRole: PlayerRole = h.mode === 'campaign_p1' ? 'p1' : 'p2';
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

    const bannerHtml = h.bannerText
      ? `<div class="banner-toast ${h.bannerTone}">${h.bannerText}</div>`
      : '';

    const smokeOverlay = is2P
      ? `
        ${h.p1Smoked ? `<div class="smoke-curtain left-half">💨 연막 시야 차단!</div>` : ''}
        ${h.p2Smoked ? `<div class="smoke-curtain right-half">💨 연막 시야 차단!</div>` : ''}
      `
      : userSmoked
        ? `<div class="smoke-curtain">💨 연막탄 피격 — 방향 표시 차단!</div>`
        : '';

    const pauseModal = h.paused
      ? `
        <div class="modal-backdrop">
          <div class="modal-box narrow">
            <div class="modal-header">
              <div class="modal-title">⏸️ 일시정지</div>
            </div>
            <p style="font-size:13.5px; color:#cbd5e1; margin-bottom:14px;">${h.stage.phaseTag} — ${h.stage.name}</p>
            <div class="modal-actions">
              <button class="cta-start" data-action="resume">▶ 계속하기 (ESC)</button>
              <button class="glass-btn" data-action="retry">🔄 스테이지 재시작</button>
              <button class="glass-btn" data-action="return-menu">🏠 메뉴로 나가기</button>
            </div>
          </div>
        </div>
      `
      : '';

    const bottomArea = is2P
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
            <button class="weapon-box ${userWeapon === 'sling' ? 'active' : ''}" data-action="switch-weapon" title="무기 전환 (Q)">
              <span class="slot-key">Q</span>
              <div class="slot-icon">☄️</div>
              <div class="slot-label">돌팔매</div>
              ${slingCd > 0.01 ? `<div class="cd-mask" style="transform:scaleY(${slingCd})"></div>` : ''}
            </button>
            <button class="weapon-box ${userWeapon === 'piercing' ? 'active' : ''}" data-action="switch-weapon" title="무기 전환 (Q)">
              <span class="slot-key">Q</span>
              <div class="slot-icon">⚡</div>
              <div class="slot-label">관통 화살</div>
              ${piercingCd > 0.01 ? `<div class="cd-mask" style="transform:scaleY(${piercingCd})"></div>` : ''}
            </button>
            ${userItems
              .map((it, idx) => {
                const m = itemMeta(it);
                return `
                  <button class="item-slot ${it ? 'ready' : ''}" data-use-slot="${idx}">
                    <span class="slot-key">${idx + 1}</span>
                    <div class="slot-icon">${m.icon}</div>
                    <div class="slot-label">${m.name}</div>
                    ${it && itemCd > 0.01 ? `<div class="cd-mask" style="transform:scaleY(${itemCd})"></div>` : ''}
                  </button>
                `;
              })
              .join('')}
          </div>

          <div class="action-pad">
            <button class="step-btn ${!userSmoked && nextHint === 'turn' ? 'hint-glow' : ''}" data-step-btn="turn">
              <strong>↩ 방향 전환</strong>
              <span>A / ← / Shift</span>
            </button>
            <button class="step-btn ${!userSmoked && nextHint === 'straight' ? 'hint-glow' : ''}" data-step-btn="straight">
              <strong>⬆ 오르기</strong>
              <span>D / → / Space</span>
            </button>
            <button class="step-btn fire-btn" data-action="fire-weapon">
              <strong>🎯 요격</strong>
              <span>F / 클릭</span>
            </button>
          </div>
        </div>
      `;

    return `
      <div class="hud-root">
        ${smokeOverlay}
        <div class="hud-top">
          <div class="hud-pill-group">
            <div class="hud-pill">${h.stage.phaseTag} · ${h.stage.name}</div>
            ${
              !is2P
                ? `
                  <div class="hud-pill">🏔️ 고도 <span class="num">${userStep} / ${h.stage.targetSteps}</span></div>
                  <div class="hud-pill combo-pill">⚡ COMBO <span class="num">${userCombo}</span></div>
                  ${h.stage.descender.enabled && userRole === 'p2' ? `<div class="hud-pill"><span class="shield-hearts">${shields}</span></div>` : ''}
                `
                : `<div class="hud-pill">⚔️ P1 vs P2 분할화면 대전</div>`
            }
            <div class="hud-pill">🎯 요격 <span class="num">${h.kills}</span></div>
            <div class="hud-pill">⏱️ <span class="num">${h.elapsedSec.toFixed(1)}s</span></div>
          </div>

          <div class="hud-pill-group pointer-auto">
            <button class="glass-btn" data-action="toggle-pause">⏸️ 일시정지</button>
          </div>
        </div>

        ${bossHtml}
        ${bannerHtml}

        <div class="chase-gauge ${is2P ? 'centered' : ''}">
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
    const canGoNext = nextStage && (s.mode === 'versus_2p' || nextStage.id <= this.save.getData().unlockedStage);

    const headline =
      s.mode === 'versus_2p'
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
            <div style="font-size:14px; color:#e2e8f0;">${s.reason}</div>
            ${s.newlyUnlockedStage ? `<div style="margin-top:8px; color:#fde047; font-weight:800; font-size:13px;">🔓 STAGE ${s.newlyUnlockedStage} 해금 완료!</div>` : ''}
          </div>

          <div class="briefing-stats">
            <div class="stat-chip">
              <span>클리어 타임</span>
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
            <div class="reward-row"><span>기본/진행 골드</span><span>+${Math.max(0, s.goldEarned - s.distanceBonusGold - s.killBonusGold - s.timeBonusGold)} G</span></div>
            <div class="reward-row"><span>남은 거리 보너스</span><span>+${s.distanceBonusGold} G</span></div>
            <div class="reward-row"><span>몹 요격 보너스</span><span>+${s.killBonusGold} G</span></div>
            <div class="reward-row"><span>클리어 타임 보너스</span><span>+${s.timeBonusGold} G</span></div>
            <div class="reward-row total"><span>총 획득 재화</span><span>🪙 +${s.goldEarned} G · 💎 +${s.stonesEarned} 스톤</span></div>
          </div>

          <div class="modal-actions">
            ${
              canGoNext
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

  private installDelegatedEvents(): void {
    // Immediate zero-latency pointerdown for step & combat buttons so 20Hz HUD updates never drop taps
    this.root.addEventListener('pointerdown', (e) => {
      const target = (e.target as HTMLElement | null)?.closest<HTMLElement>(
        '[data-step-btn], [data-use-slot], [data-action="fire-weapon"], [data-action="switch-weapon"]'
      );
      if (!target) return;
      e.preventDefault();
      const role: PlayerRole = this.selectedMode === 'campaign_p1' ? 'p1' : 'p2';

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

    // Standard delegated clicks for menus, shop, pause, and result dialogs
    this.root.addEventListener('click', (e) => {
      const target = (e.target as HTMLElement | null)?.closest<HTMLElement>(
        '[data-stage-id], [data-mode], [data-upgrade-id], [data-action]'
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
        this.selectedMode = mode;
        this.actions.onSelectMode(mode);
        this.render();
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
        case 'next-stage':
          this.selectedStageId = Math.min(this.stages.length, this.selectedStageId + 1);
          this.actions.onStartMatch(this.selectedStageId, this.selectedMode);
          break;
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
