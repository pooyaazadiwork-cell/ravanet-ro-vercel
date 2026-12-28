import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

function readKey(value) {
  const key = Buffer.from(String(value || ""),"base64");
  if (key.length !== 32) throw new Error("RCLS_DATASET_ENCRYPTION_KEY_must_be_32_bytes_base64");
  return key;
}
export function encryptDataset(plaintext,keyValue) {
  const key = readKey(keyValue);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm",key,iv);
  const encrypted = Buffer.concat([cipher.update(String(plaintext),"utf8"),cipher.final()]);
  return { ciphertext:encrypted,iv,tag:cipher.getAuthTag(),algorithm:"aes-256-gcm" };
}
export function decryptDataset(record,keyValue) {
  const key = readKey(keyValue);
  if (!record?.encrypted_content || !record?.encryption_iv || !record?.encryption_tag) throw new Error("encrypted_dataset_not_found");
  const decipher = createDecipheriv("aes-256-gcm",key,record.encryption_iv);
  decipher.setAuthTag(record.encryption_tag);
  return Buffer.concat([decipher.update(record.encrypted_content),decipher.final()]).toString("utf8");
}
