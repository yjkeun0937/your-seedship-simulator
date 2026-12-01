// 구조물 미리보기(0.1.4): 아직 기록에 없는 거대 구조물을 3D 화면에만 잠시 얹어 본다.
// 통계·맨 윗줄 수치에는 들어가지 않는다(생산·소비는 모두 0).

import { STAR_BODY, type PlayRecord, type Site, type SiteKind } from '../../core/types';
import type { Snapshot } from '../../core/timeline';

const KEY = 'seedship.preview.structures';

export function previewOn(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function setPreview(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? '1' : '0');
  } catch {
    /* 저장소를 못 써도 이번 화면에서는 동작한다 */
  }
}

const empty = (id: string, name: string, body: string, kind: SiteKind, orbital: boolean): Site => ({
  id,
  name,
  body,
  kind,
  orbital,
  population: 0,
  drones: 0,
  energyProdW: 0,
  energyUseW: 0,
  resProdTpy: 0,
  resUseTpy: 0,
  indOutTpy: 0,
  indUseTpy: 0,
  industryT: 0,
});

/** 미리보기용 구조물을 얹은 스냅샷 */
export function withPreview(rec: PlayRecord, snap: Snapshot): Snapshot {
  const planets = rec.system.bodies.filter((b) => b.kind !== '위성' && b.kind !== '소행성대');
  const home = planets.find((b) => b.habitable) ?? planets[0];
  const gas = planets.find((b) => b.kind === '가스 행성');
  const extra: Site[] = [empty('preview-swarm', '(미리보기) 다이슨 스웜', STAR_BODY, '다이슨 스웜', true)];
  extra.push(empty('preview-sun-hab', '(미리보기) 항성 궤도 거주지', STAR_BODY, '우주 거주지', true));
  if (home) {
    extra.push(empty('preview-hab', '(미리보기) 우주 거주지', home.id, '우주 거주지', true));
    extra.push(empty('preview-elev', '(미리보기) 우주 엘리베이터', home.id, '우주 엘리베이터', false));
  }
  if (gas) extra.push(empty('preview-gas-hab', '(미리보기) 우주 거주지', gas.id, '우주 거주지', true));
  return { ...snap, sites: [...snap.sites, ...extra] };
}
