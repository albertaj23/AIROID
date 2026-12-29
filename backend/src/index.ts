import type { AuthModule } from './modules/auth/index.js';
import { renderStartupBanner, type NetworkModule } from './modules/network/index.js';
import { createNexusApp } from './server/app.js';
import { loadConfig, loadDotEnv } from './server/config.js';

// Before anything is written: the database, its copies and the key are for the hub's user only.
process.umask(0o077);
loadDotEnv();
const config = loadConfig();
const { app, modules } = await createNexusApp(config, { logger: true });
const network = modules.network as NetworkModule;
const auth = modules.auth as AuthModule;

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'shutting down');
  // Tell WebSocket clients before their connections are closed.
  network.shuttingDown();
  await app.close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({
  host: config.host,
  port: config.port,
  // Fastify names every interface it listens on; the online hub names no address of its own.
  ...(config.hosted ? { listenTextResolver: () => 'listening' } : {}),
});

// Human-readable printout (BE-010): hub URLs and, in LAN mode, URL-only pairing QR codes. The
// online hub has no one at its terminal: its log says enough.
if (config.hosted) app.log.info({ url: config.hosted.publicUrl }, 'hosted hub is running');
else
  process.stdout.write(`${renderStartupBanner(network.info(), { ansi: process.stdout.isTTY })}\n`);

// First run (ADR-0008): no account yet. The code goes to the terminal only, never to the log.
const setupCode = auth.services.setupCode();
if (setupCode) {
  const local = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
  process.stdout.write(
    [
      '',
      'First run: no account exists yet.',
      `  On this Mac, open ${local} and create the admin account (no code needed).`,
      `  From another device, open one of the addresses above and enter this setup code:`,
      '',
      `      ${setupCode}`,
      '',
      '  The code works once and changes every time the hub starts until the account exists.',
      '',
    ].join('\n'),
  );
}
