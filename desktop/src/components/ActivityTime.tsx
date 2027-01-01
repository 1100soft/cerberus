import {useMemo,useSyncExternalStore} from 'react';
import {activityTime,fullTime} from '../lib/activityTime';
let now=Date.now(),timer:number|undefined;
const listeners=new Set<()=>void>();
function tick(){now=Date.now();for(const notify of listeners)notify();}
function subscribe(listener:()=>void){
 listeners.add(listener);
 if(timer===undefined){now=Date.now();timer=window.setInterval(tick,30000);window.addEventListener('focus',tick);document.addEventListener('visibilitychange',tick);}
 return()=>{listeners.delete(listener);if(!listeners.size){window.clearInterval(timer);timer=undefined;window.removeEventListener('focus',tick);document.removeEventListener('visibilitychange',tick);}};
}
// Subscribe to the label, not the clock: a list can show thousands of these and
// almost none of them change on a given tick.
export function ActivityTime({timestamp}:{timestamp?:number}) {
 const label=()=>activityTime(timestamp||0,Math.max(now,Date.now()));
 const text=useSyncExternalStore(subscribe,label,label);
 const {iso,full}=useMemo(()=>{
  const valid=!!timestamp&&Number.isFinite(timestamp)&&timestamp>0,date=valid?new Date(timestamp!):undefined;
  return {iso:date?.toISOString(),full:date?fullTime(date):'Timestamp unavailable in older history'};
 },[timestamp]);
 return <time className="activity-time" dateTime={iso} title={full}>{text}</time>;
}
