"use server";import {deleteMediaObject} from "../../lib/media-storage";import {prisma} from "../../lib/prisma";import {revalidatePath} from "next/cache";import {redirect} from "next/navigation";import {requireAdmin} from "../../lib/admin-auth";import {criticalAvailabilityCheck,hasAvailabilityConflict,syncChannelIntegration} from "../../lib/channel-sync";import {quoteAccommodation} from "../../lib/rate-engine";import {createInventoryHold,consumeInventoryHold,releaseInventoryHold} from "../../lib/inventory-holds";import {hasUnitCapacity,maxConcurrentUnits} from "../../lib/shared-inventory";import {normalizeMediaUrl,normalizeMediaUrls} from "../../lib/media-url";import {queueSystemNotification} from "../../lib/system-notifications";
function readAccommodationForm(formData:FormData){
  const text=(name:string,max=500)=>String(formData.get(name)||"").trim().slice(0,max);
  const integer=(name:string,fallback:number,min:number,max:number)=>{
    const raw=String(formData.get(name)||"").trim();
    const value=raw===""?fallback:Number(raw);
    if(!Number.isInteger(value)||value<min||value>max)throw new Error("Valor inválido em "+name+".");
    return value;
  };
  const optionalNumber=(name:string)=>{
    const raw=String(formData.get(name)||"").trim().replace(",",".");
    if(!raw)return null;
    const value=Number(raw);
    if(!Number.isFinite(value)||value<=0)throw new Error("Valor numérico inválido em "+name+".");
    return value;
  };

  const name=text("name",120);
  const description=text("description",4000);
  if(!name||!description)throw new Error("Nome e descrição são obrigatórios.");

  const type=text("type",40)||"QUARTO";
  const sharedRoom=formData.get("sharedRoom")==="on"||type==="COMPARTILHADO";
  let capacity=integer("capacity",2,1,50);
  const bedCount=integer("bedCount",sharedRoom?capacity:0,0,50);
  if(sharedRoom){
    if(bedCount<1)throw new Error("Informe ao menos 1 cama para o quarto compartilhado.");
    capacity=bedCount;
  }
  const maxAdults=integer("maxAdults",Math.min(2,capacity),1,50);
  const maxChildren=integer("maxChildren",0,0,30);
  const bathrooms=integer("bathrooms",1,0,10);

  const rawPrice=String(formData.get("price")||"").trim().replace(",",".");
  const priceRaw=rawPrice?Number(rawPrice):null;
  if(priceRaw!==null&&(!Number.isFinite(priceRaw)||priceRaw<0))throw new Error("Preço inválido.");

  const checkInTime=text("checkInTime",5)||"14:00";
  const checkOutTime=text("checkOutTime",5)||"12:00";
  if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(checkInTime)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(checkOutTime)){
    throw new Error("Horário de check-in/check-out inválido.");
  }

  const internalCode=text("internalCode",40).toUpperCase()||null;
  if(internalCode&&!/^[A-Z0-9._-]+$/.test(internalCode))throw new Error("Código interno inválido.");

  const galleryImages=normalizeMediaUrls(formData.getAll("galleryImages"),20);

  const amenities=formData.getAll("amenities")
    .map(value=>String(value).trim().toUpperCase())
    .filter(value=>/^[A-Z0-9_-]{2,40}$/.test(value))
    .slice(0,30);

  return {
    name,
    description,
    type,
    capacity,
    priceCents:priceRaw===null?null:Math.round(priceRaw*100),
    coverImage:normalizeMediaUrl(formData.get("coverImage")),
    galleryImages,
    internalCode,
    roomNumber:text("roomNumber",40)||null,
    floor:text("floor",40)||null,
    maxAdults,
    maxChildren,
    beds:text("beds",300)||null,
    sharedRoom,
    bedCount,
    bathrooms,
    areaSqm:optionalNumber("areaSqm"),
    amenities,
    rules:text("rules",3000)||null,
    checkInTime,
    checkOutTime,
    internalNotes:text("internalNotes",3000)||null,
    featured:formData.get("featured")==="on",
    active:formData.get("active")==="on"
  };
}

export async function createAccommodation(formData:FormData){
  await requireAdmin();
  const data=readAccommodationForm(formData);
  const created=await prisma.accommodation.create({
    data,
    select:{id:true,coverImage:true,galleryImages:true}
  });

  if(created.coverImage!==data.coverImage||created.galleryImages.join("\n")!==data.galleryImages.join("\n")){
    throw new Error("A hospedagem foi criada, mas houve divergência ao persistir as imagens. Abra a ficha e tente salvar novamente.");
  }

  revalidatePath("/admin/hospedagens");
  revalidatePath("/admin/hospedagens/"+created.id);
  revalidatePath("/reservar");
  revalidatePath("/");
  redirect("/admin/hospedagens/"+created.id+"?saved=1");
}
export async function createPromotion(formData:FormData){await requireAdmin();const title=String(formData.get("title")||"").trim();const description=String(formData.get("description")||"").trim();const coupon=String(formData.get("coupon")||"").trim().toUpperCase()||null;const discountType=String(formData.get("discountType")||"").trim()||null;const raw=Number(String(formData.get("discountValue")||"").replace(",","."));const min=Number(formData.get("minNights")||0);const accommodationId=String(formData.get("accommodationId")||"").trim()||null;if(!title)throw new Error("Título obrigatório.");if(discountType&&!["PERCENT","FIXED"].includes(discountType))throw new Error("Tipo de desconto inválido.");if(discountType&&(!Number.isFinite(raw)||raw<=0||(discountType==="PERCENT"&&raw>100)))throw new Error("Valor de desconto inválido.");await prisma.promotion.create({data:{title,description:description||null,coupon,active:true,discountType,discountValue:discountType==="FIXED"?Math.round(raw*100):discountType?Math.round(raw):null,minNights:min>0?Math.floor(min):null,accommodationId,stackable:formData.get("stackable")==="on"}});revalidatePath("/admin/promocoes");revalidatePath("/");}
export async function togglePromotion(formData:FormData){await requireAdmin();const id=String(formData.get("id")||"");const row=await prisma.promotion.findUnique({where:{id}});if(row){await prisma.promotion.update({where:{id},data:{active:!row.active}});revalidatePath("/admin/promocoes");revalidatePath("/");}}
export async function deletePromotion(formData:FormData){await requireAdmin();const id=String(formData.get("id")||"");if(id){await prisma.promotion.delete({where:{id}});revalidatePath("/admin/promocoes");revalidatePath("/");}}

function safeBrandColor(value:FormDataEntryValue|null,fallback:string){
  const color=String(value||"").trim();
  return /^#[0-9a-f]{6}$/i.test(color)?color.toLowerCase():fallback;
}
function safeBrandMedia(value:FormDataEntryValue|null){
  const raw=String(value||"").trim();
  if(!raw)return null;
  const normalized=normalizeMediaUrl(raw);
  if(!normalized)throw new Error("Imagem de identidade inválida.");
  return normalized;
}

export async function saveSettings(formData:FormData){
  await requireAdmin();

  const data={
    siteName:String(formData.get("siteName")||"Pousada Moriah").trim().slice(0,120)||"Pousada Moriah",
    tagline:String(formData.get("tagline")||"").trim().slice(0,240),
    whatsapp:String(formData.get("whatsapp")||"").trim().slice(0,40)||null,
    instagram:String(formData.get("instagram")||"").trim().slice(0,160)||null,
    address:String(formData.get("address")||"").trim().slice(0,300)||null,
    logoUrl:safeBrandMedia(formData.get("logoUrl")),
    logoLightUrl:safeBrandMedia(formData.get("logoLightUrl")),
    faviconUrl:safeBrandMedia(formData.get("faviconUrl")),
    defaultBackgroundImageUrl:safeBrandMedia(formData.get("defaultBackgroundImageUrl")),
    primaryColor:safeBrandColor(formData.get("primaryColor"),"#0b607a"),
    secondaryColor:safeBrandColor(formData.get("secondaryColor"),"#073b4c"),
    accentColor:safeBrandColor(formData.get("accentColor"),"#ffc845"),
    backgroundColor:safeBrandColor(formData.get("backgroundColor"),"#f4f7f8"),
    textColor:safeBrandColor(formData.get("textColor"),"#1b252b"),
    buttonColor:safeBrandColor(formData.get("buttonColor"),"#0b607a"),
    whatsappFloatingEnabled:formData.get("whatsappFloatingEnabled")==="on",
    whatsappFloatingMessage:String(formData.get("whatsappFloatingMessage")||"Olá! Vim pelo site da Moriah e gostaria de atendimento.").trim().slice(0,500)||"Olá! Vim pelo site da Moriah e gostaria de atendimento.",
    whatsappFloatingLabel:String(formData.get("whatsappFloatingLabel")||"Fale no WhatsApp").trim().slice(0,40)||"Fale no WhatsApp",
    whatsappFloatingPosition:String(formData.get("whatsappFloatingPosition")||"LEFT")==="RIGHT"?"RIGHT":"LEFT"
  };

  try{
    await prisma.siteSettings.upsert({
      where:{id:"main"},
      create:{id:"main",...data},
      update:data
    });
  }catch(error){
    console.error("SITE_SETTINGS_SAVE_FAILED",error);
    throw new Error("Não foi possível salvar a identidade visual. Se estiver no Preview, aplique primeiro as migrations do Preview.");
  }

  revalidatePath("/admin/configuracoes");
  revalidatePath("/");
  revalidatePath("/reservar");
}

export async function createBookingLead(formData:FormData){
  const publicRequestToken=String(formData.get("publicRequestToken")||"").trim();
  if(!/^[0-9a-f-]{36}$/i.test(publicRequestToken))throw new Error("Identificador da solicitação inválido.");
  if(await prisma.bookingLead.findUnique({where:{publicRequestToken},select:{id:true}}))redirect("/reservar/obrigado?protocolo="+encodeURIComponent(publicRequestToken));

  const accommodationId=String(formData.get("accommodationId")||"");
  const room=accommodationId
    ?await prisma.accommodation.findFirst({where:{id:accommodationId,active:true}})
    :null;
  if(!room)throw new Error("Selecione uma hospedagem disponível.");

  const name=String(formData.get("name")||"").trim();
  const phone=String(formData.get("phone")||"").trim();
  if(!name||!phone)throw new Error("Nome e WhatsApp são obrigatórios.");

  const guestsRaw=Number(formData.get("guests")||1);
  if(!Number.isInteger(guestsRaw)||guestsRaw<1)throw new Error("Número de hóspedes inválido.");
  const guests=guestsRaw;
  const sellableUnits=room.sharedRoom?room.bedCount:room.capacity;
  if(sellableUnits<1)throw new Error("Hospedagem sem capacidade configurada.");
  if(guests>sellableUnits){
    throw new Error(room.sharedRoom
      ?"Número de hóspedes excede a quantidade de camas deste quarto compartilhado."
      :"Número de hóspedes excede a capacidade desta hospedagem."
    );
  }

  const checkIn=String(formData.get("checkIn")||"");
  const checkOut=String(formData.get("checkOut")||"");
  if(!checkIn||!checkOut)throw new Error("Informe entrada e saída.");

  const start=new Date(checkIn+"T12:00:00Z");
  const end=new Date(checkOut+"T12:00:00Z");
  if(!(start<end))throw new Error("A saída deve ser posterior à entrada.");

  if(await hasAvailabilityConflict(accommodationId,start,end,guests)){
    redirect("/reservar?indisponivel=1&accommodationId="+encodeURIComponent(accommodationId)+"&guests="+guests);
  }

  const quote=await quoteAccommodation(accommodationId,start,end,null,guests);
  if(!quote)throw new Error("Não existe tarifa vendável para este período.");

  const hold=await createInventoryHold(accommodationId,start,end,guests);
  try{
    await consumeInventoryHold(
      hold.token,
      accommodationId,
      start,
      end,
      tx=>tx.bookingLead.create({
        data:{
          publicRequestToken,
          accommodationId,
          name,
          phone,
          email:String(formData.get("email")||"").trim()||null,
          checkIn:start,
          checkOut:end,
          guests,
          message:String(formData.get("message")||"").trim()||null,
          status:"NEW",
          source:"SITE",
          quotedTotalCents:quote.totalCents,
          quotedCurrency:quote.currency,
          quotedRatePlan:quote.ratePlan,
          quoteSnapshot:JSON.parse(JSON.stringify(quote)),
          quotedAt:new Date()
        }
      })
    );
  }catch(error){
    await releaseInventoryHold(hold.token);
    throw error;
  }

  const createdBooking=await prisma.bookingLead.findUnique({
    where:{publicRequestToken},
    include:{accommodation:true}
  });
  if(createdBooking){
    await queueSystemNotification({
      module:"RESERVAS",
      eventKey:"NEW_REQUEST",
      recipient:createdBooking.phone,
      dedupeKey:"booking-new:"+createdBooking.id,
      variables:{
        guest:createdBooking.name,
        accommodation:createdBooking.accommodation?.name||"Hospedagem",
        checkIn:createdBooking.checkIn?.toLocaleDateString("pt-BR")||"",
        checkOut:createdBooking.checkOut?.toLocaleDateString("pt-BR")||""
      }
    });
  }

  revalidatePath("/admin/reservas");
  revalidatePath("/admin/notificacoes");
  redirect("/reservar/obrigado?protocolo="+encodeURIComponent(publicRequestToken));
}

export async function setBookingStatus(formData:FormData){
  await requireAdmin();
  const id=String(formData.get("id")||"");
  const status=String(formData.get("status")||"");
  if(!id||!["NEW","CONTACTED","CONFIRMED","CANCELLED"].includes(status)){
    throw new Error("Status inválido.");
  }

  if(status==="CONFIRMED"){
    const pending=await prisma.bookingLead.findUnique({where:{id}});
    if(!pending?.accommodationId||!pending.checkIn||!pending.checkOut){
      throw new Error("A reserva precisa ter hospedagem e período antes da confirmação.");
    }

    if(await criticalAvailabilityCheck(
      pending.accommodationId,
      pending.checkIn,
      pending.checkOut,
      pending.guests
    )){
      throw new Error("Conflito de disponibilidade após atualização dos canais.");
    }

    await prisma.$transaction(async tx=>{
      const booking=await tx.bookingLead.findUnique({
        where:{id},
        include:{accommodation:{select:{sharedRoom:true,bedCount:true,capacity:true}}}
      });
      if(!booking?.accommodationId||!booking.checkIn||!booking.checkOut||!booking.accommodation){
        throw new Error("A reserva precisa ter hospedagem e período antes da confirmação.");
      }

      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${booking.accommodationId}))`;

      const [external,manual]=await Promise.all([
        tx.channelBlock.count({
          where:{
            startsAt:{lt:booking.checkOut},
            endsAt:{gt:booking.checkIn},
            integration:{accommodationId:booking.accommodationId,active:true}
          }
        }),
        tx.manualInventoryBlock.count({
          where:{
            accommodationId:booking.accommodationId,
            startsAt:{lt:booking.checkOut},
            endsAt:{gt:booking.checkIn}
          }
        })
      ]);

      if(external||manual){
        throw new Error("Conflito de disponibilidade: existe canal ou bloqueio manual neste período.");
      }

      if(booking.accommodation.sharedRoom){
        const [internal,holds]=await Promise.all([
          tx.bookingLead.findMany({
            where:{
              id:{not:id},
              accommodationId:booking.accommodationId,
              status:{in:["CONFIRMED","CHECKED_IN"]},
              checkIn:{lt:booking.checkOut},
              checkOut:{gt:booking.checkIn}
            },
            select:{checkIn:true,checkOut:true,guests:true}
          }),
          tx.inventoryHold.findMany({
            where:{
              accommodationId:booking.accommodationId,
              expiresAt:{gt:new Date()},
              checkIn:{lt:booking.checkOut},
              checkOut:{gt:booking.checkIn}
            },
            select:{checkIn:true,checkOut:true,units:true}
          })
        ]);

        const intervals=[
          ...internal
            .filter(row=>row.checkIn&&row.checkOut)
            .map(row=>({start:row.checkIn!,end:row.checkOut!,units:Math.max(1,row.guests)})),
          ...holds.map(row=>({start:row.checkIn,end:row.checkOut,units:Math.max(1,row.units)}))
        ];

        if(!hasUnitCapacity(
          booking.accommodation.bedCount,
          Math.max(1,booking.guests),
          intervals,
          booking.checkIn,
          booking.checkOut
        )){
          throw new Error("Não há camas suficientes para confirmar esta reserva.");
        }
      }else{
        const [internal,holds]=await Promise.all([
          tx.bookingLead.count({
            where:{
              id:{not:id},
              accommodationId:booking.accommodationId,
              status:{in:["CONFIRMED","CHECKED_IN"]},
              checkIn:{lt:booking.checkOut},
              checkOut:{gt:booking.checkIn}
            }
          }),
          tx.inventoryHold.count({
            where:{
              accommodationId:booking.accommodationId,
              expiresAt:{gt:new Date()},
              checkIn:{lt:booking.checkOut},
              checkOut:{gt:booking.checkIn}
            }
          })
        ]);
        if(internal||holds){
          throw new Error("Conflito de disponibilidade: existe reserva ou hold neste período.");
        }
      }

      await tx.bookingLead.update({where:{id},data:{status:"CONFIRMED"}});
    });
  }else{
    const current=await prisma.bookingLead.findUnique({
      where:{id},
      select:{status:true,checkedInAt:true}
    });
    if(!current)throw new Error("Reserva não encontrada.");
    if(current.checkedInAt)throw new Error("Uma hospedagem iniciada deve ser tratada pelo PMS.");
    await prisma.bookingLead.update({where:{id},data:{status}});
  }

  if(status==="CONFIRMED"||status==="CANCELLED"){
    const notifyBooking=await prisma.bookingLead.findUnique({
      where:{id},
      include:{accommodation:true}
    });
    if(notifyBooking){
      await queueSystemNotification({
        module:"RESERVAS",
        eventKey:status,
        recipient:notifyBooking.phone,
        dedupeKey:"booking-status:"+id+":"+status,
        variables:{
          guest:notifyBooking.name,
          accommodation:notifyBooking.accommodation?.name||"Hospedagem",
          checkIn:notifyBooking.checkIn?.toLocaleDateString("pt-BR")||"",
          checkOut:notifyBooking.checkOut?.toLocaleDateString("pt-BR")||""
        }
      });
    }
  }

  revalidatePath("/admin/reservas");
  revalidatePath("/admin/notificacoes");
  revalidatePath("/reservar");
}

export async function toggleAccommodation(formData:FormData){await requireAdmin();const id=String(formData.get("id")||"");const item=await prisma.accommodation.findUnique({where:{id}});if(item){await prisma.accommodation.update({where:{id},data:{active:!item.active}});revalidatePath("/admin/hospedagens");revalidatePath("/");}}
export async function deleteAccommodation(formData:FormData){await requireAdmin();const id=String(formData.get("id")||"");if(id){await prisma.accommodation.delete({where:{id}});revalidatePath("/admin/hospedagens");revalidatePath("/");}}

export async function updateAccommodation(formData:FormData){
  await requireAdmin();
  const id=String(formData.get("id")||"");
  if(!id)throw new Error("Hospedagem inválida.");

  const data=readAccommodationForm(formData);
  const activeBookings=await prisma.bookingLead.findMany({
    where:{
      accommodationId:id,
      status:{in:["CONFIRMED","CHECKED_IN"]},
      checkIn:{not:null},
      checkOut:{gt:new Date()}
    },
    select:{checkIn:true,checkOut:true,guests:true}
  });

  const intervals=activeBookings
    .filter(item=>item.checkIn&&item.checkOut)
    .map(item=>({
      start:item.checkIn!,
      end:item.checkOut!,
      units:data.sharedRoom?Math.max(1,item.guests):1
    }));

  if(intervals.length){
    const windowStart=new Date(Math.min(...intervals.map(item=>item.start.getTime())));
    const windowEnd=new Date(Math.max(...intervals.map(item=>item.end.getTime())));
    const peak=maxConcurrentUnits(intervals,windowStart,windowEnd);
    const nextCapacity=data.sharedRoom?data.bedCount:1;

    if(peak>nextCapacity){
      throw new Error(data.sharedRoom
        ?`Não é possível reduzir para ${data.bedCount} cama(s): existem até ${peak} cama(s) já comprometidas no mesmo período.`
        :"Não é possível transformar em quarto privativo enquanto existem reservas simultâneas neste inventário."
      );
    }
  }

  const updated=await prisma.accommodation.update({
    where:{id},
    data,
    select:{coverImage:true,galleryImages:true}
  });

  if(updated.coverImage!==data.coverImage||updated.galleryImages.join("\n")!==data.galleryImages.join("\n")){
    throw new Error("Os dados foram atualizados, mas houve divergência ao persistir as imagens. Tente salvar novamente.");
  }

  revalidatePath("/admin/hospedagens");
  revalidatePath("/admin/hospedagens/"+id);
  revalidatePath("/reservar");
  revalidatePath("/");
  redirect("/admin/hospedagens/"+id+"?saved=1");
}
export async function addMedia(formData:FormData){
  await requireAdmin();
  const url=String(formData.get("url")||"").trim();
  const alt=String(formData.get("alt")||"").trim().slice(0,300)||null;
  const label=String(formData.get("label")||"").trim().slice(0,160)||null;
  const folder=String(formData.get("folder")||"").trim().slice(0,80)||null;
  if(!/^https?:\/\//i.test(url))throw new Error("URL da imagem inválida.");
  await prisma.media.create({data:{url,alt,label,folder}});
  revalidatePath("/admin/galeria");
  revalidatePath("/admin/midia");
  revalidatePath("/admin/site");
}
export async function deleteMedia(formData:FormData){
  await requireAdmin();
  const id=String(formData.get("id")||"");
  if(!id)return;

  const row=await prisma.media.findUnique({where:{id}});
  if(!row)return;

  const [
    pageRefs,
    sectionMainRefs,
    sectionBackgroundRefs,
    sectionGalleryRefs,
    roomCoverRefs,
    roomGalleryRefs,
    blogRefs,
    productRefs,
    categoryRefs,
    menuBannerRefs
  ]=await Promise.all([
    prisma.sitePage.count({where:{ogImage:row.url}}),
    prisma.siteSection.count({where:{imageUrl:row.url}}),
    prisma.siteSection.count({where:{backgroundImageUrl:row.url}}),
    prisma.siteSection.count({where:{mediaUrls:{has:row.url}}}),
    prisma.accommodation.count({where:{coverImage:row.url}}),
    prisma.accommodation.count({where:{galleryImages:{has:row.url}}}),
    prisma.blogPost.count({where:{coverImage:row.url}}),
    prisma.restaurantProduct.count({where:{imageUrl:row.url}}),
    prisma.restaurantCategory.count({where:{imageUrl:row.url}}),
    prisma.restaurantSettings.count({where:{menuBannerUrl:row.url}})
  ]);

  let brandingRefs=0;
  try{
    brandingRefs=await prisma.siteSettings.count({
      where:{
        OR:[
          {logoUrl:row.url},
          {logoLightUrl:row.url},
          {faviconUrl:row.url},
          {defaultBackgroundImageUrl:row.url}
        ]
      }
    });
  }catch(error){
    console.warn("MEDIA_BRANDING_REFERENCE_CHECK_SCHEMA_PENDING");
  }

  const references=
    pageRefs+
    sectionMainRefs+
    sectionBackgroundRefs+
    sectionGalleryRefs+
    roomCoverRefs+
    roomGalleryRefs+
    blogRefs+
    productRefs+
    categoryRefs+
    menuBannerRefs+
    brandingRefs;

  if(references>0){
    throw new Error("Esta imagem está em uso em "+references+" local(is). Troque ou remova a referência antes de excluir o arquivo.");
  }

  if(row.storageKey)await deleteMediaObject(row.storageKey);
  await prisma.media.delete({where:{id}});

  revalidatePath("/admin/galeria");
  revalidatePath("/admin/midia");
  revalidatePath("/admin/site");
  revalidatePath("/");
}

export async function saveFirebaseSettings(formData:FormData){await requireAdmin();const data={firebaseApiKey:String(formData.get("firebaseApiKey")||"").trim()||null,firebaseAuthDomain:String(formData.get("firebaseAuthDomain")||"").trim()||null,firebaseProjectId:String(formData.get("firebaseProjectId")||"").trim()||null,firebaseStorageBucket:String(formData.get("firebaseStorageBucket")||"").trim()||null,firebaseMessagingSenderId:String(formData.get("firebaseMessagingSenderId")||"").trim()||null,firebaseAppId:String(formData.get("firebaseAppId")||"").trim()||null,firebaseVapidKey:String(formData.get("firebaseVapidKey")||"").trim()||null};await prisma.integrationSettings.upsert({where:{id:"main"},update:data,create:{id:"main",...data}});revalidatePath("/admin/integracoes");}

export async function createBlogPost(formData:FormData){await requireAdmin();const title=String(formData.get("title")||"").trim();const slug=String(formData.get("slug")||"").trim().toLowerCase().replace(/[^a-z0-9-]+/g,"-").replace(/^-|-$/g,"");const content=String(formData.get("content")||"").trim();if(!title||!slug||!content)throw new Error("Título, slug e conteúdo são obrigatórios.");const published=formData.get("published")==="on";await prisma.blogPost.create({data:{title,slug,content,excerpt:String(formData.get("excerpt")||"").trim()||null,coverImage:normalizeMediaUrl(formData.get("coverImage")),published,publishedAt:published?new Date():null}});revalidatePath("/admin/blog");revalidatePath("/blog");revalidatePath("/");redirect("/admin/blog");}
export async function updateBlogPost(formData:FormData){await requireAdmin();const id=String(formData.get("id")||"");const title=String(formData.get("title")||"").trim();const slug=String(formData.get("slug")||"").trim().toLowerCase().replace(/[^a-z0-9-]+/g,"-").replace(/^-|-$/g,"");const content=String(formData.get("content")||"").trim();if(!id||!title||!slug||!content)throw new Error("Título, slug e conteúdo são obrigatórios.");const published=formData.get("published")==="on";const current=await prisma.blogPost.findUnique({where:{id},select:{publishedAt:true}});if(!current)throw new Error("Post não encontrado.");await prisma.blogPost.update({where:{id},data:{title,slug,content,excerpt:String(formData.get("excerpt")||"").trim()||null,coverImage:normalizeMediaUrl(formData.get("coverImage")),published,publishedAt:published?(current.publishedAt||new Date()):null}});revalidatePath("/admin/blog");revalidatePath("/blog");revalidatePath("/");redirect("/admin/blog");}
export async function deleteBlogPost(formData:FormData){await requireAdmin();const id=String(formData.get("id")||"");if(id){await prisma.blogPost.delete({where:{id}});revalidatePath("/admin/blog");revalidatePath("/blog");}}

export async function createChannelIntegration(formData:FormData){await requireAdmin();const provider=String(formData.get("provider")||"ICAL");const name=String(formData.get("name")||"").trim();const importUrl=String(formData.get("importUrl")||"").trim()||null;const accommodationId=String(formData.get("accommodationId")||"");if(!accommodationId)throw new Error("Selecione a hospedagem do canal.");if(!name)throw new Error("Nome da conexão obrigatório.");if(!["AIRBNB","BOOKING","ICAL"].includes(provider))throw new Error("Canal inválido.");await prisma.channelIntegration.create({data:{provider,integrationType:"ICAL",name,importUrl,accommodationId,exportToken:crypto.randomUUID()}});revalidatePath("/admin/canais");}
export async function toggleChannelIntegration(formData:FormData){await requireAdmin();const id=String(formData.get("id")||"");const row=await prisma.channelIntegration.findUnique({where:{id}});if(row){await prisma.channelIntegration.update({where:{id},data:{active:!row.active}});revalidatePath("/admin/canais");}}
export async function deleteChannelIntegration(formData:FormData){await requireAdmin();const id=String(formData.get("id")||"");if(id){await prisma.channelBlock.deleteMany({where:{integrationId:id}});await prisma.channelIntegration.delete({where:{id}});revalidatePath("/admin/canais");}}

export async function syncChannelNow(formData:FormData){await requireAdmin();const id=String(formData.get("id")||"");if(!id)throw new Error("Canal inválido.");await syncChannelIntegration(id);revalidatePath("/admin/canais");}

export async function saveChatSettings(formData:FormData){await requireAdmin();const temperature=Math.min(1,Math.max(0,Number(formData.get("groqTemperature")||0.2)));const requestedModel=String(formData.get("groqModel")||"openai/gpt-oss-20b").trim().slice(0,100);const modelMap:Record<string,string>={"llama-3.1-8b-instant":"openai/gpt-oss-20b","llama-3.3-70b-versatile":"openai/gpt-oss-120b"};const groqModel=modelMap[requestedModel]||requestedModel||"openai/gpt-oss-20b";const data={chatEnabled:formData.get("chatEnabled")==="on",chatName:String(formData.get("chatName")||"Moriah Assistente").trim().slice(0,80),chatWelcome:String(formData.get("chatWelcome")||"").trim().slice(0,500),chatInstructions:String(formData.get("chatInstructions")||"").trim().slice(0,3000)||null,groqModel,groqTemperature:Number.isFinite(temperature)?temperature:0.2};await prisma.integrationSettings.upsert({where:{id:"main"},update:data,create:{id:"main",...data}});revalidatePath("/admin/integracoes");revalidatePath("/");}

export async function createRatePlan(formData:FormData){await requireAdmin();const accommodationId=String(formData.get("accommodationId")||"");const name=String(formData.get("name")||"").trim();const price=Number(String(formData.get("basePrice")||"").replace(",","."));const minNights=Number(formData.get("minNights")||1);const maxRaw=Number(formData.get("maxNights")||0);if(!accommodationId||!name||!Number.isFinite(price)||price<0||!Number.isInteger(minNights)||minNights<1||!Number.isInteger(maxRaw)||maxRaw<0||(maxRaw>0&&maxRaw<minNights))throw new Error("Dados da tarifa inválidos.");await prisma.ratePlan.create({data:{accommodationId,name,basePriceCents:Math.round(price*100),minNights,maxNights:maxRaw>0?maxRaw:null}});revalidatePath("/admin/tarifas");}
export async function deleteRatePlan(formData:FormData){await requireAdmin();const id=String(formData.get("id")||"");if(id){await prisma.ratePlan.delete({where:{id}});revalidatePath("/admin/tarifas");}}

export async function createRateOverride(formData:FormData){await requireAdmin();const ratePlanId=String(formData.get("ratePlanId")||"");const start=String(formData.get("startsAt")||""),end=String(formData.get("endsAt")||"");const price=Number(String(formData.get("price")||"").replace(",","."));const minRaw=Number(formData.get("minNights")||0);if(!ratePlanId||!start||!end||!Number.isFinite(price)||price<0||!Number.isInteger(minRaw)||minRaw<0)throw new Error("Ajuste tarifário inválido.");const startsAt=new Date(start+"T12:00:00Z"),endsAt=new Date(end+"T12:00:00Z");if(!(startsAt<endsAt))throw new Error("O fim deve ser posterior ao início.");await prisma.rateOverride.create({data:{ratePlanId,startsAt,endsAt,priceCents:Math.round(price*100),minNights:minRaw>0?minRaw:null,closedToArrival:formData.get("closedToArrival")==="on",closedToDeparture:formData.get("closedToDeparture")==="on"}});revalidatePath("/admin/tarifas");}
export async function deleteRateOverride(formData:FormData){await requireAdmin();const id=String(formData.get("id")||"");if(id){await prisma.rateOverride.delete({where:{id}});revalidatePath("/admin/tarifas");}}

function parseRateRuleForm(formData:FormData){
 const accommodationId=String(formData.get("accommodationId")||"");
 const name=String(formData.get("name")||"").trim();
 const adjustmentType=String(formData.get("adjustmentType")||"PERCENT");
 const raw=Number(String(formData.get("adjustmentValue")||"").replace(",","."));
 if(!accommodationId||!name||!["PERCENT","FIXED","FIXED_PRICE"].includes(adjustmentType)||!Number.isFinite(raw)||(adjustmentType==="FIXED_PRICE"&&raw<=0))throw new Error("Regra dinâmica inválida.");
 const num=(key:string)=>{const v=String(formData.get(key)||"").trim();if(v==="")return null;const n=Number(v.replace(",","."));if(!Number.isFinite(n))throw new Error("Valor numérico inválido.");return n};
 const minOcc=num("minOccupancyPct"),maxOcc=num("maxOccupancyPct"),minDays=num("daysBeforeMin"),maxDays=num("daysBeforeMax"),priority=num("priority")??100;
 if((minOcc!=null&&(minOcc<0||minOcc>100))||(maxOcc!=null&&(maxOcc<0||maxOcc>100))||(minOcc!=null&&maxOcc!=null&&minOcc>maxOcc)||(minDays!=null&&minDays<0)||(maxDays!=null&&maxDays<0)||(minDays!=null&&maxDays!=null&&minDays>maxDays))throw new Error("Faixas da regra dinâmica são inválidas.");
 const starts=String(formData.get("startsAt")||""),ends=String(formData.get("endsAt")||"");
 const startsAt=starts?new Date(starts+"T00:00:00Z"):null,endsAt=ends?new Date(ends+"T23:59:59Z"):null;
 if((startsAt&&!Number.isFinite(startsAt.getTime()))||(endsAt&&!Number.isFinite(endsAt.getTime()))||(startsAt&&endsAt&&startsAt>endsAt))throw new Error("Período da regra inválido.");
 const weekdayValues=formData.getAll("weekdays").map(v=>Number(v));
 if(weekdayValues.some(v=>!Number.isInteger(v)||v<0||v>6)||new Set(weekdayValues).size!==weekdayValues.length)throw new Error("Dias da semana inválidos.");
 const weekdaysMask=weekdayValues.length===7?null:weekdayValues.reduce((mask,day)=>mask|(1<<day),0);
 if(weekdaysMask===0)throw new Error("Selecione ao menos um dia da semana.");
 const perGuest=formData.get("perGuest")==="on";
 const guestAmount=perGuest?num("extraGuestAmount"):null;
 if(perGuest&&(adjustmentType!=="FIXED_PRICE"||guestAmount==null||guestAmount<0))throw new Error("O adicional por hóspede requer diária final e valor válido.");
 const extraGuestCents=guestAmount==null?null:Math.round(guestAmount*100);
 const adjustmentValue=adjustmentType==="FIXED"||adjustmentType==="FIXED_PRICE"?Math.round(raw*100):Math.round(raw);
 if(!Number.isSafeInteger(adjustmentValue)||!Number.isSafeInteger(extraGuestCents??0))throw new Error("Valor fora do limite.");
 return {accommodationId,name,adjustmentType,adjustmentValue,extraGuestCents,weekdaysMask,minOccupancyPct:minOcc==null?null:Math.round(minOcc),maxOccupancyPct:maxOcc==null?null:Math.round(maxOcc),daysBeforeMin:minDays==null?null:Math.round(minDays),daysBeforeMax:maxDays==null?null:Math.round(maxDays),startsAt,endsAt,priority:Math.round(priority)};
}
export async function createBulkRateRules(formData:FormData){
 await requireAdmin();
 const ids=[...new Set(formData.getAll("roomIds").map(String).filter(Boolean))];
 if(ids.length<1||ids.length>50)throw new Error("Selecione entre 1 e 50 hospedagens.");
 const parsed=new FormData();
 for(const [key,value] of formData.entries())parsed.append(key,value);
 parsed.set("accommodationId",ids[0]);
 const data=parseRateRuleForm(parsed);
 if(data.adjustmentType!=="FIXED_PRICE"||!data.startsAt||!data.endsAt)throw new Error("Informe diária fixa e período.");
 if(data.adjustmentValue<1||data.adjustmentValue>100000000)throw new Error("Diária fora do limite técnico.");
 const startsAt=data.startsAt,endsAt=data.endsAt;
 if(endsAt.getTime()-startsAt.getTime()>366*86400000)throw new Error("Selecione um período de até 366 dias.");
 await prisma.$transaction(async tx=>{
   const rooms=await tx.accommodation.findMany({where:{id:{in:ids},active:true},select:{id:true,priceCents:true,sharedRoom:true}});
   if(rooms.length!==ids.length)throw new Error("Uma hospedagem não está ativa.");
   const unusual=rooms.some(room=>room.priceCents!=null&&room.priceCents>0&&(data.adjustmentValue>room.priceCents*3||data.adjustmentValue<room.priceCents/3));
   if(unusual&&formData.get("confirmUnusual")!=="on")throw new Error("Preço muito diferente da tarifa base. Confirme a revisão antes de aplicar.");
   if(data.extraGuestCents!=null&&rooms.some(room=>room.sharedRoom))throw new Error("Adicional por hóspede não se aplica a quartos compartilhados.");
   // Atomic creation: reject overlapping equal-priority fixed-price rules instead of silently stacking them.
   for(const room of rooms){
     const existing=await tx.rateRule.findMany({where:{accommodationId:room.id,active:true,adjustmentType:"FIXED_PRICE",priority:data.priority,AND:[{OR:[{startsAt:null},{startsAt:{lte:endsAt}}]},{OR:[{endsAt:null},{endsAt:{gte:startsAt}}]}]},select:{weekdaysMask:true}});
     if(existing.some(rule=>((rule.weekdaysMask??127)&(data.weekdaysMask??127))!==0))throw new Error("Já existe regra de mesma prioridade no período. Edite a regra existente.");
   }
   await tx.rateRule.createMany({data:ids.map(accommodationId=>({...data,accommodationId}))});
 },{isolationLevel:"Serializable"});
 revalidatePath("/admin/tarifas");revalidatePath("/admin/preco-dinamico");
 return {ok:true,count:ids.length};
}
export async function createRateRule(formData:FormData){
 await requireAdmin();
 await prisma.rateRule.create({data:parseRateRuleForm(formData)});
 revalidatePath("/admin/tarifas");revalidatePath("/admin/preco-dinamico");
}
export async function updateRateRule(formData:FormData){
 await requireAdmin();
 const id=String(formData.get("id")||"");
 if(!id)throw new Error("Regra não informada.");
 const current=await prisma.rateRule.findUnique({where:{id}});
 if(!current)throw new Error("Regra não encontrada.");
 const data=parseRateRuleForm(formData);
 await prisma.rateRule.update({where:{id},data});
 revalidatePath("/admin/tarifas");revalidatePath("/admin/preco-dinamico");
}
export async function deleteRateRule(formData:FormData){await requireAdmin();const id=String(formData.get("id")||"");if(id){await prisma.rateRule.delete({where:{id}});revalidatePath("/admin/tarifas");revalidatePath("/admin/preco-dinamico");}}

function readCheckInFinance(formData:FormData){
  type RawExtra={description?:unknown;amount?:unknown};

  let parsed:unknown=[];
  const rawExtras=String(formData.get("checkInExtras")||"[]");
  try{
    parsed=JSON.parse(rawExtras);
  }catch{
    throw new Error("Adicionais do check-in inválidos.");
  }

  if(!Array.isArray(parsed)||parsed.length>30){
    throw new Error("Quantidade de adicionais inválida.");
  }

  const extras=parsed.flatMap((raw,index)=>{
    if(!raw||typeof raw!=="object")throw new Error("Adicional inválido na posição "+(index+1)+".");
    const item=raw as RawExtra;
    const description=typeof item.description==="string"
      ?item.description.trim().slice(0,160)
      :"";
    const amountRaw=typeof item.amount==="string"||typeof item.amount==="number"
      ?String(item.amount).trim().replace(",",".")
      :"";

    if(!description&&!amountRaw)return [];
    const amount=Number(amountRaw);
    if(!description||!Number.isFinite(amount)||amount<=0||amount>1_000_000){
      throw new Error("Preencha descrição e valor válido para todos os adicionais.");
    }

    return [{
      description,
      amountCents:Math.round(amount*100)
    }];
  });

  const paymentMethod=String(formData.get("paymentMethod")||"PENDING").toUpperCase();
  const allowedMethods=new Set(["PENDING","PIX","CARD","CASH","TRANSFER","EXTERNAL"]);
  if(!allowedMethods.has(paymentMethod))throw new Error("Forma de pagamento inválida.");

  const paymentRaw=String(formData.get("paymentAmount")||"").trim().replace(",",".");
  const paymentValue=paymentRaw?Number(paymentRaw):0;
  if(!Number.isFinite(paymentValue)||paymentValue<0||paymentValue>1_000_000){
    throw new Error("Valor pago inválido.");
  }
  const paymentAmountCents=Math.round(paymentValue*100);

  if(paymentMethod==="PENDING"&&paymentAmountCents>0){
    throw new Error("Escolha uma forma de pagamento para registrar valor recebido.");
  }
  if(paymentMethod==="EXTERNAL"&&paymentAmountCents<=0){
    throw new Error("Informe o valor já pago externamente.");
  }

  const externalReference=String(formData.get("externalReference")||"")
    .trim()
    .slice(0,240)||null;

  return {
    extras,
    extrasTotalCents:extras.reduce((sum,item)=>sum+item.amountCents,0),
    paymentMethod,
    paymentAmountCents,
    externalReference
  };
}

export async function pmsBookingAction(formData:FormData){
  await requireAdmin();
  const id=String(formData.get("id")||"");
  const action=String(formData.get("action")||"");
  if(!id)throw new Error("Reserva inválida.");

  if(action==="CHECK_IN"){
    const finance=readCheckInFinance(formData);

    await prisma.$transaction(async tx=>{
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${id}))`;

      const booking=await tx.bookingLead.findUnique({
        where:{id},
        select:{
          id:true,
          name:true,
          phone:true,
          email:true,
          guestId:true,
          status:true,
          checkedInAt:true,
          quotedTotalCents:true
        }
      });
      if(!booking||booking.status!=="CONFIRMED"||booking.checkedInAt){
        throw new Error("Reserva não está disponível para check-in.");
      }

      const existingPaid=await tx.payment.aggregate({
        where:{bookingId:id,status:"PAID"},
        _sum:{amountCents:true}
      });

      const accountTotalCents=
        (booking.quotedTotalCents||0)+
        finance.extrasTotalCents;
      const paidBefore=existingPaid._sum.amountCents||0;
      const dueBeforeCheckIn=Math.max(0,accountTotalCents-paidBefore);

      if(finance.paymentAmountCents>dueBeforeCheckIn){
        throw new Error("O valor recebido no check-in é maior que o saldo da conta.");
      }

      const claimed=await tx.bookingLead.updateMany({
        where:{id,status:"CONFIRMED",checkedInAt:null},
        data:{
          checkedInAt:new Date(),
          status:"CHECKED_IN",
          restaurantAccessToken:crypto.randomUUID()
        }
      });
      if(claimed.count!==1)throw new Error("Reserva não está disponível para check-in.");

      if(finance.extras.length){
        await tx.bookingCharge.createMany({
          data:finance.extras.map(extra=>({
            bookingId:id,
            description:extra.description,
            amountCents:extra.amountCents,
            category:"CHECKIN_EXTRA"
          }))
        });
      }

      if(finance.paymentAmountCents>0){
        await tx.payment.create({
          data:{
            bookingId:id,
            amountCents:finance.paymentAmountCents,
            method:finance.paymentMethod,
            source:finance.paymentMethod==="EXTERNAL"?"EXTERNAL":"CHECK_IN",
            reference:finance.externalReference
          }
        });
      }

      if(!booking.guestId){
        let guest=await tx.guest.findFirst({
          where:{name:booking.name,phone:booking.phone}
        });
        if(!guest){
          guest=await tx.guest.create({
            data:{
              name:booking.name,
              phone:booking.phone,
              email:booking.email||null
            }
          });
        }
        await tx.bookingLead.update({
          where:{id},
          data:{guestId:guest.id}
        });
      }

      await tx.bookingAuditLog.create({
        data:{
          bookingId:id,
          action:"CHECK_IN",
          details:{
            lodgingCents:booking.quotedTotalCents||0,
            extrasTotalCents:finance.extrasTotalCents,
            accountTotalCents,
            paidBeforeCents:paidBefore,
            checkInPaymentCents:finance.paymentAmountCents,
            paymentMethod:finance.paymentMethod,
            paymentSource:finance.paymentMethod==="EXTERNAL"?"EXTERNAL":"CHECK_IN",
            extras:finance.extras
          }
        }
      });
    });
  }else if(action==="CHECK_OUT"){
    await prisma.$transaction(async tx=>{
      const open=await tx.restaurantRoomCharge.count({
        where:{bookingId:id,status:{in:["OPEN","SETTLING"]}}
      });
      if(open>0)throw new Error("Existe consumo do restaurante em aberto. Feche o consumo antes do check-out.");

      const booking=await tx.bookingLead.findUnique({
        where:{id},
        select:{
          accommodationId:true,
          guests:true,
          accommodation:{select:{sharedRoom:true}}
        }
      });
      if(!booking)throw new Error("Reserva não encontrada.");

      const claimed=await tx.bookingLead.updateMany({
        where:{id,status:"CHECKED_IN",checkedOutAt:null},
        data:{checkedOutAt:new Date(),status:"CHECKED_OUT",restaurantAccessToken:null}
      });
      if(claimed.count!==1)throw new Error("Reserva não está disponível para check-out.");

      if(booking.accommodationId){
        let type="CLEANING";
        let notes:string|null=null;

        if(booking.accommodation?.sharedRoom){
          const remaining=await tx.bookingLead.count({
            where:{
              id:{not:id},
              accommodationId:booking.accommodationId,
              status:"CHECKED_IN",
              checkedOutAt:null
            }
          });

          if(remaining>0){
            type="BED_TURNOVER";
            notes=`Quarto compartilhado: higienizar e liberar ${booking.guests} cama(s) sem fechar o dormitório.`;
          }else{
            notes="Quarto compartilhado sem outros hóspedes em casa: executar limpeza completa.";
          }
        }

        await tx.housekeepingTask.create({
          data:{
            accommodationId:booking.accommodationId,
            bookingId:id,
            scheduledFor:new Date(),
            type,
            notes
          }
        });
      }

      await tx.bookingAuditLog.create({
        data:{bookingId:id,action:"CHECK_OUT"}
      });
    });
  }else if(action==="NO_SHOW"){
    await prisma.$transaction(async tx=>{
      const claimed=await tx.bookingLead.updateMany({
        where:{id,status:"CONFIRMED",checkedInAt:null,noShowAt:null},
        data:{noShowAt:new Date(),status:"NO_SHOW",restaurantAccessToken:null}
      });
      if(claimed.count!==1)throw new Error("Reserva não está disponível para no-show.");
      await tx.bookingAuditLog.create({
        data:{bookingId:id,action:"NO_SHOW"}
      });
    });
  }else{
    throw new Error("Ação PMS inválida.");
  }

  const notifyPms=await prisma.bookingLead.findUnique({
    where:{id},
    include:{accommodation:true}
  });
  if(notifyPms&&["CHECK_IN","CHECK_OUT","NO_SHOW"].includes(action)){
    await queueSystemNotification({
      module:"PMS",
      eventKey:action,
      recipient:notifyPms.phone,
      dedupeKey:"pms:"+id+":"+action,
      variables:{
        guest:notifyPms.name,
        accommodation:notifyPms.accommodation?.name||"Hospedagem"
      }
    });
  }

  revalidatePath("/admin/reservas");
  revalidatePath("/admin/reservas/"+id);
  revalidatePath("/admin/pms");
  revalidatePath("/admin/hospedes");
  revalidatePath("/admin/notificacoes");
}

export async function settleRestaurantFolio(formData:FormData){await requireAdmin();const bookingId=String(formData.get("bookingId")||"");const method=String(formData.get("method")||"ROOM_SETTLEMENT");if(!bookingId||!["ROOM_SETTLEMENT","CASH","CARD","PIX","TRANSFER"].includes(method))throw new Error("Liquidação inválida.");await prisma.$transaction(async tx=>{const booking=await tx.bookingLead.findUnique({where:{id:bookingId},select:{id:true}});if(!booking)throw new Error("Hospedagem não encontrada.");const claimed=await tx.restaurantRoomCharge.updateMany({where:{bookingId,status:"OPEN"},data:{status:"SETTLING"}});if(claimed.count===0)return;const charges=await tx.restaurantRoomCharge.findMany({where:{bookingId,status:"SETTLING"}});const total=charges.reduce((s,x)=>s+x.amountCents,0);if(total<=0)throw new Error("Consumo inválido.");await tx.payment.create({data:{bookingId,amountCents:total,method,reference:"RESTAURANT_FOLIO"}});await tx.restaurantRoomCharge.updateMany({where:{bookingId,status:"SETTLING"},data:{status:"SETTLED",settledAt:new Date()}});await tx.restaurantOrder.updateMany({where:{bookingId,paymentMethod:"ROOM",paymentStatus:"ROOM_FOLIO"},data:{paymentStatus:"PAID"}});await tx.bookingAuditLog.create({data:{bookingId,action:"RESTAURANT_FOLIO_SETTLED",details:{amountCents:total,method,charges:claimed.count}}})});revalidatePath("/admin/pms");}
export async function registerPayment(formData:FormData){
  await requireAdmin();

  const bookingId=String(formData.get("bookingId")||"");
  const amountRaw=String(formData.get("amount")||"").trim().replace(/\s|R\$/gi,"");
  // Accept Brazilian monetary notation (1.234,56), as well as 1234.56 and 150,00.
  const normalizedAmount=amountRaw.includes(",")
    ?amountRaw.replace(/\./g,"").replace(",",".")
    :amountRaw;
  const amount=/^\d+(?:\.\d{1,2})?$/.test(normalizedAmount)?Number(normalizedAmount):NaN;
  const method=String(formData.get("method")||"PIX").toUpperCase();
  const reference=String(formData.get("reference")||"").trim().slice(0,240)||null;
  const allowed=new Set(["PIX","CARD","CASH","TRANSFER","EXTERNAL","ROOM_SETTLEMENT"]);

  if(!bookingId||!Number.isFinite(amount)||amount<=0||!allowed.has(method)){
    throw new Error("Pagamento inválido.");
  }

  const amountCents=Math.round(amount*100);

  await prisma.$transaction(async tx=>{
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${bookingId}))`;

    const booking=await tx.bookingLead.findUnique({
      where:{id:bookingId},
      select:{
        quotedTotalCents:true,
        charges:{select:{amountCents:true}},
        payments:{where:{status:"PAID"},select:{amountCents:true,reference:true}}
      }
    });
    if(!booking)throw new Error("Reserva não encontrada.");

    const total=
      (booking.quotedTotalCents||0)+
      booking.charges.reduce((sum,charge)=>sum+charge.amountCents,0);
    const paid=booking.payments
      .filter(payment=>payment.reference!=="RESTAURANT_FOLIO")
      .reduce((sum,payment)=>sum+payment.amountCents,0);
    const balance=Math.max(0,total-paid);

    if(amountCents>balance){
      throw new Error("O pagamento informado é maior que o saldo da conta.");
    }

    const source=method==="EXTERNAL"?"EXTERNAL":"MANUAL";
    await tx.payment.create({
      data:{
        bookingId,
        amountCents,
        method,
        source,
        reference
      }
    });
    await tx.bookingAuditLog.create({
      data:{
        bookingId,
        action:"PAYMENT",
        details:{amountCents,method,source,reference}
      }
    });
  });

  revalidatePath("/admin/pms");
  revalidatePath("/admin/reservas");
  revalidatePath("/admin/reservas/"+bookingId);
}
export async function updateHousekeeping(formData:FormData){await requireAdmin();const id=String(formData.get("id")||"");const status=String(formData.get("status")||"");if(!["PENDING","IN_PROGRESS","DONE"].includes(status))throw new Error("Status inválido.");await prisma.housekeepingTask.update({where:{id},data:{status}});revalidatePath("/admin/pms");}
