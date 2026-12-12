import { createProjection } from "./volume.mjs";

// The GPU and CPU paths use the same position, normal and occlusion samples.
const vertex = `
attribute vec3 position;
attribute vec3 normal;
attribute float exposure;
uniform vec4 rotation;
uniform float size;
varying float intensity;
vec3 rotate(vec3 p) {
  vec2 plane = mat2(rotation.x,rotation.y,-rotation.y,rotation.x)*p.xz;
  vec2 elevation = mat2(rotation.z,rotation.w,-rotation.w,rotation.z)*vec2(p.y,plane.y);
  return vec3(plane.x,elevation);
}
void main(){
  vec3 p=rotate(position);
  vec3 n=rotate(normal);
  float light=dot(n,vec3(-.42,.61,.35));
  float rim=1.-abs(n.z);
  intensity=max(0.,.14+.71*max(-.22,light)+.64*rim*rim+.0016*p.z)*(.04+1.27*exposure);
  gl_Position=vec4(p.xy/vec2(118.667,89.),-p.z/140.,1.);
  gl_PointSize=n.z<-.36?0.:size;
}`;
const fragment = `
precision mediump float;
varying float intensity;
void main(){
  vec2 uv=gl_PointCoord*2.-1.;
  float r=dot(uv,uv);
  if(r>1.) discard;
  float t=clamp(intensity*(1.04-.67*r),0.,1.);
  vec3 color=mix(vec3(.008,.036,.13),vec3(.07,.29,.68),smoothstep(0.,.32,t));
  color=mix(color,vec3(.34,.74,1.),smoothstep(.27,.57,t));
  color=mix(color,vec3(.96,1.,1.),smoothstep(.53,.91,t));
  gl_FragColor=vec4(color,1.);
}`;

export function renderer(canvas, points) {
  const gl=canvas.getContext("webgl", { alpha:true, antialias:false, powerPreference:"low-power" });
  if (!gl) {
    canvas.width=Math.min(canvas.width,640);
    canvas.height=canvas.width*.75;
    const ctx=canvas.getContext("2d");
    const frame=ctx.createImageData(canvas.width,canvas.height);
    const draw=createProjection(points,canvas.width,canvas.height,new Uint32Array(frame.data.buffer));
    return { draw(yaw,pitch) { draw(yaw,pitch); ctx.putImageData(frame,0,0); }, dispose(){} };
  }
  const program=gl.createProgram();
  for (const [type,source] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]) {
    const shader=gl.createShader(type);
    gl.shaderSource(shader,source);
    gl.compileShader(shader);
    gl.attachShader(program,shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const buffer=gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER,points,gl.STATIC_DRAW);
  for (const [key,count,start] of [["position",3,0],["normal",3,3],["exposure",1,6]]) {
    const loc=gl.getAttribLocation(program,key);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc,count,gl.FLOAT,false,28,start*4);
  }
  const rot=gl.getUniformLocation(program,"rotation");
  gl.uniform1f(gl.getUniformLocation(program,"size"),canvas.height/74);
  gl.enable(gl.DEPTH_TEST);
  return {
    draw(yaw,pitch) {
      gl.uniform4f(rot,Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch));
      gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      gl.drawArrays(gl.POINTS,0,points.length/7);
    },
    dispose(){ gl.deleteProgram(program); gl.deleteBuffer(buffer); }
  };
}
