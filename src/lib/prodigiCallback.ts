// Prodigi's v4-compatible callback example omits subject; the order ID lives
// in data.order.id (or data.id). If a subject is supplied it must agree.
export function prodigiCallbackOrderId(event: unknown): string | null {
  if(!event || typeof event!=="object")return null;
  const e=event as {specversion?:unknown;type?:unknown;subject?:unknown;data?:{order?:{id?:unknown};id?:unknown}};
  if(e.specversion!=="1.0"||typeof e.type!=="string"||!e.type.startsWith("com.prodigi.order."))return null;
  const nested=e.data?.order?.id, flat=e.data?.id;
  const id=nested??flat;
  if(typeof id!=="string"||!/^ord_\d+$/.test(id))return null;
  if(nested!==undefined&&flat!==undefined&&nested!==flat)return null;
  if(e.subject!==undefined&&e.subject!==id)return null;
  return id;
}
