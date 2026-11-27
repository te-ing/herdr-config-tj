// Opened by a key (mod.open:tj-webstorm): opens the focused terminal's project in WebStorm, then closes itself.
import { View, div } from "gpui-kit";
import { spaces, panes, focused, exec, props, closeOverlay, notify, checking } from "herdr";
import { openInWebStorm } from "./open.js";

export default class WebStorm extends View {
  init(_props, cx) {
    if (checking()) return;
    cx.spawn(async () => {
      try { await this.openProject(); }
      catch (e) { notify({ title: "WebStorm", body: String(e), level: "error" }); }
      finally { closeOverlay(props().overlay); }
    });
  }

  async openProject() {
    const space = spaces().find(s => s.active), f = focused();
    if (space?.machine) { notify({ title: "WebStorm", body: "This space is on another machine", level: "warning" }); return; }
    const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
    const folder = pane?.cwd || f?.cwd || space?.folder;
    if (!folder) { notify({ title: "WebStorm", body: "No folder to open", level: "warning" }); return; }
    // The repo root is the project, even when the terminal sits in a subfolder.
    const repo = await exec("git", ["rev-parse", "--show-toplevel"], { cwd: folder }).catch(() => null);
    await openInWebStorm(repo?.code === 0 ? repo.stdout.trim() : folder);
  }

  render() {
    return div();
  }
}
