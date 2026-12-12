import Link from "next/link";
import {Suspense} from "react";
import {CalendarDays,ClipboardList,Users,UtensilsCrossed,BarChart3,ArrowRight,LogIn,LogOut,BedDouble,Sparkles,WalletCards} from "lucide-react";
import {prisma} from "../../lib/prisma";
import {requireAdmin} from "../../lib/admin-auth";

export const dynamic="force-dynamic";

function bounds(now:Date){
  const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(now);
  const part=(type:string)=>Number(parts.find(p=>p.type===type)?.value);
  const y=part("year"),m=part("month"),d=part("day");
  // PMS stores calendar dates at UTC midnight; use the property's local civil date.
  return {start:new Date(Date.UTC(y,m-1,d)),end:new Date(Date.UTC(y,m-1,d+1))};
}
async function TodayData({now}:{now:Date}){
  const {start,end}=bounds(now);
  const [arrivals,departures,inHouse,cleaning]=await Promise.all([
    prisma.bookingLead.findMany({where:{status:"CONFIRMED",checkIn:{gte:start,lt:end}},select:{id:true,name:true,accommodation:{select:{name:true}}},orderBy:{checkIn:"asc"}}),
    prisma.bookingLead.findMany({where:{status:"CHECKED_IN",checkOut:{gte:start,lt:end}},select:{id:true,name:true,accommodation:{select:{name:true}}},orderBy:{checkOut:"asc"}}),
    prisma.bookingLead.count({where:{status:"CHECKED_IN",checkedOutAt:null}}),
    prisma.housekeepingTask.count({where:{status:{not:"DONE"}}})
  ]);
  const groups=[{label:"Chegadas previstas",rows:arrivals,Icon:LogIn},{label:"Saídas previstas",rows:departures,Icon:LogOut}];
  return <>
    <section className="adminTodayGrid frontDeskStats" aria-label="Indicadores de hoje">
      {[{label:"Chegadas",value:arrivals.length,href:"/admin/reservas",Icon:LogIn,tone:"arrival",description:"Entradas previstas para hoje"},{label:"Saídas",value:departures.length,href:"/admin/pms",Icon:LogOut,tone:"departure",description:"Check-outs previstos para hoje"},{label:"Hospedagens ativas",value:inHouse,href:"/admin/pms",Icon:BedDouble,tone:"stay",description:"Reservas com check-in ativo"},{label:"Limpezas pendentes",value:cleaning,href:"/admin/pms",Icon:Sparkles,tone:"cleaning",description:"Tarefas aguardando conclusão"}].map(({label,value,href,Icon,tone,description})=><Link key={label} href={href} prefetch={false} className={"adminTodayCard premiumMetric "+tone}><div className="premiumMetricHead"><span className="premiumMetricIcon"><Icon size={20} strokeWidth={1.8}/></span><ArrowRight size={16}/></div><small>{label}</small><strong>{value}</strong><span>{description}</span></Link>)}
    </section>
    <section className="frontDeskLists">
      {groups.map(group=><article className="adminSectionCard frontDeskList" key={group.label}><div className="premiumListHeading"><group.Icon size={20}/><h2>{group.label}</h2><span>{group.rows.length}</span></div>{group.rows.length===0?<p className="adminPageNote">Nenhuma movimentação prevista.</p>:group.rows.slice(0,12).map(row=><Link key={row.id} href={"/admin/reservas/"+row.id} prefetch={false} className="frontDeskReservation"><span className="premiumGuestAvatar" aria-hidden="true">{row.name.trim().slice(0,1).toUpperCase()}</span><span className="premiumGuestName"><strong>{row.name}</strong><small>{row.accommodation?.name||"Acomodação não definida"}</small></span><ArrowRight size={16}/></Link>)}{group.rows.length>12&&<Link href="/admin/reservas">Ver todas ({group.rows.length})</Link>}</article>)}
    </section>
  </>;
}
export default async function Admin(){
  await requireAdmin();
  const now=new Date();
  return <main className="adminDashboard frontDeskHome">
    <section className="frontDeskHeading"><div><small>RECEPÇÃO • MORIAH PMS</small><h1>Central de operações</h1><p>{new Intl.DateTimeFormat("pt-BR",{dateStyle:"full",timeZone:"America/Sao_Paulo"}).format(now)}</p></div><Link className="adminPrimaryAction premiumHeroAction" href="/admin/canais/calendario"><CalendarDays size={18}/> Abrir calendário <ArrowRight size={16}/></Link></section>
    <nav className="frontDeskShortcuts" aria-label="Ações rápidas">
      {[{label:"Calendário",href:"/admin/canais/calendario",Icon:CalendarDays},{label:"Front Desk",href:"/admin/pms",Icon:ClipboardList},{label:"Hóspedes",href:"/admin/hospedes",Icon:Users},{label:"Restaurante",href:"/admin/restaurante/pedidos",Icon:UtensilsCrossed},{label:"Indicadores",href:"/admin/indicadores",Icon:BarChart3}].map(({label,href,Icon})=><Link key={href} href={href} prefetch={false}><Icon size={18}/>{label}</Link>)}
    </nav>
    <Suspense fallback={<div className="frontDeskSkeleton" role="status">Carregando movimentações de hoje…</div>}><TodayData now={now}/></Suspense>
    <section className="adminSectionCard frontDeskFooter"><h2>Gestão e receita</h2><p>Acompanhe resultados sem interromper a recepção.</p><div className="premiumManagementLinks">{[{label:"Indicadores",description:"Desempenho da operação",href:"/admin/indicadores",Icon:BarChart3},{label:"Financeiro",description:"Recebimentos e relatórios",href:"/admin/relatorios",Icon:WalletCards},{label:"Tarifas",description:"Preços por período",href:"/admin/preco-dinamico",Icon:CalendarDays}].map(({label,description,href,Icon})=><Link href={href} key={href} prefetch={false}><Icon size={22}/><span><b>{label}</b><small>{description}</small></span><ArrowRight size={16}/></Link>)}</div></section>
  </main>;
}
