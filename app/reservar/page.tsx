import {redirect} from "next/navigation";
import {BITZ_BOOKING_URL} from "../../lib/booking-engine";

// A busca/reserva do site foi substituida pelo motor de reservas Bitz.
// Links antigos para /reservar (com ou sem parametros) caem direto no motor.
// /reservar/status e /reservar/obrigado seguem ativos para reservas antigas.
export default function Page(){
  redirect(BITZ_BOOKING_URL);
}
