import type { LinkHotspot, Rect } from './types';
import { intersectRects } from './geometry';

export type AnnotationKind = 'rect' | 'ellipse' | 'arrow' | 'text' | 'redact' | 'blur' | 'pen' | 'highlight' | 'number' | 'emoji' | 'image';
export interface Point { x: number; y: number }
export interface Annotation {
  id: string; kind: AnnotationKind;
  x1: number; y1: number; x2: number; y2: number;
  color: string; strokeWidth: number; fontSize: number;
  text?: string; fill?: string; radius?: number;
  curve?: boolean; head?: boolean; control1?: Point; control2?: Point;
  points?: Point[]; number?: number; imageData?: string; blur?: number;
  outlineColor?: string;
  /** Retains the visible part of a partially cropped editable object. */
  clip?: Rect;
  imageFrame?: { padding: number; radius: number; color: string };
}
export interface ImageEdits { crop?: Rect; frame?: { browser: boolean; background?: boolean; padding: number; color: string } }
export interface EditorSource { blob: Blob; width: number; height: number; selection: Rect; revision: string }
export interface EditorDocument { annotations: Annotation[]; links: LinkHotspot[]; imageEdits: ImageEdits; source?: EditorSource }
export const MAX_ANNOTATIONS = 500;
export const numberTextColor = (color: string) => color.toLowerCase()==='#ffffff'?'#000000':'#ffffff';
export const ANNOTATION_FONT = '"Segoe UI", "Microsoft YaHei", sans-serif';
export const isColor = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
export function annotationBounds(a: Annotation): Rect {
  const points = a.points?.length ? a.points : [{ x: a.x1, y: a.y1 }, { x: a.x2, y: a.y2 }, ...(a.curve && a.control1 && a.control2 ? [a.control1, a.control2] : [])];
  const x = Math.min(...points.map(p => p.x)), y = Math.min(...points.map(p => p.y));
  return { x, y, width: Math.max(...points.map(p => p.x)) - x, height: Math.max(...points.map(p => p.y)) - y };
}
/** Union area avoids double-counting overlapping blur regions. */
function coveredArea(rect: Rect, masks: Rect[]): number {
  const parts = masks.flatMap(mask => { const r=intersectRects(rect,mask); return r?[r]:[]; });
  const xs=[...new Set(parts.flatMap(r=>[r.x,r.x+r.width]))].sort((a,b)=>a-b);
  let area=0;
  for(let i=1;i<xs.length;i++) {
    const intervals=parts.filter(r=>r.x<xs[i]&&r.x+r.width>xs[i-1]).map(r=>[r.y,r.y+r.height]).sort((a,b)=>a[0]-b[0]);
    let end=-Infinity,height=0;
    for(const [a,b] of intervals){height+=Math.max(0,b-Math.max(a,end));end=Math.max(end,b);}
    area+=(xs[i]-xs[i-1])*height;
  }
  return area;
}
export function visibleLinks(links: readonly LinkHotspot[], annotations: readonly Annotation[] = []): LinkHotspot[] {
  const bounds=(a:Annotation)=>a.clip?intersectRects(annotationBounds(a),a.clip):annotationBounds(a);
  const blur=annotations.filter(a=>a.kind==='blur').flatMap(a=>{const r=bounds(a);return r?[r]:[];});
  const solid=annotations.filter(a=>a.kind==='redact').flatMap(a=>{const r=bounds(a);return r?[r]:[];});
  return links.filter(({rect:r})=>!solid.some(m=>intersectRects(r,m))&&coveredArea(r,blur)<=r.width*r.height*0.6);
}
/** Move editable geometry into the new bitmap, clipping partial objects without reshaping them. */
export function cropAnnotations(items: readonly Annotation[], crop: Rect): Annotation[] {
  return items.flatMap(a=>{
    const raw=annotationBounds(a),extent={...raw,width:Math.max(1,raw.width),height:Math.max(1,raw.height)};
    const existing=a.clip?intersectRects(extent,a.clip):extent,visible=existing&&intersectRects(existing,crop);
    if(!visible)return [];
    const shift=(p:Point)=>({x:p.x-crop.x,y:p.y-crop.y});
    const next:Annotation={...a,x1:a.x1-crop.x,y1:a.y1-crop.y,x2:a.x2-crop.x,y2:a.y2-crop.y,
      ...(a.control1?{control1:shift(a.control1)}:{}),...(a.control2?{control2:shift(a.control2)}:{}),...(a.points?{points:a.points.map(shift)}:{})};
    if(a.clip||raw.x<crop.x||raw.y<crop.y||raw.x+raw.width>crop.x+crop.width||raw.y+raw.height>crop.y+crop.height)
      next.clip={x:visible.x-crop.x,y:visible.y-crop.y,width:visible.width,height:visible.height};
    else delete next.clip;
    return [next];
  });
}
/** A crop line that cuts through a link can leave a strip too thin to see or hit. */
export const MIN_CROPPED_LINK_EDGE = 4;
export function cropLinks(links: readonly LinkHotspot[], crop?: Rect): LinkHotspot[] {
  if (!crop) return [...links];
  return links.flatMap(link => {
    const rect = intersectRects(link.rect, crop);
    if (!rect) return [];
    // Only links the crop made thinner are dropped; a link that was always tiny keeps its size.
    const thinned = (rect.width < MIN_CROPPED_LINK_EDGE && rect.width < link.rect.width) || (rect.height < MIN_CROPPED_LINK_EDGE && rect.height < link.rect.height);
    return thinned ? [] : [{ ...link, rect }];
  });
}
export function validateImageEdits(value: unknown, width: number, height: number): ImageEdits {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object') throw new Error('无效的标注数据');
  const e = value as ImageEdits, result: ImageEdits = {};
  if (e.crop !== undefined) {
    const c = e.crop;
    if (!c || ![c.x, c.y, c.width, c.height].every(Number.isFinite) || c.x < 0 || c.y < 0 || c.width < 1 || c.height < 1 || c.x + c.width > width + 0.01 || c.y + c.height > height + 0.01) throw new Error('无效的标注数据');
    result.crop = { x: c.x, y: c.y, width: c.width, height: c.height };
  }
  if (e.frame !== undefined) {
    const f = e.frame;
    if (!f || typeof f.browser !== 'boolean' || (f.background !== undefined && typeof f.background !== 'boolean') || !Number.isFinite(f.padding) || f.padding < 0 || f.padding > 240 || !isColor(f.color)) throw new Error('无效的标注数据');
    result.frame = { browser: f.browser, padding: f.padding, color: f.color, ...(f.background !== undefined ? { background: f.background } : {}) };
  }
  const g = compositionGeometry(width, height, result);
  if (g.width > 32760 || g.height > 32760 || g.width * g.height > 180000000) throw new Error('编辑后的图片过大，请减少背景边距或裁剪');
  return result;
}
export function compositionGeometry(width: number, height: number, edits?: ImageEdits) {
  const crop = edits?.crop || { x: 0, y: 0, width, height };
  const padding = edits?.frame?.background === false ? 0 : edits?.frame?.padding || 0, bar = edits?.frame?.browser ? 78 : 0;
  return { crop, padding, bar, x: padding, y: padding + bar, width: crop.width + padding * 2, height: crop.height + padding * 2 + bar };
}
/** Reject invalid overlays rather than silently dropping a privacy mask. */
export function validateAnnotations(value: unknown, width: number, height: number): Annotation[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_ANNOTATIONS) throw new Error('无效的标注数据');
  const ids = new Set<string>(); let totalPoints = 0, imageBytes = 0;
  const validPoint = (p: Point, clipped=false) => p && Number.isFinite(p.x) && Number.isFinite(p.y) && p.x >= (clipped?-32760:0) && p.y >= (clipped?-32760:0) && p.x <= (clipped?32760:width) && p.y <= (clipped?32760:height);
  return value.map(raw => {
    if (!raw || typeof raw !== 'object') throw new Error('无效的标注数据');
    const a = raw as Annotation;
    if(a.clip!==undefined&&(!a.clip||![a.clip.x,a.clip.y,a.clip.width,a.clip.height].every(Number.isFinite)||a.clip.x<0||a.clip.y<0||a.clip.width<=0||a.clip.height<=0||a.clip.x+a.clip.width>width+0.01||a.clip.y+a.clip.height>height+0.01))throw new Error('无效的标注数据');
    const point=(p:Point)=>validPoint(p,!!a.clip);
    if (typeof a.id !== 'string' || !a.id || a.id.length > 100 || ids.has(a.id) ||
      !['rect', 'ellipse', 'arrow', 'text', 'redact', 'blur', 'pen', 'highlight', 'number', 'emoji', 'image'].includes(a.kind) || !isColor(a.color) ||
      !point({ x: a.x1, y: a.y1 }) || !point({ x: a.x2, y: a.y2 }) ||
      !Number.isFinite(a.strokeWidth) || a.strokeWidth < 1 || a.strokeWidth > 160 || !Number.isFinite(a.fontSize) || a.fontSize < 8 || a.fontSize > 240 ||
      (!['arrow', 'pen', 'highlight'].includes(a.kind) && (a.x1 === a.x2 || a.y1 === a.y2)) ||
      ((a.kind === 'text' || a.kind === 'emoji') && (typeof a.text !== 'string' || a.text.length > (a.kind === 'emoji' ? 64 : 5000))) ||
      (a.fill !== undefined && a.fill !== 'none' && !isColor(a.fill)) ||
      (a.outlineColor !== undefined && !isColor(a.outlineColor)) ||
      (a.radius !== undefined && (!Number.isFinite(a.radius) || a.radius < 0 || a.radius > 240)) ||
      (a.blur !== undefined && (!Number.isFinite(a.blur) || a.blur < 2 || a.blur > 64)) ||
      (a.head !== undefined && typeof a.head !== 'boolean') || (a.curve !== undefined && typeof a.curve !== 'boolean') ||
      (a.curve && (!point(a.control1!) || !point(a.control2!))) ||
      (a.control1 !== undefined && !point(a.control1)) || (a.control2 !== undefined && !point(a.control2)) ||
      (a.points !== undefined && !['pen', 'highlight'].includes(a.kind)) ||
      (a.kind === 'number' && (!Number.isInteger(a.number) || a.number! < 1 || a.number! > 9999))) throw new Error('无效的标注数据');
    if (a.kind === 'pen' || a.kind === 'highlight') {
      if (!Array.isArray(a.points) || a.points.length < 2 || a.points.length > 8000 || !a.points.every(point) || (totalPoints += a.points.length) > 100000) throw new Error('无效的标注数据');
    }
    if (a.kind === 'image') {
      if (typeof a.imageData !== 'string' || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(a.imageData) || a.imageData.length > 8000000 || (imageBytes += a.imageData.length) > 24000000) throw new Error('无效的标注数据');
    }
    if (a.imageFrame !== undefined && (a.kind !== 'image' || !a.imageFrame || !isColor(a.imageFrame.color) || !Number.isFinite(a.imageFrame.padding) || a.imageFrame.padding < 0 || a.imageFrame.padding > 64 || !Number.isFinite(a.imageFrame.radius) || a.imageFrame.radius < 0 || a.imageFrame.radius > 64)) throw new Error('无效的标注数据');
    ids.add(a.id);
    const clean: Annotation = { id: a.id, kind: a.kind, x1: a.x1, y1: a.y1, x2: a.x2, y2: a.y2, color: a.color, strokeWidth: a.strokeWidth, fontSize: a.fontSize };
    for (const key of ['text', 'fill', 'radius', 'curve', 'head', 'number', 'imageData', 'blur', 'outlineColor'] as const) if (a[key] !== undefined) Object.assign(clean, { [key]: a[key] });
    if (a.clip) clean.clip = {...a.clip};
    if (a.imageFrame) clean.imageFrame = { padding: a.imageFrame.padding, radius: a.imageFrame.radius, color: a.imageFrame.color };
    if (a.control1) clean.control1 = { x: a.control1.x, y: a.control1.y };
    if (a.control2) clean.control2 = { x: a.control2.x, y: a.control2.y };
    if (a.points) clean.points = a.points.map(p => ({ x: p.x, y: p.y }));
    return clean;
  });
}
export function arrowPath(a: Annotation): string {
  return a.curve && a.control1 && a.control2 ? `M${a.x1} ${a.y1} C${a.control1.x} ${a.control1.y} ${a.control2.x} ${a.control2.y} ${a.x2} ${a.y2}` : `M${a.x1} ${a.y1} L${a.x2} ${a.y2}`;
}
export function arrowHead(a: Annotation): [number, number][] {
  const origin = a.curve && a.control2 ? a.control2 : { x: a.x1, y: a.y1 };
  const angle = Math.atan2(a.y2 - origin.y, a.x2 - origin.x);
  const size = Math.min(Math.hypot(a.x2 - a.x1, a.y2 - a.y1) * 0.45, Math.max(12, a.strokeWidth * 4));
  return [[a.x2 - size * Math.cos(angle - Math.PI / 6), a.y2 - size * Math.sin(angle - Math.PI / 6)], [a.x2, a.y2], [a.x2 - size * Math.cos(angle + Math.PI / 6), a.y2 - size * Math.sin(angle + Math.PI / 6)]];
}
let textMeasure: OffscreenCanvasRenderingContext2D | null | undefined;
export function annotationLines(a: Annotation): string[] {
  if(textMeasure===undefined)textMeasure=typeof OffscreenCanvas==='undefined'?null:new OffscreenCanvas(1,1).getContext('2d');
  if(textMeasure)textMeasure.font=`${a.fontSize}px ${ANNOTATION_FONT}`;
  const width = annotationBounds(a).width, lines: string[] = [];
  for (const paragraph of (a.text || '').split('\n')) {
    let line = '', used = 0;
    for (const char of paragraph) {
      const next = textMeasure?textMeasure.measureText(line+char).width:a.fontSize*(char.charCodeAt(0)>255?1:0.62)+used;
      if (next > width && line) { lines.push(line); line = ''; used = 0; }
      line += char; used=textMeasure?textMeasure.measureText(line).width:used+a.fontSize*(char.charCodeAt(0)>255?1:0.62);
    }
    lines.push(line);
  }
  return lines;
}
export function moveAnnotation(a: Annotation, dx: number, dy: number, width: number, height: number): Annotation {
  const raw = annotationBounds(a), r=a.clip||raw, x = Math.max(-r.x, Math.min(width - r.x - r.width, dx)), y = Math.max(-r.y, Math.min(height - r.y - r.height, dy));
  return { ...a, x1: a.x1 + x, y1: a.y1 + y, x2: a.x2 + x, y2: a.y2 + y,
    ...(a.clip ? {clip:{...a.clip,x:a.clip.x+x,y:a.clip.y+y}} : {}),
    ...(a.control1 ? { control1: { x: a.control1.x + x, y: a.control1.y + y } } : {}), ...(a.control2 ? { control2: { x: a.control2.x + x, y: a.control2.y + y } } : {}),
    ...(a.points ? { points: a.points.map(p => ({ x: p.x + x, y: p.y + y })) } : {}) };
}
export function resizeAnnotation(a: Annotation, x1: number, y1: number, x2: number, y2: number): Annotation {
  if(a.clip){
    const c=a.clip,sx=(x2-x1)/c.width,sy=(y2-y1)/c.height,p=(point:Point)=>({x:x1+(point.x-c.x)*sx,y:y1+(point.y-c.y)*sy});
    const first=p({x:a.x1,y:a.y1}),last=p({x:a.x2,y:a.y2});
    return {...a,x1:first.x,y1:first.y,x2:last.x,y2:last.y,clip:{x:Math.min(x1,x2),y:Math.min(y1,y2),width:Math.max(1,Math.abs(x2-x1)),height:Math.max(1,Math.abs(y2-y1))},...(a.points?{points:a.points.map(p)}:{}),...(a.control1?{control1:p(a.control1)}:{}),...(a.control2?{control2:p(a.control2)}:{})};
  }
  if (['number', 'emoji'].includes(a.kind)) {
    const side = Math.min(Math.abs(x2 - x1), Math.abs(y2 - y1));
    x2 = x1 + Math.sign(x2 - x1 || 1) * side; y2 = y1 + Math.sign(y2 - y1 || 1) * side;
  }
  const r = annotationBounds(a), sx = (x2 - x1) / (r.width || 1), sy = (y2 - y1) / (r.height || 1);
  if (a.kind === 'arrow') return { ...a, x1, y1, x2, y2 };
  return { ...a, x1, y1, x2, y2, ...(a.points ? { points: a.points.map(p => ({ x: x1 + (p.x - r.x) * sx, y: y1 + (p.y - r.y) * sy })) } : {}) };
}
/** Eraser cuts drawing strokes into independently editable remaining segments. */
export function eraseStrokes(items: Annotation[], point: Point, radius: number): Annotation[] {
  const result = items.flatMap(a => {
    if (!['pen', 'highlight'].includes(a.kind) || !a.points) return [a];
    const groups: Point[][] = []; let current: Point[] = []; let removed = false;
    const push = () => { if (current.length >= 2) groups.push(current); current = []; };
    for (let i = 1; i < a.points.length; i++) {
      const from = a.points[i - 1], to = a.points[i], steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / Math.max(2, radius / 3)));
      for (let j = i === 1 ? 0 : 1; j <= steps; j++) {
        const p = { x: from.x + (to.x - from.x) * j / steps, y: from.y + (to.y - from.y) * j / steps };
        if (Math.hypot(p.x - point.x, p.y - point.y) <= radius + a.strokeWidth / 2) { removed = true; push(); } else current.push(p);
      }
    }
    push(); if (!removed) return [a];
    return groups.map((points, i) => ({ ...a, id: i ? crypto.randomUUID() : a.id, points, x1: points[0].x, y1: points[0].y, x2: points[points.length - 1].x, y2: points[points.length - 1].y }));
  });
  return result.length <= MAX_ANNOTATIONS ? result : items;
}
export interface DrawingResources { source?: ImageBitmap; width?: number; height?: number; images?: Map<string, ImageBitmap> }
export function drawAnnotations(context: OffscreenCanvasRenderingContext2D, annotations: readonly Annotation[] = [], resources: DrawingResources = {}): void {
  if (!annotations.length) return;
  context.save(); context.globalAlpha = 1; context.globalCompositeOperation = 'source-over';
  for (const a of [...annotations.filter(a => a.kind === 'blur'), ...annotations.filter(a => !['redact', 'blur'].includes(a.kind)), ...annotations.filter(a => a.kind === 'redact')]) {
    const r = annotationBounds(a); context.save();
    if(a.clip){context.beginPath();context.rect(a.clip.x,a.clip.y,a.clip.width,a.clip.height);context.clip();}
    context.strokeStyle = a.color; context.fillStyle = a.color; context.lineWidth = a.strokeWidth; context.lineCap = 'round'; context.lineJoin = 'round';
    if (a.kind === 'redact') context.fillRect(Math.floor(r.x), Math.floor(r.y), Math.ceil(r.width) + 1, Math.ceil(r.height) + 1);
    else if (a.kind === 'blur') {
      if (!resources.source) throw new Error('无法生成标注图片，请重试');
      context.beginPath(); context.roundRect(r.x, r.y, r.width, r.height, a.radius ?? 12); context.clip();
      const amount = a.blur || 16, margin = amount * 3, x = Math.max(0, r.x - margin), y = Math.max(0, r.y - margin);
      const width = Math.min(resources.width! - x, r.width + margin * 2), height = Math.min(resources.height! - y, r.height + margin * 2);
      const transform = context.getTransform(), scale = Math.hypot(transform.a, transform.b);
      context.filter = `blur(${amount * scale}px)`;
      context.drawImage(resources.source, x / resources.width! * resources.source.width, y / resources.height! * resources.source.height, width / resources.width! * resources.source.width, height / resources.height! * resources.source.height, x, y, width, height);
      context.filter = 'none';
      context.fillStyle = '#ffffff33'; context.fillRect(r.x, r.y, r.width, r.height);
    } else if (a.kind === 'rect' || a.kind === 'ellipse') {
      context.beginPath(); if (a.kind === 'ellipse') context.ellipse(r.x + r.width / 2, r.y + r.height / 2, r.width / 2, r.height / 2, 0, 0, Math.PI * 2); else context.roundRect(r.x, r.y, r.width, r.height, a.radius ?? 12);
      if (a.fill && a.fill !== 'none') { context.fillStyle = a.fill; context.fill(); } context.stroke();
    } else if (a.kind === 'arrow') {
      context.stroke(new Path2D(arrowPath(a)));
      if (a.head !== false) { const head = arrowHead(a); context.beginPath(); context.moveTo(...head[0]); context.lineTo(...head[1]); context.lineTo(...head[2]); context.stroke(); }
    } else if (a.kind === 'pen' || a.kind === 'highlight') {
      context.globalAlpha = a.kind === 'highlight' ? 0.32 : 1;
      context.beginPath(); a.points?.forEach((p, i) => i ? context.lineTo(p.x, p.y) : context.moveTo(p.x, p.y)); context.stroke();
    } else if (a.kind === 'number') {
      context.beginPath(); context.ellipse(r.x + r.width / 2, r.y + r.height / 2, r.width / 2, r.height / 2, 0, 0, Math.PI * 2); context.fill();
      context.fillStyle = numberTextColor(a.color); context.font = `600 ${Math.min(r.width, r.height) * 0.54}px ${ANNOTATION_FONT}`; context.textAlign = 'center'; context.textBaseline = 'middle'; context.fillText(String(a.number), r.x + r.width / 2, r.y + r.height / 2);
    } else if (a.kind === 'image') {
      const image = resources.images?.get(a.id); if (!image) throw new Error('无法读取插入图片，请重新插入');
      const padding = Math.min(a.imageFrame?.padding || 0, r.width / 3, r.height / 3), radius = Math.min(a.imageFrame?.radius || 0, r.width / 2, r.height / 2);
      if (a.imageFrame) { context.fillStyle = a.imageFrame.color; context.beginPath(); context.roundRect(r.x, r.y, r.width, r.height, radius); context.fill(); }
      context.beginPath(); context.roundRect(r.x + padding, r.y + padding, r.width - padding * 2, r.height - padding * 2, Math.max(0, radius - padding)); context.clip();
      context.drawImage(image, r.x + padding, r.y + padding, r.width - padding * 2, r.height - padding * 2);
    } else if (a.kind === 'emoji') {
      context.font = `${Math.min(r.width, r.height) * 0.82}px "Segoe UI Emoji", sans-serif`; context.textAlign = 'center'; context.textBaseline = 'middle'; context.fillText(a.text || '', r.x + r.width / 2, r.y + r.height / 2);
    } else {
      context.beginPath(); context.rect(r.x, r.y, r.width, r.height); context.clip();
      context.font = `${a.fontSize}px ${ANNOTATION_FONT}`; context.textBaseline = 'top'; context.lineWidth = Math.max(3, a.fontSize / 9); context.strokeStyle = a.outlineColor || '#ffffff';
      annotationLines(a).forEach((line, i) => { context.strokeText(line, r.x, r.y + i * a.fontSize * 1.3); context.fillText(line, r.x, r.y + i * a.fontSize * 1.3); });
    }
    context.restore();
  }
  context.restore();
}
