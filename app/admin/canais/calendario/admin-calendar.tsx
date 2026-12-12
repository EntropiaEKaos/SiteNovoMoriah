"use client";

import Link from "next/link";
import {useEffect,useMemo,useRef,useState,useTransition} from "react";
import {useRouter} from "next/navigation";
import {
  calendarBookingStatus,
  changeCalendarBed,
  calendarPmsAction,
  createManualBlock,
  createMapBooking,
  deleteManualBlock,
  updateConfirmedBookingPlacement,
  saveCalendarNightlyRate,
  updateCalendarHousekeeping,
  registerCalendarPayment
} from "./actions";

type Event={
  id:string;
  entityId:string;
  start:string;
  end:string;
  title:string;
  kind:"BOOKING"|"CHANNEL"|"HOLD"|"MANUAL";
  status:string;
  roomId:string;
  room:string;
  guest:string|null;
  guests:number|null;
  valueCents:number|null;
  currency:string;
  source:string;
  notes:string|null;
  bedNumber?:number|null;
  bedLevel?:string|null;
  bedAssignments?:{bedNumber:number;bedLevel:string}[];
  finance?:{extrasCents:number;paidCents:number;mixedCurrency:boolean};
};

type Room={
  id:string;
  name:string;
  roomNumber:string|null;
  capacity:number;
  sharedRoom:boolean;
  bedCount:number;
  priceCents?:number|null;
};

type ViewMode="7"|"15"|"30"|"MONTH";
type Draft={
  mode:"BOOKING"|"BLOCK";
  roomId:string;
  checkIn:string;
  checkOut:string;
  preferredBed?:string;
}|null;

const DAY=86400000;
const utcDay=(date:Date)=>new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),date.getUTCDate()));
const dayKey=(date:Date)=>date.toISOString().slice(0,10);
const diffDays=(a:Date,b:Date)=>Math.floor((utcDay(a).getTime()-utcDay(b).getTime())/DAY);
const money=(value:number|null,currency:string)=>value==null?null:(value/100).toLocaleString("pt-BR",{style:"currency",currency});

function eventBeds(event:Event){
  const keys=new Set((event.bedAssignments||[]).map(b=>b.bedNumber+":"+b.bedLevel));
  if(event.bedNumber&&event.bedLevel)keys.add(event.bedNumber+":"+event.bedLevel);
  return [...keys];
}
function eventHasBed(event:Event,number:number,level:string){
  return eventBeds(event).includes(number+":"+level);
}

function eventStatusLabel(event:Event){
  if(event.kind==="MANUAL")return "Bloqueio manual";
  if(event.kind==="HOLD")return "Pré-reserva";
  if(event.kind==="CHANNEL")return "Canal externo";
  if(event.source==="BOOKING_FILE"&&(event.status==="NEW"||event.status==="CONTACTED"))return "Booking ativa · conferir PMS";
  return event.status==="NEW"?"Solicitação pendente":event.status==="CONTACTED"?"Contatada":event.status==="CHECKED_IN"?"Hospedado":event.status==="CONFIRMED"?"Confirmada":event.status;
}
const normalizeSearch=(value:string)=>value.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();

function eventClass(event:Event){
  if(event.kind==="MANUAL")return "isManual";
  if(event.kind==="HOLD")return "isHold";
  if(event.kind==="CHANNEL")return "isChannel";
  if(event.status==="NEW"||event.status==="CONTACTED")return "isPendingRequest";
  if(event.status==="CHECKED_IN")return "isCheckedIn";
  return "isConfirmed";
}

export default function AdminCalendar({events,pendingEvents=[],rooms,initialDate,initialView,focused,rates=[],housekeeping=[],overdue=[]}:{events:Event[];pendingEvents?:Event[];rooms:Room[];initialDate:string;initialView:ViewMode;focused:boolean;rates?:CalendarRate[];housekeeping?:CalendarHouseTask[];overdue?:OverdueStay[]}){
  const router=useRouter();
  const [isPending,startTransition]=useTransition();
  const today=useMemo(()=>new Date(new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date())+"T00:00:00Z"),[]);
  const cursor=useMemo(()=>new Date(initialDate+"T00:00:00Z"),[initialDate]);
  const view=initialView;
  const [roomFilter,setRoomFilter]=useState("");
  const [rateMode,setRateMode]=useState(false);
  const [heatMode,setHeatMode]=useState(false);
  const [radarMode,setRadarMode]=useState(false);
  const [financeMode,setFinanceMode]=useState(false);
  const [houseMode,setHouseMode]=useState(false);
  const [conflictMode,setConflictMode]=useState(false);
  const [rateSeed,setRateSeed]=useState<{roomId:string;first:string;last:string;price:string}|null>(null);
  const [search,setSearch]=useState("");
  const [opsDate,setOpsDate]=useState("");
  const [opsPanel,setOpsPanel]=useState<"arrivals"|"departures"|"inhouse"|"beds"|"free"|null>(null);
  const [opsMessage,setOpsMessage]=useState("");
  const [refreshing,startRefreshing]=useTransition();
  const searchRef=useRef<HTMLInputElement>(null);
  const [selected,setSelected]=useState<Event|null>(null);
  const [draft,setDraft]=useState<Draft>(null);
  const [bookingError,setBookingError]=useState("");
  const [bookingSaving,setBookingSaving]=useState(false);
  const [draftRoom,setDraftRoom]=useState("");
  const [draftIn,setDraftIn]=useState("");
  const [draftOut,setDraftOut]=useState("");
  const [draftGuests,setDraftGuests]=useState(1);
  const [draftBeds,setDraftBeds]=useState<string[]>([]);
  type DraftQuote={key:string;available:boolean;quote:{currency:string;nights:number;subtotalCents:number;discountCents:number;totalCents:number;averageNightCents:number;unitCount:number;unitLabel:string}|null};
  const [draftQuote,setDraftQuote]=useState<DraftQuote|null>(null);
  const [draftQuoteError,setDraftQuoteError]=useState("");
  const [draftQuoteLoading,setDraftQuoteLoading]=useState(false);
  const quoteKey=draft?.mode==="BOOKING"&&draftRoom&&draftIn&&draftOut&&draftIn<draftOut&&Number.isInteger(draftGuests)&&draftGuests>=1&&draftGuests<=50
    ?new URLSearchParams({accommodationId:draftRoom,checkIn:draftIn,checkOut:draftOut,guests:String(draftGuests)}).toString():"";
  useEffect(()=>{
    setDraftQuote(null);setDraftQuoteError("");setDraftQuoteLoading(false);
    if(!quoteKey)return;
    const controller=new AbortController();
    setDraftQuoteLoading(true);
    const timer=setTimeout(async()=>{
      try{
        const response=await fetch("/api/rates/quote?"+quoteKey,{cache:"no-store",signal:controller.signal});
        if(!response.ok)throw new Error("quote");
        const data=await response.json();
        if(!controller.signal.aborted)setDraftQuote({key:quoteKey,available:data.available===true,quote:data.quote??null});
      }catch{if(!controller.signal.aborted)setDraftQuoteError("Não foi possível consultar a diária agora.");}
      finally{if(!controller.signal.aborted)setDraftQuoteLoading(false);}
    },180);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[quoteKey]);
  const activeDraftQuote=draftQuote?.key===quoteKey?draftQuote:null;
  const [expandedHostels,setExpandedHostels]=useState<string[]>([]);
  useEffect(()=>{
    if(draft){setDraftRoom(draft.roomId);setDraftIn(draft.checkIn);setDraftOut(draft.checkOut);setDraftGuests(1);setDraftBeds(draft.preferredBed?[draft.preferredBed]:[]);}
  },[draft]);
  const [draftMode,setDraftMode]=useState<"BOOKING"|"BLOCK">("BOOKING");
  const [dragging,setDragging]=useState<Event|null>(null);
  const [dropKey,setDropKey]=useState("");
  const [moveError,setMoveError]=useState("");
  const [editError,setEditError]=useState("");
  const [editSaving,setEditSaving]=useState(false);
  const [moveBeds,setMoveBeds]=useState<string[]>([]);
  const [bedSaving,setBedSaving]=useState(false);
  const [bedError,setBedError]=useState("");
  const selectedRoom=rooms.find(r=>r.id===selected?.roomId);
  useEffect(()=>{
    setMoveBeds(selected?eventBeds(selected).filter(key=>{
      const [n,l]=key.split(":");
      return Number.isInteger(Number(n))&&Number(n)>0&&["BAIXA","MEDIA","ALTA"].includes(l)&&((Number(n)-1)*3+["BAIXA","MEDIA","ALTA"].indexOf(l)+1)<=(selectedRoom?.bedCount||0);
    }):[]);
    setBedError("");
  },[selected?.id]);
  async function submitBedChange(){
    if(!selected||moveBeds.length!==selected.guests||bedSaving||editSaving||isPending)return;
    const form=new FormData();
    form.set("id",selected.entityId);
    form.set("expectedBedKeys",JSON.stringify(eventBeds(selected).sort()));
    moveBeds.forEach(key=>form.append("bedKeys",key));
    setBedSaving(true);setBedError("");
    try{
      const result=await changeCalendarBed(form);
      if(!result.ok){setBedError(result.message||"Não foi possível trocar os leitos.");return;}
      setSelected(null);setMoveBeds([]);router.refresh();
    }catch{setBedError("Não foi possível trocar os leitos. Atualize e tente novamente.");}
    finally{setBedSaving(false);}
  }

  const [showOnlyAvailable,setShowOnlyAvailable]=useState(false);
  const [showRequests,setShowRequests]=useState(true);
  const [density,setDensity]=useState<"comfortable"|"compact">("comfortable");
  const [hoveredDay,setHoveredDay]=useState<string|null>(null);
  const [selectionStart,setSelectionStart]=useState<{roomId:string;date:string}|null>(null);
  const [selectionEnd,setSelectionEnd]=useState<string|null>(null);

  const drawerRef=useRef<HTMLElement|null>(null);
  const drawerKey=selected?.id||(draft?"draft:"+draft.roomId+":"+draft.checkIn+":"+draft.checkOut+":"+draft.mode:null);
  const activeTrigger=useRef<HTMLElement|null>(null);
  useEffect(()=>{
    if(!drawerKey)return;
    activeTrigger.current=document.activeElement instanceof HTMLElement?document.activeElement:null;
    drawerRef.current?.focus({preventScroll:true});
    return ()=>{activeTrigger.current?.focus({preventScroll:true});};
  },[drawerKey]);
  useEffect(()=>{
    if(!drawerKey)return;
    const onKey=(event:KeyboardEvent)=>{
      if(event.key==="Escape"&&!bookingSaving&&!editSaving&&!bedSaving){setSelected(null);setDraft(null);}
    };
    document.addEventListener("keydown",onKey);
    return ()=>document.removeEventListener("keydown",onKey);
  },[drawerKey,bookingSaving,editSaving,bedSaving]);
  useEffect(()=>{
    if(selected&&!events.some(event=>event.id===selected.id)&&!pendingEvents.some(event=>event.id===selected.id))setSelected(null);
  },[events,pendingEvents,selected]);
  const days=useMemo(()=>{
    if(view==="MONTH"){
      const first=new Date(Date.UTC(cursor.getUTCFullYear(),cursor.getUTCMonth(),1));
      const next=new Date(Date.UTC(cursor.getUTCFullYear(),cursor.getUTCMonth()+1,1));
      const count=Math.round((next.getTime()-first.getTime())/DAY);
      return Array.from({length:count},(_,index)=>new Date(first.getTime()+index*DAY));
    }
    const count=Number(view);
    return Array.from({length:count},(_,index)=>new Date(cursor.getTime()+index*DAY));
  },[cursor,view]);

  const rangeStart=days[0]||today;
  const rangeEnd=useMemo(()=>new Date((days.at(-1)||today).getTime()+DAY),[days,today]);
  const [mobileView,setMobileView]=useState<"agenda"|"map">("agenda");
  const [agendaDate,setAgendaDate]=useState(initialDate);
  const [requestListOpen,setRequestListOpen]=useState(true);
  const [requestListLimit,setRequestListLimit]=useState(8);
  const [agendaFilter,setAgendaFilter]=useState<"all"|"arrivals"|"departures"|"requests"|"stays">("all");
  const [agendaExpanded,setAgendaExpanded]=useState<string[]>([]);
  const agendaDay=agendaDate>=dayKey(rangeStart)&&agendaDate<dayKey(rangeEnd)?agendaDate:dayKey(rangeStart);
  useEffect(()=>{setAgendaDate(initialDate);setRequestListLimit(8);},[initialDate]);
  const agendaLast=dayKey(new Date(rangeEnd.getTime()-DAY));
  const agendaMatches=(e:Event)=>{const pending=e.status==="NEW"||e.status==="CONTACTED";const active=e.start.slice(0,10)<=agendaDay&&e.end.slice(0,10)>agendaDay;const departure=e.kind==="BOOKING"&&!pending&&e.end.slice(0,10)===agendaDay;return agendaFilter==="requests"?pending&&active:agendaFilter==="arrivals"?e.kind==="BOOKING"&&!pending&&e.start.slice(0,10)===agendaDay:agendaFilter==="departures"?departure:agendaFilter==="stays"?e.kind==="BOOKING"&&!pending&&active:active||departure;};
  const q=normalizeSearch(search);

  const visibleRooms=useMemo(
    ()=>rooms.filter(room=>!roomFilter||room.id===roomFilter),
    [rooms,roomFilter]
  );

  const visibleEvents=useMemo(
    ()=>(showRequests?[...events,...pendingEvents]:events).filter(event=>{
      if(roomFilter&&event.roomId!==roomFilter)return false;
      if(q&&![
        event.title,event.guest,event.room,event.status,eventStatusLabel(event),event.source,event.entityId,event.bedNumber?String(event.bedNumber):""
      ].some(value=>normalizeSearch(String(value||"")).includes(q)))return false;
      const start=new Date(event.start);
      const end=new Date(event.end);
      return start<rangeEnd&&end>rangeStart;
    }),
    [events,pendingEvents,showRequests,roomFilter,q,rangeStart,rangeEnd]
  );

  const bookingImports=[...events,...pendingEvents].filter(e=>e.kind==="BOOKING"&&e.source==="BOOKING_FILE"&&new Date(e.start)<rangeEnd&&new Date(e.end)>rangeStart);
  const unassignedBooking=bookingImports.filter(e=>!rooms.some(room=>room.id===e.roomId));
  const visibleUnassigned=!roomFilter?unassignedBooking.filter(e=>!q||normalizeSearch([e.title,e.guest,e.room,e.source,eventStatusLabel(e),e.entityId].join(" ")).includes(q)):[];
  const scopedRequests=pendingEvents.filter(e=>(!roomFilter||e.roomId===roomFilter)&&e.start.slice(0,10)<dayKey(rangeEnd)&&e.end.slice(0,10)>dayKey(rangeStart)&&(!q||normalizeSearch([e.title,e.guest,e.room,e.status,eventStatusLabel(e),e.source,e.entityId].join(" ")).includes(q))).sort((a,b)=>a.start.localeCompare(b.start));
  const opsDay=opsDate>=dayKey(rangeStart)&&opsDate<dayKey(rangeEnd)?opsDate:today>=rangeStart&&today<rangeEnd?dayKey(today):dayKey(rangeStart);
  const ops=useMemo(()=>{
    const ids=new Set(visibleRooms.map(r=>r.id));
    const scoped=events.filter(e=>ids.has(e.roomId));
    const bookings=scoped.filter(e=>e.kind==="BOOKING");
    const active=scoped.filter(e=>e.start.slice(0,10)<=opsDay&&e.end.slice(0,10)>opsDay);
    const arrivals=bookings.filter(e=>e.status==="CONFIRMED"&&e.start.slice(0,10)===opsDay);
    const departures=bookings.filter(e=>e.end.slice(0,10)===opsDay);
    const inhouse=active.filter(e=>e.kind==="BOOKING"&&e.status==="CHECKED_IN");
    const beds=active.filter(e=>e.kind==="BOOKING"&&visibleRooms.some(r=>r.id===e.roomId&&r.sharedRoom)&&eventBeds(e).length<Math.max(1,e.guests||1));
    const capacity=visibleRooms.map(room=>{
      const entries=active.filter(e=>e.roomId===room.id);
      const total=room.sharedRoom?Math.max(0,room.bedCount):1;
      const blocked=entries.some(e=>e.kind!=="BOOKING");
      const used=blocked?total:Math.min(total,room.sharedRoom?entries.reduce((sum,e)=>sum+Math.max(1,e.guests||1),0):entries.length?1:0);
      return {room,total,used,free:Math.max(0,total-used),blocked};
    });
    return {arrivals,departures,inhouse,beds,capacity,free:capacity.reduce((sum,r)=>sum+r.free,0),total:capacity.reduce((sum,r)=>sum+r.total,0),used:capacity.reduce((sum,r)=>sum+r.used,0)};
  },[events,visibleRooms,opsDay]);
  const opsItems=opsPanel&&opsPanel!=="free"?ops[opsPanel]:[];
  const opsTitle=opsPanel==="arrivals"?"Chegadas pendentes":opsPanel==="departures"?"Saídas previstas":opsPanel==="inhouse"?"Hóspedes em estadia":opsPanel==="beds"?"Reservas com leitos pendentes":"Disponibilidade por hospedagem";
  useEffect(()=>{
    const onKey=(event:KeyboardEvent)=>{
      const target=event.target;
      if(event.altKey||event.ctrlKey||event.metaKey||event.repeat||rateMode||heatMode||radarMode||financeMode||houseMode||conflictMode||drawerKey||target instanceof HTMLElement&&(target.isContentEditable||["INPUT","TEXTAREA","SELECT","BUTTON"].includes(target.tagName)))return;
      if(event.key==="/"){event.preventDefault();searchRef.current?.focus();}
    };
    document.addEventListener("keydown",onKey);
    return ()=>document.removeEventListener("keydown",onKey);
  },[rateMode,heatMode,radarMode,financeMode,houseMode,conflictMode,drawerKey]);
  function openOpsEvent(event:Event){if(bookingSaving||editSaving||bedSaving)return;setDraft(null);setEditError("");setSelected(event);}
  const metrics=useMemo(()=>{
    const roomIds=new Set(visibleRooms.map(room=>room.id));
    const scopedEvents=events.filter(event=>roomIds.has(event.roomId)&&new Date(event.start)<rangeEnd&&new Date(event.end)>rangeStart);
    const occupied=new Set<string>();
    for(const event of scopedEvents){
      const start=Math.max(0,diffDays(new Date(event.start),rangeStart));
      const end=Math.min(days.length,diffDays(new Date(event.end),rangeStart));
      for(let index=start;index<end;index++)occupied.add(event.roomId+"|"+dayKey(days[index]));
    }
    const roomDays=Math.max(1,visibleRooms.length*days.length);
    const bookings=scopedEvents.filter(event=>event.kind==="BOOKING");
    return {
      occupancy:Math.round(occupied.size*100/roomDays),
      arrivals:bookings.filter(event=>new Date(event.start)>=rangeStart&&new Date(event.start)<rangeEnd).length,
      departures:bookings.filter(event=>new Date(event.end)>rangeStart&&new Date(event.end)<=rangeEnd).length,
      manual:scopedEvents.filter(event=>event.kind==="MANUAL").length
    };
  },[events,visibleRooms,days,rangeStart,rangeEnd]);

  function navigate(date:Date,mode:ViewMode=view){
    if(isPending)return;
    setRateSeed(null);setSelected(null);setDraft(null);setSelectionStart(null);setSelectionEnd(null);setDragging(null);setDropKey("");
    const params=new URLSearchParams({date:dayKey(date),view:mode});
    if(focused)params.set("focus","1");
    startTransition(()=>router.push("/admin/canais/calendario?"+params.toString(),{scroll:false}));
  }
  function move(direction:number){
    navigate(view==="MONTH"?new Date(Date.UTC(cursor.getUTCFullYear(),cursor.getUTCMonth()+direction,1)):new Date(cursor.getTime()+direction*Number(view)*DAY));
  }
  function setMode(mode:ViewMode){
    navigate(mode==="MONTH"?new Date(Date.UTC(cursor.getUTCFullYear(),cursor.getUTCMonth(),1)):cursor,mode);
  }

  function startDraft(roomId:string,date:Date){
    if(isPending)return;
    const next=new Date(date.getTime()+DAY);
    setSelected(null);
    setBookingError("");
    setDraft({mode:draftMode,roomId,checkIn:dayKey(date),checkOut:dayKey(next)});
  }

  function completeSelection(roomId:string,date:Date){
    if(!selectionStart||selectionStart.roomId!==roomId)return;
    const first=selectionStart.date;
    const last=dayKey(date);
    const begin=first<last?first:last;
    const finish=first<last?last:first;
    const end=dayKey(new Date(new Date(finish+"T00:00:00Z").getTime()+DAY));
    setSelectionStart(null);setSelectionEnd(null);
    if(events.some(event=>event.roomId===roomId&&dayKey(new Date(event.start))<end&&dayKey(new Date(event.end))>begin&&(!rooms.find(room=>room.id===roomId)?.sharedRoom||draftMode==="BLOCK"||event.kind!=="BOOKING"))){
      setMoveError("O período selecionado possui ocupação ou bloqueio. Escolha datas livres.");
      return;
    }
    if(isPending)return;
    for(let t=new Date(begin+"T00:00:00Z").getTime();t<new Date(end+"T00:00:00Z").getTime();t+=DAY){if(occupied(roomId,new Date(t))){setMoveError("O período selecionado inclui um dia sem disponibilidade.");return;}}
    setMoveError("");setSelected(null);setBookingError("");
    setDraft({mode:draftMode,roomId,checkIn:begin,checkOut:end});
  }

  function occupied(roomId:string,date:Date,excludeId?:string){
    const key=dayKey(date);
    const room=rooms.find(room=>room.id===roomId);
    const entries=events.filter(event=>event.id!==excludeId&&event.roomId===roomId&&dayKey(new Date(event.start))<=key&&dayKey(new Date(event.end))>key);
    if(room?.sharedRoom&&draftMode==="BOOKING"){
      if(entries.some(event=>event.kind!=="BOOKING"))return true;
      return entries.reduce((sum,event)=>sum+Math.max(1,event.guests||1),0)>=room.bedCount;
    }
    return entries.length>0;
  }

  function canDrop(roomId:string,date:Date,event:Event|null){
    if(!event||event.kind!=="BOOKING"||event.status!=="CONFIRMED"||event.bedAssignments?.length)return false;
    const duration=Math.max(1,diffDays(new Date(event.end),new Date(event.start)));
    if(date<rangeStart||new Date(date.getTime()+duration*DAY)>rangeEnd)return false;
    if(rooms.find(room=>room.id===roomId)?.sharedRoom){
      const room=rooms.find(room=>room.id===roomId)!;
      for(let offset=0;offset<duration;offset++){
        const key=dayKey(new Date(date.getTime()+offset*DAY));
        const entries=events.filter(e=>e.id!==event.id&&e.roomId===roomId&&e.start.slice(0,10)<=key&&e.end.slice(0,10)>key);
        if(entries.some(e=>e.kind!=="BOOKING")||entries.reduce((n,e)=>n+Math.max(1,e.guests||1),0)+Math.max(1,event.guests||1)>room.bedCount)return false;
        if(roomId===event.roomId&&eventBeds(event).some(b=>entries.some(e=>eventBeds(e).includes(b))))return false;
      }
      return true;
    }
    for(let offset=0;offset<duration;offset++){
      const day=new Date(date.getTime()+offset*DAY);
      if(occupied(roomId,day,event.id))return false;
    }
    return true;
  }

  function dropBooking(roomId:string,date:Date){
    if(isPending||!dragging||!canDrop(roomId,date,dragging))return;
    const duration=Math.max(1,diffDays(new Date(dragging.end),new Date(dragging.start)));
    if(!window.confirm("Mover a reserva? O servidor recalculará a tarifa e preservará os pagamentos registrados.")){setDragging(null);setDropKey("");return;}
    const checkIn=dayKey(date);
    const checkOut=dayKey(new Date(date.getTime()+duration*DAY));
    const form=new FormData();
    form.set("id",dragging.entityId);
    form.set("accommodationId",roomId);
    form.set("checkIn",checkIn);
    form.set("checkOut",checkOut);
    setMoveError("");
    startTransition(async()=>{
      try{
        await updateConfirmedBookingPlacement(form);
        setSelected(null);
        router.refresh();
      }catch(error){
        setMoveError(error instanceof Error&&error.message&&!/digest/i.test(error.message)
          ?error.message:"Não foi possível mover a reserva. Confira a disponibilidade e tente novamente.");
      }finally{
        setDragging(null);
        setDropKey("");
      }
    });
  }

  async function submitQuickMove(event:React.FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(editSaving||bedSaving)return;
    if(!window.confirm("Alterar o período ou hospedagem? A tarifa será recalculada; os pagamentos registrados serão preservados."))return;
    setEditSaving(true);setEditError("");
    try{
      await updateConfirmedBookingPlacement(new FormData(event.currentTarget));
      setSelected(null);
      setOpsMessage("Reserva atualizada com sucesso.");
      router.refresh();
    }catch(error){
      setEditError(error instanceof Error&&error.message&&!/digest/i.test(error.message)?error.message:"Não foi possível salvar. Confira as datas e a disponibilidade.");
    }finally{setEditSaving(false);}
  }

  async function submitMapBooking(event:React.FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(bookingSaving)return;
    const form=event.currentTarget;
    setBookingError("");
    setBookingSaving(true);
    try{
      const result=await createMapBooking(new FormData(form));
      if(!result.ok){
        setBookingError(result.message||"Não foi possível confirmar a reserva.");
        return;
      }
      setDraft(null);
      setOpsMessage("Reserva confirmada com sucesso.");
      router.refresh();
    }catch(error){
      setBookingError(error instanceof Error&&error.message&&!/digest/i.test(error.message)
        ?error.message
        :"Não foi possível confirmar a reserva. Confira disponibilidade e tarifas ou tente novamente.");
    }finally{
      setBookingSaving(false);
    }
  }

  const gridTemplate="190px repeat("+days.length+", minmax(44px,1fr))";
  const dateLabel=(date:Date)=>date.toLocaleDateString("pt-BR",{weekday:"long",day:"2-digit",month:"long",year:"numeric",timeZone:"UTC"});

  return <section className={"reservationMap reservationMap50 calendarPremiumV7 "+(rateMode?"calendarRateMode ":heatMode?"calendarHeatMode ":radarMode?"calendarRadarMode ":financeMode?"calendarFinanceMode ":houseMode?"calendarHouseMode ":conflictMode?"calendarConflictMode ":"")+(density==="compact"?"calendarDensityCompact ":"")+(isPending?" isSaving":"")}>
    <div className="calendarPremiumHero"><div><span className="calendarPremiumEyebrow">MORIAH · CENTRAL DE HOSPEDAGENS</span><h1>Calendário de reservas</h1><p>Reservas e disponibilidade do período selecionado.</p></div><div className="calendarPremiumHeroAside"><span className="calendarLiveDot"/> Painel operacional <strong>{visibleRooms.length} hospedagens</strong></div></div>
    <div className="mobileCalendarQuickActions"><button type="button" onClick={()=>navigate(today,"7")}>Semana atual</button><button type="button" disabled={isPending||rooms.length===0} onClick={()=>{setSelected(null);setBookingError("");setDraftMode("BOOKING");const room=visibleRooms[0]||rooms[0];const date=dayKey(rangeStart);setDraft({mode:"BOOKING",roomId:room.id,checkIn:date,checkOut:dayKey(new Date(rangeStart.getTime()+DAY))});}}>+ Nova reserva</button><a href="#mapa-de-camas">Mapa de leitos</a></div>
    <div className="reservationMapToolbar" aria-busy={isPending}>
      <div className="calendarRateToggle" role="group" aria-label="Modo do calendário">
      {([{key:"reservations",label:"Reservas"},{key:"rates",label:"Tarifas R$"},{key:"heat",label:"Ocupação"},{key:"radar",label:"Radar"},{key:"finance",label:"Financeiro"},{key:"house",label:"Limpeza"},{key:"conflicts",label:"Alertas"}] as const).map(tab=><button type="button" key={tab.key} disabled={bookingSaving||editSaving||bedSaving} aria-pressed={tab.key==="rates"?rateMode:tab.key==="heat"?heatMode:tab.key==="radar"?radarMode:tab.key==="finance"?financeMode:tab.key==="house"?houseMode:tab.key==="conflicts"?conflictMode:!rateMode&&!heatMode&&!radarMode&&!financeMode&&!houseMode&&!conflictMode} onClick={()=>{setRateMode(tab.key==="rates");setHeatMode(tab.key==="heat");setRadarMode(tab.key==="radar");setFinanceMode(tab.key==="finance");setHouseMode(tab.key==="house");setConflictMode(tab.key==="conflicts");setRateSeed(null);setSelected(null);setDraft(null);}}>{tab.label}</button>)}</div>
      <div className="reservationMapNav" aria-label="Navegação do calendário">
        <button type="button" onClick={()=>move(-1)} aria-label="Período anterior" title="Período anterior">←</button>
        <button type="button" onClick={()=>navigate(view==="MONTH"?new Date(Date.UTC(today.getUTCFullYear(),today.getUTCMonth(),1)):today)}>Hoje</button>
        <button type="button" onClick={()=>move(1)} aria-label="Próximo período" title="Próximo período">→</button>
      </div>

      <label className="calendarJumpToDate" style={{display:"flex",alignItems:"center",gap:8,fontSize:13}}>
        Ir para data
        <input type="date" aria-label="Ir para data no calendário" value={dayKey(cursor)}
          onChange={event=>{
            if(!event.target.value)return;
            const chosen=new Date(event.target.value+"T00:00:00Z");
            if(Number.isNaN(chosen.getTime()))return;
            setSelected(null);setDraft(null);
            navigate(view==="MONTH"?new Date(Date.UTC(chosen.getUTCFullYear(),chosen.getUTCMonth(),1)):chosen);
          }}/>
      </label>
      <Link href="/admin/canais" className="adminSecondaryAction" title="Abrir integrações Booking, Airbnb e Smoobu">Integrações de canais ↗</Link>
      <div className="reservationMapRange">
        <strong>{rangeStart.toLocaleDateString("pt-BR",{day:"2-digit",month:"short",year:"numeric",timeZone:"UTC"})}</strong>
        <span>até</span>
        <strong>{new Date(rangeEnd.getTime()-DAY).toLocaleDateString("pt-BR",{day:"2-digit",month:"short",year:"numeric",timeZone:"UTC"})}</strong>
      </div>

      <div className="reservationMapViews">
        {(["7","15","30","MONTH"] as ViewMode[]).map(mode=><button type="button" key={mode} className={view===mode?"isActive":""} onClick={()=>setMode(mode)}>{mode==="MONTH"?"Mês":mode+"d"}</button>)}
      </div>

      <select aria-label="Filtrar hospedagem" value={roomFilter} onChange={event=>setRoomFilter(event.target.value)}>
        <option value="">Todas as hospedagens</option>
        {rooms.map(room=><option key={room.id} value={room.id}>{room.roomNumber?room.roomNumber+" • ":""}{room.name}</option>)}
      </select>
      <input ref={searchRef} aria-label="Buscar reserva ou hóspede" title="Atalho: /" className="reservationMapSearch" value={search} onChange={event=>setSearch(event.target.value)} placeholder="Buscar hóspede, reserva… /"/>
    </div>

    {!rateMode&&!heatMode&&!radarMode&&!financeMode&&!houseMode&&!conflictMode&&bookingImports.length>0&&<section className="calendarRequestInbox" aria-label="Central Booking do calendário">
      <div className="calendarRequestInboxHead"><div><small>BOOKING.COM · IMPORTAÇÃO</small><strong>{bookingImports.length} reservas Booking no período</strong><span>{bookingImports.length-unassignedBooking.length} vinculadas · {unassignedBooking.length} aguardando acomodação</span></div><Link className="adminSecondaryAction" href="/admin/canais/booking-import">Central Booking →</Link></div>
      <div className="calendarRequestInboxTools"><button type="button" onClick={()=>{setSearch("BOOKING_FILE");setRoomFilter("");setShowRequests(true);setRequestListOpen(true);setRequestListLimit(100);setAgendaFilter("all");setMobileView("map");}}>Mostrar somente Booking no mapa</button><button type="button" onClick={()=>{setSearch("");setRoomFilter("");setShowRequests(true);}}>Todas as reservas</button></div>
      {unassignedBooking.length>0&&<><p>Atenção: reservas sem acomodação aparecem na faixa separada do mapa. Não bloqueiam quartos nem representam disponibilidade garantida. Abra a ficha para vincular a acomodação correta.</p><div className="calendarRequestInboxRows">{unassignedBooking.map(e=><button type="button" key={e.id} onClick={()=>openOpsEvent(e)}><span><strong>{e.guest||e.title}</strong><small>{new Date(e.start).toLocaleDateString("pt-BR",{timeZone:"UTC"})} → {new Date(e.end).toLocaleDateString("pt-BR",{timeZone:"UTC"})} · {e.guests||1} hóspede(s)</small></span><span>Sem vínculo<small>Abrir detalhes →</small></span></button>)}</div></>}
      <p>Reservas ativas na Booking ainda pendentes no PMS não bloqueiam vagas. Confira a disponibilidade diretamente na Booking antes de vender.</p>
    </section>}
    {!rateMode&&!heatMode&&!radarMode&&!financeMode&&!houseMode&&!conflictMode&&<section className="calendarRequestInbox" aria-label="Solicitações pendentes do período">
      <div className="calendarRequestInboxHead"><div><small>RESERVAS AGUARDANDO CONFERÊNCIA</small><strong>{scopedRequests.length} solicitações no período</strong><span>{rangeStart.toLocaleDateString("pt-BR",{timeZone:"UTC"})} a {new Date(rangeEnd.getTime()-DAY).toLocaleDateString("pt-BR",{timeZone:"UTC"})}</span></div><button type="button" onClick={()=>setRequestListOpen(v=>!v)} aria-expanded={requestListOpen}>{requestListOpen?"Recolher":"Ver solicitações"}</button></div>
      <div className="calendarRequestInboxTools"><button type="button" onClick={()=>{setRoomFilter("");setSearch("");setShowRequests(true);setRequestListOpen(true);setAgendaFilter("all");navigate(today,"30");}}>Próximos 30 dias</button><button type="button" onClick={()=>{const d=new Date(Date.UTC(cursor.getUTCFullYear(),11,24));setRoomFilter("");setSearch("");setShowRequests(true);setRequestListOpen(true);setAgendaFilter("all");navigate(d,"15");}}>Natal e Réveillon</button><button type="button" onClick={()=>{setRoomFilter("");setSearch("");setShowRequests(true);}}>Limpar filtros</button></div>
      {requestListOpen&&<><p>Solicitações não bloqueiam vagas automaticamente. Abra um registro para conferir e registrar o pagamento.</p>{scopedRequests.length?<div className="calendarRequestInboxRows">{scopedRequests.slice(0,requestListLimit).map(e=><button type="button" key={e.id} onClick={()=>openOpsEvent(e)}><span><strong>{e.guest||e.title}</strong><small>{e.room} · {new Date(e.start).toLocaleDateString("pt-BR",{day:"2-digit",month:"2-digit",timeZone:"UTC"})} → {new Date(e.end).toLocaleDateString("pt-BR",{day:"2-digit",month:"2-digit",timeZone:"UTC"})}</small></span><span>{eventStatusLabel(e)}<small>{e.finance?.paidCents?money(e.finance.paidCents,e.currency)+" recebido":"Sem pagamento registrado"}</small></span></button>)}</div>:<p>Nenhuma solicitação neste período ou filtro.</p>}{scopedRequests.length>requestListLimit&&<button type="button" onClick={()=>setRequestListLimit(v=>v+20)}>Ver mais ({scopedRequests.length-requestListLimit})</button>}</>}
    </section>}
    {!rateMode&&!heatMode&&!radarMode&&!financeMode&&!houseMode&&!conflictMode&&<div className="calendarDirectCommandBar">
      <div><small>COMANDO AO CLICAR EM DIA LIVRE</small><b>{draftMode==="BOOKING"?"Nova reserva":"Novo bloqueio"}</b></div>
      <div>
        <button type="button" className={draftMode==="BOOKING"?"isActive":""} onClick={()=>setDraftMode("BOOKING")}>+ Reserva</button>
        <button type="button" className={draftMode==="BLOCK"?"isActive":""} onClick={()=>setDraftMode("BLOCK")}>+ Bloqueio</button>
      </div>
      <p>Reservas confirmadas também podem ser arrastadas para outra data/quarto. O sistema valida disponibilidade e recalcula a tarifa antes de salvar.</p>
    </div>}

    <div className="calendarEnhancedToolbar" role="group" aria-label="Ferramentas de visualização do calendário">
      <div className="calendarEnhancedTitle"><span aria-hidden="true">✦</span><div><strong>{rateMode?"Gestão de tarifas":heatMode?"Mapa de calor da ocupação":radarMode?"Radar de oportunidades":financeMode?"Inteligência financeira":houseMode?"Governança e limpeza":conflictMode?"Radar de conflitos":"Visão operacional ao vivo"}</strong><small>{rateMode?"Escolha uma diária para editar":heatMode?"Clique em uma data ou hospedagem para analisar a capacidade":radarMode?"Encontre períodos livres e revise tarifas com poucos cliques":financeMode?"Acompanhe valores contratados, recebidos e saldos":houseMode?"Organize as tarefas de limpeza e preparação":conflictMode?"Identifique riscos e abra as reservas relacionadas":"Clique em um dia livre ou arraste entre dias livres para selecionar um período"}</small></div></div>
      <div className="calendarDensitySwitch" role="group" aria-label="Densidade do calendário"><button type="button" className={density==="comfortable"?"isActive":""} aria-pressed={density==="comfortable"} onClick={()=>setDensity("comfortable")}>Confortável</button><button type="button" className={density==="compact"?"isActive":""} aria-pressed={density==="compact"} onClick={()=>setDensity("compact")}>Compacta</button></div>
      <label className="calendarAvailableToggle"><input type="checkbox" checked={showOnlyAvailable} onChange={event=>setShowOnlyAvailable(event.target.checked)}/> Destacar dias livres</label>
      <button type="button" onClick={()=>{setSearch("");setRoomFilter("");setShowOnlyAvailable(false);setSelected(null);setDraft(null);}}>Limpar filtros</button>
    </div>

    {!rateMode&&!heatMode&&!radarMode&&!financeMode&&!houseMode&&!conflictMode&&<div className="calendarOpsCenter">
      <div className="calendarOpsHeading"><div><span>RECEPÇÃO EXPRESS</span><strong>Central de operações</strong></div><div className="calendarOpsDate"><button type="button" aria-label="Dia operacional anterior" disabled={opsDay<=dayKey(rangeStart)||isPending} onClick={()=>setOpsDate(dayKey(new Date(Date.parse(opsDay+"T00:00:00Z")-DAY)))}>‹</button><input type="date" aria-label="Data operacional" value={opsDay} min={dayKey(rangeStart)} max={agendaLast} onChange={e=>{if(e.target.value>=dayKey(rangeStart)&&e.target.value<=agendaLast)setOpsDate(e.target.value);}}/><button type="button" aria-label="Próximo dia operacional" disabled={opsDay>=agendaLast||isPending} onClick={()=>setOpsDate(dayKey(new Date(Date.parse(opsDay+"T00:00:00Z")+DAY)))}>›</button><button type="button" disabled={refreshing||isPending||bookingSaving||editSaving||bedSaving} onClick={()=>startRefreshing(()=>router.refresh())}>{refreshing?"Atualizando…":"↻ Atualizar"}</button></div></div>
      <div className="calendarOpsCards">
        {([{key:"arrivals",label:"Chegadas pendentes",count:ops.arrivals.length,icon:"↘"},{key:"departures",label:"Saídas previstas",count:ops.departures.length,icon:"↗"},{key:"inhouse",label:"Em estadia",count:ops.inhouse.length,icon:"●"},{key:"beds",label:"Leitos a atribuir",count:ops.beds.length,icon:"◇"},{key:"free",label:"Quartos + leitos livres",count:ops.free,icon:"+"}] as const).map(item=><button type="button" key={item.key} className={"calendarOpsCard ops-"+item.key} aria-expanded={opsPanel===item.key} aria-pressed={opsPanel===item.key} onClick={()=>setOpsPanel(old=>old===item.key?null:item.key)}><span>{item.icon} {item.label}</span><strong>{item.count}</strong><small>{item.key==="free"?"de "+ops.total+" unidades":"Ver detalhes →"}</small></button>)}
      </div>
      {ops.total>0&&<div className="calendarOpsCapacity"><div><i style={{width:Math.round(ops.used/ops.total*100)+"%"}}/></div><small>{ops.used}/{ops.total} unidades ocupadas ou bloqueadas · estimativa do mapa</small></div>}
      {opsPanel&&<div className="calendarOpsList"><div className="calendarOpsListHead"><strong>{opsTitle}</strong><button type="button" onClick={()=>setOpsPanel(null)}>Fechar</button></div>
        {opsPanel==="free"?ops.capacity.length?ops.capacity.map(item=><div className="calendarOpsLine" key={item.room.id}><div><strong>{item.room.name}</strong><small>{item.blocked?"Bloqueio ou canal externo":item.free+" de "+item.total+" "+(item.room.sharedRoom?"leito(s)":"quarto(s)")+" livre(s)"}</small></div><button type="button" disabled={!item.free||bookingSaving||editSaving||bedSaving||isPending} onClick={()=>{setSelected(null);setBookingError("");setDraftMode("BOOKING");setDraft({mode:"BOOKING",roomId:item.room.id,checkIn:opsDay,checkOut:dayKey(new Date(Date.parse(opsDay+"T00:00:00Z")+DAY))});}}>Reservar +</button></div>):<p>Nenhuma hospedagem no filtro.</p>:opsItems.length?opsItems.map(item=><button className="calendarOpsEvent" type="button" key={item.id} disabled={bookingSaving||editSaving||bedSaving} onClick={()=>openOpsEvent(item)}><div><strong>{item.guest||item.title}</strong><small>{item.room} · {eventStatusLabel(item)} · {item.guests||1} hóspede(s)</small></div><span>Abrir →</span></button>):<p>Nenhuma reserva nesta lista para a data selecionada.</p>}
        <small>Dados das reservas ativas e hospedagens filtradas; a disponibilidade é confirmada pelo servidor.</small>
      </div>}
    </div>}
    {opsMessage&&<div className="calendarOpsToast" role="status"><span>✓ {opsMessage}</span><button type="button" onClick={()=>setOpsMessage("")} aria-label="Dispensar mensagem">✕</button></div>}
    <div className="adminMetricStrip reservationMapMetrics">
      <div><small>Dias com ocupação ou bloqueio</small><strong>{metrics.occupancy}%</strong></div>
      <div><small>Entradas</small><strong>{metrics.arrivals}</strong></div>
      <div><small>Saídas</small><strong>{metrics.departures}</strong></div>
      <div><small>Bloqueios manuais</small><strong>{metrics.manual}</strong></div>
    </div>

    <div className="reservationLegend">
      <span><i className="isConfirmed"/>Confirmada</span>
      <label className="calendarRequestToggle"><input type="checkbox" checked={showRequests} onChange={e=>setShowRequests(e.target.checked)}/><i className="isPendingRequest"/>Solicitações pendentes ({pendingEvents.filter(e=>!roomFilter||e.roomId===roomFilter).length})</label>
      <span><i className="isCheckedIn"/>Hospedado</span>
      <span><i className="isChannel"/>Canal externo</span>
      <span><i className="isHold"/>Hold</span>
      <span><i className="isManual"/>Bloqueio manual</span>
      <span className="reservationMapHint">Clique para criar • arraste reserva confirmada para mover.</span>
    </div>

    {moveError&&<div className="adminPageNote" role="alert" aria-live="assertive">{moveError} <button type="button" onClick={()=>setMoveError("")}>Dispensar</button></div>}
    {isPending&&<p role="status">Atualizando calendário…</p>}
    <div className="mobileAgendaSwitch" role="group" aria-label="Visualização mobile">
      <button type="button" aria-pressed={mobileView==="agenda"} onClick={()=>setMobileView("agenda")}>Agenda diária</button>
      <button type="button" aria-pressed={mobileView==="map"} onClick={()=>setMobileView("map")}>Mapa de reservas</button>
    </div>
    {!rateMode&&!heatMode&&!radarMode&&!financeMode&&!houseMode&&!conflictMode&&mobileView==="agenda"&&<section className="mobileAgenda" aria-label="Agenda diária de hospedagens">
      <div className="mobileAgendaDate"><button type="button" disabled={agendaDay<=dayKey(rangeStart)||isPending} aria-label="Dia anterior" onClick={()=>setAgendaDate(dayKey(new Date(new Date(agendaDay+"T00:00:00Z").getTime()-DAY)))}>‹</button><label>Data da agenda<input type="date" aria-label="Data da agenda" value={agendaDay} min={dayKey(rangeStart)} max={agendaLast} onChange={e=>{if(e.target.value>=dayKey(rangeStart)&&e.target.value<=agendaLast)setAgendaDate(e.target.value);}}/></label><button type="button" disabled={agendaDay>=agendaLast||isPending} aria-label="Próximo dia" onClick={()=>setAgendaDate(dayKey(new Date(new Date(agendaDay+"T00:00:00Z").getTime()+DAY)))}>›</button></div>
      <div className="mobileAgendaDayStrip" aria-label="Dias do período">{days.map(d=>{const date=dayKey(d);return <button type="button" key={date} aria-pressed={date===agendaDay} onClick={()=>{setAgendaDate(date);setAgendaExpanded([]);}}><small>{d.toLocaleDateString("pt-BR",{weekday:"short",timeZone:"UTC"})}</small><strong>{d.getUTCDate()}</strong><small>{d.toLocaleDateString("pt-BR",{month:"short",timeZone:"UTC"})}</small></button>})}</div>
      <div className="mobileAgendaFilters" role="group" aria-label="Filtrar agenda diária">{([{key:"all",label:"Tudo"},{key:"arrivals",label:"Chegadas"},{key:"departures",label:"Saídas"},{key:"stays",label:"Estadias"},{key:"requests",label:"Solicitações"}] as const).map(x=><button type="button" key={x.key} aria-pressed={agendaFilter===x.key} onClick={()=>{setAgendaFilter(x.key);setAgendaExpanded([]);}}>{x.label}</button>)}</div>
      <p className="mobileAgendaHint">Toque em uma reserva para abrir os detalhes. Solicitações pendentes não bloqueiam a disponibilidade.</p>
      {visibleRooms.length===0&&<p>Nenhuma hospedagem corresponde ao filtro.</p>}
      {visibleRooms.map(room=>{
        const all=events.filter(e=>e.roomId===room.id&&e.start.slice(0,10)<=agendaDay&&e.end.slice(0,10)>agendaDay);
        const rows=[...visibleEvents,...events.filter(e=>e.kind==="BOOKING"&&e.end.slice(0,10)===agendaDay&&!visibleEvents.some(v=>v.id===e.id)&&(!q||normalizeSearch([e.guest,e.title,e.room,e.entityId].join(" ")).includes(q)))].filter(e=>e.roomId===room.id&&agendaMatches(e)).sort((a,b)=>Number(a.status==="NEW"||a.status==="CONTACTED")-Number(b.status==="NEW"||b.status==="CONTACTED")||a.start.localeCompare(b.start));
        const displayRows=agendaExpanded.includes(room.id)?rows:rows.slice(0,5);
        const blocked=all.some(e=>e.kind!=="BOOKING");
        const used=all.filter(e=>e.kind==="BOOKING").reduce((sum,e)=>sum+Math.max(1,e.guests||1),0);
        const pending=room.sharedRoom&&all.some(e=>e.kind==="BOOKING"&&eventBeds(e).length<Math.max(1,e.guests||1));
        const free=room.sharedRoom?Math.max(0,room.bedCount-used):all.length===0?1:0;
        const available=!blocked&&free>0;
        const label=blocked?"Bloqueio / conferir":room.sharedRoom?(pending?"Leitos a conferir":free+" leito(s) sem reserva"):(available?"Sem reserva":"Ocupado");
        return <article className="mobileAgendaRoom" key={room.id}>
          <div className="mobileAgendaRoomHead"><div><strong>{room.name}</strong><small>{room.sharedRoom?room.bedCount+" leitos":"Quarto privativo"}</small></div><span className={"mobileAgendaState "+(blocked||pending?"isWarning":available?"isFree":"isBusy")}>{label}</span></div>
          {displayRows.map(e=><button type="button" key={e.id} className={"mobileAgendaEvent "+eventClass(e)} disabled={isPending} onClick={()=>{setDraft(null);setSelected(e);}}><span><strong>{e.title}</strong><small>{e.kind==="BOOKING"?(e.end.slice(0,10)===agendaDay?"Saída · ":e.start.slice(0,10)===agendaDay?"Entrada · ":"")+eventStatusLabel(e)+" · "+(e.guests||1)+" hóspede(s)":e.kind==="CHANNEL"?"Canal externo":e.kind==="HOLD"?"Bloqueio temporário":"Bloqueio manual"}</small></span><b aria-hidden="true">›</b></button>)}
          {rows.length>5&&<button type="button" className="mobileAgendaExpand" onClick={()=>setAgendaExpanded(old=>old.includes(room.id)?old.filter(id=>id!==room.id):[...old,room.id])}>{agendaExpanded.includes(room.id)?"Mostrar menos":"Ver todas ("+rows.length+")"}</button>}
          {!rows.length&&<small className="mobileAgendaHint">Nenhuma movimentação neste filtro.</small>}
          {available&&<button type="button" className="mobileAgendaNew" disabled={isPending} onClick={()=>{setSelected(null);setBookingError("");setDraftMode("BOOKING");setDraft({mode:"BOOKING",roomId:room.id,checkIn:agendaDay,checkOut:dayKey(new Date(new Date(agendaDay+"T00:00:00Z").getTime()+DAY))});}}>+ Nova reserva</button>}
        </article>;
      })}
    </section>}
    {conflictMode?<CalendarConflicts rooms={visibleRooms} events={events} tasks={housekeeping} overdue={overdue} days={days} today={dayKey(today)} allRooms={!roomFilter} busy={bookingSaving||editSaving||bedSaving||isPending} onOpen={openOpsEvent} onHouse={()=>{setConflictMode(false);setHouseMode(true);setSelected(null);setDraft(null);}}/>:houseMode?<CalendarHousekeeping rooms={visibleRooms} events={events} tasks={housekeeping} days={days} today={dayKey(today)}/>:financeMode?<CalendarFinance rooms={visibleRooms} events={events} rangeStart={dayKey(rangeStart)} rangeEnd={dayKey(rangeEnd)} today={dayKey(today)} busy={bookingSaving||editSaving||bedSaving||isPending} onOpen={openOpsEvent}/>:radarMode?<CalendarRevenueRadar rooms={visibleRooms} days={days} events={events} rates={rates} today={dayKey(today)} busy={bookingSaving||editSaving||bedSaving||isPending} onBook={(room,first,last)=>{setSelected(null);setBookingError("");setDraftMode("BOOKING");setDraft({mode:"BOOKING",roomId:room.id,checkIn:first,checkOut:dayKey(new Date(Date.parse(last+"T00:00:00Z")+DAY))});}} onRate={(room,first,last,price)=>{setRateSeed({roomId:room.id,first,last,price});setRadarMode(false);setHeatMode(false);setRateMode(true);setSelected(null);setDraft(null);}}/>:heatMode?<CalendarHeatMap rooms={visibleRooms} days={days} events={events} today={dayKey(today)} busy={bookingSaving||editSaving||bedSaving||isPending} onOpen={openOpsEvent} onBook={(room,date)=>{setSelected(null);setBookingError("");setDraftMode("BOOKING");setDraft({mode:"BOOKING",roomId:room.id,checkIn:date,checkOut:dayKey(new Date(Date.parse(date+"T00:00:00Z")+DAY))});}}/>:rateMode?<CalendarRateGrid rooms={visibleRooms} days={days} rates={rates} gridTemplate={gridTemplate} initialEditor={rateSeed}/>:<div className={"reservationMapScroll "+(mobileView==="agenda"?"hideMapOnMobile":"")} aria-busy={isPending} role="region" aria-label="Mapa de reservas por hospedagem e data" tabIndex={0}>
      <div className="reservationMapHeader" style={{gridTemplateColumns:gridTemplate}}>
        <div className="reservationMapRoomHeader">HOSPEDAGEM</div>
        {days.map(day=><div className={"reservationMapDayHead"+(dayKey(day)===dayKey(today)?" isToday":"")+(hoveredDay===dayKey(day)?" isHoveredDay":"")} key={dayKey(day)}>
          <small>{day.toLocaleDateString("pt-BR",{weekday:"short",timeZone:"UTC"}).replace(".","")}</small><b>{day.getUTCDate()}</b>
        </div>)}
      </div>

      {visibleUnassigned.length>0&&<div className="frontDeskRoomGroup"><div className="reservationMapRow frontDeskLanes" style={{gridTemplateColumns:gridTemplate,gridTemplateRows:"repeat("+visibleUnassigned.length+",minmax(38px,auto))"}}>
        <div className="reservationMapRoom" style={{gridColumn:1,gridRow:"1 / "+(visibleUnassigned.length+1)}}><small>BOOKING · CONFERÊNCIA</small><strong>Sem acomodação vinculada</strong><span>{visibleUnassigned.length} reservas · não bloqueiam inventário</span></div>
        {days.map((day,i)=><div key={dayKey(day)} className="reservationMapCell" style={{gridColumn:i+2,gridRow:"1 / "+(visibleUnassigned.length+1),pointerEvents:"none"}}/>)}
        {visibleUnassigned.map((e,i)=>{const start=Math.max(0,diffDays(new Date(e.start),rangeStart)),end=Math.min(days.length,diffDays(new Date(e.end),rangeStart));return end>start?<button type="button" key={e.id} className="reservationMapEvent isPendingRequest" style={{gridColumn:(start+2)+" / "+(end+2),gridRow:i+1}} onClick={()=>openOpsEvent(e)} title={(e.guest||e.title)+" · Booking · conferir acomodação"}><b>{e.guest||e.title}</b><small>Booking · vincular quarto</small></button>:null;})}
      </div></div>}
      {visibleRooms.length===0&&<div className="calendarEmptyState" role="status">Nenhuma hospedagem corresponde aos filtros. Limpe os filtros para voltar a visualizar o mapa.</div>}
      {visibleRooms.map(room=>{
        const roomEvents=visibleEvents.filter(event=>event.roomId===room.id).sort((a,b)=>a.start.localeCompare(b.start));
        const laneEnds:number[]=[];
        const lanes=new Map<string,number>();
        for(const event of roomEvents){
          const start=diffDays(new Date(event.start),rangeStart),end=diffDays(new Date(event.end),rangeStart);
          let lane=laneEnds.findIndex(last=>last<=start);
          if(lane<0)lane=laneEnds.length;
          laneEnds[lane]=end;lanes.set(event.id,lane+1);
        }
        const laneCount=Math.max(2,laneEnds.length);

        return <div key={room.id} className="frontDeskRoomGroup"><div className="reservationMapRow frontDeskLanes" style={{gridTemplateColumns:gridTemplate,gridTemplateRows:"repeat("+laneCount+",minmax(30px,auto))"}}>
          <div className="reservationMapRoom" style={{gridRow:"1 / "+(laneCount+1),gridColumn:1}}><small>{room.roomNumber||"UNIDADE"}</small><strong>{room.name}</strong><span>até {room.capacity} hóspede(s)</span>{room.sharedRoom&&<button type="button" className="adminSecondaryAction" aria-expanded={expandedHostels.includes(room.id)} onClick={()=>setExpandedHostels(old=>old.includes(room.id)?old.filter(id=>id!==room.id):[...old,room.id])}>{expandedHostels.includes(room.id)?"Recolher camas":"Ver "+room.bedCount+" camas"}</button>}{room.sharedRoom&&<button type="button" className="adminSecondaryAction" style={{marginTop:8,padding:"6px 9px",fontSize:11}} onClick={()=>{setDraftMode("BOOKING");setSelected(null);setMoveError("");setBookingError("");setDraft({mode:"BOOKING",roomId:room.id,checkIn:dayKey(rangeStart),checkOut:dayKey(new Date(rangeStart.getTime()+DAY))});}}>+ Nova reserva no hostel</button>}</div>

          {days.map((day,dayIndex)=>{
            const isOccupied=occupied(room.id,day);
            const dropAllowed=canDrop(room.id,day,dragging);
            const keyValue=room.id+"|"+dayKey(day);
            return <button
              type="button"
              key={dayKey(day)}
              style={{gridColumn:dayIndex+2,gridRow:"1 / "+(laneCount+1)}}
              className={"reservationMapCell reservationMapCellButton"+
                (showOnlyAvailable&&!isOccupied?" isAvailableHighlighted":"")+
                (selectionStart?.roomId===room.id&&selectionEnd&&dayKey(day)>=(selectionStart.date<selectionEnd?selectionStart.date:selectionEnd)&&dayKey(day)<=(selectionStart.date>selectionEnd?selectionStart.date:selectionEnd)?" isRangeSelecting":"")+
                (dayKey(day)===dayKey(today)?" isToday":"")+
                (isOccupied?" isOccupied":"")+
                (dropAllowed?" isDropAllowed":"")+
                (dropKey===keyValue?" isDropHover":"")
              }
              aria-disabled={isOccupied}
              aria-label={`${room.name}, ${dateLabel(day)}: ${isOccupied?"ocupado":"livre; criar "+(draftMode==="BOOKING"?"reserva":"bloqueio")}`}
              title={`${room.name} • ${dateLabel(day)} • ${isOccupied?"Ocupado":"Disponível"}`}
              onMouseDown={event=>{if(event.button===0&&!dragging&&!isOccupied){setSelectionStart({roomId:room.id,date:dayKey(day)});setSelectionEnd(dayKey(day));}}}
              onMouseUp={()=>{if(selectionStart)completeSelection(room.id,day);}}
              onMouseEnter={()=>{setHoveredDay(dayKey(day));if(selectionStart?.roomId===room.id)setSelectionEnd(dayKey(day));}}
              onMouseLeave={()=>setHoveredDay(null)}
              onFocus={()=>setHoveredDay(dayKey(day))}
              onBlur={()=>setHoveredDay(null)}
              onClick={()=>{if(!isOccupied&&!selectionStart&&!draft)startDraft(room.id,day);}}
              onDragOver={event=>{if(dropAllowed){event.preventDefault();setDropKey(keyValue);}}}
              onDragLeave={()=>{if(dropKey===keyValue)setDropKey("");}}
              onDrop={event=>{event.preventDefault();dropBooking(room.id,day);}}
            />;
          })}

          {roomEvents.map((event,index)=>{
            const start=Math.max(0,diffDays(new Date(event.start),rangeStart));
            const end=Math.min(days.length,diffDays(new Date(event.end),rangeStart));
            if(end<=start)return null;
            const draggable=event.kind==="BOOKING"&&event.status==="CONFIRMED"&&!event.bedAssignments?.length;
            return <button
              type="button"
              draggable={draggable}
              key={event.id}
              className={"reservationMapEvent "+eventClass(event)+(draggable?" isDraggable":"")}
              style={{gridColumn:(start+2)+" / "+(end+2),gridRow:String(lanes.get(event.id)||1)}}
              title={`${event.guest||event.title} • ${event.room} • ${new Date(event.start).toLocaleDateString("pt-BR",{timeZone:"UTC"})} a ${new Date(event.end).toLocaleDateString("pt-BR",{timeZone:"UTC"})}`}
              aria-label={`Abrir ${event.guest||event.title}, ${event.room}, ${eventStatusLabel(event)}`}
              aria-controls={selected?.id===event.id?"frontDeskReservationDrawer":undefined} aria-expanded={selected?.id===event.id}
              onDragStart={()=>{if(draggable){setDragging(event);setSelected(null);setDraft(null);}}}
              onDragEnd={()=>{setDragging(null);setDropKey("");}}
              onClick={()=>{setDraft(null);setEditError("");setSelected(event);}}
            >
              <b>{event.guest||event.title}</b>{event.bedAssignments?.length? <small>{event.bedAssignments.length} leitos atribuídos</small>:null}{event.bedNumber&&<small>Cama {event.bedNumber} • {event.bedLevel==="BAIXA"?"Baixa":event.bedLevel==="MEDIA"?"Média":"Alta"}</small>}<small>{event.kind==="BOOKING"?eventStatusLabel(event):event.source}</small>{event.kind==="BOOKING"&&event.finance&&!event.finance.mixedCurrency&&event.finance.paidCents>0&&<small className="calendarPaymentChip">{event.valueCents!==null&&event.finance.paidCents>=event.valueCents+event.finance.extrasCents?"Quitada":event.valueCents!==null&&event.finance.paidCents>=Math.ceil((event.valueCents+event.finance.extrasCents)/2)?"50% ou mais pago":"Parcial pago"}</small>}
            </button>;
          })}
        </div>
        {room.sharedRoom&&expandedHostels.includes(room.id)&&<section className="hostelTimeline" aria-label={"Ocupação por cama: "+room.name}>
          <p>Leitos físicos por noite. Reservas sem atribuição, holds e bloqueios exigem conferência.</p>
          {Array.from({length:room.bedCount},(_,index)=>{
            const number=Math.floor(index/3)+1,level=["BAIXA","MEDIA","ALTA"][index%3];
            const label=String(number).padStart(2,"0")+" · "+["Baixa","Média","Alta"][index%3];
            return <div key={number+":"+level} className="hostelTimelineRow" style={{gridTemplateColumns:gridTemplate}}>
              <strong>{label}</strong>
              {days.map(day=>{
                const date=dayKey(day);
                const entries=events.filter(e=>e.roomId===room.id&&e.start.slice(0,10)<=date&&e.end.slice(0,10)>date);
                const assigned=entries.filter(e=>e.kind==="BOOKING"&&eventHasBed(e,number,level));
                const pending=entries.some(e=>e.kind!=="BOOKING"||eventBeds(e).filter(key=>{const [n,l]=key.split(":");return Number(n)>0&&["BAIXA","MEDIA","ALTA"].includes(l)&&((Number(n)-1)*3+["BAIXA","MEDIA","ALTA"].indexOf(l)+1)<=room.bedCount;}).length<(e.guests||1));
                const full=entries.reduce((sum,e)=>sum+(e.kind==="BOOKING"?Math.max(1,e.guests||1):0),0)>=room.bedCount;
                const uncertain=pending||full;
                return <button type="button" key={date} className={"hostelTimelineCell "+(assigned.length?"hostelTaken":uncertain?"hostelReview":"hostelOpen")} aria-label={label+", "+dateLabel(day)+": "+(assigned.length>1?"Conflito de atribuição":assigned.length?"Ocupado":uncertain?"Conferir":"Sem atribuição")} title={assigned.map(e=>e.guest||e.title).join(" / ")|| (uncertain?"Conferir disponibilidade":"Sem atribuição")} onClick={()=>{if(assigned.length===1){setDraft(null);setSelected(assigned[0]);setEditError("");}else if(assigned.length>1){setMoveError("Há mais de uma reserva atribuída ao mesmo leito. Confira as reservas.");}else if(uncertain){setMoveError("Confira reservas sem atribuição, lotação ou bloqueios antes de escolher este leito.");}else{setDraftMode("BOOKING");setSelected(null);setBookingError("");setDraft({mode:"BOOKING",roomId:room.id,checkIn:date,checkOut:dayKey(new Date(day.getTime()+DAY)),preferredBed:number+":"+level});}}}>{assigned.length>1?"Conflito":assigned.length?"Ocup.":uncertain?"Conferir":"—"}</button>;
              })}
            </div>;
          })}
        </section>}
        </div>;
      })}
    </div>}

    {dragging&&<div className="calendarDragBanner"><b>Movendo {dragging.guest||dragging.title}</b><span>Solte em uma célula verde livre.</span></div>}

    {draft&&<aside key={drawerKey} ref={drawerRef} tabIndex={-1} role="region" aria-label="Nova reserva ou bloqueio" className="reservationDetail reservationDraft frontDeskDrawer">
      <div className="reservationDetailHead">
        <div><small>{draft.mode==="BOOKING"?"NOVA RESERVA":"NOVO BLOQUEIO"} / RECEPÇÃO</small><h2>{draft.mode==="BOOKING"?"Reserva direta":"Bloqueio operacional"}</h2><p>{rooms.find(room=>room.id===draft.roomId)?.name}</p></div>
        <button type="button" disabled={bookingSaving} onClick={()=>setDraft(null)}>Fechar</button>
      </div>

      {draft.mode==="BOOKING"?<form onSubmit={submitMapBooking} className="adminFormGrid cols3">
        <label>Hospedagem<select name="accommodationId" value={draftRoom||draft.roomId} onChange={e=>{setDraftRoom(e.target.value);setDraftBeds([])}} required>{rooms.map(room=><option key={room.id} value={room.id}>{room.roomNumber?room.roomNumber+" • ":""}{room.name}</option>)}</select></label>
        <label>Entrada<input name="checkIn" type="date" value={draftIn||draft.checkIn} onChange={e=>{setDraftIn(e.target.value);setDraftBeds([])}} required/></label>
        <label>Saída<input name="checkOut" type="date" value={draftOut||draft.checkOut} onChange={e=>{setDraftOut(e.target.value);setDraftBeds([])}} required/></label>
        <label className="span2">Nome do hóspede<input name="name" required autoComplete="name"/></label>
        <label>Hóspedes<input name="guests" type="number" min="1" max="50" value={draftGuests} onChange={e=>{setDraftGuests(Number(e.target.value));setDraftBeds([])}} required/></label>
        {rooms.find(r=>r.id===(draftRoom||draft.roomId))?.sharedRoom&&<div className="span2 hostelQuickPicker">
          <strong>Escolha os leitos ({draftBeds.length}/{draftGuests})</strong>
          <p>Selecione uma cama por hóspede ou deixe toda a atribuição pendente. O servidor valida a disponibilidade.</p>
          {draftIn>=initialDate&&draftOut<=dayKey(rangeEnd)&&draftIn<draftOut?<div className="hostelQuickGrid">{Array.from({length:rooms.find(r=>r.id===(draftRoom||draft.roomId))?.bedCount||0},(_,index)=>{
            const number=Math.floor(index/3)+1,level=["BAIXA","MEDIA","ALTA"][index%3],key=number+":"+level;
            const conflict=events.some(e=>e.roomId===(draftRoom||draft.roomId)&&e.start.slice(0,10)<draftOut&&e.end.slice(0,10)>draftIn&&(e.kind!=="BOOKING"||eventHasBed(e,number,level)));
            const chosen=draftBeds.includes(key);
            return <button type="button" key={key} disabled={conflict||(!chosen&&draftBeds.length>=draftGuests)||bookingSaving} aria-pressed={chosen} onClick={()=>setDraftBeds(old=>old.includes(key)?old.filter(b=>b!==key):old.length<draftGuests?[...old,key]:old)}>{String(number).padStart(2,"0")} · {["Baixa","Média","Alta"][index%3]}<small>{conflict?"Ocupado/bloqueado":chosen?"Selecionado":"A conferir"}</small></button>
          })}</div>:<p>Para consultar leitos, selecione datas dentro do período carregado.</p>}
          {draftBeds.map(key=><input key={key} type="hidden" name="bedKeys" value={key}/>)}
          {draftBeds.length>0&&draftBeds.length!==draftGuests&&<p role="status">Selecione os leitos restantes ou limpe a seleção.</p>}
          <button type="button" disabled={bookingSaving} onClick={()=>setDraftBeds([])}>Sem atribuição por enquanto</button>
        </div>}
        <label>Telefone / WhatsApp<input name="phone" required autoComplete="tel"/></label>
        <label>E-mail<input name="email" type="email" autoComplete="email"/></label>
        <label className="span2">Observação interna<input name="internalNotes" placeholder="Opcional"/></label>
        <div className="span2 calendarDraftQuote" aria-live="polite" aria-busy={draftQuoteLoading}>
          <div className="calendarDraftQuoteHead"><span>COTAÇÃO DO SITE</span><small>{activeDraftQuote?.available?"Disponibilidade consultada":"Validação na confirmação"}</small></div>
          {draftQuoteLoading?<p>Consultando diária atual…</p>:activeDraftQuote?.quote?<><div className="calendarDraftQuoteTotal"><strong>{money(activeDraftQuote.quote.totalCents,activeDraftQuote.quote.currency)}</strong><span>Valor total estimado</span></div>
            <div className="calendarDraftQuoteMeta"><span>{activeDraftQuote.quote.nights} noite(s)</span><span>{activeDraftQuote.quote.unitCount} {activeDraftQuote.quote.unitLabel}(s)</span><span>{money(activeDraftQuote.quote.averageNightCents,activeDraftQuote.quote.currency)} / noite</span></div>
            {activeDraftQuote.quote.discountCents>0&&<p>Descontos aplicados: {money(activeDraftQuote.quote.discountCents,activeDraftQuote.quote.currency)}</p>}
            {!activeDraftQuote.available&&<p className="calendarDraftQuoteWarn">O site sinaliza indisponibilidade. O servidor verificará o inventário novamente ao confirmar.</p>}
          </>:<p>{draftQuoteError||(quoteKey?"Sem tarifa vendável para este período ou quantidade.":"Selecione as datas e a quantidade de hóspedes.")}</p>}
          <small>Estimativa atual, sujeita à validação de tarifa e disponibilidade na confirmação.</small>
        </div>
        {bookingError&&<div className="span2 adminPageNote" role="alert">{bookingError}</div>}
        <button className="span2" disabled={bookingSaving||(draftBeds.length>0&&draftBeds.length!==draftGuests)}>{bookingSaving?"Validando reserva…":"Validar e confirmar reserva"}</button>
      </form>:<form action={createManualBlock} className="adminFormGrid cols3">
        <label>Hospedagem<select name="accommodationId" defaultValue={draft.roomId} required>{rooms.map(room=><option key={room.id} value={room.id}>{room.roomNumber?room.roomNumber+" • ":""}{room.name}</option>)}</select></label>
        <label>Início<input name="startsAt" type="date" defaultValue={draft.checkIn} required/></label>
        <label>Fim<input name="endsAt" type="date" defaultValue={draft.checkOut} required/></label>
        <label className="span2">Motivo<input name="reason" required maxLength={160} placeholder="Manutenção, uso interno, interdição..."/></label>
        <label className="span2">Observações<input name="notes" maxLength={1500}/></label>
        <button className="span2">Criar bloqueio</button>
      </form>}
    </aside>}

    {selected&&<aside key={drawerKey} ref={drawerRef} tabIndex={-1} role="region" aria-label="Detalhes da reserva" id="frontDeskReservationDrawer" className="reservationDetail reservationDetail50 frontDeskDrawer">
      <div className="reservationDetailHead">
        <div><small>{eventStatusLabel(selected)} • {selected.source}</small><h2>{selected.guest||selected.title}</h2><p>{selected.room} • {selected.source}</p></div>
        <button type="button" disabled={editSaving||bedSaving} onClick={()=>setSelected(null)}>Fechar</button>
      </div>

      <div className="reservationDetailGrid">
        <div><small>Entrada / início</small><b>{new Date(selected.start).toLocaleDateString("pt-BR",{timeZone:"UTC"})}</b></div>
        <div><small>Saída / fim</small><b>{new Date(selected.end).toLocaleDateString("pt-BR",{timeZone:"UTC"})}</b></div>
        <div><small>Hóspedes</small><b>{selected.guests??"—"}</b></div>
        <div><small>Valor</small><b>{money(selected.valueCents,selected.currency)||"—"}</b></div>
      </div>

      {selected.kind==="BOOKING"&&selected.finance&&<CalendarFinanceSnapshot event={events.find(e=>e.id===selected.id)||pendingEvents.find(e=>e.id===selected.id)||selected}/>}
      {selected.kind==="BOOKING"&&["NEW","CONTACTED","CONFIRMED","CHECKED_IN"].includes(selected.status)&&<CalendarPaymentEntry key={selected.id} event={events.find(e=>e.id===selected.id)||pendingEvents.find(e=>e.id===selected.id)||selected}/>}
      {selected.kind==="BOOKING"&&["NEW","CONTACTED"].includes(selected.status)&&<div className="adminPageNote">{selected.source==="BOOKING_FILE"?"Reserva ativa na origem, pendente de validação no PMS.":"Solicitação pendente:"} Não bloqueia disponibilidade. Confirme individualmente na ficha após revisar os dados e a disponibilidade. <Link href={"/admin/reservas/"+selected.entityId}>Abrir ficha →</Link></div>}
      {selected.bedNumber&&<div className="adminPageNote">Cama {selected.bedNumber} • {selected.bedLevel==="BAIXA"?"Baixa":selected.bedLevel==="MEDIA"?"Média":"Alta"}</div>}
      {selected.bedAssignments?.length?<div className="adminPageNote"><strong>Leitos do grupo</strong><p>{selected.bedAssignments.map(b=>"Triliche "+b.bedNumber+" · "+b.bedLevel).join(" / ")}</p></div>:null}
      {selected.notes&&<div className="adminPageNote">{selected.notes}</div>}
      {selected.kind==="BOOKING"&&selectedRoom?.sharedRoom&&["CONFIRMED","CHECKED_IN"].includes(selected.status)&&<section className="hostelQuickPicker">
        <h3>Gerenciar leitos ({moveBeds.length}/{selected.guests||1})</h3>
        <p>As camas atuais começam selecionadas. Desmarque as que deseja liberar e escolha as substitutas. Nenhuma alteração será feita até confirmar.</p>
        {selected.start.slice(0,10)<initialDate||selected.end.slice(0,10)>dayKey(rangeEnd)?<p>Parte da estadia está fora do período visível. O servidor conferirá todas as noites.</p>:null}
        <div className="hostelQuickGrid">{Array.from({length:selectedRoom.bedCount},(_,index)=>{
          const number=Math.floor(index/3)+1,level=["BAIXA","MEDIA","ALTA"][index%3],key=number+":"+level;
          const mine=eventHasBed(selected,number,level);
          const chosen=moveBeds.includes(key);
          const conflict=events.some(e=>e.id!==selected.id&&e.roomId===selected.roomId&&e.kind==="BOOKING"&&eventHasBed(e,number,level)&&e.start.slice(0,10)<selected.end.slice(0,10)&&e.end.slice(0,10)>selected.start.slice(0,10));
          return <button type="button" key={key} disabled={(!chosen&&(conflict||moveBeds.length>=(selected.guests||1)))||bedSaving||editSaving} aria-pressed={chosen} onClick={()=>{setMoveBeds(old=>old.includes(key)?old.filter(b=>b!==key):old.length<(selected.guests||1)?[...old,key]:old);setBedError("");}}>{String(number).padStart(2,"0")} · {["Baixa","Média","Alta"][index%3]}<small>{conflict?"Conflito":chosen?(mine?"Atual · manter":"Selecionado"):mine?"Liberar":"A conferir"}</small></button>
        })}</div>
        {bedError&&<p role="alert">{bedError}</p>}
        {moveBeds.length!==selected.guests&&<p role="status">Selecione exatamente {selected.guests} leito(s) para confirmar.</p>}
        <button type="button" disabled={bedSaving||editSaving} onClick={()=>setMoveBeds([])}>Limpar seleção</button>
        <button type="button" className="adminPrimaryAction" disabled={moveBeds.length!==selected.guests||bedSaving||editSaving||isPending} onClick={submitBedChange}>{bedSaving?"Validando leitos…":"Confirmar leitos"}</button>
      </section>}

      {selected.kind==="BOOKING"&&<div className="calendarQuickCommands">
        <Link className="highlight" href={"/admin/reservas/"+selected.entityId}>Abrir ficha completa →</Link>
        {selected.status==="CONFIRMED"&&<Link href={"/admin/reservas/"+selected.entityId}>Preparar check-in</Link>}
        {selected.status==="CONFIRMED"&&<form action={calendarPmsAction} onSubmit={event=>{if(!window.confirm("Marcar esta reserva como não compareceu?"))event.preventDefault();}}><input type="hidden" name="id" value={selected.entityId}/><input type="hidden" name="action" value="NO_SHOW"/><button>No-show</button></form>}
        {selected.status==="CHECKED_IN"&&<form action={calendarPmsAction} onSubmit={event=>{if(!window.confirm("Confirmar check-out desta hospedagem?"))event.preventDefault();}}><input type="hidden" name="id" value={selected.entityId}/><input type="hidden" name="action" value="CHECK_OUT"/><button className="highlight">Check-out</button></form>}
        {selected.status==="CONFIRMED"&&<form action={calendarBookingStatus} onSubmit={event=>{if(!window.confirm("Cancelar esta reserva?"))event.preventDefault();}}><input type="hidden" name="id" value={selected.entityId}/><input type="hidden" name="status" value="CANCELLED"/><button className="danger">Cancelar reserva</button></form>}
      </div>}

      {selected.kind==="BOOKING"&&selected.status==="CONFIRMED"&&<form onSubmit={submitQuickMove} className="adminFormGrid cols3 calendarMoveForm">
        <div className="span2 calendarQuickEditHeading"><strong>✦ Edição rápida no calendário</strong><small>{selected.bedAssignments?.length?"Altere as datas mantendo todos os leitos. Se alguma cama estiver ocupada, nenhuma alteração será salva. A tarifa será recalculada.":"Altere a hospedagem ou as datas sem sair do mapa. O servidor valida conflitos e recalcula a tarifa antes de salvar."}</small></div>
        <label>Hospedagem<select name="accommodationId" defaultValue={selected.roomId} required>{rooms.filter(room=>!selected.bedAssignments?.length||room.id===selected.roomId).map(room=><option key={room.id} value={room.id}>{room.roomNumber?room.roomNumber+" • ":""}{room.name}</option>)}</select></label>
        <label>Nova entrada<input name="checkIn" type="date" required defaultValue={selected.start.slice(0,10)}/></label>
        <label>Nova saída<input name="checkOut" type="date" required defaultValue={selected.end.slice(0,10)}/></label>
        <input type="hidden" name="id" value={selected.entityId}/>
        {editError&&<div className="span2 adminPageNote" role="alert">{editError}</div>}
        <button className="span2" disabled={editSaving||bedSaving||isPending}>{editSaving?"Validando disponibilidade…":"Salvar alteração no calendário"}</button>
      </form>}

      {selected.kind==="MANUAL"&&<form action={deleteManualBlock} onSubmit={event=>{if(!window.confirm("Remover este bloqueio de disponibilidade?"))event.preventDefault();}} style={{marginTop:18}}><input type="hidden" name="id" value={selected.entityId}/><button className="danger">Remover bloqueio manual</button></form>}
    </aside>}
  </section>;
}


type CalendarRate={date:string;roomId:string;cents:number;manual:boolean};
function CalendarRateGrid({rooms,days,rates,initialEditor=null}:{rooms:Room[];days:Date[];rates:CalendarRate[];gridTemplate:string;initialEditor?:{roomId:string;first:string;last:string;price:string}|null}){
  const router=useRouter();
  const [editor,setEditor]=useState<{roomId:string;first:string;last:string;price:string}|null>(initialEditor);
  const [saving,setSaving]=useState(false);
  const [feedback,setFeedback]=useState<{ok:boolean;message:string}|null>(null);
  const [confirmed,setConfirmed]=useState(false);
  const [restoring,setRestoring]=useState(false);
  const [saved,setSaved]=useState<Record<string,number>>({});
  const priceRef=useRef<HTMLInputElement>(null);
  const anchor=useRef<{roomId:string;date:string}|null>(initialEditor?{roomId:initialEditor.roomId,date:initialEditor.first}:null);
  useEffect(()=>{if(initialEditor){priceRef.current?.focus({preventScroll:true});priceRef.current?.select();}},[initialEditor]);
  const rateMap=useMemo(()=>new Map(rates.map(r=>[r.roomId+"|"+r.date,r])),[rates]);
  useEffect(()=>{setSaved({});},[rates]);
  const selected=rooms.find(r=>r.id===editor?.roomId);
  const getRate=(roomId:string,date:string)=>{const key=roomId+"|"+date;return saved[key]!==undefined?{date,roomId,cents:saved[key],manual:true}:rateMap.get(key)};
  const dayLabel=(date:string)=>new Date(date+"T12:00:00Z").toLocaleDateString("pt-BR",{day:"2-digit",month:"2-digit",timeZone:"UTC"});
  const shiftDay=(date:string,n:number)=>dayKey(new Date(Date.parse(date+"T00:00:00Z")+n*DAY));
  const count=editor&&editor.first&&editor.last?Math.round((Date.parse(editor.last+"T00:00:00Z")-Date.parse(editor.first+"T00:00:00Z"))/DAY)+1:0;
  const raw=editor?.price.trim().replace(",",".")||"";
  const cents=Math.round(Number(raw)*100);
  const base=selected?.priceCents;
  const unusual=Boolean(base&&cents>0&&(cents>base*3||cents<base/3));
  const valid=Boolean(editor&&selected&&count>=1&&count<=31&&/^\d+(?:\.\d{1,2})?$/.test(raw)&&Number.isSafeInteger(cents)&&cents>=100&&cents<=100000000);
  const hasManual=Boolean(editor&&Array.from({length:Math.max(0,Math.min(count,31))},(_,i)=>getRate(editor.roomId,shiftDay(editor.first,i))).some(r=>r?.manual));
  const open=(room:Room,date:string,extend=false)=>{
    if(saving)return;
    setFeedback(null);setConfirmed(false);setRestoring(false);
    if(extend&&anchor.current?.roomId===room.id&&editor?.roomId===room.id){
      const first=anchor.current.date<date?anchor.current.date:date,last=anchor.current.date>date?anchor.current.date:date;
      setEditor({...editor,first,last});
    }else{
      anchor.current={roomId:room.id,date};
      const r=getRate(room.id,date);setEditor({roomId:room.id,first:date,last:date,price:r?String(r.cents/100).replace(".",","):""});
    }
    requestAnimationFrame(()=>{priceRef.current?.focus({preventScroll:true});priceRef.current?.select();});
  };
  const close=()=>{if(!saving){setEditor(null);setRestoring(false);setConfirmed(false);anchor.current=null;}};
  useEffect(()=>{if(!editor)return;const onKey=(e:KeyboardEvent)=>{if(e.key==="Escape"&&!saving){setEditor(null);setRestoring(false);setConfirmed(false);anchor.current=null;}};document.addEventListener("keydown",onKey);return ()=>document.removeEventListener("keydown",onKey);},[editor,saving]);
  async function save(operation:"save"|"remove"){
    if(!editor||saving||!selected||count<1||count>31)return;
    if(operation==="save"&&(!valid||(unusual&&!confirmed)))return;
    if(operation==="remove"&&!restoring){setRestoring(true);return;}
    const f=new FormData();f.set("accommodationId",editor.roomId);f.set("startsAt",editor.first);f.set("endsAt",editor.last);f.set("price",raw);f.set("operation",operation);
    if(confirmed)f.set("confirmUnusual","on");
    setSaving(true);setFeedback(null);
    try{
      const result=await saveCalendarNightlyRate(f);setFeedback(result);
      if(result.ok){
        if(operation==="save"){const updates:Record<string,number>={};for(let i=0;i<count;i++)updates[editor.roomId+"|"+shiftDay(editor.first,i)]=cents;setSaved(old=>({...old,...updates}));}
        setEditor(null);setRestoring(false);setConfirmed(false);anchor.current=null;router.refresh();
      }
    }catch{setFeedback({ok:false,message:"Falha ao salvar. Tente novamente."});}finally{setSaving(false);}
  }
  const template="minmax(155px,190px) repeat("+days.length+", minmax(64px,1fr))";
  return <div className="calendarRateSurface calendarRateQuickSurface">
    <div className="calendarRateIntro"><div><strong>Editar preços rapidamente</strong><p>Clique no valor, digite a nova diária e pressione Enter. Shift + clique seleciona várias noites do mesmo quarto.</p></div><span><i/> Preço definido no calendário</span></div>
    {feedback&&<p role={feedback.ok?"status":"alert"} className={"calendarRateFeedback "+(feedback.ok?"ok":"error")}>{feedback.message}</p>}
    {editor&&selected&&<form className="calendarRateQuickEditor" aria-label="Edição rápida de diária" onSubmit={e=>{e.preventDefault();void save("save");}}>
      <div className="calendarRateQuickTop"><div><small>EDITANDO TARIFA</small><strong>{selected.name}</strong><span>{dayLabel(editor.first)}{editor.first!==editor.last?" – "+dayLabel(editor.last):""} · {count} diária(s) · por {selected.sharedRoom?"cama":"quarto"}</span></div><button type="button" className="calendarRateClose" disabled={saving} onClick={close} aria-label="Fechar edição">✕</button></div>
      <div className="calendarRateQuickControls">
        <label className="calendarRateAmount">Nova diária <span><b>R$</b><input ref={priceRef} aria-label="Nova diária em reais" inputMode="decimal" required value={editor.price} onChange={e=>{setEditor({...editor,price:e.target.value});setConfirmed(false);setRestoring(false);}} disabled={saving}/></span></label>
        <div className="calendarRatePeriods"><small>Aplicar por</small><div>{[1,2,3,7,15,31].map(n=><button key={n} type="button" disabled={saving} aria-pressed={count===n} onClick={()=>{setEditor({...editor,last:shiftDay(editor.first,n-1)});setConfirmed(false);setRestoring(false);}}>{n===1?"1 dia":n+" dias"}</button>)}</div></div>
        <label>Até (inclusive)<input type="date" min={editor.first} max={shiftDay(editor.first,30)} value={editor.last} disabled={saving} onChange={e=>{setEditor({...editor,last:e.target.value});setConfirmed(false);setRestoring(false);}}/></label>
        <button type="submit" className="calendarRateSave" disabled={saving||!valid||(unusual&&!confirmed)}>{saving?"Salvando…":"Salvar no site"}</button>
      </div>
      {unusual&&<label className="calendarRateUnusual"><input type="checkbox" checked={confirmed} disabled={saving} onChange={e=>setConfirmed(e.target.checked)}/> Conferi o valor, pois difere muito da tarifa base.</label>}
      <div className="calendarRateQuickFoot"><span>Novas cotações do site · antes de promoções · reservas existentes não mudam. A diária fixa substitui ajustes dinâmicos e adicional por hóspede nas noites escolhidas.</span>{hasManual&&<button type="button" className="calendarRateUndo" disabled={saving} onClick={()=>void save("remove")}>{restoring?"Confirmar restauração":"Restaurar tarifa"}</button>}</div>
    </form>}
    <div className="reservationMapScroll calendarRateScroll" role="region" aria-label="Tarifas por hospedagem e data" tabIndex={0}>
      <div className="reservationMapHeader" style={{gridTemplateColumns:template}}><div className="reservationMapRoomHeader">HOSPEDAGEM</div>{days.map(day=><div className="reservationMapDayHead" key={dayKey(day)}><small>{day.toLocaleDateString("pt-BR",{weekday:"short",timeZone:"UTC"})}</small><b>{day.getUTCDate()}</b></div>)}</div>
      {rooms.map(room=><div className="calendarRateRow" key={room.id} style={{gridTemplateColumns:template}}><div className="reservationMapRoom"><strong>{room.name}</strong><span>{room.sharedRoom?"Por cama":"Por quarto"}</span></div>{days.map(day=>{const date=dayKey(day),rate=getRate(room.id,date),active=editor?.roomId===room.id&&date>=editor.first&&date<=editor.last;return <button type="button" key={date} disabled={saving} className={"calendarRateCell "+(rate?.manual?"isManualRate ":"")+(active?"isRateSelected":"")} aria-pressed={active} onClick={e=>open(room,date,e.shiftKey)} title={"Editar diária de "+room.name+" em "+date} aria-label={"Editar diária de "+room.name+" em "+date+": "+(rate?money(rate.cents,"BRL"):"sem preço")}><b>{rate?(rate.cents/100).toLocaleString("pt-BR",{minimumFractionDigits:0,maximumFractionDigits:2}):"—"}</b><small>{rate?.manual?"EDITADA":"R$"}</small></button>})}</div>)}
      {!rooms.length&&<p className="calendarRateFeedback">Nenhuma hospedagem encontrada.</p>}
    </div>
    <p className="calendarRateDisclaimer">Valores de referência por unidade, antes de descontos e regras condicionais. Restrições de disponibilidade e estadia mínima continuam válidas.</p>
  </div>;
}


type HeatCell={room:Room;date:string;total:number;reserved:number;blocked:number;free:number;events:Event[]};
function CalendarHeatMap({rooms,days,events,today,busy,onOpen,onBook}:{rooms:Room[];days:Date[];events:Event[];today:string;busy:boolean;onOpen:(event:Event)=>void;onBook:(room:Room,date:string)=>void}){
  const [selection,setSelection]=useState<{date:string;roomId:string|null}|null>(null);
  const [unitFilter,setUnitFilter]=useState<"all"|"private"|"shared">("all");
  const filtered=useMemo(()=>rooms.filter(room=>unitFilter==="all"||(unitFilter==="shared"?room.sharedRoom:!room.sharedRoom)),[rooms,unitFilter]);
  const report=useMemo(()=>{
    const byRoom=new Map<string,Event[]>();
    for(const e of events){const list=byRoom.get(e.roomId)||[];list.push(e);byRoom.set(e.roomId,list);}
    const rows=filtered.map(room=>{
      const relevant=byRoom.get(room.id)||[];
      return {room,cells:days.map(day=>{
        const date=dayKey(day),entries=relevant.filter(e=>e.start.slice(0,10)<=date&&e.end.slice(0,10)>date);
        const total=room.sharedRoom?Math.max(0,room.bedCount):1;
        const bookings=entries.filter(e=>e.kind==="BOOKING");
        const reserved=Math.min(total,room.sharedRoom?bookings.reduce((n,e)=>n+Math.max(1,e.guests||1),0):bookings.length?1:0);
        const blocked=entries.some(e=>e.kind!=="BOOKING")?total-reserved:0;
        return {room,date,total,reserved,blocked,free:Math.max(0,total-reserved-blocked),events:entries} satisfies HeatCell;
      })};
    });
    const totals=days.map((day,i)=>rows.reduce((sum,row)=>{const cell=row.cells[i];return {date:sum.date,total:sum.total+cell.total,reserved:sum.reserved+cell.reserved,blocked:sum.blocked+cell.blocked,free:sum.free+cell.free}},{date:dayKey(day),total:0,reserved:0,blocked:0,free:0}));
    return {rows,totals};
  },[filtered,days,events]);
  const selectedDate=selection&&report.totals.some(d=>d.date===selection.date)?selection.date:report.totals[0]?.date;
  const chosenRoom=selection?.roomId&&filtered.some(r=>r.id===selection.roomId)?selection.roomId:null;
  const detail=report.rows.flatMap(row=>row.cells.filter(c=>c.date===selectedDate&&(!chosenRoom||c.room.id===chosenRoom)));
  const summary=report.totals.find(d=>d.date===selectedDate);
  const sums=report.totals.reduce((sum,d)=>({total:sum.total+d.total,reserved:sum.reserved+d.reserved,blocked:sum.blocked+d.blocked,free:sum.free+d.free}),{total:0,reserved:0,blocked:0,free:0});
  const percentage=(n:number,t:number)=>t?Math.round(n*100/t):0;
  const fullDays=report.totals.filter(d=>d.total>0&&d.free===0).length;
  const lowDays=report.totals.filter(d=>d.total>0&&percentage(d.free,d.total)>=50).length;
  const color=(cell:{total:number;reserved:number;blocked:number;free:number})=>{
    if(!cell.total)return "heatUnknown";
    if(cell.blocked&&cell.free===0&&cell.reserved===0)return "heatBlocked";
    if(!cell.free)return "heatFull";
    const pct=percentage(cell.reserved+cell.blocked,cell.total);
    return pct>=75?"heatHigh":pct>=40?"heatMedium":pct>0?"heatLow":"heatFree";
  };
  const label=(date:string)=>new Date(date+"T12:00:00Z").toLocaleDateString("pt-BR",{day:"2-digit",month:"2-digit",timeZone:"UTC"});
  const template="minmax(155px,190px) repeat("+days.length+", minmax(62px,1fr))";
  return <div className="calendarHeatSurface">
    <div className="calendarHeatIntro"><div><small>INTELIGÊNCIA DE INVENTÁRIO</small><h2>Mapa de calor</h2><p>Veja a pressão de disponibilidade por noite. Cada suíte conta como uma unidade e cada leito como uma unidade no hostel.</p></div><div className="calendarHeatFilters" role="group" aria-label="Tipo de hospedagem">{([{key:"all",label:"Todas"},{key:"private",label:"Suítes"},{key:"shared",label:"Hostel"}] as const).map(x=><button key={x.key} type="button" aria-pressed={unitFilter===x.key} onClick={()=>{setUnitFilter(x.key);setSelection(null);}}>{x.label}</button>)}</div></div>
    <div className="calendarHeatStats"><div><small>Reservado no período</small><strong>{percentage(sums.reserved,sums.total)}%</strong><span>{sums.reserved} unidades-noite</span></div><div><small>Indisponível / bloqueado</small><strong>{percentage(sums.blocked,sums.total)}%</strong><span>{sums.blocked} unidades-noite</span></div><div><small>Capacidade livre</small><strong>{percentage(sums.free,sums.total)}%</strong><span>{sums.free} unidades-noite</span></div><div><small>Lotação no período</small><strong>{fullDays}</strong><span>dia(s) sem capacidade livre</span></div><div><small>Oportunidades</small><strong>{lowDays}</strong><span>dia(s) com pelo menos 50% livre</span></div></div>
    <div className="calendarHeatLegend"><span className="heatFree">Livre</span><span className="heatLow">Baixa pressão</span><span className="heatMedium">Média</span><span className="heatHigh">Alta</span><span className="heatFull">Lotado</span><span className="heatBlocked">Bloqueado</span></div>
    <div className="reservationMapScroll calendarHeatScroll" role="region" aria-label="Mapa de calor diário por hospedagem" tabIndex={0}>
      <div className="reservationMapHeader" style={{gridTemplateColumns:template}}><div className="reservationMapRoomHeader">HOSPEDAGEM</div>{days.map(day=>{const date=dayKey(day);return <div className={"reservationMapDayHead"+(date===today?" isToday":"")} key={date}><small>{day.toLocaleDateString("pt-BR",{weekday:"short",timeZone:"UTC"})}</small><b>{day.getUTCDate()}</b></div>})}</div>
      <div className="calendarHeatRow calendarHeatTotal" style={{gridTemplateColumns:template}}><div className="reservationMapRoom"><strong>Total diário</strong><span>Capacidade usada</span></div>{report.totals.map(day=><button type="button" key={day.date} className={"calendarHeatCell "+color(day)} aria-pressed={selectedDate===day.date&&!chosenRoom} aria-label={label(day.date)+": "+day.free+" de "+day.total+" unidades livres"} onClick={()=>setSelection({date:day.date,roomId:null})}><strong>{day.total?percentage(day.reserved+day.blocked,day.total)+"%":"—"}</strong><small>{day.free} livre(s)</small></button>)}</div>
      {report.rows.map(row=><div className="calendarHeatRow" style={{gridTemplateColumns:template}} key={row.room.id}><div className="reservationMapRoom"><strong>{row.room.name}</strong><span>{row.room.sharedRoom?"Por leito":"Por suíte"}</span></div>{row.cells.map(cell=><button type="button" key={cell.date} className={"calendarHeatCell "+color(cell)} aria-pressed={chosenRoom===row.room.id&&selectedDate===cell.date} aria-label={row.room.name+", "+label(cell.date)+": "+cell.free+" de "+cell.total+" livres, "+cell.reserved+" reservadas, "+cell.blocked+" bloqueadas"} onClick={()=>setSelection({date:cell.date,roomId:row.room.id})}><strong>{cell.total?cell.free+"/"+cell.total:"—"}</strong><small>{cell.blocked?"Bloq.":cell.free===0?"Lotado":"Livre(s)"}</small></button>)}</div>)}
      {!report.rows.length&&<p className="calendarRateDisclaimer">Nenhuma hospedagem corresponde aos filtros.</p>}
    </div>
    {summary&&<div className="calendarHeatDetail"><div className="calendarHeatDetailHead"><div><small>RAIO-X DA DATA</small><strong>{label(summary.date)} · {chosenRoom?filtered.find(r=>r.id===chosenRoom)?.name:"Todas as hospedagens"}</strong></div>{chosenRoom&&<button type="button" onClick={()=>setSelection({date:summary.date,roomId:null})}>Ver todas</button>}</div>
      {detail.map(cell=><div className="calendarHeatDetailRow" key={cell.room.id}><div><strong>{cell.room.name}</strong><small>{cell.free} livre(s) · {cell.reserved} reservada(s) · {cell.blocked} bloqueada(s)</small><div className="calendarHeatCapacity"><i style={{width:percentage(cell.reserved,cell.total)+"%"}}/><i style={{width:percentage(cell.blocked,cell.total)+"%"}}/></div></div><div className="calendarHeatActions">{cell.events.map(e=><button type="button" disabled={busy} key={e.id} onClick={()=>onOpen(e)}>{e.guest||e.title} ↗</button>)}{cell.free>0&&cell.date>=today&&<button type="button" disabled={busy} className="calendarHeatBook" onClick={()=>onBook(cell.room,cell.date)}>+ Reservar</button>}</div></div>)}
    </div>}
    <p className="calendarRateDisclaimer">Estimativa baseada em reservas ativas, holds e bloqueios do mapa. Um bloqueio externo em hostel é tratado de forma conservadora como indisponibilidade da capacidade restante. Não representa previsão de faturamento ou garantia de venda; o servidor valida disponibilidade e restrições na confirmação.</p>
  </div>;
}


type RadarWindow={room:Room;first:string;last:string;nights:number;minimumFree:number;unitNights:number;referenceCents:number;knownUnitNights:number;firstRate:number|null;gap:boolean};
function CalendarRevenueRadar({rooms,days,events,rates,today,busy,onBook,onRate}:{rooms:Room[];days:Date[];events:Event[];rates:CalendarRate[];today:string;busy:boolean;onBook:(room:Room,first:string,last:string)=>void;onRate:(room:Room,first:string,last:string,price:string)=>void}){
  const [kind,setKind]=useState<"all"|"private"|"shared">("all");
  const [sort,setSort]=useState<"date"|"capacity"|"reference">("date");
  const [minNights,setMinNights]=useState(1);
  const [onlyGaps,setOnlyGaps]=useState(false);
  const [limit,setLimit]=useState(12);
  const report=useMemo(()=>{
    const dates=days.map(dayKey).filter(d=>d>=today);
    const byRoom=new Map<string,Event[]>();
    for(const e of events){const list=byRoom.get(e.roomId)||[];list.push(e);byRoom.set(e.roomId,list);}
    const priceMap=new Map(rates.map(rate=>[rate.roomId+"|"+rate.date,rate.cents]));
    const windows:RadarWindow[]=[];
    for(const room of rooms.filter(r=>kind==="all"||(kind==="shared"?r.sharedRoom:!r.sharedRoom))){
      const total=room.sharedRoom?Math.max(0,room.bedCount):1;
      const relevant=byRoom.get(room.id)||[];
      const inventory=dates.map(date=>{
        const active=relevant.filter(e=>e.start.slice(0,10)<=date&&e.end.slice(0,10)>date);
        const reserved=active.filter(e=>e.kind==="BOOKING");
        const free=active.some(e=>e.kind!=="BOOKING")?0:Math.max(0,total-(room.sharedRoom?reserved.reduce((sum,e)=>sum+Math.max(1,e.guests||1),0):reserved.length?1:0));
        const rate=priceMap.get(room.id+"|"+date)??null;
        return {date,free,rate};
      });
      for(let i=0;i<inventory.length;){
        if(inventory[i].free===0){i++;continue;}
        const start=i;while(i<inventory.length&&inventory[i].free>0)i++;
        const slice=inventory.slice(start,i);
        windows.push({room,first:slice[0].date,last:slice[slice.length-1].date,nights:slice.length,minimumFree:Math.min(...slice.map(x=>x.free)),unitNights:slice.reduce((sum,x)=>sum+x.free,0),referenceCents:slice.reduce((sum,x)=>sum+(x.rate??0)*x.free,0),knownUnitNights:slice.reduce((sum,x)=>sum+(x.rate===null?0:x.free),0),firstRate:slice[0].rate,gap:slice.length<=2&&start>0&&i<inventory.length&&inventory[start-1].free===0&&inventory[i].free===0});
      }
    }
    return {windows,dates};
  },[rooms,days,events,rates,today,kind]);
  const shown=useMemo(()=>report.windows.filter(w=>w.nights>=minNights&&(!onlyGaps||w.gap)).sort((a,b)=>sort==="capacity"?b.unitNights-a.unitNights||a.first.localeCompare(b.first):sort==="reference"?b.referenceCents-a.referenceCents||a.first.localeCompare(b.first):a.first.localeCompare(b.first)||b.unitNights-a.unitNights),[report,sort,minNights,onlyGaps]);
  const totals=shown.reduce((s,w)=>({units:s.units+w.unitNights,reference:s.reference+w.referenceCents,known:s.known+w.knownUnitNights,gaps:s.gaps+Number(w.gap)}),{units:0,reference:0,known:0,gaps:0});
  const dateLabel=(date:string)=>new Date(date+"T12:00:00Z").toLocaleDateString("pt-BR",{day:"2-digit",month:"2-digit",timeZone:"UTC"});
  const checkout=(date:string)=>dayKey(new Date(Date.parse(date+"T00:00:00Z")+DAY));
  return <div className="calendarRadarSurface">
    <div className="calendarRadarHeader"><div><small>REVENUE INTELLIGENCE</small><h2>Radar de oportunidades</h2><p>Encontre janelas livres dentro das datas carregadas e transforme disponibilidade em ações comerciais.</p></div><span className="calendarRadarLive">● Análise do inventário atual</span></div>
    <div className="calendarRadarStats"><div><small>Janelas disponíveis</small><strong>{shown.length}</strong><span>períodos sem interrupção</span></div><div><small>Capacidade comercial</small><strong>{totals.units}</strong><span>unidades-noite livres</span></div><div><small>Valor de referência</small><strong>{totals.known?money(totals.reference,"BRL"):"—"}</strong><span>{totals.known}/{totals.units} unidades-noite com preço</span></div><div><small>Lacunas curtas</small><strong>{totals.gaps}</strong><span>1–2 noites entre dias indisponíveis</span></div></div>
    <div className="calendarRadarFilters"><div role="group" aria-label="Tipo de acomodação">{([{key:"all",label:"Todas"},{key:"private",label:"Suítes"},{key:"shared",label:"Hostel"}] as const).map(x=><button type="button" key={x.key} aria-pressed={kind===x.key} onClick={()=>{setKind(x.key);setLimit(12);}}>{x.label}</button>)}</div><label>Mínimo de noites<select value={minNights} onChange={e=>{setMinNights(Number(e.target.value));setLimit(12);}}>{[1,2,3,5,7].map(n=><option key={n} value={n}>{n}+</option>)}</select></label><label>Ordenar por<select value={sort} onChange={e=>setSort(e.target.value as typeof sort)}><option value="date">Data mais próxima</option><option value="capacity">Maior capacidade livre</option><option value="reference">Maior valor de referência</option></select></label><label className="calendarRadarCheck"><input type="checkbox" checked={onlyGaps} onChange={e=>{setOnlyGaps(e.target.checked);setLimit(12);}}/> Apenas lacunas curtas</label></div>
    <CalendarSmartPricing rooms={rooms} days={days} events={events} rates={rates} today={today} busy={busy} kind={kind} onRate={onRate}/>
    <div className="calendarRadarList">
      {shown.slice(0,limit).map(w=><article className="calendarRadarItem" key={w.room.id+"|"+w.first}><div className="calendarRadarIdentity"><div><small>{w.room.sharedRoom?"HOSTEL · LEITOS":"SUÍTE · QUARTO"}</small><strong>{w.room.name}</strong></div>{w.gap&&<span className="calendarRadarGap">Lacuna curta</span>}<span>{dateLabel(w.first)} → {dateLabel(checkout(w.last))} · {w.nights} noite(s)</span></div><div className="calendarRadarNumbers"><div><small>Capacidade mínima / noite</small><b>{w.minimumFree} {w.room.sharedRoom?"leito(s)":"quarto"}</b></div><div><small>Diária inicial de referência</small><b>{w.firstRate!==null?money(w.firstRate,"BRL"):"Sem tarifa"}</b></div><div><small>Valor bruto de referência</small><b>{w.knownUnitNights?money(w.referenceCents,"BRL"):"—"}</b>{w.knownUnitNights<w.unitNights&&<small>Preços incompletos</small>}</div></div><div className="calendarRadarActions"><button type="button" disabled={busy||w.firstRate===null} onClick={()=>onRate(w.room,w.first,w.last,w.firstRate===null?"":String(w.firstRate/100).replace(".",","))}>Revisar tarifa</button><button type="button" className="calendarRadarBook" disabled={busy} onClick={()=>onBook(w.room,w.first,w.last)}>+ Reservar</button></div></article>)}
      {!shown.length&&<div className="calendarRadarEmpty"><strong>Nenhuma oportunidade com estes filtros.</strong><p>Amplie o período, mude o tipo de hospedagem ou reduza o mínimo de noites.</p></div>}
      {shown.length>limit&&<button type="button" onClick={()=>setLimit(n=>n+12)}>Ver mais oportunidades ({shown.length-limit})</button>}
    </div>
    <p className="calendarRateDisclaimer">O valor de referência soma apenas unidades-noite livres com tarifa conhecida; não é previsão de receita, não considera descontos, adicionais, restrições de estadia ou disponibilidade de uma mesma cama física durante todo o período. Nenhum preço é alterado automaticamente. Confirme a disponibilidade e a tarifa no fluxo de reserva.</p>
  </div>;
}

type FinanceRow={event:Event;total:number|null;paid:number;balance:number|null;credit:number|null;currency:string;extras:number;review:boolean};
function financeRow(event:Event):FinanceRow{
  const extras=event.finance?.extrasCents??0,paid=event.finance?.paidCents??0;
  const review=event.valueCents==null||!event.finance||event.finance.mixedCurrency;
  const total=event.valueCents==null?null:event.valueCents+extras;
  return {event,total,paid,balance:review||total===null?null:Math.max(0,total-paid),credit:review||total===null?null:Math.max(0,paid-total),currency:event.currency||"BRL",extras,review};
}
function CalendarFinanceSnapshot({event}:{event:Event}){
  const row=financeRow(event);
  return <div className="calendarFinanceSnapshot"><div><small>CONTA DE HOSPEDAGEM</small><strong>{row.review?"Revisar valores":row.balance===0?"Quitada":"Saldo pendente"}</strong></div><div className="calendarFinanceSnapshotGrid"><div><small>Hospedagem + extras</small><b>{money(row.total,row.currency)||"Sem valor"}</b></div><div><small>Recebido</small><b>{money(row.paid,row.currency)}</b></div><div><small>Saldo</small><b>{money(row.balance,row.currency)||"A conferir"}</b></div></div>{row.credit!==null&&row.credit>0&&<p>Crédito / excedente registrado: {money(row.credit,row.currency)}.</p>}<Link href={"/admin/reservas/"+event.entityId}>Abrir ficha para registrar pagamento →</Link><small>Consumo do restaurante tratado separadamente na ficha.</small></div>;
}
function CalendarFinance({rooms,events,rangeStart,rangeEnd,today,busy,onOpen}:{rooms:Room[];events:Event[];rangeStart:string;rangeEnd:string;today:string;busy:boolean;onOpen:(event:Event)=>void}){
  const [filter,setFilter]=useState<"all"|"pending"|"paid"|"review">("all");
  const [query,setQuery]=useState("");
  const [sort,setSort]=useState<"departure"|"balance"|"name">("balance");
  const [currencyFilter,setCurrencyFilter]=useState("BRL");
  const rows=useMemo(()=>{
    const ids=new Set(rooms.map(r=>r.id));
    return events.filter(e=>e.kind==="BOOKING"&&ids.has(e.roomId)&&e.start.slice(0,10)<rangeEnd&&e.end.slice(0,10)>=rangeStart).map(financeRow);
  },[events,rooms,rangeStart,rangeEnd]);
  const currencies=Array.from(new Set(["BRL",...rows.map(r=>r.currency)])).sort();
  const currency=currencies.includes(currencyFilter)?currencyFilter:"BRL";
  const scoped=rows.filter(r=>r.currency===currency);
  const totals=scoped.reduce((s,r)=>({total:s.total+(r.total??0),paid:s.paid+r.paid,balance:s.balance+(r.balance??0),credit:s.credit+(r.credit??0),review:s.review+Number(r.review),pending:s.pending+Number(r.balance!==null&&r.balance>0),paidCount:s.paidCount+Number(r.balance===0),unknown:s.unknown+Number(r.total===null)}),{total:0,paid:0,balance:0,credit:0,review:0,pending:0,paidCount:0,unknown:0});
  const shown=scoped.filter(r=>(filter==="all"||(filter==="review"?r.review:filter==="paid"?r.balance===0:r.balance!==null&&r.balance>0))&&(!query||normalizeSearch([r.event.guest,r.event.title,r.event.room,r.event.entityId].join(" ")).includes(normalizeSearch(query)))).sort((a,b)=>sort==="balance"?(b.balance??-1)-(a.balance??-1)||a.event.end.localeCompare(b.event.end):sort==="name"?(a.event.guest||a.event.title).localeCompare(b.event.guest||b.event.title,"pt-BR"):a.event.end.localeCompare(b.event.end));
  const shortDate=(date:string)=>new Date(date).toLocaleDateString("pt-BR",{day:"2-digit",month:"2-digit",timeZone:"UTC"});
  const fmt=(value:number|null)=>money(value,currency)||"—";
  return <div className="calendarFinanceSurface">
    <div className="calendarRadarHeader"><div><small>FINANCIAL INTELLIGENCE</small><h2>Financeiro das reservas</h2><p>Acompanhe a conta de cada hospedagem, sem sair do calendário.</p></div><label>Moeda<select value={currency} onChange={e=>setCurrencyFilter(e.target.value)}>{currencies.map(code=><option key={code}>{code}</option>)}</select></label></div>
    <div className="calendarRadarStats"><div><small>Hospedagem + extras conhecidos</small><strong>{fmt(totals.total)}</strong><span>{totals.unknown?totals.unknown+" reserva(s) sem valor":"Valores das estadias selecionadas"}</span></div><div><small>Recebido registrado</small><strong>{fmt(totals.paid)}</strong><span>Pagamentos PAID, exceto restaurante</span></div><div><small>Saldo a receber conhecido</small><strong>{fmt(totals.balance)}</strong><span>{totals.pending} reserva(s) com saldo</span></div><div><small>Créditos / excedentes</small><strong>{fmt(totals.credit)}</strong><span>{totals.review} reserva(s) a conferir</span></div></div>
    <div className="calendarRadarFilters"><div role="group" aria-label="Situação financeira">{([{key:"all",label:"Todas",n:scoped.length},{key:"pending",label:"Pendentes",n:totals.pending},{key:"paid",label:"Quitadas",n:totals.paidCount},{key:"review",label:"A conferir",n:totals.review}] as const).map(x=><button type="button" key={x.key} aria-pressed={filter===x.key} onClick={()=>setFilter(x.key)}>{x.label} · {x.n}</button>)}</div><label>Buscar<input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Hóspede ou quarto"/></label><label>Ordenar por<select value={sort} onChange={e=>setSort(e.target.value as typeof sort)}><option value="balance">Maior saldo</option><option value="departure">Saída mais próxima</option><option value="name">Nome do hóspede</option></select></label></div>
    <div className="calendarFinanceTable" role="region" aria-label="Contas de hospedagem" tabIndex={0}><table><thead><tr><th>Reserva / hospedagem</th><th>Entrada → saída</th><th>Hospedagem + extras</th><th>Recebido</th><th>Saldo</th><th>Situação</th><th>Ações</th></tr></thead><tbody>
      {shown.map(row=><tr key={row.event.id}><td><strong>{row.event.guest||row.event.title}</strong><small>{row.event.room} · {eventStatusLabel(row.event)}</small></td><td>{shortDate(row.event.start)} → {shortDate(row.event.end)}{row.event.end.slice(0,10)===today&&<small className="financeToday">Saída hoje</small>}</td><td>{fmt(row.total)}{row.extras!==0&&<small>Extras: {fmt(row.extras)}</small>}</td><td className="financeReceived">{fmt(row.paid)}</td><td className={row.balance!==null&&row.balance>0?"financeDue":""}>{fmt(row.balance)}{row.credit!==null&&row.credit>0&&<small>Crédito: {fmt(row.credit)}</small>}</td><td><span className={"calendarFinanceStatus "+(row.review?"financeReview":row.balance===0?"financePaid":"financePending")}>{row.review?"A conferir":row.balance===0?"Quitada":"Pendente"}</span>{row.event.finance?.mixedCurrency&&<small>Moedas diferentes</small>}</td><td><div className="calendarFinanceActions"><button type="button" disabled={busy} onClick={()=>onOpen(row.event)}>Detalhes</button><Link href={"/admin/reservas/"+row.event.entityId}>Ficha / pagamento ↗</Link></div></td></tr>)}
      {!shown.length&&<tr><td colSpan={7}>Nenhuma reserva corresponde aos filtros.</td></tr>}
    </tbody></table></div>
    <p className="calendarRateDisclaimer">Contas integrais das reservas confirmadas ou hospedadas vinculadas às hospedagens filtradas, incluindo saídas no início do período. Não é fluxo de caixa do mês: pagamentos podem ter ocorrido fora das datas visíveis. Valores sem cotação ou com pagamentos em moedas diferentes exigem conferência e não entram no saldo conhecido. Restaurante excluído, conforme a ficha de hospedagem. Nenhum lançamento é criado aqui.</p>
  </div>;
}

type SmartPricingIdea={room:Room;date:string;current:number;suggested:number;free:number;occupancy:number;lead:number;reason:string;direction:"up"|"down"};
function CalendarSmartPricing({rooms,days,events,rates,today,busy,kind,onRate}:{rooms:Room[];days:Date[];events:Event[];rates:CalendarRate[];today:string;busy:boolean;kind:"all"|"private"|"shared";onRate:(room:Room,first:string,last:string,price:string)=>void}){
  const [expanded,setExpanded]=useState(true);
  const [direction,setDirection]=useState<"all"|"up"|"down">("all");
  const [limit,setLimit]=useState(8);
  const [discount,setDiscount]=useState(10);
  const [increase,setIncrease]=useState(10);
  const report=useMemo(()=>{
    const selected=rooms.filter(r=>kind==="all"||(kind==="shared"?r.sharedRoom:!r.sharedRoom));
    const priceMap=new Map(rates.map(r=>[r.roomId+"|"+r.date,r]));
    const ideas:SmartPricingIdea[]=[];
    let protectedCount=0,missingCount=0;
    for(const day of days){
      const date=dayKey(day);
      const lead=Math.round((day.getTime()-Date.parse(today+"T00:00:00Z"))/DAY);
      if(lead<0)continue;
      const inventory=rooms.map(room=>{
        const active=events.filter(e=>e.roomId===room.id&&e.start.slice(0,10)<=date&&e.end.slice(0,10)>date);
        const total=room.sharedRoom?Math.max(0,room.bedCount):1;
        const blocked=active.some(e=>e.kind!=="BOOKING");
        const reserved=Math.min(total,room.sharedRoom?active.filter(e=>e.kind==="BOOKING").reduce((sum,e)=>sum+Math.max(1,e.guests||1),0):active.some(e=>e.kind==="BOOKING")?1:0);
        return {room,total,blocked,reserved,free:blocked?0:Math.max(0,total-reserved)};
      });
      for(const unit of inventory.filter(x=>selected.some(r=>r.id===x.room.id)&&x.free>0)){
        const {room}=unit;
        const rate=priceMap.get(room.id+"|"+date);
        if(rate?.manual){protectedCount++;continue;}
        if(!rate||rate.cents<100||!room.priceCents||room.priceCents<100){missingCount++;continue;}
        const peers=inventory.filter(x=>x.room.sharedRoom===room.sharedRoom&&!x.blocked);
        const capacity=peers.reduce((sum,x)=>sum+x.total,0),reserved=peers.reduce((sum,x)=>sum+x.reserved,0);
        if(capacity<=0)continue;
        const occupancy=Math.round(reserved*100/capacity);
        let delta=0,reason="";
        if(occupancy>=75&&lead<=21){delta=increase;reason="Ocupação reservada de pelo menos 75% no tipo de hospedagem.";}
        else if(occupancy>=60&&lead<=7){delta=Math.min(increase,5);reason="Mais de 60% reservado e chegada próxima.";}
        else if(occupancy<=25&&lead<=3){delta=-discount;reason="Baixa ocupação reservada e até três dias para a chegada.";}
        else if(occupancy<=40&&lead<=7){delta=-Math.min(discount,5);reason="Capacidade ociosa e chegada dentro de sete dias.";}
        if(!delta)continue;
        // Bound suggested moves against both the current reference and accommodation base.
        const base=room.priceCents;
        const floor=Math.max(100,Math.ceil(base*.85)),ceiling=Math.min(100000000,Math.floor(base*1.25));
        const candidate=Math.round(rate.cents*(1+delta/100));
        const suggested=delta>0?Math.min(candidate,ceiling):Math.max(candidate,floor);
        if((delta>0&&suggested<=rate.cents)||(delta<0&&suggested>=rate.cents))continue;
        ideas.push({room,date,current:rate.cents,suggested,free:unit.free,occupancy,lead,reason,direction:delta>0?"up":"down"});
      }
    }
    ideas.sort((a,b)=>a.date.localeCompare(b.date)||Math.abs(b.suggested-b.current)*b.free-Math.abs(a.suggested-a.current)*a.free||a.room.name.localeCompare(b.room.name,"pt-BR"));
    return {ideas,protectedCount,missingCount};
  },[rooms,days,events,rates,today,kind,discount,increase]);
  const shown=report.ideas.filter(x=>direction==="all"||x.direction===direction);
  const label=(date:string)=>new Date(date+"T12:00:00Z").toLocaleDateString("pt-BR",{weekday:"short",day:"2-digit",month:"2-digit",timeZone:"UTC"});
  return <div className="calendarSmartPricing">
    <div className="calendarSmartHeading"><div><small>SMART PRICING · APOIO À DECISÃO</small><strong>Sugestões de tarifas</strong><p>Regras transparentes de ocupação e antecedência. Nenhuma tarifa muda sem sua aprovação.</p></div><button type="button" aria-expanded={expanded} onClick={()=>setExpanded(v=>!v)}>{expanded?"Recolher":"Expandir"} · {report.ideas.length}</button></div>
    {expanded&&<>
      <div className="calendarSmartControls"><div className="calendarSmartLimits"><label>Redução máxima<select value={discount} onChange={e=>{setDiscount(Number(e.target.value));setLimit(8);}}>{[0,5,10,15].map(n=><option value={n} key={n}>{n}%</option>)}</select></label><label>Aumento máximo<select value={increase} onChange={e=>{setIncrease(Number(e.target.value));setLimit(8);}}>{[0,5,10,15,20].map(n=><option value={n} key={n}>{n}%</option>)}</select></label></div><div role="group" aria-label="Filtrar sugestões">{([{key:"all",label:"Todas"},{key:"down",label:"Reduções"},{key:"up",label:"Aumentos"}] as const).map(x=><button type="button" key={x.key} aria-pressed={direction===x.key} onClick={()=>{setDirection(x.key);setLimit(8);}}>{x.label}</button>)}</div></div>
      <div className="calendarSmartSummary"><span>{report.ideas.filter(x=>x.direction==="down").length} reduções</span><span>{report.ideas.filter(x=>x.direction==="up").length} aumentos</span><span>{report.protectedCount} ajustes manuais preservados</span>{report.missingCount>0&&<span>{report.missingCount} diárias sem referência suficiente</span>}</div>
      <div className="calendarSmartList">{shown.slice(0,limit).map(x=><div className="calendarSmartRow" key={x.room.id+"|"+x.date}><div className="calendarSmartIdentity"><strong>{x.room.name} · {label(x.date)}</strong><small>{x.reason} {x.free} unidade(s) livre(s) · {x.occupancy}% reservado no segmento · {x.lead} dia(s) de antecedência.</small></div><div className="calendarSmartPrice"><small>Atual de referência</small><b>{money(x.current,"BRL")}</b></div><div className="calendarSmartPrice"><small>Sugestão</small><b className={x.direction==="up"?"smartUp":"smartDown"}>{money(x.suggested,"BRL")} <span>{x.direction==="up"?"+":""}{((x.suggested-x.current)*100/x.current).toLocaleString("pt-BR",{maximumFractionDigits:1})}%</span></b></div><button type="button" disabled={busy} onClick={()=>onRate(x.room,x.date,x.date,String(x.suggested/100).replace(".",","))}>Revisar proposta →</button></div>)}
      {!shown.length&&<p className="calendarSmartEmpty">Nenhuma proposta dentro dos limites escolhidos para as datas e hospedagens atuais.</p>}
      {shown.length>limit&&<button type="button" onClick={()=>setLimit(v=>v+8)}>Ver mais sugestões ({shown.length-limit})</button>}</div>
      <p className="calendarRateDisclaimer">Limites desta análise: 85% a 125% da tarifa base cadastrada, além dos percentuais escolhidos. Ajustes manuais do calendário são excluídos das sugestões. Ocupação usa reservas, não bloqueios, e considera somente as hospedagens filtradas. Não há previsão de demanda, custos, concorrentes ou garantia de lucro. A proposta é por noite e só vira tarifa fixa após revisão e salvamento no editor; promoções e restrições continuam aplicáveis.</p>
    </>}
  </div>;
}

type CalendarHouseTask={id:string;accommodationId:string;bookingId:string|null;type:string;status:string;scheduledFor:string;date:string;notes:string|null};
const houseStatus=(status:string)=>status==="PENDING"?"Pendente":status==="IN_PROGRESS"?"Em limpeza":status==="DONE"?"Concluída":status;
function CalendarHousekeeping({rooms,events,tasks,days,today}:{rooms:Room[];events:Event[];tasks:CalendarHouseTask[];days:Date[];today:string}){
  const router=useRouter();
  const [filter,setFilter]=useState<"all"|"PENDING"|"IN_PROGRESS"|"DONE">("all");
  const [date,setDate]=useState("");
  const [busy,setBusy]=useState<string|null>(null);
  const [feedback,setFeedback]=useState<{ok:boolean;message:string}|null>(null);
  const [reopen,setReopen]=useState<string|null>(null);
  const [local,setLocal]=useState<Record<string,string>>({});
  useEffect(()=>setLocal({}),[tasks]);
  const dates=days.map(dayKey);
  const selected=dates.includes(date)?date:dates.includes(today)?today:dates[0]||today;
  const scoped=tasks.filter(t=>rooms.some(r=>r.id===t.accommodationId)).map(t=>({...t,status:local[t.id]??t.status}));
  const due=scoped.filter(t=>t.date===selected||(t.date<selected&&t.status!=="DONE"));
  const arrivals=events.filter(e=>e.kind==="BOOKING"&&e.status==="CONFIRMED"&&e.start.slice(0,10)===selected);
  const open=due.filter(t=>t.status!=="DONE");
  const shown=due.filter(t=>filter==="all"||t.status===filter).sort((a,b)=>Number(b.status!=="DONE"&&arrivals.some(e=>e.roomId===b.accommodationId))-Number(a.status!=="DONE"&&arrivals.some(e=>e.roomId===a.accommodationId))||a.date.localeCompare(b.date));
  const statusCounts={pending:due.filter(t=>t.status==="PENDING").length,progress:due.filter(t=>t.status==="IN_PROGRESS").length,done:due.filter(t=>t.status==="DONE").length,urgent:open.filter(t=>arrivals.some(e=>e.roomId===t.accommodationId)).length};
  async function update(task:CalendarHouseTask,status:string){
    if(busy||task.status===status)return;
    if(task.status==="DONE"&&reopen!==task.id){setReopen(task.id);return;}
    setBusy(task.id);setFeedback(null);
    const form=new FormData();form.set("id",task.id);form.set("expected",task.status);form.set("status",status);
    try{const result=await updateCalendarHousekeeping(form);setFeedback(result);if(result.ok){setLocal(old=>({...old,[task.id]:status}));setReopen(null);}router.refresh();}
    catch{setFeedback({ok:false,message:"Falha ao atualizar. Confira a tarefa antes de repetir."});}
    finally{setBusy(null);}
  }
  const dateLabel=(value:string)=>new Date(value+"T12:00:00Z").toLocaleDateString("pt-BR",{day:"2-digit",month:"2-digit",timeZone:"UTC"});
  return <div className="calendarHouseSurface">
    <div className="calendarRadarHeader"><div><small>HOUSEKEEPING INTELLIGENCE</small><h2>Governança e limpeza</h2><p>Organize tarefas reais do PMS e priorize hospedagens com chegada prevista.</p></div><label>Data de operação<input type="date" min={dates[0]} max={dates.at(-1)} value={selected} onChange={e=>{if(dates.includes(e.target.value)){setDate(e.target.value);setReopen(null);}}}/></label></div>
    <div className="calendarRadarStats">{[{key:"PENDING",title:"Pendentes",n:statusCounts.pending,sub:"Aguardam início"},{key:"IN_PROGRESS",title:"Em limpeza",n:statusCounts.progress,sub:"Tarefas em andamento"},{key:"DONE",title:"Concluídas",n:statusCounts.done,sub:"Tarefas do dia"},{key:"all",title:"Prioridade de chegada",n:statusCounts.urgent,sub:"Tarefas abertas com check-in previsto"}].map(x=><div key={x.key}><small>{x.title}</small><strong>{x.n}</strong><span>{x.sub}</span></div>)}</div>
    <div className="calendarRadarFilters"><div role="group" aria-label="Status de limpeza">{([{key:"all",label:"Todas"},{key:"PENDING",label:"Pendentes"},{key:"IN_PROGRESS",label:"Em limpeza"},{key:"DONE",label:"Concluídas"}] as const).map(x=><button type="button" key={x.key} aria-pressed={filter===x.key} disabled={Boolean(busy)} onClick={()=>setFilter(x.key)}>{x.label}</button>)}</div><button type="button" disabled={Boolean(busy)} onClick={()=>router.refresh()}>↻ Atualizar</button><Link href="/admin/pms">Abrir PMS ↗</Link></div>
    {feedback&&<p role={feedback.ok?"status":"alert"} className={"calendarRateFeedback "+(feedback.ok?"ok":"error")}>{feedback.message}</p>}
    <div className="calendarHouseRooms">{rooms.map(room=>{const current=open.filter(t=>t.accommodationId===room.id),ready=due.filter(t=>t.accommodationId===room.id&&t.status==="DONE"),hasArrival=arrivals.some(e=>e.roomId===room.id);return <div key={room.id}><strong>{room.name}</strong><span className={"calendarHousePill "+(current.length?current.some(t=>t.status==="IN_PROGRESS")?"houseProgress":"housePending":ready.length?"houseDone":"houseUnknown")}>{current.length?current.some(t=>t.status==="IN_PROGRESS")?"Em limpeza":"Pendente":ready.length?"Tarefa concluída":"Sem tarefa registrada"}</span>{hasArrival&&<small>Chegada prevista</small>}<small>{current.length} tarefa(s) aberta(s)</small></div>})}</div>
    <div className="calendarHouseList">{shown.map(t=>{const room=rooms.find(r=>r.id===t.accommodationId),priority=t.status!=="DONE"&&arrivals.some(e=>e.roomId===t.accommodationId);return <article key={t.id} className="calendarHouseItem"><div className="calendarHouseIdentity"><strong>{room?.name||"Hospedagem"}</strong><small>{t.type==="BED_TURNOVER"?"Troca / limpeza de cama":t.type==="CLEANING"?"Limpeza completa":t.type} · {dateLabel(t.date)}{t.date<selected&&t.status!=="DONE"?" · Pendência anterior":""}</small>{priority&&<span className="calendarHousePriority">Prioridade: chegada prevista no mesmo dia</span>}{t.notes&&<p>{t.notes}</p>}</div><span className={"calendarHousePill "+(t.status==="DONE"?"houseDone":t.status==="IN_PROGRESS"?"houseProgress":"housePending")}>{houseStatus(t.status)}</span><div className="calendarHouseActions">{t.status==="PENDING"&&<button type="button" disabled={Boolean(busy)} onClick={()=>void update(t,"IN_PROGRESS")}>Iniciar limpeza</button>}{t.status==="IN_PROGRESS"&&<button type="button" className="calendarHouseComplete" disabled={Boolean(busy)} onClick={()=>void update(t,"DONE")}>Concluir tarefa</button>}{t.status==="DONE"&&<button type="button" disabled={Boolean(busy)} onClick={()=>void update(t,"PENDING")}>{reopen===t.id?"Confirmar reabertura":"Reabrir"}</button>}{t.bookingId&&<Link href={"/admin/reservas/"+t.bookingId}>Ficha ↗</Link>}{busy===t.id&&<small>Salvando…</small>}</div></article>})}{!shown.length&&<div className="calendarRadarEmpty">Nenhuma tarefa correspondente ao filtro.</div>}</div>
    <p className="calendarRateDisclaimer">Tarefas do dia e pendências anteriores, com atualização no mesmo registro do PMS. O check-out já cria tarefas de limpeza ou troca de cama. Tarefa concluída não garante que o quarto esteja livre para venda; reservas, bloqueios e demais condições continuam validados separadamente. Sem tarefa registrada não significa quarto limpo.</p>
  </div>;
}

type OverdueStay={id:string;name:string;roomId:string;room:string;date:string};
type CalendarAlert={id:string;severity:"critical"|"review";category:"inventory"|"beds"|"operations"|"channels";title:string;description:string;room:string;date:string;events:Event[];bookingId?:string;house?:boolean};
function buildCalendarAlerts(rooms:Room[],events:Event[],tasks:CalendarHouseTask[],overdue:OverdueStay[],days:Date[],today:string,allRooms:boolean){
  const alerts:CalendarAlert[]=[];
  const ids=new Set(rooms.map(r=>r.id));
  const seen=new Set<string>();
  const add=(alert:CalendarAlert)=>{if(!seen.has(alert.id)){seen.add(alert.id);alerts.push(alert);}};
  for(const room of rooms){
    const entries=events.filter(e=>e.roomId===room.id);
    for(const day of days){
      const date=dayKey(day);
      const active=entries.filter(e=>e.start.slice(0,10)<=date&&e.end.slice(0,10)>date);
      const bookings=active.filter(e=>e.kind==="BOOKING");
      const manual=active.filter(e=>e.kind==="MANUAL");
      const channels=active.filter(e=>e.kind==="CHANNEL");
      const holds=active.filter(e=>e.kind==="HOLD");
      const prefix=room.id+"|"+date+"|";
      if(!room.sharedRoom&&bookings.length>1)add({id:prefix+"double",severity:"critical",category:"inventory",title:"Reservas simultâneas na mesma suíte",description:bookings.length+" reservas internas ativas para a mesma noite.",room:room.name,date,events:bookings});
      if(room.sharedRoom){
        const total=bookings.reduce((sum,e)=>sum+Math.max(1,e.guests||1),0);
        if(total>room.bedCount)add({id:prefix+"capacity",severity:"critical",category:"inventory",title:"Capacidade do hostel excedida",description:total+" hóspedes reservados para "+room.bedCount+" leitos.",room:room.name,date,events:bookings});
        const assigned=new Map<string,Event[]>();
        for(const booking of bookings){
          const beds=eventBeds(booking);
          const valid=beds.filter(key=>{const [n,l]=key.split(":");const index=["BAIXA","MEDIA","ALTA"].indexOf(l);return Number.isInteger(Number(n))&&Number(n)>0&&index>=0&&(Number(n)-1)*3+index+1<=room.bedCount;});
          if(valid.length!==Math.max(1,booking.guests||1)||valid.length!==beds.length)add({id:prefix+"assignment|"+booking.id,severity:"review",category:"beds",title:"Conferir atribuição de leitos",description:(booking.guest||booking.title)+": "+valid.length+" atribuição(ões) válida(s) para "+Math.max(1,booking.guests||1)+" hóspede(s).",room:room.name,date,events:[booking]});
          for(const key of valid){const group=assigned.get(key)||[];group.push(booking);assigned.set(key,group);}
        }
        for(const [key,group] of assigned)if(group.length>1)add({id:prefix+"duplicate|"+key,severity:"critical",category:"beds",title:"Leito atribuído a reservas diferentes",description:"Triliche "+key.replace(":"," · ")+" aparece em "+group.length+" reservas na mesma noite.",room:room.name,date,events:group});
      }
      if(bookings.length&&manual.length)add({id:prefix+"manual",severity:"review",category:"inventory",title:"Reserva sobreposta a bloqueio manual",description:"Há uma reserva e um bloqueio manual simultâneos. Confira a finalidade do bloqueio.",room:room.name,date,events:[...bookings,...manual]});
      if(bookings.length&&channels.length)add({id:prefix+"channel",severity:"review",category:"channels",title:"Reserva e bloqueio de canal sobrepostos",description:"Pode ser o espelho da mesma reserva no canal externo. Valide a origem antes de agir.",room:room.name,date,events:[...bookings,...channels]});
      if(holds.length&&bookings.length)add({id:prefix+"hold",severity:"review",category:"inventory",title:"Pré-reserva junto de reserva ativa",description:"Confira se o hold consome inventário adicional; ele pode pertencer à mesma operação.",room:room.name,date,events:[...bookings,...holds]});
    }
    for(const e of entries.filter(e=>e.kind==="BOOKING"&&e.status==="CONFIRMED"&&e.start.slice(0,10)>=today&&e.start.slice(0,10)<=dayKey(new Date(Date.parse(today+"T00:00:00Z")+2*DAY)))){
      const date=e.start.slice(0,10);
      const pending=tasks.filter(t=>t.accommodationId===room.id&&t.status!=="DONE"&&t.date<=date);
      if(pending.length)add({id:room.id+"|arrival|"+e.id,severity:"review",category:"operations",title:"Chegada próxima com limpeza pendente",description:(e.guest||e.title)+" · "+pending.length+" tarefa(s) aberta(s). Confira a preparação.",room:room.name,date,events:[e],house:true});
    }
  }
  for(const b of overdue.filter(b=>ids.has(b.roomId)||(allRooms&&!b.roomId)))add({id:"overdue|"+b.id,severity:"review",category:"operations",title:"Check-out atrasado",description:b.name+" continua com status hospedado após a data de saída prevista.",room:b.room,date:b.date,events:[],bookingId:b.id});
  return alerts.sort((a,b)=>Number(b.severity==="critical")-Number(a.severity==="critical")||a.date.localeCompare(b.date)||a.room.localeCompare(b.room,"pt-BR"));
}
function CalendarConflicts({rooms,events,tasks,overdue,days,today,allRooms,busy,onOpen,onHouse}:{rooms:Room[];events:Event[];tasks:CalendarHouseTask[];overdue:OverdueStay[];days:Date[];today:string;allRooms:boolean;busy:boolean;onOpen:(event:Event)=>void;onHouse:()=>void}){
  const router=useRouter();
  const [severity,setSeverity]=useState<"all"|"critical"|"review">("all");
  const [category,setCategory]=useState<"all"|CalendarAlert["category"]>("all");
  const [limit,setLimit]=useState(20);
  const [refreshing,startRefresh]=useTransition();
  const alerts=useMemo(()=>buildCalendarAlerts(rooms,events,tasks,overdue,days,today,allRooms),[rooms,events,tasks,overdue,days,today,allRooms]);
  const critical=alerts.filter(a=>a.severity==="critical").length;
  const shown=alerts.filter(a=>(severity==="all"||a.severity===severity)&&(category==="all"||a.category===category));
  const categoryLabel={inventory:"Inventário",beds:"Leitos",operations:"Operação",channels:"Canais"};
  const dateLabel=(date:string)=>new Date(date+"T12:00:00Z").toLocaleDateString("pt-BR",{day:"2-digit",month:"2-digit",year:"numeric",timeZone:"UTC"});
  return <div className="calendarConflictSurface">
    <div className="calendarRadarHeader"><div><small>CONFLICT INTELLIGENCE</small><h2>Radar de conflitos</h2><p>Diagnóstico das reservas carregadas e pendências do PMS. Nenhuma reserva é alterada automaticamente.</p></div><button type="button" disabled={refreshing||busy} onClick={()=>startRefresh(()=>router.refresh())}>{refreshing?"Atualizando…":"↻ Reanalisar"}</button></div>
    <div className="calendarRadarStats"><div><small>Ocorrências críticas</small><strong className="conflictCriticalCount">{critical}</strong><span>Capacidade ou duplicidade</span></div><div><small>Conferências necessárias</small><strong>{alerts.length-critical}</strong><span>Sobreposições e operação</span></div><div><small>Hospedagens afetadas</small><strong>{new Set(alerts.map(a=>a.room)).size}</strong><span>No escopo atual</span></div><div><small>Check-outs atrasados</small><strong>{alerts.filter(a=>a.id.startsWith("overdue|")).length}</strong><span>Reservas ainda hospedadas</span></div></div>
    <div className="calendarRadarFilters"><div role="group" aria-label="Gravidade">{([{key:"all",label:"Todos"},{key:"critical",label:"Críticos"},{key:"review",label:"Conferir"}] as const).map(x=><button key={x.key} type="button" aria-pressed={severity===x.key} onClick={()=>{setSeverity(x.key);setLimit(20);}}>{x.label}</button>)}</div><label>Categoria<select value={category} onChange={e=>{setCategory(e.target.value as typeof category);setLimit(20);}}><option value="all">Todas</option>{Object.entries(categoryLabel).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label></div>
    <div className="calendarConflictList">{shown.slice(0,limit).map(a=><article key={a.id} className={"calendarConflictItem "+(a.severity==="critical"?"conflictCritical":"conflictReview")}><div className="calendarConflictIdentity"><span>{a.severity==="critical"?"CRÍTICO":"CONFERIR"} · {categoryLabel[a.category]}</span><strong>{a.title}</strong><small>{a.room} · {dateLabel(a.date)}</small><p>{a.description}</p></div><div className="calendarConflictActions">{a.events.map(e=><button key={e.id} type="button" disabled={busy} onClick={()=>onOpen(e)}>{e.guest||e.title} ↗</button>)}{a.bookingId&&<Link href={"/admin/reservas/"+a.bookingId}>Abrir reserva ↗</Link>}{a.house&&<button type="button" disabled={busy} onClick={onHouse}>Ver limpeza →</button>}{a.category==="channels"&&<Link href="/admin/canais">Conferir canais ↗</Link>}</div></article>)}
    {!shown.length&&<div className="calendarRadarEmpty"><strong>Nenhuma ocorrência encontrada neste filtro.</strong><p>Isso não garante ausência de problemas fora das datas ou dados carregados.</p></div>}
    {shown.length>limit&&<button type="button" onClick={()=>setLimit(n=>n+20)}>Ver mais ({shown.length-limit})</button>}</div>
    <p className="calendarRateDisclaimer">Conflitos de inventário são avaliados por noite, com saída exclusiva. Uma ocorrência pode se repetir em noites diferentes. Alertas de canal e hold exigem conferência e podem corresponder à mesma reserva. Saídas atrasadas são consultadas separadamente, inclusive antes do período visível. O radar não cancela reservas, não modifica camas e não substitui as validações do servidor.</p>
  </div>;
}

function CalendarPaymentEntry({event}:{event:Event}){
  const router=useRouter();
  const [mode,setMode]=useState<"half"|"full"|"custom">("half");
  const [method,setMethod]=useState("PIX");
  const [amount,setAmount]=useState("");
  const [lodging,setLodging]=useState("");
  const [busy,setBusy]=useState(false);
  const [feedback,setFeedback]=useState<{ok:boolean;message:string}|null>(null);
  const row=financeRow(event);
  const parsed=(value:string)=>{const normalized=value.includes(",")?value.replace(/\./g,"").replace(",","."):value;return /^\d+(?:\.\d{1,2})?$/.test(normalized)?Math.round(Number(normalized)*100):NaN;};
  const total=row.total??(parsed(lodging)+row.extras);
  const due=mode==="half"?Math.max(0,Math.ceil(total/2)-row.paid):mode==="full"?Math.max(0,total-row.paid):parsed(amount);
  const valid=Boolean(event.finance&&!event.finance.mixedCurrency&&event.currency==="BRL"&&Number.isSafeInteger(total)&&total>0&&Number.isSafeInteger(due)&&due>0&&due<=total-row.paid);
  async function submit(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(busy||!valid||!window.confirm("Registrar "+money(due,"BRL")+" como valor já recebido? Nenhuma cobrança externa será feita."))return;
    const form=new FormData(e.currentTarget);form.set("bookingId",event.entityId);form.set("expectedPaid",String(row.paid));form.set("expectedTotal",String(row.total??""));
    setBusy(true);setFeedback(null);
    try{const result=await registerCalendarPayment(form);setFeedback(result);if(result.ok){setAmount("");setLodging("");}router.refresh();}
    catch{setFeedback({ok:false,message:"Não foi possível registrar. Atualize antes de repetir."});}
    finally{setBusy(false);}
  }
  return <form className="calendarPaymentEntry" onSubmit={submit}>
    <div><strong>Registrar valor recebido</strong><small>Informe o pagamento efetivamente recebido. Não confirma a reserva nem cobra o hóspede.</small></div>
    {row.total===null&&<label>Valor total da hospedagem (R$)<input name="lodgingTotal" inputMode="decimal" value={lodging} onChange={e=>setLodging(e.target.value)} required placeholder="Ex.: 1200,00"/></label>}
    <label>Pagamento<select name="mode" value={mode} onChange={e=>setMode(e.target.value as typeof mode)}><option value="half">Metade paga (até 50% acumulado)</option><option value="full">Total pago (quitar saldo)</option><option value="custom">Valor recebido personalizado</option></select></label>
    {mode==="custom"&&<label>Valor recebido (R$)<input name="amount" inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)} required placeholder="0,00"/></label>}
    <label>Forma de pagamento<select name="method" value={method} onChange={e=>setMethod(e.target.value)}><option value="PIX">Pix</option><option value="CARD">Cartão</option><option value="CASH">Dinheiro</option><option value="TRANSFER">Transferência</option><option value="EXTERNAL">Externo</option></select></label>
    <div className="calendarPaymentPreview"><small>Valor a registrar agora</small><b>{Number.isFinite(due)?money(due,"BRL"):"—"}</b><small>Saldo após lançamento: {Number.isFinite(total)&&Number.isFinite(due)?money(Math.max(0,total-row.paid-due),"BRL"):"—"}</small></div>
    {feedback&&<p role={feedback.ok?"status":"alert"}>{feedback.message}</p>}
    <button type="submit" disabled={!valid||busy}>{busy?"Registrando…":"Confirmar recebimento"}</button>
  </form>;
}
