"use server";
import {redirect} from "next/navigation";
import {revalidatePath} from "next/cache";
import {requireAdmin} from "../../../../lib/admin-auth";
import {prisma} from "../../../../lib/prisma";
import {beds24Rooms,beds24Booking,validBedsDate} from "../../../../lib/beds24-read";
const root="/admin/canais/beds24";
function back(message:string){redirect(root+"?message="+encodeURIComponent(message));}
export async function linkBeds24Room(form:FormData){
  await requireAdmin();
  if(process.env.MORIAH_PRIVATE_HOMOLOGATION!=="1")back("Disponível somente na homologação privada.");
  const external=String(form.get("external")||""),accommodationId=String(form.get("accommodationId")||"");
  let message="Vínculo salvo.";
  try{
    const remote=(await beds24Rooms()).find(r=>r.roomId===external);
    const room=await prisma.accommodation.findUnique({where:{id:accommodationId}});
    if(!remote||!room?.active||room.sharedRoom)throw Error("invalid");
    await prisma.otaRoomLink.upsert({where:{provider_externalRoomId:{provider:"BEDS24",externalRoomId:external}},create:{provider:"BEDS24",externalRoomId:external,externalRoomName:remote.name,accommodationId},update:{externalRoomName:remote.name,accommodationId}});
  }catch{message="Não foi possível vincular. Confira se a suíte já tem vínculo ou se a API está disponível.";}
  revalidatePath(root);back(message);
}
export async function importBeds24Booking(form:FormData){
  await requireAdmin();
  if(process.env.MORIAH_PRIVATE_HOMOLOGATION!=="1")back("Disponível somente na homologação privada.");
  const id=String(form.get("id")||"");let message="Reserva importada como pendente para conferência.";
  try{
    const remote=await beds24Booking(id);
    if(!remote||!["confirmed","new"].includes(remote.status)||!remote.name||!remote.guests||!validBedsDate(remote.arrival)||!validBedsDate(remote.departure)||remote.departure<=remote.arrival)throw Error("invalid");
    const start=new Date(remote.arrival+"T12:00:00Z"),end=new Date(remote.departure+"T12:00:00Z");
    message=await prisma.$transaction(async tx=>{
      const mapping=await tx.otaRoomLink.findUnique({where:{provider_externalRoomId:{provider:"BEDS24",externalRoomId:remote.roomId}}});
      if(!mapping)return "Vincule a suíte antes de importar.";
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${mapping.accommodationId}))`;
      const room=await tx.accommodation.findUnique({where:{id:mapping.accommodationId}});
      if(!room?.active||room.sharedRoom||remote.guests>room.capacity)return "Suíte inválida ou capacidade insuficiente.";
      const localId="beds24-"+remote.id;
      if(await tx.bookingLead.findUnique({where:{id:localId},select:{id:true}}))return "Este ID Beds24 já foi importado. Nenhuma duplicata criada.";
      const overlap=await tx.bookingLead.count({where:{accommodationId:room.id,status:{in:["NEW","CONTACTED","CONFIRMED","CHECKED_IN"]},checkIn:{lt:end},checkOut:{gt:start}}});
      if(overlap)return "Já há registros sobrepostos nesta suíte. Confira a reserva existente antes de importar.";
      await tx.bookingLead.create({data:{id:localId,accommodationId:room.id,name:remote.name.slice(0,200),phone:"",checkIn:start,checkOut:end,guests:remote.guests,status:"NEW",source:"BEDS24",internalNotes:"Importação somente leitura. ID Beds24: "+remote.id+"; situação externa: "+remote.status}});
      await tx.bookingAuditLog.create({data:{bookingId:localId,action:"BEDS24_IMPORT",details:{externalId:remote.id,externalRoomId:remote.roomId,status:remote.status}}});
      return "Reserva importada como pendente para conferência.";
    },{isolationLevel:"Serializable"});
  }catch{message="Importação não realizada. Confira dados, status, permissões e conexão.";}
  revalidatePath(root);revalidatePath("/admin/canais/calendario");revalidatePath("/admin/reservas");back(message);
}
