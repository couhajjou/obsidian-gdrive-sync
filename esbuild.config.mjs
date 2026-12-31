import esbuild from "esbuild";
import * as fs from "fs";
import * as path from "path";
import process from "process";

const prod = process.argv[2] === "production";

// Load raw text files via `raw:` import prefix so bin/ & templates/ remain the single source of truth
const rawAssetPlugin = {
  name: "raw-asset",
  setup(build) {
    build.onResolve({ filter: /^raw:/ }, (args) => ({
      path: path.resolve(args.resolveDir, args.path.slice(4)),
      namespace: "raw-asset",
    }));
    build.onLoad({ filter: /.*/, namespace: "raw-asset" }, async (args) => ({
      contents: await fs.promises.readFile(args.path, "utf8"),
      loader: "text",
    }));
  },
};

const ctx = await esbuild.context({
  entryPoints: ["src/main.ts"],
  bundle: true,
  plugins: [rawAssetPlugin],
  external: [
    "obsidian",
    "electron",
    "@codemirror/autocomplete",
    "@codemirror/collab",
    "@codemirror/commands",
    "@codemirror/language",
    "@codemirror/lint",
    "@codemirror/search",
    "@codemirror/state",
    "@codemirror/view",
    "@lezer/common",
    "@lezer/highlight",
    "@lezer/lr",
  ],
  format: "cjs",
  platform: "node",
  target: "es2020",
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  treeShaking: true,
  outfile: "main.js",
});

if (prod) {
  await ctx.rebuild();
  await ctx.dispose();
} else {
  await ctx.watch();
}
