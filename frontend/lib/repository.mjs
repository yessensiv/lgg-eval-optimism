import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";

export function repositoryRoot() {
  return path.basename(process.cwd()) === "frontend" ? path.dirname(process.cwd()) : process.cwd();
}

// Callers pass paths from a fixed catalog. Reject symlinks and junctions as well.
export async function resolveRepositoryPath(root, relative) {
  const base = await realpath(root);
  const target = path.resolve(base, relative);
  const actual = await realpath(target);
  const inside = path.relative(base, actual);
  if (!inside || inside === ".." || inside.startsWith(".." + path.sep) || path.isAbsolute(inside) || path.relative(target, actual) !== "") {
    throw new Error("File outside catalog");
  }
  return actual;
}

export async function readRepositoryFile(root, relative, maxBytes) {
  const actual = await resolveRepositoryPath(root, relative);
  const info = await stat(actual);
  if (!info.isFile() || info.size > maxBytes) throw new Error("File unavailable");
  return readFile(actual);
}
