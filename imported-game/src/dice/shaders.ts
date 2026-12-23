/**
 * GLSL for the pixel-art renderer. Colours are authored and emitted in raw sRGB.
 * Everything is instanced: one draw call covers every die, shadow or number on screen.
 */
import { INNER, ROUND, TEX } from "./constants";
import { SKINS } from "./skins";

const f = (n: number) => n.toFixed(4);

const COMMON = /* glsl */ `
  #define SKINS ${SKINS.length}
  #define INNER ${f(INNER)}
  #define ROUND ${f(ROUND)}
`;

const BAYER = /* glsl */ `
  float bayer2(vec2 a) { a = floor(a); return fract(a.x / 2.0 + a.y * a.y * 0.75); }
  float bayer4(vec2 a) { return bayer2(0.5 * a) * 0.25 + bayer2(a); }
  /* 4x4 ordered threshold, centred in (0, 1) */
  float dither(vec2 p) { return bayer4(p) + 1.0 / 32.0; }
`;

/** Per-die data: the columns of its rotation and squash, its centre, and its look. */
const INSTANCE = /* glsl */ `
  attribute vec3 iX;
  attribute vec3 iY;
  attribute vec3 iZ;
  attribute vec3 iPos;
  attribute vec4 iLook; /* skin, previous skin, wipe progress, glint position */
`;

export const dieVertex = /* glsl */ `
  attribute vec3 tangentU;
  attribute vec3 tangentV;
  attribute float faceIndex;
  ${INSTANCE}

  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vTangentW;
  varying vec3 vBitangentW;
  varying vec3 vRel;
  flat varying float vFace;
  flat varying vec3 vCentre;
  flat varying vec4 vLook;

  void main() {
    mat3 m = mat3(iX, iY, iZ);
    vUv = uv;
    vFace = faceIndex;
    vCentre = iPos;
    vLook = iLook;
    vRel = m * position;
    /* Cofactor matrix: right for normals under squash, without an inverse. */
    vNormalW = mat3(cross(iY, iZ), cross(iZ, iX), cross(iX, iY)) * normal;
    vTangentW = m * tangentU;
    vBitangentW = m * tangentV;
    gl_Position = projectionMatrix * viewMatrix * vec4(vRel + iPos, 1.0);
  }
`;

export const dieFragment = /* glsl */ `
  ${COMMON}
  uniform sampler2D uAtlas;
  uniform sampler2D uPalette;
  uniform vec3 uBase[SKINS];
  uniform vec2 uTone[SKINS]; /* ramp levels, dither width */
  uniform vec3 uLightOffset;
  uniform vec3 uFillDir;

  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vTangentW;
  varying vec3 vBitangentW;
  varying vec3 vRel;
  flat varying float vFace;
  flat varying vec3 vCentre;
  flat varying vec4 vLook;

  ${BAYER}

  void main() {
    /* Shading is quantised per texel, so the dithering sticks to the surface. */
    vec2 texel = floor(clamp(vUv, 0.0, 0.9999) * ${f(TEX)});

    /* A change of material wipes down the die through a dithered edge. */
    float skin = vLook.x;
    if (vLook.z < 1.0) {
      float sweep = clamp(0.5 - vRel.y * 0.75 - vRel.x * 0.25, 0.0, 1.0);
      if (vLook.z * 1.45 <= sweep * 0.9 + bayer4(texel) * 0.5) skin = vLook.y;
    }
    int s = int(skin + 0.5);

    vec4 t = texelFetch(uAtlas, ivec2(int(vFace + 0.5) * ${TEX} + int(texel.x), s * ${TEX} + int(texel.y)), 0);
    int mat = int(t.r * 255.0 + 0.5);
    float shade = (t.g * 255.0 - 128.0) / 32.0;
    vec2 nxy = (t.ba * 255.0 - 128.0) / 127.0;

    vec3 N = normalize(vNormalW);
    vec3 T = normalize(vTangentW - N * dot(N, vTangentW));
    vec3 B = normalize(vBitangentW - N * dot(N, vBitangentW));
    vec3 n = normalize(N * sqrt(max(0.1, 1.0 - dot(nxy, nxy))) + T * nxy.x + B * nxy.y);

    vec3 L = normalize(uLightOffset - vRel);
    vec3 V = normalize(cameraPosition - vCentre - vRel);
    float diff = dot(n, L);
    float fill = max(dot(n, uFillDir), 0.0);
    /* Pips are matte paint; a glint inside them would make them look like beads. */
    float spec = pow(max(dot(n, normalize(L + V)), 0.0), 60.0) * (mat == 0 ? 2.2 : 0.4);

    float idx = uBase[s][mat] + shade + (diff - 0.52) * 2.7 + fill * 1.1 + spec;
    /* Grounding: darken texels close to the table. */
    idx -= (1.0 - smoothstep(0.0, 0.42, vCentre.y + vRel.y)) * 0.65;
    /* A glint sweeping across the die. */
    idx += (1.0 - smoothstep(0.03, 0.16, abs(dot(vRel, vec3(0.78, 0.55, 0.3)) - vLook.w))) * 1.7;

    vec2 tone = uTone[s];
    float li = clamp(idx, 0.0, 7.0) * (tone.x - 1.0) / 7.0;
    float fl = floor(li);
    float fr = smoothstep(0.5 - tone.y * 0.5, 0.5 + tone.y * 0.5, li - fl);
    float level = min(fl + step(dither(texel), fr), tone.x - 1.0);
    gl_FragColor = vec4(texelFetch(uPalette, ivec2(int(level + 0.5), s * 4 + mat), 0).rgb, 1.0);
  }
`;

/** Inverted-hull outline, about one art pixel wide. */
export const outlineVertex = /* glsl */ `
  ${COMMON}
  ${INSTANCE}
  uniform vec2 uResolution;
  uniform vec3 uOutline[SKINS];
  flat varying vec3 vColor;
  void main() {
    mat3 m = mat3(iX, iY, iZ);
    vColor = uOutline[int((iLook.z < 0.5 ? iLook.y : iLook.x) + 0.5)];
    vec4 clip = projectionMatrix * viewMatrix * vec4(m * position + iPos, 1.0);
    vec2 dir = (projectionMatrix * vec4(mat3(viewMatrix) * (m * normal), 0.0)).xy * uResolution;
    dir /= max(length(dir), 1e-5);
    clip.xy += dir * 2.3 / uResolution * clip.w;
    gl_Position = clip;
  }
`;

export const flatFragment = /* glsl */ `
  flat varying vec3 vColor;
  void main() { gl_FragColor = vec4(vColor, 1.0); }
`;

/**
 * Table shadows. The outline of a box's shadow is a hexagon with three pairs of parallel
 * sides, so its distance field is just three dot products per pixel. Each die draws one
 * quad that only covers its own shadow; overlaps keep the darker tone (MIN blending).
 */
export const shadowVertex = /* glsl */ `
  ${COMMON}
  ${INSTANCE}
  uniform vec2 uSlope; /* how far the shadow slides per unit of height */

  varying vec2 vTable;
  flat varying vec3 vSide0;
  flat varying vec3 vSide1;
  flat varying vec3 vSide2;
  flat varying vec4 vCast; /* centre x/z, softness, strength */
  flat varying vec3 vCentre;
  flat varying vec3 vAxisX;
  flat varying vec3 vAxisY;
  flat varying vec3 vAxisZ;
  flat varying float vSkin;

  vec2 drop(vec3 v) { return v.xz - uSlope * v.y; }

  /* A pair of parallel sides: their normal, and their distance from the centre. */
  vec3 side(vec2 along, vec2 a, vec2 b) {
    float l = length(along);
    if (l < 1e-4) return vec3(0.0, 0.0, 10.0);
    vec2 n = vec2(-along.y, along.x) / l;
    return vec3(n, abs(dot(n, a)) + abs(dot(n, b)));
  }

  void main() {
    vec2 a = drop(iX) * INNER;
    vec2 b = drop(iY) * INNER;
    vec2 c = drop(iZ) * INNER;
    vSide0 = side(a, b, c);
    vSide1 = side(b, c, a);
    vSide2 = side(c, a, b);

    float height = max(iPos.y - 0.5, 0.0);
    float soft = 0.05 + height * 0.16;
    vec2 centre = drop(iPos);
    vCast = vec4(centre, soft, 0.6 / (1.0 + height * 0.16));

    vec2 reach = abs(a) + abs(b) + abs(c) + ROUND + soft;
    vec2 lo = centre - reach;
    vec2 hi = centre + reach;
    if (iPos.y < 1.3) {
      lo = min(lo, iPos.xz - 1.15);
      hi = max(hi, iPos.xz + 1.15);
    }
    vTable = mix(lo, hi, position.xy);
    vCentre = iPos;
    vAxisX = iX;
    vAxisY = iY;
    vAxisZ = iZ;
    vSkin = iLook.z < 0.5 ? iLook.y : iLook.x;
    gl_Position = projectionMatrix * viewMatrix * vec4(vTable.x, 0.0, vTable.y, 1.0);
  }
`;

export const shadowFragment = /* glsl */ `
  ${COMMON}
  uniform sampler2D uPalette;
  uniform vec2 uShade[SKINS]; /* tones, density */

  varying vec2 vTable;
  flat varying vec3 vSide0;
  flat varying vec3 vSide1;
  flat varying vec3 vSide2;
  flat varying vec4 vCast;
  flat varying vec3 vCentre;
  flat varying vec3 vAxisX;
  flat varying vec3 vAxisY;
  flat varying vec3 vAxisZ;
  flat varying float vSkin;

  ${BAYER}

  float box(vec3 q) { return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - ROUND; }

  void main() {
    vec2 p = vTable - vCast.xy;
    float edge = box(vec3(
      abs(dot(vSide0.xy, p)) - vSide0.z,
      abs(dot(vSide1.xy, p)) - vSide1.z,
      abs(dot(vSide2.xy, p)) - vSide2.z
    ));
    float cast_ = (1.0 - smoothstep(-vCast.z, vCast.z, edge)) * vCast.w;

    /* Contact shadow: distance from the table to the die itself. */
    vec3 r = vec3(vTable.x, 0.0, vTable.y) - vCentre;
    float near = box(abs(vec3(dot(r, vAxisX), dot(r, vAxisY), dot(r, vAxisZ))) - INNER);
    float contact = (1.0 - smoothstep(0.0, 0.4, near)) * 0.95;

    float darkness = max(max(cast_, contact), (cast_ + contact) * 0.62);
    int s = int(vSkin + 0.5);
    float level = floor(min(darkness, 1.0) * uShade[s].y * uShade[s].x + dither(gl_FragCoord.xy));
    vec3 color = vec3(1.0);
    if (level >= 1.0) color = texelFetch(uPalette, ivec2(int(min(level, 3.0)) - 1, s * 4 + 3), 0).rgb;
    gl_FragColor = vec4(color, 1.0);
  }
`;

/** Shockwaves: real ring geometry, so only the ring's own pixels are shaded. */
export const ringVertex = /* glsl */ `
  attribute vec4 iRing; /* x, z, radius, strength */
  attribute float iTone; /* 0 for shadow, 1 for red */
  flat varying float vStrength;
  flat varying float vTone;
  void main() {
    vStrength = iRing.w;
    vTone = iTone;
    vec2 p = iRing.xy + position.xy * (iRing.z + (position.z - 0.5) * 0.13);
    gl_Position = projectionMatrix * viewMatrix * vec4(p.x, 0.0, p.y, 1.0);
  }
`;

export const ringFragment = /* glsl */ `
  uniform sampler2D uPalette;
  flat varying float vStrength;
  flat varying float vTone;
  ${BAYER}
  void main() {
    int level = int(min(floor(vStrength * 3.0 + dither(gl_FragCoord.xy)), 3.0));
    vec3 color = vec3(1.0);
    if (level > 0) color = texelFetch(uPalette, vTone < 0.5 ? ivec2(level - 1, 3) : ivec2(8 - level, 2), 0).rgb;
    gl_FragColor = vec4(color, 1.0);
  }
`;

/** Dashed lines on the table, drawn from one matching die to the next. */
export const linkVertex = /* glsl */ `
  attribute vec4 iLink; /* from x/z, to x/z */
  attribute vec2 iInk; /* how much is drawn, how strongly */
  uniform float uPixel; /* one art pixel in world units */
  varying float vAlong;
  flat varying float vStrength;
  void main() {
    vec2 d = iLink.zw - iLink.xy;
    float l = max(length(d), 1e-4);
    vAlong = position.x * iInk.x * l / uPixel;
    vStrength = iInk.y;
    vec2 p = iLink.xy + d * position.x * iInk.x + vec2(-d.y, d.x) / l * (position.y - 0.5) * uPixel * 2.4;
    gl_Position = projectionMatrix * viewMatrix * vec4(p.x, 0.0, p.y, 1.0);
  }
`;

export const linkFragment = /* glsl */ `
  uniform vec3 uColor;
  varying float vAlong;
  flat varying float vStrength;
  ${BAYER}
  void main() {
    if (mod(vAlong, 7.0) > 4.5 || vStrength < dither(gl_FragCoord.xy)) discard;
    gl_FragColor = vec4(uColor, 1.0);
  }
`;

/** Screen-door afterimages behind fast dice. */
export const ghostVertex = /* glsl */ `
  ${INSTANCE}
  uniform sampler2D uPalette;
  flat varying vec3 vColor;
  flat varying float vAlpha;
  void main() {
    vColor = texelFetch(uPalette, ivec2(3, int(iLook.x + 0.5) * 4 + 3), 0).rgb;
    vAlpha = iLook.z;
    gl_Position = projectionMatrix * viewMatrix * vec4(mat3(iX, iY, iZ) * position + iPos, 1.0);
  }
`;

export const ghostFragment = /* glsl */ `
  flat varying vec3 vColor;
  flat varying float vAlpha;
  ${BAYER}
  void main() {
    if (vAlpha < dither(gl_FragCoord.xy)) discard;
    gl_FragColor = vec4(vColor, 1.0);
  }
`;

/** Square pixel particles that fade by dithering away. */
export const particleVertex = /* glsl */ `
  attribute float aLife;
  attribute vec3 aColor;
  attribute float aSize;
  flat varying float vLife;
  flat varying vec3 vColor;
  void main() {
    vLife = aLife;
    vColor = aColor;
    gl_PointSize = aSize;
    gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
  }
`;

export const particleFragment = /* glsl */ `
  flat varying float vLife;
  flat varying vec3 vColor;
  ${BAYER}
  void main() {
    if (vLife * 1.8 < dither(gl_FragCoord.xy)) discard;
    gl_FragColor = vec4(vColor, 1.0);
  }
`;

/** Numbers above the dice, placed on whole art pixels so they stay crisp. */
export const popupVertex = /* glsl */ `
  attribute vec4 iPlace; /* x, y in art pixels, glyph, scale */
  attribute vec2 iTint; /* tone, alpha */
  uniform vec2 uResolution;
  uniform vec2 uCell;
  uniform vec3 uTones[3];
  varying vec2 vCell;
  flat varying float vGlyph;
  flat varying vec3 vColor;
  flat varying float vAlpha;
  void main() {
    vCell = position.xy * uCell;
    vGlyph = iPlace.z;
    vColor = uTones[int(iTint.x + 0.5)];
    vAlpha = iTint.y;
    vec2 p = iPlace.xy + vCell * iPlace.w;
    gl_Position = vec4(p / uResolution * 2.0 - 1.0, 0.0, 1.0);
  }
`;

export const popupFragment = /* glsl */ `
  uniform sampler2D uGlyphs;
  uniform vec2 uCell;
  varying vec2 vCell;
  flat varying float vGlyph;
  flat varying vec3 vColor;
  flat varying float vAlpha;
  ${BAYER}
  void main() {
    float ink = texelFetch(uGlyphs, ivec2(int(vGlyph * uCell.x) + int(vCell.x), int(vCell.y)), 0).r;
    if (ink < 0.25 || vAlpha < dither(gl_FragCoord.xy)) discard;
    gl_FragColor = vec4(ink > 0.75 ? vColor : vec3(1.0), 1.0);
  }
`;
