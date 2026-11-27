import { env } from './config/env.js';
import { buildApp } from './app.js';

async function start() {
  const app = await buildApp();
  try {
    await app.listen({ port: env.PORT, host: env.HOST });
    console.log(`Ombor.uz ERP API listening on http://${env.HOST}:${env.PORT}`);
    console.log(`OpenAPI Docs at http://${env.HOST}:${env.PORT}/api/v1/docs`);
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

start();
