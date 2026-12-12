// Orthographic surface renderer. Coordinates are in display space, not physical units.
// Each 8-byte sample holds three 10-bit coordinates, a normal and local occlusion.
export function unpackSurface(bytes) {
  if (!bytes.length || bytes.length % 8) throw Error("Invalid MRI surface");
  const points = new Float32Array(bytes.length / 8 * 7);
  for (let i = 0, j = 0; i < bytes.length; i += 8) {
    const p = bytes[i] | bytes[i+1] << 8 | bytes[i+2] << 16 | bytes[i+3] << 24;
    for (let k = 0; k < 3; k++) points[j++] = ((p >> (k*10) & 1023) - 512) / 5;
    for (let k = 4; k < 7; k++) points[j++] = (bytes[i+k] - 128) / 127;
    points[j++] = bytes[i+7] / 255;
  }
  return points;
}

const palette = [[3,12,37],[9,38,105],[26,84,184],[53,134,228],[95,190,248],[165,228,255],[239,252,255],[255,255,255]];
const colors = Uint32Array.from({length:1024}, (_, i) => {
  const j = i * 6.99 / 1024, k = Math.floor(j);
  const rgb = palette[k].map((a, c) => Math.round(a + (palette[k+1][c]-a)*(j-k)));
  return (255<<24) | rgb[2]<<16 | rgb[1]<<8 | rgb[0];
});

export function createProjection(points, width, height, pixels) {
  const depth = new Float32Array(width*height);
  const unit = Math.min(width/212, height/178);
  const radius = Math.max(1,unit*1.18);
  const area = radius*radius;
  return function draw(turn, tilt) {
    const ct = Math.cos(turn), st = Math.sin(turn), cp = Math.cos(tilt), sp = Math.sin(tilt);
    depth.fill(-150);
    pixels.fill(0);
    for (let i=0; i<points.length; i+=7) {
      const x = points[i], y = points[i+1], z = points[i+2];
      const nx = points[i+3], ny = points[i+4], nz = points[i+5];
      const tangent = st*nx+ct*nz;
      const normal = sp*ny+cp*tangent;
      if (normal < -.36) continue;
      const forward = st*x+ct*z;
      const dist = sp*y+cp*forward;
      const u = (ct*x-st*z)*unit+width*.5, v = (sp*forward-cp*y)*unit+height*.5;
      const light = .61*(cp*ny-sp*tangent)-.42*(ct*nx-st*nz)+.35*normal;
      const rim = Math.max(0,1-Math.abs(normal));
      const ao = points[i+6];
      const value = Math.max(0, .14 + .71*Math.max(-.22,light) + .64*rim*rim + .0016*dist) * (.04 + 1.27*ao);
      const left = Math.max(0, Math.ceil(u-radius)), right = Math.min(width-1,u+radius);
      const end = Math.min(height-1,v+radius);
      for (let b = Math.max(0,Math.ceil(v-radius)); b<=end; b++) {
        const dy = (b-v)*(b-v);
        let offset = width*b+left;
        for (let a=left; a<=right; a++,offset++) {
          const r = ((a-u)*(a-u)+dy)/area;
          if (r>1 || depth[offset] >= dist-r*1.7) continue;
          depth[offset] = dist-r*1.7;
          pixels[offset] = colors[Math.min(1023, Math.floor(value*(1060-675*r)))];
        }
      }
    }
  };
}
