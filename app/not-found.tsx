import Link from "next/link";
import {BITZ_BOOKING_URL} from "../lib/booking-engine";

export default function NotFound(){
  return <main className="systemStatePage">
    <small>MORIAH / 404</small>
    <h1>Esta página não existe.</h1>
    <p>O endereço pode ter mudado ou a página pode estar em rascunho no Site Studio.</p>
    <div>
      <Link className="sitePrimaryCta" href="/">Voltar ao início</Link>
      <a className="siteSecondaryCta" href={BITZ_BOOKING_URL} target="_blank" rel="noopener noreferrer">Reservar</a>
    </div>
  </main>;
}
