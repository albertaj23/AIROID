import { loadConfig } from './config.js';
import { startRelay } from './server.js';

const log = (line: string): void => {
  process.stdout.write(`${new Date().toISOString()} ${line}\n`);
};

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const server = await startRelay(config);
  log(`relay: listening on udp ${config.host}:${server.port}, ${config.hubs.length} hub(s)`);
  // Counters and table sizes only: no addresses, ids or payloads.
  const timer = config.statsSeconds
    ? setInterval(
        () => log(`relay: stats ${JSON.stringify(server.stats())}`),
        config.statsSeconds * 1000,
      )
    : undefined;
  const stop = (): void => {
    clearInterval(timer);
    void server.close().then(() => log('relay: stopped'));
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

main().catch((error: Error) => {
  console.error(`relay: ${error.message}`);
  process.exitCode = 1;
});
