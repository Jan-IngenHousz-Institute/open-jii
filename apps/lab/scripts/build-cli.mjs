import { build } from "vite";

const entries = process.argv.slice(2);
await build({
  configFile: false,
  envDir: false,
  publicDir: false,
  build: {
    ssr: true,
    target: "node26",
    outDir: ".local/cli",
    rolldownOptions: {
      input: entries.map((name) => `scripts/${name}.ts`),
      output: { entryFileNames: "[name].mjs" },
    },
  },
});
