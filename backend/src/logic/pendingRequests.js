// Share only identical in-flight work. Never cache settled results or errors.
export function createPendingRequestPool({maxEntries=128,maxAgeMs=12000,now=Date.now}={}){
  const pending=new Map();
  return {
    run(key,work){
      const time=now();
      // A stuck upstream response must not permanently block fresh retries.
      for(const [id,entry] of pending)if(entry.expires<=time)pending.delete(id);
      if(pending.has(key))return pending.get(key).request;
      // Bound bookkeeping; a full pool does not reject legitimate requests.
      if(pending.size>=maxEntries)return Promise.resolve().then(work);
      const request=Promise.resolve().then(work).finally(()=>{
        if(pending.get(key)?.request===request)pending.delete(key);
      });
      pending.set(key,{request,expires:time+maxAgeMs});
      return request;
    }
  };
}
