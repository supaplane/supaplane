import { constants } from "node:fs";
import { mkdir, open, realpath, readFile, writeFile, lstat } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { join, resolve, isAbsolute, relative, sep } from "node:path";
import { AgentError, MediaReadSchema, type MediaPost, type MediaItem } from "@echohello/protocol";
import type { PersistenceHandle } from "./agent-sdk-types.js";

function invalid(): never {
  throw new AgentError({
    code: "bad_request",
    message: "Expected a supported workspace media file up to 8 MiB.",
  });
}

function identify(data: Buffer): MediaItem["mime"] {
  if (data.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return "image/png";
  if (data[0] === 255 && data[1] === 216 && data[2] === 255) return "image/jpeg";
  const tag = data.toString("latin1", 0, 12);
  if (/^GIF8[79]a/.test(tag)) return "image/gif";
  if (tag.startsWith("RIFF") && tag.endsWith("WEBP")) return "image/webp";
  if (tag.startsWith("RIFF") && tag.endsWith("WAVE")) return "audio/wav";
  if (tag.slice(4, 8) === "ftyp" && /^(isom|iso[2-9]|mp4[12]|avc1)/.test(tag.slice(8)))
    return "video/mp4";
  if (data.readUInt32BE(0) === 0x1a45dfa3 && data.subarray(0, 128).includes("webm"))
    return "video/webm";
  return invalid();
}

async function capture(cwd: string, path: string) {
  const root = await realpath(cwd);
  const file = resolve(root, path);
  const parts = relative(root, file).split(sep);
  if (isAbsolute(path) || parts.some((p) => p.startsWith(".")) || (await realpath(file)) !== file)
    invalid();
  const expected = await lstat(file);
  if (
    !expected.isFile() ||
    expected.size < 12 ||
    expected.size > 8 * 1024 * 1024 ||
    expected.nlink !== 1
  )
    invalid();
  const fd = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await fd.stat();
    if (stat.dev !== expected.dev || stat.ino !== expected.ino || (await realpath(file)) !== file)
      invalid();
    const data = Buffer.alloc(expected.size);
    const { bytesRead } = await fd.read(data, 0, data.length, 0);
    if (bytesRead !== data.length) invalid();
    return { data, mime: identify(data) };
  } finally {
    await fd.close();
  }
}

export class MediaStore {
  readonly #cwd: string;
  readonly #dir: string;
  constructor(home: string, cwd: string, handle: PersistenceHandle) {
    this.#cwd = cwd;
    const scope = createHash("sha256")
      .update(JSON.stringify([cwd, handle.provider, handle.sessionId]))
      .digest("hex");
    this.#dir = join(home, "media", scope);
  }
  async post(input: MediaPost) {
    const files = await Promise.all(
      input.items.map(async (item) => ({
        ...(await capture(this.#cwd, item.path)),
        alt: item.alt,
        captions: item.captions,
      })),
    );
    await mkdir(this.#dir, { recursive: true, mode: 0o700 });
    const items: MediaItem[] = [];
    for (const { data, mime, alt, captions } of files) {
      const id = randomUUID();
      await writeFile(join(this.#dir, id), data, { flag: "wx", mode: 0o600 });
      items.push({ id, mime, alt, captions });
    }
    return items;
  }
  async read(id: string) {
    try {
      const data = await readFile(join(this.#dir, MediaReadSchema.shape.id.parse(id)));
      return { base64: data.toString("base64"), mime: identify(data) };
    } catch {
      throw new AgentError({ code: "not_found", message: "Media unavailable." });
    }
  }
}
