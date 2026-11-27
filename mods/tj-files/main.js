// A lazy file browser for the focused pane's folder, with bounded read-only previews.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, InputState, Input, ScrollHandle } from "gpui-base";
import { spaces, panes, focused, exec, readTextFile, watchFolder, theme, settings, window, layout, shared, notify, run, nextCommand } from "herdr";

// The panels share data in one VM, but their host tasks belong to separate copies.
const scans = globalThis[Symbol.for("herdr.repoStatus.v2")] ??= new Map();

async function repoStatus(root, on, { after, visiting, urgent, allowInactive }, cx, current) {
  const repo = JSON.stringify([on, root]), now = Date.now();
  for (const [key, scan] of scans) {
    if (scan.pollAt <= now || (!scan.pollAt && scan.task.is_done())) scans.delete(key);
  }
  while (current()) {
    let scan = scans.get(repo);
    const pending = scan && !scan.pollAt && !scan.task.is_done();
    const reusable = scan?.status?.code === 0 && Date.now() < scan.pollAt
      && (scan.started >= after || (!urgent && Date.now() < scan.watchAt));
    if (!reusable && (!pending || (visiting && scan.started !== undefined && scan.started < after))) {
      if (!allowInactive && window()?.active === false) return null;
      const next = {};
      next.task = cx.spawn(async cx => {
        await cx.sleep(25); // Let both listeners for a watch batch join before starting Git.
        if (!allowInactive && window()?.active === false) return;
        next.started = Date.now();
        try {
          next.status = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], { cwd: root, on });
        } catch (error) {
          next.error = error;
        } finally {
          const finished = Date.now(), duration = finished - next.started;
          const delay = duration < 500 ? 0 : Math.min(60000, 5 * duration);
          next.watchAt = finished + delay;
          next.pollAt = finished + Math.max(10000, delay);
          if (next.status?.code !== 0 && scans.get(repo) === next) scans.delete(repo);
        }
      });
      scans.set(repo, next);
      scan = next;
    }
    // Resume through our own host task, so another copy's close cannot cancel our follow-up work.
    while (current() && !scan.pollAt && !scan.task.is_done()) await cx.sleep(50);
    if (!current()) return null;
    if (!scan.pollAt) continue; // The scanning copy closed or reloaded.
    return scan;
  }
  return null;
}

function location() {
  const space = spaces().find(s => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on, space: space?.id };
}
const key = () => JSON.stringify(location());
const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html" };
const PER_FOLDER = 500, TOTAL = 5000, MATCHES = 300, NAMES = 5, NAMES_SCANNED = 200;
// Preview: lines one PageUp/PageDown moves, and how many ⌘F matches are counted.
const PAGE_LINES = 20, FOUND = 1000;
// How far each key moves the preview's line; ⌘↑/⌘↓ go to the ends like Home/End.
const LINE_STEPS = { up: -1, down: 1, pageup: -PAGE_LINES, pagedown: PAGE_LINES, home: -Infinity, end: Infinity, "cmd-up": -Infinity, "cmd-down": Infinity };
// git grep honors .gitignore; outside a repo, plain grep skips the usual heavy folders.
const SEARCH = 'if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then git grep -nI --untracked --null -i -F -e "$1" -- .; else grep -rnI --null -i -F --exclude-dir=.git --exclude-dir=node_modules -e "$1" .; fi | head -n ' + (MATCHES + 1);
// Files whose name (not folder) contains the query, relative to the folder like git grep's paths.
// core.quotePath=false keeps non-ASCII names readable instead of octal escapes.
const FIND_NAMES = `{ if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then git -c core.quotePath=false ls-files --cached --others --exclude-standard; else find . \\( -name .git -o -name node_modules \\) -prune -o -type f -print | sed 's|^\\./||'; fi; } | q="$1" awk -F/ 'index(tolower($NF), tolower(ENVIRON["q"]))' | head -n ${NAMES_SCANNED}`;

// Names that start with the query come first, then the shortest paths (closest to the folder).
function rankNames(stdout, query) {
  const q = query.toLowerCase();
  const startsWithQuery = path => path.slice(path.lastIndexOf("/") + 1).toLowerCase().startsWith(q);
  return stdout.split("\n").filter(Boolean)
    .sort((a, b) => Number(startsWithQuery(b)) - Number(startsWithQuery(a)) || a.length - b.length)
    .slice(0, NAMES);
}

// The rows the arrow keys step through, in the order they're shown: matching file names,
// then each file with matching contents followed by its matching lines.
function resultItems(names, matches) {
  const items = names.map(path => ({ group: "File names", path }));
  let shownPath = null;
  for (const match of matches) {
    if (match.path !== shownPath) { shownPath = match.path; items.push({ group: "Contents", path: match.path }); }
    items.push({ group: "Contents", path: match.path, match });
  }
  return items;
}

// Whether the layout shows this mod: nothing on the way down is hidden,
// and every stack on the way has it as its active child.
function shownIn(node) {
  if (!node || node.hidden) return false;
  if (node.type === "block") return node.content?.mod === "tj-files";
  const children = node.children ?? [];
  if (node.type === "stack") return shownIn(children.find(c => c.id === node.active) ?? children[0]);
  return children.some(shownIn);
}

// Where each line of the text starts, as the offsets the editor's selection uses.
function lineStartOffsets(text) {
  const starts = [0];
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  return starts;
}

// git grep prints "path\0line\0text"; grep --null prints "./path\0line:text".
function parseMatches(stdout) {
  const matches = [];
  for (const row of stdout.split("\n")) {
    const end = row.indexOf("\0"), found = end < 0 ? null : /^(\d+)[\0:](.*)$/s.exec(row.slice(end + 1));
    if (found) matches.push({ path: row.slice(0, end).replace(/^\.\//, ""), line: Number(found[1]), text: found[2].trim().slice(0, 200) });
  }
  return matches;
}

async function directory(path, on) {
  const windowsDirectory = async () => {
    // Windows PowerShell otherwise uses the console code page; exec decodes UTF-8.
    // Links keep directory attributes even when dangling; check their target.
    // Other reparse points (OneDrive's folders) have no LinkType and are folders.
    // PowerShell reads curly single quotes as quotes too, so they're doubled like '.
    const r = await exec("powershell", ["-NoProfile", "-Command", "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); & { param($p) @(Get-ChildItem -LiteralPath $p -Force -ErrorAction Stop | Where-Object Name -ne '.git' | Select-Object -First 501 | ForEach-Object { @{ name=$_.Name; dir=($_.PSIsContainer -and (-not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -or -not $_.LinkType -or ($_.Target -and [IO.Directory]::Exists(([IO.Path]::Combine([IO.Path]::GetDirectoryName($_.FullName), $_.Target[0])))))) } }) | ConvertTo-Json -Compress } '" + path.replace(/['‘’‚‛]/g, "$&$&") + "'"], { on });
    if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
    const result = JSON.parse(r.stdout || "[]");
    return Array.isArray(result) ? result : [result];
  };
  if (!on && window()?.platform === "windows") return windowsDirectory();
  const script = 'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$1"';
  let r;
  try { r = await exec("sh", ["-c", script, "files", path], { on }); }
  catch (e) {
    if (on && String(e).includes("cannot start sh: program not found")) return windowsDirectory();
    throw e;
  }
  if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
  const fields = r.stdout.split("\0"), out = [];
  for (let i = 0; i + 1 < fields.length; i += 2) out.push({ name: fields[i + 1], dir: fields[i] === "d" });
  return out;
}

export default class Files extends View {
  init(_props, cx) {
    this.saved = new Map();
    this.entries = new Map(); this.folders = new Set(); this.pending = new Set(); this.marks = {};
    this.query = ""; this.results = null; this.selected = null; this.rowIndex = [];
    this.handle = cx.focus_handle(); this.resultsScroll = ScrollHandle.new();
    this.treeSelected = null; this.treeScroll = ScrollHandle.new();
    this.input = InputState.new({ placeholder: "Search file names and contents…" });
    this.input.on("change", (_e, cx) => { this.selected = null; if (!this.input.value()) this.clearSearch(); cx.notify(); });
    // Enter opens the result picked with the arrows; typing clears the pick, so Enter searches again.
    this.input.on("submit", (_e, cx) => {
      const item = this.results?.items[this.selected];
      if (item) this.openFile(item.path, cx, item.match);
      else this.search(cx);
    });
    this.input.on("focus", (_e, cx) => { this.inputFocused = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.inputFocused = false; cx.notify(); });
    this.findInput = InputState.new({ placeholder: "Find in file…" });
    this.findInput.on("change", (_e, cx) => { this.findInFile(); cx.notify(); });
    this.findInput.on("submit", (e, cx) => { this.stepFound(e.shift ? -1 : 1); cx.notify(); });
    this.findInput.on("focus", (_e, cx) => { this.findFocused = true; cx.notify(); });
    this.findInput.on("blur", (_e, cx) => { this.findFocused = false; cx.notify(); });
    // ⌘F arrives here when keys.json binds it for this mod, and through onKeyDown when it doesn't.
    cx.spawn(async cx => {
      for (;;) {
        const command = await nextCommand();
        if (command === "find" || command === "tj-files.find") { this.startFind(cx); cx.notify(); }
      }
    });
    this.shown = false; this.space = location().space; this.spaceChangedAt = 0;
    this.searchAsked = shared("tj-files.search");
    this.refresh(cx);
    cx.timer.every(500, cx => this.refreshIfDue(cx));
    // A hidden copy doesn't render, so render alone never sees the panel close and reopen,
    // nor a search request made while it was hidden. Reading them redraws nothing.
    // The open request goes first: it shows a file, which keeps focusWhenOpened out of the search box.
    cx.timer.every(150, cx => { this.openWhenAsked(cx); this.focusWhenOpened(cx); this.focusWhenAsked(cx); });
  }

  // tj-changes (Enter on a file) asks through shared state for a file and line to show.
  // shared.json outlives the app, so a request this copy wasn't started for is ignored.
  openWhenAsked(cx) {
    const asked = shared("tj-files.open");
    if (!asked || asked.at === this.openAskedAt) return;
    this.openAskedAt = asked.at;
    if (Date.now() - asked.at > 5000 || !this.root) return;
    if (!asked.path.startsWith(this.root + "/")) {
      notify({ title: "Files", body: "That file is outside the folder Files is showing", level: "warning" });
      return;
    }
    this.show(asked.path.slice(this.root.length + 1), cx, asked.line ? { line: asked.line, wholeLine: true } : undefined);
    // The panel mounts on the next frame, so the keyboard moves there a moment later.
    cx.timer.after(100, () => this.handle.focus());
    cx.notify();
  }

  // The tj-files-toggle mod (cmd-p) asks through shared state, which reaches this
  // copy while the panel is hidden too, unlike a "tj-files.<command>" key.
  focusWhenAsked(cx) {
    const asked = shared("tj-files.search");
    if (asked === this.searchAsked) return;
    this.searchAsked = asked;
    this.show(null); cx.notify();
    this.focusSearch(cx);
  }

  // The search bar mounts on the next frame, so the keyboard moves there a moment later.
  focusSearch(cx) {
    cx.timer.after(100, () => this.input.focus());
  }

  // Opening the panel puts the keyboard in the search box. Switching spaces also reopens
  // the panel (the tab bar restores each space's panel within a second); that one keeps
  // the keyboard in the terminal.
  focusWhenOpened(cx) {
    const shown = shownIn(layout()), space = location().space;
    if (space !== this.space) { this.space = space; this.spaceChangedAt = Date.now(); }
    if (shown && !this.shown && !this.file && Date.now() - this.spaceChangedAt > 1000) this.focusSearch(cx);
    this.shown = shown;
  }

  refreshIfDue(cx) {
    const active = window()?.active !== false, context = this.context;
    const refocused = active && this.windowActive === false;
    this.windowActive = active;
    if (!context) return;
    if (refocused && (context.dirtyAt || !context.watch)) context.catchUp = true;
    if (!active || this.loading) return;
    const now = Date.now();
    if (context.catchUp || (context.dirtyAt && now >= context.watchAt) || now >= context.pollAt) this.refresh(cx);
  }

  watch(root, context, cx) {
    if (context.on || context.watch?.root === root) return;
    context.watch?.pending?.cancel();
    const watch = { root };
    context.watch = watch;
    cx.spawn(async cx => {
      try {
        while (this.context === context && context.watch === watch) {
          watch.pending = watchFolder(root);
          const paths = await watch.pending;
          if (paths.length && context.watch === watch && this.current(context)) {
            context.dirtyAt = Date.now() + 1;
            this.refreshIfDue(cx);
          }
        }
      } catch {
        if (context.watch === watch) context.watch = null;
      }
    });
  }

  current(context) {
    return this.context === context && key() === context.key;
  }

  async loadFolder(path, context) {
    const { on, cwd: root } = context;
    const entries = await directory(path ? `${root}/${path}` : root, on);
    if (!this.current(context) || (path && !this.folders.has(path))) return;
    const used = [...this.entries.entries()].filter(([p]) => p !== path).reduce((n, [, e]) => n + e.length, 0);
    this.entries.set(path, entries.slice(0, Math.max(0, Math.min(PER_FOLDER, TOTAL - used))).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)));
    if (entries.length > PER_FOLDER || used + entries.length > TOTAL) this.limited = true;
  }

  refresh(cx) {
    const { cwd, on } = location(), next = key();
    const visiting = next !== this.context?.key;
    if (visiting) {
      if (this.context) {
        this.saved.set(this.context.key, { folders: this.folders, file: this.file });
        this.context.watch?.pending?.cancel();
      }
      const saved = this.saved.get(next);
      this.context = { key: next, cwd, on, dirtyAt: 0 }; this.root = cwd; this.on = on; this.entries = new Map(); this.folders = new Set(saved?.folders);
      this.pending = new Set(); this.marks = {}; this.show(null); this.error = null; this.limited = false;
      this.loading = false; this.clearSearch(); this.treeSelected = null;
      if (saved?.file) this.show(saved.file, cx);
    }
    const context = this.context;
    const now = Date.now();
    if (!cwd) {
      context.catchUp = false;
      context.dirtyAt = 0;
      context.pollAt = now + 10000;
      return;
    }
    if (this.loading) return;
    if (context.catchUp && !context.dirtyAt) context.dirtyAt = now + 1;
    const request = {
      after: visiting ? now + 1 : context.dirtyAt || (context.lastStatus ?? -1) + 1,
      visiting,
      urgent: visiting || context.catchUp,
      allowInactive: visiting,
    };
    context.catchUp = false;
    context.pollAt = context.watchAt = now + 10000;
    this.loading = true;
    this.limited = false;
    cx.spawn(async cx => {
      try {
        this.watch(cwd, context, cx);
        const dirtyAtListing = context.dirtyAt;
        for (const path of ["", ...this.folders]) {
          if (!this.current(context)) return;
          await this.loadFolder(path, context);
        }
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }).catch(() => null);
        if (!this.current(context)) return;
        const marks = {};
        let covered = dirtyAtListing;
        if (top?.code === 0) {
          const root = top.stdout.trim();
          const scan = await repoStatus(root, on, request, cx, () => this.context === context);
          if (!scan || !this.current(context)) return;
          const { status, started, pollAt, watchAt } = scan;
          context.lastStatus = started;
          context.pollAt = pollAt;
          context.watchAt = watchAt;
          covered = Math.min(dirtyAtListing, started);
          if (request.urgent && request.after > started) context.catchUp = true;
          if (status?.code === 0) for (const entry of status.stdout.split("\0").filter(Boolean).slice(0, TOTAL)) {
            const xy = entry.slice(0, 2);
            marks[`${root}/${entry.slice(3)}`] = xy === "??" || xy.includes("A") ? "A" : xy.includes("U") ? "U" : xy.includes("D") ? "D" : "M";
          }
        } else {
          context.watchAt = Date.now();
        }
        if (!this.current(context)) return;
        if (context.dirtyAt <= covered) context.dirtyAt = 0;
        this.marks = marks; this.error = null;
      } catch (e) { if (this.current(context)) this.error = String(e); }
      finally {
        if (this.context === context) this.loading = false;
        cx.notify();
      }
    });
  }

  toggle(path, cx) {
    if (this.folders.has(path)) {
      for (const folder of [...this.folders]) if (folder === path || folder.startsWith(path + "/")) {
        this.folders.delete(folder);
        this.entries.delete(folder);
      }
    } else {
      this.folders.add(path);
      if (!this.entries.has(path) && !this.pending.has(path)) {
        const context = this.context;
        this.pending.add(path);
        cx.spawn(async cx => {
          try { await this.loadFolder(path, context); }
          catch (e) { if (this.current(context)) this.error = String(e); }
          finally { if (this.context === context) this.pending.delete(path); cx.notify(); }
        });
      }
    }
    cx.notify();
  }

  clearSearch() {
    this.query = ""; this.results = null; this.searching = false; this.searchError = null; this.selected = null;
  }

  search(cx) {
    const query = this.input.value();
    if (!query.trim()) { this.clearSearch(); cx.notify(); return; }
    const context = this.context, root = this.root, on = this.on;
    if (!root) return;
    this.query = query; this.searching = true; this.searchError = null; this.selected = null;
    cx.notify();
    cx.spawn(async cx => {
      try {
        const [names, contents] = await Promise.all([
          exec("sh", ["-c", FIND_NAMES, "find", query], { cwd: root, on }),
          exec("sh", ["-c", SEARCH, "search", query], { cwd: root, on }),
        ]);
        if (this.query !== query || !this.current(context)) return;
        const matches = parseMatches(contents.stdout);
        this.results = { items: resultItems(rankNames(names.stdout, query), matches.slice(0, MATCHES)), limited: matches.length > MATCHES };
      } catch (e) { if (this.query === query && this.current(context)) { this.results = null; this.searchError = String(e); } }
      finally { if (this.query === query) this.searching = false; cx.notify(); }
    });
  }

  lineRange(line) {
    const next = this.lineStarts[line + 1];
    return { start: this.lineStarts[line], end: next === undefined ? this.text.length : next - 1 };
  }

  // Selecting the match is how the readonly editor highlights it and scrolls there.
  reveal(match) {
    const line = match.line - 1;
    if (line >= this.lineStarts.length) return;
    this.cursorLine = line;
    const { start, end } = this.lineRange(line);
    const column = match.wholeLine ? -1 : this.text.slice(start, end).toLowerCase().indexOf(this.query.toLowerCase());
    this.code.set_selected_range(column < 0 ? { start, end } : { start: start + column, end: start + column + this.query.length });
  }

  // The panel keeps the keyboard during a preview (the editor would take ← and Escape for
  // itself), so the keys move a selected line and the editor scrolls to keep it in view.
  moveCursorLine(step) {
    if (!this.code) return false;
    this.cursorLine = Math.max(0, Math.min(this.lineStarts.length - 1, this.cursorLine + step));
    this.code.set_selected_range(this.lineRange(this.cursorLine));
    return true;
  }

  // ⌘F: the find bar of the previewed file; without a preview, the folder search box.
  startFind(cx) {
    if (!this.file) { this.input.focus(); return true; }
    this.finding = true;
    this.findInFile();
    // The bar mounts on the next frame. Selecting the old query lets typing replace it.
    cx.timer.after(100, () => {
      this.findInput.focus();
      this.findInput.set_selected_range({ start: 0, end: this.findInput.value().length });
    });
    return true;
  }

  closeFind() {
    this.finding = false; this.found = null; this.foundAt = null;
    this.handle.focus();
    return true;
  }

  // Finds every match, ignoring case, and goes to the first one at or below the current line.
  findInFile() {
    const query = this.findInput.value().toLowerCase();
    this.found = []; this.foundAt = null;
    if (!query || !this.code) return;
    const text = this.text.toLowerCase();
    for (let i = text.indexOf(query); i >= 0 && this.found.length < FOUND; i = text.indexOf(query, i + query.length)) this.found.push(i);
    if (!this.found.length) return;
    const from = this.lineStarts[this.cursorLine];
    this.foundAt = Math.max(0, this.found.findIndex(start => start >= from));
    this.showFound();
  }

  showFound() {
    const start = this.found[this.foundAt];
    this.cursorLine = this.text.slice(0, start).split("\n").length - 1;
    this.code.set_selected_range({ start, end: start + this.findInput.value().length });
  }

  stepFound(step) {
    const count = this.found?.length;
    if (!count) return false;
    this.foundAt = (this.foundAt + step + count) % count;
    this.showFound();
    return true;
  }

  show(path, cx, match) {
    this.code?.release(); this.code = null; this.file = path; this.fileError = null;
    this.text = ""; this.lineStarts = [0]; this.cursorLine = 0;
    this.finding = false; this.found = null; this.foundAt = null;
    if (!path || !cx) return;
    const context = this.context, root = this.root, on = this.on;
    cx.spawn(async cx => {
      try {
        const text = await readTextFile(`${root}/${path}`, { on });
        if (this.file !== path || !this.current(context)) return;
        if (text === null) { this.fileError = "This file is no longer available"; return; }
        if (text.includes("\0")) { this.fileError = "Binary file · no text preview"; return; }
        const t = theme(), ext = path.includes(".") ? path.split(".").pop() : "txt";
        this.text = text.length > 400000 ? text.slice(0, 400000) + "\n… (file truncated)" : text;
        this.lineStarts = lineStartOffsets(this.text);
        this.code = EditorState.new({ language: LANG[ext] ?? ext, readonly: true, value: this.text,
          syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 } });
        if (match) this.reveal(match);
      } catch { if (this.file === path && this.current(context)) this.fileError = "Cannot preview this file (binary, too large, or unreadable)"; }
      finally { cx.notify(); }
    });
  }

  // The keyboard moves to the panel itself, so Escape can leave the preview.
  openFile(path, cx, match) {
    this.show(path, cx, match);
    this.handle.focus();
    cx.notify();
  }

  // ⌘Enter copies the path and closes the panel. ⌘F finds. A preview has its own keys.
  // Escape empties the search box, then closes the panel.
  // Search results: ↑/↓ pick one, Enter in the search box opens it.
  // Otherwise the tree works like Finder's list view.
  onKeyDown(e, cx) {
    let handled;
    if (e.keystroke === "cmd-enter" && !this.inputFocused) handled = this.copyPathAndClose(cx);
    else if (e.keystroke === "cmd-f") handled = this.startFind(cx);
    else if (this.file) handled = this.previewKey(e, cx);
    else if (e.key === "escape") handled = this.clearSearchOrClose();
    else if (this.query) handled = this.resultKey(e);
    else handled = this.treeKey(e, cx);
    if (!handled) return;
    cx.stop_propagation();
    cx.notify();
  }

  // Escape closes the find bar, else leaves the preview, as ← does. In the find bar ↑/↓ step
  // through the matches and the other keys edit its text. Otherwise ↑/↓, PageUp/PageDown,
  // Home/End and ⌘↑/⌘↓ move through the file.
  previewKey(e, cx) {
    if (e.key === "escape") return this.finding ? this.closeFind() : this.leavePreview(cx);
    if (this.findFocused) return (e.key === "up" || e.key === "down") && this.stepFound(e.key === "down" ? 1 : -1);
    if (e.keystroke === "left") return this.leavePreview(cx);
    const step = LINE_STEPS[e.keystroke];
    return step !== undefined && this.moveCursorLine(step);
  }

  // ⌘Enter: the previewed file's path (else the tree's selected row's) goes to the
  // clipboard and the panel closes, ready to paste into the terminal.
  copyPathAndClose(cx) {
    const path = this.file ?? this.treeSelected;
    if (!path || !this.root) return false;
    cx.write_to_clipboard(`${this.root}/${path}`);
    return this.closePanel();
  }

  // Escape outside a preview: first empties the search box, then closes the panel.
  clearSearchOrClose() {
    if (!this.input.value()) return this.closePanel();
    this.input.set_value(""); this.clearSearch();
    return true;
  }

  // Hides the panel and gives the keyboard back to the terminal.
  closePanel() {
    run("layout.hide", { id: "panel" });
    const pane = focused()?.pane;
    if (pane) run("pane.focus", { pane });
    return true;
  }

  // Back to where the file was opened from: the search results' box, or the tree.
  leavePreview(cx) {
    this.show(null);
    if (this.query) this.focusSearch(cx);
    else this.handle.focus();
    return true;
  }

  resultKey(e) {
    if ((e.key !== "down" && e.key !== "up") || !this.results?.items.length) return false;
    this.moveSelection(e.key === "down" ? 1 : -1);
    return true;
  }

  moveSelection(step) {
    const count = this.results.items.length;
    this.selected = this.selected === null ? (step > 0 ? 0 : count - 1) : (this.selected + step + count) % count;
    this.resultsScroll.scroll_to_item(this.rowIndex[this.selected]);
  }

  // ↑/↓ move, → opens a folder (or steps into an open one), ← closes it (or steps out to
  // its folder), Enter or ⌘↓ opens a file or toggles a folder. The search box keeps ←/→
  // and Enter for its text, so ↓ there enters the tree and moves the keyboard to the
  // panel; ↑ on the first row goes back.
  treeKey(e, cx) {
    const entries = this.visibleEntries(), at = entries.findIndex(entry => entry.path === this.treeSelected);
    if (this.inputFocused) {
      if (e.key !== "down" || !entries.length) return false;
      this.selectTreeRow(entries, Math.max(0, at));
      this.handle.focus();
      return true;
    }
    const entry = entries[at];
    if (e.key === "enter" || (e.key === "down" && e.modifiers.platform)) {
      if (!entry) return false;
      if (entry.dir) this.toggle(entry.path, cx);
      else this.openFile(entry.path, cx);
    } else if (e.key === "down") {
      if (!entries.length) return false;
      this.selectTreeRow(entries, Math.min(entries.length - 1, at + 1));
    } else if (e.key === "up") {
      if (at <= 0) this.input.focus();
      else this.selectTreeRow(entries, at - 1);
    } else if (e.key === "right" && entry?.dir) {
      if (!entry.open) this.toggle(entry.path, cx);
      else if (entries[at + 1]?.depth > entry.depth) this.selectTreeRow(entries, at + 1);
    } else if (e.key === "left" && entry) {
      const slash = entry.path.lastIndexOf("/");
      const parent = slash < 0 ? -1 : entries.findIndex(other => other.path === entry.path.slice(0, slash));
      if (entry.dir && entry.open) this.toggle(entry.path, cx);
      else if (parent >= 0) this.selectTreeRow(entries, parent);
    } else return false;
    return true;
  }

  selectTreeRow(entries, index) {
    this.treeSelected = entries[index].path;
    this.treeScroll.scroll_to_item(index);
  }

  // The tree's rows in the order shown: each folder's entries, open folders' contents under them.
  visibleEntries(prefix = "", depth = 0, out = []) {
    if (out.length >= TOTAL || depth > 40) return out;
    for (const entry of this.entries.get(prefix) ?? []) {
      if (out.length >= TOTAL) break;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name, open = this.folders.has(path);
      out.push({ ...entry, path, depth, open });
      if (entry.dir && open) this.visibleEntries(path, depth + 1, out);
    }
    return out;
  }

  treeRow(entry, t) {
    const { path, depth, open } = entry, mark = this.marks[`${this.root}/${path}`];
    return h_flex().id(`file-${path}`).h(28).flex_none().pl(8 + depth * 18).pr(8).gap(7).items_center().rounded(7).cursor_pointer()
      .when(path === this.treeSelected, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
      .on_click((_e, cx) => {
        this.treeSelected = path;
        if (entry.dir) { this.toggle(path, cx); this.handle.focus(); }
        else this.openFile(path, cx);
      })
      .child(entry.dir ? svg(`mods/tj-files/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim) : div().w(12).flex_none())
      .child(svg(`mods/tj-files/${entry.dir ? "folder" : "file"}.svg`).size(14).flex_none().text_color(t.muted))
      .child(div().flex_1().min_w(0).truncate().child(entry.name))
      .when(Boolean(mark), el => el.child(div().text_size(11).text_color(mark === "A" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : t.blocked).child(mark)));
  }

  searchBar(t) {
    return div().flex_none().px(8).pt(8).child(
      h_flex().h(32).px(10).gap(6).items_center().rounded(8).border_1().border_color(this.inputFocused ? t.accent : t.input).bg(t.background)
        .child(Input.new(this.input).flex_1().h_full().text_size(12.8).text_color(t.foreground))
        .when(Boolean(this.input.value()), el => el.child(div().id("files-search-clear").cursor_pointer().text_color(t.muted)
          .on_click((_e, cx) => { this.input.set_value(""); this.clearSearch(); cx.notify(); }).child("×"))));
  }

  findBar(t) {
    const count = this.found?.length ?? 0;
    const status = !this.findInput.value() ? "" : count ? `${this.foundAt + 1}/${count}${count >= FOUND ? "+" : ""}` : "No results";
    return div().flex_none().p(8).border_b(1).border_color(t.border).child(
      h_flex().h(32).px(10).gap(8).items_center().rounded(8).border_1().border_color(this.findFocused ? t.accent : t.input).bg(t.background)
        .child(Input.new(this.findInput).flex_1().h_full().text_size(12.8).text_color(t.foreground))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(status))
        .child(div().id("files-find-close").cursor_pointer().text_color(t.muted)
          .on_click((_e, cx) => { this.closeFind(); cx.notify(); }).child("×")));
  }

  sectionHeading(label, t) {
    return div().flex_none().px(8).pt(6).pb(4).text_size(11).font_semibold().text_color(t.dim).child(label);
  }

  // A matching name, a file with matching contents, or one of its matching lines.
  resultRow(item, i, t) {
    const row = h_flex().id(`result-${i}`).flex_none().gap(7).items_center().rounded(7).cursor_pointer()
      .when(i === this.selected, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
      .on_click((_e, cx) => { this.selected = i; this.openFile(item.path, cx, item.match); });
    if (item.match) return row.h(24).pl(29).pr(8).gap(8)
      .child(div().flex_none().text_size(11).text_color(t.dim).child(String(item.match.line)))
      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).child(item.match.text));
    const icon = svg("mods/tj-files/file.svg").size(14).flex_none().text_color(t.muted);
    if (item.group === "Contents") return row.h(26).px(8).child(icon)
      .child(div().flex_1().min_w(0).truncate().font_semibold().text_size(12).child(item.path));
    const slash = item.path.lastIndexOf("/");
    return row.h(26).px(8).child(icon)
      .child(div().min_w(0).truncate().font_semibold().text_size(12).child(item.path.slice(slash + 1)))
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(slash < 0 ? "" : item.path.slice(0, slash)));
  }

  searchResults(t) {
    const items = this.searching ? [] : this.results?.items ?? [];
    const note = this.searchError || (this.searching ? "Searching…" : !this.results ? null : !items.length ? "No results" : this.results.limited ? `Showing the first ${MATCHES} matches` : null);
    const rows = note ? [div().p(8).text_size(12).text_color(t.dim).child(note)] : [];
    // Where each result sits among the list's children, for scrolling the picked one into view.
    this.rowIndex = [];
    let group = null;
    items.forEach((item, i) => {
      if (item.group !== group) { group = item.group; rows.push(this.sectionHeading(group, t)); }
      this.rowIndex[i] = rows.length;
      rows.push(this.resultRow(item, i, t));
    });
    return v_flex().id("files-matches").track_scroll(this.resultsScroll).flex_1().min_h(0).overflow_y_scrollbar().p(6).children(rows);
  }

  render(cx) {
    if (key() !== this.context?.key) this.refresh(cx);
    else this.refreshIfDue(cx);
    this.focusWhenOpened(cx);
    const t = theme();
    const font = this.code ? settings() : null;
    return v_flex().id("files").track_focus(this.handle).on_key_down((e, cx) => this.onKeyDown(e, cx)).size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .when(Boolean(this.file), el => el.child(div().id("files-back").w(20).cursor_pointer().text_color(t.muted).on_click((_e, cx) => { this.leavePreview(cx); cx.notify(); }).child("←")))
        .child(div().font_semibold().child("Files"))
        .child(div().flex_1().min_w(0).truncate().text_right().text_size(12).text_color(t.dim).child(this.file ?? this.root?.split(/[\\/]/).pop() ?? "")))
      .when(!this.file, el => el.child(this.searchBar(t)))
      .when(!this.file && Boolean(this.query), el => el.child(this.searchResults(t)))
      .when(!this.file && !this.query, el => el.child(v_flex().id("files-tree").track_scroll(this.treeScroll).flex_1().min_h(0).overflow_y_scrollbar().p(6).children(this.visibleEntries().map(entry => this.treeRow(entry, t)))
        .when(Boolean(this.error) || !this.entries.get("")?.length, el => el.child(div().p(8).text_size(12).text_color(t.dim).child(this.error || (this.loading ? "Loading files…" : this.root ? "No files" : "No folder"))))
        .when(this.limited, el => el.child(div().p(8).text_size(11).text_color(t.dim).child("File list limited to 500 entries per folder and 5,000 total")))))
      .when(Boolean(this.file) && this.finding, el => el.child(this.findBar(t)))
      .when(Boolean(this.file), el => el.child(this.code
        ? Editor.new(this.code).font_family(font.font_family).text_size(font.font_size).flex_1().min_h(0)
        : div().p(12).text_color(t.dim).child(this.fileError || "Loading file…")));
  }
}
