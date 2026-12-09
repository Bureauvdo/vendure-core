#!/usr/bin/env node
/**
 * bvdo-vendure: migraties voor een Vendure-site, vanuit apps/server (na `npm run build`).
 *
 *   bvdo-vendure migrate          pending migraties draaien op DATABASE_URL (Railway pre-deploy)
 *   bvdo-vendure init             lege shop inrichten voor NL: euro, prijzen incl. btw, btw 21/9/0%,
 *                                 landen, verzendmethoden (doet niets als er al landen zijn)
 *   bvdo-vendure check            verse tijdelijke database → migraties → schema moet gelijk zijn (CI)
 *   bvdo-vendure generate <naam>  verse tijdelijke database → migraties → verschil als nieuwe
 *                                 migratie in src/migrations (na een Vendure-update of custom field)
 *
 * check en generate raken DATABASE_URL zelf niet: ze maken ernaast een tijdelijke database aan
 * (dus de gebruiker heeft CREATEDB nodig, lokaal en in CI is dat zo) en ruimen die weer op.
 */
import 'dotenv/config';
import {
    bootstrapWorker,
    ChannelService,
    Country,
    CurrencyCode,
    generateMigration,
    InitialData,
    LanguageCode,
    RequestContextService,
    runMigrations,
    TransactionalConnection,
    VendureConfig,
} from '@vendure/core';
import { populateInitialData } from '@vendure/core/cli';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Client } from 'pg';

function loadConfig(): VendureConfig {
    const file = path.resolve(process.env.VENDURE_CONFIG || 'dist/vendure-config.js');
    if (!fs.existsSync(file)) throw new Error(`${file} bestaat niet: eerst \`npm run build\`.`);
    return require(file).config;
}

async function withTempDatabase<T>(config: VendureConfig, fn: (config: VendureConfig) => Promise<T>): Promise<T> {
    const url = new URL((config.dbConnectionOptions as { url: string }).url);
    const name = `vendure_tmp_${process.pid}_${Date.now()}`;
    const admin = new Client({ connectionString: Object.assign(new URL(url), { pathname: '/postgres' }).toString() });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${name}"`);
    try {
        const tmpUrl = Object.assign(new URL(url), { pathname: `/${name}` }).toString();
        return await fn({ ...config, dbConnectionOptions: { ...config.dbConnectionOptions, url: tmpUrl } as any });
    } finally {
        await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
        await admin.end();
    }
}

const NL_DATA: InitialData = {
    defaultLanguage: LanguageCode.nl,
    defaultZone: 'Europa',
    // Elk tarief wordt ook een btw-categorie (Hoog/Laag/Nul) voor producten.
    taxRates: [
        { name: 'Hoog', percentage: 21 },
        { name: 'Laag', percentage: 9 },
        { name: 'Nul', percentage: 0 },
    ],
    countries: [
        { name: 'Nederland', code: 'NL', zone: 'Europa' },
        { name: 'België', code: 'BE', zone: 'Europa' },
        { name: 'Duitsland', code: 'DE', zone: 'Europa' },
    ],
    shippingMethods: [
        { name: 'Standaard verzending', price: 695 },
        { name: 'Afhalen', price: 0 },
    ],
    // Stripe en Mollie zet de klant zelf aan in het dashboard (met de eigen API-sleutels).
    paymentMethods:
        process.env.APP_ENV === 'dev'
            ? [{ name: 'Testbetaling', handler: { code: 'dummy-payment-handler', arguments: [{ name: 'automaticSettle', value: 'true' }] } }]
            : [],
    collections: [],
};

async function init(config: VendureConfig) {
    const { app } = await bootstrapWorker(config);
    try {
        if (await app.get(TransactionalConnection).rawConnection.getRepository(Country).count()) {
            console.log('Shop is al ingericht (er zijn landen): init overgeslagen.');
            return;
        }
        await populateInitialData(app, NL_DATA);
        const ctx = await app.get(RequestContextService).create({ apiType: 'admin' });
        const channels = app.get(ChannelService);
        const channel = await channels.getDefaultChannel();
        await channels.update(ctx, {
            id: channel.id,
            defaultLanguageCode: LanguageCode.nl,
            availableLanguageCodes: [LanguageCode.nl],
            defaultCurrencyCode: CurrencyCode.EUR,
            availableCurrencyCodes: [CurrencyCode.EUR],
            pricesIncludeTax: true,
        });
        console.log('Shop ingericht: Nederlands, EUR, prijzen incl. btw, btw 21/9/0%, NL/BE/DE, 2 verzendmethoden.');
    } finally {
        await app.close();
    }
}

async function main() {
    const [command, name] = process.argv.slice(2);
    const config = loadConfig();

    if (command === 'migrate') {
        const ran = await runMigrations(config);
        console.log(ran.length ? `Migraties gedraaid: ${ran.join(', ')}` : 'Geen openstaande migraties.');
        return;
    }

    if (command === 'init') return init(config);

    if (command === 'check' || command === 'generate') {
        if (command === 'generate' && !name) throw new Error('Gebruik: bvdo-vendure generate <naam>');
        const outputDir =
            command === 'check'
                ? fs.mkdtempSync(path.join(os.tmpdir(), 'vendure-check-'))
                : path.resolve('src/migrations');
        const file = await withTempDatabase(config, async tmp => {
            await runMigrations(tmp);
            return generateMigration(tmp, { name: name ?? 'schema-check', outputDir });
        });
        if (command === 'generate') {
            console.log(file ? `Nieuwe migratie: ${path.relative(process.cwd(), file)}` : 'Schema is gelijk: geen migratie nodig.');
            return;
        }
        if (file) {
            console.error('Schema wijkt af van de migraties. Draai `npm run migrate:create -- <naam>` en commit het resultaat:\n');
            console.error(fs.readFileSync(file, 'utf8'));
            process.exit(1);
        }
        console.log('Schema-check OK: migraties dekken het volledige schema.');
        return;
    }

    console.error('Gebruik: bvdo-vendure <migrate | init | check | generate <naam>>');
    process.exit(2);
}

main()
    .then(() => process.exit(0))
    .catch(err => {
        console.error(err instanceof Error ? err.message : err);
        process.exit(1);
    });
