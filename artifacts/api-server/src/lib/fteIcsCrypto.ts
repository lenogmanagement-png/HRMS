import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/* FTE & ICS payroll PDFs are stored encrypted with AES-256-GCM.
   FTE_ICS_FILE_KEY: 32 random bytes, base64. Required in production; losing it
   loses every stored payroll PDF, so keep a copy somewhere safe.
   Outside production a fixed development key is used when it is not set. */

const DEV_KEY_ID = "dev";

export class FteKeyMissing extends Error {
  constructor() {
    super("Payroll file storage is not configured (FTE_ICS_FILE_KEY).");
  }
}

interface Key {
  id: string;
  bytes: Buffer;
}

function configuredKey(): Key | null {
  const raw = process.env.FTE_ICS_FILE_KEY?.trim();
  if (!raw) return null;
  const bytes = Buffer.from(raw, "base64");
  if (bytes.length !== 32) throw new FteKeyMissing();
  return {
    id: createHash("sha256").update(bytes).digest("hex").slice(0, 12),
    bytes,
  };
}

function developmentKey(): Key | null {
  if (process.env.NODE_ENV === "production") return null;
  return {
    id: DEV_KEY_ID,
    bytes: createHash("sha256").update("lenog-hrms-fte-ics-development-key").digest(),
  };
}

function currentKey(): Key {
  const key = configuredKey() ?? developmentKey();
  if (!key) throw new FteKeyMissing();
  return key;
}

/** True when files can be stored now. */
export function fteStorageReady(): boolean {
  try {
    currentKey();
    return true;
  } catch {
    return false;
  }
}

export interface Sealed {
  keyId: string;
  iv: Buffer;
  tag: Buffer;
  content: Buffer;
}

export function seal(plain: Buffer): Sealed {
  const key = currentKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key.bytes, iv);
  const content = Buffer.concat([cipher.update(plain), cipher.final()]);
  return { keyId: key.id, iv, tag: cipher.getAuthTag(), content };
}

export function open(sealed: Sealed): Buffer {
  const key = [configuredKey(), developmentKey()].find(
    (k): k is Key => !!k && k.id === sealed.keyId,
  );
  if (!key) throw new FteKeyMissing();
  const decipher = createDecipheriv("aes-256-gcm", key.bytes, sealed.iv);
  decipher.setAuthTag(sealed.tag);
  return Buffer.concat([decipher.update(sealed.content), decipher.final()]);
}
