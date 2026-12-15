import type { MatchSummary, OnlineRoleReward, PlayerRole, StageRewards } from '../types/game';

/**
 * 온라인 대전 보상. 방장이 두 역할의 보상을 모두 계산해 결과 메시지에 담는다.
 * 원본 StepChase와 scene-stage가 같은 로비를 쓰므로 두 저장소에서 같은 내용을 유지한다.
 */
export function onlineMatchRewards(
  rewards: StageRewards,
  winner: PlayerRole,
  kills: number
): Record<PlayerRole, OnlineRoleReward> {
  const killBonusGold = kills * rewards.perKillGold;
  const forRole = (role: PlayerRole): OnlineRoleReward => {
    const won = role === winner;
    return {
      goldEarned: Math.round(rewards.baseGold * (won ? 1.15 : 0.45)) + killBonusGold,
      stonesEarned: won ? Math.max(2, rewards.baseStone) : 1,
      killBonusGold,
    };
  };
  return { p1: forRole('p1'), p2: forRole('p2') };
}

/**
 * 참가자가 방장의 결과 메시지에서 자기 역할의 보상을 고른다.
 * 역할별 보상이 없는 이전 버전 방장의 메시지는 받은 값을 그대로 둔다.
 */
export function localizeRemoteSummary(summary: MatchSummary, localRole: PlayerRole): MatchSummary {
  const own = summary.rewardsByRole?.[localRole];
  return {
    ...summary,
    won: summary.winner === localRole,
    mode: 'online_p2p',
    ...(own
      ? { goldEarned: own.goldEarned, stonesEarned: own.stonesEarned, killBonusGold: own.killBonusGold }
      : {}),
  };
}
