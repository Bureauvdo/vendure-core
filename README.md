# @bureauvdo/vendure-core

De gedeelde Vendure-basis van alle webshops van Bureau van den Oever
(template: [Bureauvdo/vendure-railway](https://github.com/Bureauvdo/vendure-railway)).
Bevat de exacte `@vendure/*`-versies, de Stripe- en Mollie-plugin, assets op een Railway Bucket,
mail, dashboard en database-instellingen. **Een Vendure-update voor alle shops = één nieuwe
versie van deze package.**

```ts
// apps/server/src/vendure-config.ts in een shop
import { bvdoConfig } from '@bureauvdo/vendure-core';
import { VendureConfig } from '@vendure/core';

export const config: VendureConfig = bvdoConfig({ dir: __dirname, plugins: [/* eigen */], config: {/* afwijkingen */} });
```

## CLI `bvdo-vendure` (vanuit apps/server, na `npm run build`)

| Commando | Doet |
|---|---|
| `migrate` | openstaande migraties op `DATABASE_URL` (Railway pre-deploy) |
| `init` | lege shop inrichten: Nederlands, EUR, prijzen incl. btw, btw 21/9/0, NL/BE/DE, verzending |
| `check` | tijdelijke database → migraties → schema moet gelijk zijn (CI) |
| `generate <naam>` | tijdelijke database → migraties → verschil als nieuwe migratie |

## Env

`DATABASE_URL`, `SUPERADMIN_USERNAME`, `SUPERADMIN_PASSWORD`, `COOKIE_SECRET`,
`VENDURE_ENCRYPTION_KEY` (verplicht in productie) · `PUBLIC_URL`, `STOREFRONT_URL`,
`ALLOWED_ORIGINS` · `S3_*` (Bucket) · `SMTP_*`, `EMAIL_FROM`, `EMAIL_FROM_NAME` · `APP_ENV=dev` lokaal.

## Release

1. Vendure-bump komt als Dependabot-PR (gegroepeerd). CI start de template-shop met deze build.
   Een waarschuwing "wijzigt het schema" betekent: shops hebben een migratie nodig.
2. Mergen, dan `npm version minor` (schema-wijziging of nieuwe Vendure-minor) of `patch`, en
   `git push --follow-tags`. De workflow publiceert naar npm.
3. Shops: zie `docs/UPDATING.md` in de template.
