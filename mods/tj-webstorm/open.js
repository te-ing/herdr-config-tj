import { exec } from "herdr";

// JetBrains' documented macOS launcher form; a running WebStorm reuses its own instance.
export function openInWebStorm(path, { line, column } = {}) {
  const position = [...(line ? ["--line", String(line)] : []), ...(column ? ["--column", String(column)] : [])];
  return exec("open", ["-na", "WebStorm.app", "--args", ...position, path]);
}
