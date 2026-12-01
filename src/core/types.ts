// 플레이 기록 형식 (v3, 0.1.2)
// 한 판은 '구간'의 연속이다. 구간마다 사건 목록, 구간 끝 상태, 선택지가 있다.
// 시간은 모두 '도착 후 경과 일수'(지구일)로 저장하고, 화면에서 AD와 개척력으로 바꾼다.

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
  note?: string;
}

/** 도착 이후 누적 인구 변동 */
export interface Vital {
  birthsWomb: number;
  birthsNatural: number;
  thawed: number;
  deaths: number;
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
  society: { cohesion: number; morale: number };
  sites: Site[];
  flows: Flow[];
}

export interface GameEvent {
  day: number;
  kind: EventKind;
  title: string;
  text: string;
  sites?: string[];
  /** 주사위 판정이 있었던 사건 */
  roll?: { category: string; value: number; result: '성공' | '실패' };
}

export interface ChoiceOption {
  id: string;
  label: string;
  hint: string;
}

export interface Choice {
  question: string;
  weight: '일상' | '중대' | '비가역';
  options: ChoiceOption[];
  chosen: string;
  /** 방치해서 자동으로 결정되었는가 */
  auto: boolean;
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
  };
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
}
