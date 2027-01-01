"""Blender pass over the SCULTA player: smooth head, face and hair, a smoother body.

The player is modelled in sculta/player.sculta (parts, pivots, clothes, materials). SCULTA's union + decimate
leaves the head and hair faceted, so this script rebuilds them as smooth surfaces and smooths the soft parts of
the body, keeping every node name, pivot and material name that src/village/player.js relies on:
  - player_head: the skull (an oval-to-round face with fuller cheeks, a soft wide jaw, a short rounded chin, a
    soft brow ridge, eye sockets and cheekbones), the neck (material skin) and ears (skin_ear), a broad nose with its
    nostril wings (skin_nose: player.js lets light through it) and tapered hair locks with fine wisps over a
    smooth base (hair; the base sinks under the skin where it lies close to it). The piercings (metal_fine) are
    kept from SCULTA and settled onto the new surface. The face decal is still drawn at runtime by player.js
    (rays along -z in head space onto the skin), so the face front stays where it was: chin at y 0.05, eyes
    0.150, brows 0.170.
  - jacket, sleeves, trousers, tee and hands: one Catmull-Clark step, then decimated back to about their
    SCULTA triangle count, so silhouettes follow a smooth surface; zips, flaps, piping, soles, boots and laces
    keep SCULTA's hard geometry. Folds are not modelled (player.js shades wrinkles at the elbows and knees).

Regenerate (Blender 4.5 LTS, either the blender binary or the `bpy` wheel from PyPI on Python 3.11;
the result is about 24k triangles and 120 KB):
  npx --no-install sculta eval --strict --scene --out /tmp/bl/player.raw.glb sculta/player.sculta
  blender -b --python-exit-code 1 --python scripts/blender/player.py -- /tmp/bl/player.raw.glb /tmp/bl/player.blend.glb
    (or: python3.11 scripts/blender/player.py -- in.glb out.glb, with `pip install bpy==4.5.*`)
  npx --no-install gltfpack -i /tmp/bl/player.blend.glb -o assets/models/player.glb -cc -kn -km
assets/models/player.glb is committed; scripts/build-models.mjs copies it to public/models/ instead of building
sculta/player.sculta (Blender can't run on Vercel). Everything here is procedural: a rerun gives the same shapes
(the bytes may differ a little, from the decimate step).

Coordinates: Blender is Z-up with the front at -Y, as in SCULTA ("S" space below: the head was built with the
chin at z 1.50 and moved up 0.055); the glTF exporter turns it into three.js's Y-up, front +Z.
"""

import math
import os
import sys

import bpy  # noqa: I001 (first: it makes bmesh and mathutils importable when run as the bpy module)
import bmesh
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

argv = sys.argv[sys.argv.index('--') + 1 :] if '--' in sys.argv else []
SRC = argv[0] if argv else '/tmp/bl/player.raw.glb'
OUT = argv[1] if len(argv) > 1 else '/tmp/bl/player.blend.glb'

PIVOT = Vector((0.0, 0.0, 1.505))  # player_head's origin (the neck joint)
S_UP = 0.055  # the SCULTA head was built 0.055 lower


def S(x, y, z):
    """SCULTA head space -> player_head local space."""
    return Vector((x, y, z + S_UP - PIVOT.z))


# ---------------------------------------------------------------------------------------------- helpers
def smoothstep(a, b, x):
    t = min(1.0, max(0.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def catmull(rows, z):
    """Cubic (Catmull-Rom) interpolation of the columns of rows [(z, v1, v2, ...)] at z."""
    zs = [r[0] for r in rows]
    if z <= zs[0]:
        return list(rows[0][1:])
    if z >= zs[-1]:
        return list(rows[-1][1:])
    i = max(k for k in range(len(zs) - 1) if zs[k] <= z)
    p0 = rows[max(i - 1, 0)]
    p1 = rows[i]
    p2 = rows[i + 1]
    p3 = rows[min(i + 2, len(rows) - 1)]
    t = (z - p1[0]) / (p2[0] - p1[0])
    out = []
    for c in range(1, len(p1)):
        # non-uniform spacing: tangents from neighbouring slopes, scaled to this interval (a monotone-ish Hermite)
        h = p2[0] - p1[0]
        m1 = (p2[c] - p0[c]) / (p2[0] - p0[0]) * h if p2[0] != p0[0] else 0.0
        m2 = (p3[c] - p1[c]) / (p3[0] - p1[0]) * h if p3[0] != p1[0] else 0.0
        t2 = t * t
        t3 = t2 * t
        out.append((2 * t3 - 3 * t2 + 1) * p1[c] + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * p2[c] + (t3 - t2) * m2)
    return out


def spow(v, e):
    return math.copysign(abs(v) ** e, v)


def ring_surface(name, rings, nu, zs, section, close_bottom=True, close_top=True):
    """A closed surface of revolution-like rings: section(z, params, t) -> Vector for t in [0, 2pi)."""
    bm = bmesh.new()
    grid = []
    for z in zs:
        prm = catmull(rings, z)
        grid.append([bm.verts.new(section(z, prm, 2 * math.pi * j / nu)) for j in range(nu)])
    for a, b in zip(grid, grid[1:]):
        for j in range(nu):
            bm.faces.new((a[j], a[(j + 1) % nu], b[(j + 1) % nu], b[j]))
    if close_bottom:
        c = sum((v.co for v in grid[0]), Vector()) / nu
        c.z -= 0.0008
        p = bm.verts.new(c)
        for j in range(nu):
            bm.faces.new((grid[0][(j + 1) % nu], grid[0][j], p))
    if close_top:
        c = sum((v.co for v in grid[-1]), Vector()) / nu
        c.z += 0.0006
        p = bm.verts.new(c)
        for j in range(nu):
            bm.faces.new((grid[-1][j], grid[-1][(j + 1) % nu], p))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    return me


def new_obj(name, me):
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def shade_smooth(me):
    for p in me.polygons:
        p.use_smooth = True


def ellipsoid(name, radii, segs, rings, rot=None, at=(0, 0, 0)):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=1.0)
    bmesh.ops.scale(bm, vec=Vector(radii), verts=bm.verts)
    if rot is not None:
        bmesh.ops.rotate(bm, cent=Vector(), matrix=rot, verts=bm.verts)
    bmesh.ops.translate(bm, vec=Vector(at), verts=bm.verts)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    return me


def mesh_from_bm(name, bm):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    return me


def apply_modifiers(ob):
    dg = bpy.context.evaluated_depsgraph_get()
    ev = ob.evaluated_get(dg)
    me = bpy.data.meshes.new_from_object(ev, depsgraph=dg)
    ob.modifiers.clear()
    old = ob.data
    ob.data = me
    if old.users == 0:
        bpy.data.meshes.remove(old)


def tri_count(me):
    return sum(len(p.vertices) - 2 for p in me.polygons)


def join_into(target, pieces):
    """Join meshes (in target-local coordinates) into target, keeping material slots by name."""
    bm = bmesh.new()
    bm.from_mesh(target.data)
    names = [m.name for m in target.data.materials]
    for me, mat in pieces:
        if mat.name not in names:
            target.data.materials.append(mat)
            names.append(mat.name)
        idx = names.index(mat.name)
        tmp = bmesh.new()
        tmp.from_mesh(me)
        for f in tmp.faces:
            f.material_index = idx
            f.smooth = True
        tmp.to_mesh(me)
        tmp.free()
        bm.from_mesh(me)  # appends
        bpy.data.meshes.remove(me)
    bm.to_mesh(target.data)
    bm.free()


# ---------------------------------------------------------------------------------------------- scene
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)
objs = {o.name: o for o in bpy.data.objects}
head = objs['player_head']
MAT = {m.name: m for m in bpy.data.materials}
# the ears get their own skin material, so player.js can let light through them (and only them)
MAT['skin_ear'] = MAT['skin'].copy()
MAT['skin_ear'].name = 'skin_ear'
assert head.location == PIVOT, head.location

# SCULTA's skin, to seat the piercings on the new face as they sat on the old one
bm = bmesh.new()
bm.from_mesh(head.data)
_skin = head.data.materials.find('skin')
old_skin = bm.copy()
bmesh.ops.delete(old_skin, geom=[f for f in old_skin.faces if f.material_index != _skin], context='FACES')
OLD_SKIN = BVHTree.FromBMesh(old_skin)
old_skin.free()
# keep only the piercings from SCULTA's head; everything else is rebuilt
keep = head.data.materials.find('metal_fine')
bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.material_index != keep], context='FACES')
bm.to_mesh(head.data)
bm.free()

# ---------------------------------------------------------------------------------------------- skull
# rings in S space: (z, rx half-width, y0 the y of the widest point, df depth in front of it, db behind it,
# e the section's squareness: 2 = ellipse, more = fuller cheeks / flatter face front). Built after the
# owner's photo: an oval-to-round face, broad at the cheeks, a soft fairly wide jaw tapering to a short
# rounded chin, a rounded cranium. The front stays where SCULTA had it, so the face decal still fits.
SKULL = [
    (1.4990, 0.010, -0.0745, 0.006, 0.006, 2.0),
    (1.5012, 0.027, -0.0705, 0.0145, 0.016, 2.0),
    (1.5065, 0.045, -0.0635, 0.0255, 0.031, 2.05),
    (1.5175, 0.0595, -0.0505, 0.0435, 0.051, 2.15),
    (1.5335, 0.0688, -0.0335, 0.0625, 0.069, 2.2),
    (1.5530, 0.0748, -0.0170, 0.0795, 0.083, 2.3),
    (1.5770, 0.0779, -0.0060, 0.0905, 0.091, 2.2),
    (1.6030, 0.0786, 0.0000, 0.0965, 0.097, 2.15),
    (1.6330, 0.0790, 0.0040, 0.0990, 0.100, 2.1),
    (1.6630, 0.0776, 0.0080, 0.0965, 0.098, 2.1),
    (1.6890, 0.0690, 0.0100, 0.0860, 0.087, 2.05),
    (1.7070, 0.0510, 0.0100, 0.0645, 0.064, 2.0),
    (1.7195, 0.0280, 0.0100, 0.0365, 0.035, 2.0),
    (1.7250, 0.0060, 0.0100, 0.0090, 0.008, 2.0),
]


def skull_section(z, prm, t):
    rx, y0, df, db, e = prm
    c, s = math.cos(t), math.sin(t)
    front = s < 0
    ex = 2.0 / (e if front else 2.0 + (e - 2.0) * 0.5)
    x = rx * spow(c, ex)
    y = y0 + (df if front else db) * spow(s, ex)
    # soft brow ridge: a slight lift across the brows (S z ~1.62), fading out to the temples
    if front:
        k = math.exp(-(((z - 1.622) / 0.010) ** 2)) * max(0.0, 1 - (x / 0.062) ** 2)
        y -= 0.0022 * k * (-s)
        # fuller cheeks: a soft swell low on the cheeks, toward the sides
        ck = math.exp(-(((z - 1.566) / 0.022) ** 2)) * math.exp(-(((abs(x) - 0.058) / 0.020) ** 2))
        x += math.copysign(0.0022 * ck, x)
        y -= 0.0016 * ck
        # realistic relief: eye sockets (deepest toward the nose and under the brow, the eyeball's curve left
        # in the middle), cheekbones below and out from them, a soft dip at the temples
        ax = abs(x)
        sock = math.exp(-(((ax - 0.029) / 0.0155) ** 2) - ((z - 1.6035) / 0.0105) ** 2)
        ball = math.exp(-(((ax - 0.0318) / 0.0085) ** 2) - ((z - 1.5996) / 0.0042) ** 2)
        cheek = math.exp(-(((ax - 0.046) / 0.016) ** 2) - ((z - 1.578) / 0.009) ** 2)
        temple = math.exp(-(((ax - 0.07) / 0.01) ** 2) - ((z - 1.615) / 0.014) ** 2)
        y += 0.0042 * sock - 0.0022 * ball - 0.0016 * cheek
        x -= math.copysign(0.0018 * temple, x)
    return S(x, y, z)


def zsamples(z0, z1, n, ends=0.55):
    """Ring heights, denser near both ends (the chin and the crown curve fastest)."""
    out = []
    for i in range(n):
        u = i / (n - 1)
        w = u - ends * math.sin(2 * math.pi * u) / (2 * math.pi)
        out.append(z0 + (z1 - z0) * w)
    return out


# fine enough for the eye sockets: rings every ~5 mm, denser at the chin and the crown
skull_me = ring_surface('skull', SKULL, 52, zsamples(1.4990, 1.7250, 40), skull_section)

# neck: a soft taper from the collar up into the head (closed, hidden ends)
NECK = [(1.390, 0.064, 0.006), (1.47, 0.062, 0.006), (1.545, 0.060, 0.004)]
neck_me = ring_surface(
    'neck', NECK, 24, zsamples(1.390, 1.545, 5, 0.0),
    lambda z, prm, t: S(prm[0] * math.cos(t), prm[1] + prm[0] * math.sin(t) * 0.97, z),
)

# ears: thin ellipsoids tilted back, cupped on the outside (it reads as a soft C)
ears = []
for side in (1, -1):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=14, v_segments=9, radius=1.0)
    for v in bm.verts:
        x, y, z = v.co
        # cup: the outer face's middle pushed in, keeping the rim
        if x > 0:
            r2 = y * y + z * z
            x = x - 0.55 * x * max(0.0, 1 - r2 * 1.6)
        v.co = Vector((x * 0.011, y * 0.020, z * 0.030))
    if side < 0:
        bmesh.ops.scale(bm, vec=Vector((-1, 1, 1)), verts=bm.verts)
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
    bmesh.ops.rotate(bm, cent=Vector(), matrix=Matrix.Rotation(math.radians(-20 * side), 3, 'Z'), verts=bm.verts)
    bmesh.ops.rotate(bm, cent=Vector(), matrix=Matrix.Rotation(math.radians(-8), 3, 'X'), verts=bm.verts)
    bmesh.ops.translate(bm, vec=S(0.0770 * side, 0.014, 1.587), verts=bm.verts)
    ears.append(mesh_from_bm('ear', bm))

# nose: after the owner's photo, a fairly broad nose with a low bridge and a wide, rounded tip, and the nostril
# wings as soft swellings either side of it; one smooth shell sitting on the face (skin_nose). Rings: (z,
# half-width, front y, back y).
NOSE = [
    (1.5535, 0.0060, -0.0930, -0.0890),
    (1.5560, 0.0118, -0.1000, -0.0885),
    (1.5600, 0.0140, -0.1046, -0.0885),
    (1.5645, 0.0124, -0.1062, -0.0890),
    (1.5695, 0.0090, -0.1045, -0.0900),
    (1.5765, 0.0062, -0.1012, -0.0910),
    (1.5865, 0.0048, -0.0986, -0.0920),
    (1.5980, 0.0040, -0.0964, -0.0920),
    (1.6060, 0.0022, -0.0948, -0.0920),
]


def nose_section(z, prm, t):
    rx, yf, yb = prm
    c, s = math.cos(t), math.sin(t)
    y = yb + (yf - yb) * max(0.0, -s) ** 0.6 if s < 0 else yb + 0.001 * s
    return S(rx * c, y, z)


nose_me = ring_surface('nose', NOSE, 16, zsamples(1.5535, 1.6060, 10), nose_section)
# the nostril wings (alae): soft swellings either side of the tip, sitting into the cheek
alae = [ellipsoid('ala', (0.0052, 0.0068, 0.0048), 12, 7, at=S(side * 0.0126, -0.0912, 1.5582)) for side in (1, -1)]


# ---------------------------------------------------------------------------------------------- hair
# The hair shell (S space): close to an ellipsoid round the skull. hp(a, z, d): a point on it at angle a
# (degrees; 0 = front, 90 = his left = +x) and height z, d metres out from it (as in player.sculta).
def hk(z):
    return math.sqrt(abs(1 - ((z - 1.632) / 0.118) ** 2))


def hp(a, z, d):
    ar = math.radians(a)
    return Vector(((0.093 * hk(z) + d) * math.sin(ar), 0.004 - (0.110 * hk(z) + d) * math.cos(ar), z))


def hair_out(p):
    """The hair's own stretch round its centre (wider, taller), then into head space."""
    return S(p.x * 1.05, p.y, (p.z - 1.63) * 1.07 + 1.63)


def shell_normal(p):
    n = Vector((p.x / 0.093**2, (p.y - 0.004) / 0.110**2, (p.z - 1.632) / 0.118**2))
    return n.normalized()


def bez(a, b, c, n):
    return [a * (1 - t) ** 2 + b * 2 * t * (1 - t) + c * t * t for t in (i / n for i in range(n + 1))]


def resample(pts, n):
    """n+1 points evenly spaced along a polyline, then two smoothing passes (ends kept)."""
    acc = [0.0]
    for a, b in zip(pts, pts[1:]):
        acc.append(acc[-1] + (b - a).length)
    L = acc[-1]
    out = []
    k = 0
    for i in range(n + 1):
        s = L * i / n
        while k < len(acc) - 2 and acc[k + 1] < s:
            k += 1
        t = (s - acc[k]) / max(1e-9, acc[k + 1] - acc[k])
        out.append(pts[k].lerp(pts[k + 1], t))
    for _ in range(2):
        out = [out[0]] + [(out[i - 1] + out[i] * 2 + out[i + 1]) / 4 for i in range(1, n)] + [out[-1]]
    return out, L


# lens section: the clump is wide across the head and thin off it, with crisp side edges
SEC = 6
LOCK_SEGS = 9
LOCK_W = 0.8  # the locks a little narrower than the anime clumps were: more of them read as hair
HAIR_TRIS = [0]


GROUP = ['']
SKIP = os.environ.get('HAIR_SKIP', '').split(',')  # debugging: leave out groups of locks


def clump(bm, path, w, t, bend_frac, twist=0.0, sec=SEC):
    """Sweep a tapered lens section (sec sides) along path (S space): full width to the bend, then a long taper to a point."""
    if GROUP[0] in SKIP:
        return
    n = len(path) - 1
    rings = []
    for i, p in enumerate(path):
        s = i / n
        if s <= bend_frac:
            ww = w * (1 - 0.08 * s / max(bend_frac, 1e-6))
        else:
            u = (s - bend_frac) / (1 - bend_frac)
            ww = w * 0.92 * max(0.0, 1 - u**1.7)
        ww = max(ww, w * 0.04) if i < n else 0.0
        tan = (path[min(i + 1, n)] - path[max(i - 1, 0)]).normalized()
        nrm = shell_normal(p)
        nrm = (nrm - tan * nrm.dot(tan)).normalized()
        bi = tan.cross(nrm).normalized()
        if twist:
            ang = twist * s
            bi, nrm = bi * math.cos(ang) + nrm * math.sin(ang), nrm * math.cos(ang) - bi * math.sin(ang)
        th = ww * t * (1.0 if s < 0.85 else 1.0 - (s - 0.85) / 0.15 * 0.5)
        if i == n:
            rings.append([bm.verts.new(hair_out(p))])
            continue
        ring = []
        for j in range(sec):
            a = 2 * math.pi * j / sec
            # a lens: sharp at the sides (a = 0, pi), round over the top and bottom
            cx = math.cos(a)
            cy = math.sin(a) * (1 - abs(cx) ** 2.2 * 0.0)
            off = bi * (ww * cx) + nrm * (th * cy * (1 - cx * cx) ** 0.15)
            ring.append(bm.verts.new(hair_out(p + off)))
        rings.append(ring)
    # root cap (buried in the base anyway, closed so the outline hull is whole)
    bm.faces.new(list(reversed(rings[0])))
    for a, b in zip(rings, rings[1:]):
        if len(b) == 1:
            for j in range(sec):
                bm.faces.new((a[j], a[(j + 1) % sec], b[0]))
        else:
            for j in range(sec):
                bm.faces.new((a[j], a[(j + 1) % sec], b[(j + 1) % sec], b[j]))


def lock(bm, a0, z0, a1, z1, a2, z2, d1, d2, w, t=0.32, twist=0.0, sec=SEC, segs=None):
    A = hp(a0, z0, -0.012)
    B = hp((a0 + a1) / 2, (z0 + z1) / 2, d1 + 0.008)
    C = hp(a1, z1, d1)
    D = hp((a1 + a2) / 2, (z1 + z2) / 2, (d1 + d2) / 2 + 0.006)
    E = hp(a2, z2, d2)
    pts = bez(A, B, C, 6) + bez(C, D, E, 8)[1:]
    l1 = sum((b - a).length for a, b in zip(pts[:7], pts[1:7]))
    path, L = resample(pts, segs or LOCK_SEGS)
    clump(bm, path, w * (LOCK_W if sec == SEC else 1.0), t, min(0.6, l1 / L), twist, sec)


def onshell(p, d):
    """p moved along its direction from the shell's centre onto the shell, then d out along its normal."""
    c = Vector((0.0, 0.004, 1.632))
    q = Vector(p) - c
    lam = 1 / math.sqrt((q.x / 0.093) ** 2 + (q.y / 0.110) ** 2 + (q.z / 0.118) ** 2)
    on = c + q * lam
    return on + shell_normal(on) * d


LIFT = (-0.014, 0.002, 0.003, 0.003, 0.004, 0.007)  # root buried, then lying close over the crown


def lockp(bm, pa, pb, w, t=0.30, twist=0.0, lift=1.0):
    """A lock through SCULTA's crown points, laid onto the shell (SCULTA's stood up in a bun on top)."""
    pa = [onshell(p, d * lift) for p, d in zip(pa, LIFT[:3])]
    pb = [onshell(p, d * lift) for p, d in zip(pb, LIFT[3:])]
    pts = bez(*pa, 6) + bez(*pb, 8)[1:]
    l1 = sum((b - a).length for a, b in zip(pts[:7], pts[1:7]))
    path, L = resample(pts, LOCK_SEGS)
    clump(bm, path, w, t, min(0.6, l1 / L), twist)


hair_bm = bmesh.new()
GROUP[0] = 'fringe'
# the fringe: heavy and choppy, falling almost straight down over the forehead to the brows in clumps of
# uneven length: one dipping between the eyes, the one over his left brow shorter so its outer end shows,
# a second layer of shorter chunks over it for the messy texture
for args in (
    (-60, 1.734, -64, 1.684, -70, 1.598, 0.013, 0.020, 0.031),
    (-46, 1.742, -48, 1.692, -52, 1.614, 0.010, 0.016, 0.033),
    (-32, 1.746, -33, 1.698, -37, 1.628, 0.010, 0.015, 0.033),
    (-19, 1.748, -19, 1.700, -22, 1.634, 0.010, 0.014, 0.034),
    (-6, 1.748, -6, 1.702, -8, 1.626, 0.010, 0.014, 0.032),
    (4, 1.748, 3, 1.702, 1, 1.603, 0.010, 0.013, 0.027),
    (14, 1.748, 14, 1.700, 17, 1.632, 0.010, 0.014, 0.034),
    (27, 1.746, 28, 1.698, 31, 1.638, 0.010, 0.014, 0.034),
    (41, 1.742, 43, 1.694, 47, 1.641, 0.010, 0.015, 0.032),
    (56, 1.734, 60, 1.684, 66, 1.604, 0.013, 0.020, 0.031),
    (-26, 1.746, -27, 1.700, -29, 1.616, 0.008, 0.013, 0.021),
    (20, 1.748, 20, 1.700, 21, 1.620, 0.008, 0.013, 0.021),
    (-40, 1.746, -41, 1.700, -44, 1.646, 0.006, 0.010, 0.028),
    (-13, 1.748, -12, 1.702, -14, 1.642, 0.005, 0.009, 0.028),
    (8, 1.748, 9, 1.702, 10, 1.641, 0.005, 0.009, 0.028),
    (34, 1.746, 36, 1.700, 39, 1.651, 0.006, 0.010, 0.028),
    (50, 1.740, 54, 1.700, 60, 1.655, 0.010, 0.022, 0.025),
    (-52, 1.740, -56, 1.700, -62, 1.651, 0.010, 0.022, 0.025),
):
    lock(hair_bm, *args)
GROUP[0] = 'tufts'
# messy volume on the crown: short tufts lifted off the top, flicking forward and out
for pa, pb, w in (
    ([(0.018, 0.030, 1.735), (0.020, 0.005, 1.758), (0.028, -0.022, 1.758)], [(0.026, -0.018, 1.758), (0.038, -0.044, 1.753), (0.050, -0.062, 1.734)], 0.027),
    ([(-0.024, 0.020, 1.735), (-0.030, 0.000, 1.756), (-0.042, -0.018, 1.754)], [(-0.040, -0.015, 1.755), (-0.056, -0.030, 1.747), (-0.070, -0.040, 1.726)], 0.027),
    ([(0.040, 0.010, 1.728), (0.054, 0.000, 1.747), (0.068, -0.008, 1.741)], [(0.066, -0.007, 1.742), (0.082, -0.014, 1.729), (0.094, -0.018, 1.704)], 0.025),
):
    lockp(hair_bm, pa, pb, w, t=0.26, twist=0.25, lift=1.5)
GROUP[0] = 'top'
# the crown: locks lying over the top from the whorl at the back
for pa, pb, w in (
    ([(-0.0195, 0.0495, 1.7256), (-0.0072, 0.0228, 1.7608), (0.0104, -0.0134, 1.7553)], [(0.0076, -0.0078, 1.7566), (0.0245, -0.0422, 1.7476), (0.0358, -0.0654, 1.7236)], 0.037),
    ([(0.0195, 0.0495, 1.7256), (0.0072, 0.0228, 1.7608), (-0.0104, -0.0134, 1.7553)], [(-0.0076, -0.0078, 1.7566), (-0.0245, -0.0422, 1.7476), (-0.0358, -0.0654, 1.7236)], 0.037),
    ([(-0.0280, 0.0141, 1.7316), (-0.0018, 0.0084, 1.7630), (0.0307, 0.0016, 1.7529)], [(0.0257, 0.0026, 1.7548), (0.0563, -0.0037, 1.7423), (0.0784, -0.0077, 1.7163)], 0.037),
    ([(0.0280, 0.0141, 1.7316), (0.0018, 0.0084, 1.7630), (-0.0307, 0.0016, 1.7529)], [(-0.0257, 0.0026, 1.7548), (-0.0563, -0.0037, 1.7423), (-0.0784, -0.0077, 1.7163)], 0.037),
    ([(-0.0110, -0.0034, 1.7364), (0.0084, 0.0163, 1.7623), (0.0290, 0.0369, 1.7500)], [(0.0258, 0.0337, 1.7519), (0.0475, 0.0550, 1.7390), (0.0640, 0.0716, 1.7136)], 0.037),
    ([(0.0110, -0.0034, 1.7364), (-0.0084, 0.0163, 1.7623), (-0.0290, 0.0369, 1.7500)], [(-0.0258, 0.0337, 1.7519), (-0.0475, 0.0550, 1.7390), (-0.0640, 0.0716, 1.7136)], 0.037),
    ([(-0.0000, -0.0132, 1.7357), (0.0000, 0.0188, 1.7625), (0.0000, 0.0530, 1.7500)], [(0.0000, 0.0476, 1.7520), (0.0000, 0.0880, 1.7367), (0.0000, 0.1113, 1.7072)], 0.039),
):
    lockp(hair_bm, pa, pb, w, t=0.22)
GROUP[0] = 'sides'
# the sides: fuller locks over the temples in front of the ears, shorter ones over the tops of the ears
# (the lower half of each ear shows), and a longer one behind
for args in (
    (68, 1.728, 71, 1.664, 72, 1.598, 0.017, 0.022, 0.032),
    (84, 1.724, 89, 1.660, 90, 1.602, 0.018, 0.026, 0.033),
    (100, 1.722, 105, 1.650, 106, 1.604, 0.018, 0.027, 0.034),
    (118, 1.718, 122, 1.640, 125, 1.574, 0.016, 0.025, 0.034),
    (-68, 1.728, -71, 1.664, -72, 1.600, 0.017, 0.022, 0.032),
    (-84, 1.724, -89, 1.660, -90, 1.602, 0.018, 0.026, 0.033),
    (-100, 1.722, -105, 1.650, -106, 1.604, 0.018, 0.027, 0.034),
    (-118, 1.718, -122, 1.640, -125, 1.576, 0.016, 0.025, 0.034),
):
    lock(hair_bm, *args)
GROUP[0] = 'back'
# the back in two layers: long locks to the nape with flicked tips, shorter ones lying over them
for args in (
    (138, 1.724, 142, 1.620, 146, 1.520, 0.008, 0.016, 0.037),
    (162, 1.728, 164, 1.615, 168, 1.506, 0.008, 0.014, 0.039),
    (184, 1.730, 183, 1.612, 182, 1.500, 0.008, 0.014, 0.039),
    (206, 1.728, 204, 1.615, 198, 1.506, 0.008, 0.014, 0.039),
    (228, 1.724, 224, 1.620, 216, 1.520, 0.008, 0.016, 0.037),
    (150, 1.738, 152, 1.672, 158, 1.588, 0.014, 0.018, 0.035),
    (180, 1.740, 179, 1.670, 176, 1.580, 0.015, 0.019, 0.037),
    (210, 1.738, 208, 1.672, 202, 1.588, 0.014, 0.018, 0.035),
):
    lock(hair_bm, *args)
GROUP[0] = 'wisps'
# fine wisps for a softer, realistic silhouette: thin strands between the fringe's clumps (their tips reaching
# the brows unevenly), along the sides and the nape, and a few flyaways lifted off the crown. Placed by a fixed
# pseudo-random sequence, so a rerun gives the same hair.
_seed = [12345]


def _rnd():
    _seed[0] = (_seed[0] * 16807) % 2147483647
    return _seed[0] / 2147483647


for k in range(24):
    a = -60 + k * 5.2 + (_rnd() - 0.5) * 3.0
    tip = 1.603 + _rnd() * 0.042 - 0.012 * math.exp(-((a / 14) ** 2))
    lock(hair_bm, a, 1.746, a + (_rnd() - 0.5) * 4, 1.70, a * 1.08 + (_rnd() - 0.5) * 6, tip,
         0.012 + _rnd() * 0.004, 0.016 + _rnd() * 0.005, 0.0042 + _rnd() * 0.0022, t=0.5, twist=(_rnd() - 0.5) * 0.8,
         sec=4, segs=8)
for side in (1, -1):
    for k in range(5):
        a = side * (70 + k * 12 + (_rnd() - 0.5) * 4)
        lock(hair_bm, a, 1.728, a + side * 3, 1.66, a + side * (4 + _rnd() * 4), 1.578 + _rnd() * 0.03,
             0.018 + _rnd() * 0.004, 0.024 + _rnd() * 0.004, 0.0045 + _rnd() * 0.002, t=0.5, twist=(_rnd() - 0.5) * 0.8,
             sec=4, segs=8)
for k in range(6):
    a = 146 + k * 14 + (_rnd() - 0.5) * 5
    lock(hair_bm, a, 1.73, a + (_rnd() - 0.5) * 4, 1.62, a + (_rnd() - 0.5) * 8, 1.50 + _rnd() * 0.03,
         0.010 + _rnd() * 0.004, 0.016 + _rnd() * 0.004, 0.005 + _rnd() * 0.002, t=0.5, twist=(_rnd() - 0.5) * 0.8,
         sec=4, segs=8)
for k in range(5):
    a = -60 + k * 30 + (_rnd() - 0.5) * 10
    lock(hair_bm, a + 180, 1.752, a + 180 * (1 - k / 5), 1.764, a * 1.2, 1.742,
         0.004 + _rnd() * 0.004, 0.012 + _rnd() * 0.006, 0.0035 + _rnd() * 0.0015, t=0.5, twist=(_rnd() - 0.5),
         sec=4, segs=8)
bmesh.ops.recalc_face_normals(hair_bm, faces=hair_bm.faces)
locks_me = mesh_from_bm('hair_locks', hair_bm)

# the base: a smooth shell over the skull (in over the tops of the ears, down over the nape), opened at the
# front for the face, with notches over the ears and at the nape
MASS = [
    (1.505, 0.040, 0.033, 0.033),
    (1.525, 0.058, 0.032, 0.042),
    (1.550, 0.075, 0.028, 0.058),
    (1.580, 0.087, 0.019, 0.080),
    (1.605, 0.091, 0.003, 0.104),
    (1.635, 0.094, 0.004, 0.111),
    (1.665, 0.092, 0.007, 0.109),
    (1.690, 0.084, 0.009, 0.100),
    (1.712, 0.067, 0.010, 0.079),
    (1.730, 0.045, 0.011, 0.052),
    (1.743, 0.022, 0.013, 0.025),
    (1.748, 0.005, 0.015, 0.005),
]
cap_me = ring_surface(
    'hair_cap', MASS, 36, zsamples(1.505, 1.748, 18),
    lambda z, prm, t: hair_out(Vector((prm[0] * math.cos(t), prm[1] + prm[2] * math.sin(t), z))),
)
cap = new_obj('hair_cap', cap_me)


def prism(name, pts2d, axis, lo, hi):
    """A prism from a 2D outline: axis 'y' -> pts are (x, z), extruded along y; 'x' -> pts are (y, z)."""
    bm = bmesh.new()
    a = [bm.verts.new(hair_out(Vector((u, lo, v)) if axis == 'y' else Vector((lo, u, v)))) for u, v in pts2d]
    b = [bm.verts.new(hair_out(Vector((u, hi, v)) if axis == 'y' else Vector((hi, u, v)))) for u, v in pts2d]
    bm.faces.new(a)
    bm.faces.new(list(reversed(b)))
    n = len(pts2d)
    for i in range(n):
        bm.faces.new((a[i], b[i], b[(i + 1) % n], a[(i + 1) % n]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return new_obj(name, mesh_from_bm(name, bm))


cutters = [
    prism('faceopen', [(-0.084, 1.40), (0.084, 1.40), (0.084, 1.595), (0.081, 1.628), (0.072, 1.650), (0.056, 1.666),
                       (0.030, 1.676), (0.000, 1.679), (-0.030, 1.676), (-0.056, 1.666), (-0.072, 1.650),
                       (-0.081, 1.628), (-0.084, 1.595)], 'y', -0.3, -0.010),
    prism('notch1', [(-0.062, 1.47), (-0.030, 1.47), (-0.046, 1.530)], 'y', 0.0, 0.3),
    prism('notch2', [(-0.014, 1.47), (0.014, 1.47), (0.000, 1.524)], 'y', 0.0, 0.3),
    prism('notch3', [(0.030, 1.47), (0.062, 1.47), (0.046, 1.530)], 'y', 0.0, 0.3),
    prism('notch4', [(0.040, 1.49), (0.070, 1.49), (0.055, 1.552)], 'x', 0.05, 0.3),
    prism('notch5', [(0.040, 1.49), (0.070, 1.49), (0.055, 1.552)], 'x', -0.3, -0.05),
]
# the lower half of each ear shows: a window in the base round the ear, the hair coming down in front of it
# (a short sideburn) and lying over its top
EARWIN = [(-0.026, 1.44), (0.052, 1.44), (0.052, 1.574), (0.042, 1.590), (0.024, 1.598), (0.004, 1.597),
          (-0.014, 1.590), (-0.026, 1.576)]
cutters += [prism('earwin_l', EARWIN, 'x', 0.05, 0.3), prism('earwin_r', EARWIN, 'x', -0.3, -0.05)]
for c in cutters:
    mod = cap.modifiers.new(c.name, 'BOOLEAN')
    mod.operation = 'DIFFERENCE'
    mod.solver = 'EXACT'
    mod.object = c
apply_modifiers(cap)
for c in cutters:
    bpy.data.objects.remove(c)
cap_me = cap.data
bpy.data.objects.remove(cap)

# where the base lies within a few millimetres of the skin (the temples, over the ears, the nape), sink it just
# under the skin: the cut edges of the face and ear windows would otherwise show as thin dark walls on the skin
_sk = bmesh.new()
for me in (skull_me, neck_me, *ears):
    _sk.from_mesh(me)
SKIN_NEW = BVHTree.FromBMesh(_sk)
_sk.free()
_sunk = 0
for v in cap_me.vertices:
    hit, nrm, _, dist = SKIN_NEW.find_nearest(v.co)
    if hit is None:
        continue
    sd = dist if (v.co - hit).dot(nrm) > 0 else -dist
    if sd < 0.004:
        v.co = hit - nrm * 0.0015
        _sunk += 1
print(f'hair base: {_sunk} of {len(cap_me.vertices)} vertices sunk under the skin')

# ---------------------------------------------------------------------------------------------- assemble the head
for me in (skull_me, neck_me, *ears, nose_me, *alae, locks_me, cap_me):
    shade_smooth(me)
join_into(head, [(skull_me, MAT['skin']), (neck_me, MAT['skin']), *[(e, MAT['skin_ear']) for e in ears],
                 (nose_me, MAT['skin_nose']), *[(m, MAT['skin_nose']) for m in alae], (cap_me, MAT['hair']), (locks_me, MAT['hair'])])

# settle the piercings onto the new skin: each piece moved along the surface normal so it sits as it did
bm = bmesh.new()
bm.from_mesh(head.data)
bm.verts.ensure_lookup_table()
skin_i = head.data.materials.find('skin')
metal_i = head.data.materials.find('metal_fine')
skin_bm = bmesh.new()
skin_bm.from_mesh(head.data)
bmesh.ops.delete(skin_bm, geom=[f for f in skin_bm.faces if f.material_index != skin_i], context='FACES')
bvh = BVHTree.FromBMesh(skin_bm)
# the four pieces, by their SCULTA centres: the two beads of the brow barbell, the ear stud, the lip ring
PIERCE = {
    'brow bead 1': S(0.0505, -0.0730, 1.6248),
    'brow bead 2': S(0.0530, -0.0712, 1.6112),
    'ear stud': S(-0.0838, 0.006, 1.561),
    'lip ring': S(0.0115, -0.0925, 1.5290),
}
metal_verts = {v for f in bm.faces if f.material_index == metal_i for v in f.verts}
groups = {k: set() for k in PIERCE}
for v in metal_verts:
    groups[min(PIERCE, key=lambda k: (v.co - PIERCE[k]).length)].add(v)
islands = list(groups.items())
for pname, isl in islands:
    c = sum((v.co for v in isl), Vector()) / len(isl)
    r = max((v.co - c).length for v in isl)
    def signed(tree, p):
        hit, nrm, _, dist = tree.find_nearest(p)
        return (-dist if (p - hit).dot(nrm) < 0 else dist), nrm

    was, _ = signed(OLD_SKIN, c)
    now, nrm = signed(bvh, c)
    if abs(was) > 0.006:  # SCULTA's union lost the ear under it: seat the stud 60% out of the lobe
        was = r * 0.6
    move = nrm * (was - now)
    for v in isl:
        v.co += move
    print(f'{pname}: r={r * 1000:.1f}mm, {was * 1000:+.1f}mm off the skin (new skin {now * 1000:+.1f}mm), '
          f'moved {move.length * 1000:.1f}mm')
bm.to_mesh(head.data)
bm.free()
skin_bm.free()


# ---------------------------------------------------------------------------------------------- the body
def smooth_material(ob, mat_names, extra=1.1):
    """One Catmull-Clark step on the faces of these materials, decimated back to ~extra x their triangle count."""
    me = ob.data
    idx = [me.materials.find(n) for n in mat_names if me.materials.find(n) >= 0]
    if not idx:
        return
    bm = bmesh.new()
    bm.from_mesh(me)
    soft = bmesh.new()
    soft.from_mesh(me)
    bmesh.ops.delete(soft, geom=[f for f in soft.faces if f.material_index not in idx], context='FACES')
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.material_index in idx], context='FACES')
    bmesh.ops.remove_doubles(soft, verts=soft.verts, dist=1e-5)
    before = sum(len(f.verts) - 2 for f in soft.faces)
    tmp = new_obj('soft', mesh_from_bm('soft', soft))
    for m in me.materials:
        tmp.data.materials.append(m)
    sub = tmp.modifiers.new('sub', 'SUBSURF')
    sub.levels = 1
    sub.render_levels = 1
    sub.boundary_smooth = 'PRESERVE_CORNERS'
    sub.use_limit_surface = True
    apply_modifiers(tmp)
    after_sub = tri_count(tmp.data)
    dec = tmp.modifiers.new('dec', 'DECIMATE')
    dec.ratio = min(1.0, before * extra / after_sub)
    dec.use_collapse_triangulate = True
    apply_modifiers(tmp)
    shade_smooth(tmp.data)
    print(f'{ob.name}: {mat_names} {before} -> {tri_count(tmp.data)} tris')
    keep_me = mesh_from_bm('keep', bm)
    ob.data.clear_geometry()
    out = bmesh.new()
    out.from_mesh(keep_me)
    out.from_mesh(tmp.data)
    out.to_mesh(ob.data)
    out.free()
    bpy.data.meshes.remove(keep_me)
    old = tmp.data
    bpy.data.objects.remove(tmp)
    bpy.data.meshes.remove(old)


smooth_material(objs['player_body'], ['jacket', 'tee', 'trousers'])
for n in ('player_arm_l', 'player_arm_r'):
    smooth_material(objs[n], ['jacket'])
for n in ('player_fore_l', 'player_fore_r'):
    smooth_material(objs[n], ['jacket'])
    smooth_material(objs[n], ['skin'], 1.25)
for n in ('player_leg_l', 'player_leg_r', 'player_shin_l', 'player_shin_r'):
    smooth_material(objs[n], ['trousers'])

# ---------------------------------------------------------------------------------------------- export
total = 0
for o in bpy.data.objects:
    if o.type == 'MESH':
        o.data.validate()
        t = tri_count(o.data)
        total += t
        print(f'{o.name}: {t} tris, materials {[m.name for m in o.data.materials]}')
print(f'total {total} tris')
kw = dict(filepath=OUT, export_format='GLB', export_yup=True, export_apply=True, export_texcoords=False,
          export_normals=True, export_tangents=False, export_materials='EXPORT', export_animations=False,
          export_skins=False, export_morph=False, export_cameras=False, export_lights=False, export_extras=False)
try:
    bpy.ops.export_scene.gltf(**kw, export_vertex_color='NONE')
except TypeError:
    bpy.ops.export_scene.gltf(**kw, export_colors=False)
print('wrote', OUT)
