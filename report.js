import fs from 'node:fs'
import path from 'node:path'

export function savedRows(dir) {
  if(!fs.existsSync(dir)) return []
  return fs.readdirSync(dir).filter(f=>/^profile-[\w-]+\.json$/.test(f)).map(f=>{
    try { return JSON.parse(fs.readFileSync(path.join(dir,f),'utf8')) }
    catch { return {name:f.slice(8,-5),error:'unreadable'} }
  })
}

export function report(rows,counts,now=Date.now()/1000) {
  const time=seconds=>seconds?new Date(seconds*1000).toLocaleString('vi-VN',{
    timeZone:'Asia/Ho_Chi_Minh',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'
  }):'-'
  return rows.map(r=>({
    'TK':r.name==='default'?'1':r.name.replace(/^account(?=\d+$)/,''),
    'Phiên':counts.get(r.name)??0,
    '5h':r.hour?r.hour.left+'%':'?',
    'Reset 5h':time(r.hour?.reset),
    'Tuần':r.week?r.week.left+'%':'?',
    'Reset tuần':time(r.week?.reset),
    'Kiểm tra':time(r.checkedAt),
    'Trạng thái':r.error??(r.retryAt>now?'Chờ '+time(r.retryAt):
      r.retryAt || now-r.checkedAt>=300?'Cần cập nhật':'Sẵn sàng')
  }))
}
