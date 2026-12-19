import { resolve } from "node:path";
import { defineConfig } from "vite";

export default defineConfig({
  // Relative assets keep the built project working under a virtual directory.
  base: "./",

  // `npm run dev` serves the pages but not the relay, which is the .NET host
  // (`npm run serve`, port 5123). The game resolves its socket against the page
  // (`coopUrl('ws/mp')`), so in dev that is this server's /ws/mp, and this is
  // what carries it across. Production needs none of it: the host serves the
  // built pages and the relay from one origin.
  server: {
    proxy: {
      "/ws/mp": { target: "ws://localhost:5123", ws: true, changeOrigin: true },
    },
  },

  build: {
    target: "es2022",
    outDir: resolve(__dirname, "host/wwwroot"),
    emptyOutDir: true,
    // The 3D view (three.js, about 510 kB) is a chunk of its own, fetched only
    // when a 3D view is first chosen; that is the splitting the default
    // 500 kB warning asks for, so the limit sits just above it.
    chunkSizeWarningLimit: 600,

    // Vite only discovers one HTML entry by default. Listing every page is what
    // makes the production build contain the same pages as dev: the game at the
    // root, and the demo index beside the demos it links to.
    rollupOptions: { input: {
      home: resolve(__dirname, "index.html"),
      demos: resolve(__dirname, "demos/index.html"),
      "demo-input-controls": resolve(__dirname, "demos/input-controls/index.html"),
      "demo-sound-effects": resolve(__dirname, "demos/sound-effects/index.html"),
      "demo-explosion-designer": resolve(__dirname, "demos/explosion-designer/index.html"),
      "demo-hud-designer": resolve(__dirname, "demos/hud-designer/index.html"),
      "demo-rollback": resolve(__dirname, "demos/rollback/index.html"),
    } },
  },
});
