import {notFound} from "next/navigation";
import {prisma} from "../../../../lib/prisma";
import AvailabilityWidget from "./availability-widget";

export const dynamic="force-dynamic";

export default async function Page({params}:{params:Promise<{token:string}>}){
  const {token}=await params;
  const settings=await prisma.calendarWidgetSettings.findUnique({where:{publicToken:token}});
  if(!settings?.active)notFound();

  // Public inventory and rates are provided exclusively by Bitz. Do not
  // query PMS bookings, holds or room prices for this public legacy widget.
  return <AvailabilityWidget title={settings.title} subtitle={settings.subtitle} showPrices={settings.showPrices}
    primaryColor={settings.primaryColor} accentColor={settings.accentColor}
    allowBooking={settings.allowBooking} compact={settings.compact}/>;
}
