import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { createStorage, PRIMARY } from './lib/storage.mjs';
import { readBank } from './public/audio-bank.js';
const project=path.dirname(fileURLToPath(import.meta.url));
const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.ico':'image/x-icon','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.gif':'image/gif','.avif':'image/avif','.glb':'model/gltf-binary','.webmanifest':'application/manifest+json','.json':'application/json; charset=utf-8'};
const imageExtensions={'image/png':'png','image/jpeg':'jpg','image/webp':'webp','image/gif':'gif','image/avif':'avif'};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const json=(res,status,body)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(body));};
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
async function body(req,max=32*1024*1024){
  let value;
  if(req.body!==undefined){
    value=Buffer.isBuffer(req.body)?req.body.toString():typeof req.body==='string'?req.body:JSON.stringify(req.body);
    if(Buffer.byteLength(value)>max)throw fail('This request is too large.',413);
  }else{
    let size=0;const chunks=[];
    for await(const chunk of req){size+=chunk.length;if(size>max)throw fail('This request is too large.',413);chunks.push(chunk);}
    value=Buffer.concat(chunks).toString();
  }
  try{const input=JSON.parse(value);if(!input||typeof input!=='object'||Array.isArray(input))throw Error();return input;}
  catch{throw fail('The request was not valid.');}
}
export function passwordHash(password){const salt=randomBytes(16).toString('hex');return `${salt}:${scryptSync(password,salt,64).toString('hex')}`;}
function checkPassword(password,encoded){const [salt,hash]=encoded.split(':');if(!salt||!hash)return false;const expected=Buffer.from(hash,'hex');const actual=scryptSync(password,salt,64);return expected.length===actual.length&&timingSafeEqual(actual,expected);}
// An answer as the voice loop recorded it, cut down to the fields it is allowed to carry.
const RESULTS=new Set(['correct','wrong','unknown','skipped','passive']);
export function cleanAttempt(raw){
  if(!raw||typeof raw!=='object')return null;
  const {id,question,result,at}=raw;
  if(typeof id!=='string'||!/^[\w.:-]{1,120}$/.test(id)||typeof question!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(question)||!RESULTS.has(result)||!Number.isSafeInteger(at)||at<0)return null;
  const attempt={id,question,result,at};
  const count=value=>Number.isSafeInteger(value)&&value>=0&&value<1e9?value:0;
  attempt.repeats=count(raw.repeats);attempt.ms=count(raw.ms);
  if(raw.mode==='voice'||raw.mode==='passive')attempt.mode=raw.mode;
  if(typeof raw.session==='string')attempt.session=raw.session.slice(0,80);
  if(Array.isArray(raw.chosen))attempt.chosen=raw.chosen.filter(letter=>/^[A-H]$/.test(letter)).slice(0,8);
  if(typeof raw.heard==='string')attempt.heard=raw.heard.slice(0,200);
  return attempt;
}
function validImage(bytes,type){if(type==='image/png')return bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));if(type==='image/jpeg')return bytes[0]===255&&bytes[1]===216&&bytes[2]===255;if(type==='image/gif')return ['GIF87a','GIF89a'].includes(bytes.subarray(0,6).toString());if(type==='image/webp')return bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WEBP';if(type==='image/avif')return bytes.subarray(4,8).toString()==='ftyp'&&['avif','avis'].includes(bytes.subarray(8,12).toString());return false;}
// APP_USERNAME/APP_PASSWORD_HASH is the primary account. APP_EXTRA_USERS adds more, one per line
// or comma-separated, each as `Name:salt:hash` (the part after the name is a passwordHash() value).
// A profile's id is its lowercased name and is what its notes, days, and images are filed under.
export function profiles(env){
  const list=[{id:PRIMARY,username:env.APP_USERNAME,hash:env.APP_PASSWORD_HASH}];
  for(const entry of (env.APP_EXTRA_USERS||'').split(/[,\n]/).map(x=>x.trim()).filter(Boolean)){
    const at=entry.indexOf(':'),username=entry.slice(0,at),hash=entry.slice(at+1),id=username.toLowerCase();
    if(at<1||!/^[a-z0-9_-]{1,32}$/.test(id)||id===PRIMARY||!/^[0-9a-f]+:[0-9a-f]+$/.test(hash))throw Error('Each APP_EXTRA_USERS entry must be Name:hash, with a name of letters, digits, - or _. See README.md.');
    if(list.some(other=>other.username.toLowerCase()===id))throw Error(`APP_EXTRA_USERS names ${username} twice.`);
    list.push({id,username,hash});
  }
  return list;
}
export async function createApp({env=process.env,dataDirectory=env.DATA_DIR||path.join(project,'data')}={}){
  if(!env.APP_USERNAME||!env.APP_PASSWORD_HASH)throw Error('Set APP_USERNAME and APP_PASSWORD_HASH in .env before starting Thermalnote. See README.md.');
  if(env.VERCEL&&env.STORAGE_MODE!=='supabase')throw Error('Vercel requires Supabase storage.');
  const users=profiles(env),dummyHash=passwordHash(randomBytes(16).toString('hex'));
  const storage=await createStorage(env,dataDirectory);
  const sessionAge=7*24*60*60*1000;
  const sessionKey=token=>createHmac('sha256',env.APP_PASSWORD_HASH).update(env.APP_USERNAME+'\0'+token).digest('hex');
  const uploadOrigin=storage.mode==='supabase'?new URL(env.SUPABASE_URL).origin:'';
  const handler=async(req,res)=>{
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Content-Security-Policy',`default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' https: blob:; connect-src 'self' ${uploadOrigin}; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`);
    try{
      const pathname=new URL(req.url,'http://localhost').pathname;
      const token=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('thermalnote_session='))?.slice(20);
      const owner=token&&/^[a-f0-9]{64}$/.test(token)&&(pathname.startsWith('/api/')||pathname.startsWith('/media/'))?await storage.getSession(sessionKey(token)):null;
      // A session whose profile has since been removed from the configuration no longer signs anyone in.
      const user=owner&&users.find(candidate=>candidate.id===owner);
      const secure=!!env.VERCEL||env.APP_ORIGIN?.startsWith('https:')||env.COOKIE_SECURE==='true';
      const cookie=(value,maxAge)=>`thermalnote_session=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure?'; Secure':''}`;
      if(req.method!=='GET'&&req.method!=='HEAD'){
        const allowed=[env.APP_ORIGIN,env.VERCEL_URL&&`https://${env.VERCEL_URL}`,env.VERCEL_PROJECT_PRODUCTION_URL&&`https://${env.VERCEL_PROJECT_PRODUCTION_URL}`].filter(Boolean);
        if(!env.VERCEL&&!env.APP_ORIGIN)allowed.push(`http://${req.headers.host}`);
        if(!allowed.includes(req.headers.origin)||req.headers['sec-fetch-site']==='cross-site')throw fail('This request came from another website.',403);
        if(!req.headers['content-type']?.startsWith('application/json'))throw fail('Use a JSON request.',415);
      }
      if(pathname==='/api/login'&&req.method==='POST'){
        const input=await body(req,4096);
        if(await storage.attemptLogin()>10)throw fail('Too many attempts. Please try again in 15 minutes.',429);
        if(typeof input.username!=='string'||typeof input.password!=='string'||input.password.length>1024)throw fail('The username or password isn’t right.',401);
        // The hash is checked even for an unknown name, so the response time does not reveal which names exist.
        const match=users.find(candidate=>candidate.username.toLowerCase()===input.username.trim().toLowerCase());
        if(!checkPassword(input.password,match?.hash||dummyHash)||!match)throw fail('The username or password isn’t right.',401);
        await storage.clearLoginAttempts();const fresh=randomBytes(32).toString('hex');await storage.putSession(sessionKey(fresh),Date.now()+sessionAge,match.id);res.setHeader('Set-Cookie',cookie(fresh,sessionAge/1000));return json(res,200,{username:match.username,profile:match.id,storage:storage.mode});
      }
      if(pathname.startsWith('/api/')||pathname.startsWith('/media/')){
        if(!user)throw fail('Please sign in again. Your unsaved draft is still here.',401);
        if(pathname==='/api/session'&&req.method==='GET')return json(res,200,{username:user.username,profile:user.id,storage:storage.mode});
        if(pathname==='/api/logout'&&req.method==='POST'){await storage.deleteSession(sessionKey(token));res.setHeader('Set-Cookie',cookie('',0));return json(res,200,{ok:true});}
        if(pathname==='/api/notes'&&req.method==='GET')return json(res,200,await storage.list(user.id));
        if(pathname.startsWith('/api/notes/')){
          const id=pathname.slice('/api/notes/'.length);if(!uuid.test(id))throw fail('Invalid note.');
          const input=await body(req);if(!Number.isSafeInteger(input.version)||input.version<0)throw fail('Invalid note version.');
          if(req.method==='PUT'){if(typeof input.title!=='string'||typeof input.content!=='string')throw fail('A note needs text.');const marks=input.marks===undefined?'[]':input.marks;if(typeof marks!=='string')throw fail('Those study marks could not be saved.');try{if(!Array.isArray(JSON.parse(marks)))throw Error();}catch{throw fail('Those study marks could not be saved.');}const note=await storage.save(user.id,{id,title:input.title,content:input.content,marks},input.version);return json(res,200,note);}
          if(req.method==='DELETE'){await storage.remove(user.id,id,input.version);return json(res,200,{ok:true});}
        }
        if(pathname==='/api/days'&&req.method==='GET')return json(res,200,await storage.listDays(user.id));
        if(pathname.startsWith('/api/days/')&&req.method==='PUT'){
          const date=pathname.slice('/api/days/'.length);if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw fail('Invalid day.');
          const input=await body(req,1024*1024);if(!Number.isSafeInteger(input.version)||input.version<0)throw fail('Invalid day version.');
          if(!input.data||typeof input.data!=='object'||Array.isArray(input.data))throw fail('A day needs data.');
          return json(res,200,await storage.saveDay(user.id,date,input.data,input.version));
        }
        // Audio Driller: the whole bank and answer log load in one go, like the training days do.
        if(pathname==='/api/audio'&&req.method==='GET'){const [questions,attempts]=await Promise.all([storage.listQuestions(user.id),storage.listAttempts(user.id)]);return json(res,200,{questions,attempts});}
        if(pathname==='/api/questions'&&req.method==='POST'){
          const input=await body(req,4*1024*1024);
          if(!Array.isArray(input.questions)&&typeof input.text!=='string')throw fail('Send questions as a list, or as text.');
          if((input.questions?.length??0)>2000)throw fail('Import at most 2,000 questions at a time.');
          // Everything is checked again here; the page's preview is a convenience, not a gate.
          const {items,problems,warnings}=readBank(typeof input.text==='string'?input.text:input.questions);
          if(input.dryRun!==true)await storage.putQuestions(user.id,items);
          return json(res,200,{imported:input.dryRun===true?0:items.length,items,problems,warnings});
        }
        if(pathname.startsWith('/api/questions/')&&req.method==='DELETE'){
          const id=decodeURIComponent(pathname.slice('/api/questions/'.length));if(!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(id))throw fail('Invalid question.');
          await body(req,4096);await storage.removeQuestion(user.id,id);return json(res,200,{ok:true});
        }
        if(pathname==='/api/attempts'&&req.method==='POST'){
          const input=await body(req,1024*1024);
          if(!Array.isArray(input.attempts)||input.attempts.length>5000)throw fail('Send a list of answers.');
          const attempts=input.attempts.map(cleanAttempt).filter(Boolean);
          await storage.addAttempts(user.id,attempts);
          return json(res,200,{saved:attempts.map(attempt=>attempt.id),rejected:input.attempts.length-attempts.length});
        }
        if(pathname==='/api/cycle'&&req.method==='GET')return json(res,200,await storage.listCycle(user.id));
        if(pathname.startsWith('/api/cycle/')&&req.method==='PUT'){
          const date=pathname.slice('/api/cycle/'.length);if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw fail('Invalid day.');
          const input=await body(req,256*1024);if(!Number.isSafeInteger(input.version)||input.version<0)throw fail('Invalid day version.');
          if(!input.data||typeof input.data!=='object'||Array.isArray(input.data))throw fail('A day needs data.');
          return json(res,200,await storage.saveCycle(user.id,date,input.data,input.version));
        }
        if(pathname==='/api/images/sign'&&req.method==='POST'){
          if(!storage.signUpload)throw fail('Direct upload is unavailable.',400);
          const input=await body(req,4096);
          if(!imageExtensions[input.type]||!Number.isSafeInteger(input.size)||input.size<1||input.size>12*1024*1024)throw fail('Choose a supported image up to 12 MB.');
          const name=`${randomUUID()}.${imageExtensions[input.type]}`;
          return json(res,201,{src:`/media/${name}`,uploadUrl:await storage.signUpload(user.id,name)});
        }
        if(pathname==='/api/images'&&req.method==='POST'){
          const input=await body(req,18*1024*1024);if(!imageExtensions[input.type]||typeof input.data!=='string')throw fail('Choose a PNG, JPEG, GIF, WebP, or AVIF image.');
          const bytes=Buffer.from(input.data,'base64');if(bytes.length>12*1024*1024)throw fail('Images can be up to 12 MB.',413);if(!validImage(bytes,input.type))throw fail('That file doesn’t look like a supported image.');
          const name=`${randomUUID()}.${imageExtensions[input.type]}`;await storage.putImage(user.id,name,bytes,input.type);return json(res,201,{src:`/media/${name}`});
        }
        if(pathname.startsWith('/media/')&&req.method==='GET'){
          const name=pathname.slice(7);if(!/^[\da-f-]{36}\.(png|jpg|webp|gif|avif)$/.test(name))throw fail('Image not found.',404);if(storage.signDownload){res.writeHead(302,{'Location':await storage.signDownload(user.id,name),'Cache-Control':'private, no-store'});return res.end();}const bytes=await storage.getImage(user.id,name).catch(error=>{throw error.code==='ENOENT'?fail('Image not found.',404):error;});res.writeHead(200,{'Content-Type':types[path.extname(name)],'Cache-Control':'private, no-store'});return res.end(bytes);
        }
        throw fail('Not found.',404);
      }
      const publicFiles={'/':'index.html','/index.html':'index.html','/cadence':'index.html','/cadence.js':'cadence.js','/cadence-core.js':'cadence-core.js','/sw.js':'sw.js','/manifest.webmanifest':'manifest.webmanifest','/cadence.webmanifest':'cadence.webmanifest','/icon-192.png':'icon-192.png','/icon-512.png':'icon-512.png','/cadence-192.png':'cadence-192.png','/cadence-512.png':'cadence-512.png','/cadence-maskable-512.png':'cadence-maskable-512.png','/app.js':'app.js','/heat.js':'heat.js','/marks.js':'marks.js','/cards.js':'cards.js','/typing.js':'typing.js','/core.js':'core.js','/workout.js':'workout.js','/movements.js':'movements.js','/muscles.js':'muscles.js','/recovery.js':'recovery.js','/plan.js':'plan.js','/audio.js':'audio.js','/audio-core.js':'audio-core.js','/audio-bank.js':'audio-bank.js','/audio-plan.js':'audio-plan.js','/audio-sample.json':'audio-sample.json','/body.js':'body.js','/body3d.js':'body3d.js','/body-muscles.glb':'body-muscles.glb','/vendor/three.module.js':'vendor/three.module.js','/vendor/OrbitControls.js':'vendor/OrbitControls.js','/vendor/GLTFLoader.js':'vendor/GLTFLoader.js','/vendor/BufferGeometryUtils.js':'vendor/BufferGeometryUtils.js','/style.css':'style.css','/favicon.svg':'favicon.svg','/favicon.ico':'favicon.ico','/favicon.png':'favicon.png','/apple-touch-icon.png':'apple-touch-icon.png'};
      if(!publicFiles[pathname]||!['GET','HEAD'].includes(req.method))throw fail('Not found.',404);
      // The 3D body and the vendored Three.js are megabytes that rarely change. `no-cache` still
      // asks every time, but an unchanged file answers 304 instead of sending itself again.
      const file=publicFiles[pathname],info=await stat(path.join(project,'public',file));
      const etag=`W/"${info.size.toString(36)}-${Math.round(info.mtimeMs).toString(36)}"`;
      res.setHeader('Cache-Control','no-cache');res.setHeader('ETag',etag);
      if(req.headers['if-none-match']===etag){res.writeHead(304);return res.end();}
      const content=await readFile(path.join(project,'public',file));res.writeHead(200,{'Content-Type':types[path.extname(file)]});res.end(req.method==='HEAD'?undefined:content);
    }catch(error){if(!error.status)console.error('Request failed:',error.code||error.name);json(res,error.status||500,{error:error.status?error.message:'Something went wrong saving your changes. Please try again.'});}
  };
  const server=http.createServer(handler);
  server.on('close',()=>storage.close());return {server,storage,handler};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const {server,storage}=await createApp();const port=Number(process.env.PORT||4317);const host=process.env.HOST||'127.0.0.1';
  server.listen(port,host,()=>console.log(`Thermalnote: http://${host}:${port}\nStorage: ${storage.mode}`));
}
