// 날짜 계산. 게임 안의 시간 단위는 모두 지구 기준이다.
// 개척력: 도착일을 0년 0일로 하고 '지구년 + 일'로 센다(달은 쓰지 않는다).

export const DAYS_PER_YEAR = 365.25;
const MS_PER_DAY = 86_400_000;

/** 1초에 흐르는 게임 일수. 3배속 = 1초에 1개월. */
export const SPEED_DAYS_PER_SEC: Record<number, number> = {
  0: 0,
  1: 10,
  2: 20,
  3: DAYS_PER_YEAR / 12,
};

export function parseDate(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

/** 도착 후 day일이 지난 날의 AD 날짜(YYYY-MM-DD) */
export function adDate(arrivalDate: string, day: number): string {
  const t = parseDate(arrivalDate) + Math.floor(day) * MS_PER_DAY;
  const dt = new Date(t);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** 개척력: { 년, 일 }. 1년 = 365.25일 */
export function colonyDate(day: number): { years: number; days: number } {
  const d = Math.max(0, day);
  const years = Math.floor(d / DAYS_PER_YEAR);
  const days = Math.floor(d - years * DAYS_PER_YEAR);
  return { years, days };
}

export function colonyLabel(day: number): string {
  const c = colonyDate(day);
  return `개척력 ${c.years}년 ${c.days}일`;
}

export function yearsToDays(y: number): number {
  return y * DAYS_PER_YEAR;
}
