import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
const requireApi=createRequire(new URL('../artifacts/api-server/package.json',import.meta.url));
const {code}=await requireApi('esbuild').transform(await readFile(new URL('../artifacts/api-server/src/lib/email-config.ts',import.meta.url),'utf8'),{loader:'ts',format:'cjs'});
const module={exports:{}};new Function('module','exports','process',code)(module,module.exports,process);
try {
 const config=module.exports.getEmailConfig();
 if(config.mode!=='smtp') { console.log(`Email mode: ${config.mode}. No SMTP message sent.`); }
 else if(!process.argv.includes('--send')) { console.log('SMTP configuration validated locally. No connection or email sent. To send one test message: --send --to=you@example.com'); }
 else {
  const recipient=process.argv.find(value=>value.startsWith('--to='))?.slice(5);
  if(!recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) throw new Error('Supply one valid test recipient with --to=.');
  const transport=requireApi('nodemailer').createTransport({host:config.host,port:config.port,secure:config.secure,requireTLS:true,auth:{user:config.user,pass:config.password},connectionTimeout:10000,greetingTimeout:10000,socketTimeout:15000});
  try { await transport.sendMail({from:config.from,to:recipient,subject:'SpeakUp SMTP test',text:'SpeakUp SMTP test requested by the server operator.'});console.log('Test message accepted by the SMTP server; check the recipient inbox for delivery.'); } finally {transport.close();}
 }
} catch {console.error('Email configuration or test delivery failed. Check SMTP and APP_ORIGIN settings.');process.exitCode=1;}
