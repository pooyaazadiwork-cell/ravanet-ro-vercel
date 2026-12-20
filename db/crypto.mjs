import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const AAD_PREFIX = "ravanet:private-data:v1:";

function normalizeKeyring(keyring) {
  if (!keyring || typeof keyring !== "object") throw new Error("data_encryption_keyring_required");
  const normalized = new Map();
  for (const [version, value] of Object.entries(keyring)) {
    if (!/^[a-zA-Z0-9._-]{1,64}$/.test(version)) throw new Error("invalid_encryption_key_version");
    const key = Buffer.isBuffer(value) ? value : Buffer.from(String(value), "base64");
    if (key.length !== 32) throw new Error("encryption_key_must_be_32_bytes");
    normalized.set(version, key);
  }
  return normalized;
}

export function loadEncryptionConfig(env = process.env) {
  const raw = env.RO_DATA_ENCRYPTION_KEYS;
  const activeVersion = env.RO_DATA_ENCRYPTION_ACTIVE_VERSION;
  if (!raw || !activeVersion) throw new Error("data_encryption_not_configured");
  let parsed;
  try { parsed = JSON.parse(raw); } catch { throw new Error("invalid_data_encryption_keyring"); }
  const keyring = normalizeKeyring(parsed);
  if (!keyring.has(activeVersion)) throw new Error("active_encryption_key_missing");
  return { keyring, activeVersion };
}

/** AES-256-GCM. Ciphertext format: 12-byte nonce || 16-byte auth tag || encrypted bytes. */
export function encryptSensitiveText(plaintext, config = loadEncryptionConfig()) {
  if (typeof plaintext !== "string") throw new Error("plaintext_string_required");
  const key = config.keyring.get(config.activeVersion);
  if (!key) throw new Error("active_encryption_key_missing");
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(AAD_PREFIX + config.activeVersion, "utf8"));
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return {
    ciphertext: Buffer.concat([nonce, cipher.getAuthTag(), encrypted]),
    keyVersion: config.activeVersion
  };
}

export function decryptSensitiveText(ciphertext, keyVersion, config = loadEncryptionConfig()) {
  if (!Buffer.isBuffer(ciphertext) || ciphertext.length < 28) throw new Error("invalid_ciphertext");
  const key = config.keyring.get(keyVersion);
  if (!key) throw new Error("decryption_key_version_unavailable");
  const nonce = ciphertext.subarray(0, 12);
  const tag = ciphertext.subarray(12, 28);
  const encrypted = ciphertext.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", key, nonce);
  decipher.setAAD(Buffer.from(AAD_PREFIX + keyVersion, "utf8"));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}
