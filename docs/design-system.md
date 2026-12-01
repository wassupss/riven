# riven 디자인 시스템

riven의 화면을 같은 규칙으로 그리기 위한 기준입니다. 새 화면을 만들거나 기존 화면을 고칠 때 이 문서를 먼저 봅니다. 색, 간격, 모서리, 글자 크기는 모두 토큰(`var(--…)`)으로만 씁니다.

## 1. 토큰

토큰은 `web/src/styles.css`의 `:root`에 있습니다. 테마(`state/themes.ts`)가 `--bg`, `--fg`, `--accent` 등을 실행 중에 바꾸므로, 토큰 이름은 그대로 두고 값만 쓰는 것이 원칙입니다.

| 용도 | 토큰 | 메모 |
| --- | --- | --- |
| 바탕 | `--bg`, `--bg-2`, `--bg-3` | 본문, 크롬(사이드바, 헤더), 올라온 면 |
| 글자 | `--fg`, `--fg-dim` | 본문과 보조 글 |
| 기본 행동 | `--primary`, `--primary-fg`, `--primary-hover` | 중립색 채움(shadcn 기본 버튼과 같은 역할) |
| 강조 | `--accent`, `--accent-muted`, `--accent-border` | 키보드 포커스와 주의가 필요한 상태에만. 선택 표시와 제출 버튼에는 쓰지 않습니다(1.2) |
| AI 표시 | `--accent-2` | 에이전트 기능 표시에만 |
| 상태 | `--success`, `--warning`, `--danger`, `--info` | 의미가 있을 때만 |
| 테두리 | `--edge`, `--edge-strong`, `--hairline` | 컨트롤 테두리, 구분선 |
| 마우스 올림 | `--hover`, `--hover-strong`, `--press` | 배경 변화 |
| 모서리 | `--radius-xs`(4) `--radius-sm`(6) `--radius-md`(8) `--radius-lg`(10) `--radius-xl`(14) | 하나의 `--radius`(10px)에서 계산. 쓰임은 아래 1.1 |
| 독 간격 | `--dock-gap` (8px) | 독 카드 둘레와 카드 사이. `Workbench.tsx`의 `rivenTheme.gap`과 같은 값 |
| 글자 크기 | `--text-2xs`(10) `--text-xs`(11) `--text-sm`(12) `--text-md`(12) | 본문은 12px |
| 높이 | `--ctl-h` (30px) | 입력, 버튼, 선택 상자의 공통 높이 |
| 그림자 | `--lift`, `--elevation-card`, `--elevation-float` | 떠 있는 면만 그림자 |
| 움직임 | `--ease-out-expo`, `--dur-fast`(110ms), `--dur-med`, `--dur-slow` | |

규칙:
- 색을 직접 쓰지 않습니다. `#…`, `rgb(…)`는 토큰을 만들 때만 씁니다. 펫 팔레트, 브랜드 로고처럼 데이터인 색은 예외입니다.
- 강조색은 한 화면에서 가장 중요한 한 곳에만 씁니다.
- 보조 글은 `opacity`로 흐리게 하지 말고 `--fg-dim`을 씁니다.
- 좌측 색 막대, 그라데이션, 글로우, 장식 아이콘은 쓰지 않습니다.

### 1.1 모서리 단계

모서리는 바깥에서 안으로 한 단계씩 줄입니다. 안쪽 요소의 모서리가 바깥보다 크거나 같으면 안 됩니다. `border-radius`에 숫자를 직접 쓰지 않습니다.

| 단계 | 토큰 | 쓰는 곳 |
| --- | --- | --- |
| 창에 뜨는 면 | `--radius-xl` (14) | 모달, 큰 떠 있는 카드 |
| 패널 | `--radius-lg` (10) | 독 카드, 채팅 입력 상자, 메뉴 |
| 행과 입력 | `--radius-md` (8) | 사이드바 카드와 행, 입력, 선택 상자 |
| 컨트롤 | `--radius-sm` (6) | 버튼, 독 탭, 칩 |
| 작은 표시 | `--radius-xs` (4) | 배지, 탭 닫기 버튼 |
| 알약 | `--radius-full` | 상태 알약, 아바타 |

### 1.2 선택과 포커스

선택된 것과 포커스된 것은 다르게 그립니다.

- 선택(활성 탭, 고른 옵션, 열린 워크스페이스, 현재 메뉴 항목, 목록에서 고른 행): 한 단계 올린 면 `--bg-3`과 `--edge` 선. 글자는 `--fg`. 강조색을 쓰지 않습니다.
- 포커스(키보드가 있는 독 카드, 입력 중인 필드): `--accent` 선 또는 포커스 링. 독 카드의 선은 옅게(58%) 씁니다.
- 밑줄 탭(패널 안의 보기 전환)은 `--fg` 밑줄입니다.

이렇게 하면 한 화면에서 강조색은 "지금 키보드가 있는 곳" 하나만 가리킵니다. 예외는 데이터 격자의 셀 선택(`dbx-grid-td.sel`)과 펫 제작기입니다.

### 1.3 빈 상태

목록이 비어 있으면 `dlg-empty`(아이콘, 무엇이 없는지, 무엇을 하는 곳인지, 버튼 하나)를 씁니다. 예약 작업 대화상자와 예약 패널이 그 예입니다. 사이드바는 `ws-empty`입니다.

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
  - 독(`styles.css`의 dock chrome 구간): 그룹 하나가 카드 하나입니다. 탭 줄이 카드의 머리(`--bg-2`, 본문 종류와 무관)이고 그 아래가 패널 본문입니다. 카드는 `--radius-lg`, 가장자리는 `--edge` 1px 안쪽 선입니다. 독은 정수 픽셀에서 시작하도록 맞춥니다(`Workbench.tsx`의 `snap`, `--dock-snap-x/y`): 소수점 위치에서는 선 굵기가 변마다 달라지고, 테두리(border)로 그리면 둥근 모서리 접합부가 패여 보입니다. 카드 자체는 사각입니다(`border-radius: 0`): dockview가 카드에 클립을 걸기 때문에 카드를 둥글게 하면 그 클립이 모서리에서 선을 깎아 얇아 보입니다. 둥근 모양은 선과 본문이 냅니다. 카드 둘레와 사이는 모두 `--dock-gap`입니다(사이 간격은 dockview의 `gap`이라 중첩 분할에서도 같습니다). 포커스 그룹은 가장자리 선의 색만 `--accent` 58%로 바뀝니다. 두께와 다른 표시는 그대로입니다. 완료 링이 보이는 카드는 포커스 색을 내려놓습니다(`components/DoneRing.tsx`가 그룹에 `data-rings`를 답니다): 두 선이 같은 변을 달리므로 할 말이 있는 링만 남깁니다. 탭은 머리 안의 알약(`--radius-sm`)이고, 활성 탭은 `--bg-3` 채움과 `--edge` 선입니다. 포커스 없는 그룹의 활성 탭은 선 없이 옅은 채움만 남습니다. 머리 오른쪽 끝에는 활성 패널이 실행되는 폴더(`dock/GroupMeta.tsx`, 터미널과 채팅만)가 나옵니다. 루트가 여럿인 워크스페이스에서는 머리 오른쪽 폴더 대신 탭 제목 옆에 루트 이름 뱃지(`riven-tab-root`)가 붙고, 사이드바 카드는 이름 아래에 루트 뱃지를 보여줍니다(뱃지를 누르면 그 루트의 상세가 아래로 열립니다). 패널 안의 탭 줄(편집기 `file-tabs`, 브라우저 `browser-tabs`)도 독 탭과 같은 알약입니다: `--bg-2` 줄, 열린 탭은 `--bg-3`와 `--edge` 선. 사이드바 목록 위에는 상태별 개수가 필터로 나옵니다(`rail-filter`, 진행 중인 것이 있을 때만). 패널 본문 안에 따로 머리 줄을 두지 않습니다. 사이드바 접기 버튼은 사이드바 머리 오른쪽에 있고, 사이드바가 숨겨졌을 때만 독 상단 막대 왼쪽에 나옵니다. 완료 링은 카드 전체 둘레(머리 포함)를 돌며 네 모서리를 따릅니다. 본문은 그룹 밖 레이어에 그려져 위쪽이 각지므로 `DoneRing`이 링을 그룹 요소 안에 넣습니다.
  - CLI 챗 모드와 모델: 헤더 드롭다운은 실행 중인 CLI의 설정 파일(`clichat:defaults`)을 따라 표시합니다. 저장된 값은 한 번 지워졌고, 헤더에서 고른 값은 그 패널에만 적용됩니다
  - 사이드바(왼쪽 고정 영역): shadcn 사이드바 구조. 맨 위는 목록 이름 줄(`rail-label`)이고 오른쪽 끝의 + 가 워크스페이스 추가입니다. 가운데는 워크스페이스 목록, 맨 아래(`rail-foot`)는 예약 작업처럼 앱 전체에 속한 줄입니다. 워크스페이스는 그룹입니다. 카드(`cardSurface`, 활성은 `--bg-3` 면과 `--edge` 선)는 이름을 가집니다. 폴더가 하나면 저장소 그림과 브랜치 줄(±변경 수)을 보입니다. 폴더가 여럿이면 아이콘은 워크스페이스 고유의 글리프이고, 이름 줄 오른쪽의 개수 배지(`ws-roots-badge`, 예전 워크트리 배지와 같은 모양)를 누르면 루트 목록이 이름 아래에 펼쳐집니다. 루트 줄(`ws-root`)은 채팅 줄보다 들여쓰기를 덜 합니다. 패널은 사이드바에서 만들지 않고, 빠른 패널 메뉴와 빈 패널에서 루트를 골라 만듭니다. 들여쓰기 트리 선, ㄴ 마크, 바탕(tray), 저장소별 묶음 틀은 쓰지 않습니다.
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
