const fs=require('node:fs')
const path=require('node:path')
const manager=path.join(require('node:os').homedir(),'.codex-account','account.js')
const source=fs.readFileSync(manager,'utf8')
const original='if (!process.env.CODEX_HOME && !skip.has(args[0]) && !args.some(x => ["--help","-h","--version","-V"].includes(x))) selected = await choose();'
const hook=original.replace(' selected = await choose();',` {
     const adapter = path.join(root,'..','codex-relay','native.cjs');
     if (fs.existsSync(adapter) && process.env.CODEX_RELAY_DISABLED !== '1') {
       return require(adapter)({program,args:[...prefix,...base,...args],env,names,activate});
     }
     selected = await choose();
   }`)
if(!source.includes(hook)) {
  if(path.resolve(__dirname)!==path.join(require('node:os').homedir(),'codex-relay') ||
     !source.includes(original)) throw Error('Unsupported selector or directory')
  fs.copyFileSync(manager,manager+'.before-relay',fs.constants.COPYFILE_EXCL)
  const tmp=manager+'.relay-'+process.pid
  fs.writeFileSync(tmp,source.replace(original,hook),{flag:'wx'})
  fs.renameSync(tmp,manager)
}

const updated=fs.readFileSync(manager,'utf8')
const queryLine='const windows = await query(name);'
const check=`const cache = path.join(root,'..','.codex-relay','quota','profile-'+name+'.json');
     let saved;
     try { saved=JSON.parse(fs.readFileSync(cache,'utf8')); } catch {}
     const windows = saved?.name===name && saved.retryAt>Date.now()/1000
       ? {300:saved.hour.left,10080:saved.week.left} : await query(name);`
// Remove the old quota shortcut on previously connected selectors.
const migrated=updated.replace(check,queryLine)
  .replace("const sharedLogin = s => !['default','account5'].includes(s);",
           "const sharedLogin = s => s !== 'default';")
if(migrated!==updated) {
  const tmp=manager+'.quota-'+process.pid
  fs.writeFileSync(tmp,migrated,{flag:'wx'})
  fs.renameSync(tmp,manager)
}
