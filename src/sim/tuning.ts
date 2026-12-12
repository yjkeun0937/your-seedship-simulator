// 자동 운영자 조정값(10-4의 4번 오프라인 튜닝 대상). 튜닝 도구(tools/tune.ts)가 이 객체를 바꿔 가며 돌린다.
// 값을 바꾸면 결과가 달라지므로, 기본값을 바꿀 때는 README와 구현 기록에 남긴다.

export interface OpParams {
  /** v0.14: 이 개월 수까지(그리고 동면자가 남아 있는 동안)는 노는 드론을 해체하지 않는다 */
  droneKeepMonths: number;
  /** 여유분 = marginBase − marginRisk × 모험 성향(0~1) */
  marginBase: number;
  marginRisk: number;
  /** 한 번에 늘리는 시설 수 상한 = max(growMin, 그 시설 전체 용량 × growPerSite) */
  growPerSite: number;
  growMin: number;
  /**
   * 공간 확장: 거점 공간이 spaceTrigger 이상 차면 넓힌다. 한 번에 max(spaceMin, 공간 × 비율, 필요 × 1.2), 최대 spaceMax.
   * 비율은 작은 거점일수록 크다: spaceFracSmall × √(spaceRef ÷ 공간)을 spaceFrac~spaceFracSmall로 자른다.
   * (작은 거점은 15%씩 넓히면 시설 한두 개 자리라 성장이 막히고, 큰 거점은 한 번에 크게 넓히면 공사가 멈춘다)
   */
  spaceTrigger: number;
  spaceFrac: number;
  spaceFracSmall: number;
  spaceRef: number;
  spaceMin: number;
  spaceMax: number;
  /** 운영 비용 환산: 에너지 1의 가치 */
  energyValue: number;
  /** 기계 유지비에 쓸 수 있는 칩 생산 비율 */
  machineChipShare: number;
  /** 한 거점이 핵심 산출(식량·합금·칩)의 이 비율을 넘게 맡으면 점수를 concentrationPenalty배 */
  concentrationLimit: number;
  concentrationPenalty: number;
  /** 운영 인력 검토: 새 시설의 운영 관리력이 남는 관리력 × laborSlack을 넘으면 그만큼만 짓는다 */
  laborSlack: number;
  /** 새 거점 검토: 거점이 이미 둘 이상이고, 새 거점까지 셌을 때 거점당 깨어 있는 인구가 이 값 아래면 미룬다(꾸러미 거점·긴급도 3은 예외) */
  popPerNewBase: number;
  /** 새 거점 검토: 추진제 수송 부족률이 이 값을 넘으면 새 거점을 미룬다(추진제를 만들기 위한 거점은 예외) */
  transportShortMax: number;
  /** 공간 한계로 농장을 더 못 지을 때 출산을 줄이는 반응(1 켬, 0 끔) */
  foodBirthResponse: number;
  /** 수용 한계(11-8): 최대 인구의 capStart부터 출생 목표 = 최근 사망 × (1 + capGain × (capTarget − 비율)), 사망의 capMin~2배 */
  capStart: number;
  capTarget: number;
  capGain: number;
  capMin: number;
  /** 수용 한계를 효율이 오른 만큼 키울지(1) 시작 값으로 고정할지(0). capMode 'final'에서는 쓰지 않는다 */
  capacityDynamic: number;
  /**
   * 수용 한계 어림 방식: 'final' = 400년 완주한 판의 마지막 식량 시설 공간 비율(capFoodShare)과
   * 그 시대의 400년 효율(시대 e × capFoodEffMul)을 그 항성계의 모든 천체 공간에 적용한다(2026-12-05 기획자 결정).
   * 'start' = 시작 시설 기준(첫 구현)
   */
  capMode: 'final' | 'start';
  /** 인공자궁 장치 목표 배율(v0.15, 모든 연도 같은 규칙) */
  wombTargetMul: number;
  /**
   * AI 용량 개편(v0.16.4, 기획자 결정 안 A): 안드로이드 감독 용량 비용(c): 안드로이드 1대를 일에 투입하는 데 드는 AI 용량. 일하는 안드로이드 수 ≤ (그 천체계 AI 용량) ÷ 이 값.
   * 넘는 안드로이드는 놀고(유지비 20%) 일하지 않는다. 시험 후보 2·5·10.
   */
  aiPerAndroid: number;
  /** 운영자가 안드로이드 투입 한도를 늘리려 연산 센터를 지을지(1) 말지(0). 시험용 손잡이 */
  aiComputeNeed: number;
  /** 안 B(v0.16.5) 드론 감독 용량 비용(s): 드론 감독자 1자리를 AI가 맡는 데 드는 AI 용량. 1이면 2050 일부 판에서 안드로이드가 묶여 자원 연쇄가 붕괴해 3으로 정했다 */
  aiPerSup: number;
  /** 안드로이드 1기의 월 칩 유지비(가동 시, 보관 20%) */
  androidChip: number;
  /** 안 B 변형: 1이면 AI 용량을 안드로이드 투입에 먼저 예약하고 남는 몫으로 드론을 감독한다(0이면 감독이 먼저) */
  aiAndroidFirst: number;
  /** 안 B: AI가 드론을 감독할지(1) 말지(0). AI가 사람보다 먼저 맡는다 */
  aiSupervise: number;
  /** AI 용량이 2차 일손으로 직접 일할지(1) 말지(0). v0.16.4에서 0 — 시험용 손잡이 */
  aiWork: number;
  /** 대사업 일손의 직무 등급(1: 드론 먼저, 2: AI·안드로이드·사람) — 시험용 */
  projJob: number;
  /** 씨앗선 건조(1~4단계) 자재·기간 추가 배율. v0.15.2 기획자 결정: 모든 대사업 ×3에 씨앗선 건조만 ×6(= 3 × 2) */
  seedCostMul: number;
  /** 모든 대사업(모든 단계·스웜 구획) 자재·기간 배율. v0.15.2 기획자 결정 ×3 */
  projCostMul: number;
  /** 파손 복구 비용(건설비 비율, v0.15.3 0.3 → v0.15.4 기획자 결정 0.7) */
  repairCost: number;
  capFoodShare: number;
  capFoodEffMul: number;
  /** 위기로 보는 식량 부족률 */
  crisisFood: number;
  /** 쾌적 시설 목표: 보정한 사람 대비 쾌적함(v0.11.2) */
  comfortTarget: number;
}

// v0.11 마지막 튜닝(2026-12-06, 이야기 엔진 켬·성향 확률 선택자, 24회): 검증 13판 목표값 1.254 → 0.886으로 채택(기획자 결정).
// 바뀐 값: marginRisk, growPerSite, spaceTrigger, spaceFrac, spaceFracSmall, machineChipShare, concentrationLimit,
// concentrationPenalty, laborSlack, popPerNewBase. 판 결과가 작은 차이에 크게 흔들려 검증한 값을 반올림하지 않고 그대로 둔다
export const OP_DEFAULT: OpParams = {
  marginBase: 0.4,
  marginRisk: 0.4,
  growPerSite: 0.08,
  growMin: 2,
  spaceTrigger: 0.7974668554130103,
  spaceFrac: 0.05,
  spaceFracSmall: 0.6401200984297017,
  spaceRef: 2000,
  spaceMin: 300,
  spaceMax: 20000,
  energyValue: 0.2,
  machineChipShare: 0.5891840699098353,
  concentrationLimit: 0.6334230623050265,
  concentrationPenalty: 0.8770593613224593,
  laborSlack: 2.3491003201815728,
  crisisFood: 0.02,
  comfortTarget: 0.9,
  foodBirthResponse: 1,
  capStart: 0.7,
  capTarget: 0.9,
  capGain: 3,
  capMin: 0.3,
  capacityDynamic: 0,
  capMode: 'final',
  wombTargetMul: 1,
  aiPerAndroid: 1,
  aiWork: 0,
  aiPerSup: 0.1,
  aiSupervise: 1,
  aiAndroidFirst: 0,
  androidChip: 1.5,
  aiComputeNeed: 1,
  projJob: 1,
  seedCostMul: 2,
  projCostMul: 3,
  repairCost: 0.7,
  // 케이론 2050·2070·2090 각 2판(수용 한계 없이 400년)의 마지막 상태: 식량 시설 공간 비율 평균 0.489,
  // 식량 시설 효율은 세 시대 모두 상한(시대 e × 1.6)이었다(1.6 / 1.92 / 2.4)
  capFoodShare: 0.489,
  capFoodEffMul: 1.6,
  popPerNewBase: 25.451422913986697,
  transportShortMax: 0.1,
  droneKeepMonths: 240,
};

/** 지금 쓰는 조정값(튜닝 도구가 setOp로 바꾼다) */
export const OP: OpParams = { ...OP_DEFAULT };

/** 거점 공간에 따른 한 번 확장 비율 */
export function spaceFracOf(space: number): number {
  return Math.min(OP.spaceFracSmall, Math.max(OP.spaceFrac, OP.spaceFracSmall * Math.sqrt(OP.spaceRef / Math.max(1, space))));
}

export function setOp(p: Partial<OpParams>): void {
  Object.assign(OP, OP_DEFAULT, p);
}
