import Link from "next/link";
import {prisma} from "../../../../lib/prisma";
import {proposeSuitePlacements} from "../../../../lib/booking-placement-preview";

const day=(d:Date)=>d.toISOString().slice(0,10);
const fmt=(d:Date)=>d.toLocaleDateString("pt-BR",{timeZone:"UTC"});
const overlapping=(a:Date,b:Date,c:Date|null,d:Date|null)=>!!c&&!!d&&a<d&&b>c;

export default async function Reconciliation(){
 const logs=await prisma.bookingAuditLog.findMany({where:{action:"BOOKING_FILE_IMPORT",details:{path:["externalStatus"],equals:"confirmed"}},include:{booking:{select:{id:true,name:true,status:true,source:true,checkIn:true,checkOut:true,guests:true,accommodationId:true}}},orderBy:{createdAt:"asc"}});
 const groups=new Map<string,typeof logs>();
 for(const log of logs){const group=groups.get(log.bookingId)||[];group.push(log);groups.set(log.bookingId,group);}
 const duplicates=[...groups.values()].filter(g=>g.length>1);
 const pending=logs.filter(a=>["NEW","CONTACTED"].includes(a.booking.status)&&a.booking.checkIn&&a.booking.checkOut);
 if(!pending.length&&!duplicates.length)return null;
 const starts=pending.map(a=>a.booking.checkIn!.getTime()),ends=pending.map(a=>a.booking.checkOut!.getTime());
 const from=new Date(starts.length?Math.min(...starts):Date.now()),to=new Date(ends.length?Math.max(...ends):Date.now()+86400000);
 const [rooms,bookings,holds,manual,external]=await Promise.all([
  prisma.accommodation.findMany({where:{active:true},select:{id:true,name:true,capacity:true,sharedRoom:true,bedCount:true},orderBy:{name:"asc"}}),
  prisma.bookingLead.findMany({where:{status:{in:["NEW","CONTACTED","CONFIRMED","CHECKED_IN"]},checkIn:{lt:to},checkOut:{gt:from}},select:{id:true,accommodationId:true,status:true,checkIn:true,checkOut:true,guests:true,bedNumber:true,bedAssignments:{select:{id:true}},payments:{where:{status:"PAID"},select:{id:true}}}}),
  prisma.inventoryHold.findMany({where:{expiresAt:{gt:new Date()},checkIn:{lt:to},checkOut:{gt:from}},select:{accommodationId:true,checkIn:true,checkOut:true,units:true}}),
  prisma.manualInventoryBlock.findMany({where:{startsAt:{lt:to},endsAt:{gt:from}},select:{accommodationId:true,startsAt:true,endsAt:true}}),
  prisma.channelBlock.findMany({where:{startsAt:{lt:to},endsAt:{gt:from}},select:{startsAt:true,endsAt:true,integration:{select:{accommodationId:true}}}})
 ]);
 const externalBlock=(id:string,s:Date,e:Date)=>manual.some(x=>x.accommodationId===id&&overlapping(s,e,x.startsAt,x.endsAt))||external.some(x=>x.integration.accommodationId===id&&overlapping(s,e,x.startsAt,x.endsAt));
 const meta=(a:typeof logs[number])=>a.details&&typeof a.details==="object"&&!Array.isArray(a.details)?a.details:{};
 const suites=pending.filter(a=>!a.booking.accommodationId&&groups.get(a.bookingId)?.length===1&&meta(a).units===1&&typeof meta(a).roomType==="string"&&/^suite$/i.test(String(meta(a).roomType)));
 const suiteRows=suites.map(a=>{const b=a.booking,s=b.checkIn!,e=b.checkOut!;const options=rooms.filter(r=>!r.sharedRoom&&r.capacity>=b.guests&&!externalBlock(r.id,s,e)&&!holds.some(h=>h.accommodationId===r.id&&overlapping(s,e,h.checkIn,h.checkOut))&&!bookings.some(x=>x.id!==b.id&&x.accommodationId===r.id&&overlapping(s,e,x.checkIn,x.checkOut)));return {a,options};});
 const suggestions=new Map(proposeSuitePlacements(suiteRows.map(({a,options})=>({id:a.bookingId,arrival:day(a.booking.checkIn!),departure:day(a.booking.checkOut!),guests:a.booking.guests,options}))).map(x=>[x.bookingId,x.roomName]));
 const hostelRows=rooms.filter(r=>r.sharedRoom).map(room=>{
  const linked=pending.filter(a=>a.booking.accommodationId===room.id&&meta(a).roomType==="Bunk Bed in Mixed Dormitory Room");
  const linkedIds=new Set(linked.map(a=>a.bookingId));
  const others=bookings.filter(b=>b.accommodationId===room.id&&!linkedIds.has(b.id));
  const days=[];
  // Cap the preview to prevent unbounded work on invalid import dates.
  for(let t=+from;t<+to&&t<+from+366*86400000;t+=86400000){const s=new Date(t),e=new Date(t+86400000);
   const requested=linked.filter(a=>overlapping(s,e,a.booking.checkIn,a.booking.checkOut)).reduce((n,a)=>n+Math.max(a.booking.guests,Number(meta(a).units)||0),0);
   if(!requested)continue;
   const current=others.filter(b=>overlapping(s,e,b.checkIn,b.checkOut));
   const protectedBeds=current.filter(b=>["CONFIRMED","CHECKED_IN"].includes(b.status)||b.payments.length||b.bedNumber!==null||b.bedAssignments.length).reduce((n,b)=>n+b.guests,0);
   const pendingBeds=current.reduce((n,b)=>n+b.guests,0)-protectedBeds;
   const held=holds.filter(h=>h.accommodationId===room.id&&overlapping(s,e,h.checkIn,h.checkOut)).reduce((n,h)=>n+h.units,0);
   days.push({date:day(s),requested,protectedBeds,pendingBeds,held,blocked:externalBlock(room.id,s,e)});
  }
  return {room,days};
 });
 return <section className="adminSectionCard" aria-label="Conferência de referências e disponibilidade"><h2>Conferência Booking · antes de confirmar</h2><p>Prévia de leitura. Nenhuma reserva, pagamento ou disponibilidade é alterada nesta tela. A disponibilidade precisa ser revalidada na confirmação.</p>
 <p><strong>{logs.length}</strong> referências ativas · <strong>{groups.size}</strong> fichas distintas · <strong>{duplicates.length}</strong> fichas com mais de uma referência ativa.</p>
 {duplicates.length>0&&<div className="adminPageNote"><strong>Conciliação necessária</strong><p>Referências diferentes não devem ser tratadas como uma única reserva sem conferência.</p>{duplicates.map(g=><p key={g[0].bookingId}>{g[0].booking.name} · {g.map(a=>String(meta(a).reference||"")).join(" / ")} · <Link href={"/admin/reservas/"+g[0].bookingId}>Revisar ficha</Link></p>)}</div>}
 <h3>Suítes · disponibilidade individual</h3><p>As opções consideram também solicitações pendentes. As opções individuais aparecem ao lado de uma proposta conjunta conservadora, sem sobreposição entre as sugestões. A proposta não é uma garantia de disponibilidade ou de alocação máxima.</p><div style={{overflowX:"auto"}}><table className="adminTable"><thead><tr><th>Reserva</th><th>Período</th><th>Pessoas</th><th>Opções individuais</th><th>Proposta conjunta</th></tr></thead><tbody>{suiteRows.map(({a,options})=><tr key={a.id}><td><Link href={"/admin/reservas/"+a.bookingId}>{String(meta(a).reference||"")}</Link></td><td>{fmt(a.booking.checkIn!)} – {fmt(a.booking.checkOut!)}</td><td>{a.booking.guests}</td><td>{options.length?options.map(r=>r.name).join(", "):"Nenhuma opção livre"}</td><td>{suggestions.get(a.bookingId)||"Aguardando acomodação"}</td></tr>)}</tbody></table></div>{!suiteRows.length&&<p>Nenhuma suíte genérica individual elegível. Tipos específicos e reservas coletivas exigem conferência da categoria original.</p>}
 {hostelRows.filter(x=>x.days.length).map(({room,days})=><div key={room.id}><h3>{room.name} · {room.bedCount} camas</h3>{+to-+from>366*86400000&&<p>Prévia limitada aos primeiros 366 dias do período.</p>}<p>Demanda Booking por referência, inclusive referências ainda não separadas. Solicitações do site permanecem distintas de compromissos confirmados. Não representa disponibilidade da OTA em tempo real.</p><div style={{overflowX:"auto"}}><table className="adminTable"><thead><tr><th>Noite</th><th>Booking a conferir</th><th>Comprometidos</th><th>Holds</th><th>Outras solicitações</th><th>Saldo estimado</th></tr></thead><tbody>{days.map(d=><tr key={d.date}><td>{d.date}</td><td>{d.requested}</td><td>{d.protectedBeds}</td><td>{d.held}</td><td>{d.pendingBeds}</td><td>{d.blocked?"Bloqueio externo/manual":room.bedCount-d.requested-d.protectedBeds-d.held<=0?"Sem saldo / conferir":room.bedCount-d.requested-d.protectedBeds-d.held+" camas (sem solicitações)"}</td></tr>)}</tbody></table></div></div>)}
 </section>;
}
