# ساخت دیتابیس واقعی روانت

این راهنما برای PostgreSQL مدیریت‌شده یا سرور PostgreSQL خودتان است. اطلاعات اتصال و کلیدها را در چت یا GitHub قرار ندهید.

## 1) ایجاد دیتابیس
- یک دیتابیس خالی و مستقل با نامی مثل `ravanet` بسازید؛ از دیتابیس عملیاتی پروژه دیگری استفاده نکنید.
- PostgreSQL 15 یا 16 را انتخاب کنید.
- یک کاربر/اتصال مالک برای اجرای Migrationها داشته باشید.
- یک کاربر جدا به نام `ro_runtime` بسازید. این کاربر نباید مالک جدول‌ها، superuser یا دارای `BYPASSRLS` باشد.

اگر سرویس شما ساخت Role از SQL را مجاز می‌کند، با حساب مالک اجرا کنید:
```sql
CREATE ROLE ro_runtime LOGIN PASSWORD 'A_LONG_RANDOM_PASSWORD';
```
در سرویس‌هایی که مدیریت Role از پنل انجام می‌شود، همان‌جا Role را بسازید.

## 2) اجرای Migration
در پوشه ریشه مخزن:
```bash
npm install
```
سپس متغیر `DATABASE_URL` را فقط در ترمینال خودتان روی connection string مالک تنظیم کنید و اجرا کنید:
```bash
npm run db:migrate
```
برای ارائه‌دهنده‌هایی که SSL اجباری دارند:
```bash
PGSSL=require npm run db:migrate
```
خروجی موفق باید شامل `applied 0001_core.sql, 0002_shared_identity_and_turns.sql and 0003_identity_link_tokens.sql` و `Database migrations complete.` باشد.

## 3) محدودسازی دسترسی
با حساب مالک، محتوای فایل `db/grants.example.sql` را اجرا کنید. این کار فقط دسترسی لازم را به `ro_runtime` می‌دهد و مالکیت جدول‌ها را منتقل نمی‌کند.

## 4) کلید رمزنگاری
یک کلید ۳۲ بایتی تصادفی بسازید:
```bash
openssl rand -base64 32
```
خروجی را در Secret Manager ارائه‌دهنده یا Environment Variables امن Vercel ذخیره کنید:
- `RO_DATA_ENCRYPTION_KEYS`: JSON مثل `{"v1":"خروجی_کلید"}`
- `RO_DATA_ENCRYPTION_ACTIVE_VERSION`: مقدار `v1`

کلید را در فایل، GitHub، چت یا دیتابیس ذخیره نکنید. نسخه‌های قبلی کلید را تا پایان مهاجرت داده‌ها نگه دارید.

## 5) هویت مشترک کانال‌ها و کلید داخلی

برای اتصال امن وب، اپ و تلگرام به یک حساب مشترک، راهنمای `docs/CHAT_PIPELINE.md` را اجرا کنید. هر Adapter باید هویت را خودش اعتبارسنجی کند و فقط از سمت سرور یک assertion امضاشده بسازد؛ مرورگر نباید کلید امضا را داشته باشد.

یک secret مستقل بسازید:

```bash
openssl rand -hex 32
```

آن را فقط در Environment Variables سمت سرور Vercel و Secret Manager سرویس‌های واسط قرار دهید: `RO_INTERNAL_AUTH_SECRET`. مقدار آن نباید در GitHub، کد فرانت‌اند یا چت قرار بگیرد.

## 6) متغیرهای اتصال
- `DATABASE_URL`: فقط برای Migration؛ هرگز در فرانت‌اند یا محیط عمومی قرار نگیرد.
- `DATABASE_RUNTIME_URL`: اتصال محدود `ro_runtime`؛ فقط در محیط سرور.
- `RO_INTERNAL_AUTH_SECRET`: کلید HMAC مشترک بین API و Adapterهای سروری؛ حداقل ۳۲ بایت.
- `RO_DATA_ENCRYPTION_KEYS` و `RO_DATA_ENCRYPTION_ACTIVE_VERSION`: فقط در محیط سرور.

**فعلاً این متغیرها را به Production وصل نکنید.** تا زمانی که احراز هویت واقعی، رضایت ذخیره‌سازی و جریان حذف/بازبینی حافظه در API تکمیل و تست نشده‌اند، چت فعلی چیزی را در دیتابیس ذخیره نمی‌کند. بعد از ساخت دیتابیس فقط نتیجه Migration و اعمال مجوزها را تأیید کنید؛ رمزها و connection string را ارسال نکنید.
