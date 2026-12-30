// Lance le site et l'API sur une base de test pour essayer Fidelopass Connect.
// Usage: npm run connect:test   (cles lues dans .env ou FIDELOPASS_ENV_FILE, jamais affichees)
import { config } from 'dotenv';
import { spawn } from 'node:child_process';

config({ path: process.env.FIDELOPASS_ENV_FILE || '.env' });
const missing = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY'].filter((name) => !process.env[name]?.trim());
if (missing.length || process.env.NODE_ENV === 'production') {
  console.error(missing.length ? `A remplir dans .env : ${missing.join(', ')}` : 'Commande de test uniquement.');
  process.exit(1);
}

const [sitePort, apiPort] = ['4421', '3101'];
const site = `http://localhost:${sitePort}`;
const api = `http://localhost:${apiPort}`;
const env = {
  ...process.env,
  NODE_ENV: 'development',
  PORT: apiPort,
  PUBLIC_SUPABASE_URL: process.env.SUPABASE_URL,
  PUBLIC_SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY,
  PUBLIC_SITE_URL: site,
  ALLOW_LOOPBACK_PUBLIC_SITE_URL: 'true',
  APP_URL: site,
  PUBLIC_API_URL: api,
  API_URL: api,
  ALLOWED_ORIGINS: site,
  WALLET_REFRESH_INTERVAL_ENABLED: 'false',
  ASTRO_TELEMETRY_DISABLED: '1',
};

console.log(`Base       : ${new URL(process.env.SUPABASE_URL).host}`);
console.log(`Commercant : ${site}/dashboard/connect`);
console.log(`Connect    : Reglages techniques, adresse ${api}`);
console.log('Arret      : Ctrl+C\n');

const children = [
  spawn('node_modules/.bin/tsx', ['api/index.ts'], { env, stdio: 'inherit' }),
  spawn('node_modules/.bin/astro', ['dev', '--port', sitePort], { env, stdio: 'inherit' }),
];
const stop = () => children.forEach((child) => child.kill());
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
children.forEach((child) => child.on('exit', stop));
