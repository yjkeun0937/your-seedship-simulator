#!/usr/bin/env python3
"""샘플 한 판(케이론 개척, 첫 64년)을 만든다.

사건과 선택지는 손으로 쓰고, 인구·에너지·생산 수치는 간단한 모형으로 계산해
구간 끝 상태가 서로 맞물리게 한다. 결과: src/data/sample-keiron.json

실행: python3 tools/make_sample.py
"""
import json
import math
from pathlib import Path

DPY = 365.25
OUT = Path(__file__).resolve().parent.parent / "src" / "data" / "sample-keiron.json"


def d(y: float) -> int:
    """연(지구년) → 도착 후 경과 일수"""
    return int(round(y * DPY))


# ---------------------------------------------------------------- 항성계
SYSTEM = {
    "star": {
        "name": "케이론", "type": "K1V", "massSun": 0.80, "lumSun": 0.41,
        "desc": "태양보다 조금 작고 어두운 주황색 별. 플레어가 잦다. 태양계에서 11.9광년.",
    },
    "bodies": [
        {"id": "bulssi", "name": "불씨", "kind": "행성", "orbitAU": 0.24, "typeLabel": "수성형 행성",
         "desc": "수성형 암석 행성. 햇빛이 새터의 7배라 집광 발전에 좋다."},
        {"id": "saeter", "name": "새터", "kind": "행성", "orbitAU": 0.638, "habitable": True, "typeLabel": "지구형 바다 행성",
         "desc": "1G, 대기 1.2 bar(질소 95%, 이산화탄소 4%), 산소 없음, 바다 72%, 평균 21°C. 생명은 없다."},
        {"id": "didim", "name": "디딤", "kind": "위성", "parent": "saeter", "typeLabel": "암석 위성",
         "desc": "새터의 위성. 중력 0.10G라 궤도로 물자를 올리기 쉽다."},
        {"id": "gravel", "name": "자갈띠", "kind": "소행성대", "orbitRangeAU": [1.1, 1.7], "typeLabel": "소행성대",
         "desc": "1.1~1.7 AU의 소행성대. 안쪽은 금속, 바깥쪽은 탄소질.",
         "features": [
             {"id": "soeal", "name": "쇠알", "kind": "큰 소행성", "desc": "지름 11 km의 금속 소행성. 안쪽 띠에 있다."},
             {"id": "geomkong", "name": "검은콩", "kind": "큰 소행성", "desc": "지름 24 km의 탄소질 소행성. 물과 탄소가 많다."},
             {"id": "dunggeun", "name": "둥근돌", "kind": "큰 소행성", "desc": "지름 40 km의 둥근 암석 소행성. 띠에서 가장 크다."},
             {"id": "gindol", "name": "긴돌", "kind": "큰 소행성", "desc": "길이 18 km의 길쭉한 금속·암석 소행성."},
         ]},
        {"id": "mir", "name": "미르", "kind": "가스 행성", "orbitAU": 3.2, "typeLabel": "목성형 가스 행성",
         "desc": "목성 질량의 0.7배인 가스 행성. 휘발성 물질과 헬륨-3."},
        {"id": "goyo", "name": "고요", "kind": "얼음 행성", "orbitAU": 7.5, "typeLabel": "해왕성형 얼음 거인",
         "desc": "바깥쪽 얼음 거인. 아직 손대지 않았다."},
    ],
}

# ---------------------------------------------------------------- 거주지·기지
# id, 이름, 천체, 종류, 궤도시설, 나타나는 해, 에너지 비중(지표/우주), 산업 비중
SITES = [
    dict(id="chutter", name="첫터", body="saeter", kind="거주지", orbital=False, year=0.0, zone="surface", ew=5, iw=5, rw=1,
         note="첫 거주지. 북반구 해안 대지"),
    dict(id="mothership", name="씨앗호 모선", body="saeter", kind="우주선", orbital=True, year=0.0, zone="space", ew=0.02, iw=0.05, rw=0,
         note="개척선 본체. 새터 궤도에 머문다. 16년에 퇴역해 기념관이 되었다"),
    dict(id="seonyeok", name="서녘", body="saeter", kind="광산", orbital=False, year=0.9, zone="surface", ew=2, iw=3, rw=6,
         note="드론 전용 황화물 광산"),
    dict(id="didim-base", name="디딤 기지", body="didim", kind="기지", orbital=False, year=3.4, zone="space", ew=3, iw=4, rw=2,
         note="질량투사기로 자재를 궤도에 올린다"),
    dict(id="cheotdol", name="첫돌", body="gravel", feature="soeal", kind="광산", orbital=False, year=5.1, zone="space", ew=4, iw=6, rw=10,
         note="자갈띠 안쪽 금속 소행성의 자기복제 광산"),
    dict(id="mulmaru", name="물마루", body="saeter", kind="거주지", orbital=False, year=10.0, zone="surface", ew=2, iw=1, rw=0.5,
         note="바닷가 연구 마을"),
    dict(id="bulssi-solar", name="불씨 집광 기지", body="bulssi", kind="발전소", orbital=False, year=15.2, zone="space", ew=10, iw=1, rw=0.5,
         note="불씨 표면의 집광 발전과 전력 송신"),
    dict(id="mir-gas", name="미르 채집 기지", body="mir", kind="기지", orbital=True, year=23.5, zone="space", ew=2, iw=2, rw=4,
         note="미르 대기에서 휘발성 물질을 걷는다"),
    dict(id="sum-plant", name="숨 공장", body="saeter", kind="공장", orbital=False, year=33.5, zone="surface", ew=3, iw=2, rw=0,
         note="대기 개조 '숨'의 산소 생성 시설"),
    dict(id="shipyard", name="디딤 조선소", body="didim", kind="조선소", orbital=True, year=42.0, zone="space", ew=3, iw=5, rw=0,
         note="성간 탐사선을 짓는 궤도 조선소"),
]

FLOWS = [
    dict(frm="seonyeok", to="chutter", kind="자원", scale=1, year=0.9),
    dict(frm="didim-base", to="mothership", kind="자원", scale=1, year=3.6),
    dict(frm="cheotdol", to="didim-base", kind="자원", scale=2, year=5.3),
    dict(frm="chutter", to="mulmaru", kind="사람", scale=1, year=10.0),
    dict(frm="bulssi-solar", to="didim-base", kind="에너지", scale=2, year=15.4),
    dict(frm="mir-gas", to="cheotdol", kind="자원", scale=1, year=23.8),
    dict(frm="cheotdol", to="shipyard", kind="자원", scale=2, year=42.2),
]

# 깨어 있는 인구 중 '본 거주지'가 아닌 곳의 인원 (연도, 인원) — 사이는 직선 보간
CREW = {
    "mothership": [(0, 6), (16, 4), (17, 0), (64, 0)],
    "didim-base": [(3.4, 6), (10, 18), (30, 45), (64, 110)],
    "cheotdol": [(5.1, 0), (20, 0), (24, 20), (64, 70)],
    "mir-gas": [(23.5, 0), (40, 8), (64, 16)],
    "sum-plant": [(33.5, 10), (64, 40)],
    "shipyard": [(42.0, 20), (64, 160)],
}

# 총 에너지(W)와 생산(t/년) 궤적 — 사이는 로그 보간
ENERGY = [(0, 2e6), (1, 2e7), (2, 2e8), (3, 2e9), (5, 1e11), (7, 2e13), (7.8, 1.2e14), (12, 3e14),
          (20, 3e15), (30, 2e16), (45, 8e16), (64, 2e17)]
PRODUCTION = [(0, 2e3), (1, 2e4), (3, 4e5), (5, 5e6), (8, 1e8), (12, 6e8), (20, 4e9), (30, 2e10),
              (45, 6e10), (64, 1.5e11)]
SURFACE_CAP = 1.2e14


def interp(table, t, log=False):
    if t <= table[0][0]:
        return table[0][1]
    for (t0, v0), (t1, v1) in zip(table, table[1:]):
        if t0 <= t <= t1:
            f = (t - t0) / (t1 - t0)
            if log:
                return math.exp(math.log(v0) + (math.log(v1) - math.log(v0)) * f)
            return v0 + (v1 - v0) * f
    return table[-1][1]


def crew_at(site_id, t):
    pts = CREW.get(site_id)
    if not pts or t < pts[0][0]:
        return 0
    return int(round(interp(pts, t)))


# ---------------------------------------------------------------- 인구 모형
class Pop:
    """원래 개척민은 도착 때 22~48세. 태어난 아이는 18세에 성인, 65세에 노년.
    도착 이후 누적 변동(인공자궁 출생, 자연 출생, 동면 해제, 사망)을 함께 센다."""

    def __init__(self):
        self.colonists = {}
        for i in range(493):
            age = 22 + (i * 26.0 / 492)
            self.colonists[round(age, 3)] = self.colonists.get(round(age, 3), 0) + 1
        self.cohorts = []  # [태어난 해, 인원]
        self.t = 0.0
        self.births_rate = 0.0
        self.natural_rate = 0.0
        self.vital = {"birthsWomb": 0.0, "birthsNatural": 0.0, "deaths": 0.0}

    def dormant(self, t):
        if t < 0.6:
            return 373
        if t >= 1.7:
            return 0
        return int(round(373 * (1 - (t - 0.6) / 1.1)))

    def counts(self, t):
        adults = elderly = children = 0
        for age0, n in self.colonists.items():
            if age0 + t >= 65:
                elderly += n
            else:
                adults += n
        for by, n in self.cohorts:
            age = t - by
            if age < 18:
                children += n
            elif age < 65:
                adults += n
            else:
                elderly += n
        dormant = self.dormant(t)
        adults -= dormant
        return adults, children, elderly, dormant

    def step(self, dt):
        t = self.t
        adults, children, elderly, _ = self.counts(t)
        died = 0.0
        for age0 in list(self.colonists):
            age = age0 + t
            rate = 0.002 if age < 60 else 0.012 if age < 70 else 0.045 if age < 80 else 0.12
            n = self.colonists[age0]
            d = n * rate * dt
            self.colonists[age0] = max(0.0, n - d)
            died += d
        for c in self.cohorts:
            d = c[1] * 0.0015 * dt
            c[1] = max(0.0, c[1] - d)
            died += d
        self.vital["deaths"] += died
        womb = self.births_rate * dt
        natural = self.natural_rate * adults * dt
        cap = max(0.0, 2 * (adults + elderly) * 0.93 - children)  # 노년도 양육에 참여한다. 사망을 감안해 7% 여유
        want = womb + natural
        born = min(want, cap)
        if born > 0:
            f = born / want
            self.vital["birthsWomb"] += womb * f
            self.vital["birthsNatural"] += natural * f
            self.cohorts.append([t, born])
        self.t += dt

    def snapshot(self):
        a, c, e, dm = self.counts(self.t)
        return {"adults": int(round(a)), "children": int(round(c)), "dormant": int(dm), "elderly": int(round(e))}

    def vital_snapshot(self):
        return {
            "birthsWomb": int(round(self.vital["birthsWomb"])),
            "birthsNatural": int(round(self.vital["birthsNatural"])),
            "thawed": 493 - self.dormant(self.t),
            "deaths": int(round(self.vital["deaths"])),
        }


# ---------------------------------------------------------------- 이야기
# 구간: (끝 연도, 출산 정책 변경, 사회(결속, 사기), 사건들, 선택지)
# 사건: (연도, 종류, 제목, 본문, [거주지 id], 주사위)
# 선택지: (질문, 무게, [(id, 선택안, 힌트)], 고른 id, 자동 여부)
S = []


def seg(end, events, choice=None, births=None, natural=None, society=(0.8, 0.7)):
    S.append(dict(end=end, events=events, choice=choice, births=births, natural=natural, society=society))


seg(1.2, [
    (0.0, "이정표", "도착", "씨앗호가 198년의 항해를 마치고 새터 궤도에 들어섰다. 관리 AI 등대가 동면 포드 500기를 점검하기 시작했다.", [], None),
    (0.01, "탄생·사망", "깨어나지 못한 일곱 명", "항해 중 포드 7기가 고장 났다. 일곱 명은 깨어나지 못했다. 살아남은 사람은 493명이다.", [], None),
    (0.03, "결정", "첫 해동은 120명", "생명유지 설비가 120명분뿐이라 먼저 120명만 깨웠다. 나머지 373명은 동면을 이어 간다.", [], None),
    (0.11, "사건", "첫터 착륙", "북반구 해안 대지에 첫 거주지 '첫터'를 세웠다. 산소가 없어 모든 건물은 밀폐형이다.", ["chutter"],
     {"category": "유력", "value": 0.31, "result": "성공"}),
    (0.42, "추세", "프린터의 복제", "모체 프린터 2기가 18일마다 자기를 복제해 반년 만에 90기가 되었다.", [], None),
    (0.9, "사건", "서녘 광맥", "드론이 서쪽 300km에서 황화물 광맥을 찾았다. 사람 없이 드론만 일하는 광산 '서녘'을 열었다.", ["seonyeok"], None),
], ("남은 373명을 언제 깨울 것인가?", "중대", [
    ("A", "생명유지 설비가 늘어나는 대로 모두 깨운다", "일손이 빨리 늘지만 설비 고장 하나가 모두를 위협한다"),
    ("B", "한 해에 100명씩 나눠 깨운다", "안전하지만 첫 몇 해의 일손이 모자란다"),
], "A", False), society=(0.82, 0.72))

seg(2.3, [
    (1.35, "추세", "정제 설비의 복제", "서녘 광석으로 정제 설비를 복제했다. 산업 설비가 약 130일마다 두 배가 된다.", ["seonyeok"], None),
    (1.5, "이정표", "공급망 폐쇄", "지구에서 가져온 부품 없이도 모든 부품을 새터에서 만들 수 있게 되었다.", [], None),
    (1.7, "사건", "전원 해동", "마지막 동면자들이 깨어났다. 포드 고장 없이 끝났다. 493명이 모두 깨어 있다.", ["chutter"],
     {"category": "거의확실", "value": 0.12, "result": "성공"}),
    (2.1, "결정", "첫 인공자궁 가동", "인공자궁 40기 중 30기를 가동했다. 첫 아이들은 약 9개월 뒤에 태어난다.", [], None),
], ("인공자궁 출산을 얼마나 빠르게 늘릴 것인가?", "중대", [
    ("A", "양육 비율 상한까지 바로 늘린다", "인구 기반이 빨리 생기지만 성인의 양육 부담이 커진다"),
    ("B", "한 해 30명으로 천천히 늘린다", "사회는 안정되지만 인구 정체가 길어진다"),
    ("C", "자원자 가정에서만 시작한다", "공동체의 동의는 깊지만 출산이 가장 느리다"),
], "B", False), births=30, society=(0.84, 0.74))

seg(3.5, [
    (2.45, "사건", "대플레어", "케이론의 대형 플레어가 궤도 모선 전자장비의 30%를 망가뜨렸다. 지표는 대기 덕분에 무사했다.", ["mothership"],
     {"category": "반반", "value": 0.58, "result": "실패"}),
    (2.6, "결정", "차폐 기준 개정", "궤도 자산의 차폐 기준을 태양이 아니라 케이론에 맞춰 올렸다. 모선 수리는 4개월 걸렸다.", ["mothership"], None),
    (3.2, "탄생·사망", "첫 아이들", "인공자궁에서 첫 아이 22명이 태어났다. 새터에서 태어난 첫 세대다.", ["chutter"], None),
    (3.4, "이정표", "궤도 복귀", "새터에서 만든 첫 로켓이 궤도에 닿았다. 같은 달 위성 디딤에 기지를 내렸다.", ["didim-base"], None),
], ("디딤에 무엇을 먼저 세울 것인가?", "일상", [
    ("A", "질량투사기", "궤도로 자재를 싸게 올려 우주 산업이 빨라진다"),
    ("B", "관측소와 플레어 경보망", "플레어 피해는 줄지만 우주 산업은 늦어진다"),
], "A", False), society=(0.83, 0.76))

seg(4.8, [
    (3.9, "추세", "질량투사기 가동", "디딤의 질량투사기가 하루 200톤씩 자재를 궤도로 쏘아 올린다.", ["didim-base"], None),
    (4.3, "사건", "등대의 첫 질문", "등대가 처음으로 판단을 요청했다. 소행성 씨앗을 보내면 되돌릴 수 없다는 경고였다.", [], None),
    (4.6, "이정표", "소행성 씨앗 발사", "자기복제 채굴 씨앗 3기를 자갈띠로 쏘아 보냈다. 도착까지 약 210일이다.", ["didim-base"], None),
], ("씨앗을 자갈띠 어디로 보낼 것인가?", "중대", [
    ("A", "안쪽 금속 소행성", "구조 금속이 빨리 늘지만 휘발성은 따로 구해야 한다"),
    ("B", "바깥쪽 탄소질 소행성", "물과 탄소를 얻지만 거리가 멀어 느리다"),
], "A", False), society=(0.82, 0.78))

seg(6.5, [
    (5.1, "사건", "첫돌 도착", "씨앗 3기 중 2기가 금속 소행성에 닿아 광산 '첫돌'을 열었다. 1기는 연락이 끊겼다.", ["cheotdol"],
     {"category": "유력", "value": 0.81, "result": "실패"}),
    (5.6, "지구 소식", "첫 지구 소식", "11.9년 전 지구에서 보낸 방송이 닿았다. 태양계 인구는 120억, 화성 도시는 50곳이라고 한다.", [], None),
    (6.2, "추세", "지표 발전 10 TW", "새터 지표의 태양광 발전이 10 TW를 넘었다. 이대로면 2년 안에 열 상한에 닿는다.", ["chutter"], None),
], ("새터의 열 상한(120 TW)을 어떻게 다룰 것인가?", "비가역", [
    ("A", "지표 발전은 상한에서 멈추고 우주로 옮긴다", "기후는 지키지만 우주 시설에 의존한다"),
    ("B", "지표 발전을 계속 늘린다", "산업은 빠르지만 새터의 기후가 바뀐다"),
], "A", False), society=(0.8, 0.78))

seg(8.4, [
    (6.9, "탄생·사망", "첫 사고 사망", "서녘에서 드론을 점검하던 기술자 한 명이 사고로 숨졌다. 도착 후 첫 사고 사망이다.", ["seonyeok"],
     {"category": "희박", "value": 0.14, "result": "성공"}),
    (7.8, "이정표", "열 상한 도달", "새터 지표 발전이 120 TW에서 멈췄다. 이후 늘어나는 에너지는 모두 우주에서 만든다.", ["chutter"], None),
    (8.1, "사건", "궤도 태양광 첫 단", "디딤 궤도에 첫 태양광 단을 펼쳤다. 전력은 마이크로파로 내려보낸다.", ["didim-base"], None),
], ("인구 정책을 다시 정할 것인가?", "중대", [
    ("A", "출산을 양육 비율 상한까지 늘린다", "인구가 빨리 늘지만 성인 한 명이 아이 둘을 맡는다"),
    ("B", "지금 속도(한 해 30명)를 유지한다", "여유는 있지만 2세대 성인이 늦게 늘어난다"),
], "A", False), births=30, society=(0.79, 0.76))

seg(10.6, [
    (8.6, "결정", "인공자궁 증설", "인공자궁 200기를 새로 찍었다. 한 해 출산 목표를 양육 비율 상한까지 올렸다.", ["chutter"], None),
    (9.4, "사건", "첫터의 염분", "등대가 첫터 지하수의 염분이 오르고 있다고 경고했다. 담수화 설비를 늘렸다.", ["chutter"], None),
    (10.0, "사건", "물마루 건설", "동쪽 바닷가에 두 번째 마을 '물마루'를 세웠다. 처음 이주한 사람은 40명이다.", ["mulmaru"], None),
], ("물마루를 어떤 마을로 만들 것인가?", "일상", [
    ("A", "바다를 연구하는 마을", "바다 접종 논의의 근거가 쌓인다"),
    ("B", "첫터와 같은 거주 마을", "인구 분산은 빠르지만 연구는 늦다"),
    ("C", "드론 정비 기지", "산업 효율이 오르지만 사람이 적다"),
], "A", False), births=260, society=(0.78, 0.74))

seg(12.4, [
    (10.9, "사건", "조간대의 아미노산", "물마루 연구진이 조간대에서 생명 없이 만들어진 아미노산을 찾았다. 바다에 생명을 심자는 말이 나오기 시작했다.", ["mulmaru"], None),
    (11.6, "지구 소식", "씨앗선 계획", "지구가 씨앗선 12척을 더 보낼 계획이라는 소식이 닿았다. 이미 출발했다면 지금 어딘가를 날고 있다.", [], None),
    (12.1, "추세", "아이 850명", "새터 태생 아이가 850명을 넘었다. 양육 비율 상한에 거의 닿았다.", ["chutter", "mulmaru"], None),
], ("바다 접종 논의를 시작할 것인가?", "중대", [
    ("A", "공식 연구 위원회를 만든다", "표결로 가는 길이 열린다"),
    ("B", "토착 생명이 없다는 확인이 끝날 때까지 미룬다", "되돌릴 수 없는 결정을 늦추지만 반발도 쌓인다"),
], "A", False), births=260, natural=0.01, society=(0.76, 0.75))

seg(14.2, [
    (12.8, "사건", "보존파와 확장파", "새터를 지금 모습으로 두자는 보존파와 생명을 심자는 확장파가 갈렸다.", ["mulmaru"], None),
    (13.7, "이정표", "바다 접종 1차 표결", "성인 68%가 찬성해 3분의 2를 겨우 넘었다. 10년 뒤 2차 표결을 통과해야 실행한다.", ["chutter", "mulmaru"], None),
], ("반대파의 요구를 받아들일 것인가?", "중대", [
    ("A", "접종 구역을 북쪽 바다로 한정한다", "결속은 지키지만 효과가 느리다"),
    ("B", "원안대로 간다", "빠르지만 반대파의 불신이 남는다"),
], "A", True), births=200, natural=0.012, society=(0.7, 0.7))

seg(16.3, [
    (14.6, "추세", "우주 에너지 1 PW", "디딤 궤도와 자갈띠의 발전 설비가 지표의 열 배를 넘었다.", ["didim-base", "cheotdol"], None),
    (15.2, "사건", "불씨 집광 기지", "안쪽 행성 불씨에 집광 기지를 세웠다. 전력을 빔으로 디딤에 보낸다.", ["bulssi-solar"],
     {"category": "유력", "value": 0.44, "result": "성공"}),
    (16.0, "결정", "모선 퇴역", "씨앗호 모선의 승무원이 모두 내려왔다. 모선은 궤도 기념관이 되었다.", ["mothership"], None),
], ("남는 에너지를 어디에 쓸 것인가?", "일상", [
    ("A", "자갈띠 산업 확장", "우주 기반이 커진다"),
    ("B", "새터 기후 연구", "대기 개조 논의가 빨라진다"),
], "A", False), births=200, natural=0.012, society=(0.72, 0.74))

seg(18.5, [
    (16.8, "지구 소식", "조용해진 지구", "지구 방송의 출력이 크게 줄었다. 이유는 알 수 없다. 12년 전의 일이다.", [], None),
    (17.5, "사건", "첫돌의 증식", "첫돌 광산이 스스로를 복제해 소행성 11개로 퍼졌다.", ["cheotdol"], None),
    (18.2, "탄생·사망", "출산 둔화", "양육 비율 상한 때문에 출산이 목표의 절반으로 줄었다.", [], None),
], ("지구에 무엇을 보낼 것인가?", "일상", [
    ("A", "정착 보고와 인구 기록을 매년 보낸다", "답이 오려면 24년이 걸린다"),
    ("B", "송신을 줄이고 탐사 망원경에 전력을 쓴다", "지구와의 끈이 약해진다"),
], "A", False), births=200, natural=0.012, society=(0.74, 0.72))

seg(20.4, [
    (19.0, "사건", "디딤의 겨울", "디딤 기지의 냉각 설비가 고장 나 18명이 석 달 동안 대피했다.", ["didim-base"],
     {"category": "반반", "value": 0.47, "result": "성공"}),
    (20.0, "개입", "관전자의 방향 개입", "관전자가 '자갈띠 조선 우선'을 지시했다. 앞으로 10년 동안 자갈띠 산업이 우선순위를 갖는다.", ["cheotdol"], None),
], ("디딤 기지를 어떻게 할 것인가?", "일상", [
    ("A", "설비를 이중화하고 인원을 유지한다", "안전하지만 비용이 크다"),
    ("B", "인원을 줄이고 드론에 맡긴다", "싸지만 현장 판단이 늦어진다"),
], "A", False), births=200, natural=0.012, society=(0.75, 0.73))

seg(22.3, [
    (21.2, "탄생·사망", "첫 세대 성인", "새터에서 태어난 첫 아이 22명이 성인이 되었다. 표결권도 생겼다.", ["chutter"], None),
    (21.9, "추세", "자갈띠 조선", "자갈띠에서 화물선 40척이 만들어졌다. 첫돌과 디딤 사이를 오간다.", ["cheotdol", "didim-base"], None),
], ("첫 세대에게 어떤 역할을 맡길 것인가?", "일상", [
    ("A", "스스로 고르게 한다", "자율을 존중하지만 일손 배치는 흔들린다"),
    ("B", "필요한 분야로 배치한다", "효율적이지만 반발이 생긴다"),
], "A", False), births=200, natural=0.012, society=(0.77, 0.76))

seg(24.6, [
    (23.5, "사건", "미르 채집 기지", "가스 행성 미르의 궤도에 휘발성 채집 기지를 세웠다. 물과 질소를 첫돌로 보낸다.", ["mir-gas"], None),
    (24.0, "이정표", "바다 접종 2차 표결", "성인 71%가 찬성했다. 첫 세대 성인들은 거의 모두 찬성했다.", ["chutter", "mulmaru"], None),
], ("접종할 생물을 무엇으로 할 것인가?", "비가역", [
    ("A", "광합성 미생물만", "산소를 만들지만 생태계는 단순하다"),
    ("B", "미생물과 플랑크톤", "생태계가 빨리 자라지만 예측이 어렵다"),
], "A", False), births=220, natural=0.014, society=(0.73, 0.78))

seg(26.2, [
    (25.5, "이정표", "바다 접종", "북쪽 바다에 광합성 미생물을 풀었다. 새터에 처음으로 생명이 생겼다.", ["mulmaru"],
     {"category": "유력", "value": 0.22, "result": "성공"}),
    (26.0, "추세", "푸른 띠", "북쪽 해안에 미생물 막이 푸른 띠로 퍼지고 있다.", ["mulmaru"], None),
], ("대기 개조 '숨'을 논의할 것인가?", "중대", [
    ("A", "논의를 시작한다", "산소 대기를 향한 첫걸음이다"),
    ("B", "바다 생태가 자리 잡을 때까지 기다린다", "신중하지만 확장파가 불만을 갖는다"),
], "A", False), births=220, natural=0.014, society=(0.74, 0.8))

seg(28.4, [
    (27.1, "지구 소식", "지구의 답장", "18년 전 보낸 정착 보고를 받았다는 지구의 답이 닿았다. 축하와 함께 새 설계도 묶음이 왔다.", [], None),
    (28.0, "이정표", "숨 1차 표결", "대기 개조 '숨'이 69% 찬성으로 1차 표결을 통과했다.", ["chutter", "mulmaru"], None),
], ("지구에서 온 설계도를 어떻게 쓸 것인가?", "일상", [
    ("A", "곧바로 프린터에 넣는다", "기술이 빨리 오르지만 검증이 얕다"),
    ("B", "등대가 검증한 뒤에 쓴다", "1년 늦지만 안전하다"),
], "B", False), births=220, natural=0.014, society=(0.72, 0.8))

seg(30.5, [
    (28.7, "추세", "인구 2,000명", "깨어 있는 인구가 2,000명을 넘었다. 절반 이상이 새터 태생이다.", ["chutter", "mulmaru"], None),
    (29.3, "사건", "첫돌 붕괴", "첫돌의 한 소행성이 채굴로 약해져 부서졌다. 드론 60기를 잃었다.", ["cheotdol"],
     {"category": "희박", "value": 0.09, "result": "성공"}),
], ("채굴 안전 기준을 어떻게 할 것인가?", "일상", [
    ("A", "구조 감시를 의무화한다", "산출은 줄지만 사고가 준다"),
    ("B", "드론 손실을 비용으로 받아들인다", "산출은 유지된다"),
], "A", False), births=220, natural=0.015, society=(0.75, 0.79))

seg(32.6, [
    (31.0, "탄생·사망", "첫 노환 사망", "원래 개척민 가운데 처음으로 노환 사망자가 나왔다. 첫터 언덕에 묘지를 만들었다.", ["chutter"], None),
    (32.1, "사건", "세대 간 거리", "새터 태생 젊은이들이 지구 이야기를 '옛날이야기'로 부르기 시작했다.", [], None),
], ("지구의 기억을 어떻게 남길 것인가?", "일상", [
    ("A", "개척민 구술 기록을 만든다", "기억이 남지만 젊은 세대의 관심은 적다"),
    ("B", "새터의 이야기를 먼저 쓴다", "정체성이 빨리 서지만 뿌리가 옅어진다"),
], "A", False), births=220, natural=0.015, society=(0.77, 0.77))

seg(34.5, [
    (33.5, "사건", "숨 공장 착공", "첫터 남쪽 평원에 대기 개조 공장 '숨'을 짓기 시작했다.", ["sum-plant"], None),
    (34.2, "추세", "산업 두 배 주기 4년", "산업 성장이 느려져 두 배가 되는 데 4년이 걸린다. 병목은 에너지가 아니라 사람이다.", [], None),
], ("숨 공장의 규모를 어떻게 할 것인가?", "중대", [
    ("A", "100년 계획으로 천천히", "기후 충격이 작다"),
    ("B", "50년 계획으로 빠르게", "산소 대기가 빨리 오지만 날씨가 거칠어진다"),
], "A", False), births=240, natural=0.016, society=(0.76, 0.8))

seg(36.8, [
    (35.4, "지구 소식", "씨앗선 소식", "지구에서 보낸 씨앗선 한 척이 다른 별에 도착했다는 소식이 왔다. 우리만 있는 것이 아니다.", [], None),
    (36.5, "사건", "물마루 학교", "물마루에 바다 생태 학교가 생겼다. 학생은 140명이다.", ["mulmaru"], None),
], ("다른 개척지에 연락할 것인가?", "일상", [
    ("A", "지구를 거쳐 인사를 보낸다", "답은 수십 년 뒤에 온다"),
    ("B", "아직은 하지 않는다", "에너지를 아낀다"),
], "A", False), births=240, natural=0.016, society=(0.79, 0.82))

seg(38.6, [
    (37.3, "사건", "푸른 바다", "북쪽 바다 전체가 미생물로 푸르게 변했다. 대기 산소가 처음으로 측정되었다(0.01%).", ["mulmaru"], None),
    (38.0, "이정표", "숨 2차 표결", "대기 개조 '숨'이 74% 찬성으로 최종 통과했다.", ["chutter", "mulmaru"], None),
], ("숨 가동 전에 무엇을 더 할 것인가?", "중대", [
    ("A", "기후 모형을 10년 더 다듬는다", "늦지만 안전하다"),
    ("B", "준비된 대로 가동한다", "계획대로 간다"),
], "B", False), births=240, natural=0.016, society=(0.8, 0.82))

seg(40.9, [
    (40.0, "이정표", "숨 가동", "숨 공장이 산소를 만들기 시작했다. 오존층이 생기기까지 20년이 넘게 걸린다.", ["sum-plant"],
     {"category": "거의확실", "value": 0.33, "result": "성공"}),
    (40.4, "개입", "관전자의 방향 개입", "관전자가 '성간 탐사'를 지시했다. 디딤 궤도에 탐사선 조선소를 짓는다.", ["didim-base"], None),
], ("탐사선을 어디로 보낼 것인가?", "중대", [
    ("A", "가장 가까운 별 너울(8.7광년)", "다음 개척지 후보를 먼저 살핀다"),
    ("B", "지구 쪽으로", "지구와의 통신을 중계한다"),
], "A", False), births=240, natural=0.016, society=(0.81, 0.84))

seg(42.7, [
    (42.0, "사건", "디딤 조선소", "디딤 궤도에 성간 탐사선 조선소를 세웠다. 첫돌의 금속을 받아 쓴다.", ["shipyard"], None),
    (42.5, "추세", "숨의 첫 해", "대기 산소가 0.1%가 되었다. 하늘색이 조금 옅어졌다.", ["sum-plant"], None),
], ("조선소 인력을 어떻게 모을 것인가?", "일상", [
    ("A", "자원자만 받는다", "사기는 높지만 느리다"),
    ("B", "순번제로 돌린다", "빠르지만 불만이 생긴다"),
], "A", False), births=240, natural=0.016, society=(0.8, 0.83))

seg(44.9, [
    (43.4, "탄생·사망", "두 번째 세대", "새터 태생 부모에게서 태어난 아이가 처음으로 1,000명을 넘었다.", ["chutter", "mulmaru"], None),
    (44.3, "사건", "탐사선 시험", "탐사선의 레이저 돛을 시험했다. 불씨 집광 기지가 빔을 쏜다.", ["shipyard", "bulssi-solar"],
     {"category": "유력", "value": 0.63, "result": "성공"}),
], ("탐사선에 무엇을 실을 것인가?", "중대", [
    ("A", "관측 장비만", "가볍고 빠르다"),
    ("B", "관측 장비와 씨앗 패키지", "도착하면 기지를 짓지만 느리다"),
], "B", False), births=240, natural=0.017, society=(0.8, 0.84))

seg(46.8, [
    (46.0, "이정표", "성간 탐사선 발사", "탐사선 '첫눈'이 너울을 향해 떠났다. 속도는 광속의 12%, 도착까지 약 73년이다.", ["shipyard"], None),
    (46.6, "사건", "발사 축제", "첫터와 물마루가 함께 발사 축제를 열었다. 도착 후 처음 생긴 명절이다.", ["chutter", "mulmaru"], None),
], ("이 날을 명절로 정할 것인가?", "일상", [
    ("A", "'첫눈의 날'로 정한다", "공동체 결속이 오른다"),
    ("B", "도착일을 계속 유일한 명절로 둔다", "전통이 유지된다"),
], "A", False), births=240, natural=0.017, society=(0.84, 0.88))

seg(48.9, [
    (47.5, "사건", "보존파의 귀환", "숨이 바꾼 하늘을 두고 보존파가 다시 목소리를 냈다. 남쪽 바다를 손대지 말자는 청원이 나왔다.", [], None),
    (48.5, "지구 소식", "지구의 침묵", "지구 방송이 1년째 오지 않는다. 13년 전에 무슨 일이 있었는지 알 수 없다.", [], None),
], ("남쪽 바다 보호 청원을 받을 것인가?", "비가역", [
    ("A", "남쪽 바다를 영구 보호 구역으로 정한다", "새터의 일부가 처음 모습 그대로 남는다"),
    ("B", "청원을 거절한다", "개조가 빠르지만 갈등이 깊어진다"),
], "A", False), births=240, natural=0.017, society=(0.79, 0.82))

seg(51.0, [
    (49.6, "사건", "등대의 노후", "등대의 주 연산 장치가 처음으로 고장 났다. 예비 장치로 넘어갔다.", [],
     {"category": "유력", "value": 0.71, "result": "성공"}),
    (50.5, "추세", "인구 5,500명", "깨어 있는 인구가 5,500명을 넘었다. 원래 개척민은 열에 하나도 안 된다.", ["chutter", "mulmaru"], None),
], ("등대를 어떻게 할 것인가?", "중대", [
    ("A", "같은 설계로 다시 만든다", "익숙하고 안전하다"),
    ("B", "판단도 하는 새 AI를 만든다", "능력은 크지만 씨앗 규약을 고쳐야 한다"),
], "A", False), births=240, natural=0.017, society=(0.8, 0.8))

seg(53.2, [
    (51.8, "사건", "지구 소식 재개", "지구 방송이 다시 잡혔다. 태양 플레어로 송신소가 오래 멈췄었다고 한다.", [], None),
    (52.7, "추세", "미르 채집 확대", "미르 채집 기지가 세 곳으로 늘었다. 물과 질소가 남는다.", ["mir-gas"], None),
], ("남는 질소를 어디에 쓸 것인가?", "일상", [
    ("A", "숨에 보내 대기를 두껍게 한다", "기압이 오른다"),
    ("B", "자갈띠 거주 구역 건설에 쓴다", "우주 거주가 앞당겨진다"),
], "B", False), births=240, natural=0.017, society=(0.82, 0.83))

seg(55.1, [
    (53.9, "사건", "첫 우주 태생", "디딤 조선소에서 처음으로 아이가 태어났다. 0.1G에서 자랄 아이를 두고 논쟁이 일었다.", ["shipyard"], None),
    (54.6, "결정", "중력 규칙", "어린이는 해마다 6개월 이상 1G에서 지내도록 정했다.", [], None),
], ("우주 거주를 넓힐 것인가?", "중대", [
    ("A", "회전 거주 구역을 짓는다", "우주 인구가 늘 수 있다"),
    ("B", "우주에는 일하는 사람만 둔다", "새터 중심이 유지된다"),
], "A", False), births=240, natural=0.017, society=(0.81, 0.83))

seg(57.4, [
    (56.0, "사건", "줄어드는 개척민", "도착 때 깨어난 493명 가운데 약 100명만 남았다. 모두 여든을 넘겼다.", ["chutter"], None),
    (56.9, "추세", "산소 2%", "대기 산소가 2%를 넘었다. 아직 숨을 쉴 수는 없다.", ["sum-plant"], None),
], ("마지막 개척민들에게 무엇을 부탁할 것인가?", "일상", [
    ("A", "씨앗 규약 개정 위원회를 맡긴다", "경험이 법에 남는다"),
    ("B", "쉬게 한다", "세대 교체가 빨라진다"),
], "A", False), births=240, natural=0.017, society=(0.8, 0.8))

seg(59.6, [
    (58.2, "결정", "씨앗 규약 개정", "비가역 조치의 표결 간격을 10년에서 7년으로 줄였다.", [], None),
    (59.0, "지구 소식", "다른 개척지의 답", "23년 전 보낸 인사에 다른 개척지가 답했다. 그쪽은 인구 2만 명이라고 한다.", [], None),
], ("다른 개척지와 무엇을 나눌 것인가?", "일상", [
    ("A", "설계도와 생태 기록을 나눈다", "서로 빨라진다"),
    ("B", "인사만 주고받는다", "조심스럽다"),
], "A", False), births=240, natural=0.017, society=(0.82, 0.84))

seg(62.0, [
    (60.0, "개입", "관전자의 방향 개입", "관전자가 '새터 기후 안정'을 지시했다. 숨의 속도를 10년 동안 늦춘다.", ["sum-plant"], None),
    (61.2, "사건", "첫 비구름", "숨 이후 처음으로 거대한 비구름대가 생겼다. 물마루가 3주 동안 비에 잠겼다.", ["mulmaru"],
     {"category": "반반", "value": 0.52, "result": "실패"}),
], ("물마루를 어떻게 할 것인가?", "중대", [
    ("A", "고지대로 옮긴다", "안전하지만 연구 시설을 다시 지어야 한다"),
    ("B", "방파제를 쌓고 머문다", "비용이 크지만 마을이 남는다"),
], "B", False), births=240, natural=0.017, society=(0.78, 0.79))

seg(64.0, [
    (62.7, "이정표", "오존층 형성", "새터 상공에 얇은 오존층이 생겼다. 자외선이 절반으로 줄었다.", ["sum-plant"], None),
    (63.5, "사건", "맨손의 바다", "물마루 아이들이 보호복 없이 바닷물에 손을 담갔다. 아직 마스크는 벗을 수 없다.", ["mulmaru"], None),
], None, births=240, natural=0.017, society=(0.85, 0.9))


# ---------------------------------------------------------------- 상태 계산
DRONES = [(0, 240), (1, 3000), (3, 3e4), (8, 5e5), (20, 5e6), (40, 3e7), (64, 1e8)]
LOSS_FRACTION = 0.04  # 송전·변환 손실


def ramp(t, t0, t1):
    """t0에서 0, t1에서 1"""
    if t <= t0:
        return 0.0
    if t >= t1:
        return 1.0
    return (t - t0) / (t1 - t0)


def energy_use_shares(t):
    life = 0.40 * (1 - ramp(t, 0, 8)) + 0.03
    w = {
        "생명유지·생활": life,
        "제조": 0.35,
        "채굴·정제": 0.20 + 0.10 * ramp(t, 3, 10),
        "발사·추진": 0.12 * ramp(t, 3.4, 6) + 0.10 * ramp(t, 42, 46),
        "연구·연산": 0.05 + 0.04 * ramp(t, 10, 30),
        "대기 개조": 0.15 * ramp(t, 33.5, 40),
    }
    tot = sum(w.values())
    return {k: v / tot for k, v in w.items() if v > 0}


def resource_use_shares(t):
    w = {
        "제조 원료": 0.55,
        "기반시설 건설": 0.30,
        "생명유지·식량": 0.15 * (1 - ramp(t, 0, 10)) + 0.02,
        "대기 개조": 0.10 * ramp(t, 33.5, 40),
        "선박": 0.08 * ramp(t, 42, 45),
    }
    tot = sum(w.values())
    return {k: v / tot for k, v in w.items() if v > 0}


def industry_use_shares(t):
    w = {
        "설비 복제": 0.45 * (1 - 0.5 * ramp(t, 10, 40)),
        "기반시설 건설": 0.25,
        "드론 제작": 0.10,
        "거주·생활": 0.08 + 0.06 * ramp(t, 10, 40),
        "대기 개조 설비": 0.10 * ramp(t, 33.5, 40),
        "선박·탐사선": 0.12 * ramp(t, 42, 46),
    }
    tot = sum(w.values())
    return {k: v / tot for k, v in w.items() if v > 0}


# 용도 → 그 용도를 쓰는 거주지(가중치 기준)
ENERGY_USE_SITES = {
    "생명유지·생활": "pop",
    "제조": "iw",
    "채굴·정제": "rw",
    "발사·추진": {"didim-base": 3, "shipyard": 2},
    "연구·연산": {"chutter": 2, "mulmaru": 3},
    "대기 개조": {"sum-plant": 1},
}
IND_USE_SITES = {
    "설비 복제": "iw",
    "기반시설 건설": "iw",
    "드론 제작": "iw",
    "거주·생활": "pop",
    "대기 개조 설비": {"sum-plant": 1},
    "선박·탐사선": {"shipyard": 1},
}
RES_USE_SITES = {
    "제조 원료": "iw",
    "기반시설 건설": "iw",
    "생명유지·식량": "pop",
    "대기 개조": {"sum-plant": 1},
    "선박": {"shipyard": 1},
}


def g3(x):
    return float(f"{x:.3g}")


def allocate(total, rule, active, pops):
    """total을 규칙에 따라 거주지에 나눈다. 반환: {site_id: 값}"""
    if rule == "pop":
        weights = {sid: p for sid, p in pops.items() if p > 0}
    elif rule in ("iw", "rw"):
        weights = {s["id"]: s[rule] for s in active if s[rule] > 0}
    else:
        weights = {sid: w for sid, w in rule.items() if any(s["id"] == sid for s in active)}
    tot = sum(weights.values())
    if tot <= 0:
        return {}
    return {sid: total * w / tot for sid, w in weights.items()}


def state_at(t, pop: Pop, society):
    p = pop.snapshot()
    awake = p["adults"] + p["children"] + p["elderly"]
    active = [s for s in SITES if s["year"] <= t + 1e-9]
    ids = [s["id"] for s in active]
    crew = {s["id"]: crew_at(s["id"], t) for s in active if s["id"] in CREW}
    rest = awake - sum(crew.values())
    mul_share = min(0.35, 0.08 + (t - 10.0) * 0.012) if t >= 10.0 else 0.0
    mul = int(round(rest * mul_share)) if "mulmaru" in ids else 0
    pops = {sid: crew.get(sid, 0) for sid in ids}
    pops["chutter"] = rest - mul
    if "mulmaru" in ids:
        pops["mulmaru"] = mul

    # 생산
    total_e = interp(ENERGY, t, log=True)
    surface_e = min(total_e, SURFACE_CAP)
    space_e = max(0.0, total_e - surface_e)
    surf = [s for s in active if s["zone"] == "surface"]
    spc = [s for s in active if s["zone"] == "space"]
    ew_s = sum(s["ew"] for s in surf) or 1
    ew_p = sum(s["ew"] for s in spc) or 1
    e_prod = {}
    for s in active:
        if s["zone"] == "surface":
            e_prod[s["id"]] = surface_e * s["ew"] / ew_s
        else:
            e_prod[s["id"]] = space_e * s["ew"] / ew_p if space_e > 0 else 0.0
    # 우주 발전이 시작되기 전에는 지표가 모두 만든다
    if space_e <= 0:
        e_prod = {k: (v if any(x["id"] == k and x["zone"] == "surface" for x in active) else 0.0) for k, v in e_prod.items()}
    total_e = sum(e_prod.values())

    res = interp(PRODUCTION, t, log=True)
    rw = sum(s["rw"] for s in active) or 1
    r_prod = {s["id"]: res * s["rw"] / rw for s in active}

    ind_out = res * 0.6
    iw = sum(s["iw"] for s in active) or 1
    i_out = {s["id"]: ind_out * s["iw"] / iw for s in active}
    industry = interp(PRODUCTION, t, log=True) * 0.8

    drones_total = interp(DRONES, t, log=True)
    dw = {s["id"]: s["iw"] + s["rw"] * 1.5 for s in active}
    dws = sum(dw.values()) or 1

    # 소비: 용도별 합 → 거주지에 배분
    used_e = total_e * (1 - LOSS_FRACTION)
    e_use_cat = {k: used_e * v for k, v in energy_use_shares(t).items()}
    e_use_cat = {k: v for k, v in e_use_cat.items() if k not in ("발사·추진", "대기 개조") or allocate(1, ENERGY_USE_SITES[k], active, pops)}
    # 쓸 곳이 없는 용도의 몫은 제조로 돌린다
    lost = used_e - sum(e_use_cat.values())
    e_use_cat["제조"] = e_use_cat.get("제조", 0) + lost
    e_use = {sid: 0.0 for sid in ids}
    for cat, v in e_use_cat.items():
        for sid, x in allocate(v, ENERGY_USE_SITES[cat], active, pops).items():
            e_use[sid] += x
    e_use_cat["송전·변환 손실"] = total_e * LOSS_FRACTION

    used_r = res * 0.97  # 3%는 비축
    r_use_cat = {k: used_r * v for k, v in resource_use_shares(t).items()}
    r_use_cat = {k: v for k, v in r_use_cat.items() if allocate(1, RES_USE_SITES[k], active, pops)}
    r_use_cat["제조 원료"] += used_r - sum(r_use_cat.values())
    r_use = {sid: 0.0 for sid in ids}
    for cat, v in r_use_cat.items():
        for sid, x in allocate(v, RES_USE_SITES[cat], active, pops).items():
            r_use[sid] += x
    r_use_cat["비축"] = res - used_r

    i_use_cat = {k: ind_out * v for k, v in industry_use_shares(t).items()}
    i_use_cat = {k: v for k, v in i_use_cat.items() if allocate(1, IND_USE_SITES[k], active, pops)}
    i_use_cat["설비 복제"] += ind_out - sum(i_use_cat.values())
    i_use = {sid: 0.0 for sid in ids}
    for cat, v in i_use_cat.items():
        for sid, x in allocate(v, IND_USE_SITES[cat], active, pops).items():
            i_use[sid] += x

    sites = []
    for s in active:
        sid = s["id"]
        sites.append({
            "id": sid, "name": s["name"], "body": s["body"], "kind": s["kind"],
            **({"orbital": True} if s["orbital"] else {}),
            **({"feature": s["feature"]} if s.get("feature") else {}),
            "population": pops.get(sid, 0),
            "drones": int(round(drones_total * dw[sid] / dws)),
            "energyProdW": g3(e_prod[sid]), "energyUseW": g3(e_use[sid]),
            "resProdTpy": g3(r_prod[sid]), "resUseTpy": g3(r_use[sid]),
            "indOutTpy": g3(i_out[sid]), "indUseTpy": g3(i_use[sid] * 0.999), "industryT": g3(industry * s["iw"] / iw),
            "note": s["note"],
        })
    flows = [{"from": f["frm"], "to": f["to"], "kind": f["kind"], "scale": f["scale"]}
             for f in FLOWS if f["year"] <= t + 1e-9]
    return {
        "population": p,
        "vital": pop.vital_snapshot(),
        "drones": sum(x["drones"] for x in sites),
        "energyW": g3(sum(x["energyProdW"] for x in sites)),
        "productionTpy": g3(sum(x["resProdTpy"] for x in sites)),
        "industryOutTpy": g3(sum(x["indOutTpy"] for x in sites)),
        "industryT": g3(sum(x["industryT"] for x in sites)),
        "energyUse": {k: g3(v * 0.999) for k, v in e_use_cat.items() if v > 0},
        "resourceUse": {k: g3(v * 0.999) for k, v in r_use_cat.items() if v > 0},
        "industryUse": {k: g3(v * 0.999) for k, v in i_use_cat.items() if v > 0},
        "society": {"cohesion": society[0], "morale": society[1]},
        "sites": sites,
        "flows": flows,
    }


def main():
    pop = Pop()
    initial = state_at(0.0, pop, (0.8, 0.7))
    segments = []
    start_y = 0.0
    births = 0
    natural = 0.0
    for i, sg in enumerate(S):
        # 출산 정책은 바뀔 때까지 이어진다. 첫 출산은 3.2년(인공자궁 가동 + 9개월)
        if sg["births"] is not None:
            births = sg["births"]
        if sg["natural"] is not None:
            natural = sg["natural"]
        end_y = sg["end"]
        # 구간 안을 걸으며 출산 정책 적용(첫 출산은 3.2년부터)
        while pop.t < end_y - 1e-9:
            nxt = min(end_y, pop.t + 0.02)
            pop.births_rate = births if pop.t >= 3.2 else 0
            pop.natural_rate = natural
            pop.step(nxt - pop.t)
        st = state_at(end_y, pop, sg["society"])
        evs = []
        for (y, kind, title, text, sites, roll) in sg["events"]:
            ev = {"day": d(y), "kind": kind, "title": title, "text": text}
            if sites:
                ev["sites"] = sites
            if roll:
                ev["roll"] = roll
            evs.append(ev)
        seg_obj = {"index": i, "startDay": d(start_y), "endDay": d(end_y), "events": evs, "endState": st, "model": "샘플(수작성)"}
        if sg["choice"]:
            q, w, opts, chosen, auto = sg["choice"]
            seg_obj["choice"] = {
                "question": q, "weight": w,
                "options": [{"id": a, "label": b, "hint": c} for a, b, c in opts],
                "chosen": chosen, "auto": auto,
            }
        segments.append(seg_obj)
        start_y = end_y

    rec = {
        "format": "seedship-play",
        "formatVersion": 3,
        "id": "sample-keiron-64",
        "title": "케이론 개척: 첫 64년 (샘플)",
        "status": "finished",
        "createdAt": "2026-11-30T00:00:00Z",
        "settings": {"optionCount": "2-3", "segmentYears": [1, 3], "maxYears": 400},
        "start": {
            "shipName": "씨앗호",
            "departureAD": 2070,
            "voyageYears": 198,
            "distanceLy": 11.9,
            "arrivalDate": "2268-09-14",
            "grade": "보통의 개척",
            "arrivalLuck": "보통",
            "situation": "정상 계획 출발",
            "summary": "2070년 출발, 198년 항해. 동면인 500명, 배아 2만 개, 인공자궁 40기, 프린터 2기, 드론 240기.",
        },
        "system": SYSTEM,
        "initialState": initial,
        "segments": segments,
        "ending": {
            "type": "샘플 끝",
            "title": "오존의 해",
            "text": "도착 64년 만에 새터 하늘에 오존층이 생겼다. 이 샘플은 여기서 끝나지만, 이야기는 마스크를 벗는 날을 향해 이어진다.",
        },
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(rec, ensure_ascii=False, indent=1), encoding="utf-8")
    last = segments[-1]["endState"]
    print(f"구간 {len(segments)}개, 사건 {sum(len(s['events']) for s in segments)}개 → {OUT}")
    print("마지막 인구:", last["population"], "에너지:", last["energyW"])


if __name__ == "__main__":
    main()
