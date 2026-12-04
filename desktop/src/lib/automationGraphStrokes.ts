import type {Connection, Point, routeAutomationGraph} from './automationGraphRouting';

const keyOf = ({x,y}:Point)=>x+','+y;
export const graphTurnRadius=10;

type Segment = {
  id:string;
  from:Point;
  to:Point;
  fromCut:number;
  toCut:number;
  fromGap:boolean;
  toGap:boolean;
  fromCross:boolean;
  toCross:boolean;
  conditional:boolean;
  routeIds:string[];
  arrow:boolean;
  phase:number;
};
type Bend = {id:string; from:Point; corner:Point; to:Point; conditional:boolean; routeIds:string[]; phase:number};

export function graphStrokeGeometry(routes:ReturnType<typeof routeAutomationGraph>, connections:Connection[]) {
  const segments=new Map<string,Segment>();
  const bends=new Map<string,Bend>();
  const straight=new Map<string,{horizontal:Set<string>;vertical:Set<string>}>();
  for(const {id,conditional=false} of connections){
    const points=routes.get(id)?.points;
    if(!points) continue;
    const turning=(i:number)=>i>0&&i<points.length-1&&points[i-1].x!==points[i+1].x&&points[i-1].y!==points[i+1].y;
    let phase=0;
    for(let i=0;i<points.length-1;i++){
      const from=points[i],to=points[i+1],a=keyOf(from),b=keyOf(to);
      const idKey=[a,b].sort().join(':');
      const existing=segments.get(idKey);
      const fromCut=turning(i)?graphTurnRadius:0;
      const toCut=turning(i+1)?graphTurnRadius:0;
      if(existing){
        const sameDirection=keyOf(existing.from)===a;
        existing.fromCut=Math.min(existing.fromCut,sameDirection?fromCut:toCut);
        existing.toCut=Math.min(existing.toCut,sameDirection?toCut:fromCut);
        existing.conditional&&=conditional;
        existing.routeIds.push(id);
        existing.arrow||=i===points.length-2;
      }else{
        segments.set(idKey,{id:idKey,from,to,fromCut,toCut,fromGap:false,toGap:false,fromCross:false,toCross:false,conditional,
          routeIds:[id],arrow:i===points.length-2,phase});
      }
      phase+=Math.abs(to.x-from.x)+Math.abs(to.y-from.y);
      if(i===0) continue;
      const before=points[i-1];
      if(turning(i)){
        const bendKey=[a,...[keyOf(before),b].sort()].join(':');
        const bend=bends.get(bendKey);
        if(bend){bend.conditional&&=conditional;bend.routeIds.push(id);}
        else bends.set(bendKey,{id:bendKey,from:before,corner:from,to,conditional,routeIds:[id],
          phase:phase-Math.abs(to.x-from.x)-Math.abs(to.y-from.y)-graphTurnRadius});
      }else{
        const tracks=straight.get(a)||{horizontal:new Set<string>(),vertical:new Set<string>()};
        (from.y===to.y?tracks.horizontal:tracks.vertical).add(id);
        straight.set(a,tracks);
      }
    }
  }
  const crosses=(point:Point)=>{
    const tracks=straight.get(keyOf(point));
    return !!tracks?.horizontal.size&&!!tracks.vertical.size;
  };
  for(const segment of segments.values()){
    if(segment.from.x===segment.to.x){
      segment.fromGap=crosses(segment.from);
      segment.toGap=crosses(segment.to);
    }else{
      segment.fromCross=crosses(segment.from);
      segment.toCross=crosses(segment.to);
    }
  }
  return {segments:[...segments.values()],bends:[...bends.values()]};
}

export function graphStrokeDashOffset(stroke:Segment|Bend,zoom:number) {
  if('corner' in stroke) return -stroke.phase;
  // Keep a dash visible on both sides of a horizontal crossing.
  if(stroke.fromCross) return -2.5/zoom;
  if(stroke.toCross) return Math.abs(stroke.to.x-stroke.from.x)-stroke.fromCut-2.5/zoom;
  return -stroke.phase-stroke.fromCut;
}

export function graphStrokePath(stroke:Segment|Bend,zoom:number) {
  const towards=(start:Point,end:Point,distance:number)=>
    `${start.x+Math.sign(end.x-start.x)*distance} ${start.y+Math.sign(end.y-start.y)*distance}`;
  if('corner' in stroke){
    const {corner,from,to}=stroke;
    return `M ${towards(corner,from,graphTurnRadius)} Q ${corner.x} ${corner.y} ${towards(corner,to,graphTurnRadius)}`;
  }
  const {from,to}=stroke;
  const gap=Math.min(13,Math.max(7,4/zoom));
  return `M ${towards(from,to,stroke.fromGap?gap:stroke.fromCut)} L ${towards(to,from,stroke.toGap?gap:stroke.toCut)}`;
}
