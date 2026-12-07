export interface ArenaExports {
  memory: WebAssembly.Memory
  __wasm_call_ctors(): void
  arena_alloc(bytes: number): number
  arena_free(pointer: number): void
  state_ptr(): number
  state_size(): number
  events_ptr(): number
  events_count(): number
  events_clear(): void
  arena_init(level: number, width: number, height: number): number
  arena_resize(width: number, height: number): void
  arena_frame(time: number, dt: number): void
  input_keys(keys: number): void
  input_look(dx: number, dy: number): void
  input_select(id: number): void
  input_cycle(step: number): void
  input_reload(): void
  input_grenade(): void
  input_zoom_step(): void
  set_sensitivity(scale: number): void
  player_respawn(x: number, y: number, z: number, yaw: number): void
  player_alive(alive: number): void
  player_kick(pitch: number, yaw: number, recover: number): void
  player_hurt_flash(amount: number): void
  weapon_spec(id: number, mode: number, burst: number, magazine: number, floats: number): void
  grenade_spec(fuse: number, radius: number, inner: number, damage: number, speed: number, lift: number): void
  weapons_enable(enabled: number): void
  weapons_refill(): void
  weapons_reserve(rounds: number): void
  weapons_total(): number
  weapons_grenades(count: number, regen: number): void
  weapons_force(id: number): void
  set_tracers(count: number, a: number, b: number, c: number): void
  soldier_create(team: number): number
  soldier_remove(id: number): void
  soldier_pose(id: number, x: number, y: number, z: number, yaw: number, pitch: number, action: number, weapon: number): void
  soldier_alive(id: number, alive: number): void
  soldier_teleport(id: number, x: number, y: number, z: number): void
  soldiers_clear(): void
  remote_shot(weapon: number, ox: number, oy: number, oz: number, ex: number, ey: number, ez: number, color: number, hitPlayer: number): void
  grenade_remote(x: number, y: number, z: number, vx: number, vy: number, vz: number, fuse: number): number
  grenade_detonate(id: number, x: number, y: number, z: number): number
  fx_explosion(x: number, y: number, z: number): void
  grenades_clear(): void
  targets_setup(count: number): void
  target_raise(slot: number, x: number, y: number, z: number, yaw: number, life: number, slide: number): void
  target_state(slot: number): number
  targets_clear(): void
  raiders_clear(): void
  raider_spawn(x: number, y: number, z: number, scale: number): void
  raiders_configure(speed: number, playerAlive: number, active: number): void
  raiders_alive(): number
  raider_tuning(health: number, bat: number, reach: number, windup: number, swing: number, recover: number): void
  line_of_sight(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number
  arena_spawn(team: number, out: number): void
  effects_clear(): void
  marks_upgrade(kill: number, headshot: number): void
  marks_clear(): void
  model_reset(slot: number): void
  model_node(slot: number, parent: number, trs: number, name: number, nameLength: number): number
  mesh_upload(vertices: number, vertexCount: number, indices: number, indexCount: number, needTangents: number): number
  material_model(albedo: number, normal: number, orm: number, r: number, g: number, b: number, rough: number, metal: number, doubleSided: number, emissive: number): number
  model_prim(slot: number, node: number, mesh: number, material: number): void
  model_finish(slot: number): void
}

type Handle = WebGLShader | WebGLProgram | WebGLBuffer | WebGLVertexArrayObject | WebGLTexture | WebGLFramebuffer | WebGLUniformLocation

export class GlBridge {
  private readonly handles: (Handle | null)[] = [null]
  private memory: WebAssembly.Memory | null = null
  private bytes = new Uint8Array(0)
  private floats = new Float32Array(0)
  private readonly decoder = new TextDecoder()
  private readonly anisotropy: { ext: EXT_texture_filter_anisotropic | null; max: number }
  readonly errors: string[] = []

  constructor(readonly gl: WebGL2RenderingContext) {
    const ext = gl.getExtension('EXT_texture_filter_anisotropic')
    this.anisotropy = { ext, max: ext ? (gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number) : 1 }
  }

  attach(memory: WebAssembly.Memory): void {
    this.memory = memory
    this.refresh()
  }

  private refresh(): void {
    if (!this.memory) return
    if (this.bytes.buffer !== this.memory.buffer) {
      this.bytes = new Uint8Array(this.memory.buffer)
      this.floats = new Float32Array(this.memory.buffer)
    }
  }

  view(): { bytes: Uint8Array; floats: Float32Array; buffer: ArrayBuffer } {
    this.refresh()
    return { bytes: this.bytes, floats: this.floats, buffer: this.memory?.buffer as ArrayBuffer }
  }

  register(handle: Handle | null): number {
    if (!handle) return 0
    this.handles.push(handle)
    return this.handles.length - 1
  }

  private get<T extends Handle>(id: number): T | null {
    return (this.handles[id] ?? null) as T | null
  }

  private text(pointer: number, length: number): string {
    this.refresh()
    return this.decoder.decode(this.bytes.subarray(pointer, pointer + length))
  }

  private bytesAt(pointer: number, length: number): Uint8Array {
    this.refresh()
    return this.bytes.subarray(pointer, pointer + length)
  }

  private floatsAt(pointer: number, count: number): Float32Array {
    this.refresh()
    return this.floats.subarray(pointer >> 2, (pointer >> 2) + count)
  }

  imports(): Record<string, (...args: number[]) => number | void> {
    const gl = this.gl
    const self = this
    return {
      hostLog: (pointer, length) => { console.info(`[arena] ${self.text(pointer, length)}`) },
      glCreateShader: type => self.register(gl.createShader(type)),
      glShaderSource: (shader, pointer, length) => gl.shaderSource(self.get<WebGLShader>(shader) as WebGLShader, self.text(pointer, length)),
      glCompileShader: shader => {
        const handle = self.get<WebGLShader>(shader) as WebGLShader
        gl.compileShader(handle)
        return 1
      },
      glCreateProgram: () => self.register(gl.createProgram()),
      glAttachShader: (program, shader) => gl.attachShader(self.get<WebGLProgram>(program) as WebGLProgram, self.get<WebGLShader>(shader) as WebGLShader),
      glBindAttribLocation: (program, index, pointer, length) => gl.bindAttribLocation(self.get<WebGLProgram>(program) as WebGLProgram, index, self.text(pointer, length)),
      glLinkProgram: (program, pointer, length) => {
        const handle = self.get<WebGLProgram>(program) as WebGLProgram
        gl.linkProgram(handle)
        if (gl.getProgramParameter(handle, gl.LINK_STATUS)) return 1
        const label = self.text(pointer, length)
        const shaders = (gl.getAttachedShaders(handle) ?? []).map(shader => gl.getShaderInfoLog(shader) ?? '').filter(Boolean)
        const message = `Shader program "${label}" failed: ${gl.getProgramInfoLog(handle) ?? ''} ${shaders.join(' | ')}`
        self.errors.push(message)
        console.error(message)
        return 0
      },
      glUseProgram: program => gl.useProgram(self.get<WebGLProgram>(program)),
      glGetUniformLocation: (program, pointer, length) => self.register(gl.getUniformLocation(self.get<WebGLProgram>(program) as WebGLProgram, self.text(pointer, length))),
      glUniform1i: (location, v) => { if (location) gl.uniform1i(self.get(location), v) },
      glUniform1f: (location, v) => { if (location) gl.uniform1f(self.get(location), v) },
      glUniform2f: (location, x, y) => { if (location) gl.uniform2f(self.get(location), x, y) },
      glUniform3f: (location, x, y, z) => { if (location) gl.uniform3f(self.get(location), x, y, z) },
      glUniform4f: (location, x, y, z, w) => { if (location) gl.uniform4f(self.get(location), x, y, z, w) },
      glUniform3fv: (location, count, pointer) => { if (location) gl.uniform3fv(self.get(location), self.floatsAt(pointer, count * 3)) },
      glUniform4fv: (location, count, pointer) => { if (location) gl.uniform4fv(self.get(location), self.floatsAt(pointer, count * 4)) },
      glUniformMatrix4fv: (location, count, pointer) => { if (location) gl.uniformMatrix4fv(self.get(location), false, self.floatsAt(pointer, count * 16)) },
      glCreateBuffer: () => self.register(gl.createBuffer()),
      glBindBuffer: (target, buffer) => gl.bindBuffer(target, self.get<WebGLBuffer>(buffer)),
      glBufferData: (target, size, pointer, usage) => {
        if (pointer) gl.bufferData(target, self.bytesAt(pointer, size), usage)
        else gl.bufferData(target, size, usage)
      },
      glBufferSubData: (target, offset, pointer, size) => gl.bufferSubData(target, offset, self.bytesAt(pointer, size)),
      glCreateVertexArray: () => self.register(gl.createVertexArray()),
      glBindVertexArray: vao => gl.bindVertexArray(self.get<WebGLVertexArrayObject>(vao)),
      glEnableVertexAttribArray: index => gl.enableVertexAttribArray(index),
      glDisableVertexAttribArray: index => gl.disableVertexAttribArray(index),
      glVertexAttribPointer: (index, size, type, normalized, stride, offset) => gl.vertexAttribPointer(index, size, type, normalized !== 0, stride, offset),
      glVertexAttribDivisor: (index, divisor) => gl.vertexAttribDivisor(index, divisor),
      glVertexAttrib4f: (index, x, y, z, w) => gl.vertexAttrib4f(index, x, y, z, w),
      glDrawElementsInstanced: (mode, count, type, offset, instances) => gl.drawElementsInstanced(mode, count, type, offset, instances),
      glDrawArrays: (mode, first, count) => gl.drawArrays(mode, first, count),
      glDrawArraysInstanced: (mode, first, count, instances) => gl.drawArraysInstanced(mode, first, count, instances),
      glCreateTexture: () => self.register(gl.createTexture()),
      glDeleteTexture: texture => {
        const handle = self.get<WebGLTexture>(texture)
        if (handle) gl.deleteTexture(handle)
        self.handles[texture] = null
      },
      glActiveTexture: unit => gl.activeTexture(gl.TEXTURE0 + unit),
      glBindTexture: (target, texture) => gl.bindTexture(target, self.get<WebGLTexture>(texture)),
      glTexStorage2D: (target, levels, format, width, height) => gl.texStorage2D(target, levels, format, width, height),
      glTexStorage3D: (target, levels, format, width, height, depth) => gl.texStorage3D(target, levels, format, width, height, depth),
      glTexSubImage2D: (target, level, x, y, width, height, format, type, pointer, bytes) => gl.texSubImage2D(target, level, x, y, width, height, format, type, self.bytesAt(pointer, bytes)),
      glTexParameteri: (target, name, value) => gl.texParameteri(target, name, value),
      glTexAnisotropy: (target, amount) => {
        const { ext, max } = self.anisotropy
        if (ext) gl.texParameterf(target, ext.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(amount, max))
      },
      glGenerateMipmap: target => gl.generateMipmap(target),
      glCreateFramebuffer: () => self.register(gl.createFramebuffer()),
      glBindFramebuffer: (target, framebuffer) => gl.bindFramebuffer(target, self.get<WebGLFramebuffer>(framebuffer)),
      glFramebufferTexture2D: (target, attachment, textarget, texture, level) => gl.framebufferTexture2D(target, attachment, textarget, self.get<WebGLTexture>(texture), level),
      glFramebufferTextureLayer: (target, attachment, texture, level, layer) => gl.framebufferTextureLayer(target, attachment, self.get<WebGLTexture>(texture), level, layer),
      glDrawBuffers: count => {
        if (count <= 0) gl.drawBuffers([gl.NONE])
        else gl.drawBuffers(Array.from({ length: count }, (_, index) => gl.COLOR_ATTACHMENT0 + index))
      },
      glBlitFramebuffer: (sx0, sy0, sx1, sy1, dx0, dy0, dx1, dy1, mask, filter) => gl.blitFramebuffer(sx0, sy0, sx1, sy1, dx0, dy0, dx1, dy1, mask, filter),
      glCheckFramebuffer: (pointer, length) => {
        const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER)
        if (status === gl.FRAMEBUFFER_COMPLETE) return 1
        const message = `Framebuffer "${self.text(pointer, length)}" is incomplete (0x${status.toString(16)})`
        self.errors.push(message)
        console.error(message)
        return 0
      },
      glViewport: (x, y, width, height) => gl.viewport(x, y, width, height),
      glClearColor: (r, g, b, a) => gl.clearColor(r, g, b, a),
      glClearDepth: depth => gl.clearDepth(depth),
      glClear: mask => gl.clear(mask),
      glEnable: cap => gl.enable(cap),
      glDisable: cap => gl.disable(cap),
      glBlendFunc: (src, dst) => gl.blendFunc(src, dst),
      glBlendFuncSeparate: (a, b, c, d) => gl.blendFuncSeparate(a, b, c, d),
      glBlendEquation: mode => gl.blendEquation(mode),
      glDepthFunc: func => gl.depthFunc(func),
      glDepthMask: flag => gl.depthMask(flag !== 0),
      glColorMask: (r, g, b, a) => gl.colorMask(r !== 0, g !== 0, b !== 0, a !== 0),
      glCullFace: mode => gl.cullFace(mode),
      glPolygonOffset: (factor, units) => gl.polygonOffset(factor, units),
    }
  }
}
