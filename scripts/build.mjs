// Copy the website's pages to dist/, leaving out the server code and tooling.
import { cp, mkdir, readdir, rm } from "node:fs/promises";

const SKIP = new Set(["node_modules", "dist", "netlify", "scripts", "tests", "package.json", "package-lock.json", "netlify.toml", "README.md"]);

await rm("dist", { recursive: true, force: true });
await mkdir("dist");
for (const name of await readdir(".")) {
  if (SKIP.has(name) || name.startsWith(".")) continue;
  await cp(name, `dist/${name}`, { recursive: true });
  console.log("copied", name);
}
