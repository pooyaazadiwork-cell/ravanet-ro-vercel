# رو روی تلگرام — راه‌اندازی امن

## ۱) ساخت ربات
1. در تلگرام به @BotFather پیام بده.
2. دستور /newbot را اجرا کن.
3. نام و username ربات را انتخاب کن.
4. توکن را در محیط امن نگه دار.

## ۲) متغیرهای Vercel
این دو متغیر را اضافه کن:
- TELEGRAM_BOT_TOKEN = توکن BotFather
- TELEGRAM_WEBHOOK_SECRET = یک رشته تصادفی قوی که خودت تولید می‌کنی

متغیرهای RO_LLM_API_KEY، RO_LLM_BASE_URL و RO_LLM_MODEL باید همان مقادیر فعلی مدل فعال روانت باشند؛ این پروژه نباید مدل را خودکار عوض کند.

پس از ذخیره، Preview/Production موردنظر را Redeploy کن.

## ۳) ثبت Webhook
درخواست setWebhook را با HTTPS و پارامتر secret_token ثبت کن:

https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://<VERCEL_DOMAIN>/api/telegram&secret_token=<URL_ENCODED_SECRET>

secret_token باید دقیقاً با TELEGRAM_WEBHOOK_SECRET یکسان باشد. توکن و secret را در چت، کد عمومی یا لاگ قرار نده.

## محدودیت فعلی
جلسه‌های تلگرام در حافظه موقت اجرا نگهداری می‌شوند و ممکن است با جابه‌جایی Instance از بین بروند. حافظه دائمی، حساب کاربری و همگام‌سازی تاریخچه تا زمان اتصال به هویت معتبر و PostgreSQL فعال نیستند.
