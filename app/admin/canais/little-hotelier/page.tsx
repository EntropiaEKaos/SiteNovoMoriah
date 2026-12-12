import Link from "next/link";
import {requireAdmin} from "../../../../lib/admin-auth";
import {prisma} from "../../../../lib/prisma";
import Importer from "./importer";
export const dynamic="force-dynamic";
export default async function Page(){
 await requireAdmin();
 const enabled=process.env.MORIAH_PRIVATE_HOMOLOGATION==="1";
 const rooms=await prisma.accommodation.findMany({where:{active:true},select:{id:true,name:true,sharedRoom:true},orderBy:{name:"asc"}});
 return <main className="adminPage"><section className="adminPageHero"><div><small>MORIAH / IMPORTAÇÃO DE CANAIS</small><h1>Little Hotelier</h1><p>Importação por arquivo CSV • suítes e hostel • sem modificar os canais.</p></div><div className="adminPageHeroActions"><Link href="/admin/canais">Voltar aos canais</Link><Link href="/admin/canais/calendario">Mapa de reservas</Link></div></section>{!enabled&&<p>Disponível somente na homologação privada.</p>}<Importer rooms={rooms} enabled={enabled}/></main>;
}
