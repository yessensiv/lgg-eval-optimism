import { readRepositoryFile, repositoryRoot } from "./repository.mjs";
import { SOURCE_FILES } from "./source-catalog.mjs";

export async function readSourceFile(file, root = repositoryRoot()) {
  const name = file === "ml/models.py" ? SOURCE_FILES[0] : file;
  if (!SOURCE_FILES.includes(name)) return null;
  const bytes = await readRepositoryFile(root, name, 512 * 1024);
  return { file: name, content: bytes.toString("utf8") };
}
