const ns="http://www.w3.org/2000/svg";
function node(tag,attrs,content) {
  const result=document.createElementNS(ns,tag);
  for (const [k,v] of Object.entries(attrs)) result.setAttribute(k,v);
  if (content) result.textContent=content;
  return result;
}

export function chartImage(svg,{title,scope,notes}) {
  if (!svg || !scope) throw new Error("Unavailable chart");
  const box=svg.viewBox.baseVal;
  const factor=box.width<600 ? 2 : 1;
  const w=box.width*factor, h=box.height*factor;
  const width=Math.max(920,w+76);
  const style=getComputedStyle(svg);
  const ink=style.getPropertyValue("--ink").trim(), paper=style.getPropertyValue("--paper").trim();
  const muted=style.getPropertyValue("--muted").trim();
  const drawing=svg.cloneNode(true);
  const originals=[svg,...svg.querySelectorAll("*")];
  [drawing,...drawing.querySelectorAll("*")].forEach((el,i)=>{
    const css=getComputedStyle(originals[i]);
    for(const a of [...el.attributes]) if(/^(aria-|data-|role|tabindex|class|style)/.test(a.name)) el.removeAttribute(a.name);
    for (const k of ["color","fill","stroke","stroke-width","opacity","font-size","font-weight","stroke-dasharray","text-anchor"]) {
      const v=css.getPropertyValue(k);
      if(v && !v.startsWith("url(")) el.setAttribute(k,v);
    }
    if(el.tagName==="text") el.setAttribute("font-family","Arial, sans-serif");
    if(el===drawing) el.setAttribute("font-family","Arial, sans-serif");
  });
  drawing.setAttribute("x",(width-w)/2);
  drawing.setAttribute("y",104);
  drawing.setAttribute("width",w);
  drawing.setAttribute("height",h);
  const measure=document.createElement("canvas").getContext("2d");
  measure.font="16px Arial";
  const lines=[];
  for(const sentence of notes.filter(Boolean)) {
    let line="";
    for(const word of sentence.split(" ")) {
      if(measure.measureText(line+" "+word).width>width-115){lines.push(line);line="";}
      line+=(line?" ":"")+word;
    }
    lines.push(line);
  }
  const height=h+148+lines.length*25;
  const out=node("svg",{width,height,viewBox:[0,0,width,height].join(" "),"font-family":"Arial, sans-serif"});
  out.append(node("title",{},title+" · "+scope),node("rect",{width,height,fill:paper}),
    node("text",{x:38,y:45,fill:ink,"font-size":24,"font-weight":600},title),
    node("text",{x:38,y:78,fill:muted,"font-size":16},scope),drawing);
  lines.forEach((line,i)=>out.append(node("text",{x:38,y:h+135+i*25,fill:ink,"font-size":16},line)));
  return new Blob([new XMLSerializer().serializeToString(out)],{type:"image/svg+xml;charset=utf-8"});
}

async function toPng(url) {
  const image=new Image();
  image.src=url;
  await image.decode();
  const canvas=document.createElement("canvas");
  canvas.width=image.width*2;
  canvas.height=image.height*2;
  canvas.getContext("2d").drawImage(image,0,0,canvas.width,canvas.height);
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error("PNG"))));
}

export async function downloadChart(svg,options) {
  const url=URL.createObjectURL(chartImage(svg,options));
  let href=url;
  try {
    if(options.format==="png") href=URL.createObjectURL(await toPng(url));
    const a=document.createElement("a");
    a.href=href;
    a.download="lgg-"+options.name+"."+options.format;
    a.click();
  } finally {
    setTimeout(()=>{URL.revokeObjectURL(url);if(href!==url) URL.revokeObjectURL(href);},30000);
  }
}
