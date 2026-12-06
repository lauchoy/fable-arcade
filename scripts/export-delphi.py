"""Blender: -b --python-exit-code 1 --python scripts/export-delphi.py -- --kit /path/to/DelphiKit.blend --out-dir /tmp/delphi

Pass --final instead of --out-dir only after the kit passes independent review.
"""

import argparse
import base64
import json
import math
import tempfile
import struct
import sys
from pathlib import Path

import bpy
from mathutils import Vector

GAME = Path(__file__).resolve().parents[1] / "games" / "delphi"
ATLAS = "Game atlas"
SIZE = 2048


def xyz(v):
    return Vector((v[0], -v[2], v[1]))


def layout(recipe):
    nodes = {n["id"]: n for n in recipe["nodes"]}

    def at(key):
        return xyz(nodes[key]["translation"])

    floor = at("floor") + Vector((0, 0, nodes["floor"]["scale"][1] / 2))
    wall = at("studio-backdrop")
    wall.y -= nodes["studio-backdrop"]["scale"][2] / 2
    wall.z -= nodes["studio-backdrop"]["scale"][1] / 2
    cap_top = nodes["plinth-top"]["translation"][1] + nodes["plinth-top"]["scale"][1] / 2
    yield from [
        ("floor", "floor", floor),
        ("backdrop", "studio-backdrop", wall),
        ("plinth", "plinth", floor),
        ("bust", "bust", floor + Vector((0, 0, cap_top))),
        ("lettering", "name", at("name") + Vector((.14, 0, 0))),
    ]
    for side in (-1, 1):
        column = at(f"column-{side}")
        column.z = floor.z
        yield "column", f"column-{side}", column
        # Seat the kit capital on the kit shaft's necking.
        yield "capital", f"capital-{side}", column + Vector((0, 0, 2.82))


def select(objects):
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]


def export_objects(path, objects, tangents=False, webp=False):
    select(objects)
    result = bpy.ops.export_scene.gltf(filepath=str(path), export_format="GLB",
                                       use_selection=True, export_tangents=tangents,
                                       export_animations=False, export_yup=True,
                                       export_image_format="WEBP" if webp else "AUTO",
                                       export_image_quality=95)
    if result != {"FINISHED"}:
        raise RuntimeError(f"Cannot export {path}")
    with path.open("rb") as stream:
        magic, version, total, length, tag = struct.unpack("<4sIII4s", stream.read(20))
        assert (magic, version, total, tag) == (b"glTF", 2, path.stat().st_size, b"JSON")
        gltf = json.loads(stream.read(length))
    assert all("bufferView" in image and "uri" not in image for image in gltf.get("images", []))
    print(f"{path.name}: {total:,} bytes, {len(gltf['meshes'])} unique meshes", flush=True)
    return gltf


def mesh_templates(scene, parts):
    source = bpy.data.collections.new("Bake source meshes")
    scene.collection.children.link(source)
    templates = {}
    materials = {}
    for key, collection in parts.items():
        scene.collection.children.link(collection)
        bpy.context.view_layer.update()
        graph = bpy.context.evaluated_depsgraph_get()
        templates[key] = []
        for original in collection.all_objects:
            evaluated = original.evaluated_get(graph)
            mesh = bpy.data.meshes.new_from_object(evaluated, preserve_all_data_layers=True,
                                                   depsgraph=graph)
            obj = bpy.data.objects.new(original.name, mesh)
            obj.matrix_world = original.matrix_world
            templates[key].append(obj)
            source.objects.link(obj)
            if key not in {"scan-marker", "scan-plane"} and any(p.loop_total > 4 for p in mesh.polygons):
                modifier = obj.modifiers.new("Triangulate atlas n-gons", "TRIANGULATE")
                modifier.min_vertices = 5
                bpy.context.view_layer.objects.active = obj
                bpy.ops.object.modifier_apply(modifier=modifier.name)
                mesh = obj.data
            for idx, material in enumerate(mesh.materials):
                if material.library:
                    if material not in materials:
                        local = material.copy()
                        if local.library:
                            local.make_local()
                        materials[material] = local
                    mesh.materials[idx] = materials[material]
        scene.collection.children.unlink(collection)
    return source, templates


def bake(scene, objects, size, shaft=None):
    select(objects)
    for obj in objects:
        layer = obj.data.uv_layers.new(name=ATLAS, do_init=False)
        obj.data.uv_layers.active = layer
        layer.active_render = True
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(island_margin=.012)
    bpy.ops.object.mode_set(mode="OBJECT")
    if shaft is not None:
        mesh = shaft.data
        scan = mesh.uv_layers["DelphiScan"].uv
        atlas = mesh.uv_layers[ATLAS].uv
        for face in mesh.polygons:
            levels = {mesh.vertices[i].co.z for i in face.vertices}
            cap_offset = (3 if face.normal.z > 0 else 4) if len(levels) == 1 else 0
            for loop in face.loop_indices:
                u, v = scan[loop].vector
                atlas[loop].vector = (u + cap_offset, v)
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.uv.average_islands_scale()
        bpy.ops.uv.pack_islands(rotate=False, margin_method="FRACTION", margin=.012)
        bpy.ops.object.mode_set(mode="OBJECT")

    source = {mat for obj in objects for mat in obj.data.materials}
    # Use the near-surface finish for view-driven controls that cannot survive baking.
    for material in source:
        tree = material.node_tree
        neutral = tree.nodes.new("ShaderNodeValue")
        neutral.outputs[0].default_value = 1
        for node in list(tree.nodes):
            if node.label in {"Soften granular relief at the silhouette", "Grazing floor grain suppression"}:
                for link in list(node.outputs[0].links):
                    dest = link.to_socket
                    tree.links.remove(link)
                    tree.links.new(neutral.outputs[0], dest)

    scene.render.engine = "CYCLES"
    scene.cycles.samples = 1
    scene.render.bake.margin_type = "EXTEND"
    scene.render.bake.margin = 4
    images = {}
    for channel in ("Normal", "Base Color", "Roughness"):
        image = bpy.data.images.new(f"Delphi · {channel}", size, size, alpha=False)
        if channel != "Base Color":
            image.colorspace_settings.name = "Non-Color"
        targets = []
        surfaces = []
        for mat in source:
            tree = mat.node_tree
            nodes = tree.nodes
            if channel != "Normal":
                shader = next(node for node in nodes if node.type == "BSDF_PRINCIPLED")
                socket = shader.inputs[channel]
                surface = next(node for node in nodes if node.type == "OUTPUT_MATERIAL"
                               and node.is_active_output).inputs["Surface"]
                emission = nodes.new("ShaderNodeEmission")
                if socket.is_linked:
                    baked = socket.links[0].from_socket
                    if channel == "Base Color" and mat["Delphi scene material id"] == "marble":
                        grade = next(node.color_ramp for node in nodes
                                     if node.label == "Scan-driven finish grade")
                        soften = nodes.new("ShaderNodeMixRGB")
                        soften.inputs[0].default_value = (
                            .24 if mat.get("Delphi kit variant") == "UV-cut architectural marble" else .16)
                        tree.links.new(baked, soften.inputs[1])
                        soften.inputs[2].default_value = grade.elements[-1].color
                        baked = soften.outputs["Color"]
                    tree.links.new(baked, emission.inputs["Color"])
                else:
                    value = socket.default_value
                    if channel == "Roughness":
                        value = (value, value, value, 1)
                    elif mat["Delphi scene material id"] == "gold":
                        value = (*value[:2], value[2] * .86, value[3])
                    emission.inputs["Color"].default_value = value
                surfaces.append((tree, surface, surface.links[0].from_socket, emission))
                tree.links.new(emission.outputs[0], surface)
            targets.append((nodes, nodes.new("ShaderNodeTexImage")))
            targets[-1][1].image = image
            nodes.active = targets[-1][1]
        result = bpy.ops.object.bake(type="NORMAL" if channel == "Normal" else "EMIT", uv_layer=ATLAS)
        if result != {"FINISHED"}:
            raise RuntimeError(f"Cannot bake {channel}")
        image.pack()
        images[channel] = image
        for nodes, node in targets:
            nodes.remove(node)
        for tree, surface, original, emission in surfaces:
            tree.nodes.remove(emission)
            tree.links.new(original, surface)

    return images


def pbr_materials(images, column_images):
    output = {}
    for key, name, maps, normal_strength in (
            (False, "Delphi · mineral finishes", images, .31),
            (True, "Delphi · polished gold", images, .50),
            ("column", "Delphi · column marble", column_images, .31)):
        metal = key is True
        mat = bpy.data.materials.new(name)
        mat.use_nodes = True
        tree = mat.node_tree
        shader = tree.nodes.get("Principled BSDF")
        shader.inputs["Metallic"].default_value = float(metal)
        for channel, image in maps.items():
            tex = tree.nodes.new("ShaderNodeTexImage")
            tex.image = image
            value = tex.outputs["Color"]
            if channel == "Normal":
                normal = tree.nodes.new("ShaderNodeNormalMap")
                normal.inputs["Strength"].default_value = normal_strength
                tree.links.new(value, normal.inputs["Color"])
                value = normal.outputs["Normal"]
            tree.links.new(value, shader.inputs[channel])
        output[key] = mat
    inlay = bpy.data.materials.new("Delphi · polished cream ivory")
    inlay.use_nodes = True
    shader = inlay.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (.98, .94, .83, 1)
    shader.inputs["Roughness"].default_value = .19
    shader.inputs["Emission Color"].default_value = (1, .94, .81, 1)
    shader.inputs["Emission Strength"].default_value = .34
    output["inlay"] = inlay
    return output


def scan_wafer(scene, geometry):
    corners = [(-1.15,-.75,-.12), (1.15,-.75,-.12), (1.15,.75,.12), (-1.15,.75,.12)]
    mesh = bpy.data.meshes.new("Scan surface quad")
    mesh.from_pydata(corners, [], [(0,1,2,3)])
    uv = mesh.uv_layers.new()
    uv.uv.foreach_set("vector", (0,0, 1,0, 1,1, 0,1))
    obj = bpy.data.objects.new("Soft scan wafer", mesh)
    scene.collection.objects.link(obj)
    obj.location.z = geometry[0].location.z

    def smooth(lo, hi, value):
        t = min(1, max(0, (value-lo)/(hi-lo)))
        return t*t*(3-2*t)

    width, height = 384, 256
    image = bpy.data.images.new("Scan wafer RGBA", width, height, alpha=True)
    pixels = []
    for row in range(height):
        y = 1.5*((row+.5)/height-.5)
        phase = (y/.095+.5) % 1-.5
        raster = 1-smooth(.065,.20,abs(phase))
        core = math.exp(-((y+.63)/.018)**2)
        glow = math.exp(-((y+.63)/.065)**2)
        for col in range(width):
            x = 2.3*((col+.5)/width-.5)
            px, py = abs(x)-1.04, abs(y)-.64
            inset = .095-math.hypot(max(px,0),max(py,0))-min(max(px,py),0)
            fade = smooth(0, .10, inset)*(1-smooth(.80, 1.12, abs(x)))
            pulse = .86+.09*math.cos(14*x+4*y)+.05*math.sin(29*x)
            alpha = fade*(.20+.20*raster*pulse+.30*glow+.26*core)
            pixels.extend((.19+.46*core, .76+.20*core, .93+.06*core, alpha))
    image.pixels.foreach_set(pixels)
    image.pack()
    mat = bpy.data.materials.new("Delphi · translucent scanner")
    mat.use_nodes = True
    mat.surface_render_method = "BLENDED"
    tree = mat.node_tree
    tree.nodes.remove(tree.nodes.get("Principled BSDF"))
    transparent = tree.nodes.new("ShaderNodeBsdfTransparent")
    mix = tree.nodes.new("ShaderNodeMixShader")
    tex = tree.nodes.new("ShaderNodeTexImage")
    tex.image = image
    tex.extension = "EXTEND"
    tree.links.new(tex.outputs["Alpha"], mix.inputs[0])
    tree.links.new(transparent.outputs[0], mix.inputs[1])
    tree.links.new(tex.outputs["Color"], mix.inputs[2])
    tree.links.new(mix.outputs[0], tree.nodes.get("Material Output").inputs["Surface"])
    mesh.materials.append(mat)
    return obj


def scan_marker(scene, objects):
    materials = {mat for obj in objects for mat in obj.data.materials}
    for mat in materials:
        shader = mat.node_tree.nodes.get("Principled BSDF")
        strength = shader.inputs["Emission Strength"]
        if strength.default_value > 1:
            strength.default_value *= 1.18

    segments = 24
    vertices = [(radius*math.cos(angle), .004, radius*math.sin(angle))
                for radius in (.034, .052)
                for angle in (i*math.tau/segments for i in range(segments))]
    faces = [(i, (i+1)%segments, (i+1)%segments+segments, i+segments)
             for i in range(segments)]
    mesh = bpy.data.meshes.new("Marker outline")
    mesh.from_pydata(vertices, [], faces)
    obj = bpy.data.objects.new("Marker outline", mesh)
    scene.collection.objects.link(obj)

    mat = bpy.data.materials.new("Amber · dark outline")
    mat.use_nodes = True
    tree = mat.node_tree
    tree.nodes.remove(tree.nodes.get("Principled BSDF"))
    color = tree.nodes.new("ShaderNodeRGB")
    color.outputs[0].default_value = (.035, .018, .010, 1)
    tree.links.new(color.outputs[0], tree.nodes.get("Material Output").inputs["Surface"])
    mesh.materials.append(mat)
    return [*objects, obj]


def export_environment(path, world):
    """Render the kit's Poly Haven world graph into linear radiance, including its rotation and fill."""
    scene = bpy.data.scenes.new("Delphi environment export")
    scene.world = world
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 1
    scene.cycles.use_denoising = False
    camera = bpy.data.cameras.new("Studio environment")
    camera.type = "PANO"
    camera.panorama_type = "EQUIRECTANGULAR"
    scene.camera = bpy.data.objects.new(camera.name, camera)
    scene.collection.objects.link(scene.camera)
    scene.camera.rotation_euler.x = math.pi / 2
    scene.render.resolution_x, scene.render.resolution_y = 512, 256
    scene.render.resolution_percentage = 100
    scene.view_settings.view_transform = "Raw"
    scene.render.image_settings.file_format = "HDR"
    with tempfile.TemporaryDirectory() as tmp:
        hdr = Path(tmp) / "studio-small-09.hdr"
        scene.render.filepath = str(hdr)
        if bpy.ops.render.render(scene=scene.name, write_still=True) != {"FINISHED"}:
            raise RuntimeError("Cannot render Delphi environment")
        rgbe = base64.b64encode(hdr.read_bytes()).decode("ascii")
    path.write_text(json.dumps({
        "source": "https://polyhaven.com/a/studio_small_09",
        "license": "CC0-1.0",
        "rgbe": rgbe,
    }) + "\n")
    print(f"{path.name}: {path.stat().st_size:,} bytes", flush=True)


def verify_studio(gltf):
    assert all("TANGENT" in primitive["attributes"]
               for mesh in gltf["meshes"] for primitive in mesh["primitives"])
    by_name = {node["name"]: node for node in gltf["nodes"]}
    for piece in ("column", "capital"):
        copies = []
        for side in (-1, 1):
            root = by_name[f"{piece}-{side}"]
            children = [gltf["nodes"][idx] for idx in root["children"]]
            copies.append(sorted(node["mesh"] for node in children))
        assert copies[0] and copies[0] == copies[1], copies
    assert len(gltf["images"]) == 6
    assert all(image["mimeType"] == "image/webp" for image in gltf["images"])
    for material in gltf["materials"]:
        pbr = material["pbrMetallicRoughness"]
        if material["name"] == "Delphi · polished cream ivory":
            assert pbr["roughnessFactor"] < .2 and pbr["baseColorFactor"][0] > pbr["baseColorFactor"][2]
            assert min(material["emissiveFactor"]) > 0
            continue
        assert pbr.get("baseColorTexture") and pbr.get("metallicRoughnessTexture")
        assert pbr.get("metallicFactor", 1) == ("gold" in material["name"])
        assert material["normalTexture"]["scale"] <= .5


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--kit", type=Path, required=True)
    destination = parser.add_mutually_exclusive_group(required=True)
    destination.add_argument("--out-dir", type=Path, help="Test output outside the repo")
    destination.add_argument("--final", action="store_true", help="Write reviewed assets to the game")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
    output = GAME / "assets" if args.final else args.out_dir.resolve()
    if not args.final and output.is_relative_to(GAME.parents[1]):
        parser.error("use --final to export into the game repository")
    recipe = json.loads((GAME / "scene.json").read_text())
    bpy.ops.wm.open_mainfile(filepath=str(args.kit.resolve()))
    world = bpy.context.scene.world
    parts = {item["part_id"]: item for item in bpy.data.collections if "part_id" in item}
    scene = bpy.data.scenes.new("Delphi export")
    bpy.context.window.scene = scene
    source, templates = mesh_templates(scene, parts)
    static = list(layout(recipe))
    surfaces = [obj for key in dict.fromkeys(key for key, _, _ in static) for obj in templates[key]]
    columns = [obj for key in ("column", "capital") for obj in templates[key]]
    shaft = next(obj for obj in templates["column"] if obj.name.startswith("Tapered shaft"))
    materials = pbr_materials(bake(scene, [obj for obj in surfaces if obj not in columns], SIZE),
                              bake(scene, columns, 1024, shaft=shaft))
    for obj in surfaces:
        for i, material in enumerate(obj.data.materials):
            if obj in columns:
                key = "column"
            else:
                key = "inlay" if material.get("Delphi kit variant") == "Polished ivory inlay" else (
                    material["Delphi scene material id"] == "gold")
            obj.data.materials[i] = materials[key]
            if key == "inlay":
                obj.location.y -= .023
        for layer in list(obj.data.uv_layers):
            if layer.name != ATLAS:
                obj.data.uv_layers.remove(layer)

    studio = []
    for key, name, origin in static:
        root = bpy.data.objects.new(name, None)
        scene.collection.objects.link(root)
        root.location = origin
        studio.append(root)
        for obj in templates[key]:
            copy = obj.copy()
            scene.collection.objects.link(copy)
            copy.parent = root
            studio.append(copy)

    output.mkdir(parents=True, exist_ok=True)
    verify_studio(export_objects(output / "studio.glb", studio, tangents=True, webp=True))
    scan = export_objects(output / "scan.glb", [scan_wafer(scene, templates["scan-plane"])])
    material, = scan["materials"]
    assert len(scan["images"]) == 1 and material.get("alphaMode") == "BLEND" and material["doubleSided"]
    assert "KHR_materials_unlit" in material["extensions"]
    assert len(scan["meshes"]) == 1 and scan["accessors"][scan["meshes"][0]["primitives"][0]["indices"]]["count"] == 6
    marker = export_objects(output / "marker.glb", scan_marker(scene, templates["scan-marker"]))
    outline = next(mat for mat in marker["materials"] if mat["name"] == "Amber · dark outline")
    assert "KHR_materials_unlit" in outline["extensions"]
    export_environment(output / "studio-small-09.json", world)
    bpy.data.collections.remove(source)


if __name__ == "__main__":
    main()
