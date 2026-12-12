export type SuiteCandidate={id:string;arrival:string;departure:string;guests:number;options:{id:string;name:string;capacity:number}[]};
export type SuiteSuggestion={bookingId:string;roomId:string;roomName:string};
const overlaps=(a:SuiteCandidate,b:SuiteCandidate)=>a.arrival<b.departure&&a.departure>b.arrival;
const validDay=(s:string)=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+"T00:00:00Z"))&&new Date(s+"T00:00:00Z").toISOString().slice(0,10)===s;

// Read-only, deterministic planning. Conservative greedy allocation, not an
// availability lock or an optimality guarantee. Each room must already have
// passed the server's inventory checks for the entire requested interval.
export function proposeSuitePlacements(candidates:SuiteCandidate[]){
 const seen=new Set<string>();
 const valid=candidates.filter(c=>{if(!c.id||seen.has(c.id)||!validDay(c.arrival)||!validDay(c.departure)||c.departure<=c.arrival||!Number.isSafeInteger(c.guests)||c.guests<1)return false;seen.add(c.id);return true;});
 const compatible=(c:SuiteCandidate)=>c.options.filter(r=>r.id&&r.capacity>=c.guests);
 const ordered=[...valid].sort((a,b)=>compatible(a).length-compatible(b).length||a.arrival.localeCompare(b.arrival)||b.guests-a.guests||a.id.localeCompare(b.id));
 const assigned:{candidate:SuiteCandidate;suggestion:SuiteSuggestion}[]=[];
 for(const c of ordered){
  const options=compatible(c).sort((a,b)=>a.capacity-b.capacity||a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
  const room=options.find(r=>!assigned.some(x=>x.suggestion.roomId===r.id&&overlaps(c,x.candidate)));
  if(room)assigned.push({candidate:c,suggestion:{bookingId:c.id,roomId:room.id,roomName:room.name}});
 }
 return assigned.map(x=>x.suggestion);
}
