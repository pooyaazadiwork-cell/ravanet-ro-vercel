/**
 * Telegram adapter for the shared Ravanet conversation pipeline.
 * Telegram authenticates the webhook; chat-v2 owns identity resolution, consent,
 * shared context, model invocation, safety and persistence.
 */
import { randomUUID, timingSafeEqual } from "node:crypto";
import chatV2Handler from "./chat-v2.js";
import { signIdentityAssertion } from "../ro-live/server/identity_assertion.mjs";
import { consumeIdentityLinkToken } from "../db/repository.mjs";
import { cleanMessage } from "../ro-live/server/request_guard.mjs";

function safeEqual(a, b) {
  const left = Buffer.from(String(a || ""));
  const right = Buffer.from(String(b || ""));
  return left.length === right.length && left.length > 0 && timingSafeEqual(left, right);
}
function send(res, status, body) {
  return res.status(status).json(body);
}
async function sendTelegram(chatId, text, token) {
  const response = await fetch("https://api.telegram.org/bot" + token + "/sendMessage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text: String(text).slice(0, 4000) }),
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error("telegram_delivery_failed");
}

async function invokeSharedChat({ message, userId, chatId, messageId, host }) {
  const signed = signIdentityAssertion({
    provider: "telegram",
    subject: String(userId),
    channel: "telegram",
    requestId: randomUUID(),
    externalMessageId: `${chatId}:${messageId}`
  });
  const headers = {
    host: host || "telegram.internal",
    "x-ro-identity": signed.assertion,
    "x-ro-signature": signed.signature,
    "x-real-ip": "telegram-user-" + String(userId)
  };
  const response = {
    statusCode: 200, payload: null, headers: {},
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.payload = payload; return this; },
    end() { return this; },
    setHeader(name, value) { this.headers[name] = value; }
  };
  await chatV2Handler({ method: "POST", headers, body: { message } }, response);
  return { status: response.statusCode, body: response.payload };
}

export default async function handler(req, res) {
  if (req.method !== "POST") return send(res, 405, { ok: false, error: "method_not_allowed" });
  const expected = process.env.TELEGRAM_WEBHOOK_SECRET || "";
  const provided = req.headers?.["x-telegram-bot-api-secret-token"] || "";
  if (!expected) return send(res, 503, { ok: false, error: "webhook_secret_not_configured" });
  if (!safeEqual(provided, expected)) return send(res, 401, { ok: false, error: "unauthorized" });

  const token = process.env.TELEGRAM_BOT_TOKEN || "";
  if (!token) return send(res, 503, { ok: false, error: "telegram_bot_not_configured" });

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const message = body.message || body.edited_message;
    if (!message?.chat?.id || !message?.from?.id || !message.text) {
      return send(res, 200, { ok: true, ignored: true });
    }
    if (message.chat.type !== "private") {
      await sendTelegram(message.chat.id, "برای حفظ حریم خصوصی، لطفاً با روانت در گفتگوی خصوصی ربات صحبت کن.", token);
      return send(res, 200, { ok: true, ignored: true });
    }

    const userText = cleanMessage(message.text);
    if (!userText) return send(res, 200, { ok: true, ignored: true });
    if (String(message.text).length > 4000) {
      await sendTelegram(message.chat.id, "پیامت طولانی‌تر از محدوده مجازه. لطفاً کوتاه‌تر بفرست.", token);
      return send(res, 200, { ok: true });
    }
    if (userText === "/start") {
      await sendTelegram(message.chat.id, "من رو هستم؛ همراه هوشمند روانت. درمانگر نیستم؛ اینجام که در مسیر خودشناسی و سلامت روان همراهت باشم.", token);
      return send(res, 200, { ok: true });
    }

    const linkCommand = userText.match(/^\/link(?:@\w+)?\s+([A-Za-z0-9_-]{43})$/);
    if (linkCommand) {
      try {
        await consumeIdentityLinkToken({
          token: linkCommand[1],
          provider: "telegram",
          subject: String(message.from.id)
        });
        await sendTelegram(message.chat.id, "حساب تلگرام با موفقیت به حساب روانت متصل شد. از این به بعد اطلاعات و گفت‌وگوهای مجاز حساب مشترک خواهند بود.", token);
        return send(res, 200, { ok: true, linked: true });
      } catch (error) {
        const messageText = error.message === "identity_already_linked"
          ? "این حساب تلگرام قبلاً به حساب دیگری متصل شده است. برای جلوگیری از ادغام اشتباه، اتصال خودکار انجام نشد."
          : "کد اتصال نامعتبر یا منقضی شده است. از داخل حساب وب یا اپ یک کد تازه بگیر و دوباره امتحان کن.";
        await sendTelegram(message.chat.id, messageText, token);
        return send(res, 200, { ok: true, linked: false });
      }
    }

    const result = await invokeSharedChat({
      message: userText,
      userId: message.from.id,
      chatId: message.chat.id,
      messageId: message.message_id,
      host: req.headers?.host
    });

    if (result.status === 200 && typeof result.body?.reply === "string") {
      await sendTelegram(message.chat.id, result.body.reply, token);
      return send(res, 200, { ok: true, mode: result.body.mode, persisted: result.body.persisted === true });
    }
    if (result.status === 202) return send(res, 200, { ok: true, processing: true });
    await sendTelegram(message.chat.id, result.body?.reply || "الان امکان پاسخ‌گویی نیست؛ کمی بعد دوباره تلاش کن.", token);
    return send(res, 200, { ok: true, degraded: true });
  } catch (error) {
    console.error("[ro-telegram] shared chat failed", { name: error?.name || "Error" });
    return send(res, 200, { ok: false, error: "processing_failed" });
  }
}
