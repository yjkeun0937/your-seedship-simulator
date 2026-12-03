// 실패한 판정의 효과(0.3, 퇴보 메커니즘)
//
// 0.2.4까지 실패의 효과는 AI 문장에만 있었다. 같은 구간에 실패한 판정이 하나라도 있으면 산업 성장 기준을 면제했는데,
// 판정 실패가 롤의 약 30%라 면제가 자주 열렸고, 산업과 무관한 실패에도 면제되었다
// (0.2.4 Gemini 판: 성장 경고 8건이 모두 '실패한 판정이 있어 그대로 둔다', 41년 전력이 정상 판의 1/140).
//
// 이제 실패한 판정에 effect(대상, 크기)를 적고, 코드가 크기별 손실 범위를 수치에 적용한다.
//   - 산업·전력: 기대 성장 대비 손실. 끝 값이 [가장 느린 기대 × (1 − 최대 손실), 가장 빠른 기대 × (1 − 최소 손실)] 안에 오게 한다.
//   - 거점: 그 거점의 설비·전력에 같은 범위. 전체 성장 하한은 그 거점의 몫만큼 내려간다.
//   - 인구: 사고·질병 사망이 깨어 있는 인구의 크기별 비율 이상이어야 한다.
//   - 식량: 이번 구간 수확의 크기별 비율을 잃는다(코드가 비축 계산에 넣는다).
// 산업 성장 기준의 면제는 대상이 산업·전력·거점인 실패에만 준다. 효과가 없는 실패는 성장을 늦추지 못한다.

import type { Effect, EffectSize, EffectTarget } from '../core/types';
import type { Category } from './dice';
import { CATEGORIES } from './dice';

export const EFFECT_TARGETS: EffectTarget[] = ['산업', '전력', '인구', '식량', '거점'];
export const EFFECT_SIZES: EffectSize[] = ['경미', '중대', '치명'];

/** 산업·전력·거점·식량의 손실 비율 범위 */
export const LOSS: Record<EffectSize, [number, number]> = { 경미: [0.05, 0.2], 중대: [0.2, 0.5], 치명: [0.5, 0.9] };
/** 인구: 이번 구간 사고·질병 사망이 깨어 있는 인구에서 차지하는 비율 범위 */
export const POP_LOSS: Record<EffectSize, [number, number]> = { 경미: [0.005, 0.02], 중대: [0.02, 0.1], 치명: [0.1, 0.4] };

const RANK: Record<EffectSize, number> = { 경미: 1, 중대: 2, 치명: 3 };

/** 같은 대상의 효과가 여럿이면 가장 큰 것 */
export function biggest(effects: Effect[], target: EffectTarget): EffectSize | null {
  let best: EffectSize | null = null;
  for (const e of effects) if (e.target === target && (!best || RANK[e.size] > RANK[best])) best = e.size;
  return best;
}

/** 식량 효과: 잃는 수확 비율(범위의 가운데) */
export function foodLossFrac(effects: Effect[]): number {
  const s = biggest(effects, '식량');
  return s ? (LOSS[s][0] + LOSS[s][1]) / 2 : 0;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));

/** effect 객체를 읽는다. 대상·크기가 알려진 값이 아니면 null */
export function readEffect(v: unknown): Effect | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  let target = str(o.target).trim() as EffectTarget;
  const size = str(o.size).trim() as EffectSize;
  // 흔한 다른 말
  const alias: Record<string, EffectTarget> = { 설비: '산업', 공장: '산업', 에너지: '전력', 발전: '전력', 사람: '인구', 농업: '식량', 식량생산: '식량', 시설: '거점' };
  if (!EFFECT_TARGETS.includes(target) && alias[target]) target = alias[target];
  if (!EFFECT_TARGETS.includes(target) || !EFFECT_SIZES.includes(size)) return null;
  const e: Effect = { target, size };
  const site = str(o.site).trim();
  if (site) e.site = site;
  return e;
}

/** 손실을 말하는 낱말(0.2.4) */
export const LOSS_WORDS = /손실|파괴|붕괴|소실|상실|잃|유실|피해|폭발|전소|마비|궤멸|무너|침몰|추락|폐쇄|가동 중단|잿더미|고장|멈췄|멈추/;
const POWER_WORDS = /발전|전력|원자로|송전|집광|태양광|변전/;
const INDUSTRY_WORDS = /설비|공장|산업|플랜트|프린터|정련|제련|조립|생산 라인|복제/;
const FOOD_WORDS = /식량|작물|농장|수경|수확|양식|곡물|배급|굶|기근|병충해|마름병/;
const DEATH_WORDS = /사망|숨졌|숨진|목숨|희생|죽었|죽음|사상자/;

/**
 * effect가 없는 실패 판정의 효과를 문장으로 짐작한다(약한 모델이 effect를 빠뜨리는 경우).
 * 손실을 말하는 문장만 짐작하며, 크기는 '경미'로 둔다.
 */
export function guessEffect(title: string, text: string): Effect | null {
  const t = `${title} ${text}`;
  const loss = LOSS_WORDS.test(t);
  if (FOOD_WORDS.test(t) && (loss || /흉작|병충해|마름병|기근|굶/.test(t))) return { target: '식량', size: '경미' };
  if (DEATH_WORDS.test(t)) return { target: '인구', size: '경미' };
  if (!loss) return null;
  if (POWER_WORDS.test(t)) return { target: '전력', size: '경미' };
  if (INDUSTRY_WORDS.test(t)) return { target: '산업', size: '경미' };
  return null;
}

export interface RawEffect {
  /** 사건 줄 순번(AI 출력의 event 줄 가운데) */
  index: number;
  effect: Effect;
  /** 사건 제목(로그용) */
  title: string;
  guessed: boolean;
}

/**
 * AI 출력의 사건 줄들에서 '실제로 실패한' 판정의 효과를 모은다.
 * 성패는 AI가 적은 result가 아니라 코드가 아는 주사위 값과 기준으로 정한다.
 */
export function collectEffects(events: Record<string, unknown>[], dice: number[], th: Record<Category, number>): RawEffect[] {
  const out: RawEffect[] = [];
  for (const [index, o] of events.entries()) {
    const r = o.roll as Record<string, unknown> | null | undefined;
    if (!r || typeof r !== 'object') continue;
    const cat = str(r.category) as Category;
    if (!CATEGORIES.includes(cat)) continue;
    const m = /^R(\d+)$/.exec(str(r.die));
    let die = m ? Number(m[1]) : NaN;
    if (!(die >= 1 && die <= dice.length)) {
      const v = Number(r.value);
      const idx = dice.findIndex((d) => Math.abs(d - v) < 0.006);
      die = idx >= 0 ? idx + 1 : 1;
    }
    const failed = !(dice[die - 1] < th[cat]);
    if (!failed) continue;
    const e = readEffect(r.effect);
    if (e) out.push({ index, effect: e, title: str(o.title), guessed: false });
    else if (!/탄생|사망|추세/.test(str(o.kind))) {
      // 0.3.1: 탄생·사망·추세 사건의 '노화 사망' 같은 낱말로 인구 손실을 짐작하지 않는다(로그: '인구 성장 및 성년식 개최')
      const g = guessEffect(str(o.title), str(o.text));
      if (g) out.push({ index, effect: g, title: str(o.title), guessed: true });
    }
  }
  return out;
}

/** 구간 지시·고정 지침에 넣는 손실 범위 문장 */
export function effectRuleText(): string {
  const pct = ([a, b]: [number, number]) => `${Math.round(a * 100)}~${Math.round(b * 100)}%`;
  const pop = ([a, b]: [number, number]) => `${(a * 100).toFixed(1).replace('.0', '')}~${Math.round(b * 100)}%`;
  return `경미 ${pct(LOSS.경미)}, 중대 ${pct(LOSS.중대)}, 치명 ${pct(LOSS.치명)}(산업·전력·거점은 기대 성장 대비, 식량은 이번 구간 수확 대비). 인구는 깨어 있는 사람의 경미 ${pop(POP_LOSS.경미)}, 중대 ${pop(POP_LOSS.중대)}, 치명 ${pop(POP_LOSS.치명)}가 숨진다`;
}
