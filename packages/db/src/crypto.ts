import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export interface EncryptedPayload {
  encryptedPayload: string;
  encryptionIv: string;
  encryptionAuthTag: string;
  keyVersion: number;
}

const ALGORITHM = "aes-256-gcm";
const KEY_BYTES = 32;
const IV_BYTES = 12;

function parseEncryptionKey(hexKey?: string): Buffer {
  const raw = hexKey ?? process.env.DELIVERY_ENCRYPTION_KEY ?? "";
  if (!/^[0-9a-fA-F]{64}$/.test(raw)) {
    throw new Error(
      "DELIVERY_ENCRYPTION_KEY must be a 64-character hex string (32 bytes for AES-256-GCM)"
    );
  }
  return Buffer.from(raw, "hex");
}

export function encryptDeliveryData(
  plaintext: unknown,
  hexKey?: string,
  keyVersion = 1
): EncryptedPayload {
  const key = parseEncryptionKey(hexKey);
  if (key.length !== KEY_BYTES) {
    throw new Error("Invalid AES-256-GCM key length");
  }
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const serialized = typeof plaintext === "string" ? plaintext : JSON.stringify(plaintext);
  const encrypted = Buffer.concat([cipher.update(serialized, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    encryptedPayload: encrypted.toString("base64"),
    encryptionIv: iv.toString("base64"),
    encryptionAuthTag: authTag.toString("base64"),
    keyVersion
  };
}

export function decryptDeliveryData(payload: EncryptedPayload, hexKey?: string): string {
  const key = parseEncryptionKey(hexKey);
  const iv = Buffer.from(payload.encryptionIv, "base64");
  const authTag = Buffer.from(payload.encryptionAuthTag, "base64");
  const ciphertext = Buffer.from(payload.encryptedPayload, "base64");

  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString("utf8");
}
