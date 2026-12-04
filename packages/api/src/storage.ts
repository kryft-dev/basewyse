// Where uploaded files' bytes live (ADR 0005: any S3-compatible store). Records' statutory files go
// here; documents' PDFs do not, since the database keeps those itself so it can lock them.
//
// Only a local folder is built so far: FILES_DIR, a Docker volume in docker-compose.yml. An S3
// store is another implementation of the same interface, chosen by environment, with no change to
// the code that stores files (docs/adr/0015-documents-and-signing.md, "Files").
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

export interface FileStore {
  /** Stores bytes under a key; the key is the store's, made by `newKey`. */
  put: (key: string, bytes: Uint8Array) => Promise<void>;
  /** The bytes under a key, or null if there are none. */
  get: (key: string) => Promise<Uint8Array | null>;
}

/** A fresh key for a workspace's file: `<workspace>/<area>/<uuid>`, never reused. */
export const newKey = (workspaceId: string, area: string) =>
  `${workspaceId}/${area}/${crypto.randomUUID()}`;

const SAFE_KEY = /^[0-9a-f-]{36}\/[a-z_]+\/[0-9a-f-]{36}$/;

/** Files in a folder on this machine: one file per key, written atomically. */
export function localFileStore(root: string): FileStore {
  const base = resolve(root);
  const pathOf = (key: string) => {
    if (!SAFE_KEY.test(key)) {
      throw new Error(`Not a file key: ${key}`);
    }
    return join(base, key);
  };
  return {
    put: async (key, bytes) => {
      const path = pathOf(key);
      await mkdir(dirname(path), { recursive: true });
      const temporary = `${path}.${process.pid}.part`;
      await writeFile(temporary, bytes, { flag: "wx" });
      await rename(temporary, path);
    },
    get: async (key) => {
      try {
        return new Uint8Array(await readFile(pathOf(key)));
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") {
          return null;
        }
        throw error;
      }
    },
  };
}

let shared: FileStore | undefined;

/** The instance's file store, from FILES_DIR (default `.data/files` beside the process). */
export function defaultFileStore(): FileStore {
  shared ??= localFileStore(process.env.FILES_DIR || ".data/files");
  return shared;
}
