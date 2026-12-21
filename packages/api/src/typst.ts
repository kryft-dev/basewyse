// Typst on the server (docs/adr/0015-documents-and-signing.md, "Rendering"). Every PDF Basewyse
// makes from a template comes from here: the project's files are written to a fresh folder, the
// `typst` binary compiles it with that folder as its root, and the folder is removed.
//
// The Docker image carries a pinned Typst (TYPST_VERSION in the Dockerfile). Without Docker,
// install the same version and put it on PATH, or point TYPST_BIN at it (README, "Documents").
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, normalize } from "node:path";

/** The Typst version Basewyse is built and tested with. The Dockerfile pins the same. */
export const TYPST_VERSION = "0.15.1";

/** A Typst project to compile: its files by path from the root, and the file to start from. */
export interface TypstProject {
  /** The path of the main file, such as `main.typ`. */
  entry: string;
  files: Map<string, string | Uint8Array>;
  /** Values the source reads as `sys.inputs`. */
  inputs?: Record<string, string>;
  /**
   * The creation date written into the PDF. Fixed per document, so rendering the same thing twice
   * gives the same bytes, and the same hash.
   */
  createdAt?: Date;
}

/** Typst refused the source: `message` is its diagnostics, with the temporary folder removed. */
export class TypstError extends Error {
  override name = "TypstError";
}

const TIMEOUT_MS = Number(process.env.TYPST_TIMEOUT_MS ?? 30_000);
const MAX_PARALLEL = Math.max(1, Number(process.env.TYPST_CONCURRENCY ?? 2));

let running = 0;
const waiting: Array<() => void> = [];

/** Runs `fn` when fewer than MAX_PARALLEL compiles are running: Typst is the heaviest thing here. */
async function inTurn<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= MAX_PARALLEL) {
    await new Promise<void>((resolve) => {
      waiting.push(resolve);
    });
  }
  running += 1;
  try {
    return await fn();
  } finally {
    running -= 1;
    waiting.shift()?.();
  }
}

/** A project path that stays inside the root: relative, no `..`. */
export function safePath(path: string): string {
  const clean = normalize(path).replaceAll("\\", "/");
  if (clean.startsWith("/") || clean.startsWith("..") || clean.includes("/../") || clean === "") {
    throw new TypstError(`Not a path inside the project: ${path}`);
  }
  return clean;
}

function run(binary: string, args: Array<string>, cwd: string) {
  return new Promise<{ code: number | null; stderr: string }>((resolve, reject) => {
    const child = spawn(binary, args, {
      cwd,
      stdio: ["ignore", "ignore", "pipe"],
      env: { ...process.env, NO_COLOR: "1" },
    });
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-20_000);
    });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      stderr += `\nTypst took longer than ${TIMEOUT_MS / 1000} seconds and was stopped.`;
    }, TIMEOUT_MS);
    child.on("error", (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(
        error.code === "ENOENT"
          ? new TypstError(
              `Typst is not installed here. Install Typst ${TYPST_VERSION} or set TYPST_BIN (README, "Documents").`,
            )
          : error,
      );
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stderr });
    });
  });
}

/** Compiles a project to PDF bytes. Throws TypstError with Typst's diagnostics if it fails. */
export function renderPdf(project: TypstProject): Promise<Uint8Array> {
  return inTurn(async () => {
    const root = await mkdtemp(join(tmpdir(), "basewyse-typst-"));
    try {
      for (const [path, content] of project.files) {
        const target = join(root, safePath(path));
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, content);
      }
      const output = join(root, "out.pdf");
      const args = [
        "compile",
        "--root",
        root,
        // Only the fonts built into Typst and the workspace's own (`fonts/`), so a document renders
        // the same on every machine.
        "--ignore-system-fonts",
        "--font-path",
        join(root, "fonts"),
        "--creation-timestamp",
        String(Math.floor((project.createdAt ?? new Date(0)).getTime() / 1000)),
      ];
      for (const [key, value] of Object.entries(project.inputs ?? {})) {
        args.push("--input", `${key}=${value}`);
      }
      args.push(join(root, safePath(project.entry)), output);
      const { code, stderr } = await run(process.env.TYPST_BIN || "typst", args, root);
      if (code !== 0) {
        throw new TypstError(stderr.replaceAll(root, "").trim() || `Typst failed (exit ${code}).`);
      }
      return new Uint8Array(await readFile(output));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
}

/** The installed Typst's version, or null if there is none. For the health of an install. */
export async function installedTypst(): Promise<string | null> {
  const dir = await mkdtemp(join(tmpdir(), "basewyse-typst-"));
  try {
    const out = await new Promise<string | null>((resolve) => {
      const child = spawn(process.env.TYPST_BIN || "typst", ["--version"], { cwd: dir });
      let text = "";
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        text += chunk;
      });
      child.on("error", () => resolve(null));
      child.on("close", (code) => resolve(code === 0 ? text.trim() : null));
    });
    return out;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------------------------
// Values as Typst source

/** A string as a Typst string literal. */
export const typstString = (value: string) =>
  `"${value
    .replaceAll("\\", String.raw`\\`)
    .replaceAll('"', String.raw`\"`)
    .replaceAll("\n", String.raw`\n`)
    .replaceAll("\r", "")}"`;

/**
 * Rich text as Typst markup that cannot run code: `#` starts code in markup, so it is escaped,
 * and so are the other characters that reach outside plain markup (labels, references, math).
 */
export const safeMarkup = (value: string) =>
  value.replaceAll("\\", String.raw`\\`).replaceAll(/[#$<>@]/g, (char) => `\\${char}`);
