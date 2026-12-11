import "./admin-revamp.css";
import type {Metadata,Viewport} from "next";
import Link from "next/link";
import {Suspense} from "react";
import {getAdminSession} from "../../lib/admin-auth";
import {prisma} from "../../lib/prisma";
import AdminNavigation from "./components/admin-navigation";
import {logoutAdmin} from "./login/actions";
import AdminPresenceControl from "./components/admin-presence-control";
import AdminPwaRegister from "./components/admin-pwa-register";
import AdminNotificationCenter from "./components/admin-notification-center";
import AdminActionFeedback from "./components/admin-action-feedback";
import AdminMobileShell from "./components/admin-mobile-shell";

export const metadata:Metadata={
  title:{default:"Moriah Admin",template:"%s | Moriah Admin"},
  description:"Central administrativa da Pousada Moriah",
  manifest:"/admin/manifest.webmanifest",
  appleWebApp:{capable:true,title:"Moriah Admin",statusBarStyle:"black-translucent"},
  icons:{icon:"/icon.svg",apple:"/icon.svg"}
};
export const viewport:Viewport={themeColor:"#0b2631"};

async function Presence({userId}:{userId:string}){
  try{
    const user=await prisma.adminUser.findUnique({where:{id:userId},select:{onDuty:true,onDutySince:true}});
    return <AdminPresenceControl initialOnDuty={Boolean(user?.onDuty)} initialOnDutySince={user?.onDutySince?.toISOString()||null} schemaReady={true}/>;
  }catch(error){
    console.error("ADMIN_PRESENCE_SCHEMA_PENDING",error);
    return <AdminPresenceControl initialOnDuty={false} initialOnDutySince={null} schemaReady={false}/>;
  }
}
async function Notifications({userId}:{userId:string}){
  try{
    const rows=await prisma.notificationMessage.findMany({where:{channel:"IN_APP",status:{not:"CANCELLED"}},orderBy:{createdAt:"desc"},take:18,select:{id:true,title:true,body:true,actionUrl:true,createdAt:true}});
    const reads=rows.length?await prisma.adminNotificationRead.findMany({where:{adminUserId:userId,notificationId:{in:rows.map(r=>r.id)}},select:{notificationId:true}}):[];
    const readIds=new Set(reads.map(r=>r.notificationId));
    const items=rows.map(r=>({...r,read:readIds.has(r.id)}));
    return <AdminNotificationCenter items={items} unread={items.filter(r=>!r.read).length}/>;
  }catch(error){console.error("ADMIN_NOTIFICATION_LOAD",error);return <Link href="/admin/notificacoes">Notificações indisponíveis</Link>;}
}

export default async function AdminLayout({children}:{children:React.ReactNode}){
  const session=await getAdminSession();
  if(!session)return <div>{children}</div>;

  return <AdminMobileShell sidebar={<>
    <aside className="adminSidebar">
      <div className="adminBrand">
        <span className="adminBrandMark">M</span>
        <div><b>MORIAH</b><small>FRONT DESK</small></div>
      </div>

      <AdminNavigation superAdmin={session.role==="SUPERADMIN"}/>

      <div className="adminProfile">
        <div className="adminAvatar">{session.username.slice(0,1).toUpperCase()}</div>
        <div><strong>{session.username}</strong><small>{session.role}</small></div>
      </div>

      <div className="adminSideActions">
        <Link href="/">Ver site ↗</Link>
        <form action={logoutAdmin}><button>Sair</button></form>
      </div>
    </aside>
  </>}>
    <AdminPwaRegister/><AdminActionFeedback/>
    <div className="adminWorkspace">
      <header className="adminTopbar">
        <div className="adminTopbarStatus"><span className="adminLiveDot"/> Operação Moriah</div>
        <div className="adminTopbarTools">
          <Suspense fallback={<span className="adminToolPlaceholder" aria-label="Carregando notificações"/>}><Notifications userId={session.userId}/></Suspense>
          <Suspense fallback={<span className="adminToolPlaceholder" aria-label="Carregando turno"/>}><Presence userId={session.userId}/></Suspense>
        </div>
        <div className="adminTopbarMeta"><Link href="/admin/canais/calendario">Calendário</Link><Link href="/admin/canais/booking-import">Booking · Reservas</Link><small>PMS • FOOD • CANAIS</small></div>
      </header>
      {children}
    </div>
  </AdminMobileShell>;
}
