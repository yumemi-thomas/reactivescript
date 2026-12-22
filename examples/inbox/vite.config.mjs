import solid from "@solidjs/vite-plugin";

export default {
  plugins: [solid({ start: { nodeServer: true }, ssr: true, serverFunctions: true })],
  resolve: { dedupe: ["solid-js", "@solidjs/web", "@solidjs/signals"] },
};
