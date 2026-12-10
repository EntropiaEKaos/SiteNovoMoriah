"use server";

import {revalidatePath} from "next/cache";
import type {Prisma} from "@prisma/client";
import {requireAdmin} from "../../../../lib/admin-auth";
import {prisma} from "../../../../lib/prisma";
import {quoteAccommodation} from "../../../../lib/rate-engine";
import {syncAccommodationChannels} from "../../../../lib/channel-sync";
import {parseBedKeys} from "../../../../lib/hostel-beds";
import {hasUnitCapacity} from "../../../../lib/shared-inventory";
import {pmsBookingAction,setBookingStatus} from "../../actions";

function parseDate(value:FormDataEntryValue|null){
  const raw=String(value||"");
  if(!/^\d{4}-\d{2}-\d{2}$/.test(raw))throw new Error("Data inválida.");
  const date=new Date(raw+"T12:00:00Z");
  if(Number.isNaN(date.getTime()))throw new Error("Data inválida.");
  return date;
}

function validRange(start:Date,end:Date){
  if(!(start<end))throw new Error("A saída/fim deve ser posterior à entrada/início.");
}

async function assertInventoryFree(
  tx:Prisma.TransactionClient,
  accommodationId:string,
  start:Date,
  end:Date,
  excludeBookingId?:string,
  requestedGuests=1,
  wholeRoom=false
){
  // The lock function returns PostgreSQL void, which Prisma cannot deserialize as a query column.
  // Select a numeric sentinel while retaining the transaction-scoped advisory lock.
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${accommodationId}))`;

  const [room,internal,external,holds,manual]=await Promise.all([
    tx.accommodation.findUnique({
      where:{id:accommodationId},
      select:{sharedRoom:true,bedCount:true,capacity:true,active:true}
    }),
    tx.bookingLead.findMany({
      where:{
        id:excludeBookingId?{not:excludeBookingId}:undefined,
        accommodationId,
        status:{in:["CONFIRMED","CHECKED_IN"]},
        checkIn:{lt:end},
        checkOut:{gt:start}
      },
      select:{checkIn:true,checkOut:true,guests:true}
    }),
    tx.channelBlock.count({
      where:{
        startsAt:{lt:end},
        endsAt:{gt:start},
        integration:{accommodationId,active:true}
      }
    }),
    tx.inventoryHold.findMany({
      where:{
        accommodationId,
        expiresAt:{gt:new Date()},
        checkIn:{lt:end},
        checkOut:{gt:start}
      },
      select:{checkIn:true,checkOut:true,units:true}
    }),
    tx.manualInventoryBlock.count({
      where:{
        accommodationId,
        startsAt:{lt:end},
        endsAt:{gt:start}
      }
    })
  ]);

  if(!room?.active)throw new Error("Hospedagem inativa ou inexistente.");
  if(external||manual||(wholeRoom&&(internal.length||holds.length)))throw new Error("O período conflita com reserva, canal, hold ou bloqueio manual.");

  if(wholeRoom)return;
  if(!room.sharedRoom){
    if(requestedGuests>room.capacity||internal.length||holds.length){
      throw new Error("O período conflita com reserva, canal, hold ou bloqueio manual.");
    }
    return;
  }

  const intervals=[
    ...internal.filter(row=>row.checkIn&&row.checkOut).map(row=>({
      start:row.checkIn!,end:row.checkOut!,units:Math.max(1,row.guests)
    })),
    ...holds.map(row=>({
      start:row.checkIn,end:row.checkOut,units:Math.max(1,row.units)
    }))
  ];
  if(!hasUnitCapacity(room.bedCount,requestedGuests,intervals,start,end)){
    throw new Error("Não há camas suficientes disponíveis para este período.");
  }
}

export async function createManualBlock(formData:FormData){
  await requireAdmin();
  const accommodationId=String(formData.get("accommodationId")||"");
  const startsAt=parseDate(formData.get("startsAt"));
  const endsAt=parseDate(formData.get("endsAt"));
  const reason=String(formData.get("reason")||"").trim().slice(0,160);
  const notes=String(formData.get("notes")||"").trim().slice(0,1500)||null;

  if(!accommodationId||!reason)throw new Error("Hospedagem e motivo são obrigatórios.");
  validRange(startsAt,endsAt);

  const room=await prisma.accommodation.findUnique({
    where:{id:accommodationId},
    select:{id:true,active:true}
  });
  if(!room?.active)throw new Error("Hospedagem não encontrada ou inativa.");

  const sync=await syncAccommodationChannels(accommodationId);
  if(sync.failures)throw new Error("Não foi possível atualizar todos os canais antes do bloqueio.");

  await prisma.$transaction(async tx=>{
    await assertInventoryFree(tx,accommodationId,startsAt,endsAt,undefined,1,true);
    await tx.manualInventoryBlock.create({
      data:{accommodationId,startsAt,endsAt,reason,notes}
    });
  });

  revalidatePath("/admin/canais/calendario");
  revalidatePath("/reservar");
}

export async function deleteManualBlock(formData:FormData){
  await requireAdmin();
  const id=String(formData.get("id")||"");
  if(!id)throw new Error("Bloqueio inválido.");
  await prisma.manualInventoryBlock.delete({where:{id}});
  revalidatePath("/admin/canais/calendario");
  revalidatePath("/reservar");
}

async function createMapBookingInternal(formData:FormData){
  await requireAdmin();

  const accommodationId=String(formData.get("accommodationId")||"");
  const checkIn=parseDate(formData.get("checkIn"));
  const checkOut=parseDate(formData.get("checkOut"));
  const name=String(formData.get("name")||"").trim().slice(0,160);
  const phone=String(formData.get("phone")||"").trim().slice(0,60);
  const email=String(formData.get("email")||"").trim().toLowerCase().slice(0,200)||null;
  const guests=Number(formData.get("guests")||1);
  const internalNotes=String(formData.get("internalNotes")||"").trim().slice(0,3000)||null;

  validRange(checkIn,checkOut);
  if(!accommodationId||!name||!phone||!Number.isInteger(guests)||guests<1||guests>50){
    throw new Error("Dados da reserva inválidos.");
  }
  if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw new Error("E-mail inválido.");

  const room=await prisma.accommodation.findUnique({
    where:{id:accommodationId},
    select:{id:true,active:true,capacity:true,sharedRoom:true,bedCount:true}
  });
  if(!room?.active)throw new Error("Hospedagem inativa ou inexistente.");
  if(guests>room.capacity)throw new Error("Quantidade de hóspedes acima da capacidade.");

  const sync=await syncAccommodationChannels(accommodationId);
  if(sync.failures)throw new Error("Não foi possível atualizar todos os canais antes da reserva.");

  const quote=await quoteAccommodation(accommodationId,checkIn,checkOut,undefined,guests);
  if(!quote)throw new Error("Não há tarifa vendável para o período.");

  await prisma.$transaction(async tx=>{
    await assertInventoryFree(tx,accommodationId,checkIn,checkOut,undefined,guests);
    const keys=formData.getAll("bedKeys").map(String);
    const legacyNumber=String(formData.get("bedNumber")||"");
    const legacyLevel=String(formData.get("bedLevel")||"");
    if(!keys.length&&(legacyNumber||legacyLevel))keys.push(legacyNumber+":"+legacyLevel);
    if(keys.length&&!room.sharedRoom)throw new Error("Selecione leitos somente no hostel.");
    const beds=keys.length?parseBedKeys(keys,room.bedCount,guests):[];
    for(const bed of beds){
      const conflict=await tx.bookingLead.findFirst({where:{accommodationId,status:{in:["NEW","CONFIRMED","CHECKED_IN"]},checkIn:{lt:checkOut},checkOut:{gt:checkIn},OR:[{bedNumber:bed.number,bedLevel:bed.level},{bedAssignments:{some:{bedNumber:bed.number,bedLevel:bed.level}}}]},select:{id:true}});
      if(conflict)throw new Error("Este leito já está ocupado no período.");
    }
    const bedNumber=beds.length===1?beds[0].number:null;
    const bedLevel=beds.length===1?beds[0].level:null;

    let guest=await tx.guest.findFirst({
      where:{name,phone},
      select:{id:true}
    });

    if(!guest){
      guest=await tx.guest.create({
        data:{name,phone,email},
        select:{id:true}
      });
    }

    const booking=await tx.bookingLead.create({
      data:{
        accommodationId,
        guestId:guest.id,
        name,
        phone,
        email,
        guests,
        checkIn,
        checkOut,
        status:"CONFIRMED",
        source:"ADMIN_MAP",
        bedNumber,bedLevel,
        ...(beds.length>1?{bedAssignments:{create:beds.map(bed=>({bedNumber:bed.number,bedLevel:bed.level}))}}:{}),
        internalNotes,
        quotedTotalCents:quote.totalCents,
        quotedCurrency:quote.currency,
        quotedRatePlan:quote.ratePlan,
        quoteSnapshot:JSON.parse(JSON.stringify(quote)),
        quotedAt:new Date()
      }
    });

    await tx.bookingAuditLog.create({
      data:{
        bookingId:booking.id,
        action:"CREATED_FROM_CALENDAR",
        details:{accommodationId,checkIn:checkIn.toISOString(),checkOut:checkOut.toISOString()}
      }
    });
  });

  revalidatePath("/admin/canais/calendario");
  revalidatePath("/admin/reservas");
  revalidatePath("/admin/pms");
  revalidatePath("/admin/hospedes");
  revalidatePath("/reservar");
}

export async function createMapBooking(formData:FormData):Promise<{ok:boolean;message?:string}>{
  try{
    await createMapBookingInternal(formData);
    return {ok:true};
  }catch(error){
    const message=error instanceof Error?error.message:"Erro desconhecido";
    console.error("[calendar:createMapBooking] failed",{
      errorName:error instanceof Error?error.name:"Unknown",
      message,
      accommodationId:String(formData.get("accommodationId")||"").slice(0,80),
      checkIn:String(formData.get("checkIn")||"").slice(0,10),
      checkOut:String(formData.get("checkOut")||"").slice(0,10)
    });
    const known=[
      "Data inválida.","A saída/fim deve ser posterior à entrada/início.",
      "Dados da reserva inválidos.","E-mail inválido.",
      "Hospedagem inativa ou inexistente.","Quantidade de hóspedes acima da capacidade.",
      "Não foi possível atualizar todos os canais antes da reserva.",
      "Não há tarifa vendável para o período.",
      "O período conflita com reserva, canal, hold ou bloqueio manual.",
      "Não há camas suficientes disponíveis para este período.",
      "Selecione um leito válido para um hóspede.","Este leito já está ocupado no período.","Selecione exatamente uma cama por hóspede, sem duplicidades.","Leito fora da capacidade cadastrada.","Selecione leitos somente no hostel."
    ];
    return {ok:false,message:known.includes(message)?message:"Erro interno ao salvar a reserva. Consulte os logs do servidor."};
  }
}

export async function changeCalendarBed(formData:FormData):Promise<{ok:boolean;message?:string}>{
  await requireAdmin();
  const id=String(formData.get("id")||"");
  const keys=formData.getAll("bedKeys").map(String);
  if(!keys.length&&formData.has("bedNumber"))keys.push(String(formData.get("bedNumber"))+":"+String(formData.get("bedLevel")));
  if(!id||!keys.length)return {ok:false,message:"Selecione os leitos."};
  try{
    await prisma.$transaction(async tx=>{
      const initial=await tx.bookingLead.findUnique({where:{id},select:{accommodationId:true}});
      if(!initial?.accommodationId)throw new Error("Reserva sem hospedagem.");
      const roomId=initial.accommodationId;
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${roomId}))`;
      const booking=await tx.bookingLead.findUnique({where:{id},select:{accommodationId:true,status:true,guests:true,checkIn:true,checkOut:true,bedNumber:true,bedLevel:true,bedAssignments:{select:{bedNumber:true,bedLevel:true}},accommodation:{select:{sharedRoom:true,bedCount:true,active:true}}}});
      if(!booking||booking.accommodationId!==roomId||!["CONFIRMED","CHECKED_IN"].includes(booking.status)||!booking.checkIn||!booking.checkOut||!booking.accommodation?.active||!booking.accommodation.sharedRoom)throw new Error("Somente reservas ativas do hostel podem trocar de cama.");
      if(formData.has("expectedBedKeys")){
        const currentKeys=new Set(booking.bedAssignments.map(b=>b.bedNumber+":"+b.bedLevel));
        if(booking.bedNumber&&booking.bedLevel)currentKeys.add(booking.bedNumber+":"+booking.bedLevel);
        if(String(formData.get("expectedBedKeys"))!==JSON.stringify([...currentKeys].sort()))throw new Error("A reserva mudou. Atualize o calendário e tente novamente.");
      }
      const beds=parseBedKeys(keys,booking.accommodation.bedCount,booking.guests);
      for(const bed of beds){
        const conflict=await tx.bookingLead.findFirst({where:{id:{not:id},accommodationId:roomId,OR:[{bedNumber:bed.number,bedLevel:bed.level},{bedAssignments:{some:{bedNumber:bed.number,bedLevel:bed.level}}}],status:{in:["NEW","CONFIRMED","CHECKED_IN"]},checkIn:{lt:booking.checkOut},checkOut:{gt:booking.checkIn}},select:{id:true}});
        if(conflict)throw new Error("Este leito já está ocupado no período.");
      }
      const changed=await tx.bookingLead.updateMany({where:{id,accommodationId:roomId,status:booking.status,guests:booking.guests,checkIn:booking.checkIn,checkOut:booking.checkOut,bedNumber:booking.bedNumber,bedLevel:booking.bedLevel},data:{bedNumber:beds.length===1?beds[0].number:null,bedLevel:beds.length===1?beds[0].level:null}});
      if(changed.count!==1)throw new Error("A reserva mudou. Atualize o calendário e tente novamente.");
      await tx.bookingBedAssignment.deleteMany({where:{bookingId:id}});
      if(beds.length>1)await tx.bookingBedAssignment.createMany({data:beds.map(bed=>({bookingId:id,bedNumber:bed.number,bedLevel:bed.level}))});
      await tx.bookingAuditLog.create({data:{bookingId:id,action:"BED_CHANGED_FROM_CALENDAR",details:{fromNumber:booking.bedNumber,fromLevel:booking.bedLevel,fromAssignments:booking.bedAssignments,toAssignments:beds.map(b=>({bedNumber:b.number,bedLevel:b.level}))}}});
    });
  }catch(error){
    const message=error instanceof Error?error.message:"";
    const allowed=["Reserva sem hospedagem.","Somente reservas ativas do hostel podem trocar de cama.","Leito fora da capacidade cadastrada.","Este leito já está ocupado no período.","A reserva mudou. Atualize o calendário e tente novamente.","Selecione exatamente uma cama por hóspede, sem duplicidades."];
    return {ok:false,message:allowed.includes(message)?message:"Não foi possível trocar os leitos. Atualize e tente novamente."};
  }
  revalidatePath("/admin/canais/calendario");
  revalidatePath("/admin/reservas");
  revalidatePath("/admin/reservas/"+id);
  revalidatePath("/admin/pms");
  return {ok:true};
}

export async function updateConfirmedBookingPlacement(formData:FormData){
  await requireAdmin();

  const id=String(formData.get("id")||"");
  const accommodationId=String(formData.get("accommodationId")||"");
  const checkIn=parseDate(formData.get("checkIn"));
  const checkOut=parseDate(formData.get("checkOut"));
  validRange(checkIn,checkOut);

  const booking=await prisma.bookingLead.findUnique({where:{id}});
  if(!booking||booking.status!=="CONFIRMED"){
    throw new Error("Somente reservas confirmadas podem ser movimentadas pelo mapa.");
  }
  if(!accommodationId)throw new Error("Selecione a nova hospedagem.");

  const room=await prisma.accommodation.findUnique({
    where:{id:accommodationId},
    select:{id:true,active:true,capacity:true,sharedRoom:true,bedCount:true}
  });
  if(!room?.active)throw new Error("Hospedagem inativa ou inexistente.");
  if(booking.guests>room.capacity)throw new Error("A nova hospedagem não comporta todos os hóspedes.");

  const snapshot=booking.quoteSnapshot as {appliedPromotions?:unknown}|null;
  if(Array.isArray(snapshot?.appliedPromotions)&&snapshot.appliedPromotions.length){
    throw new Error("Reserva com promoção aplicada deve ser alterada pela ficha de reserva.");
  }

  const sync=await syncAccommodationChannels(accommodationId);
  if(sync.failures)throw new Error("Não foi possível atualizar os canais antes da alteração.");

  const quote=await quoteAccommodation(accommodationId,checkIn,checkOut,undefined,booking.guests);
  if(!quote)throw new Error("Não há tarifa vendável para o novo período.");

  await prisma.$transaction(async tx=>{
    await assertInventoryFree(tx,accommodationId,checkIn,checkOut,id,booking.guests);
    const current=await tx.bookingLead.findUnique({where:{id},select:{accommodationId:true,status:true,guests:true,checkIn:true,checkOut:true,bedNumber:true,bedLevel:true,bedAssignments:{select:{bedNumber:true,bedLevel:true}}}});
    if(!current||current.status!=="CONFIRMED"||current.accommodationId!==booking.accommodationId||current.guests!==booking.guests||current.checkIn?.getTime()!==booking.checkIn?.getTime()||current.checkOut?.getTime()!==booking.checkOut?.getTime())throw new Error("A reserva mudou. Atualize o calendário e tente novamente.");
    const sameRoom=current.accommodationId===accommodationId;
    if(current.bedAssignments.length&&!sameRoom)throw new Error("Para mudar o quarto de um grupo, primeiro é necessário reorganizar os leitos.");
    if(sameRoom&&(current.bedAssignments.length||current.bedNumber!==null)){
      if(!room.sharedRoom)throw new Error("Leitos atribuídos incompatíveis com a hospedagem.");
      const keys=current.bedAssignments.length?current.bedAssignments.map(b=>b.bedNumber+":"+b.bedLevel):[current.bedNumber+":"+current.bedLevel];
      const beds=parseBedKeys(keys,room.bedCount,current.bedAssignments.length?current.guests:1);
      for(const bed of beds){
        const conflict=await tx.bookingLead.findFirst({where:{id:{not:id},accommodationId,OR:[{bedNumber:bed.number,bedLevel:bed.level},{bedAssignments:{some:{bedNumber:bed.number,bedLevel:bed.level}}}],status:{in:["NEW","CONFIRMED","CHECKED_IN"]},checkIn:{lt:checkOut},checkOut:{gt:checkIn}},select:{id:true}});
        if(conflict)throw new Error("Um dos leitos atribuídos está ocupado no novo período.");
      }
    }

    await tx.bookingLead.update({
      where:{id},
      data:{
        accommodationId,
        checkIn,
        checkOut,
        ...(!sameRoom?{bedNumber:null,bedLevel:null}:{}),
        quotedTotalCents:quote.totalCents,
        quotedCurrency:quote.currency,
        quotedRatePlan:quote.ratePlan,
        quoteSnapshot:JSON.parse(JSON.stringify(quote)),
        quotedAt:new Date()
      }
    });

    await tx.bookingAuditLog.create({
      data:{
        bookingId:id,
        action:"PLACEMENT_CHANGED_FROM_CALENDAR",
        details:{
          fromAccommodationId:booking.accommodationId,
          toAccommodationId:accommodationId,
          checkIn:checkIn.toISOString(),
          checkOut:checkOut.toISOString(),
          quotedTotalCents:quote.totalCents
        }
      }
    });
  });

  revalidatePath("/admin/canais/calendario");
  revalidatePath("/admin/reservas");
  revalidatePath("/admin/reservas/"+id);
  revalidatePath("/admin/pms");
  revalidatePath("/reservar");
}

export async function updateConfirmedBookingDates(formData:FormData){
  const id=String(formData.get("id")||"");
  const booking=await prisma.bookingLead.findUnique({
    where:{id},
    select:{accommodationId:true}
  });
  if(!booking?.accommodationId)throw new Error("Reserva sem hospedagem.");

  const bridged=new FormData();
  bridged.set("id",id);
  bridged.set("accommodationId",booking.accommodationId);
  bridged.set("checkIn",String(formData.get("checkIn")||""));
  bridged.set("checkOut",String(formData.get("checkOut")||""));
  return updateConfirmedBookingPlacement(bridged);
}


function safeColor(value:FormDataEntryValue|null,fallback:string){
  const color=String(value||"").trim();
  return /^#[0-9a-f]{6}$/i.test(color)?color.toLowerCase():fallback;
}

export async function saveCalendarWidgetSettings(formData:FormData){
  await requireAdmin();
  const current=await prisma.calendarWidgetSettings.findUnique({where:{id:"main"}});
  const token=current?.publicToken||crypto.randomUUID();
  await prisma.calendarWidgetSettings.upsert({
    where:{id:"main"},
    create:{
      id:"main",
      publicToken:token,
      active:formData.get("active")==="on",
      title:String(formData.get("title")||"Disponibilidade Moriah").trim().slice(0,120)||"Disponibilidade Moriah",
      subtitle:String(formData.get("subtitle")||"").trim().slice(0,300)||null,
      primaryColor:safeColor(formData.get("primaryColor"),"#0b607a"),
      accentColor:safeColor(formData.get("accentColor"),"#ffc845"),
      showPrices:formData.get("showPrices")==="on",
      allowBooking:formData.get("allowBooking")==="on",
      compact:formData.get("compact")==="on"
    },
    update:{
      active:formData.get("active")==="on",
      title:String(formData.get("title")||"Disponibilidade Moriah").trim().slice(0,120)||"Disponibilidade Moriah",
      subtitle:String(formData.get("subtitle")||"").trim().slice(0,300)||null,
      primaryColor:safeColor(formData.get("primaryColor"),"#0b607a"),
      accentColor:safeColor(formData.get("accentColor"),"#ffc845"),
      showPrices:formData.get("showPrices")==="on",
      allowBooking:formData.get("allowBooking")==="on",
      compact:formData.get("compact")==="on"
    }
  });
  revalidatePath("/admin/canais/calendario");
}

export async function rotateCalendarWidgetToken(){
  await requireAdmin();
  await prisma.calendarWidgetSettings.upsert({
    where:{id:"main"},
    create:{id:"main",publicToken:crypto.randomUUID()},
    update:{publicToken:crypto.randomUUID()}
  });
  revalidatePath("/admin/canais/calendario");
}

export async function calendarPmsAction(formData:FormData){
  await pmsBookingAction(formData);
  revalidatePath("/admin/canais/calendario");
}

export async function calendarBookingStatus(formData:FormData){
  await setBookingStatus(formData);
  revalidatePath("/admin/canais/calendario");
}

/* Calendar nightly price: stored in the same RateRule table consumed by public quotes. */
export async function saveCalendarNightlyRate(formData:FormData):Promise<{ok:boolean;message:string}>{
  await requireAdmin();
  const accommodationId=String(formData.get("accommodationId")||"");
  const first=String(formData.get("startsAt")||""),last=String(formData.get("endsAt")||"");
  const raw=String(formData.get("price")||"").trim().replace(",",".");
  const remove=formData.get("operation")==="remove";
  const priority=-1000000;
  const valid=(value:string)=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+"T00:00:00Z"))&&new Date(value+"T00:00:00Z").toISOString().slice(0,10)===value;
  if(!accommodationId||!valid(first)||!valid(last)||first>last)return {ok:false,message:"Selecione uma hospedagem e um período válido."};
  const start=new Date(first+"T00:00:00Z"),end=new Date(last+"T23:59:59.999Z");
  if(end.getTime()-start.getTime()>=31*86400000)return {ok:false,message:"Selecione até 31 diárias por vez."};
  const cents=Math.round(Number(raw)*100);
  if(!remove&&(!/^\d+(?:\.\d{1,2})?$/.test(raw)||!Number.isSafeInteger(cents)||cents<100||cents>100000000))return {ok:false,message:"Informe uma diária válida entre R$ 1 e R$ 1.000.000."};
  try{
    const count=await prisma.$transaction(async tx=>{
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${accommodationId}))`;
      const room=await tx.accommodation.findFirst({where:{id:accommodationId,active:true},select:{id:true,priceCents:true,sharedRoom:true}});
      if(!room)throw new Error("Hospedagem não encontrada.");
      if(!remove&&room.priceCents&&((cents>room.priceCents*3)||(cents<room.priceCents/3))&&formData.get("confirmUnusual")!=="on")throw new Error("O valor difere muito da tarifa base. Confirme a revisão para continuar.");
      const competing=await tx.rateRule.findMany({where:{accommodationId,active:true,adjustmentType:"FIXED_PRICE",priority:{lte:priority},AND:[{OR:[{startsAt:null},{startsAt:{lte:end}}]},{OR:[{endsAt:null},{endsAt:{gte:start}}]}]},select:{id:true}});
      if(!remove&&competing.some(r=>!r.id.startsWith("calendar-night-")))throw new Error("Existe regra prioritária no período. Revise-a no módulo Preço dinâmico.");
      let count=0;
      for(let d=new Date(start);d<=end;d.setUTCDate(d.getUTCDate()+1)){
        const date=d.toISOString().slice(0,10);
        const id="calendar-night-"+accommodationId+"-"+date;
        if(remove){count+=(await tx.rateRule.deleteMany({where:{id,accommodationId}})).count;continue;}
        const data={accommodationId,name:"Calendário • "+date,adjustmentType:"FIXED_PRICE",adjustmentValue:cents,priority,active:true,weekdaysMask:null,extraGuestCents:null,minOccupancyPct:null,maxOccupancyPct:null,daysBeforeMin:null,daysBeforeMax:null,startsAt:new Date(date+"T00:00:00Z"),endsAt:new Date(date+"T23:59:59.999Z")};
        await tx.rateRule.upsert({where:{id},create:{id,...data},update:data});
        count++;
      }
      return count;
    },{isolationLevel:"Serializable"});
    revalidatePath("/admin/canais/calendario");revalidatePath("/admin/preco-dinamico");revalidatePath("/admin/tarifas");revalidatePath("/reservar");revalidatePath("/");
    return {ok:true,message:remove?count+" ajuste(s) do calendário removido(s).":count+" diária(s) atualizada(s). Novas cotações usarão o novo valor antes de promoções."};
  }catch(error){const message=error instanceof Error?error.message:"";return {ok:false,message:["Hospedagem não encontrada.","O valor difere muito da tarifa base. Confirme a revisão para continuar.","Existe regra prioritária no período. Revise-a no módulo Preço dinâmico."].includes(message)?message:"Não foi possível salvar as tarifas. Nenhuma alteração parcial foi aplicada. Atualize e tente novamente."};}
}

/* Update the existing PMS housekeeping task, with a stale-state guard. */
export async function updateCalendarHousekeeping(formData:FormData):Promise<{ok:boolean;message:string}>{
  await requireAdmin();
  const id=String(formData.get("id")||""),expected=String(formData.get("expected")||""),status=String(formData.get("status")||"");
  const allowed=["PENDING","IN_PROGRESS","DONE"];
  if(!id||!allowed.includes(expected)||!allowed.includes(status)||expected===status)return {ok:false,message:"Escolha uma mudança de status válida."};
  try{
    const updated=await prisma.housekeepingTask.updateMany({where:{id,status:expected},data:{status}});
    if(updated.count!==1)return {ok:false,message:"Esta tarefa mudou em outro painel. Atualize antes de tentar novamente."};
    revalidatePath("/admin/pms");revalidatePath("/admin/canais/calendario");
    return {ok:true,message:status==="DONE"?"Tarefa concluída.":status==="IN_PROGRESS"?"Limpeza iniciada.":"Tarefa reaberta."};
  }catch{return {ok:false,message:"Não foi possível atualizar a tarefa. Tente novamente."};}
}

/** Register money already received, not a payment gateway charge. */
export async function registerCalendarPayment(form:FormData):Promise<{ok:boolean;message:string}>{
  await requireAdmin();
  const id=String(form.get("bookingId")||""),mode=String(form.get("mode")||""),method=String(form.get("method")||"");
  const expectedPaid=Number(form.get("expectedPaid")),expectedTotal=String(form.get("expectedTotal")??"");
  const parseCents=(raw:string)=>{const clean=raw.trim().replace(/\s|R\$/gi,"");const normalized=clean.includes(",")?clean.replace(/\./g,"").replace(",","."):clean;const n=/^\d+(?:\.\d{1,2})?$/.test(normalized)?Math.round(Number(normalized)*100):NaN;return Number.isSafeInteger(n)&&n>0&&n<=100000000?n:NaN;};
  if(!id||!["half","full","custom"].includes(mode)||!["PIX","CARD","CASH","TRANSFER","EXTERNAL"].includes(method)||!Number.isSafeInteger(expectedPaid)||expectedPaid<0)return {ok:false,message:"Confira os dados do pagamento."};
  try{
    return await prisma.$transaction(async tx=>{
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${id}))`;
      const b=await tx.bookingLead.findUnique({where:{id},select:{status:true,quotedTotalCents:true,quotedCurrency:true,charges:{select:{amountCents:true}},payments:{where:{status:"PAID",OR:[{reference:null},{reference:{not:"RESTAURANT_FOLIO"}}]},select:{amountCents:true,currency:true}}}});
      if(!b||!["NEW","CONTACTED","CONFIRMED","CHECKED_IN"].includes(b.status))return {ok:false,message:"Reserva indisponível para este lançamento."};
      const currency=b.quotedCurrency||"BRL";
      if(currency!=="BRL"||b.payments.some(p=>p.currency!==currency))return {ok:false,message:"Confira a moeda na ficha antes de registrar o pagamento."};
      const paid=b.payments.reduce((sum,p)=>sum+p.amountCents,0),extras=b.charges.reduce((sum,p)=>sum+p.amountCents,0);
      const oldTotal=b.quotedTotalCents===null?null:b.quotedTotalCents+extras;
      if(paid!==expectedPaid||String(oldTotal??"")!==expectedTotal)return {ok:false,message:"A conta mudou. Atualize a reserva antes de repetir o lançamento."};
      const lodging=b.quotedTotalCents??parseCents(String(form.get("lodgingTotal")||""));
      if(!Number.isSafeInteger(lodging)||lodging<=0)return {ok:false,message:"Informe o valor total da hospedagem."};
      const total=lodging+extras;
      if(!Number.isSafeInteger(total)||total<=0||total>100000000)return {ok:false,message:"Total da conta inválido."};
      const amount=mode==="half"?Math.max(0,Math.ceil(total/2)-paid):mode==="full"?Math.max(0,total-paid):parseCents(String(form.get("amount")||""));
      if(!Number.isSafeInteger(amount)||amount<=0||amount>total-paid)return {ok:false,message:"O valor deve ser positivo e não ultrapassar o saldo. A meta escolhida pode já ter sido atingida."};
      if(b.quotedTotalCents===null)await tx.bookingLead.update({where:{id},data:{quotedTotalCents:lodging,quotedCurrency:currency}});
      const source=method==="EXTERNAL"?"EXTERNAL":"MANUAL";
      const reference=mode==="half"?"CALENDAR_HALF":mode==="full"?"CALENDAR_FULL":"CALENDAR_CUSTOM";
      await tx.payment.create({data:{bookingId:id,amountCents:amount,currency,method,source,reference}});
      await tx.bookingAuditLog.create({data:{bookingId:id,action:"PAYMENT",details:{amountCents:amount,method,source,reference,mode,totalCents:total,previousPaidCents:paid,quotedTotalAdded:b.quotedTotalCents===null}}});
      return {ok:true,message:"Pagamento recebido registrado com sucesso."};
    },{isolationLevel:"Serializable"}).then(result=>{if(result.ok){revalidatePath("/admin/canais/calendario");revalidatePath("/admin/pms");revalidatePath("/admin/reservas");revalidatePath("/admin/reservas/"+id);}return result;});
  }catch{return {ok:false,message:"Não foi possível registrar. Atualize a conta antes de tentar novamente."};}
}
