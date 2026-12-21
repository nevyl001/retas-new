import React from "react";
import type {View} from "./Membership";

export function BlackPayment({view,renew=false}:{view:View;renew?:boolean}){
 const {card:c,state:s}=view;
 const label=renew?"Renovar mi BLACK":"Quiero formar parte";
 if(!s.payments||!s.price||!c.name||!s.selected)return <button disabled>{label}</button>
 const text=[
 renew?"Hola, Riviera Open. Quiero renovar mi membresía Riviera BLACK.":"Hola, Riviera Open. Quiero formar parte de Riviera BLACK y disfrutar de los beneficios de Riviera Card Privileges.",
 "Nombre: "+c.name.replace(/[\r\n]+/g," "),
 "Riviera ID: "+c.rid,
 renew?"Me gustaría recibir el enlace de pago correspondiente.":"Me gustaría recibir el enlace de pago para activar mi membresía BLACK de $"+s.price+" MXN mensuales"
 ].join("\n\n")
 return <a className="rc29-join" href={"https://wa.me/525514745677?text="+encodeURIComponent(text)} target="_blank" rel="noopener noreferrer">{label}</a>
}
