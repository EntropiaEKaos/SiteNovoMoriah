import Link from "next/link";
import {requireAdmin} from "../../../../lib/admin-auth";
import {prisma} from "../../../../lib/prisma";
import {beds24Configured,beds24Rooms,beds24Bookings,Beds24Error} from "../../../../lib/beds24-read";
import {linkBeds24Room,importBeds24Booking} from "./actions";
export const dynamic="force-dynamic";
const root="/admin/canais/beds24";
export default async function Page({searchParams}:{searchParams:Promise<{consult?:string;from?:string;to?:string;message?:string}>}){
  await requireAdmin();
  const params=await searchParams,configured=beds24Configured(),privateMode=process.env.MORIAH_PRIVATE_HOMOLOGATION==="1";
  const today=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  const from=params.from||today,to=params.to||new Date(Date.parse(today+"T12:00:00Z")+45*86400000).toISOString().slice(0,10);
  const suites=await prisma.accommodation.findMany({where:{active:true,sharedRoom:false},select:{id:true,name:true},orderBy:{name:"asc"}});
  const links=await prisma.otaRoomLink.findMany({where:{provider:"BEDS24"}});
  let rooms:Awaited<ReturnType<typeof beds24Rooms>>=[],bookings:Awaited<ReturnType<typeof beds24Bookings>>=[],error="";
  const consulted=configured&&params.consult==="1"&&privateMode;
  if(consulted){try{rooms=await beds24Rooms();bookings=await beds24Bookings(from,to);}catch(e){error=e instanceof Beds24Error?e.message:"Falha de consulta.";}}
  const imported=bookings.length?await prisma.bookingLead.findMany({where:{id:{in:bookings.map(b=>"beds24-"+b.id)}},select:{id:true}}):[];
  return <main className="adminPage">
    <section className="adminPageHero"><div><small>MORIAH / CHANNEL MANAGER</small><h1>Beds24 API V2</h1><p>Conexão inicial somente leitura • suítes privadas • nenhuma tarifa ou disponibilidade enviada.</p></div><div className="adminPageHeroActions"><Link className="adminSecondaryAction" href="/admin/canais">Voltar aos canais</Link><Link className="adminSecondaryAction" href="/admin/canais/calendario">Mapa de reservas</Link></div></section>
    <section className="adminSectionCard"><h2>{configured?"Credencial configurada":"Aguardando credencial"}</h2><p>{!privateMode?"Disponível apenas na homologação privada.":configured?"Use Consultar para testar a API.":"Configure o token de leitura no arquivo privado da AWS. Não cole tokens neste painel nem no chat."}</p>{params.message&&<p role="status">{params.message}</p>}{error&&<p role="alert">{error}</p>}
    <form action={root} method="GET" className="adminFormGrid cols3"><input type="hidden" name="consult" value="1"/><label>Chegada a partir de<input type="date" name="from" defaultValue={from} required/></label><label>Chegada até<input type="date" name="to" defaultValue={to} required/></label><button disabled={!configured||!privateMode}>Consultar API</button></form></section>
    <section className="adminSectionCard"><h2>Vínculos de suítes</h2><p>Hostel excluído nesta fase. Escolha somente quartos privativos correspondentes.</p>{links.map(l=><p key={l.id}>{l.externalRoomName||l.externalRoomId} → {suites.find(s=>s.id===l.accommodationId)?.name||"Revisar"}</p>)}{rooms.map(r=><form key={r.propertyId+":"+r.roomId} action={linkBeds24Room} className="adminFormGrid cols3"><input type="hidden" name="external" value={r.roomId}/><label>{r.propertyName}<strong>{r.name} • #{r.roomId}</strong></label><label>Suíte Moriah<select name="accommodationId" required defaultValue={links.find(l=>l.externalRoomId===r.roomId)?.accommodationId||""}><option value="">Selecione</option>{suites.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label><button disabled={!privateMode}>Salvar vínculo</button></form>)}{consulted&&!rooms.length&&!error&&<p>Nenhum quarto retornado. Verifique propriedades e permissões no Beds24.</p>}</section>
    <section className="adminSectionCard"><h2>Prévia de reservas ({bookings.length})</h2><p>Importação individual para conferência, sem confirmar automaticamente, sem pagamentos fictícios. Canceladas, sem vínculo ou sobrepostas não são importadas. Não sincroniza cancelamentos ainda.</p>{bookings.map(b=>{const mapped=links.find(l=>l.externalRoomId===b.roomId),done=imported.some(x=>x.id==="beds24-"+b.id);return <form key={b.id} action={importBeds24Booking} className="adminFormGrid cols3"><input type="hidden" name="id" value={b.id}/><div><strong>{b.name||"Nome indisponível"} · #{b.id}</strong><p>{b.arrival} → {b.departure} · {b.status} · {b.channel||"Canal não informado"}</p></div><span>{suites.find(s=>s.id===mapped?.accommodationId)?.name||"Sem vínculo"}</span><button disabled={!privateMode||!mapped||done||!["confirmed","new"].includes(b.status)||!b.name||!b.guests}>{done?"Já importada":"Importar para conferência"}</button></form>})}{consulted&&!bookings.length&&!error&&<p>Nenhuma reserva retornada nesse período.</p>}</section>
  </main>;
}
