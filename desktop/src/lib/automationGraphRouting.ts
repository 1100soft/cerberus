import {graphNodeHeight, graphNodeWidth} from './focusedAutomationGraph';

export type Point = {x: number; y: number};
export type Connection = {id: string; from: string; to: string};
type Route = {connection: Connection; cells: number[]; sourcePort: number; targetPort: number; cost: number};
type Track = {route: Route; axis: number};

const grid = 28;
const directions = [[1, 0], [0, 1], [-1, 0], [0, -1]];
const crossingCost = 48;
const turnCost = 11;

export function routeAutomationGraph(positions: Map<string, Point>, width: number, height: number, connections: Connection[]) {
  const columns = Math.round(width / grid) + 1;
  const rows = Math.round(height / grid) + 1;
  const cell = (x: number, y: number) => x + y * columns;
  const point = (id: number) => ({x: id % columns, y: Math.floor(id / columns)});
  const pixels = (id: number) => {const p = point(id); return {x: p.x * grid, y: p.y * grid};};
  const halfWidth = graphNodeWidth / grid / 2;
  const halfHeight = graphNodeHeight / grid / 2;
  const blocked = new Set<number>();
  for (const {x, y} of positions.values()) {
    const cx = Math.round(x / grid), cy = Math.round(y / grid);
    for (let row = cy - halfHeight; row <= cy + halfHeight; row++) {
      for (let col = cx - halfWidth; col <= cx + halfWidth; col++) blocked.add(cell(col, row));
    }
  }

  const port = (id: string, direction: number) => {
    const {x, y} = positions.get(id)!;
    const [dx, dy] = directions[direction];
    return cell(Math.round(x / grid) + dx * halfWidth, Math.round(y / grid) + dy * halfHeight);
  };
  const axis = (a: number, b: number) => Math.abs(a - b) === 1 ? 0 : 1;
  const adjacent = (a: number, direction: number) => {
    const {x, y} = point(a);
    const [dx, dy] = directions[direction];
    return x + dx > 0 && x + dx < columns - 1 && y + dy > 0 && y + dy < rows - 1 ? cell(x + dx, y + dy) : -1;
  };
  const distance = (a: number, b: number) => {
    const p = point(a), q = point(b);
    return Math.abs(p.x - q.x) + Math.abs(p.y - q.y);
  };


  const solve = (order: Connection[]) => {
    const routed: Route[] = [];
    const tracks = new Map<number, Track[]>();
    const segments = new Map<number, Route[]>();
    const segmentId = (a: number, b: number) => Math.min(a, b) * 2 + axis(a,b);

    function find(connection: Connection, fromSide: number, toSide: number): Route | undefined {
      const sourcePort = port(connection.from, fromSide), targetPort = port(connection.to, toSide);
      if (sourcePort === targetPort) return;
      const start = adjacent(sourcePort, fromSide);
      if (start < 0 || blocked.has(start)) return;
      const end = adjacent(targetPort,toSide);
      if (end < 0 || blocked.has(end)) return;
      const startState = start * 4 + fromSide;
      const estimates = new Map<number, number>();
      const heuristic = (id: number) => {
        const prior = estimates.get(id);
        if (prior !== undefined) return prior;
        const value = distance(id,end);
        estimates.set(id,value);
        return value;
      };
      const scores = new Map([[startState, 0]]);
      const parents = new Map<number, number>();
      const queue: number[][] = [];
      let priority = heuristic(start);
      queue[priority] = [startState];
      for (; priority < queue.length; priority++) {
        for (const state of queue[priority] || []) {
          const current = Math.floor(state / 4), direction = state % 4;
          const score = scores.get(state)!;
          if (score + heuristic(current) !== priority) continue;
          if (current === end && direction !== toSide) {
            const cells = [current];
            let previous = state;
            while (parents.has(previous)) {
              previous = parents.get(previous)!;
              cells.push(Math.floor(previous / 4));
            }
            cells.push(sourcePort);
            cells.reverse();
            cells.push(targetPort);
            return {connection, cells, sourcePort, targetPort, cost:score+1};
          }
          for (let nextDirection = 0; nextDirection < 4; nextDirection++) {
            if (nextDirection === (direction + 2) % 4) continue;
            const nextAxis = nextDirection % 2;
            const next = adjacent(current, nextDirection);
            if (next < 0 || blocked.has(next)) continue;
            const owners = segments.get(segmentId(current,next));
            const occupied = tracks.get(next) || [];
            const crosses = !owners && next!==end && occupied.some(track=>track.axis===1-nextAxis);
            const nextState = next * 4 + nextDirection;
            const nextScore = score + (owners ? 1 : 2) + (nextDirection!==direction ? turnCost : 0) +
              (crosses ? crossingCost : 0);
            if (nextScore >= (scores.get(nextState) ?? Infinity)) continue;
            scores.set(nextState,nextScore);
            parents.set(nextState,state);
            const estimate = nextScore + heuristic(next);
            (queue[estimate] ??= []).push(nextState);
          }
        }
      }
    }

    for (const connection of order) {
      const from = positions.get(connection.from)!, to = positions.get(connection.to)!;
      const sides = to.y > from.y ? [[1,3]] : [[0,2],[2,0],[0,0],[2,2]];
      const best = sides.map(([output,input])=>find(connection,output,input))
        .filter((route): route is Route => !!route).sort((a,b)=>a.cost-b.cost)[0];
      if (!best) continue;
      routed.push(best);
      best.cells.forEach((id,index) => {
        const before = best.cells[index-1], after = best.cells[index+1];
        const orientation = before === undefined ? axis(id,after) : after === undefined ? axis(before,id) :
          axis(before,id)===axis(id,after) ? axis(before,id) : -1;
        const existing = tracks.get(id) || [];
        existing.push({route:best,axis:orientation});
        tracks.set(id,existing);
        if (after !== undefined) {
          const key = segmentId(id,after);
          const owners = segments.get(key) || [];
          owners.push(best);
          segments.set(key,owners);
        }
      });
    }
    const crossings = [...tracks.values()].filter(entries=>entries.some(a=>a.axis===0 &&
      entries.some(b=>b.axis===1&&a.route.connection.from!==b.route.connection.from))).length;
    const turns = routed.reduce((total,route)=>total+route.cells.filter((id,index)=>
      index>0 && index<route.cells.length-1 && axis(route.cells[index-1],id)!==axis(id,route.cells[index+1])).length,0);
    const overlaps = [...segments.values()].filter(owners=>owners.some(a=>owners.some(b=>
      a.connection.from!==b.connection.from && a.connection.to!==b.connection.to))).length;
    const routeDistance = routed.reduce((total,route)=>total+route.cells.length-1,0);
    return {routed,tracks,crossings,overlaps,turns,distance:routeDistance};
  };

  const shortestFirst = [...connections].sort((a,b) => {
    const length = (edge: Connection) => {
      const from = positions.get(edge.from)!, to = positions.get(edge.to)!;
      return Math.abs(from.x-to.x)+Math.abs(from.y-to.y);
    };
    return length(a)-length(b);
  });
  const options = [shortestFirst,[...shortestFirst].reverse(),connections];
  const best = options.map(solve).sort((a,b)=>compareRouting(
    {...a,count:a.routed.length},{...b,count:b.routed.length}))[0];
  const routes = new Map(best.routed.map(route => {
    const gaps = new Set(route.cells.filter((id,index) => index>0 && index<route.cells.length-1 &&
      axis(route.cells[index-1],id)===1 && axis(id,route.cells[index+1])===1 &&
      best.tracks.get(id)?.some(track=>track.axis===0 && track.route.connection.from!==route.connection.from)));
    return [route.connection.id, {
      source: pixels(route.sourcePort), target: pixels(route.targetPort),
      points: route.cells.map(pixels),
      path: roundedPath(route.cells.map(pixels)),
      visiblePath: roundedPath(route.cells.map(pixels), gaps, route.cells),
    }];
  }));
  return Object.assign(routes,{quality:{count:routes.size,crossings:best.crossings,
    overlaps:best.overlaps,turns:best.turns,distance:best.distance}});
}

type RoutingQuality = {count: number; crossings: number; overlaps: number; turns: number; distance: number};

export function compareRouting(a: RoutingQuality,b: RoutingQuality) {
  return b.count-a.count || a.crossings+a.overlaps-(b.crossings+b.overlaps) ||
    a.turns-b.turns || a.distance-b.distance;
}

function roundedPath(points: Point[], gaps = new Set<number>(), cells: number[] = []) {
  const coordinates = ({x,y}: Point) => `${x} ${y}`;
  const towards = (a: Point,b: Point,length: number) => ({
    x:a.x+Math.sign(b.x-a.x)*length, y:a.y+Math.sign(b.y-a.y)*length,
  });
  let path = 'M ' + coordinates(points[0]);
  for (let i = 1; i < points.length-1; i++) {
    const [before, at, after] = points.slice(i-1,i+2);
    if (gaps.has(cells[i])) {
      path += ` L ${coordinates(towards(at,before,3))} M ${coordinates(towards(at,after,3))}`;
    } else if (before.x !== after.x && before.y !== after.y) {
      path += ` L ${coordinates(towards(at,before,3))} Q ${coordinates(at)} ${coordinates(towards(at,after,3))}`;
    }
  }
  return path + ' L ' + coordinates(points.at(-1)!);
}
