import Link from "next/link";
import {LogIn,LogOut,BedDouble,WalletCards,Sparkles,CalendarDays,Users} from "lucide-react";
import {prisma} from "../../../lib/prisma";
import {requireAdmin} from "../../../lib/admin-auth";
import {
  pmsBookingAction,
  registerPayment,
  updateHousekeeping,
  settleRestaurantFolio
} from "../actions";
import CheckInForm from "./check-in-form";

export const dynamic="force-dynamic";

const money=(value:number)=>(value/100).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});

export default async function PMS(){
  await requireAdmin();

  const now=new Date();
  const local=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(now);
  const civil=(type:string)=>Number(local.find(part=>part.type===type)?.value);
  const todayStart=new Date(Date.UTC(civil("year"),civil("month")-1,civil("day")));
  const tomorrow=new Date(todayStart.getTime()+86400000);
  const horizon=new Date(todayStart.getTime()+14*86400000);

  const [bookings,tasks,arrivalsToday,departuresToday]=await Promise.all([
    prisma.bookingLead.findMany({
      where:{
        OR:[
          {checkIn:{gte:todayStart,lt:horizon}},
          {status:{in:["CHECKED_IN","CONFIRMED"]}}
        ]
      },
      include:{
        accommodation:true,
        guest:true,
        payments:true,
        charges:true,
        restaurantRoomCharges:{where:{status:{in:["OPEN","SETTLING"]}}}
      },
      orderBy:{checkIn:"asc"},
      take:120
    }),
    prisma.housekeepingTask.findMany({
      where:{status:{not:"DONE"}},
      include:{accommodation:true},
      orderBy:{scheduledFor:"asc"},
      take:80
    }),
    prisma.bookingLead.count({
      where:{status:"CONFIRMED",checkIn:{gte:todayStart,lt:tomorrow}}
    }),
    prisma.bookingLead.count({
      where:{status:"CHECKED_IN",checkOut:{gte:todayStart,lt:tomorrow}}
    })
  ]);

  const inHouse=bookings.filter(booking=>booking.status==="CHECKED_IN").length;
  const bookingOperationalBalance=(booking:typeof bookings[number])=>{
    const paid=booking.payments
      .filter(payment=>payment.status==="PAID"&&payment.reference!=="RESTAURANT_FOLIO")
      .reduce((value,payment)=>value+payment.amountCents,0);
    const charges=booking.charges.reduce((value,charge)=>value+charge.amountCents,0);
    const restaurant=booking.restaurantRoomCharges.reduce((value,charge)=>value+charge.amountCents,0);
    return Math.max(0,(booking.quotedTotalCents||0)+charges-paid)+restaurant;
  };
  const overdueDepartures=bookings.filter(booking=>
    booking.status==="CHECKED_IN"&&booking.checkOut&&booking.checkOut<todayStart
  );
  const arrivalsWaiting=bookings.filter(booking=>
    booking.status==="CONFIRMED"&&booking.checkIn&&booking.checkIn>=todayStart&&booking.checkIn<tomorrow
  );
  const balancesWaiting=bookings.filter(booking=>
    ["CONFIRMED","CHECKED_IN"].includes(booking.status)&&bookingOperationalBalance(booking)>0
  ).sort((a,b)=>bookingOperationalBalance(b)-bookingOperationalBalance(a));
  const actionCount=overdueDepartures.length+arrivalsWaiting.length+balancesWaiting.length+tasks.length;

  const openBalance=bookings.reduce((sum,booking)=>{
    const paid=booking.payments
      .filter(payment=>payment.status==="PAID"&&payment.reference!=="RESTAURANT_FOLIO")
      .reduce((value,payment)=>value+payment.amountCents,0);
    const charges=booking.charges.reduce((value,charge)=>value+charge.amountCents,0);
    const restaurant=booking.restaurantRoomCharges.reduce((value,charge)=>value+charge.amountCents,0);
    return sum+Math.max(0,(booking.quotedTotalCents||0)+charges-paid)+restaurant;
  },0);

  return <main className="adminPage adminPremiumPage premiumReception">
    <section className="adminPageHero">
      <div>
        <small>MORIAH PMS / FRONT DESK</small>
        <h1>Recepção</h1>
        <p>Check-in, check-out, pagamentos, consumo do restaurante e governança conectados à ficha do hóspede e ao mapa de inventário.</p>
      </div>
      <div className="adminPageHeroActions">
        <Link className="adminSecondaryAction" href="/admin/canais/calendario"><CalendarDays size={17}/> Mapa de reservas</Link>
        <Link className="adminSecondaryAction" href="/admin/hospedes"><Users size={17}/> Hóspedes</Link>
      </div>
    </section>

    <section className="adminMetricStrip">
      <div><BedDouble size={20}/><small>Hospedagens na casa</small><strong>{inHouse}</strong></div>
      <div><LogIn size={20}/><small>Entradas hoje</small><strong>{arrivalsToday}</strong></div>
      <div><LogOut size={20}/><small>Saídas hoje</small><strong>{departuresToday}</strong></div>
      <div><WalletCards size={20}/><small>Saldo das reservas listadas</small><strong style={{fontSize:20}}>{money(openBalance)}</strong></div>
    </section>

    <section className="frontDeskActionCenter">
      <div className="frontDeskActionHead">
        <div><small>PRIORIDADES / HOJE</small><h2>{actionCount?"Atenção operacional":"Operação em dia"}</h2></div>
        <span className={"adminChip "+(actionCount?"warn":"ok")}>{actionCount} item(ns)</span>
      </div>
      <div className="frontDeskActionGrid">
        <article>
          <LogIn size={19}/><small>CHECK-INS</small><strong>{arrivalsWaiting.length}</strong>
          <p>Reservas confirmadas com entrada prevista para hoje.</p>
          <div>{arrivalsWaiting.slice(0,4).map(row=><Link key={row.id} href={"/admin/reservas/"+row.id}>{row.name} →</Link>)}</div>
        </article>
        <article className={overdueDepartures.length?"isUrgent":""}>
          <LogOut size={19}/><small>CHECK-OUT ATRASADO</small><strong>{overdueDepartures.length}</strong>
          <p>Hóspedes ainda na casa após a data prevista de saída.</p>
          <div>{overdueDepartures.slice(0,4).map(row=><Link key={row.id} href={"/admin/reservas/"+row.id}>{row.name} →</Link>)}</div>
        </article>
        <article>
          <WalletCards size={19}/><small>SALDOS EM ABERTO</small><strong>{balancesWaiting.length}</strong>
          <p>Contas de hospedagem/restaurante que ainda exigem fechamento.</p>
          <div>{balancesWaiting.slice(0,4).map(row=><Link key={row.id} href={"/admin/reservas/"+row.id}>{row.name} • {money(bookingOperationalBalance(row))}</Link>)}</div>
        </article>
        <article>
          <Sparkles size={19}/><small>GOVERNANÇA</small><strong>{tasks.length}</strong>
          <p>Tarefas de limpeza ou turnover ainda não concluídas.</p>
          <div>{tasks.slice(0,4).map(row=><span key={row.id}>{row.accommodation.name} • {row.status}</span>)}</div>
        </article>
      </div>
    </section>

    <section className="adminTwoCol">
      <div className="adminStack">
        {bookings.length===0?<div className="adminEmptyState">
          <strong>Nenhuma movimentação nas próximas duas semanas.</strong>
          <p>Reservas confirmadas e hóspedes na casa aparecerão aqui.</p>
        </div>:bookings.map(booking=>{
          const paid=booking.payments
            .filter(payment=>payment.status==="PAID"&&payment.reference!=="RESTAURANT_FOLIO")
            .reduce((sum,payment)=>sum+payment.amountCents,0);
          const extras=booking.charges.reduce((sum,charge)=>sum+charge.amountCents,0);
          const lodgingTotal=booking.quotedTotalCents||0;
          const total=lodgingTotal+extras;
          const balance=Math.max(0,total-paid);
          const restaurantBalance=booking.restaurantRoomCharges.reduce((sum,charge)=>sum+charge.amountCents,0);
          const openRestaurant=restaurantBalance>0;
          const operationalBalance=balance+restaurantBalance;

          return <article className="adminListCard" key={booking.id}>
            <div className="adminListCardHead">
              <div>
                <small>{({CONFIRMED:"Confirmada",CHECKED_IN:"Hospedado",CHECKED_OUT:"Finalizada",NEW:"Nova",CANCELLED:"Cancelada",NO_SHOW:"Não compareceu"} as Record<string,string>)[booking.status]||booking.status} • {booking.source}</small>
                <h3>{booking.name}</h3>
                <p>{booking.accommodation?.name||"Hospedagem"} • {booking.guests} hóspede(s)</p>
              </div>
              <span className={"adminChip "+(booking.status==="CHECKED_IN"?"ok":booking.status==="CONFIRMED"?"warn":"")}>
                {booking.status==="CHECKED_IN"?"Na casa":booking.status==="CONFIRMED"?"Aguardando":({CHECKED_OUT:"Finalizada",NEW:"Nova",CANCELLED:"Cancelada",NO_SHOW:"Não compareceu"} as Record<string,string>)[booking.status]||booking.status}
              </span>
            </div>

            <div className="adminMetaRow">
              {booking.checkIn&&<span className="adminChip">Entrada {booking.checkIn.toLocaleDateString("pt-BR",{timeZone:"UTC"})}</span>}
              {booking.checkOut&&<span className="adminChip">Saída {booking.checkOut.toLocaleDateString("pt-BR",{timeZone:"UTC"})}</span>}
              {booking.guest&&<span className="adminChip ok">CRM vinculado</span>}
              {openRestaurant&&<span className="adminChip warn">Consumo em aberto</span>}
            </div>

            <div className="adminTwoCol" style={{marginTop:16}}>
              <div className="adminSectionCard" style={{padding:16}}>
                <div className="adminStatusLine"><span>Hospedagem</span><b>{money(lodgingTotal)}</b></div>
                <div className="adminStatusLine"><span>Adicionais</span><b>{money(extras)}</b></div>
                <div className="adminStatusLine"><span>Total da conta</span><b>{money(total)}</b></div>
                <div className="adminStatusLine"><span>Pago</span><b>{money(paid)}</b></div>
                <div className="adminStatusLine"><span>Saldo hospedagem</span><b>{money(balance)}</b></div>
                <div className="adminStatusLine"><span>Restaurante aberto</span><b>{money(restaurantBalance)}</b></div>
                <div className="adminStatusLine"><span>Saldo operacional</span><b>{money(operationalBalance)}</b></div>
              </div>

              <div>
                <div className="adminInlineActions">
                  <Link className="highlight" href={"/admin/reservas/"+booking.id}>Abrir reserva →</Link>
                  {booking.guest&&<Link href={"/admin/hospedes/"+booking.guest.id}>Ficha do hóspede</Link>}
                  <Link href={"/admin/reservas/"+booking.id+"/recibo"} target="_blank">Recibo hospedagem ↗</Link>{booking.checkedInAt&&<Link href={"/admin/reservas/"+booking.id+"/checkin-recibo"} target="_blank">Recibo check-in ↗</Link>}

                  {booking.status==="CHECKED_IN"&&<form action={pmsBookingAction} data-feedback-success="Status da hospedagem atualizado com sucesso.">
                    <input type="hidden" name="id" value={booking.id}/>
                    <input type="hidden" name="action" value="CHECK_OUT"/>
                    <button className="highlight">Fazer check-out</button>
                  </form>}
                  {booking.status==="CONFIRMED"&&<form action={pmsBookingAction} data-feedback-success="Status da hospedagem atualizado com sucesso.">
                    <input type="hidden" name="id" value={booking.id}/>
                    <input type="hidden" name="action" value="NO_SHOW"/>
                    <button>No-show</button>
                  </form>}
                  {booking.status==="CHECKED_IN"&&booking.restaurantAccessToken&&<a
                    href={"/restaurante?booking="+booking.restaurantAccessToken}
                    target="_blank"
                    rel="noreferrer"
                  >Restaurante ↗</a>}
                </div>

                {booking.status==="CONFIRMED"?<CheckInForm
                  bookingId={booking.id}
                  lodgingTotalCents={lodgingTotal}
                  alreadyPaidCents={paid}
                />:<form action={registerPayment} className="adminFormGrid" style={{marginTop:12}} data-feedback-success="Pagamento registrado com sucesso.">
                  <input type="hidden" name="bookingId" value={booking.id}/>
                  <label>Receber valor
                    <input name="amount" inputMode="decimal" required placeholder="R$"/>
                  </label>
                  <label>Forma
                    <select name="method" defaultValue="PIX">
                      <option value="PIX">PIX</option>
                      <option value="CARD">Cartão</option>
                      <option value="CASH">Dinheiro</option>
                      <option value="TRANSFER">Transferência</option>
                      <option value="EXTERNAL">Pagamento externo</option>
                    </select>
                  </label>
                  <button className="span2">Registrar pagamento</button>
                </form>}

                {booking.status==="CHECKED_IN"&&<form action={settleRestaurantFolio} style={{marginTop:10}} data-feedback-success="Consumo do restaurante liquidado com sucesso.">
                  <input type="hidden" name="bookingId" value={booking.id}/>
                  <input type="hidden" name="method" value="ROOM_SETTLEMENT"/>
                  <button>Fechar consumo restaurante</button>
                </form>}
              </div>
            </div>
          </article>;
        })}
      </div>

      <aside className="adminSectionCard isDark">
        <small>GOVERNANÇA / HOUSEKEEPING</small>
        <h2>Limpeza pendente</h2>
        <p>{tasks.length} tarefa(s) aguardando conclusão.</p>
        {tasks.length===0?<div className="adminPageNote">Tudo em ordem.</div>:<div className="adminStack">
          {tasks.map(task=><div key={task.id} className="adminStatusLine" style={{display:"block"}}>
            <div style={{display:"flex",justifyContent:"space-between",gap:12}}>
              <span>
                <b>{task.accommodation.name}</b><br/>
                <small>{task.type==="BED_TURNOVER"?"Troca / limpeza de cama":task.type} • {task.scheduledFor.toLocaleString("pt-BR")}</small>
                {task.notes&&<><br/><small>{task.notes}</small></>}
              </span>
              <span className="adminChip warn">{task.status}</span>
            </div>
            <form action={updateHousekeeping} style={{display:"flex",gap:7,marginTop:10}} data-feedback-success="Tarefa de governança atualizada.">
              <input type="hidden" name="id" value={task.id}/>
              <select name="status" defaultValue={task.status}>
                <option value="PENDING">Pendente</option>
                <option value="IN_PROGRESS">Em andamento</option>
                <option value="DONE">Concluída</option>
              </select>
              <button>Salvar</button>
            </form>
          </div>)}
        </div>}
      </aside>
    </section>
  </main>;
}
