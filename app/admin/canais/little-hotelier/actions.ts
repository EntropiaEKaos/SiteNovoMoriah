"use server";
import {createHash} from "node:crypto";
import {requireAdmin} from "../../../../lib/admin-auth";
import {prisma} from "../../../../lib/prisma";
import {revalidatePath} from "next/cache";
import {hotelierDate,hotelierActive,normalizeHotelier,type HotelierRow} from "../../../../lib/little-hotelier-csv";
export async function importHotelierRows(rows:HotelierRow[]){
  await requireAdmin();
  if(process.env.MORIAH_PRIVATE_HOMOLOGATION!=="1")throw Error("Importação restrita à homologação privada.");
  if(!Array.isArray(rows)||rows.length<1||rows.length>100)throw Error("Selecione até 100 registros por lote.");
  const results:{ref:string;outcome:string}[]=[];
  for(const r of rows){
    const ref=typeof r?.ref==="string"?r.ref.trim().slice(0,150):"";
    let outcome="Dados incompletos ou situação não elegível.";
    try{
      if(!r||Object.values(r).some(v=>typeof v!=="string"||v.length>500)||!ref||!r.name.trim()||!r.roomId||!hotelierActive(r.status)||!hotelierDate(r.arrival,"DMY")||!hotelierDate(r.departure,"DMY")||r.departure<=r.arrival){results.push({ref,outcome});continue;}
      const guests=Number(r.guests);
      if(!Number.isSafeInteger(guests)||guests<1){results.push({ref,outcome:"Informe o número de hóspedes."});continue;}
      const localId="lh-"+createHash("sha256").update(ref.toUpperCase()).digest("hex").slice(0,40);
      const start=new Date(r.arrival+"T00:00:00Z"),end=new Date(r.departure+"T00:00:00Z");
      outcome=await prisma.$transaction(async tx=>{
        await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${r.roomId}))`;
        const room=await tx.accommodation.findUnique({where:{id:r.roomId}});
        if(!room?.active||guests>room.capacity)return "Acomodação inválida ou capacidade insuficiente.";
        if(await tx.bookingLead.findUnique({where:{id:localId},select:{id:true}}))return "Já importada (mesma referência).";
        const overlaps=await tx.bookingLead.findMany({where:{status:{in:["NEW","CONTACTED","CONFIRMED","CHECKED_IN"]},checkIn:{lt:end},checkOut:{gt:start}},select:{name:true,accommodationId:true}});
        if(overlaps.some(o=>normalizeHotelier(o.name)===normalizeHotelier(r.name)))return "Possível duplicidade: hóspede com reserva sobreposta.";
        if(!room.sharedRoom&&overlaps.some(o=>o.accommodationId===room.id))return "Suíte com reserva sobreposta. Conferência necessária.";
        await tx.bookingLead.create({data:{id:localId,accommodationId:room.id,name:r.name.trim().slice(0,200),email:/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email)?r.email.slice(0,200):null,phone:"",checkIn:start,checkOut:end,guests,status:"NEW",source:"LITTLE_HOTELIER",internalNotes:JSON.stringify({provider:"Little Hotelier",reference:ref,channel:r.channel,status:r.status,reportedTotal:r.total,reportedPaid:r.paid,currency:r.currency,warning:"Valores externos não conciliados; nenhuma cama ou pagamento atribuído."})}});
        await tx.bookingAuditLog.create({data:{bookingId:localId,action:"LITTLE_HOTELIER_CSV_IMPORT",details:{reference:ref,externalStatus:r.status,externalRoom:r.room,channel:r.channel}}});
        return "Importada como pendente.";
      },{isolationLevel:"Serializable"});
    }catch{outcome="Não importada: falha de validação ou conflito. Confira e tente novamente.";}
    results.push({ref,outcome});
  }
  revalidatePath("/admin/canais/calendario");revalidatePath("/admin/reservas");return results;
}
