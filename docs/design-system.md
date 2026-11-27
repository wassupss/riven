# riven 디자인 시스템

riven의 화면을 같은 규칙으로 그리기 위한 기준입니다. 새 화면을 만들거나 기존 화면을 고칠 때 이 문서를 먼저 봅니다. 색, 간격, 모서리, 글자 크기는 모두 토큰(`var(--…)`)으로만 씁니다.

## 1. 토큰

토큰은 `src/renderer/src/styles.css`의 `:root`에 있습니다. 테마(`state/themes.ts`)가 `--bg`, `--fg`, `--accent` 등을 실행 중에 바꾸므로, 토큰 이름은 그대로 두고 값만 쓰는 것이 원칙입니다.

| 용도 | 토큰 | 메모 |
| --- | --- | --- |
| 바탕 | `--bg`, `--bg-2`, `--bg-3` | 본문, 크롬(사이드바, 헤더), 올라온 면 |
| 글자 | `--fg`, `--fg-dim` | 본문과 보조 글 |
| 기본 행동 | `--primary`, `--primary-fg`, `--primary-hover` | 중립색 채움(shadcn 기본 버튼과 같은 역할) |
| 강조 | `--accent`, `--accent-muted`, `--accent-border` | 포커스, 선택, 현재 상태에만. 제출 버튼에는 쓰지 않습니다 |
| AI 표시 | `--accent-2` | 에이전트 기능 표시에만 |
| 상태 | `--success`, `--warning`, `--danger`, `--info` | 의미가 있을 때만 |
| 테두리 | `--edge`, `--edge-strong`, `--hairline` | 컨트롤 테두리, 구분선 |
| 마우스 올림 | `--hover`, `--hover-strong`, `--press` | 배경 변화 |
| 모서리 | `--radius-xs`(4) `--radius-sm`(6) `--radius-md`(8) `--radius-lg`(10) `--radius-xl`(14) | 하나의 `--radius`에서 계산 |
| 글자 크기 | `--text-2xs`(10) `--text-xs`(11) `--text-sm`(12) `--text-md`(12) | 본문은 12px |
| 높이 | `--ctl-h` (30px) | 입력, 버튼, 선택 상자의 공통 높이 |
| 그림자 | `--lift`, `--elevation-card`, `--elevation-float` | 떠 있는 면만 그림자 |
| 움직임 | `--ease-out-expo`, `--dur-fast`(110ms), `--dur-med`, `--dur-slow` | |

규칙:
- 색을 직접 쓰지 않습니다. `#…`, `rgb(…)`는 토큰을 만들 때만 씁니다. 펫 팔레트, 브랜드 로고처럼 데이터인 색은 예외입니다.
- 강조색은 한 화면에서 가장 중요한 한 곳에만 씁니다.
- 보조 글은 `opacity`로 흐리게 하지 말고 `--fg-dim`을 씁니다.
- 좌측 색 막대, 그라데이션, 글로우, 장식 아이콘은 쓰지 않습니다.

## 2. 공통 컴포넌트

공통 컴포넌트는 `src/renderer/src/components/ui/`에 있습니다. shadcn/ui 구조를 따르고, 스타일은 riven 토큰으로 만듭니다. 새 화면은 이것을 먼저 씁니다.

| 컴포넌트 | 파일 | 쓰는 곳 |
| --- | --- | --- |
| `Button` (`variant`: default, primary, ghost; `size`: default, sm) | `button.tsx` | 모든 버튼. primary는 중립색 채움 |
| `Input`, `Textarea`, `Switch`, `Select`, `Segmented` | `input.tsx` 등 | 폼 컨트롤. `Controls.tsx`가 공통 진입점 |
| `Card` (`CardHeader`, `CardTitle`, `CardContent`, `CardFooter`) | `card.tsx` | 떠 있는 묶음. 권한 카드 등 |
| `Alert` (`variant`: default, warning, destructive) | `alert.tsx` | 노트, 경고, 오류. destructive만 `role="alert"` |
| `Badge` (`variant`: default, warning, destructive) | `badge.tsx` | 상태 표시. 행동이 아님 |
| `Collapsible` | `collapsible.tsx` | 펼치는 행(도구 호출 등). 열림 상태는 `data-state` |
| `Tooltip`, `TooltipProvider` | `tooltip.tsx` | 아이콘 버튼 설명. 반전된 색 |

CLI 채팅 전용 조합은 `dock/panels/clichat/`에 있습니다. `CliNote`(노트 레벨을 Alert 종류로 바꿈)가 그 예입니다.

## 3. 옛 클래스 대응표

옛 클래스는 아직 많이 남아 있습니다. 고칠 때 아래 대응대로 바꿉니다. 새 코드에서는 옛 클래스를 쓰지 않습니다.

| 옛 클래스 | 바꿀 것 |
| --- | --- |
| `.ui-btn`, `.ui-btn-primary`, `.ui-btn-ghost` | `Button` |
| `.btn-small`, `.btn-small.primary` | `Button size="sm"` |
| `.chat-card`, `.chat-card-head` | `Card`, `CardHeader`, `CardTitle` |
| `.ask-inline` | 질문 카드(AI Elements의 Confirmation 패턴과 맞춤) |
| `.cli-chat-note` | `CliNote` 또는 `Alert` |
| `.cli-chat-btn` | `Button size="sm"` (완료) |

## 4. 현재 상태

이 문서를 쓸 때 측정한 값입니다(워크트리 `fix/cli-chat-stream` 기준).

- 적용 완료: CLI 채팅의 버튼, 노트, 권한 카드, 도구 줄(Collapsible), 재시작 배지. primary 버튼 토큰(`--primary`)과 `.btn-small.primary`, `.ui-btn-primary`
- 옛 클래스 사용 횟수(시작 시점): `ask-inline` 56, `set-row` 112, `chip` 108, `ui-btn` 52, `dialog` 42, `ws-card` 57, `chat-card` 23, `btn-small` 10, 모달 오버레이 15
- 하드코딩 색 140곳은 대부분 펫 팔레트와 브랜드 로고 데이터입니다. 토큰 대상이 아닙니다.
- `styles.css`는 약 10,000줄입니다.

## 5. 남은 작업

1. CLI 채팅: 권한 카드를 Confirmation 패턴으로(승인 상태 표시), 추론 블록(Reasoning), 서브에이전트 줄(Subagent), 입력창(Prompt Input)
2. 설정 화면: `set-row`를 공통 행 컴포넌트로
3. 모달 15곳: `Dialog`를 radix 기반 공통 컴포넌트로 옮긴 뒤 교체
4. 사이드바 워크스페이스 카드(`ws-card`)와 칩(`chip`)의 모양을 `Badge`, `Button ghost`로 정리
5. `Tooltip`을 아이콘 전용 버튼에 적용

## 6. 검증

- 테스트: `npx vitest run`
- 타입: `npm run typecheck` (`tsc --noEmit -p .`는 이 프로젝트에서 실제 검사가 아닙니다)
- 렌더러 빌드: `node tauri/build.mjs`, 개발앱은 렌더러를 디스크에서 읽으므로 새로고침으로 반영됩니다
- 잠금 파일: `npx npm@10 ci --dry-run`이 통과해야 합니다(CI는 npm 10 사용)
