# herdr-config-tj

My [Herdr](https://herdr.dev) app setup: one layout, five mods and my keys (macOS).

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
