"use client";

import Link from "next/link";
import {useState} from "react";
import {usePathname} from "next/navigation";
import {
  BarChart3,
  BedDouble,
  Bell,
  Bike,
  BookOpen,
  Briefcase,
  CalendarDays,
  ChefHat,
  Clock3,
  Gauge,
  Gift,
  Image,
  Images,
  Languages,
  PackageCheck,
  Factory,
  LayoutDashboard,
  Megaphone,
  Plug,
  ReceiptText,
  Settings,
  Sparkles,
  Tags,
  Users,
  UtensilsCrossed,
  WalletCards
} from "lucide-react";

const sections=[
  {
    label:"OPERAÇÃO",
    items:[
      ["Hoje","/admin",LayoutDashboard],
      ["Calendário","/admin/canais/calendario",CalendarDays],
      ["Reservas","/admin/reservas",CalendarDays],
      ["Hóspedes","/admin/hospedes",Users],
      ["Cargos de colaboradores","/admin/colaboradores/cargos",Briefcase],
      ["Recepção / Front Desk","/admin/pms",BedDouble],
      ["Locações","/admin/locacoes",Bike],
      ["Hospedagens","/admin/hospedagens",BedDouble],
      ["Canais","/admin/canais",Plug]
    ]
  },
  {
    label:"RECEITA",
    items:[
      ["Tarifas","/admin/tarifas",WalletCards],
      ["Preço dinâmico","/admin/preco-dinamico",Gauge],
      ["Promoções","/admin/promocoes",Megaphone],
      ["Financeiro e relatórios","/admin/relatorios",BarChart3],
      ["Indicadores gerenciais","/admin/indicadores",BarChart3],
      ["Roleta da sorte","/admin/roleta",Gift]
    ]
  },
  {
    label:"MORIAH FOOD",
    items:[
      ["Restaurante","/admin/restaurante",UtensilsCrossed],
      ["Site do Restaurante","/admin/restaurante/site",LayoutDashboard],
      ["Cardápio Studio","/admin/restaurante/cardapio",BookOpen],
      ["Kitchen 4.0 / KDS","/admin/restaurante/pedidos",ChefHat],
      ["Expedição","/admin/restaurante/cozinha/expedicao",PackageCheck],
      ["Produção","/admin/restaurante/cozinha/producao",Factory],
      ["Histórico / Recibos","/admin/restaurante/pedidos/historico",ReceiptText],
      ["Adicionais","/admin/restaurante/adicionais",Tags],
      ["Insumos / CMV","/admin/restaurante/insumos",ReceiptText],
      ["Inteligência","/admin/restaurante/inteligencia",BarChart3]
    ]
  },
  {
    label:"CONTEÚDO",
    items:[
      ["Site Studio / Home","/admin/site",LayoutDashboard],
      ["Páginas do site","/admin/site/paginas",BookOpen],
      ["Idiomas PT / EN / ES","/admin/site/idiomas",Languages],
      ["Moriah Corporativo","/admin/site/corporativo",Briefcase],
      ["Galeria","/admin/galeria",Images],
      ["Mídia","/admin/midia",Image],
      ["Blog","/admin/blog",BookOpen],
      ["Eventos","/admin/eventos",CalendarDays]
    ]
  },
  {
    label:"SISTEMA",
    items:[
      ["Integrações","/admin/integracoes",Plug],
      ["Configurações","/admin/configuracoes",Settings],
      ["Notificações","/admin/notificacoes",Bell],
      ["Saúde do sistema","/admin/sistema/saude",Gauge],
      ["Implantação","/admin/sistema/implantacao",Sparkles]
    ]
  }
] as const;

function active(pathname:string,href:string){
  if(href==="/admin") return pathname==="/admin";
  return pathname===href || pathname.startsWith(href+"/");
}

export default function AdminNavigation({superAdmin}:{superAdmin:boolean}){
  const pathname=usePathname();
  const hrefs:string[]=sections.flatMap(section=>section.items.map(([,href])=>href));
  if(superAdmin)hrefs.push("/admin/usuarios","/admin/presenca");
  const activeHref=hrefs.filter(href=>active(pathname,href)).sort((a,b)=>b.length-a.length)[0];
  const [expanded,setExpanded]=useState<Record<string,boolean>>({});
  return <nav className="adminNav" aria-label="Navegação administrativa">
    {sections.map(section=>{const open=expanded[section.label]??(section.label==="OPERAÇÃO"||section.items.some(([,href])=>href===activeHref));return <div className="adminNavSection" key={section.label}>
      <button type="button" className="adminNavLabel adminNavSectionToggle" aria-expanded={open} onClick={()=>setExpanded(prev=>({...prev,[section.label]:!open}))}>{section.label}<span aria-hidden="true">{open?"−":"+"}</span></button>
      <div className="adminNavItems" hidden={!open}>
        {section.items.map(([label,href,Icon])=><Link
          key={href}
          href={href}
          prefetch={false}
          className={"adminNavLink"+(href===activeHref?" isActive":"")}
          aria-current={href===activeHref?"page":undefined}
        >
          <Icon size={15} strokeWidth={1.8}/>
          <span>{label}</span>
          <b>↗</b>
        </Link>)}
      </div>
    </div>})}
    {superAdmin&&<div className="adminNavSection adminNavSuperSection">
      <div className="adminNavLabel">ACESSO</div>
      <Link href="/admin/usuarios" className={"adminNavLink adminSuper"+(activeHref==="/admin/usuarios"?" isActive":"")} aria-current={activeHref==="/admin/usuarios"?"page":undefined} prefetch={false}>
        <Users size={15} strokeWidth={1.8}/>
        <span>Super Admin</span>
        <Sparkles size={13}/>
      </Link>
      <Link href="/admin/presenca" className={"adminNavLink adminSuper"+(activeHref==="/admin/presenca"?" isActive":"")} aria-current={activeHref==="/admin/presenca"?"page":undefined} prefetch={false}>
        <Clock3 size={15} strokeWidth={1.8}/>
        <span>Presença / turnos</span>
        <Sparkles size={13}/>
      </Link>
    </div>}
  </nav>;
}
