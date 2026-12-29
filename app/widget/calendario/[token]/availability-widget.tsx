import type {CSSProperties} from "react";
import {BITZ_BOOKING_URL} from "../../../../lib/booking-engine";

export default function AvailabilityWidget({
  title,subtitle,showPrices,primaryColor,accentColor,allowBooking,compact
}:{title:string;subtitle:string|null;showPrices:boolean;primaryColor:string;accentColor:string;allowBooking:boolean;compact:boolean}){
  return <main className="externalCalendarWidget" style={{"--widget-primary":primaryColor,"--widget-accent":accentColor} as CSSProperties}>
    <header><small>RESERVAS / DISPONIBILIDADE</small><h1>{title}</h1>
      {subtitle&&<p>{subtitle}</p>}
    </header>
    <section className="externalWidgetCalendar" style={{padding:compact?16:24}}>
      <h2>{showPrices?"Preços e disponibilidade atualizados":"Disponibilidade atualizada"}</h2>
      <p>Escolha as datas e o número de hóspedes no Bitz para conferir quartos e camas{showPrices?" e os valores oficiais":""}.</p>
    </section>
    {allowBooking&&<footer>
      <div><b>Motor oficial Bitz</b>{showPrices&&<span>Os valores variam conforme as datas e a ocupação.</span>}</div>
      <a href={BITZ_BOOKING_URL} target="_blank" rel="noopener noreferrer">Consultar e reservar →</a>
    </footer>}
  </main>;
}
