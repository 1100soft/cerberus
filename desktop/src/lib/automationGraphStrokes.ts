import type {Connection, Point, routeAutomationGraph} from './automationGraphRouting';

const keyOf = ({x,y}:Point)=>x+','+y;
const length = (a:Point,b:Point)=>Math.abs(a.x-b.x)+Math.abs(a.y-b.y);
export const graphArrowWidth=3;
export const graphArrowHead=12;
export const graphTurnRadius=9;
export const graphGapRadius=6;

type Segment = {
  id:string;
  from:Point;
  to:Point;
  fromCut:boolean;
  toCut:boolean;
  fromGap:boolean;
  toGap:boolean;
  fromLimit:number;
  toLimit:number;
  conditional:boolean;
  routeIds:string[];
  arrow:boolean;
};
type Bend = {id:string; from:Point; corner:Point; to:Point; conditional:boolean; routeIds:string[]; limit:number};

export function graphStrokeGeometry(routes:ReturnType<typeof routeAutomationGraph>, connections:Connection[]) {
  const segments=new Map<string,Segment>();
  const bends=new Map<string,Bend>();
  const straight=new Map<string,number>();
  for(const {id,conditional=false} of connections){
    const points=routes.get(id)?.points;
    if(!points) continue;
    const turning=(i:number)=>i>0&&i<points.length-1&&points[i-1].x!==points[i+1].x&&points[i-1].y!==points[i+1].y;
    for(let i=0;i<points.length-1;i++){
      const from=points[i],to=points[i+1],a=keyOf(from),b=keyOf(to);
      const idKey=[a,b].sort().join(':');
      const existing=segments.get(idKey);
      const fromCut=turning(i),toCut=turning(i+1);
      if(existing){
        const sameDirection=keyOf(existing.from)===a;
        existing.fromCut&&=sameDirection?fromCut:toCut;
        existing.toCut&&=sameDirection?toCut:fromCut;
        existing.conditional&&=conditional;
        existing.routeIds.push(id);
        existing.arrow||=i===points.length-2;
      }else{
        segments.set(idKey,{id:idKey,from,to,fromCut,toCut,fromGap:false,toGap:false,fromLimit:0,toLimit:0,
          conditional,routeIds:[id],arrow:i===points.length-2});
      }
      if(i===0) continue;
      const before=points[i-1];
      if(turning(i)){
        const bendKey=[a,...[keyOf(before),b].sort()].join(':');
        const bend=bends.get(bendKey);
        if(bend){bend.conditional&&=conditional;bend.routeIds.push(id);}
        else bends.set(bendKey,{id:bendKey,from:before,corner:from,to,conditional,routeIds:[id],limit:0});
      }else{
        straight.set(a,(straight.get(a)||0)|(from.y===to.y?1:2));
      }
    }
  }

  for(const segment of segments.values()) if(segment.from.x===segment.to.x){
    segment.fromGap=straight.get(keyOf(segment.from))===3;
    segment.toGap=straight.get(keyOf(segment.to))===3;
  }

  // Keep each straight run intact until a branch, turn, crossing gap, or arrowhead.
  // A run can then reserve space in screen pixels even if one grid step is very short.
  const bendPoints=new Set([...bends.values()].map(bend=>keyOf(bend.corner)));
  const starts=new Map<string,Segment>();
  const ends=new Map<string,Segment>();
  const runKey=(segment:Segment,point:Point)=>JSON.stringify([
    keyOf(point),Math.sign(segment.to.x-segment.from.x),Math.sign(segment.to.y-segment.from.y),segment.routeIds,
  ]);
  for(const segment of segments.values()){
    if(!segment.fromGap&&!bendPoints.has(keyOf(segment.from))) starts.set(runKey(segment,segment.from),segment);
    if(!segment.arrow&&!segment.toGap&&!bendPoints.has(keyOf(segment.to))) ends.set(runKey(segment,segment.to),segment);
  }
  const runs:Segment[]=[];
  for(const start of segments.values()){
    const previous=ends.get(runKey(start,start.from));
    if(!start.fromGap&&!bendPoints.has(keyOf(start.from))&&previous&&previous.conditional===start.conditional) continue;
    let tail=start;
    while(!tail.arrow&&!tail.toGap&&!bendPoints.has(keyOf(tail.to))){
      const next=starts.get(runKey(tail,tail.to));
      if(!next||next.conditional!==start.conditional) break;
      tail=next;
    }
    runs.push({...start,to:tail.to,toCut:tail.toCut,toGap:tail.toGap,arrow:tail.arrow});
  }

  const limits=new Map<string,number>();
  for(const run of runs){
    const from=run.fromCut||run.fromGap,to=run.toCut||run.toGap;
    const limit=length(run.from,run.to)*(from&&to?0.49:0.98);
    for(const point of [run.from,run.to]){
      const key=keyOf(point);
      limits.set(key,Math.min(limits.get(key)??Infinity,limit));
    }
  }
  for(const run of runs){
    run.fromLimit=limits.get(keyOf(run.from))!;
    run.toLimit=limits.get(keyOf(run.to))!;
  }
  for(const bend of bends.values()) bend.limit=limits.get(keyOf(bend.corner))??graphTurnRadius;
  return {segments:runs,bends:[...bends.values()]};
}

export function graphStrokePath(stroke:Segment|Bend,zoom:number) {
  const towards=(start:Point,end:Point,distance:number)=>
    `${start.x+Math.sign(end.x-start.x)*distance} ${start.y+Math.sign(end.y-start.y)*distance}`;
  if('corner' in stroke){
    const {corner,from,to}=stroke;
    const radius=Math.min(stroke.limit,graphTurnRadius/zoom);
    return `M ${towards(corner,from,radius)} Q ${corner.x} ${corner.y} ${towards(corner,to,radius)}`;
  }
  const {from,to}=stroke;
  const fromCut=stroke.fromGap?graphGapRadius:stroke.fromCut?graphTurnRadius:0;
  const toCut=stroke.toGap?graphGapRadius:stroke.toCut?graphTurnRadius:0;
  return `M ${towards(from,to,Math.min(stroke.fromLimit,fromCut/zoom))} L ${towards(to,from,Math.min(stroke.toLimit,toCut/zoom))}`;
}
