"""Bake with Blender/Cycles, Node.js (gltfpack), and cwebp on PATH.

blender -b --python-exit-code 1 --python export.py -- SCENES.blend
Add --placements-only only for transform edits, not geometry or materials.
"""
import hashlib
import json
import math
import re
import struct
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

import bpy
import bmesh
import numpy as np
from mathutils import Quaternion


OUTPUT = Path(__file__).resolve().parent / "models"
Y_UP = Quaternion((1, 0, 0), -math.pi / 2)
RESOLUTION = 1024
WATER_BAKE_TILES = 3


def slot(name, data):
    node = data.nodes.new("ShaderNodeTexImage")
    node.name = name
    return node


def bake(obj, materials, target, channel):
    image = bpy.data.images.new(channel, width=RESOLUTION, height=RESOLUTION,
                                alpha=False, float_buffer=True, is_data=True)
    for material, shader, output, source, opacity, uv in materials:
        data = material.node_tree
        target_node = data.nodes["Bake target"]
        target_node.image = image
        data.nodes.active = target_node
        if channel == "normal":
            data.links.new(shader.outputs[0], output)
            continue
        emission = data.nodes["Bake channel"]
        input_color = emission.inputs["Color"]
        for link in list(input_color.links):
            data.links.remove(link)
        value = opacity if channel == "alpha" else shader.inputs["Base Color" if channel == "color" else "Roughness"]
        if isinstance(value, (int, float)):
            input_color.default_value = (value, value, value, 1)
        elif value.is_output or value.is_linked:
            data.links.new(value if value.is_output else value.links[0].from_socket, input_color)
        else:
            default = value.default_value
            input_color.default_value = (default, default, default, 1) if isinstance(default, float) else default
        data.links.new(emission.outputs[0], output)
    bpy.ops.object.bake(type="NORMAL" if channel == "normal" else "EMIT", margin=2,
                        margin_type="EXTEND", uv_layer=target)
    values = np.empty(RESOLUTION * RESOLUTION * 4, dtype=np.float32)
    image.pixels.foreach_get(values)
    bpy.data.images.remove(image)
    return values.reshape(RESOLUTION, RESOLUTION, 4)


def write_image(path, values, color=False):
    image = bpy.data.images.new(path.stem, RESOLUTION, RESOLUTION, alpha=True, float_buffer=False)
    image.colorspace_settings.name = "sRGB" if color else "Non-Color"
    if color:
        values[:, :, :3] = np.where(values[:, :, :3] <= 0.0031308, 12.92 * values[:, :, :3],
                                    1.055 * np.maximum(0, values[:, :, :3]) ** (1 / 2.4) - 0.055)
    image.pixels.foreach_set(np.clip(values, 0, 1).ravel())
    image.filepath_raw = str(path)
    image.file_format = "PNG"
    image.save()
    bpy.data.images.remove(image)
    result = bpy.data.images.load(str(path))
    result.colorspace_settings.name = "sRGB" if color else "Non-Color"
    return result


def webp_textures(path, scratch):
    source = path.read_bytes()
    json_size = struct.unpack_from("<I", source, 12)[0]
    gltf = json.loads(source[20:20 + json_size])
    blob = source[28 + json_size:]
    views = gltf["bufferViews"]
    replacements = {}
    for i, image in enumerate(gltf["images"]):
        view = views[image["bufferView"]]
        start = view.get("byteOffset", 0)
        png, webp = scratch / f"texture-{i}.png", scratch / f"texture-{i}.webp"
        png.write_bytes(blob[start:start + view["byteLength"]])
        subprocess.run(["cwebp", "-quiet", "-q", "88", str(png), "-o", str(webp)], check=True)
        encoded = webp.read_bytes()
        if len(encoded) < view["byteLength"]:
            replacements[start] = (view["byteLength"], encoded)
            view["byteLength"] = len(encoded)
            image["mimeType"] = "image/webp"
    if not replacements:
        return
    for texture in gltf["textures"]:
        if gltf["images"][texture["source"]]["mimeType"] == "image/webp":
            texture.setdefault("extensions", {})["EXT_texture_webp"] = {"source": texture.pop("source")}
    for key in ("extensionsUsed", "extensionsRequired"):
        gltf.setdefault(key, []).append("EXT_texture_webp")
    out = bytearray()
    cursor = 0
    deltas = []
    for start, (size, payload) in sorted(replacements.items()):
        out.extend(blob[cursor:start])
        out.extend(payload)
        out.extend(bytes(-len(payload) % 4))
        cursor = start + size + (-size % 4)
        deltas.append((start, len(out) - cursor))
    out.extend(blob[cursor:])
    for view in views:
        for entry in (view, view.get("extensions", {}).get("EXT_meshopt_compression")):
            if entry is not None and entry["buffer"] == 0:
                offset = entry.get("byteOffset", 0)
                entry["byteOffset"] = next((offset + delta for start, delta in reversed(deltas) if start < offset),
                                           offset)
    gltf["buffers"][0]["byteLength"] = len(out)
    header = json.dumps(gltf, separators=(",", ":")).encode()
    header += b" " * (-len(header) % 4)
    path.write_bytes(struct.pack("<4sIII4s", b"glTF", 2, 28 + len(header) + len(out), len(header), b"JSON")
                     + header + struct.pack("<I4s", len(out), b"BIN\0") + out)


def periodize_water(data):
    position = next(node for node in data.nodes if node.type == "NEW_GEOMETRY").outputs["Position"]
    variation = [link.to_socket for link in position.links if link.to_node.type != "SEPXYZ"]
    xy = data.nodes.new("ShaderNodeSeparateXYZ")
    data.links.new(position, xy.inputs[0])

    def scalar(op, a, b=0):
        node = data.nodes.new("ShaderNodeMath")
        node.operation = op
        for socket, value in zip(node.inputs, (a, b)):
            if isinstance(value, (float, int)):
                socket.default_value = value
            else:
                data.links.new(value, socket)
        return node.outputs[0]

    radius = 10 * WATER_BAKE_TILES / math.tau
    u, v = (scalar("DIVIDE", xy.outputs[axis], radius) for axis in ("X", "Y"))
    ring = scalar("ADD", 1.5 * radius, scalar("MULTIPLY", radius, scalar("COSINE", v)))
    wrapped = data.nodes.new("ShaderNodeCombineXYZ")
    for socket, value in zip(wrapped.inputs, (
        scalar("MULTIPLY", ring, scalar("COSINE", u)),
        scalar("MULTIPLY", ring, scalar("SINE", u)),
        scalar("MULTIPLY", radius, scalar("SINE", v)),
    )):
        data.links.new(value, socket)
    for socket in variation:
        data.links.new(wrapped.outputs[0], socket)
    fade = data.nodes["Ocean distance fade"]
    fade.inputs["To Min"].default_value = fade.inputs["To Max"].default_value = 1


def export_mesh(source, key, path, root):
    scene = bpy.context.scene
    obj = bpy.data.objects.new(key, source.data.copy())
    scene.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    mesh = bmesh.new()
    mesh.from_mesh(obj.data)
    bmesh.ops.triangulate(mesh, faces=list(mesh.faces))
    mesh.to_mesh(obj.data)
    mesh.free()
    repeating = key.startswith("22-")
    if repeating:
        for vertex in obj.data.vertices:
            vertex.co *= WATER_BAKE_TILES
    uv = obj.data.uv_layers.active.name
    target = uv
    if not repeating:
        atlas = obj.data.uv_layers.new(name="Bake UV")
        obj.data.uv_layers.active = atlas
        target = atlas.name
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.uv.smart_project(angle_limit=math.radians(70), island_margin=0.001)
        bpy.ops.object.mode_set(mode="OBJECT")
    materials = []
    for index, original in enumerate(list(obj.data.materials)):
        material = original.copy()
        obj.data.materials[index] = material
        data = material.node_tree
        if repeating:
            periodize_water(data)
        if "Ground contact shading" in data.nodes:
            data.nodes["Ground contact shading"].inputs[0].default_value = 0
        shader = next(node for node in data.nodes if node.type == "BSDF_PRINCIPLED")
        output = next(node for node in data.nodes if node.type == "OUTPUT_MATERIAL").inputs["Surface"]
        surface = output.links[0].from_node
        opacity = shader.inputs["Alpha"] if shader.inputs["Alpha"].is_linked else 1
        if surface.type == "MIX_SHADER" and surface.inputs[1].is_linked and surface.inputs[1].links[0].from_node.type == "BSDF_TRANSPARENT":
            opacity = surface.inputs[0].links[0].from_socket
        elif surface.type == "BSDF_TRANSPARENT":
            opacity = 0.10
        mapped = data.nodes.new("ShaderNodeUVMap")
        mapped.uv_map = uv
        for node in list(data.nodes):
            if node.type == "TEX_COORD":
                for link in list(node.outputs["UV"].links):
                    data.links.new(mapped.outputs[0], link.to_socket)
            if node.type == "TEX_IMAGE" and not node.inputs["Vector"].is_linked:
                data.links.new(mapped.outputs[0], node.inputs["Vector"])
            if node.type == "NORMAL_MAP":
                node.uv_map = uv
        data.nodes.new("ShaderNodeEmission").name = "Bake channel"
        slot("Bake target", data)
        materials.append((material, shader, output, surface, opacity, mapped))
    opacity = any(entry[4] != 1 for entry in materials)
    color = bake(obj, materials, target, "color")
    if opacity:
        color[:, :, 3] = bake(obj, materials, target, "alpha")[:, :, 0]
    else:
        color[:, :, 3] = 1
    rough = bake(obj, materials, target, "roughness")
    normals = bake(obj, materials, target, "normal")
    color_image = write_image(root / "base.png", color, color=True)
    normals[:, :, 3] = rough[:, :, 3] = 1
    normal_image = write_image(root / "normal.png", normals)
    rough_image = write_image(root / "roughness.png", rough)
    baked = bpy.data.materials.new(key)
    baked.use_nodes = True
    data = baked.node_tree
    shader = data.nodes.get("Principled BSDF")
    for label, image, socket in (("Base", color_image, "Base Color"), ("Roughness", rough_image, "Roughness")):
        texture = slot(label, data)
        texture.image = image
        data.links.new(texture.outputs["Color"], shader.inputs[socket])
        if label == "Base" and opacity:
            baked.surface_render_method = "DITHERED"
            cutoff = data.nodes.new("ShaderNodeMath")
            cutoff.operation = "GREATER_THAN"
            cutoff.inputs[1].default_value = 0.42
            data.links.new(texture.outputs["Alpha"], cutoff.inputs[0])
            data.links.new(cutoff.outputs[0], shader.inputs["Alpha"])
    normal_tex = slot("Normal", data)
    normal_tex.image = normal_image
    normal = data.nodes.new("ShaderNodeNormalMap")
    data.links.new(normal_tex.outputs["Color"], normal.inputs["Color"])
    data.links.new(normal.outputs[0], shader.inputs["Normal"])
    if key.startswith(("09-", "11-", "14-")):
        data.links.new(data.nodes["Base"].outputs["Color"], shader.inputs["Emission Color"])
        shader.inputs["Emission Strength"].default_value = 0.11 if key.startswith("11-") else 0.045
    if repeating:
        data.links.new(data.nodes["Base"].outputs["Color"], shader.inputs["Emission Color"])
        shader.inputs["Emission Strength"].default_value = 0.9
        shader.inputs["IOR"].default_value = 1.333
    if key.startswith("21-"):
        shader.inputs["IOR"].default_value = 1.333
        shader.inputs["Transmission Weight"].default_value = 0.70
    obj.data.materials.clear()
    obj.data.materials.append(baked)
    for poly in obj.data.polygons:
        poly.material_index = 0
    if not repeating:
        obj.data.uv_layers.remove(obj.data.uv_layers[uv])
    else:
        for vertex in obj.data.vertices:
            vertex.co /= WATER_BAKE_TILES
        for loop in obj.data.uv_layers.active.data:
            loop.uv *= source.scale.x / WATER_BAKE_TILES
    raw = root / "baked.glb"
    bpy.ops.export_scene.gltf(filepath=str(raw), use_selection=True, export_yup=True,
                              export_tangents=True, export_image_format="AUTO")
    precision = ["-noq"] if repeating else ["-vpf", "-vp", "16", "-vt", "14"]
    subprocess.run(["npm", "exec", "--yes", "--package=gltfpack@1.3.0", "--", "gltfpack",
                    "-gt", *precision, "-i", str(raw), "-o", str(path)], check=True, cwd=OUTPUT)
    webp_textures(path, root)
    bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.orphans_purge(do_recursive=True)


def mesh_key(obj):
    digest = hashlib.sha256()
    for sequence, attr, arity, dtype in ((obj.data.vertices, "co", 3, np.float32),
                                          (obj.data.polygons, "material_index", 1, np.int32),
                                          (obj.data.loops, "vertex_index", 1, np.int32),
                                          (obj.data.uv_layers.active.data, "uv", 2, np.float32)):
        values = np.empty(len(sequence) * arity, dtype=dtype)
        sequence.foreach_get(attr, values)
        digest.update(values)
    digest.update("|".join(mat.name for mat in obj.data.materials).encode())
    return f'{obj["part_id"]}-{digest.hexdigest()[:10]}'


def transform(obj):
    location = Y_UP @ obj.location
    rotation = Y_UP @ obj.rotation_euler.to_quaternion() @ Y_UP.inverted()
    return dict(translation=list(location), rotation=[rotation.x, rotation.y, rotation.z, rotation.w],
                scale=[obj.scale.x, obj.scale.z, obj.scale.y])


def main(source, *, placements_only=False):
    OUTPUT.mkdir(exist_ok=True)
    bpy.ops.wm.open_mainfile(filepath=str(source))
    variants, models = {}, {}
    for scene in list(bpy.data.scenes):
        state = {}
        for obj in scene.objects:
            if obj.type != "MESH" or "part_id" not in obj:
                continue
            key = mesh_key(obj)
            name = obj.get("runtime_id") or re.sub(r"\.\d{3}$", "", obj.name)
            assert name not in state, (scene.name, name)
            state[name] = {"model": key, **transform(obj)}
            models.setdefault(key, obj)
        variants[f'{scene["chapter"]}:{scene["choice"]}'] = state
    assert len(variants) == 15
    if placements_only:
        manifest = json.loads((OUTPUT / "manifest.json").read_text())
        assert set(manifest["files"]) == set(models), "A full bake is required for changed models"
        manifest["states"] = variants
        (OUTPUT / "manifest.json").write_text(json.dumps(manifest, separators=(",", ":")) + "\n")
        print(f"Updated {len(variants)} chapter states from {source.name}", flush=True)
        return
    bake_scene = bpy.data.scenes.new("Bake")
    bpy.context.window.scene = bake_scene
    bake_scene.render.engine = "CYCLES"
    bake_scene.cycles.samples = 2
    bake_scene.view_settings.view_transform = "Standard"
    bake_scene.view_settings.exposure = 0
    files = {}
    with TemporaryDirectory(prefix="seed-bake-") as tmp:
        scratch = Path(tmp)
        for key, obj in sorted(models.items()):
            path = OUTPUT / f"{key}.glb"
            export_mesh(obj, key, path, scratch)
            files[key] = hashlib.sha256(path.read_bytes()).hexdigest()
            print(f"Exported {path.name}: {path.stat().st_size:,} bytes", flush=True)
    (OUTPUT / "manifest.json").write_text(json.dumps(dict(files=files, states=variants), separators=(",", ":")) + "\n")
    for path in OUTPUT.glob("*.glb"):
        if path.stem not in files:
            path.unlink()


if __name__ == "__main__":
    args = sys.argv[sys.argv.index("--") + 1:]
    main(Path(args[0]).resolve(), placements_only="--placements-only" in args[1:])
