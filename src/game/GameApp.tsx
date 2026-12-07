"use client";

import { useEffect, useRef, useState } from "react";
import "./smashdown.css";
import "./pixel-menu.css";
import "./inventory.css";
import "./multiplayer.css";
import { SMASHDOWN_MARKUP } from "./markup";
import {
  decorateMapButtons,
  decorateMenu,
  installPixelTextures,
} from "./pixelMenu";

let mounted = false;

/** Menu decoration is cosmetic: it must never be able to stop the game from booting. */
function safely(step: () => void) {
  try {
    step();
  } catch (error) {
    console.warn("SMASHDOWN menu decoration skipped:", error);
  }
}

export default function GameApp() {
  const containerRef = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mounted) return;
    mounted = true;
    safely(installPixelTextures);
    el.innerHTML = SMASHDOWN_MARKUP;
    safely(decorateMenu);
    void import("./smashdown")
      .then(({ bootSmashdown }) => {
        bootSmashdown();
        safely(decorateMapButtons);
      })
      .catch((error: unknown) => {
        console.error(error);
        safely(decorateMapButtons);
        setFailed(error instanceof Error ? error.message : String(error));
      });
  }, []);

  return (
    <>
      <div ref={containerRef} style={{ position: "fixed", inset: 0 }} />
      {failed ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0b0c11] p-6">
          <div className="max-w-md text-center">
            <h1 className="text-lg text-[#ffd84a]">SMASHDOWN FAILED TO START</h1>
            <p className="mt-4 text-[10px] leading-6 text-[#aab3c5]">
              This game needs WebGL. Enable hardware acceleration or try another
              browser, then reload.
            </p>
            <p className="mt-4 break-words text-[8px] leading-5 text-[#5b6478]">
              {failed}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-6 border-3 border-[#5b6478] bg-[#0b0c11] px-5 py-3 text-[10px] text-[#f2f4f8] hover:border-[#ffd84a] hover:text-[#ffd84a]"
            >
              RELOAD
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
