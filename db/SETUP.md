# راه‌اندازی PostgreSQL روانت روی Liara

این پروژه از PostgreSQL استاندارد استفاده می‌کند. مقصد اولیه میزبانی دیتابیس **Liara PostgreSQL** است؛ کد به SDK اختصاصی Liara وابسته نیست و از درایور رسمی Node.js یعنی `pg` استفاده می‌کند.

## 1) ساخت دیتابیس در Liara
1. در پنل Liara یک سرویس PostgreSQL مستقل برای روانت بسازید (ترجیحاً PostgreSQL 16).
2. دیتابیس را فقط برای روانت اختصاص دهید؛ از دیتابیس عملیاتی پروژه دیگری استفاده نکنید.
3. اطلاعات اتصال را از پنل Liara بردارید. آن‌ها را در GitHub یا چت قرار ندهید.
4. برای اجرای migration از حساب مالک/مدیر دیتابیس استفاده کنید و برای اجرای API یک حساب محدود و جداگانه `ro_runtime` در نظر بگیرید. اگر پلن/پنل Liara ساخت role جداگانه را محدود می‌کند، قبل از اتصال Production باید راهکار دسترسی حداقلی را بررسی کنیم؛ هرگز URL مالک را به runtime ندهید.

## 2) تنظیم محیط توسعه
در ریشه پروژه:
```bash
npm install
```

تنظیمات مرکزی دیتابیس در `ro-live/server/config/database.mjs` است. هیچ ماژولی نباید connection string یا تنظیمات SSL را مستقلاً تفسیر کند.

متغیرها:
- `DATABASE_TARGET=liara`: برچسب زیرساختی برای مستندسازی/تشخیص محیط؛ منطق برنامه همچنان PostgreSQL عمومی است.
- `DATABASE_SSL_MODE=require`: اتصال رمزنگاری‌شده با اعتبارسنجی گواهی.
- `DATABASE_URL`: connection string حساب migration/مالک؛ فقط برای اجرای migration.
- `DATABASE_RUNTIME_URL`: connection string حساب محدود runtime؛ فقط در محیط سرور.
- `DB_POOL_MAX`, `DB_IDLE_TIMEOUT_MS`, `DB_CONNECTION_TIMEOUT_MS`, `DB_STATEMENT_TIMEOUT_MS`: محدودیت‌های pool و timeout.

در محیط محلی، فقط در صورت نیاز می‌توان `DATABASE_SSL_MODE=disable` گذاشت. برای سرویس ابری، SSL را خاموش نکنید. اگر Liara گواهی CA اختصاصی ارائه کند، باید CA را به‌شکل امن به تنظیمات اضافه کنیم؛ اعتبارسنجی TLS را با `rejectUnauthorized=false` دور نزنید.

## 3) اجرای migration
`DATABASE_URL` را فقط در ترمینال امن خودتان روی آدرس حساب migration تنظیم کنید و اجرا کنید:
```bash
npm run db:migrate
```
Migrationها نسخه و checksum دارند؛ تغییر فایل migration که قبلاً اجرا شده باشد با خطای checksum متوقف می‌شود. خروجی موفق باید برای هر چهار migration پیام `applied` یا `skip` و در پایان `Database migrations complete.` داشته باشد.

## 4) دسترسی runtime
با حساب مالک، فایل `db/grants.example.sql` را بررسی و اجرا کنید تا مجوزهای محدود به `ro_runtime` داده شود. Runtime نباید superuser، مالک جدول یا دارای `BYPASSRLS` باشد. اگر ساخت role/اعمال grant در طرح Liara در دسترس نبود، قبل از فعال‌سازی ذخیره‌سازی باید راهکار رسمی همان پلن را مشخص کنیم.

## 5) کلیدهای امنیتی
کلید AES-256 را تولید کنید:
```bash
openssl rand -base64 32
```
سپس فقط در Secret Manager یا Environment Variables سمت سرور ذخیره کنید:
- `RO_DATA_ENCRYPTION_KEYS={"v1":"BASE64_KEY"}`
- `RO_DATA_ENCRYPTION_ACTIVE_VERSION=v1`

کلید HMAC مستقل:
```bash
openssl rand -hex 32
```
در `RO_INTERNAL_AUTH_SECRET` قرار دهید. این secret فقط بین API و adapterهای مورداعتماد سمت سرور مشترک است؛ هرگز به مرورگر یا اپ کلاینت ندهید.

## 6) حاکمیت حافظه
- Migration چهارم منشأ، حساسیت و وضعیت بازبینی حافظه را ثبت می‌کند.
- رکوردهای قدیمی با منشأ نامشخص به وضعیت `pending` می‌روند و تا بازبینی کاربر وارد context مدل نمی‌شوند.
- ایجاد، تأیید و ویرایش حافظه به رضایت فعال `memory_storage` نیاز دارد؛ مشاهده و حذف داده‌های قبلی برای کنترل حریم خصوصی حتی پس از لغو رضایت در دسترس می‌ماند.
- استخراج خودکار حافظه هنوز فعال نشده است؛ فعلاً فقط زیرساخت ثبت candidate و چرخه بازبینی آماده شده است.

## 7) قبل از فعال‌سازی
- هرگز connection string یا secret را در چت ارسال نکنید.
- ابتدا روی Preview و با داده آزمایشی تست می‌کنیم.
- تست RLS، نقش runtime، TLS، رضایت ذخیره‌سازی، حذف/بازبینی حافظه و اتصال احراز هویت واقعی باید موفق باشد.
- تا پیش از تأیید صریح، Production را به دیتابیس جدید وصل نکنید.
