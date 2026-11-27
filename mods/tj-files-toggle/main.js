// Opened by a key (mod.open:tj-files-toggle): toggles the Files panel like the tab bar's
// Files button, then closes itself. Opening it also asks tj-files to put the keyboard
// in its search box.
import { View, div } from "gpui-kit";
import { run, layout, setShared, props, closeOverlay, checking } from "herdr";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

export default class FilesToggle extends View {
  init() {
    if (checking()) return;
    const root = layout(), panel = find(root, "panel"), body = find(root, "panel-body");
    if (panel && !panel.hidden && body?.active === "files") run("layout.hide", { id: "panel" });
    else {
      run("layout.select", { stack: "panel-body", child: "files" });
      run("layout.show", { id: "panel" });
      setShared("tj-files.search", Date.now());
    }
    closeOverlay(props().overlay);
  }

  render() {
    return div();
  }
}
