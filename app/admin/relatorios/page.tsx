import Link from "next/link";
import {BedDouble,BedSingle,WalletCards,TrendingUp,ShoppingBag,ChartNoAxesCombined} from "lucide-react";
import {prisma} from "../../../lib/prisma";
import {requireAdmin} from "../../../lib/admin-auth";

export const dynamic="force-dynamic";

const DAY=86400000;
const money=(value:number)=>(value/100).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
const pct=(value:number)=>value.toLocaleString("pt-BR",{maximumFractionDigits:1})+"%";

function nights(checkIn:Date|null,checkOut:Date|null,from:Date,to:Date){
  if(!checkIn||!checkOut)return 0;
  const start=Math.max(checkIn.getTime(),from.getTime());
  const end=Math.min(checkOut.getTime(),to.getTime());
  return Math.max(0,Math.ceil((end-start)/DAY));
}

export default async function ReportsPage(){
  await requireAdmin();

  const now=new Date();
  const since=new Date(now.getTime()-30*DAY);
  const prevStart=new Date(now.getTime()-60*DAY);
  const civil=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(now);
  const part=(type:string)=>Number(civil.find(p=>p.type===type)?.value);
  const endDay=new Date(Date.UTC(part("year"),part("month")-1,part("day")));
  const startDay=new Date(endDay.getTime()-30*DAY);
  const prevDay=new Date(endDay.getTime()-60*DAY);

  const [
    activeRooms,
    currentBookings,
    previousBookings,
    payments,
    previousPayments,
    foodOrders,
    previousFoodOrders,
    purchases,
    leads,
    charges,
    housekeeping
  ]=await Promise.all([
    prisma.accommodation.findMany({where:{active:true},select:{id:true,sharedRoom:true,bedCount:true}}),
    prisma.bookingLead.findMany({
      where:{status:{in:["CONFIRMED","CHECKED_IN","CHECKED_OUT"]},checkIn:{lt:endDay},checkOut:{gt:startDay}},
      select:{checkIn:true,checkOut:true,quotedTotalCents:true,source:true,status:true,accommodationId:true,guests:true,accommodation:{select:{sharedRoom:true}}}
    }),
    prisma.bookingLead.findMany({
      where:{status:{in:["CONFIRMED","CHECKED_IN","CHECKED_OUT"]},checkIn:{lt:startDay},checkOut:{gt:prevDay}},
      select:{checkIn:true,checkOut:true,quotedTotalCents:true,accommodationId:true,guests:true,accommodation:{select:{sharedRoom:true}}}
    }),
    prisma.payment.findMany({where:{status:"PAID",paidAt:{gte:since}},select:{amountCents:true,method:true,source:true}}),
    prisma.payment.findMany({where:{status:"PAID",paidAt:{gte:prevStart,lt:since}},select:{amountCents:true}}),
    prisma.restaurantOrder.findMany({where:{createdAt:{gte:since},status:{not:"CANCELLED"}},select:{totalCents:true,source:true,paymentMethod:true}}),
    prisma.restaurantOrder.findMany({where:{createdAt:{gte:prevStart,lt:since},status:{not:"CANCELLED"}},select:{totalCents:true}}),
    prisma.restaurantPurchase.findMany({where:{purchasedAt:{gte:since},status:{not:"CANCELLED"}},select:{totalCents:true}}),
    prisma.bookingLead.findMany({where:{createdAt:{gte:since}},select:{status:true,source:true}}),
    prisma.bookingCharge.findMany({where:{createdAt:{gte:since}},select:{amountCents:true,category:true}}),
    prisma.housekeepingTask.count({where:{status:{not:"DONE"}}})
  ]);

  const inventory=new Map(activeRooms.map(room=>[room.id,room]));
  const roomCapacity=activeRooms.filter(room=>!room.sharedRoom).length*30;
  const bedCapacity=activeRooms.filter(room=>room.sharedRoom).reduce((n,room)=>n+Math.max(0,room.bedCount),0)*30;
  type Booking=typeof currentBookings[number]|typeof previousBookings[number];
  function inventoryNights(rows:Booking[],from:Date,to:Date){
    const units=new Map<string,number>();
    for(const row of rows){
      if(!row.accommodationId||!row.checkIn||!row.checkOut)continue;
      const room=inventory.get(row.accommodationId);
      if(!room)continue;
      const start=Math.max(from.getTime(),row.checkIn.getTime());
      const end=Math.min(to.getTime(),row.checkOut.getTime());
      for(let day=start;day<end;day+=DAY){
        const key=room.id+"|"+new Date(day).toISOString().slice(0,10);
        units.set(key,room.sharedRoom?(units.get(key)||0)+Math.max(1,row.guests||1):1);
      }
    }
    let privateNights=0,bedNights=0;
    for(const [key,value] of units){
      const room=inventory.get(key.split("|")[0]);
      if(room?.sharedRoom)bedNights+=value;
      else privateNights+=value;
    }
    return {privateNights,bedNights};
  }
  const current=inventoryNights(currentBookings,startDay,endDay);
  const previous=inventoryNights(previousBookings,prevDay,startDay);
  const roomNights=current.privateNights;
  const prevRoomNights=previous.privateNights;
  const lodgingRevenue=currentBookings.reduce((sum,row)=>{
    if(!row.quotedTotalCents)return sum;
    const stay=Math.max(1,Math.ceil(((row.checkOut?.getTime()||0)-(row.checkIn?.getTime()||0))/DAY));
    const inPeriod=nights(row.checkIn,row.checkOut,startDay,endDay);
    return sum+Math.round(row.quotedTotalCents*(inPeriod/stay));
  },0);
  const prevLodgingRevenue=previousBookings.reduce((sum,row)=>{
    if(!row.quotedTotalCents)return sum;
    const stay=Math.max(1,Math.ceil(((row.checkOut?.getTime()||0)-(row.checkIn?.getTime()||0))/DAY));
    const inPeriod=nights(row.checkIn,row.checkOut,prevDay,startDay);
    return sum+Math.round(row.quotedTotalCents*(inPeriod/stay));
  },0);
  const received=payments.reduce((sum,row)=>sum+row.amountCents,0);
  const prevReceived=previousPayments.reduce((sum,row)=>sum+row.amountCents,0);
  const foodRevenue=foodOrders.reduce((sum,row)=>sum+row.totalCents,0);
  const prevFoodRevenue=previousFoodOrders.reduce((sum,row)=>sum+row.totalCents,0);
  const purchaseTotal=purchases.reduce((sum,row)=>sum+row.totalCents,0);
  const extras=charges.reduce((sum,row)=>sum+row.amountCents,0);
  const occupancy=roomCapacity?roomNights/roomCapacity*100:0;
  const hostelOccupancy=bedCapacity?current.bedNights/bedCapacity*100:0;
  const privateRevenue=currentBookings.filter(row=>row.accommodationId&&inventory.get(row.accommodationId)?.sharedRoom===false).reduce((sum,row)=>sum+Math.round((row.quotedTotalCents||0)*nights(row.checkIn,row.checkOut,startDay,endDay)/Math.max(1,nights(row.checkIn,row.checkOut,row.checkIn||startDay,row.checkOut||endDay))),0);
  const hostelRevenue=currentBookings.filter(row=>row.accommodationId&&inventory.get(row.accommodationId)?.sharedRoom===true).reduce((sum,row)=>sum+Math.round((row.quotedTotalCents||0)*nights(row.checkIn,row.checkOut,startDay,endDay)/Math.max(1,nights(row.checkIn,row.checkOut,row.checkIn||startDay,row.checkOut||endDay))),0);
  const adr=roomNights?Math.round(privateRevenue/roomNights):0;
  const revpar=roomCapacity?Math.round(privateRevenue/roomCapacity):0;
  const foodTicket=foodOrders.length?Math.round(foodRevenue/foodOrders.length):0;
  const operationalRevenue=lodgingRevenue+foodRevenue+extras;
  const simpleContribution=operationalRevenue-purchaseTotal;

  const soldStatuses=new Set(["CONFIRMED","CHECKED_IN","CHECKED_OUT"]);
  const soldLeads=leads.filter(row=>soldStatuses.has(row.status)).length;
  const conversion=leads.length?soldLeads/leads.length*100:0;
  const cancelRate=leads.length?leads.filter(row=>row.status==="CANCELLED").length/leads.length*100:0;

  const sourceMap=new Map<string,number>();
  for(const row of leads)sourceMap.set(row.source,(sourceMap.get(row.source)||0)+1);
  const sources=[...sourceMap.entries()].sort((a,b)=>b[1]-a[1]).slice(0,8);

  const methodMap=new Map<string,number>();
  for(const row of payments)methodMap.set(row.method,(methodMap.get(row.method)||0)+row.amountCents);
  const methods=[...methodMap.entries()].sort((a,b)=>b[1]-a[1]);

  const restaurantSourceMap=new Map<string,number>();
  for(const row of foodOrders)restaurantSourceMap.set(row.source,(restaurantSourceMap.get(row.source)||0)+row.totalCents);
  const restaurantSources=[...restaurantSourceMap.entries()].sort((a,b)=>b[1]-a[1]);

  const delta=(current:number,previous:number)=>{
    if(!previous)return current>0?100:0;
    return (current-previous)/previous*100;
  };

  return <main className="adminPage adminPremiumPage premiumFinance">
    <section className="adminPageHero">
      <div>
        <small>MORIAH / EXECUTIVE REPORTS</small>
        <h1>Financeiro & Relatórios</h1>
        <p>Uma leitura executiva dos últimos 30 dias: hospedagem, caixa, restaurante, compras, aquisição e eficiência operacional.</p>
      </div>
      <div className="adminPageHeroActions">
        <Link className="adminSecondaryAction" href="/admin">Command Center →</Link>
        <Link className="adminSecondaryAction" href="/admin/restaurante/bi">BI Restaurante →</Link>
      </div>
    </section>

    <section className="adminMetricStrip">
      <div><TrendingUp size={20}/><small>Receita operacional estimada</small><strong style={{fontSize:20}}>{money(operationalRevenue)}</strong></div>
      <div><WalletCards size={20}/><small>Recebido em caixa</small><strong style={{fontSize:20}}>{money(received)}</strong></div>
      <div><ShoppingBag size={20}/><small>Compras Food</small><strong style={{fontSize:20}}>{money(purchaseTotal)}</strong></div>
      <div><ChartNoAxesCombined size={20}/><small>Contribuição simples</small><strong style={{fontSize:20}}>{money(simpleContribution)}</strong></div>
    </section>

    <section className="adminTwoCol premiumInventoryComparison" style={{marginTop:20}} aria-label="Ocupação por tipo de hospedagem">
      {[{title:"Quartos privativos",Icon:BedDouble,occupied:roomNights,total:roomCapacity,rate:occupancy,revenue:privateRevenue},{title:"Hostel",Icon:BedSingle,occupied:current.bedNights,total:bedCapacity,rate:hostelOccupancy,revenue:hostelRevenue}].map(({title,Icon,occupied,total,rate,revenue})=><article className="adminSectionCard premiumInventoryCard" key={title}><small><Icon size={18}/> {title}</small><h2>{total?pct(rate):"—"}</h2><div className="premiumInventoryTrack" aria-hidden="true"><span style={{width:Math.min(100,rate)+"%"}}/></div><p>{occupied} de {total} diárias-unidade cadastradas</p><div className="adminStatusLine"><span>Receita estimada</span><b>{money(revenue)}</b></div>{rate>100&&<p role="alert">A ocupação registrada excede a capacidade atual. Confira as reservas.</p>}</article>)}
    </section>
    <p className="adminPageNote">Ocupação estimada pelos últimos 30 dias civis completos, com reservas internas e capacidade atualmente cadastrada. Não inclui bloqueios externos nem histórico de alterações de capacidade. Uma reserva em hostel conta uma diária por hóspede, não por quarto.</p>
    <section className="adminTwoCol" style={{marginTop:20}}>
      <article className="adminSectionCard isDark">
        <small>HOSPEDAGEM / 30 DIAS</small>
        <h2>{money(lodgingRevenue)}</h2>
        <div className="adminStatusLine"><span>Ocupação privativa (reservas)</span><b>{roomCapacity?pct(occupancy):"—"}</b></div>
        <div className="adminStatusLine"><span>Diárias de quartos</span><b>{roomNights}</b></div>
        <div className="adminStatusLine"><span>ADR privativo</span><b>{money(adr)}</b></div>
        <div className="adminStatusLine"><span>RevPAR privativo</span><b>{money(revpar)}</b></div>
        <div className="adminStatusLine"><span>Receita vs. 30d anteriores</span><b className={"adminChip "+(delta(lodgingRevenue,prevLodgingRevenue)>=0?"ok":"warn")}>{pct(delta(lodgingRevenue,prevLodgingRevenue))}</b></div>
        <div className="adminStatusLine"><span>Diárias privativas anteriores</span><b>{prevRoomNights}</b></div>
      </article>

      <article className="adminSectionCard">
        <small>RESTAURANTE / 30 DIAS</small>
        <h2>{money(foodRevenue)}</h2>
        <div className="adminStatusLine"><span>Pedidos</span><b>{foodOrders.length}</b></div>
        <div className="adminStatusLine"><span>Ticket médio</span><b>{money(foodTicket)}</b></div>
        <div className="adminStatusLine"><span>Receita vs. 30d anteriores</span><b className={"adminChip "+(delta(foodRevenue,prevFoodRevenue)>=0?"ok":"warn")}>{pct(delta(foodRevenue,prevFoodRevenue))}</b></div>
        <div className="adminStatusLine"><span>Compras registradas</span><b>{money(purchaseTotal)}</b></div>
        <div className="adminInlineActions" style={{marginTop:16}}>
          <Link className="highlight" href="/admin/restaurante/bi">Abrir CMV →</Link>
          <Link href="/admin/restaurante/compras">Compras →</Link>
        </div>
      </article>
    </section>

    <section className="adminTwoCol" style={{marginTop:20}}>
      <article className="adminSectionCard">
        <small>AQUISIÇÃO / FUNIL</small>
        <h2>{leads.length} leads</h2>
        <div className="adminStatusLine"><span>Conversão para venda</span><b>{pct(conversion)}</b></div>
        <div className="adminStatusLine"><span>Cancelamento</span><b>{pct(cancelRate)}</b></div>
        {sources.length===0?<div className="adminPageNote">Sem leads no período.</div>:sources.map(([source,count],index)=><div className="adminStatusLine" key={source}>
          <span>#{index+1} {source}</span><b>{count} • {Math.round(count*100/Math.max(1,leads.length))}%</b>
        </div>)}
      </article>

      <article className="adminSectionCard">
        <small>CAIXA / RECEBIMENTOS</small>
        <h2>{money(received)}</h2>
        <div className="adminStatusLine"><span>Vs. 30d anteriores</span><b className={"adminChip "+(delta(received,prevReceived)>=0?"ok":"warn")}>{pct(delta(received,prevReceived))}</b></div>
        {methods.length===0?<div className="adminPageNote">Sem pagamentos registrados.</div>:methods.map(([method,value])=><div className="adminStatusLine" key={method}>
          <span>{method}</span><b>{money(value)}</b>
        </div>)}
      </article>
    </section>

    <section className="adminTwoCol" style={{marginTop:20}}>
      <article className="adminSectionCard">
        <small>MORIAH FOOD / ORIGEM</small>
        <h2>Canais de venda</h2>
        {restaurantSources.length===0?<div className="adminPageNote">Sem vendas no período.</div>:restaurantSources.map(([source,value])=><div className="adminStatusLine" key={source}>
          <span>{source}</span><b>{money(value)}</b>
        </div>)}
      </article>
      <article className="adminSectionCard isDark">
        <small>OPERAÇÃO</small>
        <h2>Pendências</h2>
        <div className="adminStatusLine"><span>Governança em aberto</span><b className={"adminChip "+(housekeeping?"warn":"ok")}>{housekeeping}</b></div>
        <div className="adminStatusLine"><span>Adicionais hospedagem</span><b>{money(extras)}</b></div>
        <p>Este relatório é gerencial. Compras do restaurante entram como saída operacional simples; despesas gerais da pousada ainda não fazem parte de uma contabilidade completa.</p>
      </article>
    </section>
  </main>;
}
