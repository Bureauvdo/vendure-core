import { AssetServerPlugin, configureS3AssetStorage } from '@vendure/asset-server-plugin';
import {
    DefaultEncryptionStrategy,
    DefaultJobQueuePlugin,
    DefaultSchedulerPlugin,
    DefaultSearchPlugin,
    dummyPaymentHandler,
    LanguageCode,
    mergeConfig,
    VendureConfig,
} from '@vendure/core';
import { DashboardPlugin } from '@vendure/dashboard/plugin';
import { defaultEmailHandlers, EmailPlugin, FileBasedTemplateLoader } from '@vendure/email-plugin';
import { GraphiqlPlugin } from '@vendure/graphiql-plugin';
import { MolliePlugin } from '@vendure-community/mollie-plugin';
import { StripePlugin } from '@vendure-community/stripe-plugin';
import 'dotenv/config';
import path from 'path';

export interface SiteOptions {
    /** Geef `__dirname` van vendure-config.ts mee: daar zoekt de core `migrations/`. */
    dir: string;
    /** Eigen plugins van de site; komen na de core-plugins. */
    plugins?: NonNullable<VendureConfig['plugins']>;
    /** Alles wat de site verder wil overschrijven; gaat met Vendure's mergeConfig over de core heen. */
    config?: Partial<VendureConfig>;
    /** Eigen e-mailtemplates (map met dezelfde opbouw als @vendure/email-plugin/templates). */
    emailTemplatesDir?: string;
}

const env = process.env;
export const IS_DEV = env.APP_ENV === 'dev';

const trimSlash = (url = '') => url.trim().replace(/\/$/, '');

/** Publieke URL van de Vendure-server (Mollie-webhooks, asset-URL's). */
export function publicUrl(): string {
    if (env.PUBLIC_URL) return trimSlash(env.PUBLIC_URL);
    if (env.RAILWAY_PUBLIC_DOMAIN) return `https://${env.RAILWAY_PUBLIC_DOMAIN}`;
    return `http://localhost:${env.PORT || 3000}`;
}

export function storefrontUrl(): string {
    return trimSlash(env.STOREFRONT_URL) || 'http://localhost:3001';
}

function allowedOrigins(): string[] {
    return [
        storefrontUrl(),
        publicUrl(),
        ...(env.ALLOWED_ORIGINS ?? '').split(',').map(trimSlash),
    ].filter(Boolean);
}

function required(name: string): string {
    const value = env[name];
    if (!value && !IS_DEV) throw new Error(`Env-variabele ${name} ontbreekt (zie .env.example).`);
    return value ?? `dev-${name.toLowerCase()}`;
}

/**
 * De volledige Vendure-config van een Bureau van den Oever-shop. De site geeft alleen haar
 * eigen plugins en afwijkingen mee; Vendure-versies, betalingen (Stripe + Mollie), assets,
 * mail, dashboard en database komen hiervandaan, zodat een update één versie-bump is.
 */
export function bvdoConfig(site: SiteOptions): VendureConfig {
    // site.dir = apps/server/src (dev) of apps/server/dist (build); root = apps/server.
    const root = path.join(site.dir, '..');
    const port = +(env.PORT || 3000);

    const core: VendureConfig = {
        defaultLanguageCode: LanguageCode.nl,
        apiOptions: {
            hostname: IS_DEV ? 'localhost' : '0.0.0.0',
            port,
            adminApiPath: 'admin-api',
            shopApiPath: 'shop-api',
            trustProxy: IS_DEV ? false : 1,
            cors: {
                origin: allowedOrigins(),
                credentials: true,
                exposedHeaders: ['vendure-auth-token'],
            },
            middleware: [
                {
                    // Kale backend-URL → dashboard. Alle andere paden vallen erdoorheen.
                    route: '/',
                    handler: (req: any, res: any, next: () => void) => {
                        if (req.originalUrl === '/' || req.originalUrl.startsWith('/?')) {
                            return res.redirect(302, '/dashboard');
                        }
                        next();
                    },
                },
            ],
        },
        authOptions: {
            tokenMethod: ['bearer', 'cookie'],
            superadminCredentials: {
                identifier: required('SUPERADMIN_USERNAME'),
                password: required('SUPERADMIN_PASSWORD'),
            },
            cookieOptions: {
                secret: required('COOKIE_SECRET'),
                httpOnly: true,
                ...(IS_DEV ? {} : { secure: true, sameSite: 'lax' as const }),
            },
        },
        dbConnectionOptions: {
            type: 'postgres',
            url: env.DATABASE_URL || 'postgres://localhost:5432/vendure',
            synchronize: false,
            migrations: [path.join(site.dir, 'migrations/*.+(js|ts)')],
            logging: false,
            // ponytail: pool van 5; ophogen bij "connection pool"-timeouts onder load.
            poolSize: 5,
        },
        systemOptions: {
            // Versleutelt de Stripe-sleutels in de database (encryptSecrets hieronder).
            encryptionStrategy: new DefaultEncryptionStrategy({
                secret: required('VENDURE_ENCRYPTION_KEY'),
            }),
        },
        paymentOptions: {
            // Alleen lokaal: een nepbetaling om de checkout zonder Stripe/Mollie te testen.
            paymentMethodHandlers: IS_DEV ? [dummyPaymentHandler] : [],
        },
        plugins: [
            DefaultJobQueuePlugin.init({ useDatabaseForBuffer: true }),
            DefaultSchedulerPlugin.init(),
            DefaultSearchPlugin.init({ bufferUpdates: false, indexStockStatus: true }),
            AssetServerPlugin.init({
                route: 'assets',
                assetUploadDir: path.join(root, 'static/assets'),
                assetUrlPrefix: `${publicUrl()}/assets/`,
                ...(env.S3_BUCKET
                    ? {
                          storageStrategyFactory: configureS3AssetStorage({
                              bucket: env.S3_BUCKET,
                              credentials: {
                                  accessKeyId: env.S3_ACCESS_KEY_ID || '',
                                  secretAccessKey: env.S3_SECRET_ACCESS_KEY || '',
                              },
                              nativeS3Configuration: {
                                  endpoint: env.S3_ENDPOINT,
                                  region: env.S3_REGION || 'auto',
                                  // Nieuwe Railway Buckets: virtual-hosted; oude buckets soms path-style.
                                  forcePathStyle: env.S3_FORCE_PATH_STYLE === 'true',
                              },
                          }),
                      }
                    : {}),
            }),
            // Stripe en Mollie staan altijd aan. De klant zet een betaalmethode aan in het
            // dashboard (Instellingen → Betaalmethoden) en vult daar de API-sleutels in.
            StripePlugin.init({ storeCustomersInStripe: true, encryptSecrets: true }),
            MolliePlugin.init({ vendureHost: publicUrl() }),
            EmailPlugin.init({
                ...(IS_DEV || !env.SMTP_HOST
                    ? {
                          devMode: true as const,
                          outputPath: path.join(root, 'static/email/test-emails'),
                          route: 'mailbox',
                      }
                    : {
                          transport: {
                              type: 'smtp' as const,
                              host: env.SMTP_HOST,
                              port: +(env.SMTP_PORT || 587),
                              secure: env.SMTP_PORT === '465',
                              auth: { user: env.SMTP_USER || '', pass: env.SMTP_PASS || '' },
                          },
                      }),
                handlers: defaultEmailHandlers,
                templateLoader: new FileBasedTemplateLoader(
                    site.emailTemplatesDir ??
                        path.join(path.dirname(require.resolve('@vendure/email-plugin/package.json')), 'templates'),
                ),
                globalTemplateVars: {
                    fromAddress: `"${env.EMAIL_FROM_NAME || 'Webshop'}" <${env.EMAIL_FROM || 'noreply@example.com'}>`,
                    verifyEmailAddressUrl: `${storefrontUrl()}/verify`,
                    passwordResetUrl: `${storefrontUrl()}/reset-password`,
                    changeEmailAddressUrl: `${storefrontUrl()}/account/verify-email`,
                },
            }),
            DashboardPlugin.init({ route: 'dashboard', appDir: path.join(root, 'dist/dashboard') }),
            ...(IS_DEV ? [GraphiqlPlugin.init()] : []),
        ],
    };

    if (!IS_DEV && !env.SMTP_HOST) {
        console.warn('[vendure-core] SMTP_HOST ontbreekt: mails worden niet verstuurd maar in /mailbox gezet.');
    }

    const merged = mergeConfig(core, site.config ?? {});
    merged.plugins = [...(merged.plugins ?? []), ...(site.plugins ?? [])];
    return merged;
}
