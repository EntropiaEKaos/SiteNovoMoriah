"use server";
import {prisma} from "../../../../lib/prisma";
import {requireAdmin} from "../../../../lib/admin-auth";
import {revalidatePath} from "next/cache";
import {redirect} from "next/navigation";
import {normalizeHotelier,hotelierDate} from "../../../../lib/little-hotelier-csv";
export type BookingCsvRow={ref:string;name:string;room:string;arrival:string;departure:string;status:string;guests:number;units:number;totalCents:number;paymentLabel:string;roomId:string};
export async function importBookingCsv(rows:BookingCsvRow[]){
 await requireAdmin();
 if(process.env.MORIAH_PRIVATE_HOMOLOGATION!=="1")throw Error("Importação restrita à homologação privada.");
 if(!Array.isArray(rows)||!rows.length||rows.length>100)throw Error("Limite de 100 reservas.");
 const results:{ref:string;result:string}[]=[];
 for(const r of rows){
  const ref=String(r?.ref||"");
  let result="Dados inválidos.";
  try{
   if(!/^\d{6,20}$/.test(ref)||typeof r.name!=="string"||!r.name.trim()||r.name.length>200||typeof r.room!=="string"||r.room.length>300||!hotelierDate(r.arrival,"DMY")||!hotelierDate(r.departure,"DMY")||r.departure<=r.arrival||!["confirmed","cancelled"].includes(r.status)||!Number.isSafeInteger(r.guests)||r.guests<1||r.guests>100||!Number.isSafeInteger(r.units)||r.units<1||r.units>100||!Number.isSafeInteger(r.totalCents)||r.totalCents<0||r.totalCents>100000000||typeof r.paymentLabel!=="string"||r.paymentLabel.length>200)throw Error("invalid");
   result=await prisma.$transaction(async tx=>{
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${"booking-csv:"+ref}))`;
    const imported=await tx.bookingAuditLog.findFirst({where:{action:"BOOKING_FILE_IMPORT",details:{path:["reference"],equals:ref}},select:{id:true}});
    if(imported)return "Já importada.";
    const active=r.status==="confirmed",hostel=r.room==="Bunk Bed in Mixed Dormitory Room"&&r.guests===r.units,singleSuite=!r.room.includes(",")&&!hostel&&r.units===1;
    const start=new Date(r.arrival+"T00:00:00Z"),end=new Date(r.departure+"T00:00:00Z");
    const from=new Date(start.getTime()-86400000),to=new Date(start.getTime()+172800000);
    const possible=await tx.bookingLead.findMany({where:{checkIn:{gte:from,lt:to}},include:{accommodation:{select:{sharedRoom:true}}}});
    const sameGuest=possible.filter(b=>normalizeHotelier(b.name)===normalizeHotelier(r.name)&&b.checkIn?.toISOString().slice(0,10)===r.arrival&&b.checkOut?.toISOString().slice(0,10)===r.departure);
    // A different external reference is a different reservation, even for the same guest and dates.
    const linked=await tx.bookingAuditLog.findMany({where:{bookingId:{in:sameGuest.map(b=>b.id)},action:"BOOKING_FILE_IMPORT"},select:{bookingId:true}});
    const linkedIds=new Set(linked.map(x=>x.bookingId));
    const matches=sameGuest.filter(b=>!linkedIds.has(b.id)&&b.source!=="BOOKING_FILE");
    const compatible=matches.filter(b=>!["CANCELLED","NO_SHOW","CHECKED_OUT"].includes(b.status)&&(hostel?b.accommodation?.sharedRoom:singleSuite?b.accommodationId&&!b.accommodation?.sharedRoom:false));
    const match=matches.length===1&&(!active||compatible.length===1)?matches[0]:null;
    if(!match&&matches.length)return "Possível duplicidade: confira a ficha existente antes de importar.";
    const meta={reference:ref,externalStatus:r.status,roomType:r.room,units:r.units,guests:r.guests,reportedTotalCents:r.totalCents,paymentLabel:r.paymentLabel};
    let bookingId:string;
    if(match){
     bookingId=match.id;
     if(active)await tx.bookingLead.update({where:{id:bookingId},data:{source:"BOOKING_FILE",internalNotes:[match.internalNotes,"Booking.com — "+JSON.stringify(meta)].filter(Boolean).join("\n"),...(match.quotedTotalCents===null?{quotedTotalCents:r.totalCents,quotedCurrency:"BRL"}:{})}});
    }else{
     let roomId:string|null=null;
     if(active&&r.roomId&&(hostel||singleSuite)){
      const room=await tx.accommodation.findUnique({where:{id:r.roomId}});
      if(!room?.active||room.capacity<r.guests||room.sharedRoom!==hostel)return "Vínculo incompatível com o tipo de quarto ou capacidade.";
      roomId=room.id;
     }
     bookingId="booking-file-"+ref;
     await tx.bookingLead.create({data:{id:bookingId,name:r.name.trim(),phone:"",checkIn:start,checkOut:end,guests:r.guests,status:active?"NEW":"CANCELLED",source:"BOOKING_FILE",accommodationId:roomId,quotedTotalCents:r.totalCents,quotedCurrency:"BRL",internalNotes:"Booking.com — "+JSON.stringify(meta)}});
    }
    await tx.bookingAuditLog.create({data:{bookingId,action:"BOOKING_FILE_IMPORT",details:meta}});
    return match?active?"Ficha existente conciliada.":"Cancelamento registrado para revisão; ficha existente preservada.":active?"Importada para conferência.":"Cancelada arquivada.";
   },{isolationLevel:"Serializable"});
  }catch{result="Não importada: confira os dados ou conflito.";}
  results.push({ref,result});
 }
 revalidatePath("/admin/reservas");revalidatePath("/admin/canais/calendario");revalidatePath("/admin/canais/booking-import");
 return results;
}

export async function assignBookingImportRoom(form:FormData){
 await requireAdmin();
 if(process.env.MORIAH_PRIVATE_HOMOLOGATION!=="1")throw Error("Somente homologação privada.");
 const id=String(form.get("bookingId")||""),roomId=String(form.get("roomId")||"");
 let message="Suíte vinculada e confirmada no PMS. A disponibilidade local foi atualizada.";
 const errors={
  invalid:"Reserva ou suíte incompatível. Confira a categoria original e os dados.",
  duplicate:"A ficha possui referências múltiplas ou divergentes. Concilie antes de confirmar.",
  conflict:"A suíte tem uma reserva, solicitação pendente, hold ou bloqueio nesse período.",
  stale:"A reserva mudou. Atualize a página e confira novamente."
 } as const;
 try{
  if(!id||!roomId||form.get("confirmLocal")!=="yes")throw Error("invalid");
  await prisma.$transaction(async tx=>{
   await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${roomId}))`;
   const b=await tx.bookingLead.findUnique({where:{id},select:{id:true,source:true,status:true,accommodationId:true,guests:true,checkIn:true,checkOut:true,checkedInAt:true,bedNumber:true,bedAssignments:{select:{id:true}}}});
   const room=await tx.accommodation.findUnique({where:{id:roomId},select:{active:true,capacity:true,sharedRoom:true}});
   if(!b||b.source!=="BOOKING_FILE"||!["NEW","CONTACTED"].includes(b.status)||b.accommodationId||b.checkedInAt||b.bedNumber!==null||b.bedAssignments.length||!b.checkIn||!b.checkOut||b.checkIn>=b.checkOut||!Number.isInteger(b.guests)||b.guests<1||!room?.active||room.sharedRoom||room.capacity<b.guests)throw Error("invalid");
   if(form.get("expectedArrival")!==b.checkIn.toISOString().slice(0,10)||form.get("expectedDeparture")!==b.checkOut.toISOString().slice(0,10)||Number(form.get("expectedGuests"))!==b.guests)throw Error("stale");
   const logs=await tx.bookingAuditLog.findMany({where:{bookingId:id,action:"BOOKING_FILE_IMPORT"},select:{details:true}});
   if(logs.length!==1)throw Error("duplicate");
   const d=logs[0].details&&typeof logs[0].details==="object"&&!Array.isArray(logs[0].details)?logs[0].details:null;
   if(!d||d.externalStatus!=="confirmed"||d.roomType!=="Suite"||d.units!==1||d.guests!==b.guests||typeof d.reference!=="string"||d.reference!==form.get("expectedReference"))throw Error("invalid");
   const overlaps={accommodationId:roomId,checkIn:{lt:b.checkOut},checkOut:{gt:b.checkIn}};
   const [bookings,holds,manual,channels]=await Promise.all([
    tx.bookingLead.count({where:{...overlaps,id:{not:id},status:{in:["NEW","CONTACTED","CONFIRMED","CHECKED_IN"]}}}),
    tx.inventoryHold.count({where:{...overlaps,expiresAt:{gt:new Date()}}}),
    tx.manualInventoryBlock.count({where:{accommodationId:roomId,startsAt:{lt:b.checkOut},endsAt:{gt:b.checkIn}}}),
    tx.channelBlock.count({where:{integration:{accommodationId:roomId},startsAt:{lt:b.checkOut},endsAt:{gt:b.checkIn}}})
   ]);
   if(bookings||holds||manual||channels)throw Error("conflict");
   const changed=await tx.bookingLead.updateMany({where:{id,accommodationId:null,status:b.status,source:"BOOKING_FILE",checkIn:b.checkIn,checkOut:b.checkOut,guests:b.guests},data:{accommodationId:roomId,status:"CONFIRMED"}});
   if(changed.count!==1)throw Error("stale");
   await tx.bookingAuditLog.create({data:{bookingId:id,action:"BOOKING_FILE_ROOM_ASSIGNED",details:{accommodationId:roomId,reference:d.reference,previousStatus:b.status,newStatus:"CONFIRMED",checkedPending:true,method:"admin_confirmed_suite"}}});
  },{isolationLevel:"Serializable"});
 }catch(e){const k=e instanceof Error?e.message:"";message=Object.prototype.hasOwnProperty.call(errors,k)?errors[k as keyof typeof errors]:"Não foi possível confirmar. Atualize a página e tente novamente.";}
 revalidatePath("/admin/canais/booking-import");revalidatePath("/admin/canais/calendario");revalidatePath("/admin/reservas");revalidatePath("/admin/reservas/"+id);revalidatePath("/admin/pms");revalidatePath("/reservar");
 redirect("/admin/canais/booking-import?message="+encodeURIComponent(message));
}
