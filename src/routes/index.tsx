import { createFileRoute } from "@tanstack/react-router";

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
      sandbox="allow-scripts allow-same-origin"
      allow="autoplay; fullscreen"
      style={{ position: "fixed", inset: 0, width: "100%", height: "100%", border: 0 }}
    />
  );
}
