"""Run with blender -b -t 4 -P scripts/blender/shorttrack/dells_details.py from the repository."""
import bpy
import bmesh
import json
from mathutils import Vector
from pathlib import Path

bpy.ops.wm.read_factory_settings(use_empty=True)
kit = {}
steel, zinc, dark, gold, lens, black, red = '858e97','c4c9ca','34414a','e1ad39','f5f3dc','1d2328','c63b30'
materials = {}

def start(name):
    global bm, label
    label, bm = name, bmesh.new()

def xyz(p):
    return Vector((p[0], -p[2], p[1]))

def piece(result, center, color, rotation=None):
    if color not in materials:
        m = bpy.data.materials.new(color)
        m.diffuse_color = [pow(int(color[i:i+2],16)/255,2.2) for i in (0,2,4)] + [1]
        m.roughness = 0.88
        materials[color] = m
    for v in result['verts']:
        if rotation:
            v.co = rotation @ v.co
        v.co += xyz(center)
        for f in v.link_faces:
            f.material_index = list(materials).index(color)

def box(x,y,z,w,h,d,color,bevel=0):
    previous = set(bm.verts) if bevel else None
    r = bmesh.ops.create_cube(bm,size=1)
    for v in r['verts']:
        v.co.x *= w
        v.co.y *= d
        v.co.z *= h
    if bevel:
        edges = list({e for v in r['verts'] for e in v.link_edges})
        bmesh.ops.bevel(bm,geom=edges,offset=bevel,segments=1,affect='EDGES')
        r['verts'] = [v for v in bm.verts if v not in previous]
    piece(r,(x,y,z),color)


def rod(a,b,r,c,n=8):
    axis = xyz(b)-xyz(a)
    result = bmesh.ops.create_cone(bm,cap_ends=True,segments=n,radius1=r,radius2=r,depth=axis.length)
    piece(result,[(x+y)/2 for x,y in zip(a,b)],c,axis.to_track_quat('Z','Y'))


def end():
    mesh = bpy.data.meshes.new(label)
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    for m in materials.values():
        mesh.materials.append(m)
    obj = bpy.data.objects.new(label,mesh)
    bpy.context.collection.objects.link(obj)
    obj.location.x = len(kit)*12
    mesh.calc_loop_triangles()
    kit[label] = [[round(c*1000) for v in mesh.vertices for c in (v.co.x,v.co.z,-v.co.y)],
                  [i for t in mesh.loop_triangles for i in (*t.vertices,t.material_index)]]

start('pavement')
rows = [[bm.verts.new(xyz((i/8,0,j/8))) for j in range(9)] for i in range(9)]
for i in range(8):
    for j in range(8):
        bm.faces.new([rows[i][j],rows[i][j+1],rows[i+1][j+1],rows[i+1][j]])
end()
start('terrace')
box(0,-.032,0,1,.064,.31,'527764',.012)
box(0,-.075,-.11,.994,.028,.035,'304e40')
box(0,-.075,.11,.994,.028,.035,'304e40')
end()
start('bleacher')
box(0,-.04,0,1,.08,.29,zinc,.016)
box(0,-.09,0,.998,.05,.18,steel)
for z in [-.09,0,.09]:
    box(0,.001,z,.994,.003,.009,'959fa3')
end()
start('stair')
box(0,-.12,0,1.2,.24,.98,'95938b',.018)
box(0,.002,-.438,1.16,.005,.068,gold)
for z in [-.33,-.28]:
    box(0,.001,z,1.12,.003,.02,dark)
end()
start('catch')
box(0,.07,0,.18,.14,.18,dark,.012)
rod((0,0,0),(0,4.58,0),.055,steel)
rod((0,4.55,0),(0,5.06,-.79),.045,zinc)
rod((0,4,0),(0,4.82,-.4),.027,steel)
for y in [.22,1.56,3,4.52]:
    box(0,y,0,.16,.075,.15,dark)
end()
start('flood')
for x in [-3,-1,1,3]:
    box(x,0,-.36,.14,4,.16,steel)
    for y in [-.94,.94]:
        rod((x,y,-.36),(x,y,.24),.84,dark,12)
        rod((x,y,.24),(x,y,.32),.754,zinc,12)
        rod((x,y,.32),(x,y,.34),.67,lens,12)
        box(x,y+.78,.34,1.62,.07,.66,dark)
for y in [-1.9,0,1.9]:
    box(0,y,-.32,8,.11,.15,steel)
end()
start('stand')
box(0,0,0,2.76,.19,2.3,dark,.04)
for x in [-1.28,1.28]:
    rod((0,-1.95,.8),(x,-.08,-.98),.074,steel)
    rod((0,-1.95,.8),(x,-.08,.98),.074,steel)
    for z in [-1.03,0,1.03]:
        rod((x,0,z),(x,1.22,z),.042,zinc)
    for y in [.55,1.2]:
        rod((x,y,-1.04),(x,y,1.04),.041,zinc)
for z in [-1.03,1.03]:
    for y in [.55,1.2]:
        rod((-1.3,y,z),(1.3,y,z),.042,zinc)
for i in range(12):
    for j in range(3):
        box((i-5.5)*.213,.22+j*.213,-1.066,.213,.213,.043,black if (i+j)%2 else lens)
for x in [-.35,.35]:
    rod((x,-6.68,1.18),(x,1.22,1.18),.035,zinc)
for i in range(21):
    rod((-.35,-6.42+i*.32,1.18),(.35,-6.42+i*.32,1.18),.025,steel)
end()
start('pylon')
box(0,10.14,0,2.32,.14,.87,black,.04)
box(0,1.62,0,2.3,.14,.87,dark)
for x in [-1.074,1.074]:
    box(x,5.89,0,.075,8.44,.78,steel)
for y in [2,4,6,8,10]:
    box(0,y,0,2.22,.065,.69,dark)
end()
for trailer in [True,False]:
    start('hauler' if trailer else 'parked')
    for sign in [-1,1]:
        for z in ([-4.8,-3.62,4.5,6.73] if trailer else [-1.45,1.45]):
            w,r = (1.28,.51) if trailer else (1.01,.34)
            rod((sign*(w-.21),r,z),(sign*(w+.04),r,z),r,black,12)
            rod((sign*w,r,z),(sign*(w+.055),r,z),r*.59,steel,10)
        if trailer:
            box(sign*1.18,2.48,6.65,.085,.8,1.7,dark)
            box(sign*1.3,1.18,-.8,.05,.12,10.95,zinc)
            box(sign*.58,2.54,-6.35,.045,2.97,.045,steel)
            box(sign*1.04,1.18,-6.36,.25,.19,.07,red)
        else:
            box(sign*.756,1.15,-.25,.024,.39,1.86,dark)
            box(sign*.72,.77,2.36,.38,.14,.04,lens)
            box(sign*.72,.77,-2.36,.38,.14,.04,red)
    if trailer:
        box(0,2.48,7.71,2.22,.84,.08,dark,.03)
        box(0,1.45,7.71,1.48,.81,.09,black)
        box(0,.79,7.74,2.44,.18,.13,zinc)
    else:
        for z in [-1.26,.76]:
            box(0,1.16,z,1.4,.38,.035,dark)
        box(0,.55,2.36,.92,.2,.045,black)
    end()

start('vent')
box(0,.065,0,1.65,.13,1.17,dark)
box(0,.5,0,1.54,.8,1.05,zinc,.03)
for j in range(6):
    box(0,.24+.095*j,-.532,1.31,.047,.04,dark)
rod((0,.9,0),(0,.95,0),.394,dark,16)
for i in range(-3,4):
    box(i*.1,.964,0,.017,.02,.78,steel)
end()
start('wheel')
rod((-.17,0,0),(.17,0,0),.42,black,20)
rod((-.18,0,0),(.18,0,0),.254,steel,16)
rod((-.19,0,0),(.19,0,0),.114,dark,12)
end()
start('rescue')
for side in [-1,1]:
    box(.984*side,2.06,-1.88,.037,.54,1.4,dark)
    box(1.17*side,2.05,-1.3,.16,.36,.15,black,.03)
    box(1.05*side,2,-1.3,.27,.05,.04,zinc)
    box(.787*side,1.41,-.089,.35,.22,.06,lens)
    box(.63*side,2.536,-1.9,.37,.14,.24,gold)
box(0,2.46,-1.9,1.73,.087,.27,dark)
box(0,1.3,-.08,1.09,.51,.05,black)
for i in range(5):
    box(0,1.1+.097*i,-.047,1,.025,.034,zinc)
box(0,.87,0,2.14,.22,.23,steel,.035)
end()

path = Path('modules-src/shorttrack/dells-details.json')
path.write_text(json.dumps(dict(colors=list(materials),parts=kit),separators=(',',':'))+'\n', newline='\n')
print('Exported',[(k,len(v[1])//4) for k,v in kit.items()])

