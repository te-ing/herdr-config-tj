// Cmd-click on a file path in a terminal opens it in WebStorm, at the line when the text names one.
import { exec } from "herdr";
import { openInWebStorm } from "./open.js";

const POSITION = /:(\d+)(?::(\d+))?:?$/;

export async function handleLink({ link, source }) {
  // WebStorm runs on this computer: remote and unresolved paths go to the next handler.
  if (source.machine || !link.path) return "pass";
  const isFolder = (await exec("test", ["-d", link.path])).code === 0;
  if (isFolder) return "pass";
  const [, line, column] = POSITION.exec(link.raw) ?? [];
  await openInWebStorm(link.path.replace(POSITION, ""), { line: Number(line), column: Number(column) });
  return "handled";
}
