# herdr-config-tj

[English](README.md) | [한국어](README.ko.md)

제 [Herdr](https://herdr.dev) 앱 설정입니다. 레이아웃 하나, 모드 다섯 개, 단축키(macOS)로 이루어져 있습니다.

## 왜 쓰나

- **이미 아는 키.** 단축키가 macOS와 VS Code 습관을 따라서 새로 외울 것이 거의 없습니다. 탭은 `cmd-t` / `cmd-w`, 분할은 `cmd-d`, Files는 `cmd-shift-e`, Changes는 `cmd-shift-g`, 파일 검색은 `cmd-p`, 찾기는 `cmd-f`입니다.
- **마우스 없이 파일과 변경점 보기.** 트리 탐색, 검색, 파일 미리보기, diff 읽기, 변경점에서 해당 파일로 이동까지 Herdr 안에서 키보드만으로 합니다.

### 패널

| 키 | 동작 |
|---|---|
| `cmd-shift-e` | Files 열기/닫기 |
| `cmd-shift-g` | Changes 열기/닫기 |
| `cmd-p` | 검색창에 커서를 둔 채로 Files 열기 |
| `escape` | 한 단계씩 뒤로: 찾기 닫기, 미리보기 나가기, 검색어 지우기, 그다음 패널 닫기 |

### Files

| 키 | 동작 |
|---|---|
| 입력 후 `enter` | 파일 이름과 내용 검색 (`.gitignore` 반영) |
| `up` / `down` | 트리 또는 검색 결과에서 이동 |
| `right` / `left` | 폴더 열기/닫기 |
| `enter` | 파일 미리보기 |
| `up` / `down`, `pageup` / `pagedown`, `home` / `end` | 미리보기 안에서 이동 |
| `left` | 트리 또는 검색 결과로 돌아가기 |
| `cmd-f` | 미리보기 중인 파일에서 찾기. `enter` / `shift-enter`로 다음/이전 |
| `cmd-enter` | 파일 경로를 복사하고 패널 닫기. 에이전트에 바로 붙여넣을 수 있습니다 |

### Changes

| 키 | 동작 |
|---|---|
| `up` / `down` | 변경된 파일을 골라 diff 보기 |
| `cmd-up` / `cmd-down`, `pageup` / `pagedown` | diff 스크롤 |
| `enter` | 보고 있던 줄 위치로 Files에서 파일 열기 |

## 구성

| 경로 | 내용 |
|---|---|
| `layouts/tj-main.json` | 레이아웃. Herdr의 `main`을 복제한 것 |
| `mods/tj-files` | 이름/내용 검색, 키보드 탐색, 파일 내 찾기(`cmd-f`)가 있는 Files 패널 |
| `mods/tj-changes` | Changes 패널. Enter로 `tj-files`에서 파일을 엽니다 |
| `mods/tj-files-toggle`, `mods/tj-changes-toggle` | 키로 패널을 여닫는 모드 |
| `mods/tj-webstorm` | 프로젝트를 WebStorm에서 열고, Cmd-클릭한 파일 경로를 해당 줄에서 엽니다 |
| `keys.json` | 모든 단축키. macOS(`cmd-`) 기준 |

## 설치

Herdr를 한 번 실행해 기본 파일이 생기게 한 뒤 아래를 실행합니다.

```sh
cd ~/.config/herdr-app
git init
git remote add origin https://github.com/te-ing/herdr-config-tj.git
git fetch
git checkout -f main   # 기존 keys.json을 덮어씁니다. 먼저 백업하세요
herdr-app do layout.switch '{"name":"tj-main"}'
```

## 참고

- 모드는 사용자의 컴퓨터에서 프로그램을 실행합니다: `git`, `sh`, `grep`, 그리고 `tj-webstorm`의 `open -na WebStorm.app`.
- `tj-webstorm`은 WebStorm이 설치돼 있어야 합니다. 없다면 레이아웃의 `link_handlers`에서 `tj-webstorm`을, `keys.json`에서 `cmd-shift-o` 키를 지우세요.
- `settings.json`(폰트, 줌)은 포함하지 않았습니다. Herdr 기본값이 적용됩니다.
