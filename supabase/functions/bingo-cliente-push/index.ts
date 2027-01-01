import webpush from 'npm:web-push@3.6.7';
import {createHandler} from './handler.mjs';
const project=Deno.env.get('SUPABASE_URL')!, service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
async function api(path:string, options:any={}, token=service){
 const r=await fetch(project+'/rest/v1/'+path,{...options,headers:{apikey:service,Authorization:'Bearer '+token,'Content-Type':'application/json',...(options.headers||{})}});
 if(!r.ok)throw Object.assign(new Error('Database request failed'),{status:r.status});
 const text=await r.text(); return text?JSON.parse(text):null;
}
Deno.serve(createHandler({api,generateKeys:()=>webpush.generateVAPIDKeys(),send:async(sub:any,payload:string,vapid:any)=>{
 const request=webpush.generateRequestDetails(sub,payload,{vapidDetails:vapid,TTL:3600,urgency:'normal',contentEncoding:'aes128gcm'});
 const r=await fetch(request.endpoint,{method:request.method,headers:request.headers,body:request.body,redirect:'error',signal:AbortSignal.timeout(8000)});
 if(!r.ok)throw Object.assign(new Error('Push service response'),{statusCode:r.status});
}}));
