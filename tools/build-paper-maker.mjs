// Dedicated local build. No page, bundle or entry point in the website.
import { build } from "vite";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const folder = resolve(process.argv[2] || "paper-tool-dist");
const result = await build({
  configFile: false,
  publicDir: false,
  resolve: { alias: { $: resolve("src") } },
  build: {
    lib: { entry: resolve("src/paper-maker/main.ts"), name: "NiimDeskPaper", formats: ["iife"] },
    write: false,
    target: "es2022",
  },
});
const entries = (Array.isArray(result) ? result : [result]).flatMap(r => r.output);
if (entries.length !== 1 || entries[0].type !== "chunk") throw Error("The maker must be standalone.");
const read = name => readFile(name, "utf8");
const [shell, css, logo, license, zod] = await Promise.all([
  "src/paper-maker/index.html", "src/paper-maker/style.css", "src/assets/niimdesk-logo.svg", "LICENSE", "node_modules/zod/LICENSE",
].map(read));
const html = shell.replace("<!-- styles -->", () => "<style>" + css + "</style>")
  .replace("<!-- logo -->", () => logo)
  .replace("<!-- code -->", () => "<script>" + entries[0].code.replace(/<\/script/gi, "<\\/script") + "</script>")
  + "\n<!--\n" + license + "\nZod\n" + zod + "\n-->\n";
await mkdir(folder, { recursive: true });
const output = resolve(folder, "NiimDesk-Paper.html");
await writeFile(output, html);
console.log(output);
