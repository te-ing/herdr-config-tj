// Opened by a key (mod.open:tj-changes-toggle): toggles the Changes panel like the tab bar's
// Changes button, then closes itself.
import { View, div } from "gpui-kit";
import { run, layout, props, closeOverlay, checking } from "herdr";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

export default class ChangesToggle extends View {
  init() {
    if (checking()) return;
    const root = layout(), panel = find(root, "panel"), body = find(root, "panel-body");
    if (panel && !panel.hidden && body?.active === "changes") run("layout.hide", { id: "panel" });
    else {
      run("layout.select", { stack: "panel-body", child: "changes" });
      run("layout.show", { id: "panel" });
    }
    closeOverlay(props().overlay);
  }

  render() {
    return div();
  }
}
