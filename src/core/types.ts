// 플레이 기록 형식 (v3, 0.1.2)
// 한 판은 '구간'의 연속이다. 구간마다 사건 목록, 구간 끝 상태, 선택지가 있다.
// 시간은 모두 '도착 후 경과 일수'(지구일)로 저장하고, 화면에서 AD와 개척력으로 바꾼다.
// 0.2: AI가 만든 구간을 위해 선택 항목을 더했다(environment, facts, anchors, ledger, ai, dice, 선택안의 p).
//      모두 선택 항목이라 형식 번호는 3 그대로다.

export type EventKind =
  | '사건'
  | '결정'
  | '추세'
  | '탄생·사망'
  | '지구 소식'
  | '개입'
  | '이정표';

export type BodyKind = '항성' | '행성' | '위성' | '소행성대' | '가스 행성' | '얼음 행성';

export interface Body {
  id: string;
  name: string;
  kind: BodyKind;
  /** 궤도 장반경(AU). 위성은 모천체 값을 따른다. */
  orbitAU?: number;
  /** 소행성대는 [안쪽, 바깥쪽] */
  orbitRangeAU?: [number, number];
  parent?: string;
  /** 거주 가능성이 있는 천체 */
  habitable?: boolean;
  /** 화면에 작게 보여 줄 천체 종류(예: '지구형 행성', '수성형 행성') */
  typeLabel: string;
  desc: string;
  /** 소행성대의 큰 소행성처럼 기지가 들어설 수 있는 이름 있는 작은 천체 */
  features?: Feature[];
}

export interface Feature {
  id: string;
  name: string;
  kind: '큰 소행성';
  desc: string;
}

export interface Star {
  name: string;
  type: string;
  massSun: number;
  lumSun: number;
  desc: string;
}

export type SiteKind =
  | '거주지'
  | '기지'
  | '광산'
  | '발전소'
  | '정거장'
  | '조선소'
  | '공장'
  | '우주선'
  // 0.1.4: 이야기 후반에 나올 수 있는 거대 구조물
  | '우주 거주지'
  | '우주 엘리베이터'
  | '다이슨 스웜';

/** 항성 둘레에 있는 시설(다이슨 스웜, 항성 궤도 거주지)의 body 값 */
export const STAR_BODY = 'star';

export interface Site {
  id: string;
  name: string;
  body: string;
  kind: SiteKind;
  /** 궤도 시설이면 true */
  orbital?: boolean;
  /** 천체 안의 큰 소행성 등(Body.features의 id)에 있는 시설 */
  feature?: string;
  population: number;
  drones: number;
  /** 에너지 생산(W) */
  energyProdW: number;
  /** 에너지 소비(W) */
  energyUseW: number;
  /** 자원 생산(t/년) */
  resProdTpy: number;
  /** 자원 소비(t/년) */
  resUseTpy: number;
  /** 산업 생산(t/년, 제조품) */
  indOutTpy: number;
  /** 산업 생산물 소비(t/년) */
  indUseTpy: number;
  /** 산업 설비 규모(t) */
  industryT: number;
  /** 0.3: 식량 생산(t/년, 원료 질량). 수경 농장·지표 농지·양식·합성 단백질 설비 등. 적지 않으면 0 */
  foodProdTpy?: number;
  note?: string;
}

/** 도착 이후 누적 인구 변동 */
export interface Vital {
  birthsWomb: number;
  birthsNatural: number;
  thawed: number;
  /** 모든 사망(사고·질병·노화). 0.2.1부터 노화 사망을 코드가 더한다. */
  deaths: number;
  /** 0.2.1: deaths 가운데 코드가 계산한 노화 사망 누적 */
  deathsAging?: number;
  /** 0.3: deaths 가운데 코드가 계산한 영양 부족 사망 누적 */
  deathsFamine?: number;
  /** 0.3.2: 성간 개척선(씨앗선)으로 떠난 사람 누적. 코드가 적는다 */
  departed?: number;
}

/** 0.3.2: 해동자의 나이 섞임 */
export interface ThawMix {
  childShare: number;
  childAge: [number, number];
  adultAge: [number, number];
  coreAge: [number, number];
  coreShare: number;
}

/** 0.3.2: 성간 개척선(씨앗선) 한 척 */
export interface SeedShip {
  /** 씨앗 N호(개척선 자신이 1호라 2부터) */
  n: number;
  /** 착공 때 정한 승선 인원(깨어 있는 인구의 5% 이하) */
  crew: number;
  startDay: number;
  /** 출항 예정일(착공 + 10년, 인원이 모자라면 미뤄진다) */
  launchDay: number;
  /** 출항했으면 그날과 실제 인원 */
  launchedDay?: number;
  launchedCrew?: number;
}

/** 0.3.2: 씨앗선 진행 상태(코드가 관리한다) */
export interface SeedProgram {
  ships: SeedShip[];
  /** 마지막으로 착공 선택지를 낸 날(구간 끝) */
  lastOfferDay?: number;
}

export interface Flow {
  from: string; // site id
  to: string; // site id
  kind: '자원' | '에너지' | '사람' | '정보';
  /** 1~3, 선 굵기 */
  scale: number;
}

export interface State {
  population: { adults: number; children: number; dormant: number; elderly: number };
  vital: Vital;
  drones: number;
  /** 에너지 생산 합(W) */
  energyW: number;
  /** 자원 생산 합(t/년) */
  productionTpy: number;
  /** 산업 생산 합(t/년) */
  industryOutTpy: number;
  /** 산업 설비 규모 합(t) */
  industryT: number;
  /** 용도별 소비. 합은 생산을 넘을 수 없다. */
  energyUse: Record<string, number>;
  resourceUse: Record<string, number>;
  industryUse: Record<string, number>;
  society: { cohesion: number; morale: number; axes?: Record<string, number> };
  sites: Site[];
  flows: Flow[];
  /** 0.2: 천체마다 바뀌는 환경(대기·기압·온도·생물권). 천체 id → 항목. 적지 않은 천체는 앞 값을 잇는다. */
  environment?: Record<string, BodyEnv>;
  /** 0.3: 식량 생산 합(t/년). 거점 foodProdTpy를 코드가 더한다 */
  foodProdTpy?: number;
  /** 0.3: 식량 비축(t). 코드가 계산한다. 이 값이 없는 기록(0.2 판)은 식량을 다루지 않는다 */
  foodStockT?: number;
  /** 0.3.2: 씨앗선(코드가 관리) */
  seed?: SeedProgram;
}

/** 천체의 현재 환경. 값은 숫자나 짧은 말(예: { o2_bar: 0.02, temp_c: 21, life: '미생물 매트' }) */
export type BodyEnv = Record<string, number | string>;

/** 사건 문장에 쓴 수치(상태 경로 + 값). 코드가 그날의 상태와 대조한다. */
export interface Fact {
  path: string;
  value: number | string;
}

/** 보간 기준점: facts의 작은 차이를 맞추려고 코드가 넣는다. key는 보간 가능한 합계·인구 경로 */
export interface Anchor {
  day: number;
  key: AnchorKey;
  value: number;
}

export type AnchorKey =
  | 'population.adults'
  | 'population.children'
  | 'population.elderly'
  | 'population.dormant'
  | 'energyW'
  | 'productionTpy'
  | 'industryOutTpy'
  | 'industryT'
  | 'drones';

/** 대장: 히스토리를 접어도 지워지지 않는 집단·인물·프로젝트·기술 변화·열린 실 */
export interface Ledger {
  groups: LedgerItem[];
  people: LedgerItem[];
  projects: LedgerItem[];
  tech_changes: LedgerItem[];
  threads: LedgerItem[];
}

export interface LedgerItem {
  id: string;
  name?: string;
  [k: string]: unknown;
}

/** 이 구간을 만든 AI 호출의 기록(분석용) */
export interface SegmentAi {
  provider: string;
  model: string;
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
  costUsd: number;
  ms: number;
  /** 규칙 위반으로 다시 요청한 횟수(0 또는 1) */
  retries: number;
  /** 두 번째도 어겨 코드가 수치를 고쳤는가 */
  repaired?: boolean;
  /** 검산 경고 수 */
  warnings?: number;
}

/** 0.3: 실패한 판정이 남긴 손실(퇴보 메커니즘). 코드가 크기별 손실 범위를 수치에 적용한다 */
export type EffectTarget = '산업' | '전력' | '인구' | '식량' | '거점';
export type EffectSize = '경미' | '중대' | '치명';
export interface Effect {
  target: EffectTarget;
  size: EffectSize;
  /** 대상이 거점이면 그 거점 id */
  site?: string;
}

export interface GameEvent {
  day: number;
  kind: EventKind;
  title: string;
  text: string;
  sites?: string[];
  /** 주사위 판정이 있었던 사건 */
  roll?: { category: string; value: number; result: '성공' | '실패'; die?: string; effect?: Effect };
  /** 0.2: 문장에 쓴 수치 */
  facts?: Fact[];
  /** 0.2: 등장 인물(대장 id) */
  people?: string[];
}

export interface ChoiceOption {
  id: string;
  label: string;
  hint: string;
  /** 0.2: 개척민이 이 안을 고를 가능성(합 1). 자동 결정이 '확률 결정'일 때 쓴다. */
  p?: number;
  /** 0.2: 사회 성향 4축 친화도(-2~+2) */
  axes?: Record<string, number>;
}

export interface Choice {
  question: string;
  weight: '일상' | '사소' | '중요' | '중대' | '비가역';
  options: ChoiceOption[];
  chosen: string;
  /** 방치해서 자동으로 결정되었는가 */
  auto: boolean;
  /** 0.2: AI 추천안(항상 첫 번째 선택안) */
  recommended?: string;
  /** 0.2: 자동 결정 방식. 확률 결정이면 굴린 값도 남긴다. */
  autoRule?: 'prob' | 'ai';
  autoRoll?: number;
  /** 0.3.2: 씨앗선 착공 선택지면 그 배와 착공안 id */
  seed?: { n: number; crew: number; option: string };
}

export interface Segment {
  index: number;
  startDay: number;
  endDay: number;
  events: GameEvent[];
  endState: State;
  choice?: Choice;
  /** 이 구간을 만든 모델(샘플은 '샘플') */
  model: string;
  /** 0.2: 보간 기준점 */
  anchors?: Anchor[];
  /** 0.2: 구간 끝 대장 */
  ledger?: Ledger;
  /** 0.2: AI 호출 기록 */
  ai?: SegmentAi;
  /** 0.2: 이 구간에 쓴 주사위(R1~) */
  dice?: number[];
  /** 0.3: 이 구간의 식량 계산(코드) */
  food?: SegmentFood;
}

/** 0.3: 한 구간의 식량 수지 */
export interface SegmentFood {
  /** 평균 수요·생산(t/년) */
  demandTpy: number;
  prodTpy: number;
  /** 수요 가운데 채우지 못한 비율(비축 소진 뒤) 0~1 */
  shortage: number;
  /** 영양 부족 사망(명) */
  famineDeaths: number;
  /** 실패한 판정(식량)으로 잃은 수확(t) */
  lostT: number;
}

/** 0.3: 식량 세계 설정 */
export interface FoodParams {
  /** 1인당 연간 식량 소요(t, 원료 질량. 물 제외) */
  perCapitaTpy: number;
  /** 비축 한도: 수요의 몇 년분 */
  stockMaxYears: number;
  /** 부족률 1일 때 연간 영양 부족 사망률 */
  famineDeathRate: number;
}

/** 산업 성장 기준 인자(0.2.3). 시작 조건이 바꿀 수 있도록 세계 설정에 둔다 */
export interface GrowthParams {
  /** 착륙 직후 부트스트랩(2년) 배가 시간(일) [짧은 쪽, 긴 쪽] */
  boot: [number, number];
  /** 행성 산업 확장기 */
  planet: [number, number];
  /** 우주 산업 확장기의 기준 배가 시간. 전력 규모에 따라 (E/spaceE0)^spaceExp 배로 길어진다 */
  space: [number, number];
  spaceE0: number;
  spaceExp: number;
  /** 우주 산업 확장기로 들어서는 지표 전력 비율(폐열 상한 대비) */
  spaceHeatRatio: number;
}

export interface WorldInfo {
  ship: {
    colonists: number;
    embryos: number;
    wombs: number;
    power: string;
    printers: string;
    drones: number;
    ai: string;
    researchRate: { human: number; ai: number };
    /** 0.3: 개척선이 싣고 온 비축 식량(동면인 전원 기준 개월분) */
    foodStockMonths?: number;
    /** 0.3: 시작 식량 시설 */
    foodFacilities?: string;
    /** 0.3.1: 출발 연도, 화물(t), 개척선 특성(재동면, 프린터, 드론 자율 등급 등) */
    era?: number;
    cargoT?: number;
    traits?: string[];
  };
  conditions: { grade: string; D: number };
  /** 도착 점검 카드. 0.3.1: 지연 공개 카드는 revealed=false로 시작해 revealDay가 든 구간에 드러난다 */
  arrivalCards: { card: string; text: string; kind?: '행운' | '불행' | '양면'; revealed?: boolean; revealDay?: number; effect?: Effect }[];
  derived: {
    initialDoublingDays: number;
    childRatioCap: number;
    yearsToAdult: number;
    /** 0.2.1: 노년이 되는 나이(기본 65) */
    elderlyAge?: number;
    /** 0.2.1: 노화만 따진 평균 수명(기본 90) */
    lifeExpectancy?: number;
    /** 0.2.1: 해동자가 깨어날 때 나이 범위(기본 25~45) */
    thawAge?: [number, number];
    /**
     * 0.3.2: 해동자의 나이 섞임. 있으면 thawAge 대신 쓴다(첫 각성 인원은 시작 상태라 성인만이다).
     * 아동 비율(childShare)만큼 childAge 범위에, 나머지 성인은 coreShare만큼 coreAge에, 남은 성인은 adultAge 범위 전체에 고르게.
     */
    thawMix?: ThawMix;
    /** 0.2.2: 자연 출생 기준 합계출산율(기본 2.2) */
    fertility?: number;
    /** 0.2.3: 산업 성장 기준의 단계별 배가 시간(일). 0.3의 시작 조건(프린터 수, AI 수준, 연구 속도)이 이 값을 정한다. 없으면 기본값 */
    growth?: GrowthParams;
    /** 0.3: 식량 수요·비축·부족 효과 */
    food?: FoodParams;
  };
  /** 천체별 물리 보조값(중력, 지표→궤도 Δv, 자원, 폐열 상한) */
  bodies?: Record<string, Record<string, unknown>>;
}

export interface Usage {
  calls: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  costUsd: number;
  /** 쓰이지 않은 분기에 든 비용 */
  unusedCostUsd: number;
  ms: number;
}

export interface Ending {
  type: string;
  title: string;
  text: string;
}

export interface PlayRecord {
  format: 'seedship-play';
  formatVersion: 3;
  id: string;
  title: string;
  status: 'finished' | 'in_progress';
  createdAt: string;
  settings: {
    optionCount: '2' | '2-3';
    segmentYears: [number, number];
    maxYears: number;
    /** 0.2: 방치했을 때 자동 결정 방식 */
    autoDecide?: 'prob' | 'ai';
    /** 0.2: 선택안별 다음 구간 미리 생성 */
    pregenerate?: boolean;
  };
  /** 0.2: AI로 만든 판이면 그 판의 AI(처음 고른 것) */
  ai?: { provider: string; plan: string; model: string };
  /** 0.2: 세계 설정(프롬프트 B에 들어가는 개척선·조건·물리 보조값) */
  world?: WorldInfo;
  /** 0.2: 이 판의 AI 사용량 합계(쓰이지 않은 분기 포함) */
  usage?: Usage;
  start: {
    shipName: string;
    departureAD: number;
    voyageYears: number;
    distanceLy: number;
    /** 도착일(AD, YYYY-MM-DD) = 개척력 0년 0일 */
    arrivalDate: string;
    grade: string;
    arrivalLuck: string;
    situation: string;
    summary: string;
  };
  system: { star: Star; bodies: Body[] };
  initialState: State;
  segments: Segment[];
  ending?: Ending;
  /** 0.2.1: 인구 연령을 코드가 계산한 판이면 1 */
  popModel?: number;
  /** 0.3.1: 새로 하기에서 고른 항성계·시작 조건(분석·다시 하기용) */
  setup?: {
    system: string;
    seed?: number;
    hidden?: boolean;
    config: unknown;
    gradeScore?: number;
    luckTarget?: number;
    luckTotal?: number;
  };
}
