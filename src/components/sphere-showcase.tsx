"use client";

import dynamic from "next/dynamic";
import { useMemo, useState, useSyncExternalStore } from "react";
import * as THREE from "three";
import type {
  OrbKineticAction,
  OrbKineticPhase,
} from "@/components/ai-black-hole-zero";

const AIBlackHoleZero = dynamic(
  () => import("@/components/ai-black-hole-zero"),
  {
    ssr: false,
    loading: () => (
      <div className="grid h-full w-full place-items-center font-mono text-[10px] uppercase tracking-[0.24em] opacity-35">
        Initialising WebGL
      </div>
    ),
  },
);

const subscribeReducedMotion = (callback: () => void) => {
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
};

const readReducedMotion = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

type Theme = "dark" | "light" | "graphite" | "chromatic";
type Surface = "viewport" | "orb";
type ChromaticMode = "mono" | "spectrum";
type ChromaticBackdrop = "light" | "dark";

const themes: Theme[] = ["dark", "light", "graphite", "chromatic"];
const surfaces: Surface[] = ["viewport", "orb"];

function buildAnalogousSwatchGradient(hex: string) {
  const base = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  base.getHSL(hsl);
  const shift = (dh: number, sMul: number, dl: number) => {
    const h = (((hsl.h + dh) % 1) + 1) % 1;
    const s = THREE.MathUtils.clamp(hsl.s * sMul, 0, 0.96);
    const l = THREE.MathUtils.clamp(hsl.l + dl, 0.28, 0.88);
    return `#${new THREE.Color().setHSL(h, s, l).getHexString()}`;
  };
  const left = shift(-0.022, 0.8, 0.1);
  const mid = shift(0, 1, 0);
  const right = shift(0.022, 1.1, -0.07);
  return `linear-gradient(135deg, ${left} 0%, ${mid} 50%, ${right} 100%)`;
}

const phaseLabel: Record<OrbKineticPhase, string> = {
  idle: "点击球面触发轻盈玻璃微澜，顺势释放边缘流体经透镜扩散",
  diffusing: "玻璃微澜扫过球缘 · 边缘同源流体经透镜轻盈扩散中",
  absorbing: "原生引力轨道散落雾滴经透镜吸收并与球内联动…",
  "genesis-glass": "阶段 1/2 · GlassSurface 质感光学玻璃球扫光成形",
  "genesis-filling": "阶段 2/2 · 原生引力轨道雾滴经透镜向内吸收填充",
  "vanish-release": "阶段 1/2 · 玻璃球与内部流体同步向外扩展",
  "vanish-vaporize": "阶段 2/2 · 经透镜向外利落扩散消散",
  vanished: "球体已消散 · 点击画布或「无中生有」重新凝结",
};

export default function SphereShowcase() {
  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    readReducedMotion,
    () => false,
  );
  const [theme, setTheme] = useState<Theme>("chromatic");
  const [surface, setSurface] = useState<Surface>("orb");
  const [chromaticColor, setChromaticColor] = useState("#6978ff");
  const [chromaticMode, setChromaticMode] = useState<ChromaticMode>("mono");
  const [chromaticBackdrop, setChromaticBackdrop] =
    useState<ChromaticBackdrop>("light");
  const [kineticRequest, setKineticRequest] = useState<{
    id: number;
    action: OrbKineticAction;
  } | null>(null);
  const [kineticPhase, setKineticPhase] = useState<OrbKineticPhase>("idle");

  const light =
    theme === "dark"
      ? false
      : theme === "chromatic"
        ? chromaticBackdrop === "light"
        : true;
  const isChromaticOrb = theme === "chromatic" && surface === "orb";

  const swatchBackground = useMemo(
    () => buildAnalogousSwatchGradient(chromaticColor),
    [chromaticColor],
  );

  const triggerKinetic = (action: OrbKineticAction) => {
    setKineticRequest((prev) => ({
      id: (prev?.id ?? 0) + 1,
      action,
    }));
  };

  const frameSurface = surface === "orb"
    ? "bg-transparent"
    : light
      ? "bg-white"
      : "bg-[#020208]";

  const pillSurfaceClass = light
    ? "border-black/10 bg-white/80 backdrop-blur-md"
    : "border-white/15 bg-black/45 backdrop-blur-md";

  const activePillClass = light
    ? "bg-black text-white"
    : "bg-white text-black";

  return (
    <main
      className={`relative min-h-svh overflow-hidden transition-colors duration-300 ${
        light ? "bg-[#f1f3f7] text-[#10131c]" : "bg-[#020208] text-white"
      }`}
    >
      <section className="relative min-h-svh w-full">
        <div className={`absolute inset-0 ${frameSurface}`}>
          <AIBlackHoleZero
            paused={reducedMotion}
            lensEnabled={surface === "orb"}
            theme={theme}
            chromaticMode={chromaticMode}
            chromaticBackdrop={chromaticBackdrop}
            color={chromaticColor}
            kineticRequest={kineticRequest}
            onKineticPhaseChange={setKineticPhase}
            className="absolute inset-0 h-full w-full"
          />
        </div>
      </section>

      <header className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-4 p-5 sm:p-8">
        <div className="shrink-0">
          <p className="font-mono text-[9px] uppercase tracking-[0.22em] opacity-42 sm:text-[10px]">
            AI Blob × Black Hole
          </p>
          <h1 className="mt-2 text-lg font-medium tracking-[-0.035em] sm:text-xl">
            Adaptive surface study
          </h1>
        </div>

        <div className="pointer-events-auto flex max-w-[40rem] flex-wrap justify-end gap-2">
          {theme === "chromatic" && (
            <div className="flex flex-wrap items-center justify-end gap-2">
              <div className={`flex rounded-full border p-1 ${pillSurfaceClass}`}>
                {(["light", "dark"] as ChromaticBackdrop[]).map((item) => (
                  <button
                    key={item}
                    type="button"
                    aria-pressed={chromaticBackdrop === item}
                    onClick={() => setChromaticBackdrop(item)}
                    className={`rounded-full px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.14em] transition-colors ${
                      chromaticBackdrop === item
                        ? activePillClass
                        : "opacity-45 hover:opacity-75"
                    }`}
                  >
                    {item === "light" ? "白底" : "黑底"}
                  </button>
                ))}
              </div>

              <div className={`flex rounded-full border p-1 ${pillSurfaceClass}`}>
                {(["mono", "spectrum"] as ChromaticMode[]).map((item) => (
                  <button
                    key={item}
                    type="button"
                    aria-pressed={chromaticMode === item}
                    onClick={() => setChromaticMode(item)}
                    className={`rounded-full px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.14em] transition-colors ${
                      chromaticMode === item
                        ? activePillClass
                        : "opacity-45 hover:opacity-75"
                    }`}
                  >
                    {item === "mono" ? "邻近色" : "彩色"}
                  </button>
                ))}
              </div>

              {chromaticMode === "mono" && (
                <label
                  className={`flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1 font-mono text-[9px] uppercase tracking-[0.14em] ${pillSurfaceClass}`}
                >
                  Color
                  <span
                    className="relative size-5 overflow-hidden rounded-full border border-black/15 shadow-sm"
                    style={{ background: swatchBackground }}
                  >
                    <input
                      type="color"
                      aria-label="Choose orb base color"
                      value={chromaticColor}
                      onChange={(event) => setChromaticColor(event.target.value)}
                      className="absolute inset-0 size-full cursor-pointer opacity-0"
                    />
                  </span>
                </label>
              )}
            </div>
          )}

          <div className={`flex rounded-full border p-1 ${pillSurfaceClass}`}>
            {themes.map((item) => (
              <button
                key={item}
                type="button"
                aria-pressed={theme === item}
                onClick={() => setTheme(item)}
                className={`rounded-full px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.14em] transition-colors ${
                  theme === item
                    ? activePillClass
                    : "opacity-45 hover:opacity-75"
                }`}
              >
                {item}
              </button>
            ))}
          </div>

          <div className={`flex rounded-full border p-1 ${pillSurfaceClass}`}>
            {surfaces.map((item) => (
              <button
                key={item}
                type="button"
                aria-pressed={surface === item}
                onClick={() => setSurface(item)}
                className={`rounded-full px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.14em] transition-colors ${
                  surface === item
                    ? activePillClass
                    : "opacity-45 hover:opacity-75"
                }`}
              >
                {item}
              </button>
            ))}
          </div>
        </div>
      </header>

      {isChromaticOrb && (
        <div className="pointer-events-none fixed inset-x-0 bottom-[4.75rem] z-30 flex flex-col items-center gap-2 px-4">
          <div
            className={`pointer-events-auto flex items-center gap-1 rounded-full border p-1 backdrop-blur-xl ${
              light
                ? "border-black/10 bg-white/82 shadow-[0_10px_32px_rgba(14,22,48,.12)]"
                : "border-white/15 bg-black/55 shadow-[0_10px_32px_rgba(0,0,0,.45)]"
            }`}
          >
            <button
              type="button"
              disabled={reducedMotion}
              aria-pressed={kineticPhase === "diffusing"}
              onClick={() => triggerKinetic("diffuse")}
              className={`touch-manipulation rounded-full px-3.5 py-1.5 font-mono text-[10px] tracking-[0.12em] transition ${
                kineticPhase === "diffusing"
                  ? activePillClass
                  : light
                    ? "text-black/62 hover:bg-black/5 hover:text-black"
                    : "text-white/65 hover:bg-white/10 hover:text-white"
              } disabled:opacity-35`}
            >
              扩散 Diffuse
            </button>
            <button
              type="button"
              disabled={reducedMotion}
              aria-pressed={kineticPhase === "absorbing"}
              onClick={() => triggerKinetic("absorb")}
              className={`touch-manipulation rounded-full px-3.5 py-1.5 font-mono text-[10px] tracking-[0.12em] transition ${
                kineticPhase === "absorbing"
                  ? activePillClass
                  : light
                    ? "text-black/62 hover:bg-black/5 hover:text-black"
                    : "text-white/65 hover:bg-white/10 hover:text-white"
              } disabled:opacity-35`}
            >
              吸收 Absorb
            </button>
            <button
              type="button"
              disabled={reducedMotion}
              aria-pressed={
                kineticPhase === "genesis-glass" ||
                kineticPhase === "genesis-filling"
              }
              onClick={() => triggerKinetic("genesis")}
              className={`touch-manipulation rounded-full px-3.5 py-1.5 font-mono text-[10px] tracking-[0.12em] transition ${
                kineticPhase === "genesis-glass" ||
                kineticPhase === "genesis-filling"
                  ? activePillClass
                  : light
                    ? "text-black/62 hover:bg-black/5 hover:text-black"
                    : "text-white/65 hover:bg-white/10 hover:text-white"
              } disabled:opacity-35`}
            >
              无中生有 Genesis
            </button>
            <button
              type="button"
              disabled={reducedMotion}
              aria-pressed={
                kineticPhase === "vanish-release" ||
                kineticPhase === "vanish-vaporize" ||
                kineticPhase === "vanished"
              }
              onClick={() => triggerKinetic("vanish")}
              className={`touch-manipulation rounded-full px-3.5 py-1.5 font-mono text-[10px] tracking-[0.12em] transition ${
                kineticPhase === "vanish-release" ||
                kineticPhase === "vanish-vaporize" ||
                kineticPhase === "vanished"
                  ? activePillClass
                  : light
                    ? "text-black/62 hover:bg-black/5 hover:text-black"
                    : "text-white/65 hover:bg-white/10 hover:text-white"
              } disabled:opacity-35`}
            >
              消失 Vanish
            </button>
          </div>
          <p
            className={`font-mono text-[10px] tracking-[0.08em] ${
              light ? "text-black/48" : "text-white/50"
            }`}
          >
            {reducedMotion ? "已开启减少动态模式" : phaseLabel[kineticPhase]}
          </p>
        </div>
      )}

      <footer className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex items-end justify-between gap-6 p-5 font-mono text-[9px] uppercase leading-5 tracking-[0.15em] opacity-35 sm:p-8 sm:text-[10px]">
        <p>Transparent canvas · responsive renderer</p>
        <p className="text-right">
          {isChromaticOrb
            ? "Click orb repeatedly to diffuse · Move pointer to bend glass"
            : "Move pointer to bend gravity"}
        </p>
      </footer>
    </main>
  );
}
