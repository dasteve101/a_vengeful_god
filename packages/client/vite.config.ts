import { defineConfig } from "vite";

// Served from https://dasteve101.github.io/a_vengeful_god/ on GitHub Pages.
export default defineConfig({
  base: process.env.GITHUB_PAGES ? "/a_vengeful_god/" : "/",
  build: { outDir: "dist", target: "es2022" },
});
