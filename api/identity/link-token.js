/** Trusted server-to-server endpoint to create a one-time account-link token. */
import { isOriginAllowed } from "../../ro-live/server/request_guard.mjs";
import { verifyIdentityAssertion } from "../../ro-live/server/identity_assertion.mjs";
import { createIdentityLinkToken } from "../../db/repository.mjs";

export default async function handler(req, res) {
  const origin = req.headers?.origin;
  if (!isOriginAllowed(origin, req.headers?.host, process.env.RO_ALLOWED_ORIGINS || "")) {
    return res.status(403).json({ error: "origin_not_allowed" });
  }
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "method_not_allowed" });

  try {
    const identity = verifyIdentityAssertion(req);
    if (!["web","app"].includes(identity.channel)) {
      return res.status(403).json({ error: "account_link_must_start_from_authenticated_web_or_app" });
    }
    const result = await createIdentityLinkToken({ verifiedIdentity: identity });
    return res.status(200).json({
      token: result.token,
      expiresAt: result.expiresAt,
      instructions: "Send /link followed by this one-time code to the Ravanet Telegram bot within 10 minutes."
    });
  } catch (error) {
    const status = error.message === "internal_identity_secret_not_configured" ? 503
      : error.message === "DATABASE_RUNTIME_URL is not configured" ? 503 : 401;
    console.error("[ro-link-token] request failed", { name: error?.name || "Error" });
    return res.status(status).json({ error: status === 503 ? "account_link_temporarily_unavailable" : "identity_verification_failed" });
  }
}
