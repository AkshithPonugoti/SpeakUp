import { existsSync } from "node:fs";
import { chmod, lstat, mkdir, open, unlink } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

function findPackageDirectory(moduleUrl: string): string {
  let directory = path.dirname(fileURLToPath(moduleUrl));
  while (true) {
    if (existsSync(path.join(directory, "package.json"))) return directory;
    const parent = path.dirname(directory);
    if (parent === directory) {
      throw new Error("Unable to locate the API package directory.");
    }
    directory = parent;
  }
}

export function resolveStorageRoot(
  configuredRoot: string | undefined,
  packageDirectory: string,
): string {
  const configured = configuredRoot?.trim();
  if (!configured) return path.resolve(packageDirectory);
  if (!path.isAbsolute(configured)) {
    throw new Error("STORAGE_ROOT must be an absolute path.");
  }
  return path.normalize(configured);
}

export const apiPackageDirectory = findPackageDirectory(import.meta.url);
export const storageRoot = resolveStorageRoot(
  process.env.STORAGE_ROOT,
  apiPackageDirectory,
);
export const recordingsDirectory = path.join(storageRoot, "uploads");
export const analysisInputsDirectory = path.join(
  storageRoot,
  "private-analysis-inputs",
);

async function ensurePrivateDirectory(directory: string): Promise<void> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const details = await lstat(directory);
  if (!details.isDirectory() || details.isSymbolicLink()) {
    throw new Error("Private storage path is not a directory.");
  }
  if (process.platform !== "win32") await chmod(directory, 0o700);
}

export async function ensureStorageDirectories(): Promise<void> {
  await Promise.all([
    ensurePrivateDirectory(recordingsDirectory),
    ensurePrivateDirectory(analysisInputsDirectory),
  ]);
}

async function verifyDirectoryWritable(directory: string): Promise<void> {
  const probe = path.join(
    directory,
    `.readiness-${process.pid}-${randomUUID()}`,
  );
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(probe, "wx", 0o600);
    await handle.writeFile("ready");
  } finally {
    try {
      await handle?.close();
    } finally {
      await unlink(probe).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      });
    }
  }
}

export async function checkStorageWritable(): Promise<void> {
  await ensureStorageDirectories();
  await Promise.all([
    verifyDirectoryWritable(recordingsDirectory),
    verifyDirectoryWritable(analysisInputsDirectory),
  ]);
}
