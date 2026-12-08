# Play Store listing assets

Copy these into Google Play Console → **Grow** → **Store presence** → **Main store listing**.

| File | Play Console field | Limit |
| --- | --- | --- |
| `en-US/title.txt` | App name | 30 characters |
| `en-US/short-description.txt` | Short description | 80 characters |
| `en-US/full-description.txt` | Full description | 4000 characters |
| `play-icon-512.png` | App icon | 512×512 PNG |
| `play-feature-1024x500.png` | Feature graphic | 1024×500 PNG |

Also required for production:

1. **Phone screenshots** — at least 2 (login / My Day / collections). Capture from a real phone or emulator after signing in.
2. **Privacy policy URL** — `https://madiba-sfa.vercel.app/privacy`
3. **Data safety** — declare location (precise, background), photos, account info; data encrypted in transit; no sale of data; app is for work/business.
4. **App access** — choose **All or some functionality is restricted** and provide a demo company login for Play review (or explain that login is employer-issued and supply a reviewer account).
5. **Ads** — No.
6. **Content rating** — complete questionnaire (business / productivity).
7. **Target audience** — 18+.

Do not commit keystores or service-account JSON here.
