"""
Export the rollator assembly from Fusion for the website.

Writes into OUT_DIR (the site's public/models folder):
  - <key>.step, <key>.f3d, <key>.stl  for every unique part (component with bodies)
  - <key>.step, <key>.f3d             for every subassembly and the full assembly
  - manifest.json                     part list, placements, colours, dimensions, fold joints

Run it again whenever the CAD changes. In Fusion: Utilities > Add-Ins > Scripts and Add-Ins,
add this file, set OUT_DIR below, then Run. The text in src/content.js is kept separately,
so re-exporting never overwrites your descriptions.
"""
import adsk.core, adsk.fusion, json, os, re

OUT_DIR = os.path.expanduser('~/Brico Website/public/models')
EXPORT_CAD = True   # set False to only rewrite manifest.json + meshes (much faster)


def slug(s):
    s = s.lower().replace('"', 'in').replace('/', '-')
    return re.sub(r'[^a-z0-9]+', '-', s).strip('-')


def colour_of(appearance):
    if not appearance:
        return None
    props = appearance.appearanceProperties
    for pid in ('opaque_albedo', 'generic_diffuse', 'metal_f0', 'layered_diffuse', 'transparent_color', 'surface_albedo'):
        p = props.itemById(pid)
        if p and p.objectType == adsk.core.ColorProperty.classType() and p.value:
            c = p.value
            return '#%02x%02x%02x' % (c.red, c.green, c.blue)
    for i in range(props.count):
        p = props.item(i)
        if p.objectType == adsk.core.ColorProperty.classType() and p.value:
            c = p.value
            return '#%02x%02x%02x' % (c.red, c.green, c.blue)
    return None


def local_box_mm(comp):
    mn = [1e9] * 3
    mx = [-1e9] * 3
    for b in comp.bRepBodies:
        bb = b.boundingBox
        for i, a in enumerate('xyz'):
            mn[i] = min(mn[i], getattr(bb.minPoint, a))
            mx[i] = max(mx[i], getattr(bb.maxPoint, a))
    return [round(v * 10, 2) for v in mn], [round(v * 10, 2) for v in mx]


def matrix_mm(m3d):
    a = m3d.asArray()
    return [round(v * 10, 4) if i in (3, 7, 11) else round(v, 6) for i, v in enumerate(a)]


def run(_context: str):
    app = adsk.core.Application.get()
    design = adsk.fusion.Design.cast(app.activeProduct)
    root = design.rootComponent
    em = design.exportManager
    os.makedirs(OUT_DIR, exist_ok=True)

    def export_cad(comp, key):
        if not EXPORT_CAD:
            return
        em.execute(em.createSTEPExportOptions(os.path.join(OUT_DIR, key + '.step'), comp))
        em.execute(em.createFusionArchiveExportOptions(os.path.join(OUT_DIR, key + '.f3d'), comp))

    parts, subs, occs = {}, {}, []
    for o in root.allOccurrences:
        comp = o.component
        key = slug(comp.name)
        top = o.fullPathName.split('+')[0]
        parent = o.assemblyContext.fullPathName if o.assemblyContext else None

        if comp.bRepBodies.count == 0:
            subs.setdefault(key, {'key': key, 'fusionName': comp.name, 'instances': []})
            subs[key]['instances'].append(o.fullPathName)
            continue

        if key not in parts:
            mn, mx = local_box_mm(comp)
            body_colour = colour_of(comp.bRepBodies.item(0).appearance)
            parts[key] = {
                'key': key,
                'fusionName': comp.name,
                'partNumber': comp.partNumber,
                'fusionDescription': comp.description,
                'fusionMaterial': sorted({b.material.name for b in comp.bRepBodies if b.material}),
                'bodies': comp.bRepBodies.count,
                'boxMin': mn,
                'boxMax': mx,
                'size': [round(mx[i] - mn[i], 2) for i in range(3)],
                'volumeCm3': round(sum(b.volume for b in comp.bRepBodies), 3),
                'colour': body_colour,
            }
            stl = em.createSTLExportOptions(comp, os.path.join(OUT_DIR, key + '.stl'))
            stl.meshRefinement = adsk.fusion.MeshRefinementSettings.MeshRefinementMedium
            stl.isBinaryFormat = True
            stl.unitType = adsk.fusion.DistanceUnits.MillimeterDistanceUnits
            stl.sendToPrintUtility = False
            em.execute(stl)
            export_cad(comp, key)

        colour = colour_of(o.appearance) or parts[key]['colour']
        occs.append({
            'path': o.fullPathName,
            'part': key,
            'top': top,
            'parent': parent,
            'matrix': matrix_mm(o.transform2),
            'colour': colour,
            'visible': o.isVisible,
        })

    for key in subs:
        for o in root.allOccurrences:
            if slug(o.component.name) == key:
                export_cad(o.component, key)
                break

    if EXPORT_CAD:
        export_cad(root, 'full-assembly')

    revolutes = []
    for o in root.allOccurrences:
        for j in o.component.joints:
            if j.jointMotion.jointType != adsk.fusion.JointTypes.RevoluteJointType:
                continue
            jp = j.createForAssemblyContext(o)
            g = jp.geometryOrOriginOne
            lim = j.jointMotion.rotationLimits
            revolutes.append({
                'name': j.name,
                'context': o.fullPathName,
                'one': jp.occurrenceOne.fullPathName,
                'two': jp.occurrenceTwo.fullPathName,
                'origin': [round(g.origin.x * 10, 3), round(g.origin.y * 10, 3), round(g.origin.z * 10, 3)],
                'axis': [round(g.primaryAxisVector.x, 6), round(g.primaryAxisVector.y, 6), round(g.primaryAxisVector.z, 6)],
                'value': j.jointMotion.rotationValue,
                'min': lim.minimumValue if lim.isMinimumValueEnabled else None,
                'max': lim.maximumValue if lim.isMaximumValueEnabled else None,
            })

    manifest = {
        'source': app.activeDocument.name,
        'units': 'mm',
        'up': 'z',
        'parts': list(parts.values()),
        'subassemblies': list(subs.values()),
        'occurrences': occs,
        'revolutes': revolutes,
    }
    with open(os.path.join(OUT_DIR, 'manifest.json'), 'w') as f:
        json.dump(manifest, f, indent=1)
    print('exported %d parts, %d subassemblies, %d placements to %s' % (len(parts), len(subs), len(occs), OUT_DIR))
