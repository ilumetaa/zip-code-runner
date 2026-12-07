import { createFileRoute, ClientOnly } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

const GameApp = lazy(() => import("@/game/GameApp"));

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "SMASHDOWN - Voxel Demolition" },
      { name: "description", content: "Voxel demolition sandbox with online multiplayer, PVP and ragdolls." },
    ],
    links: [
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "stylesheet", href: "https://fonts.googleapis.com/css2?family=Press+Start+2P&display=swap" },
    ],
  }),
  component: Index,
});

function Index() {
  return (
    <ClientOnly>
      <Suspense fallback={null}>
        <GameApp />
      </Suspense>
    </ClientOnly>
  );
}
