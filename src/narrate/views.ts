// 달별 보기 상태(v0.13): 화면(3D·거점 상세·상단 바 펼침·통계)이 재생 커서의 달을 그리도록 달마다 남기는 가벼운 상태.
// 세계(world)와 쌓이는 기록(사건·결정)은 지금 상태와 함께 쓰고, 바뀌는 부분만 복사한다.
// 키는 '그 달까지 계산을 마친 뒤의 달 번호(s.m)'이고, 화면 커서 값과 같다(커서 c = c − 1월까지 보여 준 상태).

import { activeMemories } from '../sim/social';
import { advance, commitChoice } from '../sim/sim';
import { pendingChoice } from '../sim/story/engine';
import type { SimState } from '../sim/types';
import { stateAt, type PlayRecordV4 } from './record';

/** 보기 상태 하나를 만든다(구간 기록·지난 사회 기억은 뺀다) */
export function viewOf(s: SimState): SimState {
  const { world, events, decisions, story, social, monthEvents: _me, ...rest } = s;
  const v = structuredClone(rest) as SimState;
  v.world = world;
  v.events = events;
  v.decisions = decisions;
  v.monthEvents = [];
  if (story) v.story = structuredClone({ ...story, segments: [] });
  if (social) {
    const act = new Set(activeMemories(s).map((m) => m.id));
    v.social = structuredClone({ ...social, memories: social.memories.filter((m) => act.has(m.id)) });
  }
  return v;
}

/** 달별 보기 상태 모음. 오래된 장의 것은 지운다 */
export class ViewStore {
  private map = new Map<number, SimState>();

  put(s: SimState): void {
    this.map.set(s.m, viewOf(s));
  }

  has(m: number): boolean {
    return this.map.has(m);
  }

  get(m: number): SimState | undefined {
    return this.map.get(m);
  }

  merge(other: ViewStore): void {
    for (const [m, v] of other.map) this.map.set(m, v);
  }

  /** from보다 앞의 것을 지운다 */
  prune(from: number): void {
    for (const m of this.map.keys()) if (m < from) this.map.delete(m);
  }

  get size(): number {
    return this.map.size;
  }

  /**
   * from~to 달의 보기 상태를 기록으로 다시 계산해 채운다(이어서 하기, 오래된 장).
   * 엔진 버전이 달라 다시 계산할 수 없으면 false.
   */
  fill(rec: PlayRecordV4, from: number, to: number): boolean {
    let missing = false;
    for (let m = from; m <= to; m++) if (!this.map.has(m)) missing = true;
    if (!missing) return true;
    const at = stateAt(rec, from);
    if (!at.exact) return false;
    const s = at.state === rec.current ? structuredClone(rec.current) : at.state;
    this.put(s);
    for (let guard = 0; guard < 10_000 && s.m < to && !s.ended; guard++) {
      const stop = advance(s, undefined, to, (st) => this.put(st));
      if (stop !== 'choice') break;
      const seg = pendingChoice(s)?.i;
      const c = rec.choices.find((x) => x.seg === seg);
      if (!c) break;
      commitChoice(s, c.idx, c.by);
    }
    return s.m >= to || !!s.ended;
  }
}
