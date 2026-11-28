import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

let managedJavaChild: ChildProcess | null = null;
let cleanupRegistered = false;

async function isJavaHealthUp(baseUrl: string, timeoutMs = 1200): Promise<boolean> {
  try {
    const res = await fetch(`${baseUrl}/api/java/health`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return false;
    const json = (await res.json()) as { status?: string };
    return json.status === 'UP';
  } catch {
    return false;
  }
}

function resolveLocalTarget(): { shouldManage: boolean; port: number; baseUrl: string } {
  const defaultPort = Number(process.env.JAVA_SERVER_PORT || 8081);
  const configured = process.env.JAVA_COMPUTE_URL?.trim();

  if (!configured) {
    return {
      shouldManage: true,
      port: defaultPort,
      baseUrl: `http://127.0.0.1:${defaultPort}`,
    };
  }

  try {
    const parsed = new URL(configured);
    const isLocalHost = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    if (!isLocalHost) {
      return { shouldManage: false, port: defaultPort, baseUrl: configured.replace(/\/$/, '') };
    }
    const port = parsed.port ? Number(parsed.port) : defaultPort;
    return {
      shouldManage: true,
      port,
      baseUrl: `http://127.0.0.1:${port}`,
    };
  } catch {
    return { shouldManage: false, port: defaultPort, baseUrl: configured };
  }
}

function registerCleanupHandlers(): void {
  if (cleanupRegistered) return;
  cleanupRegistered = true;

  const stopJava = () => {
    if (managedJavaChild && !managedJavaChild.killed) {
      try {
        managedJavaChild.kill('SIGTERM');
      } catch {
        // Ignore shutdown signal errors
      }
      managedJavaChild = null;
    }
  };

  process.once('exit', stopJava);
  process.once('SIGINT', () => {
    stopJava();
    process.exit(0);
  });
  process.once('SIGTERM', () => {
    stopJava();
    process.exit(0);
  });
}

/**
 * Ensures the Java 21 + Spring Boot + Orekit microservice is running locally when
 * the prebuilt Spring Boot JAR and a JVM are available, and wires JAVA_COMPUTE_URL.
 * Fails gracefully on Node-only hosts without Java installed.
 */
export async function ensureLocalJavaService(): Promise<void> {
  const target = resolveLocalTarget();
  if (!target.shouldManage) return;

  if (await isJavaHealthUp(target.baseUrl)) {
    if (!process.env.JAVA_COMPUTE_URL?.trim()) {
      process.env.JAVA_COMPUTE_URL = target.baseUrl;
    }
    console.log(`Connected to existing Java Spring Boot service at ${target.baseUrl}`);
    return;
  }

  const jarPath = path.resolve(
    process.cwd(),
    'java/target/neuraspace-orbital-engine-2.0.0.jar',
  );
  if (!fs.existsSync(jarPath)) {
    return;
  }

  registerCleanupHandlers();

  let spawnFailed = false;
  const child = spawn(
    'java',
    ['-Xmx256m', '-jar', jarPath, `--server.port=${target.port}`],
    {
      cwd: process.cwd(),
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, JAVA_SERVER_PORT: String(target.port) },
    },
  );
  managedJavaChild = child;

  child.on('error', (err) => {
    spawnFailed = true;
    managedJavaChild = null;
    console.warn(`Java compute auto-start skipped (${err.message}).`);
  });

  child.on('exit', () => {
    if (managedJavaChild === child) {
      managedJavaChild = null;
    }
  });

  child.stderr?.on('data', (chunk: Buffer) => {
    const line = chunk.toString('utf-8').trim();
    if (line && /ERROR|Exception|APPLICATION FAILED/i.test(line)) {
      console.error(`[java-service] ${line}`);
    }
  });

  const deadline = Date.now() + 15000;
  while (Date.now() < deadline && !spawnFailed) {
    if (await isJavaHealthUp(target.baseUrl, 900)) {
      if (!process.env.JAVA_COMPUTE_URL?.trim()) {
        process.env.JAVA_COMPUTE_URL = target.baseUrl;
      }
      console.log(`Java 21 + Spring Boot + Orekit service ready at ${target.baseUrl}`);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
}
