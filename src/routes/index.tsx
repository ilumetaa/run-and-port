import { createFileRoute } from "@tanstack/react-router";

// This is our own trusted game, not third-party content. Its unchanged code
// requires scripts for gameplay and same-origin storage for saved progress.
const gamePermissions = ["allow-scripts", "allow-same-origin"].join(" ");

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Pixel Dice" },
      { name: "description", content: "Roll, throw, and upgrade your dice in Pixel Dice." },
      { property: "og:title", content: "Pixel Dice" },
      { property: "og:description", content: "Roll, throw, and upgrade your dice in Pixel Dice." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function Index() {
  return (
    <iframe
      title="Pixel Dice"
      src="/game/index.html"
      sandbox={gamePermissions}
      allow="autoplay; fullscreen"
      style={{ position: "fixed", inset: 0, width: "100%", height: "100%", border: 0 }}
    />
  );
}
