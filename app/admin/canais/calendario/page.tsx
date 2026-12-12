import Link from "next/link";
import {prisma} from "../../../../lib/prisma";
import {requireAdmin} from "../../../../lib/admin-auth";
import AdminCalendar from "./admin-calendar";
import SharedBedMap from "./shared-bed-map";
import {
  createManualBlock,
  rotateCalendarWidgetToken,
  saveCalendarWidgetSettings
} from "./actions";
import WidgetEmbedCode from "./widget-embed-code";

export const dynamic="force-dynamic";

export default async function Page({searchParams}:{searchParams:Promise<{focus?:string;date?:string;view?:string}>}){
  await requireAdmin();
  const params=await searchParams;
  const focused=params.focus==="1";

  const now=new Date();
  const localDate=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).format(now);
  const candidate=typeof params.date==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(params.date)?new Date(params.date+"T00:00:00Z"):null;
  const cursor=candidate&&Number.isFinite(candidate.getTime())&&candidate.toISOString().slice(0,10)===params.date?candidate:new Date(localDate+"T00:00:00Z");
  const view=params.view==="7"||params.view==="15"||params.view==="30"||params.view==="MONTH"?params.view:"30";
  const from=view==="MONTH"?new Date(Date.UTC(cursor.getUTCFullYear(),cursor.getUTCMonth(),1)):cursor;
  const to=view==="MONTH"?new Date(Date.UTC(from.getUTCFullYear(),from.getUTCMonth()+1,1)):new Date(from.getTime()+Number(view)*86400000);
  const initialDate=from.toISOString().slice(0,10);
  const endDate=to.toISOString().slice(0,10);
  const calendarUrl=(focus:boolean)=>"/admin/canais/calendario?date="+initialDate+"&view="+view+(focus?"&focus=1":"");
  const [external,internal,holds,manual,rooms,widget,smoobuInbox,housekeeping,overdue]=await Promise.all([
    prisma.channelBlock.findMany({
      where:{endsAt:{gt:from},startsAt:{lt:to}},
      select:{id:true,startsAt:true,endsAt:true,summary:true,integration:{select:{provider:true,accommodationId:true,accommodation:{select:{name:true}}}}},
      orderBy:{startsAt:"asc"}
    }),
    prisma.bookingLead.findMany({
      where:{
        status:{in:["NEW","CONTACTED","CONFIRMED","CHECKED_IN"]},
        checkIn:{not:null,lt:to},
        checkOut:{not:null,gte:from}
      },
      select:{id:true,checkIn:true,checkOut:true,name:true,status:true,accommodationId:true,accommodation:{select:{name:true}},guest:{select:{name:true}},guests:true,quotedTotalCents:true,quotedCurrency:true,source:true,message:true,bedNumber:true,bedLevel:true,bedAssignments:{select:{bedNumber:true,bedLevel:true}},payments:{where:{status:"PAID",OR:[{reference:null},{reference:{not:"RESTAURANT_FOLIO"}}]},select:{amountCents:true,currency:true}},charges:{select:{amountCents:true}}},
      orderBy:{checkIn:"asc"}
    }),
    prisma.inventoryHold.findMany({
      where:{expiresAt:{gt:now},checkIn:{lt:to},checkOut:{gt:from}},
      select:{id:true,checkIn:true,checkOut:true,expiresAt:true,accommodationId:true,accommodation:{select:{name:true}}},
      orderBy:{checkIn:"asc"}
    }),
    prisma.manualInventoryBlock.findMany({
      where:{startsAt:{lt:to},endsAt:{gt:from}},
      select:{id:true,startsAt:true,endsAt:true,reason:true,notes:true,accommodationId:true,accommodation:{select:{name:true}}},
      orderBy:{startsAt:"asc"}
    }),
    prisma.accommodation.findMany({
      where:{active:true},
      select:{id:true,name:true,roomNumber:true,capacity:true,sharedRoom:true,bedCount:true,priceCents:true},
      orderBy:[{roomNumber:"asc"},{name:"asc"}]
    }),
    focused?Promise.resolve(null):prisma.calendarWidgetSettings.findUnique({where:{id:"main"}}),
    focused?Promise.resolve([]):prisma.smoobuReservationInbox.findMany({orderBy:{lastSeenAt:"desc"},take:100,select:{id:true,externalId:true,accommodationId:true,arrival:true,departure:true,reviewStatus:true,validationIssues:true}}),
    prisma.housekeepingTask.findMany({where:{accommodation:{active:true},OR:[{scheduledFor:{gte:from,lt:to}},{status:{in:["PENDING","IN_PROGRESS"]},scheduledFor:{lt:from}}]},select:{id:true,accommodationId:true,bookingId:true,type:true,status:true,scheduledFor:true,notes:true},orderBy:{scheduledFor:"asc"}}),
    prisma.bookingLead.findMany({where:{status:"CHECKED_IN",checkOut:{lt:new Date(localDate+"T00:00:00Z")}},select:{id:true,name:true,accommodationId:true,accommodation:{select:{name:true}},checkOut:true},orderBy:{checkOut:"asc"}})
  ]);

  const [ratePlans,rateRules]=await Promise.all([
    prisma.ratePlan.findMany({where:{active:true,accommodationId:{in:rooms.map(r=>r.id)}},orderBy:{createdAt:"asc"},include:{overrides:{where:{startsAt:{lt:to},endsAt:{gt:from}},orderBy:{startsAt:"asc"}}}}),
    prisma.rateRule.findMany({where:{active:true,adjustmentType:"FIXED_PRICE",accommodationId:{in:rooms.map(r=>r.id)},minOccupancyPct:null,maxOccupancyPct:null,daysBeforeMin:null,daysBeforeMax:null,AND:[{OR:[{startsAt:null},{startsAt:{lt:to}}]},{OR:[{endsAt:null},{endsAt:{gte:from}}]}]},orderBy:[{priority:"asc"},{createdAt:"asc"}]})
  ]);
  const calendarRates=rooms.flatMap(room=>{
    const plan=ratePlans.find(p=>p.accommodationId===room.id);
    return Array.from({length:Math.round((to.getTime()-from.getTime())/86400000)},(_,i)=>{
      const day=new Date(from.getTime()+i*86400000+43200000),date=day.toISOString().slice(0,10);
      const fixed=rateRules.find(r=>r.accommodationId===room.id&&(!r.startsAt||r.startsAt<=day)&&(!r.endsAt||r.endsAt>=day)&&(r.weekdaysMask==null||(r.weekdaysMask&(1<<day.getUTCDay()))!==0));
      const override=plan?.overrides.find(r=>r.startsAt<=day&&r.endsAt>day);
      const cents=fixed?.adjustmentValue??override?.priceCents??plan?.basePriceCents??room.priceCents;
      return cents==null?[]:[{date,roomId:room.id,cents,manual:Boolean(fixed?.id.startsWith("calendar-night-"))}];
    }).flat();
  });
  const events=[
    ...external.map(x=>({
      id:"channel:"+x.id,
      entityId:x.id,
      start:x.startsAt.toISOString(),
      end:x.endsAt.toISOString(),
      title:x.summary||"Bloqueio externo",
      kind:"CHANNEL" as const,
      status:x.integration.provider,
      roomId:x.integration.accommodationId||"",
      room:x.integration.accommodation?.name||"Sem hospedagem",
      guest:null,
      guests:null,
      valueCents:null,
      currency:"BRL",
      source:x.integration.provider,
      notes:null
    })),
    ...internal.map(x=>({
      id:"booking:"+x.id,
      entityId:x.id,
      start:x.checkIn!.toISOString(),
      end:x.checkOut!.toISOString(),
      title:x.name,
      kind:"BOOKING" as const,
      status:x.status,
      roomId:x.accommodationId||"",
      room:x.accommodation?.name||"Sem hospedagem",
      guest:x.guest?.name||x.name,
      guests:x.guests,
      valueCents:x.quotedTotalCents,
      currency:x.quotedCurrency||"BRL",
      source:x.source,
      notes:x.message,
      bedNumber:x.bedNumber,
      bedLevel:x.bedLevel,
      bedAssignments:x.bedAssignments,
      finance:{extrasCents:x.charges.reduce((sum,c)=>sum+c.amountCents,0),paidCents:x.payments.filter(p=>p.currency===(x.quotedCurrency||"BRL")).reduce((sum,p)=>sum+p.amountCents,0),mixedCurrency:x.payments.some(p=>p.currency!==(x.quotedCurrency||"BRL"))}
    })),
    ...holds.map(x=>({
      id:"hold:"+x.id,
      entityId:x.id,
      start:x.checkIn.toISOString(),
      end:x.checkOut.toISOString(),
      title:"Hold temporário",
      kind:"HOLD" as const,
      status:"HOLD",
      roomId:x.accommodationId,
      room:x.accommodation.name,
      guest:null,
      guests:null,
      valueCents:null,
      currency:"BRL",
      source:"SITE",
      notes:"Expira "+x.expiresAt.toLocaleString("pt-BR")
    })),
    ...manual.map(x=>({
      id:"manual:"+x.id,
      entityId:x.id,
      start:x.startsAt.toISOString(),
      end:x.endsAt.toISOString(),
      title:x.reason,
      kind:"MANUAL" as const,
      status:"MANUAL",
      roomId:x.accommodationId,
      room:x.accommodation.name,
      guest:null,
      guests:null,
      valueCents:null,
      currency:"BRL",
      source:"MORIAH",
      notes:x.notes
    }))
  ];

  return <main className={"adminPage reservationMapPage"+(focused?" calendarFocusPage":"")}>
    {!focused&&<section className="adminPageHero">
      <div>
        <small>MORIAH PMS / INVENTÁRIO</small>
        <h1>Mapa de Reservas</h1>
        <p>Reservas, hóspedes, check-ins, canais, holds e bloqueios operacionais em uma única linha do tempo.</p>
      </div>
      <div className="adminPageHeroActions">
        <a className="adminSecondaryAction" href="/admin/reservas">Reservas →</a>
        <a className="adminSecondaryAction" href="/admin/canais/booking-import">Booking · Importadas e sem vínculo →</a>
        <a className="adminSecondaryAction" href="/admin/pms">PMS →</a>
      </div>
    </section>}

    <div className="calendarFocusToolbar">
      <div><small>MORIAH • CENTRAL DE RESERVAS</small><h2>{focused?"Calendário em tela cheia":"Calendário de ocupação"}</h2></div>
      <div className="adminInlineActions">
        <a className="adminSecondaryAction" href={calendarUrl(!focused)}>{focused?"← Voltar ao painel":"⛶ Abrir somente calendário"}</a>
        {!focused&&<a className="adminSecondaryAction" href="#calendar-widget-settings">Personalizar widget ↓</a>}
      </div>
    </div>

    {!focused&&<details className="calendarWidgetAdmin" id="calendar-widget-settings"> 
      <summary className="calendarSettingsSummary">⚙ Personalizar calendário público e widget incorporável</summary>
      <article className="adminSectionCard">
        <div className="adminListCardHead">
          <div><small>CALENDÁRIO EXTERNO</small><h2>Widget incorporável</h2><p>Leve a disponibilidade para outro site com iframe, sem expor o painel administrativo.</p></div>
          <span className={"adminChip "+(widget?.active?"ok":"warn")}>{widget?.active?"ATIVO":"CONFIGURAR"}</span>
        </div>
        <form action={saveCalendarWidgetSettings} className="adminFormGrid cols3">
          <label className="span2">Título<input name="title" defaultValue={widget?.title||"Disponibilidade Moriah"}/></label>
          <label>Subtítulo<input name="subtitle" defaultValue={widget?.subtitle||""}/></label>
          <label>Cor principal<input name="primaryColor" type="color" defaultValue={widget?.primaryColor||"#0b607a"}/></label>
          <label>Cor de destaque<input name="accentColor" type="color" defaultValue={widget?.accentColor||"#ffc845"}/></label>
          <label className="calendarWidgetCheck"><input name="active" type="checkbox" defaultChecked={widget?.active!==false}/> Widget ativo</label>
          <label className="calendarWidgetCheck"><input name="showPrices" type="checkbox" defaultChecked={widget?.showPrices!==false}/> Mostrar preços</label>
          <label className="calendarWidgetCheck"><input name="allowBooking" type="checkbox" defaultChecked={widget?.allowBooking!==false}/> Permitir ir para reserva</label>
          <label className="calendarWidgetCheck"><input name="compact" type="checkbox" defaultChecked={widget?.compact===true}/> Modo compacto</label>
          <button className="span2">Salvar widget</button>
        </form>
        {widget?<WidgetEmbedCode token={widget.publicToken}/>:<div className="adminPageNote">Salve as configurações uma vez para gerar o token e o código do widget.</div>}
        {widget&&<form action={rotateCalendarWidgetToken} style={{marginTop:10}}><button className="danger">Trocar token do widget</button></form>}
      </article>
    </details>}

    {!focused&&<section className="adminSectionCard" aria-label="Reservas externas Smoobu para conferência">
      <div className="adminListCardHead">
        <div>
          <small>SMOOBU / CONFERÊNCIA DE RESERVAS</small>
          <h2>Reservas externas recebidas</h2>
          <p>Prévia de conferência: estes registros não bloqueiam quartos nem criam reservas PMS automaticamente.</p>
        </div>
        <a className="adminSecondaryAction" href="/admin/canais">Revisar e atualizar no painel de canais →</a>
      </div>
      <p><strong>{smoobuInbox.length}</strong> registros recentes • <strong>{smoobuInbox.filter(x=>x.reviewStatus==="PENDING").length}</strong> pendentes • <strong>{smoobuInbox.filter(x=>Array.isArray(x.validationIssues)&&x.validationIssues.length>0).length}</strong> com alertas</p>
      {smoobuInbox.length>0&&<details>
        <summary>Ver últimas reservas externas para conferência</summary>
        <div style={{overflowX:"auto"}}>
          <table style={{width:"100%",borderCollapse:"collapse",textAlign:"left"}}>
            <thead><tr><th>Reserva Smoobu</th><th>Unidade PMS</th><th>Entrada</th><th>Saída</th><th>Situação</th></tr></thead>
            <tbody>{smoobuInbox.slice(0,25).map(x=><tr key={x.id}>
              <td>#{x.externalId}</td>
              <td>{rooms.find(r=>r.id===x.accommodationId)?.name||"Sem vínculo confirmado"}</td>
              <td>{x.arrival||"—"}</td><td>{x.departure||"—"}</td>
              <td>{x.reviewStatus}{Array.isArray(x.validationIssues)&&x.validationIssues.length>0?" • verificar alertas":""}</td>
            </tr>)}</tbody>
          </table>
        </div>
      </details>}
    </section>}

    <AdminCalendar
      initialDate={initialDate} initialView={view} focused={focused}
      events={events.filter(e=>e.status!=="NEW"&&e.status!=="CONTACTED")}
      pendingEvents={events.filter(e=>e.kind==="BOOKING"&&(e.status==="NEW"||e.status==="CONTACTED"))}
      rates={calendarRates}
      overdue={overdue.map(b=>({id:b.id,name:b.name,roomId:b.accommodationId||"",room:b.accommodation?.name||"Sem hospedagem",date:b.checkOut!.toISOString().slice(0,10)}))}
      housekeeping={housekeeping.map(t=>({...t,scheduledFor:t.scheduledFor.toISOString(),date:new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).format(t.scheduledFor)}))}
      rooms={rooms.map(r=>({
        id:r.id,
        name:r.name,
        roomNumber:r.roomNumber,
        capacity:r.capacity,
        sharedRoom:r.sharedRoom,
        bedCount:r.bedCount,
        priceCents:r.priceCents
      }))}
    />
    <SharedBedMap rooms={rooms.map(r=>({id:r.id,name:r.name,roomNumber:r.roomNumber,bedCount:r.bedCount,sharedRoom:r.sharedRoom}))} events={events.filter(e=>e.status!=="NEW"&&e.status!=="CONTACTED")} from={initialDate} to={endDate}/>
  </main>;
}
