// Prodigi callbacks are authenticated notifications, not the source of order state.
// Normalise the string forms of the same ID; reject lossy JS numbers and mismatches.
const normalize=(value:unknown):string|null=>{
  if(typeof value!=="string")return null;
  if(/^ord_\d{1,30}$/.test(value))return value;
  if(/^\d{1,30}$/.test(value))return "ord_"+value;
  return null;
};
export function parseProdigiCallback(raw:string):unknown {
  // Node's JSON reviver context preserves large numeric IDs exactly when an
  // API serialises an ID as a JSON number rather than a string.
  return JSON.parse(raw,(key:string,value:unknown,context?:{source?:string})=>{
    if((key==="id"||key==="subject")&&typeof value==="number"&&typeof context?.source==="string"&&/^\d{1,30}$/.test(context.source))
      return context.source;
    return value;
  });
}
export function prodigiCallbackOrderIds(event: unknown): string[] {
  if(!event || typeof event!=="object")return [];
  const e=event as {specversion?:unknown;type?:unknown;subject?:unknown;data?:{order?:{id?:unknown};id?:unknown}};
  if(e.specversion!=="1.0"||typeof e.type!=="string"||!e.type.startsWith("com.prodigi.order."))return [];
  const nested=e.data?.order?.id, flat=e.data?.id;
  const id=normalize(nested??flat);
  if(!id)return [];
  if(nested!==undefined&&flat!==undefined&&normalize(nested)!==normalize(flat))return [];
  const subject=normalize(e.subject);
  if(e.subject!==undefined&&!subject)return [];
  // The actual v5 callbacks contain two distinct prefixed IDs. Treat both as
  // candidates; the handler must resolve exactly one linked, verified order.
  return subject&&subject!==id?[id,subject]:[id];
}
export function prodigiCallbackOrderId(event: unknown): string | null {
  const ids=prodigiCallbackOrderIds(event);
  return ids.length===1?ids[0]:null;
}
export function describeProdigiCallback(event:unknown){
  const e=event as {specversion?:unknown;type?:unknown;subject?:unknown;data?:{order?:{id?:unknown};id?:unknown}}|null;
  const keys=(v:unknown)=>v&&typeof v==="object"?Object.keys(v).filter(k=>/^[a-zA-Z0-9_-]{1,40}$/.test(k)):[];
  const kind=(v:unknown)=>v===undefined?"missing":v===null?"null":typeof v==="string"?(/^ord_\d+$/.test(v)?"prefixed":/^\d+$/.test(v)?"digits":"other_string"):typeof v;
  return {keys:keys(e),dataKeys:keys(e?.data),orderKeys:keys(e?.data?.order),version:e?.specversion==="1.0"?"1.0":kind(e?.specversion),
    eventType:typeof e?.type==="string"&&/^com\.prodigi\.[a-zA-Z0-9_.#-]{1,120}$/.test(e.type)?e.type:kind(e?.type),subjectKind:kind(e?.subject),nestedIdKind:kind(e?.data?.order?.id),flatIdKind:kind(e?.data?.id)};
}
