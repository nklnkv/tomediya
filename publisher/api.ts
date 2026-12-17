export async function api(path:string,body?:object){
  let r:Response;
  try{
    r=await fetch('/api/'+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
  }catch{throw Error('Нет связи с панелью. Проверьте подключение и повторите попытку.');}
  const data=await r.json().catch(()=>null);
  if(!r.ok||data===null)throw Error(data?.error||(r.status===413?'Файл слишком большой.':'Панель временно недоступна. Повторите попытку позже.'));
  return data;
}
