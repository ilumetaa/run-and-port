import { spawnSync } from "node:child_process";

const result = spawnSync(
  "bun",
  ["x", "vite", "build", "imported-game", "--config", "imported-game/vite.config.ts", "--outDir", "../public/game", "--emptyOutDir"],
  { stdio: "inherit" },
);

if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);