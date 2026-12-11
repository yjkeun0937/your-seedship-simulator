// ① 의제 생성(3장): 상태 압력 × 시급 × 대기 회복 + 작은 무작위. 최고가 0.15 미만이면 평시 의제.

import { SOCIAL } from '../socialTuning';
import { comfortOf } from '../social';
import { chipPressure, popSplit, spaceFree } from '../model';
import { rng } from '../rng';
import { settleTargets } from './directive';
import { megaPressure, megaSpeedPressure } from './policies';
import { probeCandidates, probeWaiting } from '../projects';

/** 공간 포화 의제에서 '사람이 사는 거점'으로 세는 인구 몫(v0.12.1) */
export const SPACE_POP_SHARE = 0.05;
import type { SimState, Trace } from '../types';

export interface AgendaDef {
  id: string;
  label: string;
  question: string;
  /** 같은 주제를 다시 묻기까지 개월(대기 회복 C가 0 → 1) */
  wait: number;
  options: string[];
  /** 상황에 따라 선택안 순서(추천)를 바꾼다(v0.15) */
  order?: (s: SimState) => string[] | undefined;
  /** 압력 P(0~1), 시급 U(1·1.5·2), 근거 */
  pressure: (s: SimState) => { P: number; U: number; why: string };
}

const months = (s: SimState, r: 'food' | 'goods' | 'parts' | 'chip') => s.stock[r] / Math.max(1, s.lastFlow[r].use);
const clamp = (v: number) => Math.max(0, Math.min(1, v));

export const AGENDAS: AgendaDef[] = [
  {
    id: 'food', label: '식량 부족 예상', question: '식량이 모자랄 것 같다. 어떻게 할까?', wait: 36, options: ['food', 'ration', 'newbase'],
    pressure: (s) => {
      const m = months(s, 'food');
      const deficit = s.lastFlow.food.prod < s.lastFlow.food.use;
      const P = deficit ? clamp(1 - m / 24) : s.shortage.food > 0 ? 1 : 0;
      return { P, U: m < 12 ? 2 : 1.5, why: `식량 비축 ${m.toFixed(1)}개월, 생산 ${deficit ? '<' : '≥'} 소비` };
    },
  },
  {
    id: 'parts', label: '부품 압박', question: '부품·첨단 부품이 빠듯하다. 무엇을 먼저 할까?', wait: 36, options: ['parts', 'explore', 'explore!'],
    pressure: (s) => {
      const cp = chipPressure(s);
      const m = Math.min(s.stock.parts / Math.max(1, cp.partsLoad), s.stock.chip / Math.max(1, cp.load));
      const P = cp.tight ? clamp(0.5 + (6 - Math.min(6, m)) / 12) : clamp((12 - m) / 24);
      return { P, U: cp.tight ? 2 : 1, why: `${cp.partsTight ? '부품' : cp.chipTight ? '첨단 부품' : '부품'} 비축 ${m.toFixed(1)}개월분${cp.tight ? '(압박)' : ''}` };
    },
  },
  {
    id: 'energy', label: '전력 부족', question: '전력이 빠듯하다. 어떻게 할까?', wait: 36, options: ['energy', 'safety'],
    pressure: (s) => {
      const mar = (s.energy.prod - s.energy.use) / Math.max(1, s.energy.use);
      const P = s.op.energyCut > 0 ? 1 : clamp((0.05 - mar) / 0.1);
      return { P, U: s.op.energyCut > 0 ? 2 : 1, why: `전력 여유 ${(mar * 100).toFixed(0)}%${s.op.energyCut > 0 ? ', 정전' : ''}` };
    },
  },
  {
    id: 'crisis', label: '위기 지속', question: '위기가 길어지고 있다. 어떻게 버틸까?', wait: 24, options: ['cleanup!', 'safety', 'ration'],
    pressure: (s) => ({ P: s.op.crisisMonths >= 3 ? clamp(s.op.crisisMonths / 12) : 0, U: 2, why: `위기 ${s.op.crisisMonths}개월째` }),
  },
  {
    id: 'space', label: '공간 포화', question: '거점에 자리가 모자라다. 어디로 넓힐까?', wait: 48, options: ['newbase', 'settle!', 'births-'],
    pressure: (s) => {
      // v0.12.1: 넓힐 곳(새 거점·지정 개척)이 하나도 없으면 묻지 않는다. 질문이 '어디로 넓힐까?'라서다
      if (!(settleTargets(s).length || s.bases.length < 6)) return { P: 0, U: 1, why: '새 거점을 세울 천체가 없다' };
      // v0.12.1: 사람이 꽤 사는 거점(깨어 있는 인구의 5% 이상)만 센다. 넓힐 수 없는 작은 전초 기지가
      // 늘 '가득 찬 거점'으로 세어져 의제의 3분의 1을 차지하던 문제(v0.12 테스트 플레이)
      const awake = Math.max(1, popSplit(s).awake);
      const full = s.bases.filter((b) => b.kind !== 'ship' && b.kind !== 'swarm' && b.space > 0 && b.residents >= SPACE_POP_SHARE * awake && spaceFree(s, b) / b.space < 0.1).length;
      const P = (s.op.foodNoRoom ?? 0) > 0 ? 1 : clamp(full / 2);
      return { P, U: (s.op.foodNoRoom ?? 0) > 0 ? 2 : 1, why: `${(s.op.foodNoRoom ?? 0) > 0 ? '농장 지을 자리 없음, ' : ''}사람이 사는 거점 중 가득 찬 곳 ${full}곳` };
    },
  },
  {
    id: 'capacity', label: '수용 한계 근접', question: '이 항성계가 먹여 살릴 수 있는 인구에 가까워지고 있다.', wait: 60, options: ['births-', 'research'],
    pressure: (s) => {
      const f = s.op.capF ?? 1;
      return { P: f < 1 ? clamp((1 - f) * 2 + 0.3) : 0, U: 1, why: `출산 조절 배율 ${f.toFixed(2)}` };
    },
  },
  {
    id: 'leap', label: '도약 대기', question: '자원은 되는데 연구가 모자라 기술 도약을 못 하고 있다.', wait: 48, options: ['research', 'leap!'],
    pressure: (s) => ({ P: s.op.leapWait ? 0.7 : 0, U: 1, why: s.op.leapWait ? '자원 조건 충족, 연구 부족' : '' }),
  },
  {
    id: 'children', label: '아동 급증·보육 부족', question: '아이들이 빠르게 늘고 보육이 모자라다.', wait: 60, options: ['births-', 'life'],
    pressure: (s) => {
      const sp = popSplit(s);
      const ratio = sp.children / Math.max(1, sp.adults);
      return { P: clamp(s.shortage.childcare * 5 + Math.max(0, ratio - 1) * 2), U: s.shortage.childcare > 0.05 ? 1.5 : 1, why: `${s.shortage.childcare >= 0.005 ? `보육 부족 ${(s.shortage.childcare * 100).toFixed(0)}%, ` : ''}아동/성인 ${ratio.toFixed(2)}` };
    },
  },
  {
    id: 'explore', label: '탐사 대상', question: '아직 모르는 천체가 남아 있다. 어디까지 나갈까?', wait: 36, options: ['explore', 'explore!', 'settle!'],
    pressure: (s) => {
      const left = Object.values(s.world.bodies).filter((b) => !s.explored[b.id]).length;
      const disc = s.events.some((e) => e.kind === 'discovery' && e.m > s.m - 24);
      // v0.14.1: 도착 후 3년은 묻지 않고(먼저 자리를 잡는다), 압력 상한 0.3(초반 의제를 탐사가 차지하던 문제)
      if (s.m < 36) return { P: 0, U: 1, why: `미탐사 천체 ${left}곳(도착 후 3년은 정착 먼저)` };
      return { P: Math.min(0.3, clamp(left / 10) * 0.3 + (disc ? 0.15 : 0)), U: 1, why: `미탐사 천체 ${left}곳${disc ? ', 최근 발견' : ''}` };
    },
  },
  {
    id: 'social', label: '사회 불안', question: '의사결정에 대한 불만이 쌓이고 있다.', wait: 48, options: ['consensus', 'life'],
    pressure: (s) => {
      const so = s.society;
      const P = clamp(Math.max((50 - so.legitimacy) / 25, (so.polarization - 35) / 25, (50 - so.morale) / 33, (SOCIAL.cohesion.split - so.cohesion) / SOCIAL.cohesion.split));
      const split = so.cohesion < SOCIAL.cohesion.split ? `, 결속 ${so.cohesion.toFixed(0)}(분열·자치 요구)` : '';
      return { P, U: 1.5, why: `정당성 ${so.legitimacy.toFixed(0)}, 양극화 ${so.polarization.toFixed(0)}, 사기 ${so.morale.toFixed(0)}${split}` };
    },
  },
  {
    // v0.11.3: 쾌적함이 모자라다
    id: 'comfort', label: '여가 부족', question: '일하고 먹고 자는 것 말고는 할 것이 없다는 불만이 나온다.', wait: 48, options: ['leisure', 'life'],
    pressure: (s) => {
      const r = comfortOf(s).ratio;
      const P = r < 0.7 ? clamp((0.9 - r) / 0.4) : s.society.morale < 50 && r < 0.9 ? clamp((0.9 - r) / 0.4 + 0.2) : 0;
      return { P, U: 1, why: `쾌적함 ${Math.round(r * 100)}%, 사기 ${s.society.morale.toFixed(0)}` };
    },
  },
  {
    // v0.14.1(기획자 결정): 비상 근무가 이어지는데 평시 의제('큰 걱정은 없다')가 나오던 문제
    id: 'labor', label: '인력 부족', question: '일손이 모자라 교대가 길어지고 있다. 어떻게 할까?', wait: 60,
    options: ['dronefab!', 'drones+', 'androidfab!', 'androids+', 'births-', 'ration', 'cleanup!'],
    pressure: (s) => {
      const lv = s.overwork?.level ?? 0;
      if (!lv) return { P: 0, U: 1, why: '평시 근무' };
      const since = s.m - (s.overwork?.ep?.startM ?? s.m);
      // 2050은 비상 근무가 거의 늘 켜져 있어(판의 70~96%) 압력을 낮게 두고 60개월에 한 번꼴로 묻는다
      return { P: clamp(0.2 * lv + Math.min(0.2, since / 120)), U: lv >= 3 ? 1.5 : 1, why: `비상 근무 ${lv}단계(하루 ${[6, 8, 10, 12][lv]}시간), ${Math.floor(since / 12)}년째` };
    },
  },
  // v0.15 대사업(5장)
  {
    id: 'mega', label: '다음 세대의 목표', question: '살림은 넉넉해졌다. 이 세대가 남길 일은 무엇인가?', wait: 60,
    options: ['shipyard!', 'launcher!', 'telescope!', 'probe!', 'swarm!', 'habitat!', 'seedship!', 'elevator!', 'telescope+!', 'life'],
    pressure: (s) => megaPressure(s),
  },
  {
    id: 'megaSpeed', label: '대사업 속도', question: '대사업을 어떤 속도로 이어 갈까?', wait: 48, options: ['megaFull!', 'megaNormal!', 'megaSlow!', 'megaPause!'],
    // 사업 때문에 막히거나 사기가 낮으면 늦추는 쪽을 앞에(추천) 둔다
    order: (s) => ((s.proj?.crowdM ?? 0) >= 12 || s.society.morale < 50 || (s.overwork?.level ?? 0) > 0 ? ['megaSlow!', 'megaPause!', 'megaNormal!', 'megaFull!'] : undefined),
    pressure: (s) => megaSpeedPressure(s),
  },
  {
    id: 'probe', label: '탐사선 목표', question: '탐사선이 준비됐다. 어느 별로 보낼까?', wait: 0, options: ['probeT1!', 'probeT2!', 'probeT3!'],
    pressure: (s) => (probeWaiting(s) ? { P: 1, U: 2, why: `후보 ${Math.min(3, probeCandidates(s).length)}곳` } : { P: 0, U: 1, why: '' }),
  },
  {
    id: 'earth', label: '지구 침묵', question: '지구와의 연락이 끊겼다.', wait: 120, options: ['life', 'consensus'],
    pressure: (s) => ({ P: s.earth.silentUntil > s.m ? 0.6 : 0, U: 1, why: '지구 링크 두절' }),
  },
];

/** 평시 의제의 질문(v0.14.1): 비상 근무 중이면 '큰 걱정은 없다'라고 하지 않는다 */
export function peaceQuestion(s: SimState): string {
  const lv = s.overwork?.level ?? 0;
  return lv ? `급한 불은 없지만 교대가 길다(비상 근무 ${lv}단계). 앞으로 무엇에 힘을 쓸까?` : PEACE.question;
}

export const PEACE: AgendaDef = {
  id: 'peace', label: '평시: 발전 방향', question: '큰 걱정은 없다. 앞으로 무엇에 힘을 쓸까?', wait: 0, options: ['explore', 'research', 'life', 'leisure', 'newbase', 'births+', 'energy'],
  pressure: () => ({ P: 0, U: 1, why: '급한 압력 없음' }),
};

/** 의제 고르기. 같은 시드·구간이면 같은 결과 */
export function pickAgenda(s: SimState, seg: number): { def: AgendaDef; score: number; trace: Trace } {
  const r = rng(s.seed, '의제', seg);
  const asked = s.story?.asked ?? {};
  const prevTopic = s.story?.segments[s.story.segments.length - 1]?.agenda?.topic;
  const rows = AGENDAS.map((a) => {
    const p = a.pressure(s);
    const since = asked[a.id] === undefined ? Infinity : s.m - asked[a.id];
    const C = Math.max(0, Math.min(1, since / a.wait));
    // 바로 앞 구간에 물은 주제는 0.3배(같은 의제 반복 줄이기, 0.3.3 문제)
    const score = p.P * p.U * C * (a.id === prevTopic ? 0.3 : 1) + r() * 0.05;
    return { a, p, C, score };
  }).sort((x, y) => y.score - x.score);
  const top = rows[0];
  const trace: Trace = {
    factors: rows.slice(0, 3).map((x) => ({ name: x.a.label, value: `${x.score.toFixed(2)} = P ${x.p.P.toFixed(2)} × U ${x.p.U} × C ${x.C.toFixed(2)}${x.p.why ? ` (${x.p.why})` : ''}` })),
    final: top.score,
  };
  if (!top || top.score < 0.15) return { def: PEACE, score: top?.score ?? 0, trace };
  return { def: top.a, score: top.score, trace };
}
