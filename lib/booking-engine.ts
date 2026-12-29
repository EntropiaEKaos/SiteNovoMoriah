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
