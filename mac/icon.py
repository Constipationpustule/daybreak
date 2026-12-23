# Draws icon.png, the app's icon: a white blind pulled up on a dawn sky, with its round pull hanging in the light.
# Needs Blender (5.1 drew the one in this folder). To change the icon, edit this and run:
#   /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P mac/icon.py
import math
import os
import tempfile

import bpy
import numpy as np
from mathutils import Vector

CANVAS, SIDE, CORNER = 1024, 824, 186  # macOS icons keep a clear margin around the shape
WIDTH = 10  # what the camera sees, in scene units: the icon runs from -5 to 5 both ways
RAIL = 1.9  # the blind's lower edge
FOLDS, FOLD = 2, 1.5
SKY = [(0, "#ffe9cc"), (0.14, "#ffc79a"), (0.34, "#7f9dff"), (0.62, "#2a55ea"), (1, "#0d1f86")]  # from the bottom up

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def color(code):
    channels = (int(code[i : i + 2], 16) / 255 for i in (1, 3, 5))
    return (*(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in channels), 1)


def place(name, data, material=None):
    thing = bpy.data.objects.new(name, data)
    scene.collection.objects.link(thing)
    if material:
        data.materials.append(material)
    return thing


def surface(name, code, roughness, coat=0):
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    shader = next(n for n in material.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    shader.inputs["Base Color"].default_value = color(code)
    shader.inputs["Roughness"].default_value = roughness
    shader.inputs["Coat Weight"].default_value = coat
    return material, shader


def smooth(mesh):
    for face in mesh.polygons:
        face.use_smooth = True


def slab(name, width, height, corner, y, z, depth, bevel, material):
    """A rounded rectangle with some thickness, facing the camera."""
    curve = bpy.data.curves.new(name, "CURVE")
    curve.dimensions, curve.fill_mode = "2D", "BOTH"
    curve.extrude, curve.bevel_depth, curve.bevel_resolution = depth, bevel, 8
    points = []
    for quarter, (sx, sy) in enumerate(((1, 1), (-1, 1), (-1, -1), (1, -1))):
        for step in range(25):
            a = math.radians(90 * quarter + 90 * step / 24)
            points.append((
                sx * (width / 2 - corner) + corner * math.cos(a),
                sy * (height / 2 - corner) + corner * math.sin(a),
            ))
    outline = curve.splines.new("POLY")
    outline.points.add(len(points) - 1)
    outline.use_cyclic_u = True
    for point, (px, py) in zip(outline.points, points):
        point.co = (px, py, 0, 1)
    place(name, curve, material).location = (0, y, z)


def lamp(position, size, power, code):
    light = bpy.data.lights.new("lamp", "AREA")
    light.size, light.energy, light.color = size, power, color(code)[:3]
    thing = place("lamp", light)
    thing.location = position
    thing.rotation_euler = (-Vector(position)).to_track_quat("-Z", "Y").to_euler()


def sky():
    material, shader = surface("sky", "#000000", 1)
    shader.inputs["Specular IOR Level"].default_value = 0
    nodes, link = material.node_tree.nodes, material.node_tree.links.new
    where, split = nodes.new("ShaderNodeNewGeometry"), nodes.new("ShaderNodeSeparateXYZ")
    height, ramp = nodes.new("ShaderNodeMapRange"), nodes.new("ShaderNodeValToRGB")
    height.inputs["From Min"].default_value, height.inputs["From Max"].default_value = -WIDTH / 2, RAIL + 0.5
    stops = ramp.color_ramp.elements
    ramp.color_ramp.interpolation = "B_SPLINE"
    for stop, (at, code) in zip(stops, (SKY[0], SKY[-1])):
        stop.position, stop.color = at, color(code)
    for at, code in SKY[1:-1]:
        stops.new(at).color = color(code)
    link(where.outputs["Position"], split.inputs[0])
    link(split.outputs["Y"], height.inputs["Value"])
    link(height.outputs["Result"], ramp.inputs["Fac"])
    link(ramp.outputs["Color"], shader.inputs["Emission Color"])
    shader.inputs["Emission Strength"].default_value = 1
    slab("sky", 14, 14, 0.1, 0, -2, 0.01, 0, material)


def blind():
    bottom, rows = RAIL + 0.5, FOLDS * 48
    points, faces = [], []
    for row in range(rows + 1):
        y = bottom + FOLDS * FOLD * (1 - row / rows)
        z = 0.5 * abs(math.sin(math.pi * FOLDS * row / rows)) ** 0.62
        points += [(-6, y, z), (6, y, z)]
        if row:
            faces.append((2 * row - 2, 2 * row - 1, 2 * row + 1, 2 * row))
    cloth = bpy.data.meshes.new("blind")
    cloth.from_pydata(points, [], faces)
    smooth(cloth)
    place("blind", cloth, surface("cloth", "#ffffff", 0.6)[0])
    slab("rail", 12, 0.46, 0.23, RAIL + 0.27, 0.12, 0.12, 0.16, surface("rail", "#ffffff", 0.28, 0.4)[0])


def pull():
    material, shader = surface("pull", "#ffffff", 0.3, 0.5)
    shader.inputs["Emission Color"].default_value = color("#fff1d8")
    shader.inputs["Emission Strength"].default_value = 0.13
    radius = 0.95
    bpy.ops.mesh.primitive_cylinder_add(
        radius=0.055, depth=1.5, location=(0, RAIL - 0.6, 0.1), rotation=(math.pi / 2, 0, 0)
    )
    bpy.context.object.data.materials.append(material)
    bpy.ops.mesh.primitive_uv_sphere_add(
        radius=radius, segments=128, ring_count=64, location=(0, RAIL - 1.25 - radius, 0.1)
    )
    ball = bpy.context.object
    ball.scale.z = 0.6
    ball.data.materials.append(material)
    smooth(ball.data)


def render():
    """The square picture, before its corners are cut."""
    world = scene.world = bpy.data.worlds.new("world")
    world.use_nodes = True
    air = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    air.inputs["Color"].default_value, air.inputs["Strength"].default_value = color("#e6eeff"), 0.72
    lamp((-3, 10, 7), 7, 470, "#ffffff")
    lamp((0, -9, 2.5), 9, 190, "#ffd9b0")
    lens = bpy.data.cameras.new("camera")
    lens.type, lens.ortho_scale = "ORTHO", WIDTH
    scene.camera = place("camera", lens)
    scene.camera.location.z = 30
    scene.render.engine = "CYCLES"
    scene.cycles.samples, scene.cycles.use_denoising = 256, True
    scene.render.resolution_x = scene.render.resolution_y = SIDE
    scene.view_settings.view_transform = "Standard"
    with tempfile.TemporaryDirectory() as folder:
        scene.render.filepath = os.path.join(folder, "square.png")
        bpy.ops.render.render(write_still=True)
        picture = bpy.data.images.load(scene.render.filepath)
        return np.array(picture.pixels[:]).reshape(SIDE, SIDE, 4)[..., :3]


def cut(square):
    """Rounds the corners, adds a hairline so the white blind keeps its edge on a white page, and leaves the margin."""
    middle = np.abs(np.arange(SIDE) + 0.5 - SIDE / 2) - (SIDE / 2 - CORNER)
    dx, dy = np.meshgrid(middle, middle)
    outside = np.hypot(np.maximum(dx, 0), np.maximum(dy, 0)) + np.minimum(np.maximum(dx, dy), 0) - CORNER
    shape = np.clip(0.5 - outside, 0, 1)
    line = (shape - np.clip(-6.5 - outside, 0, 1))[..., None] * 0.2
    icon = np.zeros((CANVAS, CANVAS, 4))
    inset = slice((CANVAS - SIDE) // 2, (CANVAS + SIDE) // 2)
    icon[inset, inset, :3] = square * (1 - line) + np.array([40, 70, 170]) / 255 * line
    icon[inset, inset, 3] = shape
    return icon


sky()
blind()
pull()
picture = bpy.data.images.new("icon", CANVAS, CANVAS, alpha=True)
picture.pixels = cut(render()).ravel()
picture.filepath_raw = os.path.join(os.path.dirname(os.path.abspath(__file__)), "icon.png")
picture.file_format = "PNG"
picture.save()
