import {
  BackSide,
  BufferGeometry,
  CustomBlending,
  DoubleSide,
  DynamicDrawUsage,
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  MinEquation,
  OneFactor,
  PerspectiveCamera,
  Points,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderer,
  type ShaderMaterialParameters,
} from "three";
import { CAMERA_ELEVATION, CAMERA_FOV, FILL, LIGHT, MAX_DICE } from "./constants";
import { createDieGeometry, createQuadGeometry, createRingGeometry } from "./geometry";
import { Particles } from "./particles";
import { Popups } from "./popups";
import * as glsl from "./shaders";
import { hexToRgb, SKINS } from "./skins";
import { CELL_H, CELL_W, createGlyphAtlas, createPalette, createSkinAtlas } from "./textures";

/** Floats per die or ghost: three matrix columns, centre, look. */
export const DIE_STRIDE = 16;
export const MAX_GHOSTS = 24;
export const RING_STRIDE = 5;
export const MAX_RINGS = 10;
export const LINK_STRIDE = 6;
export const MAX_LINKS = MAX_DICE - 1;

const SIN = Math.sin(CAMERA_ELEVATION);
const COS = Math.cos(CAMERA_ELEVATION);
const TAN = Math.tan((CAMERA_FOV * Math.PI) / 360);

type Layout = [name: string, size: number, offset: number][];
const DIE_LAYOUT: Layout = [["iX", 3, 0], ["iY", 3, 3], ["iZ", 3, 6], ["iPos", 3, 9], ["iLook", 4, 12]];

/** Shares `base`'s vertices, drawing it once per entry in `buffer`. */
function instanced(base: BufferGeometry, buffer: InstancedInterleavedBuffer, layout: Layout) {
  const g = new InstancedBufferGeometry();
  g.setIndex(base.index);
  for (const [name, attribute] of Object.entries(base.attributes)) g.setAttribute(name, attribute);
  for (const [name, size, offset] of layout) {
    g.setAttribute(name, new InterleavedBufferAttribute(buffer, size, offset));
  }
  g.instanceCount = 0;
  return g;
}

const colour = (hex: string) => new Vector3(...hexToRgb(hex));

/** Owns the GPU side: fill the public arrays, set the counts, then call `render`. */
export class View {
  readonly canvas: HTMLCanvasElement;
  readonly dice = new Float32Array(MAX_DICE * DIE_STRIDE);
  diceCount = 0;
  readonly ghosts = new Float32Array(MAX_GHOSTS * DIE_STRIDE);
  ghostCount = 0;
  /** x, z, radius, strength, tone. */
  readonly rings = new Float32Array(MAX_RINGS * RING_STRIDE);
  ringCount = 0;
  /** From x/z, to x/z, how much is drawn, how strongly. */
  readonly links = new Float32Array(MAX_LINKS * LINK_STRIDE);
  linkCount = 0;
  readonly particles = new Particles();
  readonly popups = new Popups();

  /** Size of the canvas in CSS pixels, and of one art pixel. */
  cssW = 1;
  cssH = 1;
  artPx = 3;
  /** Device pixels per CSS pixel when the canvas was last fitted. */
  density = 1;
  /** Size of the canvas in art pixels. */
  width = 1;
  height = 1;

  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(CAMERA_FOV, 1, 0.1, 500);
  private resolution = new Vector2(1, 1);
  /** One art pixel in world units. */
  private pixel = { value: 0.02 };
  private diceBuffer = new InstancedInterleavedBuffer(this.dice, DIE_STRIDE).setUsage(DynamicDrawUsage);
  private ghostBuffer = new InstancedInterleavedBuffer(this.ghosts, DIE_STRIDE).setUsage(DynamicDrawUsage);
  private ringBuffer = new InstancedInterleavedBuffer(this.rings, RING_STRIDE).setUsage(DynamicDrawUsage);
  private linkBuffer = new InstancedInterleavedBuffer(this.links, LINK_STRIDE).setUsage(DynamicDrawUsage);
  private popupBuffer = new InstancedInterleavedBuffer(this.popups.data, this.popups.stride).setUsage(DynamicDrawUsage);
  private particleBuffer = new InterleavedBuffer(this.particles.data, this.particles.stride).setUsage(DynamicDrawUsage);
  private diceLayers: InstancedBufferGeometry[];
  private ghostLayer: InstancedBufferGeometry;
  private ringLayer: InstancedBufferGeometry;
  private linkLayer: InstancedBufferGeometry;
  private popupLayer: InstancedBufferGeometry;
  private particleLayer = new BufferGeometry();
  private garbage: { dispose(): void }[] = [];

  constructor(container: HTMLElement) {
    this.renderer = new WebGLRenderer({
      antialias: false,
      alpha: false,
      stencil: false,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(1);
    this.renderer.setClearColor(0xffffff, 1);
    this.canvas = this.renderer.domElement;
    this.canvas.className = "dice-canvas";
    container.appendChild(this.canvas);

    const die = createDieGeometry();
    const quad = createQuadGeometry();
    const ring = createRingGeometry();
    const palette = { value: createPalette() };
    const atlas = { value: createSkinAtlas() };
    const glyphs = { value: createGlyphAtlas() };
    const resolution = { value: this.resolution };
    this.garbage.push(die, quad, ring, palette.value, atlas.value, glyphs.value);

    const layer = (geometry: BufferGeometry, order: number, params: ShaderMaterialParameters) => {
      const material = new ShaderMaterial(params);
      const mesh = new Mesh(geometry, material);
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      mesh.renderOrder = order;
      this.scene.add(mesh);
      this.garbage.push(geometry, material);
      return mesh;
    };

    /* Table marks go down first and keep the darkest tone wherever they overlap. */
    const darken: ShaderMaterialParameters = {
      blending: CustomBlending,
      blendEquation: MinEquation,
      blendSrc: OneFactor,
      blendDst: OneFactor,
      depthTest: false,
      depthWrite: false,
      side: DoubleSide,
    };

    const shadows = instanced(quad, this.diceBuffer, DIE_LAYOUT);
    layer(shadows, 0, {
      ...darken,
      vertexShader: glsl.shadowVertex,
      fragmentShader: glsl.shadowFragment,
      uniforms: {
        uPalette: palette,
        uSlope: { value: new Vector2(LIGHT[0] / LIGHT[1], LIGHT[2] / LIGHT[1]) },
        uShade: { value: SKINS.map((s) => new Vector2(s.shadowLevels, s.shadowDensity)) },
      },
    });

    this.ringLayer = instanced(ring, this.ringBuffer, [["iRing", 4, 0], ["iTone", 1, 4]]);
    layer(this.ringLayer, 1, {
      ...darken,
      vertexShader: glsl.ringVertex,
      fragmentShader: glsl.ringFragment,
      uniforms: { uPalette: palette },
    });

    this.linkLayer = instanced(quad, this.linkBuffer, [["iLink", 4, 0], ["iInk", 2, 4]]);
    layer(this.linkLayer, 2, {
      vertexShader: glsl.linkVertex,
      fragmentShader: glsl.linkFragment,
      depthTest: false,
      depthWrite: false,
      side: DoubleSide,
      uniforms: { uPixel: this.pixel, uColor: { value: colour("#e95349") } },
    });

    this.ghostLayer = instanced(die, this.ghostBuffer, DIE_LAYOUT);
    layer(this.ghostLayer, 2, {
      vertexShader: glsl.ghostVertex,
      fragmentShader: glsl.ghostFragment,
      depthWrite: false,
      uniforms: { uPalette: palette },
    });

    // After the dice, so everything they hide is skipped by the depth test.
    const outlines = instanced(die, this.diceBuffer, DIE_LAYOUT);
    layer(outlines, 4, {
      vertexShader: glsl.outlineVertex,
      fragmentShader: glsl.flatFragment,
      side: BackSide,
      uniforms: { uResolution: resolution, uOutline: { value: SKINS.map((s) => colour(s.outline)) } },
    });

    const bodies = instanced(die, this.diceBuffer, DIE_LAYOUT);
    layer(bodies, 3, {
      vertexShader: glsl.dieVertex,
      fragmentShader: glsl.dieFragment,
      uniforms: {
        uAtlas: atlas,
        uPalette: palette,
        uBase: { value: SKINS.map((s) => new Vector3(...s.base)) },
        uTone: { value: SKINS.map((s) => new Vector2(s.levels, s.ditherWidth)) },
        uLightOffset: { value: new Vector3(...LIGHT) },
        uFillDir: { value: new Vector3(...FILL).normalize() },
      },
    });
    this.diceLayers = [shadows, outlines, bodies];

    const p = this.particleLayer;
    p.setAttribute("position", new InterleavedBufferAttribute(this.particleBuffer, 3, 0));
    p.setAttribute("aLife", new InterleavedBufferAttribute(this.particleBuffer, 1, 3));
    p.setAttribute("aColor", new InterleavedBufferAttribute(this.particleBuffer, 3, 4));
    p.setAttribute("aSize", new InterleavedBufferAttribute(this.particleBuffer, 1, 7));
    p.setDrawRange(0, 0);
    const dust = new Points(
      p,
      new ShaderMaterial({
        vertexShader: glsl.particleVertex,
        fragmentShader: glsl.particleFragment,
        depthWrite: false,
      }),
    );
    dust.frustumCulled = false;
    dust.renderOrder = 5;
    this.scene.add(dust);
    this.garbage.push(p, dust.material);

    this.popupLayer = instanced(quad, this.popupBuffer, [["iPlace", 4, 0], ["iTint", 2, 4]]);
    layer(this.popupLayer, 6, {
      vertexShader: glsl.popupVertex,
      fragmentShader: glsl.popupFragment,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uGlyphs: glyphs,
        uResolution: resolution,
        uCell: { value: new Vector2(CELL_W, CELL_H) },
        uTones: { value: [colour("#2b1d2e"), colour("#cc2e32"), colour("#dd9a22")] },
      },
    });

    // Build every shader now. Left to first use, each one would stall a frame mid-roll.
    this.renderer.compile(this.scene, this.camera);
  }

  /** Fit the canvas to a CSS size, with whole device pixels per art pixel. */
  resize(width: number, height: number, artPx: number) {
    const dpr = window.devicePixelRatio;
    this.density = dpr;
    const k = Math.max(1, Math.round(artPx * dpr));
    this.width = Math.ceil((width * dpr) / k);
    this.height = Math.ceil((height * dpr) / k);
    this.cssW = (this.width * k) / dpr;
    this.cssH = (this.height * k) / dpr;
    this.artPx = k / dpr;
    this.renderer.setSize(this.width, this.height, false);
    this.canvas.style.width = `${this.cssW}px`;
    this.canvas.style.height = `${this.cssH}px`;
    this.resolution.set(this.width, this.height);
  }

  /** Move the camera so one world unit covers `ppu` CSS pixels at the centre of the table. */
  zoom(ppu: number) {
    this.pixel.value = this.artPx / ppu;
    const distance = this.cssH / (ppu * 2 * TAN);
    this.camera.aspect = this.width / this.height;
    this.camera.position.set(0, distance * SIN, distance * COS);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }

  get eye(): Vector3 {
    return this.camera.position;
  }

  /** Direction from the camera through a CSS pixel of the canvas. */
  ray(x: number, y: number, out: Vector3): Vector3 {
    const u = ((x / this.cssW) * 2 - 1) * TAN * this.camera.aspect;
    const v = (1 - (y / this.cssH) * 2) * TAN;
    return out.set(u, v * COS - SIN, -v * SIN - COS).normalize();
  }

  /* `x` and `y` receive the result of `project`, in art pixels from the bottom left. */
  x = 0;
  y = 0;
  project(px: number, py: number, pz: number) {
    const e = this.camera.position;
    const y = py - e.y;
    const z = pz - e.z;
    const depth = -y * SIN - z * COS;
    this.x = (((px - e.x) / (depth * TAN * this.camera.aspect)) * 0.5 + 0.5) * this.width;
    this.y = (((y * COS - z * SIN) / (depth * TAN)) * 0.5 + 0.5) * this.height;
  }

  render() {
    for (const g of this.diceLayers) g.instanceCount = this.diceCount;
    this.diceBuffer.needsUpdate = true;
    this.ghostLayer.instanceCount = this.ghostCount;
    if (this.ghostCount) this.ghostBuffer.needsUpdate = true;
    this.ringLayer.instanceCount = this.ringCount;
    if (this.ringCount) this.ringBuffer.needsUpdate = true;
    this.linkLayer.instanceCount = this.linkCount;
    if (this.linkCount) this.linkBuffer.needsUpdate = true;
    this.popupLayer.instanceCount = this.popups.glyphs;
    if (this.popups.glyphs) this.popupBuffer.needsUpdate = true;
    this.particleLayer.setDrawRange(0, this.particles.count);
    if (this.particles.count) this.particleBuffer.needsUpdate = true;
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    for (const g of this.garbage) g.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }
}
