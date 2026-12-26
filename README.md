# دانفیلو — منبع داده‌ی IMDb (GitHub)

این مخزن، داده‌ی چهار صفحه‌ی اختصاصی قالب دانفیلو را از IMDb می‌گیرد و به‌صورت JSON منتشر می‌کند تا سایت از GitHub بخواند (بدون خطای 451 و بدون `r.jina.ai`).

## فایل‌های خروجی

| فایل | صفحه‌ی سایت | کلیدهای هر آیتم |
| --- | --- | --- |
| `data/top-movies.json` | ۲۵۰ فیلم برتر IMDb | `id, rank, title, image, imdb_rate` |
| `data/top-series.json` | ۲۵۰ سریال برتر IMDb | `id, rank, title, image, imdb_rate` |
| `data/box-office.json` | باکس‌آفیس آخر هفته | `id, rank, title, image, weekend` |
| `data/upcoming-movies.json` | به‌زودی، فیلم‌ها | `id, title, full_title, date (YYYY-MM-DD), type, image` |
| `data/upcoming-series.json` | به‌زودی، سریال‌ها | `id, title, full_title, date (YYYY-MM-DD), type, image` |

هر فایل شکل `{ "updated_at": "...", "data": [ ... ] }` دارد. فایل باکس‌آفیس `weekend_start` و `weekend_end` هم دارد.

## آدرس‌ها (در تنظیمات دانفیلو)

آدرس‌ها را در «تنظیمات دانفیلو ← عمومی ← صفحات اختصاصی IMDb» بگذارید:

- آدرس منبع — ۲۵۰ فیلم برتر IMDb: `https://raw.githubusercontent.com/alipour69/danfilo-feeds/main/data/top-movies.json`
- آدرس منبع — ۲۵۰ سریال برتر IMDb: `https://raw.githubusercontent.com/alipour69/danfilo-feeds/main/data/top-series.json`
- آدرس منبع — باکس‌آفیس آخر هفته: `https://raw.githubusercontent.com/alipour69/danfilo-feeds/main/data/box-office.json`
- آدرس منبع — به‌زودی، فیلم‌ها: `https://raw.githubusercontent.com/alipour69/danfilo-feeds/main/data/upcoming-movies.json`
- آدرس منبع — به‌زودی، سریال‌ها: `https://raw.githubusercontent.com/alipour69/danfilo-feeds/main/data/upcoming-series.json`

## چطور کار می‌کند

- `scripts/update.mjs` از GraphQL عمومی IMDb (`https://api.graphql.imdb.com/`) می‌خواند:
  - چارت‌ها: `chartTitles` با `TOP_RATED_MOVIES` و `TOP_RATED_TV_SHOWS`
  - باکس‌آفیس: `boxOfficeWeekendChart`
  - به‌زودی: `comingSoon` با `MOVIE` و `TV`
- ورک‌فلو `.github/workflows/update.yml` هر روز ساعت ۰۴:۱۷ UTC (۰۷:۴۷ تهران) اجرا می‌شود و با دکمه‌ی **Run workflow** هم دستی اجرا می‌شود.
- فقط فایل‌هایی که دریافت‌شان موفق بوده عوض می‌شوند. اگر یک منبع خطا بدهد، فایل قبلی می‌ماند و اجرا قرمز می‌شود.
- داده‌ی خروجی فقط JSON است و هیچ کلید یا رمزی لازم ندارد.

## اجرای دستی روی کامپیوتر

```bash
node scripts/update.mjs
```

Node نسخه‌ی ۱۸ یا بالاتر کافی است. خروجی در پوشه‌ی `data/` نوشته می‌شود.
