// 공사(site) 표시 도우미(v0.13): 3D 진행 링, 거점 상세, 말풍선이 함께 쓴다.

import { BASES, FAC, type ResId } from '../sim/data';
import type { Site } from '../sim/types';
import { num } from '../narrate/brief';

/** 자재를 모은 비율(0~1) */
export function gatherFrac(st: Site): number {
  let need = 0, got = 0;
  for (const [r, v] of Object.entries(st.need)) {
    need += v ?? 0;
    got += Math.min(v ?? 0, st.got[r as ResId] ?? 0);
  }
  return need > 0 ? got / need : 1;
}

/** 공사 진행률: 자재 모으기 단계는 모은 비율의 절반, 건설 단계는 0.5 + 경과 비율의 절반 */
export function siteFrac(st: Site): number {
  if (st.phase === 'build') return 0.5 + 0.5 * (1 - st.monthsLeft / Math.max(1, st.monthsTotal));
  if (st.phase === 'gather') return 0.5 * gatherFrac(st);
  return 0;
}

export function siteLine(st: Site): string {
  const phase = st.phase === 'travel' ? `이동 ${st.travelLeft}개월 남음` : st.phase === 'gather' ? `자재 모으는 중 ${Math.round(gatherFrac(st) * 100)}%` : `짓는 중 · ${Math.ceil(st.monthsLeft)}개월 남음`;
  return `${siteTarget(st)} · ${phase}`;
}

export function siteTarget(st: Site): string {
  if (st.kind === 'newbase') return `새 ${BASES[st.baseKind ?? 'outpost'].name}`;
  if (st.kind === 'space') return `공간 +${num(st.cap)}`;
  if (st.kind === 'relocate') return `${FAC[st.fac ?? '']?.name ?? st.fac} 이전 ${num(st.cap)}`;
  return `${FAC[st.fac ?? '']?.name ?? st.fac} +${num(st.cap)}`;
}

