import { inspectMonitorProfile, type MonitorProfile } from './pressProofImport.ts';

// One explicitly saved display profile per browser/WebView storage partition.
// No account ID, manuscript ID, file name, hardware identifier or proof data.
const DB_NAME='omi-local-display-profile';
const STORE='preferences';
const KEY='monitor-icc-v1';
const MAX_BYTES=8*1024*1024;
type StoredProfile={version:1;sha256:string;bytes:ArrayBuffer};

function openDatabase():Promise<IDBDatabase>{
  return new Promise((resolve,reject)=>{
    if(typeof indexedDB==='undefined'){reject(new Error('Local monitor storage unavailable.'));return;}
    const request=indexedDB.open(DB_NAME,1);
    let abandoned=false;
    request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains(STORE))request.result.createObjectStore(STORE);};
    request.onblocked=()=>{abandoned=true;reject(new Error('Local monitor storage blocked.'));};
    request.onerror=()=>reject(request.error??new Error('Local monitor storage unavailable.'));
    request.onsuccess=()=>{
      const db=request.result;
      if(abandoned){db.close();return;}
      db.onversionchange=()=>db.close();
      resolve(db);
    };
  });
}

async function transaction<T>(mode:IDBTransactionMode,run:(store:IDBObjectStore)=>IDBRequest<T>):Promise<T>{
  const db=await openDatabase();
  try{
    return await new Promise<T>((resolve,reject)=>{
      const tx=db.transaction(STORE,mode);
      let result:T;
      tx.oncomplete=()=>resolve(result);
      tx.onabort=()=>reject(tx.error??new Error('Local monitor transaction aborted.'));
      tx.onerror=()=>reject(tx.error??new Error('Local monitor transaction failed.'));
      const request=run(tx.objectStore(STORE));
      request.onsuccess=()=>{result=request.result;};
      request.onerror=()=>reject(request.error??new Error('Local monitor request failed.'));
    });
  }finally{db.close();}
}

/** Revalidate stored bytes on every restore; a claimed hash is not trusted. */
export async function decodeStoredMonitorProfile(value:unknown,signal?:AbortSignal):Promise<MonitorProfile|null>{
  signal?.throwIfAborted();
  if(value===undefined)return null;
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid stored monitor profile.');
  const item=value as Partial<StoredProfile>;
  if(Object.keys(item).length!==3||item.version!==1||typeof item.sha256!=='string'||!/^[a-f0-9]{64}$/.test(item.sha256)||
    !(item.bytes instanceof ArrayBuffer)||item.bytes.byteLength<132||item.bytes.byteLength>MAX_BYTES)throw new Error('Invalid stored monitor profile.');
  const profile=await inspectMonitorProfile(new Blob([item.bytes]),signal);
  if(profile.sha256!==item.sha256)throw new Error('Stored monitor digest mismatch.');
  return profile;
}

export async function restoreLocalMonitorProfile(signal?:AbortSignal):Promise<MonitorProfile|null>{
  signal?.throwIfAborted();
  const stored=await transaction('readonly',store=>store.get(KEY));
  return decodeStoredMonitorProfile(stored,signal);
}

export async function saveLocalMonitorProfile(profile:MonitorProfile):Promise<void>{
  // Copy and revalidate before a transaction replaces the previous record.
  const bytes=Uint8Array.from(profile.bytes).buffer;
  const item:StoredProfile={version:1,sha256:profile.sha256,bytes};
  await decodeStoredMonitorProfile(item);
  await transaction('readwrite',store=>store.put(item,KEY));
}

export async function deleteLocalMonitorProfile():Promise<void>{
  await transaction('readwrite',store=>store.delete(KEY));
}
