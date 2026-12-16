// Kiểm tra nhanh cho CI: mọi file .js đúng cú pháp và app nạp được hết các module (không cần database).
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (p.endsWith(".js")) files.push(p);
  }
};
walk("src");
files.push("server.js");
for (const f of files) execFileSync(process.execPath, ["--check", f], { stdio: "inherit" });
console.log(`Cú pháp OK: ${files.length} file`);

process.env.JWT_SECRET ||= "ci-only-secret";
await import(pathToFileURL("src/app.js").href);
console.log("Nạp app OK");
process.exit(0);
