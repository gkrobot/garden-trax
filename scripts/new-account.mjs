// Creates a login. Prints the SQL to run against the database and the authenticator key to scan.
//
//   node scripts/new-account.mjs <username>
//
// The password is typed at a hidden prompt, so it never lands in shell history.
// Then run the printed INSERT in the D1 Console (or `wrangler d1 execute garden-trax --remote --command "..."`).
import { pbkdf2Sync, randomBytes } from "node:crypto";

const username = (process.argv[2] ?? "").trim().toLowerCase();
if (!/^[a-z0-9]{2,32}$/.test(username)) {
  console.error("Usage: node scripts/new-account.mjs <username>   (2-32 lowercase letters and digits)");
  process.exit(1);
}

// Same format and cost as src/crypto.ts: "pbkdf2$<iterations>$<saltHex>$<hashHex>".
const ITERATIONS = 100_000;
function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = pbkdf2Sync(password, salt, ITERATIONS, 32, "sha256");
  return `pbkdf2$${ITERATIONS}$${salt.toString("hex")}$${hash.toString("hex")}`;
}

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function base32(bytes) {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

function askHidden(question) {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) {
      // Piped input (for scripts and tests): read one line.
      let data = "";
      process.stdin.setEncoding("utf8");
      process.stdin.on("data", (chunk) => (data += chunk));
      process.stdin.on("end", () => resolve(data.split("\n")[0]));
      process.stdin.on("error", reject);
      return;
    }
    process.stdout.write(question);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding("utf8");
    let input = "";
    const onData = (ch) => {
      for (const c of ch) {
        if (c === "\r" || c === "\n" || c === "\u0004") {
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdin.off("data", onData);
          process.stdout.write("\n");
          return resolve(input);
        }
        if (c === "\u0003") process.exit(130);
        if (c === "\u007f") input = input.slice(0, -1);
        else input += c;
      }
    };
    process.stdin.on("data", onData);
  });
}

const password = await askHidden("Password (12+ characters): ");
if (password.length < 12) {
  console.error("Use at least 12 characters.");
  process.exit(1);
}

const secret = base32(randomBytes(20));
const now = new Date().toISOString();
const uri = `otpauth://totp/${encodeURIComponent(`Sprinkle & Sprout:${username}`)}?secret=${secret}&issuer=${encodeURIComponent("Sprinkle & Sprout")}&algorithm=SHA1&digits=6&period=30`;

console.log("\n1. Add this key to your authenticator app (enter it manually, or open the link as a QR code):");
console.log(`   Key:  ${secret}`);
console.log(`   Link: ${uri}`);
console.log("\n2. Run this SQL against the garden-trax database:\n");
console.log(
  `INSERT INTO accounts (username, password_hash, totp_secret, created_at) VALUES ('${username}', '${hashPassword(password)}', '${secret}', '${now}');`,
);
