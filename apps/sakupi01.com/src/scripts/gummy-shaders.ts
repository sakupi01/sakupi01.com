/** GLSL for the gummy renderer. Shapes live in "units" (y up, about ±1). */

export const VERTEX_SOURCE = /* glsl */ `#version 300 es
precision highp float;
uniform vec2 uView;
uniform vec2 uCenter;
uniform float uQuadPx;
out vec2 vCorner;
void main() {
  vec2 c = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  vCorner = c;
  vec2 px = uCenter + vec2(c.x, -c.y) * uQuadPx;
  gl_Position = vec4((px / uView * 2.0 - 1.0) * vec2(1.0, -1.0), 0.0, 1.0);
}
`;

export const FRAGMENT_SOURCE = /* glsl */ `#version 300 es
precision highp float;
in vec2 vCorner;
out vec4 outColor;

uniform float uQuadUnits;
uniform float uPxUnit;      // size of one device pixel in units
uniform vec2 uSquash;
uniform float uRot;         // radians, CSS clockwise
uniform int uShape;
uniform vec3 uBase;         // linear rgb
uniform vec3 uLightDir;     // y up, towards the light
uniform vec3 uLightCol;
uniform vec3 uAmbient;
uniform vec3 uSpecCol;
uniform float uStrength;
uniform float uShadowAlpha;

const float FLOOR = -0.27;
const float ZSTRETCH = 1.4;

vec2 rot(vec2 v, float a) {
  float c = cos(a), s = sin(a);
  return vec2(c * v.x - s * v.y, s * v.x + c * v.y);
}
float smin(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}
float smax(float a, float b, float k) { return -smin(-a, -b, k); }
float dot2(vec3 v) { return dot(v, v); }
float sdEllipsoid(vec3 p, vec3 r) {
  float k0 = length(p / r);
  float k1 = length(p / (r * r));
  return k0 * (k0 - 1.0) / max(k1, 1e-4);
}
float sdCapsule(vec3 p, vec3 a, vec3 b, float r) {
  vec3 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) - r;
}
float sdRoundCone(vec3 p, vec3 a, vec3 b, float r1, float r2) {
  vec3 ba = b - a;
  float l2 = dot(ba, ba);
  float rr = r1 - r2;
  float a2 = l2 - rr * rr;
  float il2 = 1.0 / l2;
  vec3 pa = p - a;
  float y = dot(pa, ba);
  float z = y - l2;
  float x2 = dot2(pa * l2 - ba * y);
  float y2 = y * y * l2;
  float z2 = z * z * l2;
  float k = sign(rr) * rr * rr * x2;
  if (sign(z) * a2 * z2 > k) return sqrt(x2 + z2) * il2 - r2;
  if (sign(y) * a2 * y2 < k) return sqrt(x2 + y2) * il2 - r1;
  return (sqrt(x2 * a2 * il2) + y * rr) * il2 - r1;
}

float shapeBow(vec3 p) {
  vec3 q = vec3(abs(p.x), p.y, p.z);
  float lobe = sdRoundCone(q, vec3(0.1, 0.08, 0.0), vec3(0.68, 0.2, 0.0), 0.18, 0.44);
  float tail = sdRoundCone(q, vec3(0.1, -0.1, 0.0), vec3(0.42, -0.74, 0.0), 0.22, 0.25);
  float knot = sdEllipsoid(p - vec3(0.0, 0.04, 0.05), vec3(0.3, 0.34, 0.4));
  float d = smin(lobe, tail, 0.2);
  d = smin(d, knot, 0.15);
  return d;
}
float shapeFlower(vec3 p) {
  float d = 1e3;
  for (int i = 0; i < 5; i++) {
    float a = 1.5708 + float(i) * 1.25664;
    vec3 c = vec3(cos(a), sin(a), 0.0) * 0.56;
    d = smin(d, sdEllipsoid(p - c, vec3(0.44, 0.44, 0.42)), 0.14);
  }
  d = smin(d, length(p - vec3(0.0, 0.0, 0.08)) - 0.34, 0.2);
  return smax(d, -(length(p - vec3(0.0, 0.0, 0.66)) - 0.24), 0.12);
}
float shapeHeart(vec3 p) {
  vec3 q = vec3(abs(p.x), p.y, p.z);
  float lobe = sdEllipsoid(q - vec3(0.36, 0.2, 0.0), vec3(0.46, 0.46, 0.4));
  float body = sdRoundCone(q, vec3(0.0, 0.0, 0.0), vec3(0.0, -0.8, 0.0), 0.62, 0.08);
  float d = smin(lobe, body, 0.18);
  return smax(d, -sdEllipsoid(vec3(q.x, q.y - 0.72, p.z), vec3(0.1, 0.34, 0.6)), 0.14);
}
float shapeStar(vec3 p) {
  float d = length(p - vec3(0.0, -0.04, 0.0)) - 0.5;
  for (int i = 0; i < 5; i++) {
    float a = 1.5708 + float(i) * 1.25664;
    vec3 tip = vec3(cos(a), sin(a) - 0.04, 0.0) * vec3(0.92, 0.92, 1.0);
    d = smin(d, sdRoundCone(p, vec3(0.0, -0.04, 0.0), tip, 0.42, 0.2), 0.2);
  }
  return d;
}
float shapeDrop(vec3 p) {
  float ball = length(p - vec3(0.0, -0.22, 0.0)) - 0.62;
  float tip = sdRoundCone(p, vec3(0.0, -0.22, 0.0), vec3(0.0, 0.86, 0.0), 0.5, 0.06);
  return smin(ball, tip, 0.2);
}

float map(vec3 p) {
  vec3 s = vec3(p.xy, p.z * ZSTRETCH);
  float d;
  if (uShape == 0) d = shapeBow(s);
  else if (uShape == 1) d = shapeFlower(s);
  else if (uShape == 2) d = shapeHeart(s);
  else if (uShape == 3) d = shapeStar(s);
  else d = shapeDrop(s);
  return d * 0.7;
}

vec3 normalAt(vec3 p) {
  vec2 e = vec2(0.012, 0.0);
  return normalize(vec3(
    map(p + e.xyy) - map(p - e.xyy),
    map(p + e.yxy) - map(p - e.yxy),
    map(p + e.yyx) - map(p - e.yyx)));
}

void main() {
  vec2 q = vCorner * uQuadUnits / uSquash;
  vec2 ql = rot(q, uRot);
  vec3 lightL = normalize(vec3(rot(uLightDir.xy, uRot), uLightDir.z));

  // Primary ray, looking straight down at the desk.
  vec3 ro = vec3(ql, 0.8);
  float t = 0.0;
  float dmin = 1e3;
  float tmin = 0.0;
  bool hit = false;
  if (length(q) < 1.5) {
    for (int i = 0; i < 48; i++) {
      float d = map(ro + vec3(0.0, 0.0, -t));
      if (d < dmin) { dmin = d; tmin = t; }
      if (d < 0.002) { hit = true; break; }
      t += d;
      if (t > 1.4) break;
    }
  }
  float cover = hit ? 1.0 : 1.0 - smoothstep(0.0, uPxUnit * 1.2, dmin);

  vec4 obj = vec4(0.0);
  if (cover > 0.0) {
    vec3 p = ro + vec3(0.0, 0.0, -tmin);
    vec3 nl = normalAt(p);
    vec3 n = vec3(rot(nl.xy, -uRot), nl.z);
    vec3 L = uLightDir;
    vec3 V = vec3(0.0, 0.0, 1.0);

    // Distance travelled inside the jelly, straight down from the hit.
    float thick = 0.0;
    float it = 0.03;
    for (int i = 0; i < 7; i++) {
      float d = -map(p + vec3(0.0, 0.0, -it));
      if (d < 0.003) break;
      it += d;
    }
    thick = clamp(it, 0.0, 1.0);

    vec3 shallow = mix(uBase, vec3(1.0), 0.1) * 1.1;
    vec3 deep = pow(uBase, vec3(1.0 + thick * 1.6)) * 0.95;
    vec3 body = mix(shallow, deep, smoothstep(0.05, 0.45, thick));

    float diff = pow(clamp(dot(n, L) * 0.5 + 0.5, 0.0, 1.0), 1.6);
    vec3 lit = uAmbient + uLightCol * diff * 1.25;
    // light passing through the thin parts
    float back = pow(clamp(dot(n, -L) * 0.5 + 0.5, 0.0, 1.0), 2.0);
    vec3 glow = mix(uBase, vec3(1.0, 0.9, 0.8), 0.25) * uLightCol * back * (1.0 - smoothstep(0.1, 0.65, thick)) * 0.9;

    vec3 col = body * lit + glow;

    float fres = pow(1.0 - clamp(dot(n, V), 0.0, 1.0), 3.0);
    col += fres * mix(uBase, vec3(1.0), 0.55) * (0.35 + 0.65 * uStrength) * 0.9;

    vec3 H = normalize(L + V);
    float spec = pow(max(dot(n, H), 0.0), 70.0) * 1.5;
    vec3 L2 = normalize(vec3(-L.x * 0.8 - 0.1, -L.y * 0.8 + 0.25, 0.9));
    spec += pow(max(dot(n, normalize(L2 + V)), 0.0), 40.0) * 0.18;
    spec *= 0.4 + 0.6 * uStrength;

    float alpha = mix(0.8, 0.97, smoothstep(0.05, 0.5, thick));
    alpha = clamp(alpha + fres * 0.1, 0.0, 1.0);
    col = pow(max(col, 0.0), vec3(1.0 / 2.2));
    vec3 specRgb = uSpecCol * spec;
    obj = vec4(col * alpha + specRgb, clamp(alpha + spec * 0.6, 0.0, 1.0));
    obj *= cover;
  }

  // Soft shadow on the desk, marched from the desk towards the light.
  vec3 fp = vec3(ql, FLOOR);
  vec3 ld = lightL;
  float res = 1.0;
  float st = 0.04;
  for (int i = 0; i < 20; i++) {
    float d = map(fp + ld * st);
    res = min(res, 5.0 * d / st);
    st += clamp(d, 0.04, 0.22);
    if (res < 0.02 || st > 3.0) break;
  }
  res = clamp(res, 0.0, 1.0);
  float near = map(fp);
  float ao = 1.0 - smoothstep(0.0, 0.5, near);
  float sh = clamp((1.0 - res) * 0.85 + ao * 0.3, 0.0, 1.0);
  float edgeFade = 1.0 - smoothstep(0.7, 1.0, max(abs(vCorner.x), abs(vCorner.y)));
  float sa = sh * uShadowAlpha * edgeFade;
  vec3 shCol = mix(vec3(0.03, 0.02, 0.05), uBase * 0.25, 0.5);
  vec4 shadow = vec4(shCol * sa, sa);

  outColor = obj + shadow * (1.0 - obj.a);
}
`;
