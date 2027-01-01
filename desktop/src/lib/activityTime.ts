// Building a locale formatter is far slower than using one, and lists format thousands of times.
const formatter=(options:Intl.DateTimeFormatOptions)=>{
  let shared:Intl.DateTimeFormat|undefined;
  return (date:Date)=>(shared??=new Intl.DateTimeFormat([],options)).format(date);
};
const clock=formatter({hour:'2-digit',minute:'2-digit',hour12:false});
const day=formatter({month:'short',day:'numeric'});
const dayAndYear=formatter({month:'short',day:'numeric',year:'numeric'});
/** The same text as `Date.toLocaleString()`. */
export const fullTime=formatter({year:'numeric',month:'numeric',day:'numeric',hour:'numeric',minute:'numeric',second:'numeric'});

/** Compact local time; retain the exact instant in the timestamp's tooltip. */
export function activityTime(timestamp:number,now=Date.now()):string {
  if(!Number.isFinite(timestamp)||timestamp<=0)return '—';
  const date=new Date(timestamp),age=now-timestamp;
  if(age>-60000&&age<60000)return 'Now';
  if(age>=0&&age<86400000)return clock(date);
  return (date.getFullYear()===new Date(now).getFullYear()?day:dayAndYear)(date);
}
