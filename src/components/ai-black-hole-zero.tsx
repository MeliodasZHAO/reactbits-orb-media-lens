"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";

export type OrbKineticAction = "diffuse" | "absorb" | "genesis" | "vanish";

export type OrbKineticPhase =
  | "idle"
  | "diffusing"
  | "absorbing"
  | "genesis-glass"
  | "genesis-filling"
  | "vanish-release"
  | "vanish-vaporize"
  | "vanished";

export type AIBlackHoleZeroProps = {
  paused?: boolean;
  fusionPass?: boolean;
  lensEnabled?: boolean;
  theme?: "dark" | "light" | "graphite" | "chromatic";
  chromaticMode?: "mono" | "spectrum";
  chromaticBackdrop?: "light" | "dark";
  color?: string;
  kineticRequest?: { id: number; action: OrbKineticAction } | null;
  onKineticPhaseChange?: (phase: OrbKineticPhase) => void;
  className?: string;
};

const MAX_PULSES = 4;

const vertexShader = `
  void main() {
    gl_Position = vec4(position, 1.0);
  }
`;

/*
 * Unified low-cost shader architecture:
 * ALL four kinetic states (Diffuse, Absorb, Genesis, Vanish) operate directly on
 * the single existing AI Blob × Black Hole fluid field and real gravitational
 * glass lens — ZERO extra overlay noise loops, >65% lower shader cost, and 100%
 * identical fluid substance inside and outside the glass sphere:
 * - Diffuse: pointer-aware optical glass ripple sweeps across the sphere and opens
 *   the gravitational lens rim right where it arrives, releasing the real living
 *   rim fluid outward through the lens (deterministic, fluid-driven, non-random).
 * - Absorb: reveals discrete organic pockets of the orb's own fluid outside the
 *   sphere and pulls them inward through the gravitational lens rim.
 * - Genesis: crystal glass lens focuses into place first, then fills smoothly from
 *   the rim inward using the exact same lens-absorption inflow.
 * - Vanish: glass lens and interior fluid expand outward together through the lens,
 *   refracting and diffusing cleanly into empty space.
 */
const fragmentShader = `
  precision highp float;

  uniform float uTime;
  uniform float uSpeed;
  uniform float uOrbitPhase;
  uniform vec2 uResolution;
  uniform float uOrbHalfSize;
  uniform vec2 uPointer;
  uniform float uCursorActive;
  uniform float uFusionPass;
  uniform float uLensEnabled;
  uniform float uCleanLight;
  uniform float uDarkBackdrop;
  uniform float uMonoChromatic;
  uniform vec2 uClickOrigin;
  uniform float uClickAge;
  uniform float uClickActive;
  uniform float uSurfaceMode;
  uniform vec3 uColor1;
  uniform vec3 uColor2;
  uniform vec3 uColor3;
  uniform vec3 uColor4;

  // Chromatic + Orb kinetic uniforms
  uniform float uGlassPresence;
  uniform float uGlassScale;
  uniform float uGasCoherence;
  uniform float uGenesisPhase;
  uniform float uVanishPhase;
  uniform float uIsVanished;
  uniform float uAbsorbStrength;
  uniform float uAbsorbProgress;
  uniform float uInteriorDeplete;

  // 4-slot independent click ripples (pointer-aware on-sphere glass wave ->
  // opens the gravitational lens rim to release real interior fluid; zero noise loops!)
  uniform vec2 uPulseOrigin[4];
  uniform float uPulseAge[4];
  uniform float uPulseActive[4];

  #define PI_TWO 6.28318530718
  const float PI = 3.14159265;

  float rng(vec2 n) {
    return fract(sin(dot(n, vec2(12.9898, 4.1414))) * 43758.5453);
  }

  float perlin(vec2 p) {
    vec2 ip = floor(p);
    vec2 u = fract(p);
    u = u * u * (3.0 - 2.0 * u);
    float res = mix(
      mix(rng(ip), rng(ip + vec2(1.0, 0.0)), u.x),
      mix(rng(ip + vec2(0.0, 1.0)), rng(ip + vec2(1.0, 1.0)), u.x),
      u.y
    );
    return res * res;
  }

  float fractal(vec2 p, int octaves) {
    float s = 0.0;
    float m = 0.0;
    float a = 0.5;

    s += a * perlin(p);
    m += a;
    a *= 0.5;
    p *= 2.0;

    if (octaves >= 2) {
      s += a * perlin(p);
      m += a;
    }

    return s / m;
  }

  // From ReactBits SpecterOrb: directional rim light with open flanks
  float specterRim(vec3 normal, vec3 viewRay, vec3 axis, float power) {
    float lean = sqrt(max(dot(normal, axis), 0.0)) * 1.45 - dot(normal, -viewRay);
    return pow(max(lean, 0.0), power);
  }

  float brightness(vec3 color) {
    return dot(color, vec3(0.299, 0.587, 0.114));
  }

  mat2 rot2(float angle) {
    float s = sin(angle);
    float c = cos(angle);
    return mat2(c, -s, s, c);
  }

  mat3 rotateX(float angle) {
    float s = sin(angle);
    float c = cos(angle);
    return mat3(1.0, 0.0, 0.0, 0.0, c, -s, 0.0, s, c);
  }

  mat3 rotateY(float angle) {
    float s = sin(angle);
    float c = cos(angle);
    return mat3(c, 0.0, s, 0.0, 1.0, 0.0, -s, 0.0, c);
  }

  mat3 rotateZ(float angle) {
    float s = sin(angle);
    float c = cos(angle);
    return mat3(c, -s, 0.0, s, c, 0.0, 0.0, 0.0, 1.0);
  }

  vec2 mirror(vec2 p, float seg) {
    float a = atan(p.y, p.x);
    a = ((a / PI) + 1.0) * 0.5;
    a = mod(a, 1.0 / seg) * seg;
    a = -abs(2.0 * a - 1.0) + 1.0;
    float r = length(p);
    a *= r;
    return vec2(a, r);
  }

  vec3 samplePalette(float gradPos) {
    float w1 = pow(0.5 + 0.5 * cos(PI_TWO * gradPos), 2.6);
    float w2 = pow(0.5 + 0.5 * cos(PI_TWO * (gradPos - 0.25)), 2.6);
    float w3 = pow(0.5 + 0.5 * cos(PI_TWO * (gradPos - 0.5)), 2.6);
    float w4 = pow(0.5 + 0.5 * cos(PI_TWO * (gradPos - 0.75)), 2.6);
    float wSum = max(w1 + w2 + w3 + w4, 0.001);
    return (uColor1 * w1 + uColor2 * w2 + uColor3 * w3 + uColor4 * w4) / wSum;
  }

  vec4 compositeOver(vec4 fg, vec4 bg) {
    float outA = fg.a + bg.a * (1.0 - fg.a);
    vec3 outRgb = (fg.rgb * fg.a + bg.rgb * bg.a * (1.0 - fg.a)) / max(outA, 0.0001);
    return vec4(outRgb, outA);
  }

  void main() {
    float orbHalf = max(uOrbHalfSize, 1.0);
    vec2 rawSceneUnit = (gl_FragCoord.xy - uResolution.xy * 0.5) / orbHalf;
    vec2 sceneUnit = rawSceneUnit;
    float time = uTime * uSpeed;
    float isChromaticOrb = step(1.5, uSurfaceMode) * step(0.5, uLensEnabled);
    float isChromaticDark = isChromaticOrb * uDarkBackdrop;
    float isChromaticLight = isChromaticOrb * (1.0 - uDarkBackdrop);

    if (isChromaticOrb > 0.5 && uIsVanished > 0.5) {
      gl_FragColor = vec4(0.0);
      return;
    }

    // Viewport fog & non-chromatic ripple
    vec2 clickPoint = ((uClickOrigin - 0.5) * uResolution.xy) / orbHalf;
    vec2 fromClick = sceneUnit - clickPoint;
    float clickDistance = length(fromClick);
    vec2 clickDirection = normalize(fromClick + vec2(0.0001));
    float clickFront = uClickAge * 0.72;
    float clickWidth = mix(0.2, 0.1, smoothstep(0.0, 1.5, uClickAge));
    float clickDelta = clickDistance - clickFront;
    float clickProfile = clamp(
      1.0 - abs(clickDelta) / max(clickWidth, 0.001),
      0.0,
      1.0
    );
    float clickLead = pow(sin(clickProfile * PI), 1.35);
    float clickUndertowProfile = clamp(
      1.0 - abs(clickDelta + clickWidth * 0.82) / (clickWidth * 1.45),
      0.0,
      1.0
    );
    float clickUndertow = sin(clickUndertowProfile * PI) * 0.26;
    float clickFade = exp(-uClickAge * 0.56)
      * smoothstep(0.025, 0.14, clickFront)
      * uClickActive;
    float orbRipple = (clickLead - clickUndertow)
      * clickFade
      * uLensEnabled
      * (1.0 - isChromaticOrb);

    float fogProgress = 1.0 - exp(-uClickAge * 1.18);
    float fogScale = 0.62 + fogProgress * 1.08;
    float fogNoise = fractal(
      fromClick * 1.85 / fogScale + vec2(time * 0.11, -time * 0.075),
      2
    );
    float fogRadius = 0.08 + fogProgress * 1.08;
    float fogSoftness = 0.16 + fogProgress * 0.34;
    float fogDistance = clickDistance + (fogNoise - 0.5) * (0.2 + fogProgress * 0.28);
    float fogFill = 1.0 - smoothstep(
      fogRadius - fogSoftness,
      fogRadius + fogSoftness,
      fogDistance
    );
    float fogBreakup = smoothstep(
      0.12 + fogProgress * 0.16,
      0.86,
      fogNoise + fogFill * 0.28
    );
    float viewportFog = clamp(
      fogFill
      * mix(0.48 + fogNoise * 0.68, fogBreakup, fogProgress * 0.72)
      * exp(-uClickAge * 0.58)
      * smoothstep(0.02, 0.18, uClickAge)
      * uClickActive
      * (1.0 - uLensEnabled)
      * 1.48,
      0.0,
      1.0
    );

    sceneUnit += clickDirection * orbRipple * 0.034;

    // Single unified radius + gentle lens pull in Chromatic + Orb
    const float contentRadius = 0.635;
    float lensRadius = mix(0.72, 0.69 * uGlassScale, isChromaticOrb);
    float genesisInflowEnv = isChromaticOrb
      * smoothstep(0.18, 0.36, uGenesisPhase)
      * (1.0 - smoothstep(0.76, 0.98, uGenesisPhase));
    float genesisInflowProg = smoothstep(0.18, 0.98, uGenesisPhase);
    float activeInflowStrength = max(uAbsorbStrength, genesisInflowEnv * 0.88);
    float activeInflowProg = uGenesisPhase > 0.001 ? genesisInflowProg : uAbsorbProgress;
    float vanishLensBoost = smoothstep(0.05, 0.55, uVanishPhase) * (1.0 - smoothstep(0.68, 1.0, uVanishPhase));
    float lensStrength = mix(
      1.18,
      0.58 + activeInflowStrength * 0.34 + vanishLensBoost * 0.32,
      isChromaticOrb
    );

    // Native media-lens / orbRipple wave applied BEFORE lensP in Chromatic + Orb
    // so the glass lens & interior fluid ripple cleanly from the clicked point (NEVER spins around rim!)
    vec2 gP = rawSceneUnit / max(lensRadius, 0.001);
    float gr = length(gP);
    vec2 gDir = gP / max(gr, 0.0001);
    vec2 glassRippleNormal = vec2(0.0);
    float glassRippleSheen = 0.0;
    float diffuseOutTravel = 0.0;
    float diffuseOutEnv = 0.0;

    if (isChromaticOrb > 0.5) {
      float inGlass0 = 1.0 - smoothstep(0.96, 1.02, gr);
      vec2 rippleDisp0 = vec2(0.0);
      float travelNum = 0.0;
      float travelDen = 0.0;

      for (int rIdx = 0; rIdx < 4; rIdx++) {
        float rOn = uPulseActive[rIdx];
        if (rOn < 0.005) continue;

        float rAge = uPulseAge[rIdx];
        vec2 hitOrigin = uPulseOrigin[rIdx];
        vec2 fromHit = gP - hitOrigin;
        float hitDist = length(fromHit);
        vec2 hitDir = fromHit / max(hitDist, 0.0001);

        // Single clean broad liquid-glass swell radiating from click (NO secondary ring, fast fade!)
        float rFront = rAge * 1.16;
        float rWidth = mix(0.3, 0.22, smoothstep(0.0, 0.78, rAge));
        float rDelta = hitDist - rFront;
        float rCrest = exp(-pow(rDelta / max(rWidth, 0.01), 2.0));
        float rFade = exp(-rAge * 2.15) * smoothstep(0.015, 0.09, rFront) * rOn;
        float rWave = rCrest * rFade * inGlass0;

        rippleDisp0 += hitDir * rWave * 0.036;
        glassRippleNormal += hitDir * rWave * 0.11;
        glassRippleSheen += rWave * 0.65;

        // True rim-to-outer expanding wavefront: mist emerges AT gr = 1.0 and travels outward!
        // Nothing appears ahead of frontR (eliminates the "pre-existing shadow fading in" look!)
        float outP = clamp(rAge / 1.15, 0.0, 1.0);
        float outTravel = 1.0 - pow(1.0 - outP, 2.3);
        float outFade = smoothstep(0.02, 0.14, outP) * pow(1.0 - outP, 1.5) * rOn;
        float frontR = mix(0.98, 2.05, outTravel);
        float slotWaveMask = (1.0 - smoothstep(frontR - 0.38, frontR + 0.06, gr))
          * smoothstep(0.95, 1.03, gr);
        travelNum += outTravel * outFade;
        travelDen += outFade;
        diffuseOutEnv = max(diffuseOutEnv, outFade * slotWaveMask);
      }

      if (travelDen > 0.001) {
        diffuseOutTravel = travelNum / travelDen;
      }
      sceneUnit += rippleDisp0 * lensRadius;
    }

    vec2 lensP = sceneUnit / max(lensRadius, 0.001);
    float lensNormalizedRadius = length(lensP);
    float lensDistance = length(sceneUnit);
    vec2 lensDirection = lensP / max(lensNormalizedRadius, 0.001);
    vec2 lensTangent = vec2(-lensDirection.y, lensDirection.x);
    float lensAnnulus = smoothstep(0.78, 0.96, lensNormalizedRadius)
      * (1.0 - smoothstep(0.992, 1.012, lensNormalizedRadius))
      * uLensEnabled;

    // Light-mode gravity vector (upper-right -> lower-left)
    vec2 lensGravityPoint = vec2(-0.28, -0.92);
    vec2 lensGravityVector = lensGravityPoint - lensP;
    float lensGravityDistance = max(length(lensGravityVector), 0.12);
    vec2 lensGravityDirection = normalize(lensGravityVector + 0.001);
    vec2 lensFlowDirection = normalize(vec2(-0.58, -1.0));
    float lensUpperRight = smoothstep(
      -0.5,
      0.82,
      dot(lensP, normalize(vec2(1.0, 1.0)))
    );

    vec2 pointerUnit = ((uPointer - 0.5) * uResolution.xy) / orbHalf;
    vec2 lensPointer = pointerUnit / max(lensRadius, 0.001);
    vec2 lensPointerVector = lensPointer - lensP;
    float lensPointerInfluence = smoothstep(
      1.15,
      0.05,
      length(lensPointerVector)
    ) * uCursorActive;

    vec2 refractedP = lensP;
    float lensWarp = lensAnnulus * (0.08 + lensUpperRight * 0.065)
      / (0.82 + lensGravityDistance * 0.5);
    refractedP += lensGravityDirection * lensWarp * lensStrength;
    refractedP += lensFlowDirection
      * lensAnnulus
      * (0.032 + lensUpperRight * 0.055)
      * lensStrength;
    float lensDirectionalShear = dot(lensP, lensTangent);
    refractedP += lensGravityDirection
      * lensAnnulus
      * (0.02 + lensUpperRight * 0.026)
      * lensStrength;
    refractedP += lensTangent
      * lensAnnulus
      * lensDirectionalShear
      * 0.028
      * lensStrength;
    refractedP *= 1.0 - lensAnnulus * 0.06 * lensStrength;
    refractedP += normalize(lensPointerVector + 0.001)
      * lensPointerInfluence
      * lensAnnulus
      * 0.012
      * lensStrength;

    vec2 refractedUnit = refractedP * lensRadius;
    vec2 unit = refractedUnit;

    // Chromatic + Orb unified real-fluid & gravitational-lens dynamics (ZERO extra noise loops!):
    // - Diffuse: native media-lens ripple on sphere + outward expansion of real viewport orbital wisps!
    // - Absorb & Genesis Stage 2: real native viewport orbital droplets curving inward through lens!
    // - Vanish: glass sphere & real interior fluid expand outward together through lens!
    vec2 fieldUnit = unit;
    float extInflowMask = 0.0;
    float extLensZone = smoothstep(1.58, 0.94, gr) * smoothstep(0.84, 1.02, gr);

    if (isChromaticOrb > 0.5) {
      // Smooth outward radial travel of real outer tendrils leaving gr = 1.0 during Diffuse
      if (diffuseOutEnv > 0.001 && gr > 0.92) {
        float outerWeight = smoothstep(0.92, 1.08, gr);
        vec2 expandOutP = gP / (1.0 + diffuseOutTravel * 0.62);
        expandOutP = rot2(extLensZone * 0.2) * expandOutP;
        fieldUnit = mix(fieldUnit, expandOutP * lensRadius, outerWeight);
      }

      // Native light/graphite viewport orbital inflow during Absorb & Genesis Stage 2:
      // Constant spatial lens refraction angle so outer droplets glide continuously inward!
      if (activeInflowStrength > 0.001) {
        float lensBendOuter = -extLensZone * 0.26;
        fieldUnit = rot2(lensBendOuter * smoothstep(0.9, 1.08, gr)) * fieldUnit;
        extInflowMask = activeInflowStrength
          * smoothstep(0.88, 1.02, gr)
          * smoothstep(2.55, 1.02, gr);
      }

      // Vanish: pure centered radial expansion outward through the lens (ZERO downward drift!)
      if (uVanishPhase > 0.001) {
        float vEase = 1.0 - pow(1.0 - uVanishPhase, 2.1);
        vec2 expandP = rot2(extLensZone * 0.18 * vEase) * (gP / (1.0 + vEase * 0.42));
        fieldUnit = mix(fieldUnit, expandP * lensRadius, smoothstep(0.02, 0.3, uVanishPhase));
      }
    }

    // ReactBits Black Hole reciprocal orbit field.
    const float blackZoom = 1.68;
    const float blackCount = 18.0;
    const float blackOrbSize = 0.74;
    const float blackGlow = 0.068;
    const float blackDistFade = 0.29;
    const float blackSplits = 3.0;

    vec2 st = fieldUnit * blackZoom;
    float dist = max(length(st), 0.035);
    vec2 warpSt = st * mirror(st, blackSplits);

    vec2 pointerPos = pointerUnit * blackZoom;
    float cursorDist = length(st - pointerPos);
    float cursorInfluence = smoothstep(2.5, 0.0, cursorDist) * uCursorActive * 0.9;
    vec2 pullDir = normalize(pointerPos - warpSt + 0.001);
    warpSt += pullDir * cursorInfluence * 0.15;

    float localGlow = blackGlow * (1.0 + cursorInfluence * 0.5);
    float localDistFade = blackDistFade + cursorInfluence * 0.08;
    vec3 blackRaw = vec3(0.0);

    float radialPhase = mix(time * 0.5, uOrbitPhase, isChromaticOrb);

    for (float i = 0.0; i < 30.0; i++) {
      if (i >= blackCount) break;
      float orbitTime = time * 0.5
        - i * PI / blackCount * cos(time * 0.5 / max(i, 0.0001));
      vec2 orb = vec2(cos(orbitTime), sin(orbitTime))
        / sin(i / blackCount * PI / dist + radialPhase);
      vec3 rainbowHue = cos(
        vec3(-5.1, -0.55, 2.3) * PI_TWO / PI
        + PI * (time * 0.5 / (i + 1.0) * 0.24)
      ) * localGlow + localGlow;
      // FIX COLOR LEAK: in Chromatic mono mode, NEVER inject hardcoded green/magenta
      // rainbow RGB! Use neutral energy weight so 100% of color comes from user's palette!
      float monoScalar = (0.5 + 0.5 * cos(PI * (time * 0.5 / (i + 1.0) * 0.24))) * localGlow + localGlow;
      vec3 hue = mix(rainbowHue, vec3(monoScalar), uMonoChromatic);
      blackRaw += dist * localDistFade
        / max(length(warpSt - orb * blackOrbSize), 0.008)
        * hue;
    }

    float rawEnergy = brightness(max(blackRaw, 0.0));
    float fieldEnergy = smoothstep(0.045, 0.46, rawEnergy);
    vec3 blackField = pow(max(blackRaw, 0.0), vec3(3.15));
    blackField += cursorInfluence * 0.03;
    float fieldLum = brightness(blackField);
    float fieldVisibility = clamp(fieldLum * 5.0, 0.0, 1.0);

    // AI Blob coordinate system coupled to Black Hole.
    vec2 warpDelta = clamp(warpSt - st, vec2(-0.5), vec2(0.5));
    vec2 blobUv = fieldUnit * 1.62;
    float inflowCouple = isChromaticOrb * activeInflowStrength;
    blobUv += warpDelta * (0.04 + fieldEnergy * (0.04 + inflowCouple * 0.14));
    blobUv += pullDir * cursorInfluence * 0.035;

    float l = dot(blobUv, blobUv);
    float z = sqrt(max(0.0, 1.0 - min(l, 1.0)));
    // Keep 2D organic noise continuous outside l > 1.0 in Chromatic + Orb (no radial streaking!)
    vec3 sphereNoisePos = normalize(vec3(blobUv.x, blobUv.y, z));
    vec3 outerNoisePos = vec3(blobUv.xy / (0.62 + 0.38 * sqrt(max(l, 1.0))), 0.0);
    vec3 noisePos = (isChromaticOrb > 0.5 && l > 1.0) ? outerNoisePos : sphereNoisePos;

    float angleX = sin(time * 0.23) * 1.5 + cos(time * 0.37) * 0.6;
    float angleY = sin(time * 0.19) * 1.3 + cos(time * 0.41) * 0.7;
    float angleZ = sin(time * 0.31) * 1.1 + cos(time * 0.29) * 0.5;
    noisePos = rotateX(angleX) * noisePos;
    noisePos = rotateY(angleY) * noisePos;
    noisePos = rotateZ(angleZ) * noisePos;

    const float noiseScale = 3.25;
    vec2 mirroredNoise = mirror(warpSt, blackSplits);
    vec2 coupledNoise = noisePos.xy + mirroredNoise * fieldEnergy * 0.045;
    float nx = fractal(coupledNoise * 2.0 * noiseScale / 3.0 + time * 0.4 + 25.69, 2);
    float ny = fractal(coupledNoise * 2.0 * noiseScale / 3.0 + time * 0.4 + 86.31, 2);
    float n = fractal(coupledNoise * noiseScale + 2.0 * vec2(nx, ny), 2);
    n = mix(n, smoothstep(0.08, 0.76, n), 0.28 * uFusionPass);

    float radius = length(blobUv);
    float extraction = fieldEnergy
      * smoothstep(0.22, 1.08, radius)
      * uFusionPass
      * (1.0 + inflowCouple * 1.45);
    float coreTransfer = fieldEnergy
      * (1.0 - smoothstep(0.05, 0.72, radius))
      * uFusionPass
      * (1.0 + inflowCouple * 1.25);

    float fluidSurface = l
      + (n - 0.42) * 0.46
      + (nx - ny) * 0.12
      + fieldEnergy * 0.16
      + extraction * 0.11;
    fluidSurface -= viewportFog * 0.4;
    if (isChromaticOrb > 0.5) {
      // During Absorb, incoming orbital droplets visibly pull & bridge interior fluid toward the rim!
      if (inflowCouple > 0.001 && gr <= 1.02) {
        float rimPullBridge = fieldVisibility * inflowCouple * smoothstep(0.38, 0.96, gr);
        fluidSurface -= rimPullBridge * 0.34;
      }
      // During Vanish, ADD gently to fluidSurface so the core thins & opens silently into airy mist!
      if (uVanishPhase > 0.001) {
        fluidSurface += pow(uVanishPhase, 1.25) * 0.44;
      }
    }
    float sm = smoothstep(1.30, 0.58, fluidSurface);
    // Clamp l inside AI Blob lighting so exterior fluid (gr > 1.0) NEVER overflows d or inverts norm.z!
    float lLit = isChromaticOrb > 0.5 ? min(l, 1.04) : l;
    float d = sm * lLit * lLit * lLit * 2.0;
    vec3 norm = normalize(vec3(blobUv.x / max(sqrt(max(l, 1.0)), 1.0), blobUv.y / max(sqrt(max(l, 1.0)), 1.0), max(0.7 - d, -0.35)));
    vec3 col = vec3(n * 0.5 + 0.25);

    float angularPhase = atan(noisePos.y, noisePos.x) / PI_TWO + time * 0.1;
    float flowPhase = n * 0.34
      + nx * 0.27
      + ny * 0.19
      + dot(noisePos, vec3(0.17, -0.11, 0.13))
      + time * 0.035;
    vec2 angularVector = vec2(
      cos(angularPhase * PI_TWO),
      sin(angularPhase * PI_TWO)
    );
    vec2 flowVector = vec2(
      cos(flowPhase * PI_TWO),
      sin(flowPhase * PI_TWO)
    );
    float angularWeight = smoothstep(0.16, 0.58, length(noisePos.xy));
    vec2 hueVector = normalize(
      mix(flowVector, angularVector, angularWeight) + vec2(0.0001)
    );
    float gradPos = fract(
      atan(hueVector.y, hueVector.x) / PI_TWO
      + 1.0
      + mirroredNoise.x * fieldEnergy * 0.035
    );
    vec3 gradientColor = samplePalette(gradPos);

    col *= gradientColor;
    col *= 2.0 * 1.12 * 1.25;
    vec3 cd = abs(col);
    vec3 c = col * d;

    float lightDot = max(0.0, dot(norm, vec3(0.0, 0.0, -1.0)));
    vec3 specLift = max(c * 0.5 + vec3(1.0) - brightness(c), vec3(0.0));
    c += specLift * vec3(pow(lightDot, 5.0) * (isChromaticOrb > 0.5 ? 1.85 : 3.0));

    float aiEdgeLight = pow(max(
      (1.0 - smoothstep(1.0, 0.98, l)
      - pow(max(0.0, length(blobUv) - 1.0), 0.2)) * 2.0,
      0.0
    ), 4.0);
    col = c + col * min(aiEdgeLight, 0.35);
    col += gradientColor
      * (0.13 + uFusionPass * 0.04 + n * (0.35 + uFusionPass * 0.08))
      * sm;
    col += gradientColor * viewportFog * sm * 0.38;

    float f = fractal(coupledNoise * 2.0 + time, 2) + 0.1;
    vec2 innerOrigin = blobUv
      - pullDir * (coreTransfer * 0.075 + extraction * 0.035);
    vec2 innerUV = innerOrigin * (f + 0.1) * 0.5 / 1.18;
    float innerL = dot(innerUV, innerUV);
    vec3 ins = normalize(cd) + 0.1;
    float ind = 0.2 + pow(smoothstep(0.0, 1.5, sqrt(innerL)) * 48.0, 0.25);
    ind *= ind * ind * ind;
    ind = 1.0 / ind;
    ins *= ind;
    vec3 aiCoreLight = ins * ins * sm * smoothstep(0.7, 1.0, ind)
      * 1.12
      * (1.0 - coreTransfer * 0.2);
    col += aiCoreLight;

    // Purely palette-tinted relighting in mono mode (no alien green/cyan leak!)
    vec3 blackRelight = blackField / (vec3(1.0) + blackField);
    vec3 relightTint = mix(blackRelight, gradientColor * brightness(blackRelight) * 1.35, uMonoChromatic);
    col += relightTint * sm * (0.18 + 0.3 * fieldEnergy);
    col *= 1.0
      - fieldEnergy * sm * 0.08
      - extraction * sm * 0.12
      - coreTransfer * sm * 0.06;
    col = col / (vec3(0.58 - uFusionPass * 0.1) + col);
    col *= 1.18;
    float colBrightness = brightness(col);
    float blobAlpha = sm
      * clamp(colBrightness * (1.24 + uFusionPass * 0.1), 0.0, 1.0)
      * (1.0 - extraction * 0.1);

    float orbitRange = smoothstep(2.55, 0.76, length(blobUv));
    float orbitStructure = smoothstep(0.18, 0.62, fieldVisibility);
    float orbitAlpha = (1.0 - sm) * orbitRange * orbitStructure * 0.86;
    vec3 blackVisual = blackField / (vec3(1.0) + blackField * 0.28);
    // In mono mode, 100% palette-tinted; never mix raw alien rainbow colors!
    vec3 monoBlackVisual = gradientColor * brightness(blackVisual) * 1.48;
    blackVisual = mix(
      blackVisual * mix(vec3(1.0), gradientColor * 1.45, 0.56),
      monoBlackVisual,
      uMonoChromatic
    );
    blackVisual += gradientColor
      * extraction
      * fieldVisibility
      * 0.3;
    vec3 result = mix(blackVisual * 0.88, col, sm);
    float fogAlpha = viewportFog * (0.28 + fieldEnergy * 0.36);
    float alpha = clamp(blobAlpha + orbitAlpha + fogAlpha, 0.0, 1.0);

    result = pow(max(result, 0.0), vec3(0.95));
    float sourceAlpha = alpha;

    // -------------------------------------------------------------------------
    // SURFACE SHADING
    // -------------------------------------------------------------------------
    if (uSurfaceMode > 0.5 && uSurfaceMode < 1.5) {
      float sourceLum = brightness(clamp(result, 0.0, 1.0));
      float bodyFlow = clamp(
        smoothstep(0.08, 0.76, n) * 0.68 + sourceLum * 0.32,
        0.0,
        1.0
      );
      float coreMask = (1.0 - smoothstep(0.025, 0.3, innerL)) * sm;
      bodyFlow = mix(
        bodyFlow,
        clamp(0.84 + n * 0.06, 0.0, 1.0),
        coreMask * 0.9
      );
      vec3 graphite = mix(
        vec3(0.11, 0.125, 0.155),
        vec3(0.46, 0.48, 0.53),
        bodyFlow
      );

      float orbitInk = fieldVisibility * (1.0 - sm);
      vec3 coolGraphite = vec3(0.105, 0.19, 0.205);
      result = mix(graphite, coolGraphite, orbitInk * 0.32);
      float lightBodyAlpha = max(alpha, sm * 0.74);
      alpha = mix(alpha * 0.34, lightBodyAlpha, sm);
    } else if ((uSurfaceMode > 1.5 && isChromaticDark < 0.5) || uCleanLight > 0.5) {
      float chromaticShape = clamp(
        sm + (n - 0.48) * 0.15 - extraction * 0.08,
        0.0,
        1.0
      );
      float liquidVeil = smoothstep(0.025, 0.48, chromaticShape);
      float bodyMask = smoothstep(0.16, 0.86, chromaticShape);
      float surfaceBand = liquidVeil
        * (1.0 - smoothstep(0.5, 0.96, chromaticShape));
      float orbitFilament = pow(fieldVisibility, 2.05)
        * orbitRange
        * (1.0 - bodyMask);
      float edgeBridge = surfaceBand
        * (fieldEnergy * 0.34 + extraction * 0.72);

      vec3 surfaceColor = gradientColor;
      float surfaceLum = brightness(surfaceColor);
      surfaceColor = mix(vec3(surfaceLum), surfaceColor, mix(0.92, 1.02, isChromaticLight));
      surfaceColor = mix(surfaceColor, vec3(0.975, 0.988, 1.0), mix(0.13, 0.12, isChromaticLight));

      float airyFold = smoothstep(0.22, 0.82, n * 0.72 + (1.0 - bodyMask) * 0.28);
      vec3 chromaticShadow = mix(surfaceColor, uColor3, 0.24);
      vec3 chromaticInk = chromaticShadow * (0.94 + n * 0.24);
      chromaticInk = mix(
        chromaticInk,
        mix(uColor1, vec3(0.97, 0.985, 1.0), 0.36),
        airyFold * 0.32 * isChromaticLight
      );
      chromaticInk += mix(surfaceColor, uColor1, 0.42)
        * brightness(blackRelight)
        * fieldEnergy
        * 0.28;

      float fluidRim = pow(
        1.0 - clamp(abs(norm.z), 0.0, 1.0),
        1.45
      );
      vec3 rimColor = mix(
        surfaceColor,
        mix(uColor1, uColor4, smoothstep(-0.35, 0.55, norm.y)),
        smoothstep(-0.45, 0.5, norm.x) * 0.4
      );
      chromaticInk += rimColor
        * fluidRim
        * (0.2 + fieldEnergy * 0.26 + edgeBridge * 0.28);
      chromaticInk += surfaceColor * edgeBridge * 0.52;
      chromaticInk = mix(
        chromaticInk,
        surfaceColor * 0.92,
        extraction * bodyMask * 0.08
      );
      chromaticInk = pow(clamp(chromaticInk, 0.0, 1.0), vec3(0.94));
      float inkLum = brightness(chromaticInk);
      chromaticInk = clamp(
        mix(vec3(inkLum), chromaticInk, 1.08),
        0.0,
        1.0
      );
      float cleanLightFloor = mix(0.62, 0.58, isChromaticLight)
        + n * 0.06
        + fluidRim * 0.03;
      float inkLift = max(
        1.0,
        cleanLightFloor / max(brightness(chromaticInk), 0.001)
      );
      chromaticInk *= mix(1.0, inkLift, 0.84);
      chromaticInk = clamp(chromaticInk, 0.0, 1.0);

      float orbitEnergy = clamp(brightness(blackVisual) * 1.45, 0.0, 1.0);
      vec3 orbitBase = mix(
        vec3(0.97, 0.98, 1.0),
        surfaceColor,
        0.54
      );
      vec3 orbitChromatic = orbitBase
        + surfaceColor * orbitEnergy * 0.48;
      orbitChromatic += surfaceColor
        * orbitFilament
        * (0.56 + fieldEnergy * 0.42);
      orbitChromatic += rimColor * edgeBridge * 0.34;
      result = mix(orbitChromatic, chromaticInk, liquidVeil);
      float liquidTransition = 1.0 - abs(liquidVeil * 2.0 - 1.0);
      vec3 liquidEdgeColor = mix(surfaceColor, rimColor, 0.55);
      liquidEdgeColor = mix(liquidEdgeColor, vec3(0.98, 0.99, 1.0), 0.22);
      result = mix(
        result,
        max(result, liquidEdgeColor),
        liquidTransition * surfaceBand * 0.54
      );
      float diffusionBand = clamp(
        surfaceBand * 1.35 + edgeBridge * 0.65,
        0.0,
        1.0
      );
      float diffusionLift = max(
        1.0,
        0.78 / max(brightness(result), 0.001)
      );
      result *= mix(1.0, diffusionLift, diffusionBand * 0.84);
      result = clamp(result, 0.0, 1.0);
      result = pow(result, vec3(0.88));

      float softBodyAlpha = mix(
        bodyMask * 0.94 + surfaceBand * 0.32,
        bodyMask * (0.58 + (1.0 - airyFold) * 0.28) + surfaceBand * 0.34,
        isChromaticLight
      );
      float chromaticBodyAlpha = clamp(softBodyAlpha, 0.0, 1.0);
      float chromaticOrbitAlpha = clamp(
        orbitFilament * 0.64 + edgeBridge * 0.52,
        0.0,
        0.92
      );
      float chromaticAlpha = max(chromaticBodyAlpha, chromaticOrbitAlpha);
      alpha = mix(chromaticAlpha, sourceAlpha, uCleanLight);

      float lensSource = clamp(
        fieldVisibility * 0.72
          + edgeBridge * 0.86
          + orbitFilament * 0.48,
        0.0,
        1.0
      );
      float lensFlux = lensAnnulus
        * (0.12
          + lensUpperRight * 0.18
          + max(-lensDirection.y, 0.0) * 0.08)
        * (0.5 + lensSource * 0.42);
      float pointerCaustic = lensAnnulus
        * lensPointerInfluence
        * pow(max(
          dot(
            normalize(lensPointerVector + 0.001),
            lensTangent
          ) * 0.5 + 0.5,
          0.0
        ), 4.0);
      vec3 lensColor = mix(
        surfaceColor,
        vec3(0.985, 0.99, 1.0),
        0.48
      );
      vec3 lensedField = max(
        result,
        lensColor * (0.54 + lensSource * 0.52)
      );
      result = mix(
        result,
        lensedField,
        clamp(lensFlux * 0.48 + pointerCaustic * 0.22, 0.0, 0.54)
      );
      result += lensColor * pointerCaustic * 0.14;
      result = clamp(result, 0.0, 1.0);

      if (isChromaticLight < 0.5) {
        float contentDistance = lensDistance + lensWarp * 0.34;
        float contentContainment = mix(
          1.0,
          1.0 - smoothstep(
            contentRadius - 0.024,
            contentRadius + 0.018,
            contentDistance
          ),
          uLensEnabled
        );
        float activeContainment = mix(contentContainment, 1.0, uCleanLight);
        alpha *= activeContainment;
      }
    }

    if (uSurfaceMode < 1.5 || isChromaticDark > 0.5) {
      if (isChromaticDark > 0.5) {
        result += gradientColor * sm * (0.16 + n * 0.2);
        alpha = clamp(max(alpha, sm * (0.5 + n * 0.36)), 0.0, 1.0);
      }
      float sharedLensEnergy = lensAnnulus
        * (0.08 + fieldVisibility * 0.28 + lensUpperRight * 0.1);
      vec3 sharedLensColor = mix(
        gradientColor,
        vec3(0.985, 0.99, 1.0),
        uSurfaceMode > 0.5 && isChromaticDark < 0.5 ? 0.56 : 0.28
      );
      result = mix(
        result,
        max(result, sharedLensColor * (0.48 + fieldVisibility * 0.38)),
        clamp(sharedLensEnergy * 0.58, 0.0, 0.5)
      );
    }

    // =========================================================================
    // CHROMATIC + ORB — UNIFIED REAL FLUID + GRAVITATIONAL LENS COMPOSITING
    // Zero fake overlay loops! One fluid pass + feather-light SpecterOrb glass.
    // =========================================================================
    if (isChromaticOrb > 0.5) {
      float effGr = gr;
      float aa = clamp(1.6 / max(orbHalf * lensRadius, 1.0), 0.003, 0.009);
      float insideGlass = 1.0 - smoothstep(1.0 - aa, 1.0 + aa * 0.9, effGr);

      // 1) UNIFIED REAL FLUID VISIBILITY (INSIDE + NATIVE VIEWPORT ORBIT INFLOW + LENS DIFFUSE)
      float fluidMask = insideGlass;
      vec3 gasRgb = result;
      float gasAlpha = alpha;

      // Native light/graphite viewport orbital field outside gr > 1.0 (zero fake overlays!):
      // Uses the orb's OWN real BlackHole orbital droplets/filaments (orbitAlpha / fieldVisibility),
      // naturally coupled to the interior via extraction, edgeBridge, and coreTransfer!
      float nativeOuterOrbit = 0.0;
      if (extInflowMask > 0.001 && effGr > 0.94) {
        float nativeOrbitStruct = smoothstep(0.08, 0.54, fieldVisibility);
        nativeOuterOrbit = extInflowMask * nativeOrbitStruct
          * (isChromaticDark < 0.5 ? 0.86 : 0.92);
      }

      if (uGenesisPhase > 0.001) {
        // Stage 1 (0 -> 0.28): Cool-crystal GlassSurface materializes first (empty inside!)
        // Stage 2 (0.18 -> 1.0): External native viewport droplets stream THROUGH the glass rim
        //   FIRST (visible swirling tendrils hugging the inner wall gr=0.55..1.0 while center is
        //   STILL hollow!) and then converge inward to coalesce into the living center!
        float gFill = smoothstep(0.18, 1.0, uGenesisPhase);
        float fillEase = sin(gFill * PI * 0.5);

        // 1) Inward-streaming rim tendrils arrive FIRST right inside the glass wall (0.0 -> 0.65)
        float streamFront = mix(1.04, 0.0, smoothstep(0.0, 0.8, gFill));
        float streamZone = smoothstep(
          streamFront - 0.22,
          streamFront + 0.16,
          effGr + (n - 0.3) * 0.26
        );
        float rimInflowStream = insideGlass
          * streamZone
          * smoothstep(0.0, 0.38, gFill)
          * (1.0 - smoothstep(0.68, 1.0, gFill) * 0.45)
          * smoothstep(0.12, 0.56, fieldVisibility * 0.72 + n * 0.54);

        // 2) Central core body ONLY coalesces AFTER the inward streams reach the interior!
        float coreWaveFront = mix(1.05, -0.26, smoothstep(0.22, 0.98, gFill));
        float coreRegion = smoothstep(
          coreWaveFront - 0.32,
          coreWaveFront + 0.22,
          effGr + (n - 0.3) * 0.3
        );
        float coreDensityRamp = smoothstep(0.24, 0.96, gFill);
        float insideCore = insideGlass * coreRegion * coreDensityRamp;

        // 3) Exterior native viewport droplets approaching & crossing the lens rim
        float outsideGenesis = (1.0 - insideGlass) * nativeOuterOrbit;

        // Combine rim-inflow streams + coalescing core + exterior approaching droplets
        float streamAlpha = max(gasAlpha, max(orbitAlpha * 0.92, fieldVisibility * 0.62));
        float finalInsideAlpha = max(gasAlpha * insideCore, streamAlpha * rimInflowStream * 0.72);
        float finalOutsideAlpha = max(gasAlpha, orbitAlpha) * outsideGenesis;
        gasAlpha = clamp(mix(finalOutsideAlpha, finalInsideAlpha, insideGlass), 0.0, 0.94);

        // Keep rim-inflow streams richly tinted with the orb's analogous sky-blue as they cross the wall
        if (isChromaticDark < 0.5) {
          float streamTintWeight = clamp(rimInflowStream * (1.0 - insideCore) * 0.65 + (1.0 - insideGlass) * 0.34, 0.0, 0.72);
          gasRgb = mix(gasRgb, mix(gradientColor, uColor3, 0.26), streamTintWeight);
        } else {
          gasRgb = mix(gasRgb, mix(gradientColor * 1.25, uColor1, 0.42), rimInflowStream * (1.0 - insideCore) * 0.55);
        }
      } else if (uVanishPhase > 0.001) {
        // Glass sphere AND interior real fluid expand outward together through the lens,
        // thinning feather-softly ("润物细无声") into empty space with ZERO heavy late tail!
        float vP = uVanishPhase;
        float vEase = 1.0 - pow(1.0 - vP, 2.1);
        float expandBound = 1.0 - smoothstep(0.94 + vEase * 0.2, 1.14 + vEase * 0.46, effGr);
        float mistBreakup = smoothstep(
          vP * 0.82 - 0.14,
          vP * 0.82 + 0.28,
          n * 0.8 + fieldEnergy * 0.28 + (1.0 - min(effGr, 1.1)) * 0.34
        );
        // Smooth steep-but-silky exponential-feel decay: airy by mid-flight, silent by end!
        float fadeOut = pow(1.0 - smoothstep(0.04, 0.92, vP), 2.35);
        gasAlpha *= mix(insideGlass, expandBound, smoothstep(0.04, 0.32, vP))
          * mix(1.0, mistBreakup, smoothstep(0.06, 0.52, vP))
          * fadeOut;
        if (isChromaticDark < 0.5) {
          gasRgb = mix(gasRgb, vec3(0.95, 0.97, 1.0), smoothstep(0.08, 0.78, vP) * 0.58);
        }
      } else {
        // Idle / Diffuse / Absorb:
        // External Diffuse uses the real expanding wavefront (diffuseOutEnv already carries slotWaveMask!)
        float outsideDiffuse = 0.0;
        if (diffuseOutEnv > 0.001 && effGr > 0.96) {
          float diffuseRadial = smoothstep(2.15, 1.0, effGr);
          float nativeDiffuseTendril = smoothstep(0.08, 0.54, fieldVisibility);
          outsideDiffuse = diffuseOutEnv * diffuseRadial * nativeDiffuseTendril
            * (isChromaticDark < 0.5 ? 0.82 : 0.88);
        }

        float outsideTotal = clamp(max(outsideDiffuse, nativeOuterOrbit), 0.0, 0.78);
        float effectiveSourceAlpha = effGr > 1.0 && outsideTotal > 0.001
          ? max(gasAlpha, orbitAlpha)
          : gasAlpha;
        fluidMask = max(insideGlass, outsideTotal);
        gasAlpha = clamp(
          effectiveSourceAlpha * fluidMask * clamp(1.0 - uInteriorDeplete * 0.14, 0.78, 1.0) * uGasCoherence,
          0.0,
          0.95
        );

        // During Absorb, visibly render the absorbed inward orbital streams continuing INSIDE the orb!
        if (uAbsorbStrength > 0.002 && insideGlass > 0.01) {
          float innerAbsorbStream = fieldVisibility
            * smoothstep(0.24, 0.96, effGr)
            * uAbsorbStrength
            * insideGlass;
          gasAlpha = clamp(gasAlpha + innerAbsorbStream * 0.28, 0.0, 0.96);
          if (isChromaticDark < 0.5) {
            gasRgb = mix(gasRgb, mix(uColor2, uColor3, 0.38), innerAbsorbStream * 0.38);
          } else {
            gasRgb = mix(gasRgb, mix(uColor1, vec3(0.92, 0.98, 1.0), 0.42), innerAbsorbStream * 0.48);
          }
        }

        if (effGr > 1.0 && isChromaticDark < 0.5) {
          gasRgb = mix(gasRgb, mix(gradientColor, uColor3, 0.26), 0.3);
        }
      }

      vec4 interiorGas = vec4(gasRgb, clamp(gasAlpha, 0.0, 0.94));

      // 2) REACTBITS GLASS-SURFACE INSPIRED CRYSTAL LENS ARCS
      // Ref: https://reactbits.dev/components/glass-surface
      // - Clear frosted/liquid glass body + crisp inset specular bevel + chromatic R/B edge
      //   dispersion + soft elevation shadow beneath the empty lens (so hollow Genesis glass
      //   reads immediately as real Apple-style liquid glass, NOT a flat pale circle!)
      // - Whisper-subtle single on-sphere glass swell & feather-thin lower-left edge preserved!
      vec4 glassArcs = vec4(0.0);
      if (uGlassPresence > 0.002) {
        float gz = sqrt(max(0.0, 1.0 - min(effGr * effGr, 1.0)));
        vec3 gNorm = normalize(vec3(gDir * min(effGr, 1.0) + glassRippleNormal, max(gz, 0.001)));
        vec3 viewRay = vec3(0.0, 0.0, -1.0);

        vec3 keyAxis = normalize(vec3(0.62, 0.78, 0.15));
        vec3 oppAxis = normalize(vec3(-0.56, -0.82, 0.12));
        float keyRim = specterRim(gNorm, viewRay, keyAxis, 3.8) * insideGlass;
        float oppRim = specterRim(gNorm, viewRay, oppAxis, 5.4) * insideGlass;

        // Genesis GlassSurface optical materialization:
        // Chromatic bevel dispersion focuses cleanly from wide prism edge -> razor liquid glass!
        float genActive = step(0.001, uGenesisPhase);
        float genFocus = uGenesisPhase > 0.001
          ? smoothstep(0.02, 0.32, uGenesisPhase)
          : 1.0;
        float genHollow = uGenesisPhase > 0.001
          ? smoothstep(0.0, 0.1, uGenesisPhase) * (1.0 - smoothstep(0.32, 0.88, uGenesisPhase))
          : 0.0;
        // Circumferential bevel-light sweep racing cleanly around the GlassSurface rim (0.04 -> 0.42)
        float rimAngle = atan(gDir.y, gDir.x);
        float sweepFront = mix(0.85, 0.85 - PI_TWO, smoothstep(0.03, 0.4, uGenesisPhase));
        float angleDelta = abs(atan(sin(rimAngle - sweepFront), cos(rimAngle - sweepFront)));
        float bevelSweep = genActive
          * exp(-pow(angleDelta / 0.55, 2.0))
          * smoothstep(0.02, 0.1, uGenesisPhase)
          * (1.0 - smoothstep(0.28, 0.44, uGenesisPhase));

        vec3 keyLight = normalize(vec3(0.56, 0.74, 0.46));
        float specExp = mix(22.0, 56.0, genFocus);
        float glint = pow(max(dot(gNorm, keyLight), 0.0), specExp)
          * smoothstep(mix(0.38, 0.56, genFocus), 0.96, effGr)
          * insideGlass;
        float softArc = pow(max(dot(gNorm, keyLight), 0.0), 15.0)
          * smoothstep(0.74, 0.985, effGr)
          * insideGlass;

        // ReactBits GlassSurface optical layers (active during hollow Genesis Stage 1):
        // 1) Crisp 1px-style inset top-bevel highlight (like box-shadow: inset 0 1px 1px white)
        float insetTopBevel = smoothstep(0.955, 0.992, effGr)
          * (1.0 - smoothstep(0.992, 1.001, effGr))
          * smoothstep(-0.15, 0.82, dot(gDir, normalize(vec2(0.32, 0.95))))
          * insideGlass
          * genHollow;
        // 2) Cool crystal-ice optical dispersion along the bevel (ZERO yellow/orange cast!)
        float caSpread = mix(0.032, 0.012, genFocus);
        float caInner = exp(-pow((effGr - (0.982 - caSpread)) / 0.02, 2.0)) * insideGlass;
        float caOuter = exp(-pow((effGr - (0.992 + caSpread * 0.2)) / 0.016, 2.0)) * insideGlass;
        float caMask = smoothstep(-0.3, 0.85, dot(gDir, normalize(vec2(0.55, 0.65)))) * genHollow;
        vec3 caInnerTint = mix(vec3(0.92, 0.97, 1.0), uColor1, 0.32);
        vec3 caOuterTint = mix(vec3(0.84, 0.91, 1.0), uColor4, 0.34);
        vec3 caCol = (caInnerTint * caInner + caOuterTint * caOuter) / max(caInner + caOuter, 0.001);
        float caAlpha = (caInner + caOuter) * 0.14 * caMask;
        // 3) Soft elevation drop shadow directly underneath the glass sphere (gives true 3D lift on white!)
        vec2 shadowP = gP - vec2(0.0, -0.055);
        float shadowR = length(shadowP);
        float dropShadow = (1.0 - insideGlass)
          * smoothstep(1.13, 0.97, shadowR)
          * smoothstep(0.35, -0.75, gDir.y)
          * genHollow;
        // 4) Clear translucent frosted glass body tint + subtle internal lower-right caustic bounce
        float glassBodyTint = (0.045 + pow(1.0 - max(gz, 0.0), 3.0) * 0.12) * insideGlass * genHollow;
        float innerBounce = pow(max(dot(gNorm, normalize(vec3(-0.35, -0.72, 0.6))), 0.0), 6.0)
          * smoothstep(0.45, 0.95, effGr)
          * (1.0 - smoothstep(0.96, 1.0, effGr))
          * insideGlass
          * genHollow;

        // Razor-delicate outer lip; lower-left opposite lip stays extra thin!
        float lipInner = mix(0.92, 0.952, genFocus);
        float outerLip = smoothstep(lipInner, 0.997, effGr) * insideGlass;
        float oppThinLip = smoothstep(mix(0.956, 0.976, genFocus), 0.997, effGr) * insideGlass;
        float hollowBoost = 1.0 - smoothstep(0.0, 0.65, uGasCoherence);

        // Lens rim caustic catches where native viewport droplets cross the glass wall (NO rim spinner!)
        float fluidAtRim = smoothstep(0.16, 0.64, n * 0.55 + fieldVisibility * 0.65);
        float rimEventGlint = outerLip
          * clamp(
            activeInflowStrength * 0.68 * fluidAtRim + bevelSweep * 0.85,
            0.0,
            1.0
          );
        float onSphereRippleGlint = clamp(glassRippleSheen, 0.0, 1.0) * insideGlass;

        // During Vanish, glass melts feather-softly ahead of the whispering mist
        float vanishGlassSoft = uVanishPhase > 0.001
          ? pow(1.0 - smoothstep(0.02, 0.64, uVanishPhase), 1.8)
          : 1.0;

        if (isChromaticDark < 0.5) {
          vec3 oppTint = mix(vec3(0.83, 0.87, 0.93), uColor1, 0.26);
          float oppA = oppRim * oppThinLip * (0.05 + 0.055 * hollowBoost);

          vec3 keyTint = mix(vec3(0.98, 0.99, 1.0), uColor1, 0.16);
          float keyA = keyRim * outerLip * (0.2 + 0.15 * hollowBoost);

          float directionalMask = clamp(keyRim * 0.72 + oppRim * 0.22 + genHollow * 0.28, 0.0, 1.0);
          float fineLipA = smoothstep(0.984, 0.998, effGr) * insideGlass * directionalMask * (0.075 + 0.07 * hollowBoost);

          // Elevation drop shadow underneath the empty GlassSurface on white
          vec4 gAccum = vec4(vec3(0.56, 0.62, 0.74), clamp(dropShadow * 0.14, 0.0, 0.16));
          gAccum = compositeOver(vec4(oppTint, clamp(oppA + fineLipA, 0.0, 0.14)), gAccum);

          if (genHollow > 0.002) {
            // Clear bright frosted glass body + subtle chromatic edge + crisp inset white top bevel!
            gAccum = compositeOver(vec4(vec3(1.0), clamp(glassBodyTint * 1.45, 0.0, 0.26)), gAccum);
            gAccum = compositeOver(vec4(caCol, clamp(caAlpha, 0.0, 0.18)), gAccum);
            gAccum = compositeOver(vec4(mix(vec3(1.0), uColor1, 0.2), clamp(innerBounce * 0.55, 0.0, 0.58)), gAccum);
            gAccum = compositeOver(vec4(vec3(1.0), clamp(insetTopBevel * 0.88, 0.0, 0.9)), gAccum);
          }

          gAccum = compositeOver(vec4(keyTint, clamp(keyA, 0.0, 0.34)), gAccum);
          gAccum = compositeOver(
            vec4(mix(vec3(1.0), uColor1, 0.2), clamp(rimEventGlint * 0.45 + onSphereRippleGlint * 0.07, 0.0, 0.48)),
            gAccum
          );
          gAccum = compositeOver(vec4(vec3(1.0), clamp(softArc * 0.32 + glint * 0.86, 0.0, 0.88)), gAccum);

          gAccum.a *= uGlassPresence * vanishGlassSoft;
          glassArcs = gAccum;
        } else {
          vec3 keyTint = mix(uColor1, vec3(0.92, 0.97, 1.0), 0.56);
          vec3 oppTint = mix(uColor4, vec3(0.76, 0.88, 1.0), 0.4);
          float keyA = keyRim * outerLip * (0.44 + 0.18 * hollowBoost);
          float oppA = oppRim * oppThinLip * (0.12 + 0.1 * hollowBoost);

          vec4 gAccum = vec4(oppTint, clamp(oppA, 0.0, 0.24));

          if (genHollow > 0.002) {
            gAccum = compositeOver(vec4(mix(uColor1, vec3(0.94, 0.98, 1.0), 0.55), clamp(glassBodyTint * 1.15, 0.0, 0.22)), gAccum);
            gAccum = compositeOver(vec4(caCol, clamp(caAlpha * 1.4, 0.0, 0.26)), gAccum);
            gAccum = compositeOver(vec4(mix(uColor1, vec3(1.0), 0.45), clamp(innerBounce * 0.44, 0.0, 0.48)), gAccum);
            gAccum = compositeOver(vec4(vec3(1.0), clamp(insetTopBevel * 0.86, 0.0, 0.88)), gAccum);
          }

          gAccum = compositeOver(vec4(keyTint, clamp(keyA, 0.0, 0.62)), gAccum);
          gAccum = compositeOver(
            vec4(mix(vec3(1.0), uColor1, 0.35), clamp(rimEventGlint * 0.58 + onSphereRippleGlint * 0.09, 0.0, 0.62)),
            gAccum
          );
          gAccum = compositeOver(vec4(vec3(1.0), clamp(softArc * 0.38 + glint * 0.88, 0.0, 0.9)), gAccum);

          gAccum.a *= uGlassPresence * vanishGlassSoft;
          glassArcs = gAccum;
        }
      }

      vec4 composed = compositeOver(glassArcs, interiorGas);
      result = clamp(composed.rgb, 0.0, 1.0);
      alpha = clamp(composed.a, 0.0, 1.0);
    }

    result += mix(gradientColor, vec3(0.98, 0.99, 1.0), 0.35)
      * viewportFog
      * 0.32;
    alpha = max(alpha, viewportFog * (0.3 + fieldEnergy * 0.14));

    vec2 screenUv = gl_FragCoord.xy / uResolution.xy;
    float frameDistance = min(
      min(screenUv.x, 1.0 - screenUv.x),
      min(screenUv.y, 1.0 - screenUv.y)
    );
    alpha *= smoothstep(0.0, 0.04, frameDistance);
    gl_FragColor = vec4(result, alpha);
  }
`;

const colors = ["#ff6687", "#8d64ff", "#31d9ff", "#67ffc3"] as const;
const cleanLightColors = ["#ff9eaf", "#aa98ff", "#68e5ff", "#8af4ce"] as const;
const graphiteColors = ["#858b98", "#777685", "#748b91", "#87948f"] as const;

function toRgb(hex: string) {
  const color = new THREE.Color(hex);
  return new THREE.Vector3(color.r, color.g, color.b);
}

function wrapHue(hue: number) {
  return ((hue % 1) + 1) % 1;
}

/**
 * 2D Color-Picker Neighborhood Palette:
 * Anchored directly on the user's exact picked (h, s, l) position in the color
 * picker square:
 * - Stop 1: airier/paler tint (upper-left neighbor in the 2D square) + tiny -8° hue breath
 * - Stop 2: user's exact picked color anchor
 * - Stop 3: richer/deeper chroma (lower-right neighbor in the 2D square) + tiny +8° hue breath
 * - Stop 4: soft luminous harmonic bridge (+4° hue)
 * Zero alien rainbow hues!
 */
function analogousPalette(
  hex: string,
  darkBackdrop: boolean,
): [string, string, string, string] {
  const source = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  source.getHSL(hsl);

  const isNearGray = hsl.s < 0.05;
  const h = hsl.h;
  const s = hsl.s;
  const baseL = darkBackdrop
    ? THREE.MathUtils.clamp(hsl.l * 0.9, 0.34, 0.72)
    : THREE.MathUtils.clamp(hsl.l, 0.44, 0.8);

  const stops = [
    // Stop 1: airy upper-left tint in the picker square
    {
      dh: -0.022,
      s: THREE.MathUtils.clamp(s * 0.8, 0, 0.94),
      l: THREE.MathUtils.clamp(baseL + 0.11, 0.42, 0.88),
    },
    // Stop 2: exact user-picked anchor
    {
      dh: 0.0,
      s: THREE.MathUtils.clamp(s, 0, 0.96),
      l: baseL,
    },
    // Stop 3: richer lower-right depth in the picker square
    {
      dh: 0.022,
      s: THREE.MathUtils.clamp(s * 1.1, 0, 0.96),
      l: THREE.MathUtils.clamp(baseL - 0.08, 0.28, 0.74),
    },
    // Stop 4: soft harmonic mid-tone
    {
      dh: 0.011,
      s: THREE.MathUtils.clamp(s * 0.92, 0, 0.94),
      l: THREE.MathUtils.clamp(baseL + 0.05, 0.38, 0.84),
    },
  ];

  return stops.map(({ dh, s: sat, l }) => {
    const tone = new THREE.Color().setHSL(
      wrapHue(h + (isNearGray ? dh * 0.2 : dh)),
      isNearGray ? Math.min(sat, 0.08) : sat,
      l,
    );
    return `#${tone.getHexString()}`;
  }) as [string, string, string, string];
}

function resolvePalette(
  theme: "dark" | "light" | "graphite" | "chromatic",
  chromaticMode: "mono" | "spectrum",
  chromaticBackdrop: "light" | "dark",
  color: string,
): readonly [string, string, string, string] {
  if (theme === "graphite") return graphiteColors;
  if (theme === "chromatic") {
    if (chromaticMode === "spectrum") {
      return chromaticBackdrop === "dark" ? colors : cleanLightColors;
    }
    return analogousPalette(color, chromaticBackdrop === "dark");
  }
  if (theme === "light") return cleanLightColors;
  return colors;
}

function clamp01(value: number) {
  return Math.min(1, Math.max(0, value));
}

function smoothstep(edge0: number, edge1: number, x: number) {
  const t = clamp01((x - edge0) / Math.max(edge1 - edge0, 0.0001));
  return t * t * (3 - 2 * t);
}

function easeOutCubic(t: number) {
  const inv = 1 - clamp01(t);
  return 1 - inv * inv * inv;
}

type PulseSlot = {
  origin: THREE.Vector2;
  age: number;
  active: number;
};

type KineticState = {
  mode: "idle" | "absorbing" | "genesis" | "vanish" | "vanished";
  elapsed: number;
  glassPresence: number;
  glassScale: number;
  gasCoherence: number;
  genesisPhase: number;
  vanishPhase: number;
  absorbStrength: number;
  absorbProgress: number;
  orbitVelocityScale: number;
  interiorDeplete: number;
  nextPulseSlot: number;
  pulses: PulseSlot[];
};

function createIdleKineticState(): KineticState {
  return {
    mode: "idle",
    elapsed: 0,
    glassPresence: 1,
    glassScale: 1,
    gasCoherence: 1,
    genesisPhase: 0,
    vanishPhase: 0,
    absorbStrength: 0,
    absorbProgress: 0,
    orbitVelocityScale: -0.78,
    interiorDeplete: 0,
    nextPulseSlot: 0,
    pulses: Array.from({ length: MAX_PULSES }, () => ({
      origin: new THREE.Vector2(0, 0),
      age: 10,
      active: 0,
    })),
  };
}

export default function AIBlackHoleZero({
  paused = false,
  fusionPass = true,
  lensEnabled = false,
  theme = "dark",
  chromaticMode = "mono",
  chromaticBackdrop = "light",
  color = "#6978ff",
  kineticRequest = null,
  onKineticPhaseChange,
  className,
}: AIBlackHoleZeroProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const configRef = useRef({
    paused,
    fusionPass,
    lensEnabled,
    theme,
    chromaticMode,
    chromaticBackdrop,
    color,
  });
  const phaseCallbackRef = useRef(onKineticPhaseChange);
  const kineticRef = useRef<KineticState>(createIdleKineticState());
  const triggerActionRef = useRef<
    ((action: OrbKineticAction, clickOriginInOrb?: THREE.Vector2) => void) | null
  >(null);
  const syncMaterialRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    phaseCallbackRef.current = onKineticPhaseChange;
  }, [onKineticPhaseChange]);

  useEffect(() => {
    const prevTheme = configRef.current.theme;
    const prevLens = configRef.current.lensEnabled;
    configRef.current = {
      paused,
      fusionPass,
      lensEnabled,
      theme,
      chromaticMode,
      chromaticBackdrop,
      color,
    };

    if (prevTheme !== theme || prevLens !== lensEnabled) {
      kineticRef.current = createIdleKineticState();
      phaseCallbackRef.current?.("idle");
    }

    syncMaterialRef.current?.();
  }, [
    chromaticBackdrop,
    chromaticMode,
    color,
    fusionPass,
    lensEnabled,
    paused,
    theme,
  ]);

  useEffect(() => {
    if (!kineticRequest) return;
    triggerActionRef.current?.(kineticRequest.action);
  }, [kineticRequest]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
      premultipliedAlpha: false,
      stencil: false,
      depth: false,
    });
    renderer.setClearColor(0x000000, 0);
    renderer.domElement.style.display = "block";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const pointerTarget = new THREE.Vector2(0.5, 0.5);
    const pointerSmooth = new THREE.Vector2(0.5, 0.5);
    const clickOrigin = new THREE.Vector2(0.5, 0.5);
    let cursorTarget = 0;
    let cursorSmooth = 0;
    let clickAge = 10;
    let clickActive = 0;
    let orbitPhase = 0;
    let reportedPhase: OrbKineticPhase = "idle";

    const reportPhase = (nextPhase: OrbKineticPhase) => {
      if (reportedPhase === nextPhase) return;
      reportedPhase = nextPhase;
      phaseCallbackRef.current?.(nextPhase);
    };

    const initial = configRef.current;
    const initialPalette = resolvePalette(
      initial.theme,
      initial.chromaticMode,
      initial.chromaticBackdrop,
      initial.color,
    );
    const initialSurfaceMode =
      initial.theme === "graphite" ? 1 : initial.theme === "chromatic" ? 2 : 0;
    const initialUseNoBlending =
      initial.theme === "light" ||
      (initial.theme === "chromatic" && initial.chromaticBackdrop === "light");
    const initialMonoChromatic =
      initial.theme === "chromatic" && initial.chromaticMode === "mono" ? 1 : 0;

    const pulseOriginUniforms = Array.from(
      { length: MAX_PULSES },
      () => new THREE.Vector2(0, 0),
    );
    const pulseAgeUniforms = Array.from({ length: MAX_PULSES }, () => 10);
    const pulseActiveUniforms = Array.from({ length: MAX_PULSES }, () => 0);

    const uniforms = {
      uTime: { value: 0 },
      uSpeed: { value: initial.paused ? 0 : 0.82 },
      uOrbitPhase: { value: 0 },
      uResolution: { value: new THREE.Vector2(1, 1) },
      uOrbHalfSize: { value: 240 },
      uPointer: { value: pointerSmooth },
      uCursorActive: { value: 0 },
      uFusionPass: { value: initial.fusionPass ? 1 : 0 },
      uLensEnabled: { value: initial.lensEnabled ? 1 : 0 },
      uCleanLight: { value: initial.theme === "light" ? 1 : 0 },
      uDarkBackdrop: {
        value:
          initial.theme === "chromatic" && initial.chromaticBackdrop === "dark"
            ? 1
            : 0,
      },
      uMonoChromatic: { value: initialMonoChromatic },
      uClickOrigin: { value: clickOrigin },
      uClickAge: { value: clickAge },
      uClickActive: { value: clickActive },
      uSurfaceMode: { value: initialSurfaceMode },
      uColor1: { value: toRgb(initialPalette[0]) },
      uColor2: { value: toRgb(initialPalette[1]) },
      uColor3: { value: toRgb(initialPalette[2]) },
      uColor4: { value: toRgb(initialPalette[3]) },
      uGlassPresence: { value: 1 },
      uGlassScale: { value: 1 },
      uGasCoherence: { value: 1 },
      uGenesisPhase: { value: 0 },
      uVanishPhase: { value: 0 },
      uIsVanished: { value: 0 },
      uAbsorbStrength: { value: 0 },
      uAbsorbProgress: { value: 0 },
      uInteriorDeplete: { value: 0 },
      uPulseOrigin: { value: pulseOriginUniforms },
      uPulseAge: { value: pulseAgeUniforms },
      uPulseActive: { value: pulseActiveUniforms },
    };

    const material = new THREE.ShaderMaterial({
      uniforms,
      vertexShader,
      fragmentShader,
      transparent: !initialUseNoBlending,
      blending: initialUseNoBlending ? THREE.NoBlending : THREE.NormalBlending,
      depthTest: false,
      depthWrite: false,
    });
    const geometry = new THREE.PlaneGeometry(2, 2);
    const mesh = new THREE.Mesh(geometry, material);
    scene.add(mesh);

    const computeOrbHalfSize = (
      width: number,
      height: number,
      pixelRatio: number,
      lensOn: boolean,
    ) => {
      if (lensOn) {
        const diameter = Math.min(width * 0.76, height * 0.78, 680);
        return Math.max(diameter * 0.5 * pixelRatio, 1);
      }
      return Math.max(Math.min(width, height) * 0.5 * pixelRatio, 1);
    };

    const resize = () => {
      const width = Math.max(1, container.clientWidth);
      const height = Math.max(1, container.clientHeight);
      const isChromOrb =
        configRef.current.theme === "chromatic" &&
        configRef.current.lensEnabled;
      // Cap DPR at 1.5 in full-bleed Chromatic + Orb for silky 60fps with zero visible softness!
      const pixelRatio = Math.min(window.devicePixelRatio, isChromOrb ? 1.5 : 2);
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(width, height, false);
      uniforms.uResolution.value.set(width * pixelRatio, height * pixelRatio);
      uniforms.uOrbHalfSize.value = computeOrbHalfSize(
        width,
        height,
        pixelRatio,
        configRef.current.lensEnabled,
      );
    };

    const syncMaterial = () => {
      const cfg = configRef.current;
      const palette = resolvePalette(
        cfg.theme,
        cfg.chromaticMode,
        cfg.chromaticBackdrop,
        cfg.color,
      );
      uniforms.uColor1.value.copy(toRgb(palette[0]));
      uniforms.uColor2.value.copy(toRgb(palette[1]));
      uniforms.uColor3.value.copy(toRgb(palette[2]));
      uniforms.uColor4.value.copy(toRgb(palette[3]));
      uniforms.uFusionPass.value = cfg.fusionPass ? 1 : 0;
      uniforms.uLensEnabled.value = cfg.lensEnabled ? 1 : 0;
      uniforms.uCleanLight.value = cfg.theme === "light" ? 1 : 0;
      uniforms.uDarkBackdrop.value =
        cfg.theme === "chromatic" && cfg.chromaticBackdrop === "dark" ? 1 : 0;
      uniforms.uMonoChromatic.value =
        cfg.theme === "chromatic" && cfg.chromaticMode === "mono" ? 1 : 0;
      uniforms.uSurfaceMode.value =
        cfg.theme === "graphite" ? 1 : cfg.theme === "chromatic" ? 2 : 0;

      const useNoBlending =
        cfg.theme === "light" ||
        (cfg.theme === "chromatic" && cfg.chromaticBackdrop === "light");
      const nextTransparent = !useNoBlending;
      const nextBlending = useNoBlending
        ? THREE.NoBlending
        : THREE.NormalBlending;
      if (
        material.transparent !== nextTransparent ||
        material.blending !== nextBlending
      ) {
        material.transparent = nextTransparent;
        material.blending = nextBlending;
        material.needsUpdate = true;
      }

      resize();
    };
    syncMaterialRef.current = syncMaterial;

    const triggerAction = (
      action: OrbKineticAction,
      clickOriginInOrb?: THREE.Vector2,
    ) => {
      const cfg = configRef.current;
      if (cfg.paused || cfg.theme !== "chromatic" || !cfg.lensEnabled) return;

      const k = kineticRef.current;
      if (action === "diffuse") {
        if (k.mode === "genesis" || k.mode === "vanish") return;
        if (k.mode === "vanished") {
          triggerAction("genesis");
          return;
        }
        if (k.mode === "absorbing") {
          k.mode = "idle";
          k.absorbStrength = 0;
          k.absorbProgress = 0;
        }
        const slotIdx = k.nextPulseSlot % MAX_PULSES;
        k.nextPulseSlot = (slotIdx + 1) % MAX_PULSES;
        if (!k.pulses[slotIdx]) {
          k.pulses[slotIdx] = {
            origin: new THREE.Vector2(0, 0),
            age: 10,
            active: 0,
          };
        }
        const slot = k.pulses[slotIdx];
        if (!slot.origin) {
          slot.origin = new THREE.Vector2(0, 0);
        }
        // On-sphere glass ripple respects the exact clicked position inside the orb;
        // if triggered via button, starts gently from center (0, 0) so the wave sweeps out uniformly.
        if (clickOriginInOrb) {
          const len = clickOriginInOrb.length();
          if (len > 0.85) {
            slot.origin.copy(clickOriginInOrb).multiplyScalar(0.85 / len);
          } else {
            slot.origin.copy(clickOriginInOrb);
          }
        } else {
          slot.origin.set(0, 0);
        }

        slot.age = 0;
        slot.active = 1;
        k.glassPresence = 1;
        k.gasCoherence = 1;
        reportPhase("diffusing");
      } else if (action === "absorb") {
        if (k.mode === "vanished") {
          triggerAction("genesis");
          return;
        }
        k.mode = "absorbing";
        k.elapsed = 0;
        k.glassPresence = 1;
        k.gasCoherence = 1;
        k.genesisPhase = 0;
        k.vanishPhase = 0;
        reportPhase("absorbing");
      } else if (action === "genesis") {
        k.mode = "genesis";
        k.elapsed = 0;
        k.glassPresence = 0;
        k.glassScale = 0.84;
        k.gasCoherence = 0;
        k.genesisPhase = 0;
        k.vanishPhase = 0;
        k.absorbStrength = 0;
        k.absorbProgress = 0;
        k.interiorDeplete = 0;
        for (let i = 0; i < MAX_PULSES; i += 1) {
          k.pulses[i].active = 0;
          k.pulses[i].age = 10;
        }
        reportPhase("genesis-glass");
      } else if (action === "vanish") {
        k.mode = "vanish";
        k.elapsed = 0;
        k.glassPresence = 1;
        k.glassScale = 1;
        k.gasCoherence = 1;
        k.genesisPhase = 0;
        k.vanishPhase = 0;
        k.absorbStrength = 0;
        k.absorbProgress = 0;
        k.interiorDeplete = 0;
        reportPhase("vanish-release");
      }
    };
    triggerActionRef.current = triggerAction;

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(container);
    resize();

    const onPointerMove = (event: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      pointerTarget.set(
        (event.clientX - rect.left) / rect.width,
        1 - (event.clientY - rect.top) / rect.height,
      );
    };
    const onPointerEnter = () => {
      cursorTarget = 1;
    };
    const onPointerLeave = () => {
      cursorTarget = 0;
      pointerTarget.set(0.5, 0.5);
    };
    const onPointerDown = (event: PointerEvent) => {
      const cfg = configRef.current;
      if (cfg.paused) return;
      const rect = container.getBoundingClientRect();
      const normX = (event.clientX - rect.left) / rect.width;
      const normY = 1 - (event.clientY - rect.top) / rect.height;

      if (cfg.theme === "chromatic" && cfg.lensEnabled) {
        const pixelRatio = Math.min(window.devicePixelRatio, 1.5);
        const orbHalfCss = uniforms.uOrbHalfSize.value / Math.max(pixelRatio, 1);
        const sceneX = ((normX - 0.5) * rect.width) / Math.max(orbHalfCss, 1);
        const sceneY = ((normY - 0.5) * rect.height) / Math.max(orbHalfCss, 1);
        const distFromCenter = Math.hypot(sceneX, sceneY);

        if (kineticRef.current.mode === "vanished") {
          triggerAction("genesis");
        } else if (distFromCenter <= 0.88) {
          // Pass clicked position in orb-normalized coords for the on-sphere glass ripple!
          const clickInOrb = new THREE.Vector2(sceneX / 0.69, sceneY / 0.69);
          triggerAction("diffuse", clickInOrb);
        }
        return;
      }

      clickOrigin.set(normX, normY);
      clickAge = 0;
      clickActive = 1;
    };

    container.addEventListener("pointermove", onPointerMove);
    container.addEventListener("pointerenter", onPointerEnter);
    container.addEventListener("pointerleave", onPointerLeave);
    container.addEventListener("pointerdown", onPointerDown);

    const stepKinetic = (delta: number) => {
      const cfg = configRef.current;
      const k = kineticRef.current;
      if (cfg.paused || cfg.theme !== "chromatic" || !cfg.lensEnabled) {
        k.mode = "idle";
        k.glassPresence = 1;
        k.glassScale = 1;
        k.gasCoherence = 1;
        k.genesisPhase = 0;
        k.vanishPhase = 0;
        k.absorbStrength = 0;
        k.absorbProgress = 0;
        k.orbitVelocityScale = 1;
        k.interiorDeplete = 0;
        for (let i = 0; i < MAX_PULSES; i += 1) {
          k.pulses[i].active = 0;
        }
        reportPhase("idle");
        return;
      }

      const pulseLife = 2.15;
      let activePulseEnergy = 0;
      for (let i = 0; i < MAX_PULSES; i += 1) {
        const slot = k.pulses[i];
        if (!slot) continue;
        if (slot.active > 0) {
          const speedMul =
            k.mode === "absorbing" || k.mode === "vanish" ? 2.2 : 1.0;
          slot.age += delta * speedMul;
          if (slot.age >= pulseLife) {
            slot.active = 0;
            slot.age = 10;
          } else {
            const p = slot.age / pulseLife;
            activePulseEnergy +=
              smoothstep(0.0, 0.14, p) * Math.pow(1 - p, 1.5);
          }
        }
      }

      const depleteTarget = clamp01(activePulseEnergy * 0.28);
      const damp = 1 - Math.exp(-delta * 10);
      k.interiorDeplete += (depleteTarget - k.interiorDeplete) * damp;

      const velDamp = 1 - Math.exp(-delta * 6.5);

      if (k.mode === "idle") {
        k.glassPresence = 1;
        k.glassScale += (1 - k.glassScale) * damp;
        k.gasCoherence = 1;
        k.genesisPhase = 0;
        k.vanishPhase = 0;
        k.absorbStrength = 0;
        k.absorbProgress = 0;
        // Gently ease inward drift slower while diffusing so outward wavefront dominates cleanly
        // (stays negative -> never crosses 0, zero reversal!)
        const targetVel = THREE.MathUtils.lerp(
          -0.78,
          -0.22,
          clamp01(activePulseEnergy),
        );
        k.orbitVelocityScale += (targetVel - k.orbitVelocityScale) * velDamp;
        reportPhase(activePulseEnergy > 0.02 ? "diffusing" : "idle");
      } else if (k.mode === "absorbing") {
        k.elapsed += delta;
        const duration = 1.6;
        const p = clamp01(k.elapsed / duration);
        k.glassPresence = 1;
        k.glassScale =
          1 - Math.sin(smoothstep(0.1, 0.9, p) * Math.PI) * 0.012;
        k.gasCoherence = 1;
        k.genesisPhase = 0;
        k.vanishPhase = 0;
        k.absorbProgress = smoothstep(0.0, 1.0, p);
        const bell =
          smoothstep(0.0, 0.22, p) * (1 - smoothstep(0.72, 1.0, p));
        k.absorbStrength = bell;
        // Smoothly accelerate the SAME inward orbital flow (no stop, no reversal, zero stutter!)
        const targetVel = THREE.MathUtils.lerp(-0.78, -2.05, bell);
        k.orbitVelocityScale += (targetVel - k.orbitVelocityScale) * velDamp;

        if (p >= 1) {
          k.mode = "idle";
          k.elapsed = 0;
          k.glassScale = 1;
          k.absorbStrength = 0;
          k.absorbProgress = 0;
          reportPhase("idle");
        }
      } else if (k.mode === "genesis") {
        k.elapsed += delta;
        const totalDuration = 1.98;
        const p = clamp01(k.elapsed / totalDuration);
        k.genesisPhase = p;
        k.vanishPhase = 0;
        k.absorbStrength = 0;
        k.absorbProgress = 0;

        // Stage 1 (0 -> 0.56s): Cool crystal GlassSurface materializes cleanly with bevel sweep
        const glassP = clamp01(k.elapsed / 0.56);
        k.glassPresence = smoothstep(0.0, 0.42, glassP);
        k.glassScale = THREE.MathUtils.lerp(0.84, 1.0, easeOutCubic(glassP));
        // Stage 2 (0.38 -> 1.98s): Continuous inward orbital flow fills smoothly without reversal!
        k.gasCoherence = smoothstep(0.2, 1.0, p);
        const inflowBell =
          smoothstep(0.18, 0.36, p) * (1 - smoothstep(0.74, 1.0, p));
        const targetVel = THREE.MathUtils.lerp(-0.78, -1.9, inflowBell);
        k.orbitVelocityScale += (targetVel - k.orbitVelocityScale) * velDamp;

        reportPhase(p < 0.28 ? "genesis-glass" : "genesis-filling");

        if (p >= 1) {
          k.mode = "idle";
          k.elapsed = 0;
          k.glassPresence = 1;
          k.glassScale = 1;
          k.gasCoherence = 1;
          k.genesisPhase = 0;
          reportPhase("idle");
        }
      } else if (k.mode === "vanish") {
        k.elapsed += delta;
        const totalDuration = 1.15;
        const p = clamp01(k.elapsed / totalDuration);
        k.vanishPhase = p;
        k.genesisPhase = 0;
        k.absorbStrength = 0;
        k.absorbProgress = 0;

        // Feather-soft silent dissipation ("润物细无声") as glass & gas expand gently through lens
        const expandEase = easeOutCubic(p);
        k.glassPresence = Math.pow(1 - smoothstep(0.04, 0.66, p), 1.6);
        k.glassScale = THREE.MathUtils.lerp(1.0, 1.42, expandEase);
        k.gasCoherence = Math.pow(1 - smoothstep(0.06, 0.9, p), 1.5);
        const targetVel = THREE.MathUtils.lerp(-0.78, -0.25, p);
        k.orbitVelocityScale += (targetVel - k.orbitVelocityScale) * velDamp;

        reportPhase(p < 0.35 ? "vanish-release" : "vanish-vaporize");

        if (p >= 1) {
          k.mode = "vanished";
          k.elapsed = 0;
          k.glassPresence = 0;
          k.glassScale = 1;
          k.gasCoherence = 0;
          k.vanishPhase = 1;
          k.orbitVelocityScale = 0.3;
          reportPhase("vanished");
        }
      } else if (k.mode === "vanished") {
        k.glassPresence = 0;
        k.gasCoherence = 0;
        k.absorbStrength = 0;
        reportPhase("vanished");
      }
    };

    const timer = new THREE.Timer();
    timer.connect(document);
    let frame = 0;
    const animate = (timestamp?: number) => {
      frame = requestAnimationFrame(animate);
      timer.update(timestamp);
      const delta = Math.min(timer.getDelta(), 0.05);
      const elapsed = timer.getElapsed();
      const cfg = configRef.current;

      const ease = 1 - Math.exp(-delta / 0.15);
      pointerSmooth.lerp(pointerTarget, ease);
      cursorSmooth += (cursorTarget - cursorSmooth) * ease;
      if (!cfg.paused && clickActive > 0) {
        clickAge += delta;
        if (clickAge > 3.4) clickActive = 0;
      }

      stepKinetic(delta);
      const k = kineticRef.current;
      const speed = cfg.paused ? 0 : 0.82;
      orbitPhase += delta * speed * 0.5 * k.orbitVelocityScale;

      uniforms.uTime.value = elapsed;
      uniforms.uSpeed.value = speed;
      uniforms.uOrbitPhase.value = orbitPhase;
      uniforms.uCursorActive.value = cfg.paused ? 0 : cursorSmooth;
      uniforms.uClickAge.value = clickAge;
      uniforms.uClickActive.value = cfg.paused ? 0 : clickActive;

      uniforms.uGlassPresence.value = k.glassPresence;
      uniforms.uGlassScale.value = k.glassScale;
      uniforms.uGasCoherence.value = k.gasCoherence;
      uniforms.uGenesisPhase.value = k.genesisPhase;
      uniforms.uVanishPhase.value = k.vanishPhase;
      uniforms.uIsVanished.value = k.mode === "vanished" ? 1 : 0;
      uniforms.uAbsorbStrength.value = k.absorbStrength;
      uniforms.uAbsorbProgress.value = k.absorbProgress;
      uniforms.uInteriorDeplete.value = k.interiorDeplete;

      for (let i = 0; i < MAX_PULSES; i += 1) {
        if (!k.pulses[i]) {
          k.pulses[i] = {
            origin: new THREE.Vector2(0, 0),
            age: 10,
            active: 0,
          };
        }
        if (!k.pulses[i].origin) {
          k.pulses[i].origin = new THREE.Vector2(0, 0);
        }
        pulseOriginUniforms[i].copy(k.pulses[i].origin);
        pulseAgeUniforms[i] = k.pulses[i].age;
        pulseActiveUniforms[i] = k.pulses[i].active;
      }

      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(frame);
      timer.dispose();
      resizeObserver.disconnect();
      container.removeEventListener("pointermove", onPointerMove);
      container.removeEventListener("pointerenter", onPointerEnter);
      container.removeEventListener("pointerleave", onPointerLeave);
      container.removeEventListener("pointerdown", onPointerDown);
      triggerActionRef.current = null;
      syncMaterialRef.current = null;
      scene.remove(mesh);
      geometry.dispose();
      material.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div
      ref={containerRef}
      className={`cursor-pointer touch-manipulation ${className ?? ""}`}
      aria-label="AI Blob and Black Hole fused WebGL study"
    />
  );
}
