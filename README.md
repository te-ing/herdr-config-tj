# herdr-config-tj

[English](README.md) | [한국어](README.ko.md)

My [Herdr](https://herdr.dev) app setup: one layout, five mods and my keys (macOS).

## Why

- **Keys you already know.** Shortcuts follow macOS and VS Code habits, so there is little to learn: `cmd-t` / `cmd-w` for tabs, `cmd-d` to split, `cmd-shift-e` for Files, `cmd-shift-g` for Changes, `cmd-p` to search files, `cmd-f` to find.
- **Files and changes without the mouse.** Browse the tree, search, preview a file, read a diff and jump from a change to its file, all from the keyboard and without leaving Herdr.

### Panels

| Key | What it does |
|---|---|
| `cmd-shift-e` | Open or close Files |
| `cmd-shift-g` | Open or close Changes |
| `cmd-p` | Open Files with the cursor in the search box |
| `escape` | Step back: close find, leave the preview, clear the search, then close the panel |

### Files

| Key | What it does |
|---|---|
| type, `enter` | Search file names and contents (honors `.gitignore`) |
| `up` / `down` | Move through the tree or the search results |
| `right` / `left` | Open or close a folder |
| `enter` | Preview the file |
| `up` / `down`, `pageup` / `pagedown`, `home` / `end` | Move through the preview |
| `left` | Back to the tree or the results |
| `cmd-f` | Find in the previewed file; `enter` / `shift-enter` for next / previous |
| `cmd-enter` | Copy the file's path and close the panel, ready to paste into an agent |

### Changes

| Key | What it does |
|---|---|
| `up` / `down` | Pick a changed file and show its diff |
| `cmd-up` / `cmd-down`, `pageup` / `pagedown` | Scroll the diff |
| `enter` | Open the file in Files at the line in view |

## What's inside

| Path | What it is |
|---|---|
| `layouts/tj-main.json` | The layout, cloned from Herdr's `main` |
| `mods/tj-files` | Files panel with name/content search, keyboard navigation and find-in-file (`cmd-f`) |
| `mods/tj-changes` | Changes panel; Enter opens the file in `tj-files` |
| `mods/tj-files-toggle`, `mods/tj-changes-toggle` | Toggle the panels from a key |
| `mods/tj-webstorm` | Opens the project in WebStorm, and Cmd-clicked file paths at their line |
| `keys.json` | Every shortcut, written for macOS (`cmd-`) |

## Install

Start Herdr once so it writes its own files, then:

```sh
cd ~/.config/herdr-app
git init
git remote add origin https://github.com/te-ing/herdr-config-tj.git
git fetch
git checkout -f main   # replaces your keys.json: back it up first
herdr-app do layout.switch '{"name":"tj-main"}'
```

## Notes

- The mods run programs on your machine: `git`, `sh`, `grep`, and `open -na WebStorm.app` for `tj-webstorm`.
- `tj-webstorm` needs WebStorm installed. Without it, remove `tj-webstorm` from `link_handlers` in the layout and the `cmd-shift-o` key.
- `settings.json` (fonts, zoom) is not included; Herdr's defaults apply.
