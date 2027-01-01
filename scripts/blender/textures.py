"""Procedural, tileable PBR texture sets for the world and the player (public/textures/pbr/).

Every set is layered in numpy from procedural fields into albedo, height, roughness, AO and metalness:
  - fine isotropic fBm (24+ features per tile) is Blender's 4D Perlin noise, baked with Cycles as emission to
    float images. The bake maps the tile's UV square onto a flat (Clifford) torus in 4D,
    (r cos 2pi u, r sin 2pi u, r cos 2pi v, r sin 2pi v), so each field is exactly periodic with no seam blending;
  - coarse or stretched fBm (grain, strands, furrows, strata warps) is synthesised as a periodic fBm spectrum in
    numpy, because on a torus that tight Blender's noise correlates across the circle and the pattern mirrors;
  - cells (stones, pebbles, grains, joints, pores, leather pebbling) are an exact periodic Voronoi in numpy
    (F1, cell ids and true distance to the cell edge), for the same reason.
Regular patterns (planks, tiles, weaves, knit) use an integer number of repeats per tile, blurs and AO are
periodic FFT filters and normals use wrapped finite differences, so every map wraps. Only `leaves` (an alpha
atlas of four twig clusters, 2 x 2) is not tileable.

Outputs, per set S (see manifest.json for the world scale each tile covers and whether it may be tinted):
  public/textures/pbr/S/1k/{albedo,normal,orm}.webp   1024 x 1024
  public/textures/pbr/S/512/{albedo,normal,orm}.webp  512 x 512, downscaled from the 1k maps (Lanczos;
                                                      normals renormalised), not re-baked
  albedo: sRGB (leaves: RGBA, colour bled under transparent texels)
  normal: tangent space, OpenGL convention (+Y up, green = surface facing image top), three.js default
  orm:    R = ambient occlusion, G = roughness, B = metalness (linear)
Orientation notes: roof courses run along U and step down toward the image bottom (eaves at -V); wood planks and
brushed metal run along U; bark furrows, hair strands and denim warp run along V.

Regenerate (Blender 4.5 LTS as the `bpy` module on Python 3.11, plus a system python3 with Pillow for WebP):
  /opt/bpyenv/bin/python scripts/blender/textures.py                 # all sets
  /opt/bpyenv/bin/python scripts/blender/textures.py --sets cliff,rock --sheet /tmp/sheet.png
The bpy run bakes fields (cached in /tmp/pbr-fields, keyed by their parameters), composes the maps and then
calls `python3 scripts/blender/textures.py --encode ...` to write WebP, the 512 maps, manifest.json and the
optional contact sheet. Everything is seeded, so a rerun gives the same pixels.
"""

import hashlib
import json
import math
import os
import subprocess
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", ".."))
OUT = os.path.join(REPO, "public", "textures", "pbr")
CACHE = "/tmp/pbr-fields"
WORK = "/tmp/pbr-maps"
N = 1024

# world metres one tile covers, whether the renderer may tint the albedo with a vertex colour, alpha
SETS = {
    "cliff": (3.0, False, False),
    "rock": (1.2, False, False),
    "grass": (2.0, False, False),
    "dirt": (1.5, False, False),
    "paving": (1.6, False, False),
    "bark": (0.8, False, False),
    "wood": (1.0, False, False),
    "plaster": (1.5, True, False),
    "roof": (1.2, True, False),
    "metal": (0.6, False, False),
    "canvas": (0.25, True, False),
    "cotton": (0.2, True, False),
    "denim": (0.25, False, False),
    "leather": (0.2, False, False),
    "skin": (0.12, True, False),
    "hair": (0.1, True, False),
    "leaves": (0.6, False, True),
}

# WebP quality per map (the fine, regular fabric and grass maps are dearest, so they run a little lower)
QUALITY = {
    "default": {"albedo": 78, "normal": 74, "orm": 64},
    "cliff": {"normal": 72},
    "grass": {"albedo": 72, "normal": 66, "orm": 48},
    "canvas": {"albedo": 76, "normal": 68, "orm": 60},
    "cotton": {"albedo": 74, "normal": 64, "orm": 60},
    "denim": {"albedo": 68, "normal": 66, "orm": 60},
    "metal": {"albedo": 70, "normal": 70, "orm": 52},
    "leather": {"albedo": 76, "normal": 64, "orm": 56},
    "hair": {"albedo": 74, "normal": 70, "orm": 60},
}

# ---------------------------------------------------------------------------------------------------------------
# Blender: bake periodic procedural fields
# ---------------------------------------------------------------------------------------------------------------


class Baker:
    def __init__(self):
        import bpy

        self.bpy = bpy
        bpy.ops.wm.read_factory_settings(use_empty=True)
        sc = bpy.context.scene
        sc.render.engine = "CYCLES"
        sc.cycles.device = "CPU"
        sc.cycles.samples = 4
        sc.cycles.use_denoising = False
        bpy.ops.mesh.primitive_plane_add(size=1)
        self.ob = bpy.context.active_object
        self.mat = bpy.data.materials.new("bake")
        self.mat.use_nodes = True
        self.ob.data.materials.append(self.mat)
        self.img = bpy.data.images.new("bake", N, N, float_buffer=True)
        os.makedirs(CACHE, exist_ok=True)
        self.count = 0

    def _coords(self, nt, an, seed):
        """UV -> flat 4D torus. Returns (vector socket, w socket)."""
        L = nt.links
        tc = nt.nodes.new("ShaderNodeTexCoord")
        sep = nt.nodes.new("ShaderNodeSeparateXYZ")
        L.new(tc.outputs["UV"], sep.inputs[0])
        rng = np.random.default_rng(seed + 7919)
        off = rng.uniform(-300, 300, 4)

        def m(op, a, b=None, val=None):
            n = nt.nodes.new("ShaderNodeMath")
            n.operation = op
            if isinstance(a, float):
                n.inputs[0].default_value = a
            else:
                L.new(a, n.inputs[0])
            if b is not None:
                if isinstance(b, float):
                    n.inputs[1].default_value = b
                else:
                    L.new(b, n.inputs[1])
            return n.outputs[0]

        r = [an[0] / (2 * math.pi), an[1] / (2 * math.pi)]
        au = m("MULTIPLY", sep.outputs[0], 2 * math.pi)
        av = m("MULTIPLY", sep.outputs[1], 2 * math.pi)
        x = m("ADD", m("MULTIPLY", m("COSINE", au), r[0]), float(off[0]))
        y = m("ADD", m("MULTIPLY", m("SINE", au), r[0]), float(off[1]))
        z = m("ADD", m("MULTIPLY", m("COSINE", av), r[1]), float(off[2]))
        w = m("ADD", m("MULTIPLY", m("SINE", av), r[1]), float(off[3]))
        cmb = nt.nodes.new("ShaderNodeCombineXYZ")
        L.new(x, cmb.inputs[0])
        L.new(y, cmb.inputs[1])
        L.new(z, cmb.inputs[2])
        return cmb.outputs[0], w

    def field(self, kind, **p):
        key = json.dumps([kind, sorted(p.items())], sort_keys=True)
        h = hashlib.sha1(key.encode()).hexdigest()[:16]
        path = os.path.join(CACHE, h + ".npy")
        if os.path.exists(path):
            return np.load(path)
        bpy = self.bpy
        nt = self.mat.node_tree
        nt.nodes.clear()
        L = nt.links
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        em = nt.nodes.new("ShaderNodeEmission")
        L.new(em.outputs[0], out.inputs["Surface"])
        vec, w = self._coords(nt, p.get("an", (1, 1)), p.get("seed", 0))
        if kind == "noise":
            t = nt.nodes.new("ShaderNodeTexNoise")
            t.noise_dimensions = "4D"
            t.noise_type = p.get("type", "FBM")
            t.normalize = True
            L.new(vec, t.inputs["Vector"])
            L.new(w, t.inputs["W"])
            t.inputs["Scale"].default_value = p["scale"]
            t.inputs["Detail"].default_value = p.get("detail", 4.0)
            t.inputs["Roughness"].default_value = p.get("rough", 0.55)
            t.inputs["Lacunarity"].default_value = p.get("lac", 2.0)
            t.inputs["Distortion"].default_value = p.get("dist", 0.0)
            if p.get("type", "FBM") != "FBM":
                t.inputs["Offset"].default_value = p.get("offset", 1.0)
                t.inputs["Gain"].default_value = p.get("gain", 1.0)
            L.new(t.outputs["Color"], em.inputs["Color"])
        else:
            t = nt.nodes.new("ShaderNodeTexVoronoi")
            t.voronoi_dimensions = "4D"
            t.feature = p.get("feature", "F1")
            L.new(vec, t.inputs["Vector"])
            L.new(w, t.inputs["W"])
            t.inputs["Scale"].default_value = p["scale"]
            t.inputs["Randomness"].default_value = p.get("rand", 1.0)
            t.inputs["Detail"].default_value = p.get("detail", 0.0)
            if t.feature == "DISTANCE_TO_EDGE":
                L.new(t.outputs["Distance"], em.inputs["Color"])
            else:
                sc = nt.nodes.new("ShaderNodeSeparateColor")
                L.new(t.outputs["Color"], sc.inputs[0])
                cc = nt.nodes.new("ShaderNodeCombineColor")
                L.new(t.outputs["Distance"], cc.inputs[0])
                L.new(sc.outputs[0], cc.inputs[1])
                L.new(sc.outputs[1], cc.inputs[2])
                L.new(cc.outputs[0], em.inputs["Color"])
        tn = nt.nodes.new("ShaderNodeTexImage")
        tn.image = self.img
        nt.nodes.active = tn
        bpy.ops.object.bake(type="EMIT", margin=0)
        a = np.empty(N * N * 4, np.float32)
        self.img.pixels.foreach_get(a)
        a = np.flipud(a.reshape(N, N, 4)[..., :3]).copy()
        np.save(path, a)
        self.count += 1
        return a


B = None


def noise(scale, detail=4.0, rough=0.55, an=(1, 1), seed=0, **kw):
    """3 decorrelated periodic fBm channels (HxWx3), each normalised to ~[0,1]. `scale` features per tile,
    stretched by an=(ax, ay) (features along U = scale*ax, along V = scale*ay).

    Isotropic fields of 24+ features per tile are Blender's 4D Perlin noise baked on the flat torus. Coarser or
    stretched fields would sit on a torus too tight for the noise (opposite sides of the circle correlate and
    the pattern mirrors), so those are synthesised in numpy as periodic fBm spectra with the same parameters."""
    if an[0] == an[1] and scale * an[0] >= 24:
        a = B.field("noise", scale=float(scale * an[0]), detail=float(detail), rough=float(rough),
                    an=[1.0, 1.0], seed=seed, **kw)
    else:
        a = fft_noise(scale, detail, rough, an, seed, kw.get("type", "FBM"))
    return np.stack([nrm(a[..., i]) for i in range(3)], -1)


def fft_noise(scale, detail, rough, an, seed, ntype="FBM"):
    key = os.path.join(CACHE, "fft_" + hashlib.sha1(json.dumps([scale, detail, rough, list(an), seed, ntype]).encode()
                                                    ).hexdigest()[:16] + ".npy")
    if os.path.exists(key):
        return np.load(key)
    rng = np.random.default_rng(seed + 104729)
    f = np.fft.fftfreq(N) * N
    fx, fy = np.meshgrid(f, f)
    fr = np.sqrt((fx / an[0]) ** 2 + (fy / an[1]) ** 2) / (0.6 * scale) + 1e-9  # ~ Perlin's feature size
    beta = math.log2(max(rough, 1e-3)) - 1.0
    amp = fr ** beta * (1 - np.exp(-fr ** 4)) * np.exp(-(fr / 2 ** detail) ** 2)
    amp[0, 0] = 0
    out = []
    for c in range(3):
        w = rng.standard_normal((N, N))
        a = np.real(np.fft.ifft2(np.fft.fft2(w) * amp))
        a = (a - a.mean()) / (a.std() + 1e-9)
        if ntype == "RIDGED_MULTIFRACTAL":
            a = 1 - np.abs(a)
        out.append(a.astype(np.float32))
    a = np.stack(out, -1)
    np.save(key, a)
    return a


_VOR = {}


def _voronoi(gx, gy, seed, rand):
    """Exact periodic Voronoi on a jittered gx x gy grid (cells in UV are 1/gx by 1/gy; distances in cell units).
    Returns F1, edge distance, cell randoms (3)."""
    k = (gx, gy, seed, rand)
    if k in _VOR:
        return _VOR[k]
    path = os.path.join(CACHE, "vor_%d_%d_%d_%g.npz" % k)
    if os.path.exists(path):
        z = np.load(path)
        _VOR[k] = (z["f1"], z["e"], z["r"])
        return _VOR[k]
    rng = np.random.default_rng(seed + 15485863)
    jit = rng.random((gy, gx, 2)).astype(np.float32)
    jit = 0.5 + (jit - 0.5) * rand
    cr = rng.random((gy, gx, 3)).astype(np.float32)
    cu = (U * gx).astype(np.float32)
    cv = (Y * gy).astype(np.float32)
    ci = np.floor(cu).astype(np.int64)
    cj = np.floor(cv).astype(np.int64)
    best = np.full((N, N), 1e9, np.float32)
    bx = np.zeros((N, N), np.float32)
    by = np.zeros((N, N), np.float32)
    bi = np.zeros((N, N), np.int64)
    bj = np.zeros((N, N), np.int64)
    offs = [(a, b) for a in range(-2, 3) for b in range(-2, 3)]
    for ox, oy in offs:
        ii = ci + ox
        jj = cj + oy
        im = ii % gx
        jm = jj % gy
        px = ii + jit[jm, im, 0]
        py = jj + jit[jm, im, 1]
        d = (px - cu) ** 2 + (py - cv) ** 2
        m = d < best
        best = np.where(m, d, best)
        bx = np.where(m, px, bx)
        by = np.where(m, py, by)
        bi = np.where(m, im, bi)
        bj = np.where(m, jm, bj)
    e = np.full((N, N), 1e9, np.float32)
    for ox, oy in offs:
        ii = ci + ox
        jj = cj + oy
        im = ii % gx
        jm = jj % gy
        px = ii + jit[jm, im, 0]
        py = jj + jit[jm, im, 1]
        dx = px - bx
        dy = py - by
        ln = np.sqrt(dx * dx + dy * dy)
        same = ln < 1e-5
        ln = np.maximum(ln, 1e-5)
        mx = (px + bx) * 0.5 - cu
        my = (py + by) * 0.5 - cv
        dd = (mx * dx + my * dy) / ln
        e = np.where(same, e, np.minimum(e, dd))
    f1 = np.sqrt(best)
    r = cr[bj, bi]
    np.savez(path, f1=f1, e=e, r=r)
    _VOR[k] = (f1, e, r)
    return _VOR[k]


def _g(scale, an):
    return max(1, int(round(scale * an[0]))), max(1, int(round(scale * an[1])))


def vor(scale, an=(1, 1), seed=0, rand=1.0, **kw):
    """Periodic Voronoi F1: (distance, cell random r, cell random g), distances in cell units."""
    f1, e, r = _voronoi(*_g(scale, an), seed, rand)
    return np.stack([f1, r[..., 0], r[..., 1]], -1)


def vor_id(scale, an=(1, 1), seed=0, rand=1.0):
    return _voronoi(*_g(scale, an), seed, rand)[2]


def edge(scale, an=(1, 1), seed=0, rand=1.0, **kw):
    """Distance to the nearest Voronoi cell edge (0 on the edge), same cells as vor() with the same arguments."""
    return _voronoi(*_g(scale, an), seed, rand)[1]


# ---------------------------------------------------------------------------------------------------------------
# numpy helpers (all periodic)
# ---------------------------------------------------------------------------------------------------------------

_X = (np.arange(N) + 0.5) / N
U, Y = np.meshgrid(_X, _X)  # U right, Y down (image rows)
PX, PY = np.meshgrid(np.arange(N, dtype=np.float32), np.arange(N, dtype=np.float32))


def nrm(a, lo=0.5, hi=99.5):
    a0, a1 = np.percentile(a, [lo, hi])
    return np.clip((a - a0) / max(a1 - a0, 1e-6), 0, 1).astype(np.float32)


def ss(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def lerp(a, b, t):
    t = np.asarray(t)
    if np.ndim(a) == 1 or np.ndim(b) == 1 or (t.ndim == 2 and (np.ndim(a) == 3 or np.ndim(b) == 3)):
        if t.ndim == 2:
            t = t[..., None]
    return a + (b - a) * t


def col(c):
    return np.array(c, np.float32)


def ramp(x, stops):
    ps = [s[0] for s in stops]
    out = np.stack([np.interp(x, ps, [s[1][i] for s in stops]) for i in range(3)], -1)
    return out.astype(np.float32)


def _gauss(n, s):
    f = np.fft.fftfreq(n)
    return np.exp(-2 * (np.pi * s) ** 2 * (f[:, None] ** 2 + f[None, :] ** 2))


def blur(a, s):
    if s <= 0:
        return a
    g = _gauss(a.shape[0], s)
    if a.ndim == 3:
        g = g[..., None]
    return np.real(np.fft.ifft2(np.fft.fft2(a, axes=(0, 1)) * g, axes=(0, 1))).astype(np.float32)


def blur_aniso(a, sx, sy):
    f = np.fft.fftfreq(a.shape[0])
    g = np.exp(-2 * np.pi ** 2 * ((sy * f[:, None]) ** 2 + (sx * f[None, :]) ** 2))
    return np.real(np.fft.ifft2(np.fft.fft2(a) * g)).astype(np.float32)


def sample(a, X, Yp):
    """bilinear, wrapped; X, Yp in pixels"""
    n0, n1 = a.shape[:2]
    x0 = np.floor(X).astype(np.int64)
    y0 = np.floor(Yp).astype(np.int64)
    fx = (X - x0).astype(np.float32)
    fy = (Yp - y0).astype(np.float32)
    x0 %= n1
    y0 %= n0
    x1 = (x0 + 1) % n1
    y1 = (y0 + 1) % n0
    if a.ndim == 3:
        fx = fx[..., None]
        fy = fy[..., None]
    return (a[y0, x0] * (1 - fx) * (1 - fy) + a[y0, x1] * fx * (1 - fy) + a[y1, x0] * (1 - fx) * fy
            + a[y1, x1] * fx * fy)


def warp(a, dx, dy):
    return sample(a, PX + dx, PY + dy)


def normal_from_height(h, strength):
    gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * 0.5
    gyu = (np.roll(h, 1, 0) - np.roll(h, -1, 0)) * 0.5  # toward image top = +Y
    nx = -gx * strength
    ny = -gyu * strength
    nz = np.ones_like(h)
    ln = np.sqrt(nx * nx + ny * ny + nz * nz)
    return np.stack([nx / ln, ny / ln, nz / ln], -1)


def cavity(h, radii, k):
    """AO-like term from height: how far below its surroundings each texel sits."""
    ao = np.zeros_like(h)
    for r, w in radii:
        ao += w * np.clip(blur(h, r) - h, 0, None)
    return np.clip(1 - k * ao, 0, 1)


def hashes(seed, n):
    return np.random.default_rng(seed).random(n).astype(np.float32)


def grain(seed, amp=0.03):
    """per-texel film-grain like variation, periodic by construction"""
    return (np.random.default_rng(seed).standard_normal((N, N)).astype(np.float32)) * amp


def wrapdist(px, py, cx, cy):
    dx = (px - cx + 0.5) % 1.0 - 0.5
    dy = (py - cy + 0.5) % 1.0 - 0.5
    return dx, dy


# ---------------------------------------------------------------------------------------------------------------
# material recipes -> dict(albedo, height, nstr, rough, metal, ao[, alpha][, normal])
# ---------------------------------------------------------------------------------------------------------------


def m_cliff():
    K = 9  # strata per tile
    big = noise(2, 4, 0.5, seed=11)
    mid = noise(6, 6, 0.55, seed=12)
    fine = noise(48, 4, 0.6, seed=13)
    mf = noise(16, 5, 0.6, seed=14)
    # strata coordinate: monotone, periodic in v (K bands), gently undulating along u
    sy = (Y * K + 0.35 * np.sin(2 * np.pi * Y * 2 + 1.3) + 0.25 * np.sin(2 * np.pi * Y * 3 + 0.2)
          + (big[..., 0] - 0.5) * 1.8 + (mid[..., 0] - 0.5) * 0.3)
    band = np.floor(sy).astype(np.int64) % K
    t = sy - np.floor(sy)
    hb = hashes(21, K * 4).reshape(K, 4)
    hard = 0.3 + 0.7 * hb[band, 0]
    tone = hb[band, 1]
    # ledge profile: hard bands stand out with a rounded lip; soft bands are recessed and crumbly
    lipw = 0.12 + 0.25 * (1 - hard)
    prof = ss(0.0, lipw, t + (mf[..., 0] - 0.5) * 0.12) * (1 - 0.6 * ss(0.6, 1.0, t) * (1 - hard))
    # thin laminations that follow the bedding (a field stretched along U, read at the strata coordinate)
    lamf = noise(3, 4, 0.6, an=(1, 30), seed=15)
    lam = sample(lamf, PX, (sy / K) * N)[..., 0]
    # vertical joints: tall periodic Voronoi cells, jagged, stopping at some bedding planes
    e = edge(1, an=(7, 2), seed=31, rand=1.0)
    je = warp(e, (mf[..., 1] - 0.5) * 14 + (fine[..., 0] - 0.5) * 4, (mf[..., 2] - 0.5) * 10)
    joint = 1 - ss(0.0, 0.018, je)
    jb = hb[band, 2] > 0.35
    cracks = joint * jb * ss(0.35, 0.55, noise(8, 3, 0.5, seed=32)[..., 0] + 0.2)
    # fine weathering fractures on the faces
    e2 = edge(18, seed=33, rand=1.0)
    fine_cr = (1 - ss(0.0, 0.03, warp(e2, (fine[..., 0] - 0.5) * 5, (fine[..., 1] - 0.5) * 5))) * ss(
        0.55, 0.75, mid[..., 2])
    # spalled (flaked-off) patches
    spall = ss(0.62, 0.66, mf[..., 2] * 0.6 + mid[..., 1] * 0.4)
    height = (0.42 * hard * prof + 0.16 * prof + 0.025 * lam + 0.2 * big[..., 1] + 0.1 * mid[..., 1]
              + 0.06 * mf[..., 0] + 0.05 * fine[..., 0] - 0.3 * cracks - 0.06 * fine_cr - 0.05 * spall)
    height = blur(height, 0.6)
    # colours: grey-buff sandstone and darker siltstone beds
    base = ramp(tone * 0.75 + 0.25 * mid[..., 2], [
        (0.0, (0.30, 0.28, 0.26)), (0.3, (0.44, 0.41, 0.37)), (0.55, (0.58, 0.52, 0.44)),
        (0.8, (0.50, 0.45, 0.39)), (1.0, (0.66, 0.60, 0.51))])
    base *= (0.95 + 0.08 * (lam - 0.5))[..., None]
    base *= (0.86 + 0.28 * fine[..., 1] * 0.5 + 0.14 * mf[..., 1])[..., None]
    base = lerp(base, base * col((1.05, 1.03, 1.0)), spall * 0.5)
    # iron staining and damp streaks hanging down the face
    streak = noise(5, 5, 0.6, an=(2, 0.35), seed=41)
    stain = ss(0.6, 0.85, streak[..., 0]) * ss(0.3, 0.7, big[..., 2])
    base = lerp(base, base * col((1.08, 0.84, 0.64)), stain * 0.7)
    wet = ss(0.65, 0.92, streak[..., 1])
    base = lerp(base, base * 0.75, wet * 0.5)
    # lichen: crusty patches, mostly on ledge tops
    lv = vor(110, seed=51)
    lich = noise(10, 6, 0.65, seed=52)
    top = 1 - ss(0.04, 0.3, t)
    lm = ss(0.68, 0.76, lich[..., 0] + 0.2 * top + 0.08 * big[..., 0] - 0.1)
    lfine = noise(90, 4, 0.7, seed=53)
    crust = ss(0.35, 0.65, lfine[..., 0] * 0.7 + (1 - lv[..., 0]) * 0.3)
    lmask = np.clip(lm * (0.45 + 0.55 * crust), 0, 1)
    lc = ramp(lv[..., 1] * 0.6 + lich[..., 1] * 0.4, [
        (0.0, (0.56, 0.60, 0.48)), (0.45, (0.66, 0.67, 0.55)), (0.75, (0.72, 0.64, 0.40)),
        (1.0, (0.78, 0.74, 0.62))])
    base = lerp(base, lc, lmask * 0.8)
    darkspot = ss(0.72, 0.85, lich[..., 2]) * ss(0.35, 0.15, lv[..., 0]) * (1 - lmask)
    base = lerp(base, base * 0.5, darkspot * 0.6)
    height = height + 0.02 * lmask * crust
    cav = cavity(height, [(2, 0.5), (8, 0.35), (24, 0.15)], 2.6)
    base *= (0.6 + 0.4 * cav)[..., None]
    base *= (1 - 0.55 * cracks)[..., None]
    rough = 0.9 + 0.06 * fine[..., 2] - 0.15 * wet - 0.05 * lmask
    return dict(albedo=base, height=height, nstr=26, rough=rough, metal=0, ao=cav * (1 - 0.4 * cracks), nblur=0.8)


def m_rock():
    big = noise(2, 4, 0.5, seed=101)
    mid = noise(7, 6, 0.55, seed=102)
    fine = noise(64, 4, 0.6, seed=103)
    mf = noise(18, 5, 0.6, seed=108)
    # rounded lumps: smooth Voronoi domes separated by weathered seams
    v = vor(4, seed=104, rand=0.9)
    e = edge(4, seed=104, rand=0.9)
    ew = warp(e, (mid[..., 0] - 0.5) * 22, (mid[..., 1] - 0.5) * 22)
    dome = ss(0.0, 0.45, ew) ** 0.5
    seam = (1 - ss(0.0, 0.05, ew + (fine[..., 1] - 0.5) * 0.02)) * ss(0.35, 0.6, mid[..., 2])
    dome = lerp(dome, 1.0, (1 - ss(0.35, 0.6, mid[..., 2])) * 0.7)
    height = 0.4 * big[..., 0] + 0.45 * dome + 0.15 * mid[..., 2] + 0.08 * mf[..., 0] + 0.04 * fine[..., 0]
    height = height - 0.15 * seam
    # granite: interlocking mineral grains (quartz/feldspar greys, dark mica, a few pinkish feldspars)
    gid = vor_id(150, seed=105, rand=1.0)
    gid2 = vor_id(60, seed=109, rand=1.0)
    gr = gid[..., 0]
    mineral = ramp(gid[..., 1], [(0.0, (0.49, 0.48, 0.46)), (0.5, (0.54, 0.53, 0.50)), (1.0, (0.59, 0.57, 0.54))])
    mineral = np.where((gr < 0.1)[..., None], col((0.33, 0.32, 0.31)) * (0.85 + 0.3 * gid[..., 2:3]), mineral)
    mineral = np.where((gr > 0.94)[..., None], col((0.63, 0.58, 0.54)), mineral)
    mineral = blur(mineral, 1.0)
    base = mineral * (0.75 + 0.3 * big[..., 1] + 0.15 * mid[..., 0])[..., None]
    # weathered, dusty, brownish film on the upper surfaces
    film = ss(0.45, 0.8, big[..., 2] * 0.6 + mf[..., 1] * 0.4)
    base = lerp(base, base * col((1.02, 0.96, 0.88)), film * 0.6)
    height = height + 0.015 * (gr < 0.18) - 0.01 * (gr > 0.86)
    height = blur(height, 0.6)
    # lichen: irregular crusty patches
    lich = noise(9, 6, 0.65, seed=107)
    crust = ss(0.5, 0.2, vor(90, seed=106)[..., 0])
    lmask = ss(0.74, 0.8, lich[..., 0] + 0.08 * dome) * (0.5 + 0.5 * crust)
    lc = ramp(lich[..., 1], [(0, (0.60, 0.63, 0.52)), (0.6, (0.70, 0.70, 0.58)), (1, (0.76, 0.70, 0.48))])
    base = lerp(base, lc, lmask * 0.8)
    cav = cavity(height, [(2, 0.5), (10, 0.35), (30, 0.15)], 3.0)
    # moss in the seams and low places
    moss = ss(0.85, 0.65, cav) * ss(0.5, 0.65, lich[..., 2]) + seam * ss(0.5, 0.65, lich[..., 2]) * 0.6
    moss = np.clip(moss, 0, 1)
    mc = ramp(fine[..., 2] * 0.5 + mf[..., 2] * 0.5, [(0, (0.18, 0.25, 0.09)), (1, (0.34, 0.41, 0.16))])
    base = lerp(base, mc, moss * 0.85)
    base *= (0.62 + 0.38 * cav)[..., None]
    rough = 0.8 + 0.1 * fine[..., 0] + 0.08 * moss - 0.05 * film
    return dict(albedo=base, height=height, nstr=18, rough=rough, metal=0, ao=cav, nblur=0.8)


def _splat_blades(n, seed, size, lens, widths, density, colours_fn):
    """Rasterise short tapered grass blades (seen from above) into a periodic image, last drawn on top."""
    rng = np.random.default_rng(seed)
    # rejection sample by density (a periodic field in [0,1])
    pts = rng.random((n * 3, 2))
    d = density[(pts[:, 1] * N).astype(int) % N, (pts[:, 0] * N).astype(int) % N]
    keep = rng.random(n * 3) < d
    pts = pts[keep][:n]
    n = len(pts)
    ang = rng.uniform(0, 2 * np.pi, n)
    ln = rng.uniform(*lens, n)
    wd = rng.uniform(*widths, n)
    bend = rng.normal(0, 0.35, n)
    z = rng.random(n)
    order = np.argsort(z)
    pts, ang, ln, wd, bend, z = pts[order], ang[order], ln[order], wd[order], bend[order], z[order]
    cols = colours_fn(rng, n, pts)
    M = 20
    ts = np.linspace(0, 1, M)
    S = size
    img = np.zeros((S, S, 3), np.float32)
    hgt = np.zeros((S, S), np.float32)
    cov = np.zeros((S, S), np.float32)
    offs = [(dx, dy) for dx in (-1, 0, 1) for dy in (-1, 0, 1)]
    for k0 in range(0, n, 20000):
        sl = slice(k0, k0 + 20000)
        a = ang[sl][:, None] + bend[sl][:, None] * ts[None, :] ** 2
        step = (ln[sl][:, None] / M)
        xs = pts[sl, 0:1] * S + np.cumsum(np.cos(a) * step, 1)
        ys = pts[sl, 1:2] * S + np.cumsum(np.sin(a) * step, 1)
        wt = wd[sl][:, None] * (1 - ts[None, :]) ** 0.6 + 0.3
        shade = (0.55 + 0.45 * ts[None, :]) * (0.75 + 0.25 * z[sl][:, None])
        for dx, dy in offs:
            r2 = dx * dx + dy * dy
            m = (r2 * 1.0) <= (wt * 0.5) ** 2 + 0.25
            xi = (np.floor(xs + dx).astype(np.int64) % S)[m]
            yi = (np.floor(ys + dy).astype(np.int64) % S)[m]
            c = (cols[sl][:, None, :] * shade[..., None])[m]
            hv = (z[sl][:, None] * 0.6 + 0.4 * ts[None, :] - 0.15 * np.sqrt(r2))
            hv = np.broadcast_to(hv, m.shape)[m]
            idx = yi * S + xi
            img.reshape(-1, 3)[idx] = c
            hgt.reshape(-1)[idx] = hv
            cov.reshape(-1)[idx] = 1
    return img, hgt, cov


def _down2(a):
    if a.ndim == 2:
        return a.reshape(N, 2, N, 2).mean((1, 3))
    return a.reshape(N, 2, N, 2, a.shape[2]).mean((1, 3))


def m_grass():
    big = noise(3, 3, 0.5, seed=201)
    mid = noise(12, 5, 0.6, seed=202)
    fine = noise(90, 3, 0.6, seed=203)
    # soil underneath
    soil = ramp(mid[..., 0] * 0.7 + fine[..., 0] * 0.3, [
        (0.0, (0.20, 0.15, 0.10)), (0.5, (0.30, 0.23, 0.15)), (1.0, (0.38, 0.31, 0.22))])
    specks = vor(200, seed=204)
    pebble = (specks[..., 1] > 0.85) & (specks[..., 0] < 0.4)
    soil = np.where(pebble[..., None], soil * 0.5 + col((0.5, 0.46, 0.4)) * 0.5, soil)
    soil_h = 0.2 * mid[..., 0] + 0.1 * pebble
    # blade density: clumps with a few bare patches
    dens = np.clip(0.55 + 0.5 * (mid[..., 1] - 0.5) + 0.45 * (big[..., 0] - 0.5), 0.08, 1.0)
    dens2 = np.repeat(np.repeat(dens, 1, 0), 1, 1)
    dry = big[..., 1]
    hue_f = big[..., 2]

    def colours(rng, n, pts):
        dv = dry[(pts[:, 1] * N).astype(int) % N, (pts[:, 0] * N).astype(int) % N]
        hue = hue_f[(pts[:, 1] * N).astype(int) % N, (pts[:, 0] * N).astype(int) % N]
        g = ramp(np.clip(rng.random(n) * 0.7 + hue * 0.45 - 0.1, 0, 1), [(0.0, (0.22, 0.35, 0.10)), (0.4, (0.33, 0.48, 0.14)),
                                 (0.75, (0.44, 0.56, 0.18)), (1.0, (0.54, 0.60, 0.24))])
        straw = ramp(rng.random(n), [(0, (0.52, 0.48, 0.28)), (1, (0.66, 0.60, 0.38))])
        t = np.clip((dv - 0.55) * 2.2, 0, 1) * (rng.random(n) < 0.6)
        t = np.maximum(t, (rng.random(n) < 0.05) * 1.0)
        return (g * (1 - t[:, None]) + straw * t[:, None]).astype(np.float32)

    img, hgt, cov = _splat_blades(90000, 205, 2 * N, (16, 44), (2.2, 4.2), dens2, colours)
    img, hgt, cov = _down2(img), _down2(hgt), _down2(cov)
    albedo = lerp(soil, img / np.maximum(cov, 1e-3)[..., None], np.clip(cov * 1.05, 0, 1))
    height = lerp(soil_h, hgt / np.maximum(cov, 1e-3), np.clip(cov, 0, 1)) + 0.15 * cov
    height = blur(height, 0.4)
    cav = cavity(height, [(2, 0.6), (8, 0.4)], 2.6)
    albedo *= (0.55 + 0.45 * cav)[..., None]
    albedo = blur(albedo, 0.45)
    rough = 0.82 + 0.1 * (1 - cov)
    return dict(albedo=albedo, height=height, nstr=6, rough=rough, metal=0, ao=cav, nblur=1.3)


def m_dirt():
    big = noise(2.5, 4, 0.5, seed=301)
    mid = noise(10, 6, 0.6, seed=302)
    fine = noise(120, 3, 0.6, seed=303)
    mf = noise(30, 4, 0.6, seed=304)
    # packed soil: compacted, slightly uneven, with damp darker patches and dry lighter dust
    base = ramp(mid[..., 0] * 0.55 + big[..., 0] * 0.45, [
        (0.0, (0.31, 0.24, 0.17)), (0.45, (0.40, 0.32, 0.23)), (0.75, (0.47, 0.38, 0.28)),
        (1.0, (0.53, 0.45, 0.35))])
    base *= (0.84 + 0.2 * fine[..., 0] + 0.12 * mf[..., 0])[..., None]
    h = 0.3 * big[..., 1] + 0.18 * mid[..., 1] + 0.08 * mf[..., 1] + 0.06 * fine[..., 1]
    # pebbles and grit: irregular, partly buried, dusty at their feet
    rng_layers = ((16, 311, 0.22, 0.55), (40, 312, 0.3, 0.35), (95, 313, 0.35, 0.2))
    for sc, sd, p, amp in rng_layers:
        v = vor(sc, seed=sd, rand=1.0)
        cid = vor_id(sc, seed=sd, rand=1.0)
        r = 0.2 + 0.2 * cid[..., 2]
        wn = noise(max(sc * 2.0, 8), 3, 0.5, seed=sd + 50)
        pn = v[..., 0] * (1 + 0.45 * (wn[..., 0] - 0.5)) + (wn[..., 1] - 0.5) * 0.08
        dome = ss(r, r * 0.25, pn)
        bury = 0.25 + 0.5 * mid[..., 2]
        m = (cid[..., 0] < p) * ss(0.0, 0.12, dome - bury * 0.5)
        pc = ramp(cid[..., 1], [(0.0, (0.28, 0.26, 0.24)), (0.3, (0.40, 0.37, 0.33)), (0.55, (0.47, 0.42, 0.36)),
                                (0.8, (0.38, 0.31, 0.24)), (1.0, (0.52, 0.49, 0.44))])
        pc *= (0.8 + 0.3 * fine[..., 2] + 0.15 * dome)[..., None]
        dust = ss(0.6, 0.0, dome) * 0.75 + 0.15
        pc = lerp(pc, base, dust)
        base = lerp(base, pc, m)
        h = h + amp * m * dome * 0.45
    # shallow drying cracks
    e = edge(7, seed=320)
    cr = (1 - ss(0.0, 0.02, warp(e, (mf[..., 2] - 0.5) * 10, (mid[..., 0] - 0.5) * 14))) * ss(0.5, 0.7,
                                                                                            big[..., 2])
    h = h - 0.1 * cr
    base = lerp(base, base * 0.7, cr * 0.7)
    # sand grains
    sv = vor(300, seed=321)
    sand = (sv[..., 1] > 0.75) * ss(0.45, 0.15, sv[..., 0])
    base = lerp(base, base * 1.3, sand * 0.4)
    h = h + 0.02 * sand
    h = blur(h, 0.5)
    cav = cavity(h, [(2, 0.5), (10, 0.5)], 3.0)
    base *= (0.62 + 0.38 * cav)[..., None]
    rough = 0.9 + 0.06 * fine[..., 2] - 0.1 * sand
    return dict(albedo=base, height=h, nstr=14, rough=rough, metal=0, ao=cav, nblur=0.8)


def m_paving():
    big = noise(2, 3, 0.5, seed=401)
    mid = noise(9, 5, 0.6, seed=402)
    fine = noise(80, 4, 0.6, seed=403)
    sc = 6.0
    v = vor(sc, seed=404, rand=0.8)
    mf = noise(24, 4, 0.6, seed=407)
    e = warp(edge(sc, seed=404, rand=0.8), (mid[..., 0] - 0.5) * 16 + (mf[..., 0] - 0.5) * 5,
             (mid[..., 1] - 0.5) * 16 + (mf[..., 1] - 0.5) * 5)
    ew = e + (mf[..., 2] - 0.5) * 0.04 + (fine[..., 0] - 0.5) * 0.02
    stone = ss(0.035, 0.07, ew)
    bevel = ss(0.035, 0.16, ew) ** 0.7
    cid = v[..., 1]
    c2 = v[..., 2]
    # stone surface: per-stone level, gentle dishing, pitting
    pit = vor(90, seed=405)
    pits = (pit[..., 1] < 0.2) * ss(0.3, 0.0, pit[..., 0]) * 0.6
    hs = 0.55 + 0.15 * c2 + 0.25 * bevel + 0.1 * mid[..., 1] + 0.06 * mf[..., 2] + 0.05 * fine[..., 1] - 0.05 * pits
    mortar_h = 0.2 + 0.1 * fine[..., 2]
    h = lerp(mortar_h, hs, stone)
    h = blur(h, 0.6)
    sc_col = ramp(cid, [(0.0, (0.46, 0.44, 0.41)), (0.25, (0.56, 0.53, 0.48)), (0.5, (0.50, 0.47, 0.43)),
                        (0.7, (0.60, 0.56, 0.49)), (0.85, (0.44, 0.42, 0.40)), (1.0, (0.58, 0.52, 0.44))])
    sc_col *= (0.82 + 0.2 * mid[..., 2] + 0.12 * mf[..., 1] + 0.1 * fine[..., 0])[..., None]
    spk = vor(220, seed=406)
    sc_col = np.where(((spk[..., 1] < 0.12) & (spk[..., 0] < 0.3))[..., None], sc_col * 0.82, sc_col)
    worn = ss(0.55, 0.8, big[..., 0])
    sc_col = lerp(sc_col, sc_col * 1.08, worn)
    mort = ramp(fine[..., 1], [(0, (0.34, 0.31, 0.27)), (1, (0.46, 0.42, 0.36))])
    moss = ss(0.5, 0.7, mid[..., 1]) * (1 - stone)
    mort = lerp(mort, col((0.24, 0.30, 0.13)) * (0.8 + 0.4 * fine[..., 2])[..., None], moss * 0.8)
    base = lerp(mort, sc_col, stone)
    dirt = ss(0.15, 0.0, ew) * 0.5
    base = lerp(base, base * 0.7, dirt * stone)
    cav = cavity(h, [(3, 0.5), (12, 0.5)], 3.0)
    base *= (0.6 + 0.4 * cav)[..., None]
    rough = lerp(0.95, 0.72 + 0.12 * fine[..., 2] - 0.1 * worn, stone)
    return dict(albedo=base, height=h, nstr=16, rough=rough, metal=0, ao=cav, nblur=0.8)


def m_bark():
    # oak: thick corky ridges split by deep, narrow furrows that run along V, fork and rejoin
    fib = noise(1, 4, 0.6, an=(70, 5), seed=502)  # fibrous streaks along V
    fine = noise(70, 4, 0.6, seed=503)
    big = noise(2, 4, 0.5, seed=504)
    mid = noise(8, 5, 0.6, seed=501)
    f1 = noise(1, 3, 0.45, an=(15, 1.4), seed=505)
    f2 = noise(1, 3, 0.45, an=(22, 2.0), seed=508)

    def cdist(f):  # distance in texels to the field's 0.5 contour
        gx = (np.roll(f, -1, 1) - np.roll(f, 1, 1)) * 0.5
        gy = (np.roll(f, -1, 0) - np.roll(f, 1, 0)) * 0.5
        return np.abs(f - 0.5) / (np.sqrt(gx * gx + gy * gy) + 2e-3)

    d1 = cdist(f1[..., 0]) + (fib[..., 0] - 0.5) * 3
    d2 = cdist(f2[..., 0]) + (fib[..., 1] - 0.5) * 3
    m2 = ss(0.4, 0.6, f1[..., 1])  # secondary furrows only in places (forks)
    dist = np.minimum(d1, d2 + (1 - m2) * 80) / 40.0  # ~1 = 40 texels from a furrow
    furrow = 1 - ss(0.03, 0.18, dist)
    plate = ss(0.0, 0.7, dist) ** 0.6
    # horizontal checks across the ridges
    e2 = edge(1, an=(14, 30), seed=506)
    checks = (1 - ss(0.0, 0.025, warp(e2, (fine[..., 0] - 0.5) * 6, (fine[..., 1] - 0.5) * 6))) * ss(
        0.15, 0.3, dist) * ss(0.55, 0.7, mid[..., 2])
    h = 0.75 * plate + 0.1 * fib[..., 2] + 0.05 * fine[..., 2] + 0.08 * mid[..., 2] - 0.22 * checks
    face = ramp(fib[..., 2] * 0.4 + mid[..., 1] * 0.35 + big[..., 0] * 0.25, [
        (0.0, (0.30, 0.27, 0.23)), (0.45, (0.42, 0.38, 0.33)), (0.75, (0.50, 0.47, 0.42)),
        (1.0, (0.56, 0.54, 0.50))])
    face *= (0.85 + 0.2 * fine[..., 0] + 0.12 * (fib[..., 0] - 0.5))[..., None]
    wall = ramp(fib[..., 1], [(0, (0.22, 0.15, 0.10)), (1, (0.33, 0.23, 0.15))])
    base = lerp(face, wall, 1 - ss(0.08, 0.3, dist))
    base = lerp(base, col((0.06, 0.045, 0.035)), furrow * 0.9)
    base = lerp(base, base * 0.55, checks)
    algae = ss(0.55, 0.8, big[..., 1] * 0.7 + mid[..., 0] * 0.3) * (0.4 + 0.6 * plate)
    base = lerp(base, base * col((0.78, 0.92, 0.55)), algae * 0.55)
    lich = noise(60, 5, 0.65, seed=507)
    lic = ss(0.72, 0.8, lich[..., 0] * 0.6 + big[..., 2] * 0.4) * plate
    base = lerp(base, ramp(lich[..., 1], [(0, (0.58, 0.62, 0.50)), (1, (0.70, 0.70, 0.58))]), lic * 0.8)
    cav = cavity(h, [(2, 0.4), (8, 0.4), (24, 0.2)], 3.0)
    base *= (0.6 + 0.4 * cav)[..., None]
    rough = 0.9 + 0.06 * fine[..., 0] - 0.05 * algae
    return dict(albedo=base, height=h, nstr=24, rough=rough, metal=0, ao=cav * (1 - 0.5 * furrow), nblur=0.8)


def m_wood():
    rows = 5
    rng = np.random.default_rng(601)
    row = np.floor(Y * rows).astype(np.int64)
    ly = Y * rows - row  # 0..1 across the plank
    # one or two butt joints per row, at least 0.3 apart, rows staggered
    joints = []
    for r in range(rows):
        k = int(rng.integers(1, 3))
        while True:
            js = np.sort(rng.random(k))
            gaps = np.diff(np.concatenate([js, js[:1] + 1]))
            if gaps.min() > 0.3:
                break
        joints.append(js)
    seg = np.zeros((N, N), np.int64)
    jd = np.ones((N, N), np.float32)
    for r in range(rows):
        m = row == r
        js = joints[r]
        k = np.searchsorted(js, U) % len(js)
        seg[m] = (r * 4 + k)[m]
        d = np.min([np.abs((U - j + 0.5) % 1 - 0.5) for j in js], 0)
        jd[m] = d[m]
    nb = rows * 4
    hb = hashes(602, nb * 4).reshape(nb, 4)
    flow = noise(1, 3, 0.5, an=(1.5, 6), seed=603)  # slow warp of the rings
    streak = noise(1, 4, 0.6, an=(3, 90), seed=604)  # fine grain lines along U
    pore = noise(1, 3, 0.6, an=(30, 300), seed=607)
    spot = noise(40, 4, 0.6, seed=605)
    big = noise(2, 4, 0.5, seed=606)
    offy = (hb[seg, 0] * N).astype(np.int64)
    offx = (hb[seg, 1] * N).astype(np.int64)
    yi = (np.arange(N)[:, None] + offy) % N
    xi = (np.arange(N)[None, :] + offx) % N
    fl = flow[yi, xi]
    st = streak[yi, xi]
    po = pore[yi, xi]
    # growth rings: flat-sawn figure from a warped across-board coordinate (cathedral arches via |u| term)
    arch = 0.8 * np.abs(np.sin(np.pi * (U * (1 + hb[seg, 2]) + hb[seg, 3])))
    g = (ly + 0.3 * (fl[..., 0] - 0.5) + 0.25 * arch * (fl[..., 1] - 0.2) + 0.02 * (st[..., 1] - 0.5)) * (
        6 + 7 * hb[seg, 2])
    knot_mask = np.zeros((N, N), np.float32)
    knots = []
    for b in range(nb):
        kr = np.random.default_rng(700 + b)
        for _ in range(int(kr.integers(0, 2))):
            r = b // 4
            cx, cy = kr.random(), (r + 0.3 + 0.4 * kr.random()) / rows
            dx, dy = wrapdist(U, Y, cx, cy)
            rr = np.sqrt((dx / 0.03) ** 2 + (dy / 0.02) ** 2)
            on = seg == b
            g = g + np.exp(-rr ** 2 * 0.25) * on * 2.5
            knot_mask = np.maximum(knot_mask, ss(1.0, 0.55, rr) * on)
            knots.append((cx, cy))
    fr = g - np.floor(g)
    late = ss(0.68, 0.9, fr) * (1 - ss(0.94, 1.0, fr))
    lines = ss(0.55, 0.85, st[..., 0]) * 0.6 + ss(0.75, 0.95, st[..., 1]) * 0.4
    gap = np.maximum(1 - ss(0.0, 0.03, ly) * ss(1.0, 0.97, ly), 1 - ss(0.0, 0.003, jd))
    edge_round = ss(0.0, 0.1, ly) * ss(1.0, 0.9, ly) * ss(0.0, 0.01, jd)
    crack = ss(0.86, 0.93, st[..., 0]) * ss(0.55, 0.75, fl[..., 2])
    # weathered boards: soft earlywood eroded, latewood ridges stand proud
    h = (0.55 + 0.08 * hb[seg, 3] + 0.1 * late + 0.05 * lines) * (0.7 + 0.3 * edge_round) - 0.5 * gap
    h = h - 0.15 * crack - 0.08 * knot_mask - 0.02 * po[..., 0]
    tone = hb[seg, 3]
    base = ramp(tone * 0.6 + fl[..., 2] * 0.4, [
        (0.0, (0.38, 0.27, 0.17)), (0.35, (0.50, 0.37, 0.24)), (0.7, (0.60, 0.46, 0.31)),
        (1.0, (0.47, 0.39, 0.30))])
    base = lerp(base, base * col((0.66, 0.58, 0.52)), late * 0.6)
    base *= (0.95 + 0.12 * st[..., 2] + 0.1 * (po[..., 1] - 0.5) - 0.3 * lines)[..., None]
    wx = ss(0.35, 0.7, big[..., 0] * 0.6 + spot[..., 0] * 0.4)
    base = lerp(base, base * 0.45 + col((0.50, 0.49, 0.46)) * 0.55, wx * 0.6)
    base = lerp(base, col((0.22, 0.14, 0.08)), knot_mask * 0.85)
    base = lerp(base, base * 0.55, crack)
    base = lerp(base, base * 0.72, 1 - ss(0.0, 0.04, jd))
    for r in range(rows):
        for j in joints[r]:
            for side in (-1, 1):
                for yy in (0.3, 0.7):
                    dx, dy = wrapdist(U, Y, j + side * 0.02, (r + yy) / rows)
                    d = np.sqrt(dx * dx + dy * dy)
                    nail = ss(0.0045, 0.003, d)
                    halo = ss(0.016, 0.004, d) * (1 - nail)
                    base = lerp(base, col((0.17, 0.16, 0.15)), nail)
                    base = lerp(base, base * col((0.72, 0.52, 0.40)), halo * 0.55)
                    h = h - 0.08 * nail
    base = lerp(base, col((0.05, 0.04, 0.03)), gap)
    cav = cavity(h, [(2, 0.5), (8, 0.5)], 3.0)
    base *= (0.68 + 0.32 * cav)[..., None]
    rough = 0.76 + 0.08 * st[..., 0] + 0.1 * wx
    return dict(albedo=base, height=h, nstr=14, rough=rough, metal=0, ao=cav, nblur=0.7)


def m_plaster():
    big = noise(1.5, 3, 0.5, seed=801)
    mid = noise(6, 5, 0.6, seed=802)
    fine = noise(160, 3, 0.6, seed=803)
    trowel = noise(4, 3, 0.5, an=(1, 0.45), seed=804, dist=0.6)
    h = 0.25 * big[..., 0] + 0.25 * trowel[..., 0] + 0.1 * mid[..., 0] + 0.07 * fine[..., 0]
    # trowel ridges: sharpened contours of the trowel field
    tr = np.abs(((trowel[..., 1] * 7) % 1) - 0.5)
    h = h + 0.05 * ss(0.42, 0.5, tr)
    e = edge(5, seed=805)
    cr = (1 - ss(0.0, 0.012, warp(e, (mid[..., 1] - 0.5) * 30, (mid[..., 2] - 0.5) * 30))) * ss(0.62, 0.75,
                                                                                               big[..., 1])
    h = h - 0.12 * cr
    s = vor(300, seed=806)
    sand = ss(0.4, 0.15, s[..., 0]) * (s[..., 1] > 0.6)
    h = h + 0.02 * sand
    h = blur(h, 0.5)
    base = ramp(mid[..., 1] * 0.5 + big[..., 2] * 0.5, [
        (0.0, (0.80, 0.77, 0.71)), (0.5, (0.86, 0.83, 0.77)), (1.0, (0.90, 0.88, 0.83))])
    base *= (0.95 + 0.07 * fine[..., 1])[..., None]
    base = lerp(base, base * col((0.93, 0.92, 0.9)), sand * 0.5)
    # faint patchy grime (limewash unevenness)
    grime = ss(0.55, 0.85, mid[..., 2] * 0.5 + big[..., 0] * 0.5)
    base = lerp(base, base * col((0.9, 0.88, 0.84)), grime * 0.6)
    base = lerp(base, base * 0.6, cr)
    cav = cavity(h, [(2, 0.5), (10, 0.5)], 2.5)
    base *= (0.8 + 0.2 * cav)[..., None]
    rough = 0.9 + 0.05 * fine[..., 2]
    return dict(albedo=base, height=h, nstr=8, rough=rough, metal=0, ao=cav)


def m_roof():
    # interlocking clay tiles ("genteng"): each tile a roll and a pan; courses overlap toward the eaves (image bottom)
    rows, cols_ = 6, 6
    row = np.floor(Y * rows).astype(np.int64)
    ly = Y * rows - row  # 0 = upslope end of the exposed part, 1 = the tile's lower lip
    cu = U * cols_
    ci = np.floor(cu).astype(np.int64) % cols_
    lx = cu - np.floor(cu)
    tid = row * cols_ + ci
    ht = hashes(902, rows * cols_ * 4).reshape(-1, 4)
    mid = noise(1, 5, 0.6, an=(10, 10), seed=903)
    fine = noise(110, 3, 0.6, seed=904)
    big = noise(2, 4, 0.5, seed=905)
    # cross profile: a high roll over the left third, a broad pan, and the side lock where the next tile laps over
    roll = np.exp(-((lx - 0.22) / 0.16) ** 2)
    pan = 0.35 * np.sin(np.pi * np.clip((lx - 0.38) / 0.6, 0, 1)) ** 2 * -1
    lock = ss(0.93, 1.0, lx) * 0.25
    cross = 0.55 * roll + pan + lock
    lip_y = 0.86 + 0.03 * ht[tid, 0] + 0.02 * (mid[..., 0] - 0.5) + 0.02 * roll
    tile = ly < lip_y
    rise = ly * 0.45  # the exposed face climbs toward the lip where it sits on the course below
    h = np.where(tile, 0.3 + cross + rise + 0.04 * ht[tid, 1], 0.05 + 0.5 * cross)
    lipface = ss(lip_y - 0.03, lip_y, ly) * tile  # rounded, lighter front edge
    shadow = (1 - ss(lip_y, lip_y + 0.16, ly) * 0.7) * (~tile)
    h = h + 0.03 * mid[..., 1] + 0.015 * fine[..., 0]
    chips = ss(0.82, 0.9, fine[..., 1]) * ss(0.03, 0.0, lip_y - ly) * tile
    h = h - 0.1 * chips
    tone = ht[tid, 2]
    base = ramp(tone * 0.7 + mid[..., 2] * 0.3, [
        (0.0, (0.55, 0.54, 0.52)), (0.5, (0.63, 0.62, 0.59)), (1.0, (0.70, 0.69, 0.66))])
    base *= (0.9 + 0.12 * fine[..., 2] + 0.08 * (mid[..., 1] - 0.5))[..., None]
    # weathering: grime in the pans (where water runs), lichen on the rolls, darker at the upslope end
    pan_m = ss(0.35, 0.6, lx) * ss(0.98, 0.85, lx)
    runs = noise(1, 4, 0.6, an=(12, 2.5), seed=906)
    grime = np.clip(pan_m * (0.35 + 0.65 * ss(0.4, 0.8, runs[..., 0])) + 0.5 * ss(0.5, 0.0, ly), 0, 1)
    base = lerp(base, base * col((0.70, 0.69, 0.66)), grime * 0.55)
    lich = noise(70, 5, 0.65, seed=907)
    lic = ss(0.66, 0.76, lich[..., 0] * 0.6 + big[..., 0] * 0.4) * (0.4 + 0.6 * roll)
    base = lerp(base, ramp(lich[..., 1], [(0, (0.62, 0.64, 0.54)), (1, (0.72, 0.70, 0.56))]), lic * 0.7)
    base = lerp(base, base * 1.12, lipface * 0.6)
    base *= (0.78 + 0.3 * np.clip(cross + 0.35, 0, 1) + 0.08 * ly)[..., None]
    base = np.where(tile[..., None], base, base * 0.55)
    base = lerp(base, base * 0.35, shadow)
    cav = cavity(h, [(3, 0.5), (14, 0.5)], 2.5)
    base *= (0.62 + 0.38 * cav)[..., None]
    rough = 0.8 + 0.08 * fine[..., 0] + 0.08 * lic
    return dict(albedo=base, height=h, nstr=36, rough=rough, metal=0, ao=cav * (1 - 0.6 * shadow), nblur=0.9)


def m_metal():
    # brushed mild steel sheet with rust breaking through: pitted cores, orange bleed halos, drip streaks
    brush = noise(1, 6, 0.7, an=(2, 160), seed=1001)
    big = noise(2.5, 4, 0.55, seed=1003)
    mid = noise(10, 5, 0.6, seed=1004)
    fine = noise(120, 3, 0.6, seed=1005)
    drip = noise(1, 4, 0.6, an=(14, 1.5), seed=1007)
    r0 = big[..., 0] * 0.6 + mid[..., 0] * 0.3 + 0.1 * fine[..., 0]
    rust = ss(0.6, 0.66, r0 + (fine[..., 2] - 0.5) * 0.06)
    halo = ss(0.45, 0.62, r0) * (1 - rust)
    core = ss(0.7, 0.8, r0)
    runs = ss(0.6, 0.8, drip[..., 0]) * ss(0.45, 0.6, r0) * (1 - rust)
    pit = vor(140, seed=1006)
    pits = ss(0.3, 0.05, pit[..., 0]) * (pit[..., 1] < 0.5) * rust
    steel = ramp(brush[..., 0], [(0, (0.40, 0.41, 0.42)), (1, (0.53, 0.54, 0.55))])
    steel *= (0.9 + 0.12 * mid[..., 1])[..., None]
    rc = ramp(mid[..., 2] * 0.5 + fine[..., 1] * 0.5, [
        (0.0, (0.20, 0.11, 0.07)), (0.35, (0.31, 0.16, 0.09)), (0.65, (0.42, 0.22, 0.11)),
        (1.0, (0.52, 0.31, 0.16))])
    rc = lerp(rc, rc * 0.55, core * 0.7)
    base = lerp(steel, rc, rust)
    stain = col((0.50, 0.30, 0.17))
    base = lerp(base, stain, np.clip(halo * 0.45 + runs * 0.35, 0, 1))
    base = lerp(base, base * 0.75, ss(0.5, 0.85, mid[..., 1]) * 0.45 * (1 - rust))
    sp = vor(220, seed=1008)
    spots = (sp[..., 1] < ss(0.4, 0.62, r0) * 0.6) * ss(0.4, 0.15, sp[..., 0]) * (1 - rust)
    base = lerp(base, rc * 0.9, spots * 0.85)
    h = 0.06 * brush[..., 1] + 0.25 * rust + 0.15 * rust * fine[..., 2] + 0.1 * core - 0.2 * pits
    rough = lerp(0.34 + 0.12 * brush[..., 2] + 0.15 * mid[..., 1] + 0.2 * halo + 0.2 * runs + 0.4 * spots, 0.9, rust)
    metal = 1 - ss(0.2, 0.5, rust) - 0.5 * halo - 0.3 * runs - spots
    cav = cavity(h, [(2, 0.5), (8, 0.5)], 2.5)
    return dict(albedo=base, height=h, nstr=7, rough=rough, metal=metal, ao=cav, nblur=0.8)


def _weave(nx, ny, over_fn, gap=0.12, seed=0):
    """Plain/twill weave. Returns height, warp_on_top, thread-id (warp col, weft row), along-thread coords."""
    cu = U * nx
    cv = Y * ny
    i = np.floor(cu).astype(np.int64) % nx
    j = np.floor(cv).astype(np.int64) % ny
    fx = cu - np.floor(cu)
    fy = cv - np.floor(cv)
    warp_top = over_fn(i, j)
    # warp thread (vertical) cross profile and weft (horizontal) cross profile
    pw = np.clip(np.cos(np.pi * (fx - 0.5) / (1 - gap)), 0, 1) ** 0.6
    pf = np.clip(np.cos(np.pi * (fy - 0.5) / (1 - gap)), 0, 1) ** 0.6
    # along-thread undulation: a thread on top bulges mid-cell; neighbours' state tilts ends
    bul_w = 0.75 + 0.25 * np.sin(np.pi * fy)
    bul_f = 0.75 + 0.25 * np.sin(np.pi * fx)
    h = np.where(warp_top, 0.5 + 0.5 * pw * bul_w, 0.5 + 0.5 * pf * bul_f)
    h = np.where(warp_top, np.maximum(h * (pw > 0.02) + 0.3 * pf * (pw <= 0.02), 0.2),
                 np.maximum(h * (pf > 0.02) + 0.3 * pw * (pf <= 0.02), 0.2))
    return h, warp_top, i, j, fx, fy


def m_canvas():
    n = 96
    h, wt, i, j, fx, fy = _weave(n, n, lambda i, j: (i + j) % 2 == 0, gap=0.16)
    hi = hashes(1101, n)
    hj = hashes(1102, n)
    slub = noise(4, 4, 0.6, an=(1, 0.15), seed=1103)
    slub_w = noise(4, 4, 0.6, an=(0.15, 1), seed=1104)
    fuzz = noise(200, 2, 0.5, seed=1105)
    big = noise(2, 3, 0.5, seed=1106)
    thread_tone = np.where(wt, hi[i] * 0.5 + slub[..., 0] * 0.5, hj[j] * 0.5 + slub_w[..., 0] * 0.5)
    h = h * (0.85 + 0.15 * thread_tone) + 0.05 * fuzz[..., 0]
    h = blur(h, 0.6)
    g = 0.47 + 0.08 * (thread_tone - 0.5) + 0.04 * (fuzz[..., 1] - 0.5) + 0.04 * (big[..., 0] - 0.5)
    base = np.stack([g, g, g * 0.99], -1)
    cav = cavity(h, [(1.5, 0.6), (5, 0.4)], 2.5)
    base *= (0.8 + 0.2 * cav)[..., None]
    rough = 0.86 + 0.04 * fuzz[..., 2]
    return dict(albedo=base, height=h, nstr=3.5, rough=rough, metal=0, ao=0.75 + 0.25 * blur(cav, 1.5), nblur=0.8)


def m_cotton():
    nx, ny = 80, 104
    cu = U * nx
    cv = Y * ny
    i = np.floor(cu).astype(np.int64) % nx
    j = np.floor(cv).astype(np.int64) % ny
    fx = cu - np.floor(cu) - 0.5
    fy = cv - np.floor(cv)
    # jersey face: each stitch is a V of two slanted legs meeting at the bottom
    lean = 0.28
    c = 0.25 - lean * (1 - fy) * 0.5
    legL = np.clip(1 - ((fx + c) / 0.2) ** 2, 0, 1)
    legR = np.clip(1 - ((fx - c) / 0.2) ** 2, 0, 1)
    along = 0.6 + 0.4 * np.sin(np.pi * fy) ** 0.5
    h = np.maximum(legL, legR) ** 0.6 * along
    yarn = noise(8, 4, 0.6, an=(0.3, 1), seed=1201)
    fuzz = noise(220, 2, 0.5, seed=1202)
    big = noise(2, 3, 0.5, seed=1203)
    hi = hashes(1204, nx)
    h = h * (0.85 + 0.15 * yarn[..., 0]) + 0.06 * fuzz[..., 0]
    h = blur(h, 0.5)
    g = 0.80 + 0.04 * (hi[i] - 0.5) + 0.05 * (yarn[..., 1] - 0.5) + 0.03 * (fuzz[..., 1] - 0.5) + 0.02 * (
        big[..., 0] - 0.5)
    base = np.stack([g, g * 0.995, g * 0.985], -1)
    cav = cavity(h, [(1.5, 0.6), (4, 0.4)], 2.2)
    base *= (0.82 + 0.18 * cav)[..., None]
    rough = 0.9 + 0.03 * fuzz[..., 2]
    return dict(albedo=base, height=h, nstr=3, rough=rough, metal=0, ao=0.75 + 0.25 * blur(cav, 1.5), nblur=0.9)


def m_denim():
    n = 120
    h, wt, i, j, fx, fy = _weave(n, n, lambda i, j: ((i + j) % 4) != 0, gap=0.1)
    hi = hashes(1301, n)
    hj = hashes(1302, n)
    slub = noise(5, 4, 0.6, an=(1, 0.12), seed=1303)
    fuzz = noise(220, 2, 0.5, seed=1304)
    big = noise(2, 3, 0.55, seed=1305)
    fade = noise(3, 4, 0.55, seed=1306)
    # ring-dyed indigo warp: tone varies per yarn and along it (slubs), white-ish weft
    ind = hi[i] * 0.45 + slub[..., 0] * 0.55
    warp_c = ramp(ind, [(0.0, (0.07, 0.10, 0.20)), (0.5, (0.13, 0.18, 0.32)), (0.8, (0.20, 0.27, 0.42)),
                        (1.0, (0.30, 0.37, 0.52))])
    warp_c = lerp(warp_c, col((0.36, 0.42, 0.55)), ss(0.35, 1.0, fade[..., 0]) * 0.3)
    weft_c = ramp(hj[j] * 0.5 + fuzz[..., 1] * 0.5, [(0, (0.46, 0.49, 0.53)), (1, (0.58, 0.60, 0.63))])
    base = np.where(wt[..., None], warp_c, weft_c)
    base *= (0.9 + 0.15 * fuzz[..., 0])[..., None]
    h = h * (0.85 + 0.15 * slub[..., 1]) + 0.05 * fuzz[..., 2]
    h = blur(h, 0.5)
    cav = cavity(h, [(1.5, 0.6), (4, 0.4)], 2.5)
    base *= (0.8 + 0.2 * cav)[..., None]
    base = blur(base, 0.6)
    rough = 0.86 + 0.04 * fuzz[..., 1]
    return dict(albedo=base, height=h, nstr=3.5, rough=rough, metal=0, ao=0.75 + 0.25 * blur(cav, 1.5), nblur=0.8)


def m_leather():
    mid = noise(6, 5, 0.6, seed=1401)
    fine = noise(150, 3, 0.6, seed=1402)
    big = noise(2, 4, 0.5, seed=1403)
    e = edge(70, seed=1404, rand=1.0)
    ew = warp(e, (fine[..., 0] - 0.5) * 2.5, (fine[..., 1] - 0.5) * 2.5)
    peb = ss(0.0, 0.2, ew) ** 0.5 * (0.6 + 0.4 * mid[..., 0])
    # flex creases: thin, roughly parallel lines across the vamp, fading in and out
    cr = noise(1, 3, 0.45, an=(0.8, 10), seed=1405)
    crease = np.zeros((N, N), np.float32)
    for k in range(2):
        ln = 1 - np.abs(2 * cr[..., k] - 1)
        crease = np.maximum(crease, ss(0.95, 0.995, ln) * ss(0.5, 0.7, mid[..., 1 + k]))
    h = 0.3 * peb + 0.15 * mid[..., 2] + 0.04 * fine[..., 2] - 0.35 * crease
    base = ramp(mid[..., 2] * 0.5 + big[..., 0] * 0.5, [
        (0.0, (0.17, 0.11, 0.07)), (0.5, (0.25, 0.16, 0.10)), (1.0, (0.32, 0.21, 0.13))])
    base *= (0.92 + 0.12 * fine[..., 0])[..., None]
    hiup = ss(0.6, 1.0, peb)
    base = lerp(base, base * 1.15, hiup * 0.4)
    base = lerp(base, base * 0.82, crease)
    scuff = ss(0.72, 0.9, big[..., 1]) * ss(0.4, 0.7, fine[..., 1])
    base = lerp(base, base * 1.35 + 0.02, scuff * 0.35)
    cav = cavity(h, [(1.5, 0.5), (6, 0.5)], 3.0)
    base *= (0.7 + 0.3 * cav)[..., None]
    rough = 0.5 - 0.1 * hiup + 0.25 * crease + 0.15 * scuff + 0.04 * fine[..., 0]
    return dict(albedo=base, height=h, nstr=7, rough=rough, metal=0, ao=cav, nblur=1.0)


def m_skin():
    mid = noise(5, 4, 0.55, seed=1501)
    fine = noise(90, 3, 0.6, seed=1502)
    big = noise(2, 3, 0.5, seed=1503)
    # micro-relief network (polygonal skin lines) and pores
    e = edge(24, seed=1504, rand=1.0)
    ew = warp(e, (mid[..., 0] - 0.5) * 8, (mid[..., 1] - 0.5) * 8)
    lines = 1 - ss(0.0, 0.05, ew)
    p = vor(80, seed=1505)
    pr = 0.12 + 0.1 * p[..., 2]
    pore = ss(pr, pr * 0.4, p[..., 0]) * (p[..., 1] < 0.7)
    h = 0.5 + 0.1 * mid[..., 2] + 0.05 * fine[..., 0] - 0.12 * lines - 0.2 * pore
    h = blur(h, 0.8)
    # pale warm neutral: the renderer multiplies a skin tone on top
    base = ramp(mid[..., 1] * 0.6 + big[..., 0] * 0.4, [
        (0.0, (0.895, 0.825, 0.79)), (0.5, (0.91, 0.84, 0.80)), (1.0, (0.925, 0.86, 0.815))])
    red = ss(0.55, 0.85, big[..., 1] * 0.6 + mid[..., 2] * 0.4)
    base = lerp(base, base * col((1.0, 0.965, 0.955)), red * 0.5)
    base *= (0.98 + 0.04 * fine[..., 1])[..., None]
    base = lerp(base, base * col((0.9, 0.84, 0.82)), pore * 0.5)
    base = lerp(base, base * 0.95, lines * 0.5)
    base = blur(base, 0.6)
    cav = cavity(h, [(1.5, 0.6), (5, 0.4)], 2.0)
    rough = 0.5 + 0.08 * fine[..., 2] + 0.2 * pore + 0.05 * lines
    return dict(albedo=base, height=h, nstr=4, rough=rough, metal=0, ao=0.6 + 0.4 * cav)


def m_hair():
    s1 = noise(60, 3, 0.6, an=(1, 0.025), seed=1601)
    s2 = noise(160, 3, 0.6, an=(1, 0.02), seed=1602)
    clump = noise(10, 3, 0.5, an=(1, 0.08), seed=1603)
    wav = noise(2, 3, 0.5, seed=1604)
    # gentle flow: bend the strands sideways with a slow field
    dx = (wav[..., 0] - 0.5) * 24
    a = warp(s1, dx, 0)
    b = warp(s2, dx, 0)
    c = warp(clump, dx, 0)
    strand = 0.5 * a[..., 0] + 0.35 * b[..., 0] + 0.15 * c[..., 0]
    h = 0.6 * strand + 0.4 * c[..., 1]
    h = blur_aniso(h, 0.5, 2.0)
    gaps = ss(0.25, 0.05, strand)
    g = 0.42 + 0.3 * (strand - 0.5) + 0.12 * (c[..., 2] - 0.5) + 0.08 * (b[..., 1] - 0.5)
    base = np.stack([g * 1.0, g * 0.97, g * 0.94], -1)
    base *= (1 - 0.5 * gaps)[..., None]
    cav = cavity(h, [(1.5, 0.5), (5, 0.5)], 2.5)
    rough = 0.38 + 0.2 * (1 - strand) + 0.1 * c[..., 0]
    return dict(albedo=base, height=h, nstr=6, rough=rough, metal=0, ao=cav * (1 - 0.3 * gaps))


def _disk(S, cx, cy, r):
    x0, x1 = max(int(cx - r - 1), 0), min(int(cx + r + 2), S)
    y0, y1 = max(int(cy - r - 1), 0), min(int(cy + r + 2), S)
    yy, xx = np.mgrid[y0:y1, x0:x1].astype(np.float32)
    return (slice(y0, y1), slice(x0, x1)), np.hypot(xx - cx, yy - cy) < r


def m_leaves():
    S = 2 * N
    rng = np.random.default_rng(1701)
    alb = np.zeros((S, S, 3), np.float32)
    alpha = np.zeros((S, S), np.float32)
    hgt = np.zeros((S, S), np.float32)
    nrm_img = np.zeros((S, S, 3), np.float32)
    nrm_img[..., 2] = 1
    ao = np.ones((S, S), np.float32)
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    mot = noise(12, 4, 0.6, seed=1702)
    mot = np.repeat(np.repeat(mot, 2, 0), 2, 1)
    Q = S // 2
    for q in range(4):
        ox, oy = (q % 2) * Q, (q // 2) * Q
        # twig from the bottom centre of the cell, curving up
        base_pt = np.array([ox + Q * (0.45 + 0.1 * rng.random()), oy + Q * 0.97])
        ang0 = -np.pi / 2 + rng.normal(0, 0.15)
        pts = [base_pt]
        a = ang0
        L = Q * 0.56
        steps = 400
        for k in range(steps):
            a += rng.normal(0, 0.008)
            pts.append(pts[-1] + np.array([np.cos(a), np.sin(a)]) * L / steps)
        pts = np.array(pts)
        # draw twig
        for k in range(len(pts)):
            w = 7 * (1 - k / len(pts)) + 2.5
            win, m = _disk(S, pts[k, 0], pts[k, 1], w)
            alpha[win][m] = 1
            alb[win][m] = (0.30, 0.24, 0.16)
            hgt[win][m] = 0.2
            nx = (xx[win][m] - pts[k, 0]) / w
            nrm_img[win][m] = np.stack([nx * 0.8, np.zeros_like(nx), np.sqrt(np.clip(1 - 0.64 * nx * nx, 0, 1))], -1)
        nl = int(rng.integers(10, 14))
        leaf_list = []
        for li in range(nl):
            s = 0.1 + 0.88 * (li + rng.random() * 0.6) / nl
            k = min(int(s * steps), steps)
            p0 = pts[k]
            side = 1 if li % 2 == 0 else -1
            la = ang0 + side * (0.45 + 0.6 * rng.random()) + rng.normal(0, 0.15)
            size = Q * (0.27 + 0.12 * rng.random()) * (0.7 + 0.3 * s)
            if li == nl - 1:  # terminal leaf, kept inside the cell
                la, p0, size = ang0 + rng.normal(0, 0.1), pts[-1], Q * 0.28
            leaf_list.append((rng.random(), p0, la, size, rng.random(), rng.random()))
        leaf_list.sort(key=lambda t: t[0])
        for z, p0, la, size, tone, fold in leaf_list:
            petiole = size * 0.12
            ca, sa = np.cos(la), np.sin(la)
            # petiole
            for t in np.linspace(0, 1, 30):
                c0 = p0 + np.array([ca, sa]) * petiole * t
                win, m = _disk(S, c0[0], c0[1], 3.0)
                alpha[win][m] = 1
                alb[win][m] = (0.34, 0.36, 0.16)
            c = p0 + np.array([ca, sa]) * petiole
            x0, x1 = int(max(ox, c[0] - size * 1.2)), int(min(ox + Q, c[0] + size * 1.2))
            y0, y1 = int(max(oy, c[1] - size * 1.2)), int(min(oy + Q, c[1] + size * 1.2))
            if x1 <= x0 or y1 <= y0:
                continue
            sx = xx[y0:y1, x0:x1] - c[0]
            sy = yy[y0:y1, x0:x1] - c[1]
            s_ = (sx * ca + sy * sa) / size  # along midrib 0..1
            t_ = (-sx * sa + sy * ca) / size  # across
            bendc = 0.12 * (fold - 0.5) * s_ ** 2
            t2 = t_ - bendc
            half = 0.30 * np.clip(s_, 0, 1) ** 0.55 * np.clip(1 - s_, 0, 1) ** 0.9 * 1.6
            serr = 1 + 0.025 * np.abs(np.sin(s_ * (38 + 20 * fold)))
            inside = (s_ > 0) & (s_ < 1) & (np.abs(t2) < half * serr)
            if not inside.any():
                continue
            tt = np.where(half > 1e-4, t2 / np.maximum(half, 1e-4), 0)
            # veins: midrib + lateral veins angled toward the tip
            mid_v = ss(0.016, 0.0, np.abs(t2)) * (1 - s_ * 0.5)
            lat_phase = (s_ - np.abs(t2) * 1.1) * 10
            lat = ss(0.1, 0.0, np.abs(lat_phase - np.round(lat_phase))) * ss(0.015, 0.06, np.abs(t2)) * (
                1 - np.abs(tt) ** 2) * 0.8
            veins = np.clip(mid_v + lat, 0, 1)
            leaf_c = ramp(np.full(s_.shape, tone), [(0.0, (0.16, 0.28, 0.07)), (0.4, (0.22, 0.36, 0.09)),
                                                    (0.8, (0.30, 0.42, 0.12)), (1.0, (0.42, 0.46, 0.15))])
            mt = mot[y0:y1, x0:x1]
            leaf_c *= (0.82 + 0.3 * mt[..., 0])[..., None]
            leaf_c = lerp(leaf_c, leaf_c * col((1.3, 1.15, 0.8)), ss(0.55, 1.0, np.abs(tt)) * 0.35 * mt[..., 1])
            leaf_c = lerp(leaf_c, leaf_c * 1.3 + col((0.06, 0.06, 0.0)), veins * 0.75)
            # dry brown tip on a few leaves
            if tone > 0.85:
                leaf_c = lerp(leaf_c, col((0.42, 0.30, 0.14)), ss(0.7, 1.0, s_ + 0.2 * mt[..., 2]))
            # surface: folded along the midrib, veins pressed in
            lh = 0.6 + 0.25 * (1 - np.abs(tt)) - 0.1 * veins + z * 0.2
            nx_ = tt * 0.22
            tx = -sa * nx_
            ty = ca * nx_
            nvec = np.stack([tx, -ty, np.ones_like(tx)], -1)
            nvec /= np.linalg.norm(nvec, axis=-1, keepdims=True)
            sub_a = alpha[y0:y1, x0:x1]
            sub_ao = ao[y0:y1, x0:x1]
            # what's under a new leaf gets shadowed
            sub_ao[inside] = 1.0
            alb[y0:y1, x0:x1][inside] = leaf_c[inside]
            hgt[y0:y1, x0:x1][inside] = lh[inside]
            nrm_img[y0:y1, x0:x1][inside] = nvec[inside]
            sub_a[inside] = 1
        # contact darkening where leaves overlap lower layers: approximate from height discontinuities
    # AO from height (leaves above cast onto those below)
    ao2 = np.clip(1 - 2.0 * np.clip(blur(hgt, 10) - hgt, 0, None), 0, 1)
    ao = ao * (0.55 + 0.45 * ao2) * alpha + (1 - alpha)
    # vein/detail height to normals
    dn = normal_from_height(blur(hgt, 1.0), 6)
    nrm_img = nrm_img + np.stack([dn[..., 0], dn[..., 1], np.zeros_like(hgt)], -1)
    nrm_img /= np.linalg.norm(nrm_img, axis=-1, keepdims=True)
    # downsample 2x
    alpha_d = _down2(alpha)
    alb_d = _down2(alb * alpha[..., None]) / np.maximum(alpha_d, 1e-4)[..., None]
    nrm_d = _down2(nrm_img)
    nrm_d /= np.linalg.norm(nrm_d, axis=-1, keepdims=True)
    ao_d = _down2(ao)
    # bleed colour under transparent texels so mip/filtering doesn't halo
    m = (alpha_d > 0.01).astype(np.float32)
    filled = alb_d * m[..., None]
    wsum = m.copy()
    acc_c, acc_w = filled.copy(), wsum.copy()
    for r in (2, 4, 8, 16, 32):
        bc = blur(filled, r)
        bw = blur(wsum, r)
        need = acc_w < 0.5
        est = bc / np.maximum(bw, 1e-6)[..., None]
        ok = (bw > 1e-3) & need
        acc_c[ok] = est[ok]
        acc_w[ok] = 1
    acc_c[acc_w < 0.5] = col((0.2, 0.3, 0.1))
    alb_out = np.where(m[..., None] > 0, alb_d, acc_c)
    nrm_out = np.where(alpha_d[..., None] > 0.01, nrm_d, col((0, 0, 1)))
    rough = 0.55 - 0.1 * (1 - ao_d)
    rough = np.where(alpha_d > 0.01, rough, 0.6)
    return dict(albedo=alb_out, alpha=alpha_d, normal=nrm_out, rough=rough, metal=0, ao=ao_d, height=None)


RECIPES = {k: globals()["m_" + k] for k in SETS}


def build(name):
    r = RECIPES[name]()
    alb = np.clip(r["albedo"], 0, 1)
    if r.get("normal") is not None:
        nm = r["normal"]
    else:
        nm = normal_from_height(blur(r["height"].astype(np.float32), r.get("nblur", 0.6)), r["nstr"])
    ao = np.broadcast_to(np.clip(np.asarray(r["ao"], np.float32), 0, 1), (N, N)).astype(np.float32)
    rough = np.broadcast_to(np.clip(np.asarray(r["rough"], np.float32), 0.02, 1), (N, N)).astype(np.float32)
    if r.get("alpha") is None:  # ORM is read at low frequency; keep it smooth (and small)
        ao = blur(ao, 0.8)
        rough = blur(rough, 1.0)
    metal = np.broadcast_to(np.clip(np.asarray(r["metal"], np.float32), 0, 1), (N, N))
    to8 = lambda a: np.clip(np.round(a * 255), 0, 255).astype(np.uint8)
    if r.get("alpha") is not None:
        a8 = np.concatenate([to8(alb), to8(r["alpha"])[..., None]], -1)
    else:
        a8 = to8(alb)
    os.makedirs(os.path.join(WORK, name), exist_ok=True)
    np.save(os.path.join(WORK, name, "albedo.npy"), a8)
    np.save(os.path.join(WORK, name, "normal.npy"), to8(nm * 0.5 + 0.5))
    np.save(os.path.join(WORK, name, "orm.npy"), to8(np.stack([ao, rough, metal], -1)))


# ---------------------------------------------------------------------------------------------------------------
# encode (system python3 with Pillow): WebP, 512 downscale, manifest, contact sheet
# ---------------------------------------------------------------------------------------------------------------


def encode_main(names, sheet):
    from PIL import Image, ImageDraw

    for name in names:
        q = dict(QUALITY["default"], **QUALITY.get(name, {}))
        for mp in ("albedo", "normal", "orm"):
            a = np.load(os.path.join(WORK, name, mp + ".npy"))
            im = Image.fromarray(a)
            for sz, lab in ((1024, "1k"), (512, "512")):
                d = os.path.join(OUT, name, lab)
                os.makedirs(d, exist_ok=True)
                if sz != a.shape[0]:
                    if mp == "normal":
                        f = np.asarray(im.resize((sz, sz), Image.LANCZOS), np.float32) / 127.5 - 1
                        f /= np.maximum(np.linalg.norm(f, axis=-1, keepdims=True), 1e-6)
                        out = Image.fromarray(np.clip(np.round((f + 1) * 127.5), 0, 255).astype(np.uint8))
                    elif a.shape[-1] == 4:
                        # colour is already bled under the transparent texels, so RGB and A resize separately
                        rgb = np.asarray(Image.fromarray(a[..., :3]).resize((sz, sz), Image.LANCZOS))
                        al = np.asarray(Image.fromarray(a[..., 3]).resize((sz, sz), Image.LANCZOS))
                        out = Image.fromarray(np.concatenate([rgb, al[..., None]], -1))
                    else:
                        out = im.resize((sz, sz), Image.LANCZOS)
                else:
                    out = im
                kw = dict(quality=q[mp] - (3 if sz == 512 else 0), method=6)  # 512 is the far/low tier
                if mp != "albedo" or a.shape[-1] != 4:
                    kw["exact"] = False
                else:
                    kw["exact"] = True
                    kw["alpha_quality"] = 90
                out.save(os.path.join(d, mp + ".webp"), "WEBP", **kw)
    man = {"version": 1, "sets": {}}
    for k, (sc, tint, alpha) in SETS.items():
        man["sets"][k] = {"scale": sc, "tint": tint, "sizes": ["1k", "512"], "alpha": alpha,
                          "tileable": not alpha}
    with open(os.path.join(OUT, "manifest.json"), "w") as f:
        json.dump(man, f, indent=2)
        f.write("\n")
    tot = {}
    for lab in ("1k", "512"):
        t = 0
        for k in SETS:
            for mp in ("albedo", "normal", "orm"):
                p = os.path.join(OUT, k, lab, mp + ".webp")
                if os.path.exists(p):
                    t += os.path.getsize(p)
        tot[lab] = t
    print("TOTALS", json.dumps(tot))
    if sheet:
        # contact sheet: each set's albedo tiled 2x2 (256 px), its normal and its ORM
        cell = 256
        rows = [k for k in SETS if os.path.exists(os.path.join(OUT, k, "512", "albedo.webp"))]
        W = cell * 4
        H = (cell + 18) * len(rows)
        sh = Image.new("RGB", (W, H), (30, 30, 30))
        dr = ImageDraw.Draw(sh)
        for r, k in enumerate(rows):
            y = r * (cell + 18)
            al = Image.open(os.path.join(OUT, k, "512", "albedo.webp")).convert("RGBA")
            bg = Image.new("RGBA", al.size, (120, 150, 190, 255))
            alc = Image.alpha_composite(bg, al).convert("RGB")
            tile = Image.new("RGB", (1024, 1024))
            src = alc.resize((512, 512))
            for i in range(2):
                for j in range(2):
                    tile.paste(src, (i * 512, j * 512))
            sh.paste(tile.resize((cell * 2, cell * 2), Image.LANCZOS).crop((0, 0, cell * 2, cell)), (0, y + 18))
            nm = Image.open(os.path.join(OUT, k, "512", "normal.webp")).convert("RGB").resize((cell, cell))
            sh.paste(nm, (cell * 2, y + 18))
            om = Image.open(os.path.join(OUT, k, "512", "orm.webp")).convert("RGB").resize((cell, cell))
            sh.paste(om, (cell * 3, y + 18))
            dr.text((4, y + 3), f"{k}  (albedo 2x2 top half | normal | orm)", fill=(230, 230, 230))
        sh.save(sheet)


def main():
    global B
    args = sys.argv[1:]
    if "--encode" in args:
        i = args.index("--encode")
        names = args[i + 1].split(",")
        sheet = args[i + 2] if len(args) > i + 2 and args[i + 2] != "-" else None
        encode_main(names, sheet)
        return
    names = list(SETS)
    sheet = "-"
    if "--sets" in args:
        names = args[args.index("--sets") + 1].split(",")
    if "--sheet" in args:
        sheet = args[args.index("--sheet") + 1]
    B = Baker()
    for name in names:
        build(name)
        print("built", name, "bakes so far", B.count, flush=True)
    subprocess.run(["python3", os.path.abspath(__file__), "--encode", ",".join(names), sheet], check=True)


if __name__ == "__main__":
    main()
