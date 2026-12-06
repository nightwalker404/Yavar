# Architecture & Conventions

- **Money:** Stored strictly as integer Rials (`amount_rial`), never floats. Display defaults to Toman with a Rial/Toman toggle.
- **Tags:** Each transaction has one `primary_tag_id` (used for charts) and optional extra tags.
- **Dates:** Stored in UTC, displayed in Jalali.
- **UI:** Mobile-first, RTL (`dir="rtl"`), PWA-ready, with all assets and fonts bundled locally.
