"use server";

import {revalidatePath} from "next/cache";
import {requireAdmin} from "../../../lib/admin-auth";
import {prisma} from "../../../lib/prisma";
import {hasUnitCapacity} from "../../../lib/shared-inventory";

function text(formData:FormData,name:string,max:number){
  return String(formData.get(name)||"").trim().slice(0,max)||null;
}

export async function updateBookingProfile(formData:FormData){
  await requireAdmin();
  const id=String(formData.get("id")||"");
  if(!id)throw new Error("Reserva inválida.");

  const name=String(formData.get("name")||"").trim().slice(0,160);
  const phone=String(formData.get("phone")||"").trim().slice(0,60);
  const email=String(formData.get("email")||"").trim().toLowerCase().slice(0,200)||null;
  const guests=Number(formData.get("guests")||1);

  if(!name||!phone||!Number.isInteger(guests)||guests<1||guests>50){
    throw new Error("Dados da reserva inválidos.");
  }
  if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw new Error("E-mail inválido.");

  const bedNumberRaw=String(formData.get("bedNumber")||"").trim();
  const bedLevel=String(formData.get("bedLevel")||"").trim();
  const bedNumber=bedNumberRaw?Number(bedNumberRaw):null;
  if(bedNumber!==null&&(!Number.isInteger(bedNumber)||bedNumber<1||bedNumber>500))throw new Error("Número de cama inválido.");
  if(bedLevel&&!["BAIXA","MEDIA","ALTA"].includes(bedLevel))throw new Error("Altura de cama inválida.");
  if((bedNumber===null)!==(!bedLevel))throw new Error("Informe o número e a altura da cama juntos.");

  await prisma.$transaction(async tx=>{
    const initial=await tx.bookingLead.findUnique({where:{id},select:{accommodationId:true}});
    if(!initial)throw new Error("Reserva não encontrada.");
    if(initial.accommodationId)await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${initial.accommodationId}))`;
    const booking=await tx.bookingLead.findUnique({
      where:{id},
      select:{accommodationId:true,checkIn:true,checkOut:true,status:true,guests:true,bedNumber:true,bedLevel:true,bedAssignments:{select:{id:true}}}
    });
    if(!booking||booking.accommodationId!==initial.accommodationId)throw new Error("A reserva mudou. Atualize a ficha e tente novamente.");
    if(formData.has("expectedBedNumber")&&(String(formData.get("expectedBedNumber"))!==String(booking.bedNumber??"")||String(formData.get("expectedBedLevel")||"")!==String(booking.bedLevel??"")))throw new Error("Os leitos da reserva mudaram. Atualize a ficha e tente novamente.");
    if(bedNumber!==null&&guests!==1)throw new Error("Para grupos, gerencie os leitos pelo calendário.");
    if(booking.bedAssignments.length&&(guests!==booking.guests||bedNumber!==null))throw new Error("Reserva coletiva: preserve a quantidade de hóspedes e os leitos atribuídos.");
    if(bedNumber!==null){
      if(!booking.accommodationId)throw new Error("Selecione uma hospedagem antes de atribuir cama.");
      const room=await tx.accommodation.findUnique({where:{id:booking.accommodationId},select:{sharedRoom:true,bedCount:true}});
      if(!room?.sharedRoom)throw new Error("Atribuição de cama é exclusiva de quarto compartilhado.");
      if((bedNumber-1)*3+["BAIXA","MEDIA","ALTA"].indexOf(bedLevel)+1>room.bedCount)throw new Error("Leito fora da capacidade cadastrada no quarto.");
      if(!booking.checkIn||!booking.checkOut)throw new Error("Informe as datas antes de atribuir cama.");
      const occupied=await tx.bookingLead.findFirst({where:{id:{not:id},accommodationId:booking.accommodationId,OR:[{bedNumber,bedLevel},{bedAssignments:{some:{bedNumber,bedLevel}}}],status:{in:["NEW","CONFIRMED","CHECKED_IN"]},checkIn:{lt:booking.checkOut},checkOut:{gt:booking.checkIn}},select:{id:true}});
      if(occupied)throw new Error("Essa cama já está atribuída a outra reserva no período.");
    }

    if(guests!==booking.guests&&booking.accommodationId&&
      (booking.status==="CONFIRMED"||booking.status==="CHECKED_IN")){
      const accommodationId=booking.accommodationId;
      const room=await tx.accommodation.findUnique({
        where:{id:accommodationId},
        select:{sharedRoom:true,bedCount:true,capacity:true}
      });
      if(!room)throw new Error("Hospedagem não encontrada.");
      if(guests>room.capacity)throw new Error("Quantidade de hóspedes acima da capacidade.");

      if(room.sharedRoom){
        if(!booking.checkIn||!booking.checkOut)throw new Error("Reserva sem período definido.");
        const [others,holds]=await Promise.all([
          tx.bookingLead.findMany({
            where:{
              id:{not:id},accommodationId,
              status:{in:["CONFIRMED","CHECKED_IN"]},
              checkIn:{lt:booking.checkOut},checkOut:{gt:booking.checkIn}
            },
            select:{checkIn:true,checkOut:true,guests:true}
          }),
          tx.inventoryHold.findMany({
            where:{
              accommodationId,expiresAt:{gt:new Date()},
              checkIn:{lt:booking.checkOut},checkOut:{gt:booking.checkIn}
            },
            select:{checkIn:true,checkOut:true,units:true}
          })
        ]);
        const intervals=[
          ...others.filter(row=>row.checkIn&&row.checkOut).map(row=>({
            start:row.checkIn!,end:row.checkOut!,units:Math.max(1,row.guests)
          })),
          ...holds.map(row=>({
            start:row.checkIn,end:row.checkOut,units:Math.max(1,row.units)
          }))
        ];
        if(!hasUnitCapacity(room.bedCount,guests,intervals,booking.checkIn,booking.checkOut)){
          throw new Error("Não há camas suficientes disponíveis para este período.");
        }
      }
    }

    await tx.bookingLead.update({
      where:{id},
      data:{
        name,phone,email,guests,bedNumber,bedLevel:bedLevel||null,
        message:text(formData,"message",4000),
        internalNotes:text(formData,"internalNotes",6000)
      }
    });
    await tx.bookingAuditLog.create({
      data:{bookingId:id,action:"BOOKING_PROFILE_UPDATED"}
    });
  });

  revalidatePath("/admin/reservas");
  revalidatePath("/admin/reservas/"+id);
  revalidatePath("/admin/pms");
  revalidatePath("/admin/canais/calendario");
}

export async function addBookingCompanion(formData:FormData){
  await requireAdmin();
  const bookingId=String(formData.get("bookingId")||"");
  const name=String(formData.get("name")||"").trim().slice(0,160);
  const document=text(formData,"document",100);
  const notes=text(formData,"notes",1000);
  const rawBirth=String(formData.get("birthDate")||"").trim();
  const birthDate=rawBirth?new Date(rawBirth+"T12:00:00Z"):null;

  if(!bookingId||!name)throw new Error("Reserva e nome do acompanhante são obrigatórios.");
  if(birthDate&&Number.isNaN(birthDate.getTime()))throw new Error("Data de nascimento inválida.");

  await prisma.$transaction(async tx=>{
    const booking=await tx.bookingLead.findUnique({where:{id:bookingId},select:{id:true}});
    if(!booking)throw new Error("Reserva não encontrada.");
    await tx.bookingCompanion.create({
      data:{bookingId,name,document,birthDate,notes}
    });
    await tx.bookingAuditLog.create({
      data:{bookingId,action:"COMPANION_ADDED",details:{name}}
    });
  });

  revalidatePath("/admin/reservas/"+bookingId);
}

export async function deleteBookingCompanion(formData:FormData){
  await requireAdmin();
  const id=String(formData.get("id")||"");
  if(!id)return;

  const companion=await prisma.bookingCompanion.findUnique({
    where:{id},
    select:{id:true,bookingId:true,name:true}
  });
  if(!companion)return;

  await prisma.$transaction([
    prisma.bookingCompanion.delete({where:{id}}),
    prisma.bookingAuditLog.create({
      data:{
        bookingId:companion.bookingId,
        action:"COMPANION_REMOVED",
        details:{name:companion.name}
      }
    })
  ]);

  revalidatePath("/admin/reservas/"+companion.bookingId);
}
