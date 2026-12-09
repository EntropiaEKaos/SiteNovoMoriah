"use client";

import {useEffect,useRef,useState} from "react";
import Link from "next/link";
import {usePathname} from "next/navigation";
import {Menu,X,CalendarDays,LayoutDashboard,ClipboardList,BedDouble} from "lucide-react";

const tabs=[{label:"Hoje",href:"/admin",Icon:LayoutDashboard},{label:"Calendário",href:"/admin/canais/calendario",Icon:CalendarDays},{label:"Reservas",href:"/admin/reservas",Icon:ClipboardList},{label:"Recepção",href:"/admin/pms",Icon:BedDouble}];

export default function AdminMobileShell({
  sidebar,children
}:{sidebar:React.ReactNode;children:React.ReactNode}){
  const [open,setOpen]=useState(false);
  const pathname=usePathname();
  const menuButton=useRef<HTMLButtonElement>(null);
  const sidebarRef=useRef<HTMLDivElement>(null);

  useEffect(()=>{setOpen(false);},[pathname]);
  useEffect(()=>{
    if(!open)return;
    sidebarRef.current?.querySelector<HTMLElement>("a,button")?.focus();
    const onKey=(event:KeyboardEvent)=>{if(event.key==="Escape"){setOpen(false);menuButton.current?.focus();}};
    document.addEventListener("keydown",onKey);
    return ()=>document.removeEventListener("keydown",onKey);
  },[open]);

  return <div className={"adminApp adminRevamp"+(open?" adminMenuOpen":"")}>
    <button
      type="button"
      className="adminMobileMenuButton"
      aria-label={open?"Fechar menu administrativo":"Abrir menu administrativo"}
      aria-expanded={open}
      aria-controls="adminRevampSidebar"
      onClick={()=>setOpen(value=>!value)}
    >{open?<X size={21}/>:<Menu size={21}/>}<span>Menu</span></button>
    {open&&<button type="button" className="adminMobileBackdrop" aria-label="Fechar menu" onClick={()=>setOpen(false)}/>}
    <div ref={sidebarRef} id="adminRevampSidebar" className="adminRevampSidebarSlot">{sidebar}</div>
    {children}
    <nav className="adminMobileDock" aria-label="Navegação rápida mobile">
      {tabs.map(({label,href,Icon})=>{const active=!open&&(href==="/admin"?pathname===href:pathname===href||pathname.startsWith(href+"/"));return <Link key={href} href={href} prefetch={false} aria-current={active?"page":undefined} onClick={()=>setOpen(false)}><Icon size={21} strokeWidth={1.8}/><span>{label}</span></Link>})}
      <button ref={menuButton} type="button" aria-expanded={open} aria-controls="adminRevampSidebar" onClick={()=>setOpen(value=>!value)}>{open?<X size={21}/>:<Menu size={21}/>}<span>Mais</span></button>
    </nav>
  </div>;
}
