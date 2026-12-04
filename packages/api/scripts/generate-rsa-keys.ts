import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const defaultKeysDir = path.resolve(currentDir, '../keys');
const privateKeyPath = path.join(defaultKeysDir, 'private.pem');
const publicKeyPath = path.join(defaultKeysDir, 'public.pem');

function main(): void {
  const forceOverwrite = process.argv.includes('--force');

  if (!forceOverwrite && (fs.existsSync(privateKeyPath) || fs.existsSync(publicKeyPath))) {
    process.stdout.write(
      `[LedgerGuard] RSA keys already exist in ${defaultKeysDir}. Pass --force to overwrite.\n`
    );
    return;
  }

  fs.mkdirSync(defaultKeysDir, { recursive: true });

  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 4096,
    publicKeyEncoding: {
      type: 'spki',
      format: 'pem',
    },
    privateKeyEncoding: {
      type: 'pkcs8',
      format: 'pem',
    },
  });

  fs.writeFileSync(privateKeyPath, privateKey, { mode: 0o600 });
  fs.writeFileSync(publicKeyPath, publicKey, { mode: 0o644 });

  try {
    fs.chmodSync(privateKeyPath, 0o600);
  } catch {
    // Windows NTFS ignores POSIX chmod bits; ignore safely.
  }

  process.stdout.write(
    `[LedgerGuard] Generated 4096-bit RSA keypair (git-ignored):\n` +
      `  Private key: ${privateKeyPath}\n` +
      `  Public key:  ${publicKeyPath}\n`
  );
}

main();
