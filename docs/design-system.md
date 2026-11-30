# riven 디자인 시스템

riven의 화면을 같은 규칙으로 그리기 위한 기준입니다. 새 화면을 만들거나 기존 화면을 고칠 때 이 문서를 먼저 봅니다. 색, 간격, 모서리, 글자 크기는 모두 토큰(`var(--…)`)으로만 씁니다.

## 1. 토큰

토큰은 `web/src/styles.css`의 `:root`에 있습니다. 테마(`state/themes.ts`)가 `--bg`, `--fg`, `--accent` 등을 실행 중에 바꾸므로, 토큰 이름은 그대로 두고 값만 쓰는 것이 원칙입니다.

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

공통 컴포넌트는 `web/src/components/ui/`에 있습니다. shadcn/ui 구조를 따르고, 스타일은 riven 토큰으로 만듭니다. 새 화면은 이것을 먼저 씁니다.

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

최종 통합 기준. 옛 클래스 사용은 주석과 테스트 문장을 뺀 코드(TS, TSX)에서 셌습니다.

- 공통 컴포넌트로 옮김
  - CLI 채팅: 버튼, 노트(`CliNote`), 권한 확인(`Confirmation`), 추론(`Reasoning`), 서브에이전트 행(`AgentLine`), 입력창, 질문과 메뉴 카드
  - 설정: `SettingsRow`(`components/ui/settings-row.tsx`). 설정 모달 셸은 `Dialog`
  - 모달: `Dialog`(radix, `components/ui/dialog.tsx`). 질문 모달, 펫 제작기(셸만), 패널 배경, 연결, DB 대화상자 등
  - 확인 대화상자(`components/ConfirmDialog.tsx`, `state/confirmDialog.ts`): DB 쓰기 확인처럼 에이전트가 묻는 실행 확인을 `Dialog`로 띄웁니다. 첫 옵션이 주 버튼, 마지막 옵션이 취소입니다. 에이전트 도구 `ask_user`는 없앴습니다(CLI 챗은 CLI 자체 질문을 씀)
  - 런처(빈 패널, `dock/panels/LauncherPanel.tsx`, `styles/launcher.css`): 왼쪽 정렬 헤더, 에이전트는 설명 있는 카드, 패널은 한 줄 칩. 새 빈 패널은 이 형식을 따릅니다
  - 독 포커스 표시: 포커스 그룹은 바깥 가장자리를 두른 사각형 하나(`--accent` 40%)입니다. 안쪽 선은 없습니다. 활성 탭 밑줄(`--accent`)은 포커스 그룹에만, 포커스 없는 그룹은 25% 밑줄. 완료 링이 있는 패널은 링이 테두리를 대신합니다.
  - CLI 챗 모드와 모델: 헤더 드롭다운은 실행 중인 CLI의 설정 파일(`clichat:defaults`)을 따라 표시합니다. 저장된 값은 한 번 지워졌고, 헤더에서 고른 값은 그 패널에만 적용됩니다
  - 사이드바(왼쪽 고정 영역): shadcn 사이드바 구조. 위는 `워크스페이스 추가`와 예약 작업(`rail-menu`), 가운데는 워크스페이스 목록(개수 표시). 아래 영역은 없습니다. 워크스페이스는 그룹입니다. 카드(`cardSurface`, 활성은 강조색 wash)는 자기 아이콘(글리프와 색)과 이름을 가지며 git 정보는 두지 않습니다. 카드 안 이름 줄 아래에는 루트 폴더를 `ws-root` 줄로 보입니다. 줄은 저장소 그림(없으면 폴더 글리프)과 폴더의 마지막 두 단계입니다. 루트가 여러 개면 접힌 상태 한 줄(`ws-roots-meta`)이 첫 루트와 `외 N개`를 보여 주고, 펼치면 전부 나옵니다. 패널은 사이드바에서 만들지 않습니다. 빈 패널(launcher)이 루트가 여러 개면 어느 루트에서 열지 먼저 묻고, 그 뒤에 패널 종류를 고릅니다. 루트 추가와 빼기는 카드의 우클릭 메뉴에서 합니다. 들여쓰기 트리 선, ㄴ 마크, 바탕(tray), 저장소별 묶음 틀은 쓰지 않습니다.
  - 독 패널: 에이전트 그룹, MCP와 모델 카드, 일정, 세션 선택
  - primary 버튼: 중립 토큰 `--primary`
- 옛 CSS 규칙 정리: `ui-btn`, `btn-small`, `ask-inline`, `chat-card`(부분), `ws-card`, `set-*`, `modal-overlay`의 미사용 규칙 70여 개 삭제. 스크립트로 소스에서 쓰이지 않는 규칙만 골랐습니다.
- 아직 남은 옛 이름
  - 질문 모달(`AskUserModal`): 토큰 클래스로 옮김, `askuser-*` 규칙 삭제 완료
  - 상태 표시: `components/ui/status-icon.tsx`의 `StatusIcon` 하나로 통일(사이드바, 터미널·챗 탭, CLI 챗 헤더, 펫 챗). 옛 `tab-dot`, `cli-chat-dot` 규칙 삭제. 신호 생성(Rust 상태 기계, 훅)은 그대로 둠
  - `chat-card` 규칙 일부: `.chat-card .mcp-item.active` 등 독 패널 CSS가 아직 참조
- 하드코딩 색 140곳은 대부분 펫 팔레트와 브랜드 로고 데이터입니다. 토큰 대상이 아닙니다.
- `styles.css`는 약 9,500줄입니다. 나머지 미사용 규칙 가운데 `dv-*`(dockview), `xterm`, `monaco`처럼 라이브러리가 만드는 클래스는 지우지 않았습니다.

## 5. 남은 작업

1. (완료) `askuser-*` 토큰 클래스로 이전
2. 독 패널의 `.chat-card` 의존 규칙을 `Card`로 옮기고 남은 규칙 삭제
3. 펫 제작기 모달: 현재 설정 안의 Radix 모달로 중첩돼 있음. 포커스 가둠과 포인터 잠금이 실제 앱에서 문제 없는지 확인
4. 질문 모달: 만료 상태에서 Esc가 닫히도록 바뀜(의도). 실제 동작 확인
5. 시각 확인: 라이트와 다크 테마, 좁은 패널 폭, 키보드 포커스
6. 미사용 규칙 2차 정리: 라이브러리 접두사(`dv-`, `xterm-`, `monaco-`)를 제외하고 나머지 중 쓰이지 않는 것

## 6. 검증

- 테스트: `npx vitest run`
- 타입: `npm run typecheck` (`tsc --noEmit -p .`는 이 프로젝트에서 실제 검사가 아닙니다)
- 렌더러 빌드: `node tauri/build.mjs`, 개발앱은 렌더러를 디스크에서 읽으므로 새로고침으로 반영됩니다
- 잠금 파일: `npx npm@10 ci --dry-run`이 통과해야 합니다(CI는 npm 10 사용)
