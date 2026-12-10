export interface ListenOptions {
  port: number;
  hostname?: string;
}

/**
 * Resolves Bun HTTP server bind options (`port` and optional `hostname`) from environment variables.
 * Set `HOST=127.0.0.1` (or `::1`) to bind exclusively to the local loopback interface.
 */
export function resolveListenOptions(env: {
  PORT?: string;
  HOST?: string;
}): ListenOptions {
  const parsedPort = parseInt(env.PORT || '3000', 10);
  const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 3000;
  const hostname = env.HOST?.trim() || undefined;

  return hostname ? { port, hostname } : { port };
}
