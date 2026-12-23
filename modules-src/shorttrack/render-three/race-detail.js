import * as THREE from 'three'

// Keep the finish independent of the race RNG and replay order.
function random(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

// One full lap of permanent wear. Canvas Y runs opposite the ribbon's V.
// Work in metres so a half-mile oval gets the same tyre widths as a bullring.
export function surfaceHistory(g, w, h, width, lap, groove, dirt) {
  const rand = random(8137)
  g.save()
  g.scale(w / width, h / lap)
  g.lineCap = 'round'
  const edge = g.createLinearGradient(0, 0, width, 0)
  for (const [t, a] of [[0,.34],[.025,.13],[.075,0],[.85,0],[.965,.17],[1,.64]]) {
    edge.addColorStop(t, 'rgba(27,19,15,' + a + ')')
  }
  g.fillStyle = edge
  g.fillRect(0, 0, width, lap)

  // Ragged patch boundaries, aggregate loss and sealed expansion cracks.
  function seam(x, y, dx, dy, steps, branch) {
    g.beginPath()
    g.moveTo(x, y)
    for (let i = 0; i < steps; i++) {
      x += dx + (rand() - .5) * .19
      y += dy + (rand() - .5) * .24
      g.lineTo(x, y)
    }
    g.strokeStyle = 'rgba(26,23,20,.15)'
    g.lineWidth = branch ? .065 : .145
    g.stroke()
    g.strokeStyle = 'rgba(9,10,11,.46)'
    g.lineWidth = branch ? .027 : .054
    g.stroke()
  }
  if (!dirt) {
    for (let i = 0; i < lap / 17; i++) {
      const x = rand() * width, y = rand() * lap
      const span = 1 + rand() * 3
      g.fillStyle = rand() < .65 ? 'rgba(15,18,23,.16)' : 'rgba(183,171,147,.085)'
      g.fillRect(x, y, span, 2 + rand() * 9)
      seam(x, y, .14, .02, Math.ceil(span / .14), false)
      seam(x, y, -.04, .15, 16, true)
    }
    for (let i = 0; i < lap / 9; i++) {
      const x = rand() * width, y = rand() * lap
      seam(x, y, .11, .055, 12 + rand() * 56, false)
      seam(x, y, .08, -.13, 4 + rand() * 15, true)
    }
  }

  // Arcs share a slip angle across both tyres. Break up their edges with fine
  // striations and fade both ends rather than repeating a skid texture.
  for (let i = 0; i < lap * (dirt ? 1.6 : .19); i++) {
    const len = 4 + rand() * (dirt ? 34 : 19)
    const y = rand() * Math.max(0, lap - len)
    const lane = rand() < .6 ? (rand() - .5) * 6 : (rand() - .5) * width
    const drift = (rand() - .5) * (dirt ? 1.2 : 4)
    const ink = dirt && rand() < .4 ? '228,173,116' : dirt ? '45,24,12' : '11,11,13'
    const strip = g.createLinearGradient(0,y,0,y+len)
    strip.addColorStop(0,'rgba('+ink+',0)')
    strip.addColorStop(.35,'rgba('+ink+','+(.09+rand()*.26)+')')
    strip.addColorStop(1,'rgba('+ink+',0)')
    g.strokeStyle = strip
    for (const tyre of [-.81,.81]) {
      for (let pass = 0; pass < (dirt ? 2 : 4); pass++) {
        g.beginPath()
        const off = tyre + lane + (pass - 1.5) * .073
        g.lineWidth = dirt ? .035 + rand() * .06 : .055 + rand() * .038
        for (let j = 0; j <= 32; j++) {
          const t = j / 32, s = y + len * t
          const x = width / 2 + groove(lap - s) + off + drift * t * t
          g.lineTo(x + rand() * .026, s)
        }
        g.stroke()
      }
    }
  }

  // Loose rubber and clay collect away from the swept racing line.
  for (let i = 0; i < lap * 44; i++) {
    const y = rand() * lap, x = rand() * width
    if (Math.abs(x - width / 2 - groove(lap - y)) < 3.5 && rand() < .97) continue
    const r = .025 + rand() ** 3 * .092
    g.fillStyle = dirt ? 'rgba(66,33,18,.53)' : 'rgba(12,10,11,.68)'
    g.fillRect(x,y,r,r*1.8)
    g.fillStyle = 'rgba(245,211,168,.36)'
    g.fillRect(x,y,r,.028)
  }
  g.restore()
}

export function floodlights(g,w,h) {
  g.fillStyle = '#101318'
  g.fillRect(0,0,w,h)
  for (let y = 32; y < h; y += 64) {
    for (let x = 32; x < w; x += 64) {
      const lens = g.createRadialGradient(x-3,y-4,2,x,y,30)
      for (const [r,c] of [[0,'#ffffff'],[.45,'#fff9e2'],[.63,'#b4c6d2'],[.74,'#67717c'],[.81,'#222931'],[.9,'#59616a'],[1,'#101318']]) lens.addColorStop(r,c)
      g.fillStyle = lens
      g.fillRect(x-32,y-32,64,64)
    }
  }
}

export function wallFinish(g,w,h) {
  const rand = random(411)
  const wash = g.createLinearGradient(0,0,0,h)
  for (const [y,c] of [[0,'#ffffff82'],[.035,'#49433b45'],[.23,'#32281e05'],[.72,'#463b3213'],[1,'#211d1ac0']]) wash.addColorStop(y,c)
  g.fillStyle = wash
  g.fillRect(0,0,w,h)
  for (let i = 0; i < 3400; i++) {
    g.fillStyle = i % 2 ? '#231f191f' : '#fffaf122'
    g.fillRect(rand()*w,rand()*h,1+rand()*2,rand()**6*16+1)
  }
  for (let x = 0; x < w; x += w/8) {
    for (const y of [10,h-13]) {
      for (const dx of [-7,7]) {
        g.fillStyle = '#211f20ab'
        g.fillRect((x+dx+w)%w,y,4,5)
        g.fillStyle = '#b6b4af'
        g.fillRect((x+dx+w)%w,y,3,2)
      }
    }
  }
}

// Shared cutout for distant spruce stands. Crossed planes keep the silhouette
// legible from the infield and the reverse camera without per-tree billboarding.
export function spruce(g,w,h) {
  const r = random(197)
  g.scale(w / 256,h / 512)
  g.fillStyle = '#43392b'
  g.fillRect(125,12,6,500)
  g.lineCap = 'round'
  for (let i = 0; i < 183; i++) {
    const t = 1 - i/184, y = 10 + t * 393
    const span = (7 + t * 114) * (.42 + r() * .58) * (i%2 ? 1 : -1)
    const droop = (r() * 34 + 12) * t
    const shade = Math.round(33 + (1-t)*23 + r()*25)
    g.strokeStyle = '#424133'
    g.lineWidth = 2
    g.beginPath()
    g.moveTo(128,y)
    g.lineTo(128+span,y+droop)
    g.stroke()
    for (let j=0;j<36;j++) {
      const f = j/36, x = 128 + span*f
      const base = y + droop*f + Math.sin(f*Math.PI)*9*t
      const length = (4 + r()*19) * (1.35-f*.6)
      g.strokeStyle = 'hsl(77,9%,'+(shade + r()*15)+'%)'
      g.lineWidth = 2 + r()*4
      g.beginPath()
      g.moveTo(x,base)
      g.lineTo(x + Math.sign(span)*length*.49,base + length*(r()-.46)*2)
      g.stroke()
    }
  }
}

// One draw for the entire field, including vehicles whose shadow maps are off.
// Root orientation follows the banking, independently of suspension/body roll.
export function contactField(scene, canvasTex, cast = null) {
  const map = canvasTex(128,256,(g,w,h)=>{
    const data = g.createImageData(w,h)
    for (let j=0;j<h;j++) for (let i=0;i<w;i++) {
      const x = Math.abs((i+.5)/w-.5)*4.6
      const z = Math.abs((j+.5)/h-.5)*7.4
      const d = Math.hypot(Math.max(0,x-.62),Math.max(0,z-1.85))
      const rim = Math.min(1,Math.max(0,(2.3-x)*2.5))*Math.min(1,Math.max(0,(3.7-z)*2.5))
      const body = (cast ? .8*Math.exp(-3.4*d*d*d) : .78*Math.exp(-2*d*d))*rim
      const tyre = Math.exp(-17*((x-.87)**2+(z-1.4)**2))
      data.data[4*(j*w+i)+3] = Math.min(250,255*(body+.52*tyre))
    }
    g.putImageData(data,0,0)
  })
  const mat = new THREE.MeshBasicMaterial({map,transparent:true,depthWrite:false,
    polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2})
  const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(4.6,7.4).rotateX(-Math.PI/2),mat,128)
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  mesh.frustumCulled = false
  mesh.renderOrder = 2
  mesh.count = 0
  scene.add(mesh)
  const matrix = new THREE.Matrix4(), local = new THREE.Matrix4()
  // With no shadow map the blob leans away from the sun, along the road's own slope.
  const along = new THREE.Vector3(), up = new THREE.Vector3()
  function shift(root,lean) {
    up.set(0,1,0).applyQuaternion(root.quaternion)
    along.copy(lean).addScaledVector(up,-lean.dot(up))
    matrix.elements[12] += along.x; matrix.elements[13] += along.y; matrix.elements[14] += along.z
  }
  function add(c) {
    if (!c?.m.root.visible || mesh.count >= mesh.instanceMatrix.count) return
    const k = c.m.tm ? .9 : c.m.size || 1
    local.makeScale(k,1,k).setPosition(0,.028,0)
    // Car model metres are independent of the simulation's root scale.
    matrix.makeRotationFromQuaternion(c.m.root.quaternion).setPosition(c.m.root.position)
    const lean = cast?.()
    if (lean) shift(c.m.root,lean)
    mesh.setMatrixAt(mesh.count++,matrix.multiply(local))
  }
  return (cars,preview)=>{
    mesh.count = 0
    cars.forEach(add)
    if (preview) add(preview)
    mesh.visible = mesh.count > 0
    mesh.instanceMatrix.needsUpdate = true
  }
}

export function plume(g,w,h) {
  const r = random(237)
  for (let i=0;i<90;i++) {
    const angle = r()*Math.PI*2, radius = r()**.65*.34
    const x = (.5+Math.cos(angle)*radius)*w, y = (.5+Math.sin(angle)*radius)*h
    const size = (.5-radius)*(.3+.7*r())*w
    const cloud = g.createRadialGradient(x,y,0,x,y,size)
    cloud.addColorStop(0,'rgba(255,255,255,.22)')
    cloud.addColorStop(1,'rgba(198,205,215,0)')
    g.fillStyle = cloud
    g.fillRect(x-size,y-size,2*size,2*size)
  }
}

// Smooth falloff between the ten fixed lights even without clustered lighting.
// Update the existing road vertices only when switching between day and night.
export function lightRoad(road, lap) {
  const count = road.attributes.position.count
  const color = new THREE.BufferAttribute(new Float32Array(count*3).fill(1),3)
  road.setAttribute('color',color)
  return night => {
    for (let i=0;i<count;i++) {
      const s = Math.floor(i/2)*lap/(count/2-1)
      const alignment = .5 + .5*Math.cos((s-8)*Math.PI*20/lap)
      const strength = night ? alignment*(i%2 ? .54 : .31) : 0
      const level = night ? .74 + strength : 1
      color.setXYZ(i,level+strength*.10,level+strength*.04,level)
    }
    color.needsUpdate = true
  }
}

// In the panel's local coordinates, X runs forward and Y is height in metres.
// Bake into the side and end panels, leaving race numbers on their own layer.
export function panelFinish(g, dirt, seed, halfWidth) {
  const r = random(seed)
  g.save()
  const film = g.createLinearGradient(0,.09,0,.64)
  film.addColorStop(0,dirt ? '#8a5637ce' : '#13141686')
  film.addColorStop(.41,dirt ? '#86573962' : '#27242622')
  film.addColorStop(1,dirt ? '#80583700' : '#231f1c00')
  g.fillStyle = film
  g.fillRect(-halfWidth,0,halfWidth*2,.65)
  for (let i=0;i<(dirt ? 830 : 225);i++) {
    const x = (r()*2-1)*halfWidth, y = .115 + r()**2*.66
    const size = .003 + r()**3*(dirt ? .021 : .011)
    g.fillStyle = dirt ? (i%3 ? '#65381f82' : '#c99a608e') : '#19171870'
    g.fillRect(x,y,size*(1+r()*1.8),size)
  }
  g.fillStyle = '#17181c6b'
  g.fillRect(-halfWidth,.165,halfWidth*2,.009)
  g.fillStyle = '#fff7eb61'
  g.fillRect(-halfWidth,.174,halfWidth*2,.004)
  for(let x=-halfWidth+.08;x<halfWidth;x+=.18) {
    g.fillStyle = '#1e2023aa'
    g.beginPath()
    g.arc(x,.207,.012,0,Math.PI*2)
    g.fill()
    g.fillStyle = '#e5e8e8bb'
    g.fillRect(x-.006,.206,.011,.008)
  }
  g.restore()
}
