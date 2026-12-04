// 0.3.2: 선택 비교(3D 모듈을 불러오지 않고 게임 화면에서도 쓴다)
import type { Selection } from './system3d';

export const sameSelection = (a: Selection | null, b: Selection | null): boolean => JSON.stringify(a) === JSON.stringify(b);
