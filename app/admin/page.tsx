import Link from "next/link";
import {Suspense} from "react";
import {CalendarDays,ClipboardList,Users,UtensilsCrossed,BarChart3,ArrowRight} from "lucide-react";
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
  const groups=[{label:"Chegadas previstas",rows:arrivals},{label:"Saídas previstas",rows:departures}];
  return <>
    <section className="adminTodayGrid frontDeskStats" aria-label="Indicadores de hoje">
      {[["Chegadas",arrivals.length,"/admin/reservas"],["Saídas",departures.length,"/admin/pms"],["Hospedagens ativas",inHouse,"/admin/pms"],["Limpezas pendentes",cleaning,"/admin/pms"]].map(([label,value,href])=><Link key={label} href={String(href)} prefetch={false} className="adminTodayCard"><small>{label}</small><strong>{value}</strong><span>Ver operação <ArrowRight size={13}/></span></Link>)}
    </section>
    <section className="frontDeskLists">
      {groups.map(group=><article className="adminSectionCard frontDeskList" key={group.label}><h2>{group.label}</h2>{group.rows.length===0?<p className="adminPageNote">Nenhuma movimentação prevista.</p>:group.rows.slice(0,12).map(row=><Link key={row.id} href={"/admin/reservas/"+row.id} prefetch={false} className="frontDeskReservation"><span><strong>{row.name}</strong><small>{row.accommodation?.name||"Acomodação não definida"}</small></span><ArrowRight size={16}/></Link>)}{group.rows.length>12&&<Link href="/admin/reservas">Ver todas ({group.rows.length})</Link>}</article>)}
    </section>
  </>;
}
export default async function Admin(){
  await requireAdmin();
  const now=new Date();
  return <main className="adminDashboard frontDeskHome">
    <section className="frontDeskHeading"><div><small>RECEPÇÃO • MORIAH PMS</small><h1>Hoje</h1><p>{new Intl.DateTimeFormat("pt-BR",{dateStyle:"full",timeZone:"America/Sao_Paulo"}).format(now)}</p></div><Link className="adminPrimaryAction" href="/admin/canais/calendario">Abrir calendário</Link></section>
    <nav className="frontDeskShortcuts" aria-label="Ações rápidas">
      {[{label:"Calendário",href:"/admin/canais/calendario",Icon:CalendarDays},{label:"Front Desk",href:"/admin/pms",Icon:ClipboardList},{label:"Hóspedes",href:"/admin/hospedes",Icon:Users},{label:"Restaurante",href:"/admin/restaurante/pedidos",Icon:UtensilsCrossed},{label:"Indicadores",href:"/admin/indicadores",Icon:BarChart3}].map(({label,href,Icon})=><Link key={href} href={href} prefetch={false}><Icon size={18}/>{label}</Link>)}
    </nav>
    <Suspense fallback={<div className="frontDeskSkeleton" role="status">Carregando movimentações de hoje…</div>}><TodayData now={now}/></Suspense>
    <section className="adminSectionCard frontDeskFooter"><h2>Gestão e receita</h2><p>Acesse os relatórios completos sem interromper o trabalho da recepção.</p><Link href="/admin/indicadores" prefetch={false}>Indicadores gerenciais →</Link> · <Link href="/admin/relatorios" prefetch={false}>Financeiro →</Link> · <Link href="/admin/preco-dinamico" prefetch={false}>Tarifas →</Link></section>
  </main>;
}
