import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const tmpDir = path.resolve(".bench-tmp");
try {
  execSync(
    `npx tsc --target ES2022 --module commonjs --moduleResolution node --esModuleInterop --skipLibCheck --outDir "${tmpDir}" scripts/benchmark.ts`,
    { stdio: "inherit" }
  );
  execSync(`node "${path.join(tmpDir, "scripts", "benchmark.js")}"`, {
    stdio: "inherit",
  });
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
