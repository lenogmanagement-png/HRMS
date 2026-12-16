import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { request } from "node:https";

export interface KeyService {
  wrap(key: Buffer): Promise<string>;
  unwrap(wrapped: string): Promise<Buffer>;
}

// Only the isolated processor can contact Vault. The Vault Agent sink is
// reread for each operation so short-lived credentials can rotate.
export function transit(
  origin: string,
  ca: Buffer,
  tokenFile: string,
): KeyService {
  const base = new URL(origin);
  if (base.protocol !== "https:" || base.origin !== origin)
    throw Error("Vault HTTPS origin required");
  async function call(
    operation: "encrypt" | "decrypt",
    payload: Record<string, string>,
  ) {
    const token = (await readFile(tokenFile, "utf8")).trim();
    if (!token) throw Error("Missing Vault identity");
    return new Promise<Record<string, string>>((resolve, reject) => {
      const fail = () => reject(Error("Key operation unavailable"));
      const req = request(
        new URL("/v1/transit/" + operation + "/fte-ics", base),
        {
          ca,
          rejectUnauthorized: true,
          method: "POST",
          signal: AbortSignal.timeout(5000),
          headers: {
            "X-Vault-Token": token,
            "Content-Type": "application/json",
          },
        },
        (res) => {
          if (res.statusCode !== 200) {
            res.resume();
            fail();
            return;
          }
          let data = "";
          res.on("error", fail);
          res.on("data", (chunk) => {
            data += chunk;
            if (data.length > 8192) res.destroy(Error("Oversized response"));
          });
          res.on("end", () => {
            try {
              resolve(JSON.parse(data).data);
            } catch {
              fail();
            }
          });
        },
      );
      req.on("error", fail);
      req.end(JSON.stringify(payload));
    });
  }
  return {
    async wrap(key) {
      const { ciphertext } = await call("encrypt", {
        plaintext: key.toString("base64"),
      });
      if (!/^vault:v[0-9]+:/.test(ciphertext))
        throw Error("Invalid wrapped key");
      return ciphertext;
    },
    async unwrap(wrapped) {
      const { plaintext } = await call("decrypt", { ciphertext: wrapped });
      return Buffer.from(plaintext, "base64");
    },
  };
}

export type Envelope = {
  ciphertext: Buffer;
  nonce: Buffer;
  tag: Buffer;
  wrapped: string;
};
export async function seal(
  keys: KeyService,
  pdf: Buffer,
  binding: Buffer,
): Promise<Envelope> {
  const key = randomBytes(32);
  try {
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, nonce);
    cipher.setAAD(binding);
    const ciphertext = Buffer.concat([cipher.update(pdf), cipher.final()]);
    return {
      ciphertext,
      nonce,
      tag: cipher.getAuthTag(),
      wrapped: await keys.wrap(key),
    };
  } finally {
    key.fill(0);
  }
}
export async function open(
  keys: KeyService,
  envelope: Envelope,
  binding: Buffer,
) {
  const key = await keys.unwrap(envelope.wrapped);
  let pending: Buffer | undefined;
  try {
    const cipher = createDecipheriv("aes-256-gcm", key, envelope.nonce, {
      authTagLength: 16,
    });
    cipher.setAAD(binding);
    cipher.setAuthTag(envelope.tag);
    pending = cipher.update(envelope.ciphertext);
    cipher.final(); // never stream unauthenticated plaintext
    const verified = pending;
    pending = undefined;
    return verified;
  } finally {
    key.fill(0);
    pending?.fill(0);
  }
}
