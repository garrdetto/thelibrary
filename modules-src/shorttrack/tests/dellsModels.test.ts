import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { TRACKS, makeConfig } from '../next/sim/config'
import { Track } from '../next/sim/track'
import { dellsModels, pavement } from '../dells-models.js'
import { smoothPaint, dentParts, undentParts } from '../body-dents.js'
import { tierOf } from '../next/render/quality'

test('Dells pavement follows the full bank and closes at the lap seam', () => {
  const t = new Track(TRACKS.dellswide, makeConfig(TRACKS.dellswide))
  const g = pavement(t)
  const { position: p, normal: n, uv } = g.attributes
  assert.equal(p.count, 721 * 9)
  for (let i = 0; i < p.count; i++) {
    const s = uv.getY(i) / Math.round(t.P/10) * t.P
    const lat = (uv.getX(i)*2-1)*t.HW
    assert.ok(Math.abs(p.getY(i) - t.heightAt(s,lat)) < 0.001)
    assert.ok(n.getY(i)>0.9)
  }
  assert.equal(tierOf('', 'ultra'), 'ultra')
  assert.equal(tierOf('?quality=low', 'ultra'), 'low')
})

test('Dells stand sections leave a clear stair aisle', () => {
  const scene = new THREE.Scene(), kit = dellsModels(scene)
  kit.row('bleacher', 0, 20, [10], (s:number) => [s,0,0])
  kit.finish()
  const seats = scene.children[0] as THREE.InstancedMesh
  seats.geometry.computeBoundingBox()
  for (let i=0; i<seats.count; i++) {
    const m = new THREE.Matrix4()
    seats.getMatrixAt(i,m)
    const bounds = seats.geometry.boundingBox!.clone().applyMatrix4(m)
    assert.ok(bounds.max.x < 9.28 || bounds.min.x > 10.72)
  }
})

test('paint smoothing keeps hard edges and repeated impacts stay within the repairable envelope', () => {
  const geo = new THREE.BoxGeometry(2,2,2,8,8,8)
  const orig = Float32Array.from(geo.attributes.position.array)
  const normals = Float32Array.from(geo.attributes.normal.array)
  smoothPaint(geo)
  assert.deepEqual(geo.attributes.normal.array, normals)
  const parts = [{ geo, orig }]
  for (let k=0;k<20;k++) dentParts(parts,[1,0,0],[-1,0,0],1,50)
  const pos = geo.attributes.position.array
  assert.ok(pos.some((x,i) => x !== orig[i]))
  for (let i=0;i<pos.length;i+=3) assert.ok(Math.hypot(pos[i]-orig[i],pos[i+1]-orig[i+1],pos[i+2]-orig[i+2]) <= 0.21001)
  undentParts(parts)
  assert.deepEqual(pos,orig)
  assert.deepEqual(geo.attributes.normal.array,normals)
})
