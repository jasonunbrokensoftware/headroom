// Distribute independent seeded cases without changing their inputs or assertions.
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
export async function caseWorkers(url) {
 const count=4,part=process.env.HEADROOM_AUDIT_PART;
 if(part!==undefined){const index=Number(part);if(!Number.isInteger(index)||index<0||index>=count)throw Error('Invalid audit partition');return i=>i%count===index;}
 const children=[];
 try{
  const results=await Promise.all(Array.from({length:count},(_,index)=>new Promise((resolve,reject)=>{
   const child=spawn(process.execPath,[fileURLToPath(url)],{env:{...process.env,HEADROOM_AUDIT_PART:String(index)},windowsHide:true,stdio:['ignore','pipe','pipe']});children.push(child);
   let output='';child.stdout.on('data',data=>output+=data);child.stderr.on('data',data=>output+=data);
   child.on('error',reject);child.on('close',code=>{if(code!==0)reject(Error('Audit partition '+index+' failed:\n'+output));else resolve(output);});
  })));
  for(let i=0;i<results.length;i++)console.log('Partition '+(i+1)+'/'+count+'\n'+results[i].trim());
  console.log('PASS all '+count+' generated-case partitions');
 }catch(error){for(const child of children)if(child.exitCode===null)child.kill();throw error;}
 process.exit(0);
}
