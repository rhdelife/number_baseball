# 프로젝트 개요 (Memory Bank)

## 목적
행사·레크레이션용 **4자리 숫자야구** 사회자 단일 화면 앱. 팀이 숫자를 외치면 사회자가 입력·판정한다.

## 기술 스택
- Next.js 14 (App Router), React 18, TypeScript, Tailwind CSS
- 백엔드·DB 없음, 상태는 `useState` + `localStorage` (`teamCount`, `teams`, `log`만 저장)

## 핵심 경로
- `app/page.tsx` — UI, 판정·검증·랜덤 로직, 저장/복원 전부
- `app/layout.tsx` — Jua 폰트, 전역 배경
- `app/globals.css` — Tailwind
- `구현.md` — 구현 상세 요약

## 규칙 요약
- 4자리, 중복 없음, 0 허용
- 스트라이크/볼 판정, 4S = 정답(홈런 모달)
- 활성 팀 간 정답 중복 불가, 랜덤도 중복 없이 생성
- 0S0B → 결과 표기 `OUT`
- 로그 최대 300건, 최신순
- 팀 슬롯 10개 고정, `teamCount`로 활성 구간만 표시

## 실행
```bash
npm install && npm run dev
```
→ `http://localhost:3000`
