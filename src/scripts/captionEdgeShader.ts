const EDGE_SCALE = 2;
const MAX_SCALE = 3;
const MAX_BLUR = 32;
const CURVE = 2.5;
const REACH = 3;
const TAPS = 9;
const ALPHA_RAMP = 0.5;

export type EdgeJob = {
  edge: HTMLElement;
  image: HTMLImageElement;
  key: string;
  atTop: boolean;
  width: number;
  height: number;
  box: { x: number; y: number; width: number; height: number };
  fit: string;
  position: string;
};

type PixelRect = { x0: number; y0: number; x1: number; y1: number };

type EdgeSource = {
  width: number;
  height: number;
  cropHeight: number;
  draw: { x: number; y: number; width: number; height: number };
  valid: PixelRect;
};

const unit = (value: number) => Math.min(1, Math.max(0, value));

export const edgeSigma = (t: number, strength: number) => MAX_BLUR * unit(strength) * unit(t) ** CURVE;

const offsetWithin = (token: string | undefined, free: number) => {
  const value = parseFloat(token ?? '');
  if (!Number.isFinite(value)) return free / 2;
  return token!.endsWith('%') ? (free * value) / 100 : value;
};

export function edgeSource(
  { atTop, width, height, box, fit, position }: Pick<EdgeJob, 'atTop' | 'width' | 'height' | 'box' | 'fit' | 'position'>,
  naturalWidth: number,
  naturalHeight: number,
  scale = EDGE_SCALE,
): EdgeSource | null {
  const outWidth = Math.round(width * scale);
  const outHeight = Math.round(height * scale);
  if (!(outWidth > 0 && outHeight > 0 && naturalWidth > 0 && naturalHeight > 0)) return null;
  const scaleX = outWidth / width;
  const scaleY = outHeight / height;
  const margin = Math.max(0, Math.ceil(REACH * MAX_BLUR * scaleY) - outHeight);
  const cropHeight = outHeight + margin;
  const cropTop = atTop ? 0 : -margin / scaleY;

  const cover = Math.max(box.width / naturalWidth, box.height / naturalHeight);
  const contain = Math.min(box.width / naturalWidth, box.height / naturalHeight);
  const [fitX, fitY] =
    fit === 'cover' ? [cover, cover]
    : fit === 'contain' ? [contain, contain]
    : fit === 'none' ? [1, 1]
    : fit === 'scale-down' ? [Math.min(1, contain), Math.min(1, contain)]
    : [box.width / naturalWidth, box.height / naturalHeight];
  const drawnWidth = naturalWidth * fitX;
  const drawnHeight = naturalHeight * fitY;
  const [positionX, positionY] = position.split(' ');
  const drawnX = box.x + offsetWithin(positionX, box.width - drawnWidth);
  const drawnY = box.y + offsetWithin(positionY, box.height - drawnHeight);
  const toX = (x: number) => x * scaleX;
  const toY = (y: number) => (y - cropTop) * scaleY;

  const valid = {
    x0: Math.max(0, Math.ceil(toX(Math.max(drawnX, box.x)))),
    y0: Math.max(0, Math.ceil(toY(Math.max(drawnY, box.y)))),
    x1: Math.min(outWidth, Math.floor(toX(Math.min(drawnX + drawnWidth, box.x + box.width)))),
    y1: Math.min(cropHeight, Math.floor(toY(Math.min(drawnY + drawnHeight, box.y + box.height)))),
  };
  if (valid.x1 <= valid.x0 || valid.y1 <= valid.y0) return null;
  return {
    width: outWidth,
    height: outHeight,
    cropHeight,
    draw: { x: toX(drawnX), y: toY(drawnY), width: drawnWidth * scaleX, height: drawnHeight * scaleY },
    valid,
  };
}

const VERTEX = `#version 300 es
in vec2 pos;
void main() { gl_Position = vec4(pos, 0.0, 1.0); }`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D src;
uniform vec2 cropSize;
uniform vec4 valid;
uniform float band;
uniform float flip;
uniform float peak;
out vec4 color;
const int N = ${TAPS};
const float K = -0.5 * ${REACH}.0 * ${REACH}.0 / float(N * N);
vec2 at(vec2 offset) {
  float away = gl_FragCoord.y + offset.y;
  vec2 q = vec2(gl_FragCoord.x + offset.x, mix(cropSize.y - away, away, flip));
  return clamp(q, valid.xy + 0.5, valid.zw - 0.5) / cropSize;
}
void main() {
  float t = clamp(1.0 - gl_FragCoord.y / band, 0.0, 1.0);
  float sigma = peak * pow(t, ${CURVE});
  float alpha = clamp(sigma / ${ALPHA_RAMP}, 0.0, 1.0);
  vec4 sum = vec4(0.0);
  if (sigma < 0.2) {
    sum = textureLod(src, at(vec2(0.0)), 0.0);
  } else {
    float stride = sigma * ${REACH}.0 / float(N);
    float lod = max(0.0, log2(stride) + 1.0);
    for (int y = -N; y <= N; y++) {
      for (int x = -N; x <= N; x++) {
        sum += textureLod(src, at(vec2(x, y) * stride), lod) * exp(K * float(x * x + y * y));
      }
    }
  }
  float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
  color = vec4((sum.rgb / max(sum.a, 0.00001) + noise / 255.0) * alpha, alpha);
}`;

type Gpu = {
  gl: WebGL2RenderingContext;
  canvas: HTMLCanvasElement;
  limit: number;
  cropSize: WebGLUniformLocation | null;
  valid: WebGLUniformLocation | null;
  band: WebGLUniformLocation | null;
  flip: WebGLUniformLocation | null;
  peak: WebGLUniformLocation | null;
};

export type EdgeHandle = {
  readonly key: string;
  readonly gpu: Gpu;
  readonly texture: WebGLTexture | null;
  readonly width: number;
  readonly height: number;
  readonly cropHeight: number;
  readonly valid: PixelRect;
  readonly flip: number;
  readonly scale: number;
  drawn: number;
};

let shared: Gpu | null | undefined;
let crop: HTMLCanvasElement | undefined;

function compile(gl: WebGL2RenderingContext, type: number, source: string) {
  const shader = gl.createShader(type)!;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'shader');
  return shader;
}

function createGpu(): Gpu | null {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', { antialias: false, depth: false, stencil: false, failIfMajorPerformanceCaveat: true });
  if (!gl) return null;
  const program = gl.createProgram()!;
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'link');
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const pos = gl.getAttribLocation(program, 'pos');
  gl.enableVertexAttribArray(pos);
  gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.uniform1i(gl.getUniformLocation(program, 'src'), 0);
  const uniform = (name: string) => gl.getUniformLocation(program, name);
  canvas.addEventListener('webglcontextlost', () => {
    if (shared?.canvas === canvas) shared = undefined;
  });
  return {
    gl,
    canvas,
    limit: gl.getParameter(gl.MAX_TEXTURE_SIZE),
    cropSize: uniform('cropSize'),
    valid: uniform('valid'),
    band: uniform('band'),
    flip: uniform('flip'),
    peak: uniform('peak'),
  };
}

function context() {
  if (shared !== undefined) return shared;
  try {
    shared = createGpu();
  } catch {
    shared = null;
  }
  return shared;
}

function cropOf(source: EdgeSource, image: HTMLImageElement) {
  crop ??= document.createElement('canvas');
  const ctx = crop.getContext('2d');
  if (!ctx) throw new Error('2d');
  if (crop.width !== source.width) crop.width = source.width;
  if (crop.height !== source.cropHeight) crop.height = source.cropHeight;
  ctx.clearRect(0, 0, crop.width, crop.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, source.draw.x, source.draw.y, source.draw.width, source.draw.height);
  return crop;
}

function opaque(pixels: HTMLCanvasElement, { x0, y0, x1, y1 }: PixelRect) {
  const left = Math.ceil(x0);
  const top = Math.ceil(y0);
  const width = Math.floor(x1) - left;
  const height = Math.floor(y1) - top;
  if (width <= 0 || height <= 0) return true;
  const data = pixels.getContext('2d')!.getImageData(left, top, width, height).data;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return false;
  return true;
}

export function prepare(job: EdgeJob, previous?: EdgeHandle): EdgeHandle | null {
  const current = context();
  if (!current) return null;
  const scale = Math.min(MAX_SCALE, Math.max(EDGE_SCALE, window.devicePixelRatio || 1));
  if (previous?.gpu === current && previous.key === job.key && previous.scale === scale) return previous;
  const { image } = job;
  const source = edgeSource(job, image.naturalWidth, image.naturalHeight, scale);
  if (!source || Math.max(source.width, source.cropHeight) > current.limit) return null;
  const { gl } = current;
  const texture = gl.createTexture();
  try {
    const pixels = cropOf(source, image);
    if (!opaque(pixels, source.valid)) throw new Error('alpha');
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.generateMipmap(gl.TEXTURE_2D);
    if (gl.getError() !== gl.NO_ERROR) throw new Error('texture');
  } catch {
    gl.deleteTexture(texture);
    return null;
  }
  if (previous) release(previous);
  return {
    key: job.key,
    gpu: current,
    texture,
    width: source.width,
    height: source.height,
    cropHeight: source.cropHeight,
    valid: source.valid,
    flip: job.atTop ? 1 : 0,
    scale,
    drawn: NaN,
  };
}

export function draw(handle: EdgeHandle, strength: number, target: HTMLCanvasElement) {
  if (handle.gpu !== shared || handle.drawn === strength) return;
  const ctx = target.getContext('2d');
  if (!ctx) return;
  const { gl, canvas, cropSize, valid, band, flip, peak } = handle.gpu;
  const { width, height } = handle;
  if (target.width !== width) target.width = width;
  if (target.height !== height) target.height = height;
  ctx.clearRect(0, 0, width, height);
  handle.drawn = strength;
  const sigma = edgeSigma(1, strength) * handle.scale;
  if (sigma <= 0) return;
  if (canvas.width < width) canvas.width = width;
  if (canvas.height < height) canvas.height = height;
  gl.viewport(0, 0, width, height);
  gl.bindTexture(gl.TEXTURE_2D, handle.texture);
  gl.uniform2f(cropSize, width, handle.cropHeight);
  gl.uniform4f(valid, handle.valid.x0, handle.valid.y0, handle.valid.x1, handle.valid.y1);
  gl.uniform1f(band, height);
  gl.uniform1f(flip, handle.flip);
  gl.uniform1f(peak, sigma);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  ctx.drawImage(canvas, 0, canvas.height - height, width, height, 0, 0, width, height);
}

export function release(handle: EdgeHandle) {
  handle.gpu.gl.deleteTexture(handle.texture);
}
