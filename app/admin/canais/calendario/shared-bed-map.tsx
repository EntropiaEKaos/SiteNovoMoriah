"use client";
import Link from "next/link";
import {useEffect,useMemo,useState} from "react";
import {BedSingle,Users,CalendarDays,ArrowUpRight,TriangleAlert} from "lucide-react";
import styles from "./shared-bed-map.module.css";

type Room={id:string;name:string;roomNumber:string|null;bedCount:number;sharedRoom:boolean};
type Event={id:string;entityId:string;roomId:string;kind:string;start:string;end:string;guest:string|null;title:string;bedNumber?:number|null;bedLevel?:string|null;guests?:number|null;bedAssignments?:{bedNumber:number;bedLevel:string}[]};
const datePart=(value:string)=>value.slice(0,10);
const level=(value:string|null|undefined)=>value==="BAIXA"?"Baixa":value==="MEDIA"?"Média":value==="ALTA"?"Alta":"Não informada";
const isoToday=()=>new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const changeDay=(day:string,offset:number)=>{const date=new Date(day+"T12:00:00Z");date.setUTCDate(date.getUTCDate()+offset);return date.toISOString().slice(0,10)};

export default function SharedBedMap({rooms,events,from,to}:{rooms:Room[];events:Event[];from:string;to:string}){
  const shared=useMemo(()=>rooms.filter(room=>room.sharedRoom&&room.bedCount>0),[rooms]);
  const [selectedDay,setSelectedDay]=useState(()=>{const today=isoToday();return today>=from&&today<to?today:from});
  useEffect(()=>{setSelectedDay(day=>day>=from&&day<to?day:from)},[from,to]);
  const day=selectedDay>=from&&selectedDay<to?selectedDay:from;
  const change=(value:string)=>{if(value>=from&&value<to)setSelectedDay(value)};
  const [selectedRoom,setSelectedRoom]=useState("");
  const [selectedBed,setSelectedBed]=useState(1);
  const [selectedLevel,setSelectedLevel]=useState("BAIXA");
  const room=shared.find(item=>item.id===selectedRoom)||shared[0];
  const entries=events.filter(event=>room&&event.roomId===room.id&&datePart(event.start)<=day&&datePart(event.end)>day);
  const bookings=entries.filter(event=>event.kind==="BOOKING");
  const blocks=entries.filter(event=>event.kind!=="BOOKING");
  const bunkCount=room?Math.ceil(room.bedCount/3):0;
  const validKeys=new Set(Array.from({length:room?.bedCount||0},(_,i)=>(Math.floor(i/3)+1)+":"+["BAIXA","MEDIA","ALTA"][i%3]));
  const keys=(event:Event)=>{
    const result=new Set((event.bedAssignments||[]).map(b=>b.bedNumber+":"+b.bedLevel));
    if(event.bedNumber&&event.bedLevel)result.add(event.bedNumber+":"+event.bedLevel);
    return [...result];
  };
  const legacy=bookings.filter(event=>keys(event).some(key=>!validKeys.has(key)));
  const unassigned=bookings.filter(event=>keys(event).filter(key=>validKeys.has(key)).length<Math.max(1,event.guests||1));
  const assignments=bookings.flatMap(event=>keys(event).filter(key=>validKeys.has(key)));
  const occupiedKeys=new Set(assignments);
  const duplicates=assignments.length>occupiedKeys.size;
  const occupiedCount=occupiedKeys.size;
  const chosen=Math.min(Math.max(1,selectedBed),bunkCount);
  const assigned=bookings.filter(event=>keys(event).includes(chosen+":"+selectedLevel));
  const uncertain=unassigned.length>0||blocks.length>0||legacy.length>0||duplicates||bookings.reduce((n,e)=>n+Math.max(1,e.guests||1),0)>=(room?.bedCount||0);
  if(!room)return null;
  return <section className={styles.panel} aria-label="Mapa de camas dos quartos compartilhados" id="mapa-de-camas">
    <header className={styles.header}>
      <div><span className={styles.eyebrow}><BedSingle size={16}/> MORIAH • MAPA DE LEITOS</span><h2>Mapa do hostel</h2><p>Consulte os leitos por triliche e altura, com as reservas vinculadas à data selecionada.</p></div>
      <Link href="/admin/reservas" className={styles.action}>Ver reservas ↗</Link>
    </header>
    <div className={styles.controls}>
      <label>Quarto<select value={room.id} onChange={event=>{setSelectedRoom(event.target.value);setSelectedBed(1);setSelectedLevel("BAIXA")}}>{shared.map(item=><option key={item.id} value={item.id}>{item.roomNumber?item.roomNumber+" · ":""}{item.name}</option>)}</select></label>
      <div className={styles.dateControl}><button type="button" aria-label="Dia anterior" disabled={day<=from} onClick={()=>change(changeDay(day,-1))}>‹</button><label>Data<input type="date" value={day} min={from} max={changeDay(to,-1)} onChange={event=>change(event.target.value)}/></label><button type="button" aria-label="Próximo dia" disabled={changeDay(day,1)>=to} onClick={()=>change(changeDay(day,1))}>›</button></div>
      <button type="button" className={styles.today} disabled={isoToday()<from||isoToday()>=to} onClick={()=>change(isoToday())}>Hoje</button>
    </div>
    <p>Mapa limitado ao período carregado no calendário. Para outras datas, altere o período acima.</p>
    <div className={styles.stats}>
      <div><BedSingle size={18}/><strong>{room.bedCount}</strong><span>Camas cadastradas</span></div>
      <div><Users size={18}/><strong>{occupiedCount}</strong><span>Com reserva atribuída</span></div>
      <div><CalendarDays size={18}/><strong>{Math.max(0,room.bedCount-occupiedCount)}</strong><span>Sem atribuição</span></div>
    </div>
    <div className={styles.legend} aria-label="Legenda"><span><i className={styles.free}/> Sem atribuição</span><span><i className={styles.busy}/> Ocupada</span><span><i className={styles.chosen}/> Selecionada</span>{uncertain&&<span><i className={styles.warning}/> Conferir</span>}</div>
    {uncertain&&<div className={styles.alert} role="status"><strong><TriangleAlert size={15}/> Conferência necessária.</strong> {unassigned.length>0?`${unassigned.length} reserva(s) têm leitos pendentes. `:""}{legacy.length>0?`${legacy.length} reserva(s) usam numeração antiga e exigem conferência. `:""}{blocks.length>0?"Há bloqueios ou holds no quarto. ":""}{duplicates?"Existem leitos atribuídos a mais de uma reserva. ":""}A ausência de atribuição não garante disponibilidade real.</div>}
    <div className={styles.layout}>
      <div className={styles.cabin}>
        <div className={styles.cabinTop}><span>QUARTO {room.roomNumber||room.name}</span><span>{room.bedCount} LEITOS</span></div>
        <div className={styles.seatGrid}>
          {Array.from({length:Math.min(bunkCount,100)},(_,index)=>{const number=index+1;return <div key={number} className={styles.bunk}><strong className={styles.bunkTitle}>Triliche {String(number).padStart(2,"0")}</strong>{(["ALTA","MEDIA","BAIXA"] as const).filter(height=>validKeys.has(number+":"+height)).map(height=>{const occupied=occupiedKeys.has(number+":"+height);const active=chosen===number&&selectedLevel===height;return <button key={height} type="button" aria-pressed={active} aria-label={`Triliche ${number} ${level(height)}: ${occupied?"ocupado":uncertain?"conferir":"sem atribuição"}`} onClick={()=>{setSelectedBed(number);setSelectedLevel(height)}} className={[styles.seat,occupied?styles.seatBusy:uncertain?styles.seatUncertain:styles.seatFree,active?styles.seatActive:""].join(" ")}><BedSingle size={19} strokeWidth={1.7}/><strong>{level(height)}</strong><small>{occupied?"Ocupado":uncertain?"Conferir":"Sem atrib."}</small></button>})}</div>})}
        </div>
        {bunkCount>100&&<p>Exibindo os primeiros 100 triliches.</p>}
        <div className={styles.cabinFoot}>Clique em uma altura do triliche para consultar a reserva.</div>
      </div>
      <aside className={styles.detail} aria-live="polite">
        <span className={styles.eyebrow}>LEITO SELECIONADO</span>
        <div className={styles.detailNumber}>{String(chosen).padStart(2,"0")}</div>
        <h3>Triliche {chosen} · {level(selectedLevel)}</h3>
        <span className={assigned.length?styles.statusBusy:styles.statusFree}>{assigned.length?"Ocupada":uncertain?"Conferir disponibilidade":"Sem reserva atribuída"}</span>
        {assigned.length?assigned.map(event=><div className={styles.booking} key={event.id}><span>{(event.guests||1)>1?"Titular do grupo":"Hóspede"}</span><strong>{event.guest||event.title}</strong>{(event.guests||1)>1&&<span>{event.guests} hóspedes na reserva</span>}<span>Altura</span><strong>{level(selectedLevel)}</strong><span>Período</span><strong>{datePart(event.start).split("-").reverse().join("/")} a {datePart(event.end).split("-").reverse().join("/")}</strong><Link className={styles.primary} href={"/admin/reservas/"+event.entityId}>Abrir reserva <ArrowUpRight size={15}/></Link></div>):<div className={styles.booking}><p>Não há reserva com esta cama atribuída na data selecionada.</p>{uncertain&&<p>Existem reservas sem cama ou bloqueios que exigem conferência.</p>}<Link href="/admin/reservas" className={styles.primary}>Consultar reservas →</Link></div>}
        <p className={styles.hint}>Para alterar leitos individuais ou coletivos, selecione a reserva no calendário e use Gerenciar leitos. O servidor valida toda a estadia antes de salvar.</p>
      </aside>
    </div>
  </section>;
}
