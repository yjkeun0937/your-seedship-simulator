// 사회 상태 조정값(v0.11.1). 기획: 프로젝트 문서 `claude/개발-현황-v0.12-준비.md` 5장.
// 지표는 0~100, 성향은 −100~+100. 모든 값은 첫 균형안이고 튜닝 대상이다.

export const SOCIAL = {
  // ---- 사기(2-1)
  morale: {
    base: 50,
    rate: 0.07,
    /** 쾌적함(v0.11.2): + 계수 × clamp(쾌적함 ÷ 보정한 사람, 0, 1) */
    comfort: 12,
    short: { food: 40, housing: 20, goods: 15, childcare: 10 },
    /** 생활 수준: 소비재 충족률 − 기대 수준(±0.5로 자름) × 계수. 기대 수준은 매달 1%씩 충족률을 따라간다 */
    living: 20,
    expectRate: 0.01,
    /** 소비재가 넉넉할 때(비축 개월 6~24) 충족률에 더하는 최대 몫 */
    plenty: 0.3,
    harsh: 10,
    crowd: 10,
    overwork: 10,
    leisure: 3,
    /** 최근 24개월 사고·재해 사망 비율 × 계수, 최대 */
    death: 500,
    deathMax: 15,
    outlook: 5,
    crisisPerMonth: 1,
    crisisMax: 15,
    earthLink: 2,
    earthSilent: 5,
  },
  /** 사기 → 사람 몫 생산성(기획자: 사기 0이면 −10%, 100이면 +10%) */
  moraleProd: 0.1,
  // ---- 결속(2-2)
  cohesion: {
    base: 60,
    rate: 0.02,
    size: 10,
    dispersion: 15,
    perSystem: 3,
    polarization: 0.4,
    morale: 0.2,
    home: 5,
    /** 피해를 한 단계 낮출 확률 = (결속 − 50) × 1%, 최대 40% */
    softFrom: 50,
    softPer: 0.01,
    softMax: 0.4,
    /** 위기 때 사기 완충 = clamp(1.3 − 결속 ÷ 100, 0.5, 1.2) */
    bufA: 1.3,
    split: 30,
  },
  // ---- 정당성(2-3)
  legitimacy: {
    // v0.11.3: 평가 비율 4:3:3에서 성과 기억(+3 / −5)의 기대값이 −라 기본값을 58 → 61(기획자 결정 5 (나))
    base: 61,
    // v0.11.4: 1% → 2.5%(시간 상수 약 8년 → 3년). 평가가 쌓이는 역할은 성과 기억이 한다
    rate: 0.025,
    morale: 0.15,
    crisisPerMonth: 0.5,
    crisisMax: 10,
  },
  // ---- 양극화(2-4)
  polarization: {
    base: 10,
    rate: 0.02,
    noise: 0.2,
    lowMorale: 0.5,
    famine: 30,
    gap: 10,
    generation: 10,
    axisChange: 0.1,
    lowCohesion: 0.3,
    consensus: 0.05,
  },
  // ---- 성향(2-5)
  axes: {
    offsetDecay: 0.02,
    noise: 0.4,
    /** 현지 세대가 부모 문화에서 물려받는 몫 */
    inherit: 0.5,
    /** 방침 흔적(예전 0~1 단위)을 오프셋 점수로 바꾸는 배율 */
    traceMul: 200,
    faminePush: 0.4,
    crisisConsensus: 0.2,
    crowdExpand: 0.2,
    peaceRisk: 0.1,
    earthNews: 4,
    clamp: 95,
  },
  /** 지도부 성과 기억(v0.11.4: +3/−5 → +5/−8, 세 번 연속도 같은 비율 +6 → +10, −8 → −13) */
  promise: { good: 5, bad: 8, able: 10, shaky: 13 },
  /** 착공한 개척지가 취소될 때 '약속 불이행'의 크기(보통의 25%, v0.11.3) */
  brokenShare: 0.25,
  /** 한 지표에 걸린 사회 기억 합의 상한 */
  memoryCap: 25,
  /** 같은 결말 카드가 다시 나오기까지(개월) */
  cardCooldown: 120,
  /** 결말 카드(평범한 수습 제외) 사이의 최소 간격(개월) */
  cardGap: 36,
  /** 연속형 기억의 단계가 오르는 간격(개월) */
  streakWindow: 24,
  /** 연속 기억에 세는 재해: 깨어 있는 사람 중 이 비율 이상이 사는 거점(또는 사망) */
  streakShare: 0.05,
};
