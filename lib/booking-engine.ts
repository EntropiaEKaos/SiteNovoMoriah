// Motor de reservas oficial (Bitz). O site nao tem mais busca/fluxo proprio
// de reserva: todos os CTAs de hospedagem abrem o motor Bitz em nova aba.
export const BITZ_BOOKING_URL="https://reservas.bitzsoftwares.com.br/bbd0758f-f4d5-4609-999c-1f7690f6b31d/pt-BR";

// CTAs antigos (inclusive os gravados no banco via site builder, ex. "/reservar")
// sao redirecionados para o motor Bitz.
export function resolveBookingCtaHref(href:string|null|undefined):string|null{
  if(!href)return null;
  return href==="/reservar"||href.startsWith("/reservar?")||href.startsWith("/reservar#")
    ?BITZ_BOOKING_URL
    :href;
}

export function isExternalHref(href:string):boolean{
  return /^https?:\/\//.test(href);
}


// Keep non-booking CMS links unchanged. The official engine owns prices,
// availability and date/guest selection; never imply legacy query prefill.
export function bookingCtaProps(href:string){
  const resolved=resolveBookingCtaHref(href) || href;
  return resolved===BITZ_BOOKING_URL
    ?{href:resolved,target:"_blank",rel:"noopener noreferrer"}
    :{href:resolved};
}
