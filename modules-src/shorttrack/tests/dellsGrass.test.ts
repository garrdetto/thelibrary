import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeDellsGrass, dellsGrassSurface } from '../dells-grass.js'
import { dellsInfield } from '../shared/DellsScenery'

test('Dells 3D grass keeps the checkers, apron and pit lane clear', () => {
  const b = { L: 100, TURN: Math.PI*50, P: 200 + Math.PI*100, HW: 9 }
  const f = dellsInfield(b, 50)
  assert.equal(dellsGrassSurface(f,b.HW,50,-b.HW-3,0),null)
  assert.equal(dellsGrassSurface(f,b.HW,30,-b.HW-0.3,1),null)
  assert.equal(dellsGrassSurface(f,b.HW,(f.backLane.s0+f.backLane.s1)*0.5,-b.HW-2,0),null)
  assert.equal(dellsGrassSurface(f,b.HW,20,-b.HW-3,0),-0.012)
})

test('Dells 3D grass is bounded, masks paved samples and is disabled on Low', () => {
  const r=30, center=(s:number)=>({x:Math.cos(s/r)*r,z:Math.sin(s/r)*r,nx:Math.cos(s/r),nz:Math.sin(s/r)})
  const grass=makeDellsGrass({P:Math.PI*2*r,HW:9,center,sample:(_s:number,lat:number)=>lat>=15?0:null})
  assert.equal(grass.root.visible,false)
  grass.setQuality('high')
  for(let i=0;i<16;i++)grass.update(47,0)
  assert.ok(grass.root.children.length>0&&grass.root.children.length<=18)
  for(const raw of grass.root.children){
    const mesh=raw as import('three').Mesh
    const p=mesh.geometry.attributes.position
    for(let i=0;i<p.count;i++)assert.ok(Math.hypot(p.getX(i)+mesh.position.x,p.getZ(i)+mesh.position.z)>44.78)
  }
  grass.update(999,999)
  assert.ok(grass.root.children.every(m=>!m.visible))
  assert.ok(grass.root.children.length<=12)
  grass.setQuality('low')
  assert.equal(grass.root.visible,false)
  assert.equal(grass.root.children.length,0)
})
