import type {Connection, Point} from './automationGraphRouting';

function permutations(ids: string[]): string[][] {
  if (ids.length < 2) return [ids];
  if (ids.length <= 4) return ids.flatMap((id,index)=>permutations(ids.filter((_,i)=>i!==index))
    .map(rest=>[id,...rest]));
  const step=Math.ceil((ids.length-1)/12);
  const swaps=Array.from({length:Math.ceil((ids.length-1)/step)},(_,index)=>index*step);
  return [ids,[...ids].reverse(),...swaps.map(index=>{
    const swapped=[...ids];
    swapped[index+1]=swapped[index];
    swapped[index]=ids[index+1];
    return swapped;
  })];
}

/** Rank-preserving candidates for the grid router. A cheap score bounds the search. */
export function candidateNodeOrders(original: Map<string, Point>, width: number, connections: Connection[]) {
  const rows = new Map<number,string[]>();
  for (const [id, point] of original) {
    const row=rows.get(point.y) || [];
    row.push(id);
    rows.set(point.y,row);
  }
  const layers=[...rows].sort(([a],[b])=>a-b);
  const linked=new Map<string,Connection>();
  for (const edge of connections) if(edge.from!==edge.to) linked.set(JSON.stringify([edge.from,edge.to]),edge);
  const edges=[...linked.values()];
  const targets=new Map<string,number>();
  const neighbors=new Map<string,string[]>();
  for (const edge of edges) {
    targets.set(edge.from,(targets.get(edge.from)||0)+1);
    if(original.get(edge.from)!.y===original.get(edge.to)!.y) continue;
    for(const [id,next] of [[edge.from,edge.to],[edge.to,edge.from]]){
      const peers=neighbors.get(id)||[];
      peers.push(next);
      neighbors.set(id,peers);
    }
  }
  const score = (positions: Map<string,Point>) => {
    let distance=0, turns=0, crossings=0, feederBends=0, returnAccess=0;
    const bands=new Map<string,{from:number;to:number}[]>();
    for(const edge of edges){
      const from=positions.get(edge.from)!,to=positions.get(edge.to)!;
      const dx=Math.abs(from.x-to.x);
      distance+=dx;
      if(from.y===to.y) continue;
      turns+=Number(dx>0);
      if(to.y<from.y){
        const row=rows.get(to.y)!;
        const xs=row.map(id=>positions.get(id)!.x);
        returnAccess+=Math.min(to.x-Math.min(...xs),Math.max(...xs)-to.x);
        continue;
      }
      if(targets.get(edge.from)===1 && dx) feederBends++;
      const key=JSON.stringify([from.y,to.y]);
      const band=bands.get(key)||[];
      for(const old of band) if((old.from-from.x)*(old.to-to.x)<0) crossings++;
      band.push({from:from.x,to:to.x});
      bands.set(key,band);
    }
    return crossings*18+feederBends*10+turns*2+(distance+returnAccess*5)/168;
  };
  if (connections.length<2) return [original];

  const key = (positions: Map<string,Point>)=>[...original.keys()].map(id=>positions.get(id)!.x).join(',');
  type Candidate = {positions: Map<string,Point>; score: number};
  let best: Candidate[]=[{positions:original,score:score(original)}];
  const beamWidth=connections.length>30?3:6;
  for(const pass of [layers,[...layers].reverse()]){
    for(const [y,ids] of pass){
      const candidates=new Map(best.map(candidate=>[key(candidate.positions),candidate]));
      const slots=ids.map(id=>original.get(id)!.x).sort((a,b)=>a-b);
      for(const candidate of best){
        const currentOrder=[...ids].sort((a,b)=>candidate.positions.get(a)!.x-candidate.positions.get(b)!.x);
        const orders=permutations(currentOrder);
        if(ids.length>4){
          const center=(id:string)=>{
            const peers=neighbors.get(id);
            if(!peers?.length) return candidate.positions.get(id)!.x;
            return peers.reduce((total,peer)=>total+candidate.positions.get(peer)!.x,0)/peers.length;
          };
          orders.push([...currentOrder].sort((a,b)=>center(a)-center(b)));
        }
        for(const order of orders){
          for(const shift of [0,-84,84]){
            if(slots[0]+shift<84||slots.at(-1)!+shift>width-84) continue;
            const positions=new Map(candidate.positions);
            order.forEach((id,index)=>positions.set(id,{x:slots[index]+shift,y}));
            const signature=key(positions);
            if(!candidates.has(signature)) candidates.set(signature,{positions,score:score(positions)});
          }
        }
      }
      best=[...candidates.values()].sort((a,b)=>a.score-b.score).slice(0,beamWidth);
    }
  }
  return [original,...best.map(candidate=>candidate.positions).filter(positions=>positions!==original)];
}
